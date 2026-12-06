from json import dumps
import unittest

from fastapi import HTTPException

from api.model_generation import GenerationDeadline, read_generation_stream
from api.problem_agent import ProviderResponseError, response_detail, response_error, responses_text


def event(value):
    return b"data: " + dumps(value).encode() + b"\r\n\r\n"


class ModelStreamTests(unittest.TestCase):
    def read(self, wire, events):
        now = 0
        texts = []
        timeouts = []

        class Transport:
            def settimeout(self, value):
                timeouts.append(value)

        class Connection:
            sock = Transport()
            status = 200
            payload = None

            def connect(self):
                pass

            def request(self, method, endpoint, body, headers):
                self.payload = body

            def getresponse(self):
                return self

            def getheader(self, name, default):
                return "text/event-stream"

            def read1(self, count):
                nonlocal now
                now, data = next(events, (now, b""))
                return data

            def close(self):
                pass

        connection = Connection()
        deadline = GenerationDeadline(lambda: texts.append(now), clock=lambda: now)
        output = read_generation_stream("/v1", "test-key", "test", [], wire, deadline, deepseek=False,
                                        open_connection=lambda _: connection, full_text=responses_text,
                                        provider_error=ProviderResponseError, response_error=response_error,
                                        response_detail=response_detail)
        return output, texts, timeouts

    def test_reasoning_at_299_seconds_does_not_extend_the_first_text_deadline(self):
        reasoning = event({"choices": [{"delta": {"reasoning_content": "Thinking"}}]})
        body = event({"choices": [{"delta": {"content": "{}"}, "finish_reason": "stop"}]})
        with self.assertRaises(HTTPException) as raised:
            self.read("chat_completions", iter([(299, reasoning), (301, body)]))
        self.assertEqual(raised.exception.status_code, 504)
        self.assertIn("5 分钟", raised.exception.detail["message"])
        self.assertEqual(raised.exception.detail["raw_response"], "")

    def test_body_can_continue_past_five_minutes_and_deltas_can_be_split(self):
        begin = event({"type": "response.output_text.delta", "delta": '{"answer":'})
        end = event({"type": "response.output_text.delta", "delta": "true}"})
        terminal = event({"type": "response.completed", "response": {"output": [
            {"type": "message", "content": [{"type": "output_text", "text": '{"answer":true}'}]},
        ]}})
        output, texts, timeouts = self.read("responses", iter([(290, begin[:12]), (299, begin[12:]), (390, end), (391, terminal)]))
        self.assertEqual(output, '{"answer":true}')
        self.assertEqual(texts, [299])
        self.assertLessEqual(max(timeouts[2:]), 120)

    def test_body_idle_timeout_retains_partial_text(self):
        part = event({"choices": [{"delta": {"content": '{"answer":'}}]})
        with self.assertRaises(HTTPException) as raised:
            self.read("chat_completions", iter([(299, part), (420, part)]))
        self.assertEqual(raised.exception.status_code, 504)
        self.assertEqual(raised.exception.detail["raw_response"], '{"answer":')

