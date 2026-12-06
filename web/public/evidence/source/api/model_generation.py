"""Stream model output and measure the time to the first nonblank answer text."""

from http.client import HTTPException as HTTPProtocolError
import json
import time

from fastapi import HTTPException

FIRST_TEXT_SECONDS = 300
ANSWER_IDLE_SECONDS = 120
ANSWER_TOTAL_SECONDS = 600
MAX_EVENT_BYTES = 2_000_000
MAX_STREAM_BYTES = 32_000_000
DEEPSEEK_OUTPUT_TOKENS = 16_384


class GenerationDeadline:
    def __init__(self, on_text, clock=time.monotonic):
        self.clock = clock
        self.on_text = on_text
        self.started = clock()
        self.first_text = None
        self.latest_text = None

    def remaining(self):
        now = self.clock()
        if self.first_text is None:
            return self.started + FIRST_TEXT_SECONDS - now
        return min(self.latest_text + ANSWER_IDLE_SECONDS, self.first_text + ANSWER_TOTAL_SECONDS) - now

    def received(self, text):
        if not text or (self.first_text is None and not text.strip()):
            return
        if self.first_text is None:
            self.first_text = self.clock()
            self.on_text()
        self.latest_text = self.clock()


def event_data(response, transport, deadline):
    pending = bytearray()
    fields = []
    size = 0
    event_size = 0
    while True:
        remaining = deadline.remaining()
        if remaining <= 0:
            raise TimeoutError
        transport.settimeout(remaining)
        block = response.read1(64 * 1024)
        if not block:
            return
        size += len(block)
        if size > MAX_STREAM_BYTES:
            raise ValueError("model stream exceeds the byte limit")
        pending.extend(block)
        while (newline := pending.find(b"\n")) >= 0:
            line = bytes(pending[:newline]).rstrip(b"\r")
            del pending[:newline + 1]
            if line.startswith(b"data:"):
                fields.append(line[5:].removeprefix(b" "))
                event_size += len(fields[-1])
                if event_size > MAX_EVENT_BYTES:
                    raise ValueError("model event exceeds the byte limit")
            if not line and fields:
                yield b"\n".join(fields)
                fields.clear()
                event_size = 0
        if len(pending) > MAX_EVENT_BYTES:
            raise ValueError("model event exceeds the byte limit")


def chat_delta(event):
    choice = next(iter(event.get("choices") or []), {})
    return choice.get("delta", {}).get("content"), choice.get("finish_reason")


def responses_delta(event, full_text):
    kind = event.get("type")
    if kind == "response.output_text.delta":
        return event.get("delta"), None
    if kind == "response.completed":
        return full_text(event.get("response") or {}), "stop"
    if kind in {"response.incomplete", "response.failed", "response.cancelled", "error"}:
        response = event.get("response") or {}
        details = response.get("incomplete_details") or {}
        return full_text(response), "length" if details.get("reason") == "max_output_tokens" else "failed"
    return None, None


def read_generation_stream(base, key, model, messages, wire_api, deadline, *, deepseek,
                           open_connection, full_text, provider_error, response_error, response_detail, json_mode=True,
                           max_tokens=None):
    endpoint = "/responses" if wire_api == "responses" else "/chat/completions"
    payload = {"model": model, "stream": True}
    if wire_api == "responses":
        payload.update(input=messages, store=False)
        if json_mode:
            payload["text"] = {"format": {"type": "json_object"}}
    if wire_api != "responses":
        payload["messages"] = messages
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
    if max_tokens is not None:
        payload["max_output_tokens" if wire_api == "responses" else "max_tokens"] = max_tokens
    if deepseek:
        if wire_api == "responses":
            payload["reasoning"] = {"effort": "high"}
        if wire_api != "responses":
            payload["thinking"] = {"type": "enabled"}
            payload["reasoning_effort"] = "high"
    if wire_api != "responses":
        payload["stream_options"] = {"include_usage": True}

    if not key or not key.isascii() or any(char.isspace() for char in key):
        raise ValueError("请输入有效的模型 API Key。")
    client = open_connection(max(0.01, deadline.remaining()))
    response = None
    parts = []
    returned_bytes = 0
    from api.model_usage import finish_request, reserve_request
    ticket = reserve_request(payload)
    usage_result = None
    is_complete = False
    status = "error"
    try:
        client.connect()
        transport = client.sock
        client.request("POST", base + endpoint, json.dumps(payload), {
            "Content-Type": "application/json", "Accept": "text/event-stream", "Authorization": f"Bearer {key}",
        })
        remaining = deadline.remaining()
        if remaining <= 0:
            raise TimeoutError
        transport.settimeout(remaining)
        response = client.getresponse()
        if not 200 <= response.status < 300:
            raw = response.read(32_768).decode("utf-8", errors="replace")
            raise provider_error(response.status, f"模型服务在 {endpoint} 返回 HTTP {response.status}。", raw, key)
        if "text/event-stream" not in response.getheader("content-type", "").lower():
            raise response_error("模型网关没有返回流式响应，请检查所选接口协议。", "", key)

        for data in event_data(response, transport, deadline):
            if deadline.remaining() <= 0:
                raise TimeoutError
            if data == b"[DONE]":
                break
            event = json.loads(data)
            if event.get("usage"):
                usage_result = event
            if (event.get("response") or {}).get("usage"):
                usage_result = event["response"]
            text, finish = responses_delta(event, full_text) if wire_api == "responses" else chat_delta(event)
            if isinstance(text, str) and not (wire_api == "responses" and finish and parts):
                returned_bytes += len(text.encode())
                if returned_bytes > MAX_EVENT_BYTES:
                    raise response_error("模型返回内容过大，请减少题量。", "".join(parts), key, truncated=True)
                deadline.received(text)
                parts.append(text)
            if finish == "length":
                raise response_error("模型达到服务商的输出上限。", "".join(parts), key, truncated=True)
            if finish and finish != "stop":
                raise response_error("模型回复未正常完成。", "".join(parts), key, truncated=bool(parts))
            if finish == "stop" and deadline.first_text is not None:
                is_complete = True
        if is_complete:
            status = "response"
            return "".join(parts)
        raise response_error("模型连接已结束，未收到完整题包正文。", "".join(parts), key, truncated=bool(parts))
    except TimeoutError as error:
        label = ("模型推理超过 5 分钟，仍未收到题包正文。" if deadline.first_text is None
                 else "题包正文接收超时，已保留收到的内容。")
        raise HTTPException(504, response_detail(label, "".join(parts), key, truncated=bool(parts))) from error
    except (OSError, HTTPProtocolError, ValueError, TypeError, AttributeError) as error:
        raise response_error("模型回复连接中断或格式无效。", "".join(parts), key, truncated=bool(parts)) from error
    finally:
        finish_request(ticket, usage_result, status=status, error_type="stream_incomplete" if status == "error" else "")
        if response is not None:
            response.close()
        client.close()

