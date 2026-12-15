"use client";

import { useEffect, useState } from "react";
import { ClipboardPaste, Copy, FileText, LoaderCircle, Sparkles } from "lucide-react";
import { api, apiResponse, ApiResponseError } from "@/lib/api";
import { MAX_DOCUMENT_TEXT, type DocumentProblemSource } from "@/lib/documents";
import { useLanguage } from "@/lib/i18n";
import { GUIDE_PATH, ProblemPackPreview, TEMPLATE_PATH, type ProblemImportReport } from "./problem-import";
import { Modal } from "./ui";
import { ModelError } from "./model-error";

type PackProblem = {
  key: string;
  description?: string;
  solution?: string;
  initial_code?: string;
  test_cases?: { id: string; name?: string; code: string }[];
};
type ProblemPack = { problems: PackProblem[] };
type PreviewedPack = { pack: ProblemPack; preview: ProblemImportReport; trace?: { stage: string; status: string; detail: string }[] };
type Token = { id: string; name: string; scope: "preview" | "import"; expires_at: number };
type Section = "agent" | "paste" | "mcp";
type Provider = "deepseek" | "newapi";
type WireApi = "chat_completions" | "responses";
type SavedConnection = { provider: Provider; base_url: string; models: string[]; wire_api: WireApi };
const AGENT_PATH = "/problem-agent";
const IMPORT_PATH = "/problem-import";

async function generatePack(input: object, onReceiving: () => void): Promise<PreviewedPack> {
  const response = await apiResponse(AGENT_PATH + "/generate?stream=true", {
    method: "POST", body: JSON.stringify(input),
  });
  if (!response.body) throw new Error("模型回复连接中断，请重试。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      let boundary = pending.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        boundary = pending.indexOf("\n\n");
        if (!frame.startsWith("data: ")) continue;
        const event = JSON.parse(frame.slice(6));
        if (event.type === "receiving") onReceiving();
        if (event.type === "result") return event.value;
        if (event.type === "error") {
          const detail = event.value;
          if (typeof detail === "string") throw new Error(detail);
          throw new ApiResponseError(detail.message, detail.raw_response, detail.truncated);
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  throw new Error("模型回复连接中断，请重试。");
}

async function readExample(path: string) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("无法加载题包资料，请稍后重试。");
  return response.text();
}

function PackDetails({ problem }: { problem: PackProblem }) {
  const { t } = useLanguage();
  return <div className="agent-problem-content">
    {problem.description && <><h4>{t("问题描述")}</h4><p>{problem.description}</p></>}
    {problem.initial_code && <><h4>{t("初始代码")}</h4><pre className="agent-config">{problem.initial_code}</pre></>}
    {!!problem.test_cases?.length && <><h4>{t("测试用例")}</h4>{problem.test_cases.map((test) =>
      <div key={test.id}><strong>{test.name || test.id}</strong><pre className="agent-config">{test.code}</pre></div>)}</>}
    {problem.solution && <><h4>{t("题解")}</h4><p>{problem.solution}</p></>}
  </div>;
}

function ModelPicker({ models, model, onChange }: {
  models: string[]; model: string; onChange: (model: string) => void;
}) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const matches = models.filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="agent-model-picker">
    <div className="agent-model-heading"><strong>{t("可用模型")}</strong><span className="muted">{t("{0} 个模型", models.length)}</span></div>
    {models.length > 4 && (
      <input className="field" type="search" aria-label={t("搜索模型")} placeholder={t("搜索模型")}
        value={query} onChange={(event) => setQuery(event.target.value)} />
    )}
    <div className="agent-model-options" role="radiogroup" aria-label={t("可用模型")}>
      {matches.map((name) => <label className="agent-model-option" key={name}>
        <input type="radio" name="agent-model" checked={name === model} onChange={() => onChange(name)} />
        <span>{name}</span>
      </label>)}
      {!matches.length && <p className="muted" role="status">{t("没有匹配的模型。")}</p>}
    </div>
  </div>;
}

export function ProblemAgent({ onClose, onImported, source, initialPrompt = "", similarTo }: {
  onClose: () => void;
  onImported: (report: ProblemImportReport) => void;
  source?: DocumentProblemSource;
  initialPrompt?: string;
  similarTo?: string;
}) {
  const { t, locale } = useLanguage();
  const [section, setSection] = useState<Section>("agent");
  const [provider, setProvider] = useState<Provider>("deepseek");
  const [wireApiDraft, setWireApiDraft] = useState<WireApi | null>(null);
  const [baseUrlDraft, setBaseUrlDraft] = useState<string | null>(null);
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [connections, setConnections] = useState<Partial<Record<Provider, SavedConnection>>>({});
  const [isLoadingConnections, setIsLoadingConnections] = useState(true);
  const [prompt, setPrompt] = useState(source ? t(source.mode === "whole"
    ? "根据整篇文档的重点生成练习题，附题解。"
    : "根据选中的这段材料生成练习题，附题解。") : initialPrompt);
  const [selection, setSelection] = useState(source?.mode === "selection" ? source.selection : "");
  const [pasted, setPasted] = useState("");
  const [generated, setGenerated] = useState<PreviewedPack | null>(null);
  const [parsed, setParsed] = useState<PreviewedPack | null>(null);
  const [tokens, setTokens] = useState<Token[]>([]);
  const [token, setToken] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [tokenScope, setTokenScope] = useState<Token["scope"]>("import");
  const [busy, setBusy] = useState("");
  const [isReceiving, setIsReceiving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [feedback, setFeedback] = useState("");
  const currentPack = section === "agent" ? generated : parsed;
  const canImport = !!(currentPack?.preview.ready || currentPack?.preview.study_plan?.added);
  const problemsByKey = new Map(currentPack?.pack.problems.map((problem) => [problem.key, problem]));
  const isPreviewing = busy === "generate" || busy === "preview";
  const hasGenerationResponse = section === "agent" && error instanceof ApiResponseError && !!error.rawResponse;
  const savedConnection = connections[provider];
  const wireApi = wireApiDraft ?? savedConnection?.wire_api ?? "chat_completions";
  const baseUrl = baseUrlDraft ?? (provider === "newapi" ? savedConnection?.base_url ?? "" : "");
  const matchesSavedUrl = provider === "deepseek" || baseUrl.trim().replace(/\/+$/, "") === savedConnection?.base_url;
  const hasSavedKey = !!savedConnection && matchesSavedUrl;
  const hasNewKey = !!apiKey.trim();
  const models = hasSavedKey && !hasNewKey ? savedConnection.models.filter((name) => provider !== "deepseek" || name === "deepseek-flash") : [];
  const selectedModel = models.includes(model) ? model : models.length === 1 ? models[0] : "";
  const canConnect = !isLoadingConnections && (hasNewKey || hasSavedKey) && (provider === "deepseek" || !!baseUrl.trim());
  const canGenerate = !!selectedModel && !!prompt.trim() && (source?.mode !== "selection" || (
    !!selection.trim() && Array.from(selection).length <= MAX_DOCUMENT_TEXT
  ));

  useEffect(() => {
    const controller = new AbortController();
    void api<SavedConnection[]>(AGENT_PATH + "/connections", { signal: controller.signal })
      .then((saved) => setConnections(Object.fromEntries(saved.map((connection) => [connection.provider, connection]))))
      .catch((failure) => { if (!controller.signal.aborted) setError(failure); })
      .finally(() => { if (!controller.signal.aborted) setIsLoadingConnections(false); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (section !== "mcp") return;
    const controller = new AbortController();
    void api<Token[]>(AGENT_PATH + "/tokens", { signal: controller.signal })
      .then(setTokens).catch((error) => {
        if (!controller.signal.aborted) setError(error);
      });
    return () => controller.abort();
  }, [section]);

  async function perform(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError(null);
    setFeedback("");
    try { await action(); }
    catch (error) { setError(error); }
    finally { setBusy(""); }
  }

  function testConnection() {
    if (!canConnect) return;
    void perform("test", async () => {
      const connection = await api<SavedConnection>(AGENT_PATH + "/test", {
        method: "POST",
        body: JSON.stringify({ provider, base_url: baseUrl.trim(), api_key: apiKey.trim() || undefined, wire_api: wireApi }),
      });
      setConnections((current) => ({ ...current, [provider]: connection }));
      setBaseUrlDraft(null);
      setWireApiDraft(null);
      setApiKey("");
      setFeedback(t(connection.models.length ? "连接成功，模型列表已更新。" : "连接成功，但此 API Key 没有可用模型。"));
    });
  }

  function forgetConnection() {
    void perform("forget", async () => {
      await api(AGENT_PATH + "/connections/" + provider, { method: "DELETE" });
      setConnections((current) => ({ ...current, [provider]: undefined }));
      setApiKey("");
      setModel("");
      setFeedback(t("已清除保存的 API Key。"));
    });
  }

  function probeModel() {
    if (!selectedModel) return;
    void perform("probe", async () => {
      const result = await api<{ elapsed_ms: number }>(AGENT_PATH + "/probe", {
        method: "POST", body: JSON.stringify({ provider, base_url: baseUrl.trim(), model: selectedModel, wire_api: wireApi }),
      });
      setFeedback(t("生成接口已返回测试回复（{0} 秒）。", (result.elapsed_ms / 1000).toFixed(1)));
    });
  }

  function generate() {
    if (!canGenerate) return;
    setGenerated(null);
    setIsReceiving(false);
    void perform("generate", async () => {
      const document = source?.mode === "whole" ? { mode: "whole", document_id: source.id }
        : source?.mode === "selection" ? { mode: "selection", selection: selection.trim() } : undefined;
      const response = await generatePack({
        provider, base_url: baseUrl.trim(), model: selectedModel, prompt: prompt.trim(), wire_api: wireApi, document, similar_to: similarTo,
      }, () => setIsReceiving(true));
      setGenerated(response);
    });
  }

  function previewPaste() {
    setParsed(null);
    void perform("preview", async () => {
      const trimmed = pasted.trim();
      const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)```/i);
      const firstBrace = trimmed.indexOf("{");
      const lastBrace = trimmed.lastIndexOf("}");
      const content = fenced?.[1]?.trim()
        || (firstBrace !== -1 && lastBrace > firstBrace ? trimmed.slice(firstBrace, lastBrace + 1) : trimmed);
      const preview = await api<ProblemImportReport>(IMPORT_PATH, { method: "POST", body: content });
      setParsed({ pack: JSON.parse(content) as ProblemPack, preview });
    });
  }

  function importPack() {
    if (!currentPack || !canImport) return;
    void perform("import", async () => {
      const report = await api<ProblemImportReport>(IMPORT_PATH + "?apply=true", {
        method: "POST", body: JSON.stringify(currentPack.pack),
      });
      onImported(report);
    });
  }

  function changeSection(next: Section) {
    setSection(next);
    setToken("");
    setError(null);
    setFeedback("");
  }

  function issueToken() {
    void perform("issue", async () => {
      const response = await api<{ token: string }>(AGENT_PATH + "/tokens", {
        method: "POST", body: JSON.stringify({ name: tokenName.trim(), scope: tokenScope }),
      });
      setToken(response.token);
      setTokenName("");
      setTokens(await api<Token[]>(AGENT_PATH + "/tokens"));
    });
  }

  function revokeToken(id: string) {
    void perform("revoke", async () => {
      await api(AGENT_PATH + "/tokens/" + encodeURIComponent(id), { method: "DELETE" });
      setToken("");
      setTokens(await api<Token[]>(AGENT_PATH + "/tokens"));
    });
  }

  const endpoint = section === "mcp" ? new URL("/api/mcp/", window.location.origin).href : "";
  const clientConfig = JSON.stringify({
    mcpServers: { torchcode: { url: endpoint, headers: { Authorization: "Bearer " + (token || "YOUR_TORCHCODE_TOKEN") } } },
  }, null, 2);

  const showResultsPane = Boolean(currentPack || isPreviewing || hasGenerationResponse);

  return <Modal title={t("出题助手与 MCP")} onClose={onClose} isBusy={!!busy} className={`agent-modal ${showResultsPane ? "is-split" : "is-compact"}`}>
    <nav className="agent-tabs" aria-label={t("出题助手与 MCP")}>
      <button type="button" className="button" aria-pressed={section === "agent"} disabled={!!busy}
        onClick={() => changeSection("agent")}><Sparkles size={14} aria-hidden="true" />{t("AI 出题")}</button>
      <button type="button" className="button" aria-pressed={section === "paste"} disabled={!!busy}
        onClick={() => changeSection("paste")}><ClipboardPaste size={14} aria-hidden="true" />{t("粘贴题包")}</button>
      <button type="button" className="button" aria-pressed={section === "mcp"} disabled={!!busy}
        onClick={() => changeSection("mcp")}>{t("MCP 接入")}</button>
    </nav>
    {section !== "mcp" ? <div className={`agent-workspace ${showResultsPane ? "is-split" : ""}`}>
    {section === "agent" ? <form className="agent-panel" onSubmit={(event) => { event.preventDefault(); generate(); }}>
      <fieldset className="form-stack" disabled={!!busy}>
        <div className="agent-fields">
          <label className="form-label">{t("模型服务商")}
            <select className="field" value={provider} onChange={(event) => {
              setProvider(event.target.value as typeof provider);
              setBaseUrlDraft(null);
              setWireApiDraft(null);
              setApiKey("");
              setModel("");
              setFeedback("");
              setError(null);
            }}><option value="deepseek">DeepSeek</option><option value="newapi">NewAPI</option></select>
          </label>
          {provider === "newapi" && <label className="form-label">Base URL
            <input className="field" type="url" placeholder="https://gateway.example/v1" maxLength={2048}
              value={baseUrl} onChange={(event) => { setBaseUrlDraft(event.target.value); setApiKey(""); setModel(""); }} />
          </label>}
          {provider === "newapi" && <label className="form-label">{t("接口协议")}
            <select className="field" value={wireApi} onChange={(event) => { setWireApiDraft(event.target.value as WireApi); setError(null); setGenerated(null); }}>
              <option value="chat_completions">Chat Completions</option>
              <option value="responses">Responses</option>
            </select>
          </label>}
          <label className="form-label">API Key
            <input className="field" type="password" autoComplete="off" value={apiKey} maxLength={1024}
              placeholder={hasSavedKey ? t("已保存，输入新 Key 可替换") : undefined}
              onChange={(event) => setApiKey(event.target.value)} />
          </label>
        </div>
        <div className="agent-connection-actions">
          <button type="button" className="button button-small" disabled={!canConnect} onClick={testConnection}>
            {t(busy === "test" ? "正在获取模型…" : hasSavedKey && !hasNewKey ? "刷新模型列表" : "测试连接并获取模型")}
          </button>
          {savedConnection && <button type="button" className="text-button" onClick={forgetConnection}>{t("清除已保存的 Key")}</button>}
        </div>
        {!!models.length && <ModelPicker key={provider} models={models} model={selectedModel} onChange={setModel} />}
        {source && <div className="agent-document-source">
          <FileText size={16} aria-hidden="true" />
          <div><strong>{t(source.mode === "whole" ? "整篇出题" : "选段出题")}</strong><span>{source.name}</span>
            {source.mode === "whole" && <small>{t("确认导入时归入题集「{0}」。", source.collection)}</small>}
          </div>
        </div>}
        {source?.mode === "selection" && <label className="form-label">{t("选段内容")}
          <textarea className="field agent-excerpt" rows={4} value={selection} required
            placeholder={t("粘贴从文档中复制的文字…")}
            onChange={(event) => { setSelection(event.target.value); setGenerated(null); setError(null); }} />
          {selection.length > MAX_DOCUMENT_TEXT && Array.from(selection).length > MAX_DOCUMENT_TEXT
            && <span className="muted">{t("选段文字超过 12 万字符，请缩短后再试。")}</span>}
        </label>}
        <label className="form-label"><span className="visually-hidden">{t("出题要求或学习材料")}</span>
          <textarea className={source ? "field agent-excerpt" : "field agent-input"} rows={source ? 4 : 8} value={prompt} maxLength={30000} required
            placeholder={t("例如：出 2 道 NumPy 广播练习，带初始代码、边界测试和题解。")}
            onChange={(event) => { setPrompt(event.target.value); setGenerated(null); setError(null); }} />
        </label>
        <p className="muted runtime-form-note">{t("连接成功后，API Key 会加密保存在服务器。生成题包时会将材料发送给所选模型服务。")}</p>
        <div className="agent-panel-actions">
          {provider === "newapi" && <button type="button" className="button" disabled={!selectedModel} onClick={probeModel}>{t("测试当前模型")}</button>}
          <button type="submit" className="button button-primary" disabled={!canGenerate}>{t("生成题包并预览")}</button>
        </div>
      </fieldset>
      {feedback && <p role="status" className="text-success">{feedback}</p>}
    </form> : <form className="agent-panel" onSubmit={(event) => { event.preventDefault(); previewPaste(); }}>
      <header className="agent-panel-heading">
        <h3>{t("JSON 题包")}</h3>
        <div className="agent-panel-actions">
          <button type="button" className="button button-small" disabled={!!busy} onClick={() => void perform("copy-guide", async () => {
            await navigator.clipboard.writeText(await readExample(GUIDE_PATH));
            setFeedback(t("格式已复制"));
          })}><Copy size={13} aria-hidden="true" />{t("复制提示词")}</button>
          <button type="button" className="button button-small" disabled={!!busy} onClick={() => void perform("example", async () => {
            setPasted(await readExample(TEMPLATE_PATH));
            setParsed(null);
          })}>{t("填入示例")}</button>
        </div>
      </header>
      <textarea className="field agent-input agent-paste-input" rows={12} value={pasted} required disabled={!!busy}
        aria-label={t("JSON 题包")} placeholder={t("把提示词和学习材料发给你的 AI，再把它生成的 JSON 题包粘贴到这里。")}
        onChange={(event) => { setPasted(event.target.value); setParsed(null); }} />
      <div className="agent-panel-actions">
        {feedback && <span role="status" className="text-success">{feedback}</span>}
        <button type="submit" className="button button-primary" disabled={!!busy || !pasted.trim()}>{t("解析预览")}</button>
      </div>
    </form>}
    {showResultsPane && <section className="agent-panel agent-results" aria-label={t("题目预览")}>
      <header className="agent-panel-heading"><h3>{t("题目预览")}</h3></header>
      {currentPack ? <>
        {!!currentPack.trace?.length && <details className="agent-raw-pack">
          <summary>{t("生成过程")}</summary>
          <ol className="agent-generation-trace">{currentPack.trace.map((step) =>
            <li key={step.stage}><strong>{t(step.stage)}</strong><span>{t(step.detail)}</span></li>)}</ol>
        </details>}
        <ProblemPackPreview preview={currentPack.preview} renderDetails={(key) => {
          const problem = problemsByKey.get(key);
          return problem && <PackDetails problem={problem} />;
        }} />
        {section === "agent" && <details className="agent-raw-pack"><summary>{t("查看生成的题包")}</summary>
          <pre className="agent-config">{JSON.stringify(currentPack.pack, null, 2)}</pre>
        </details>}
        <div className="agent-panel-actions agent-import-action">
          <button type="button" className="button button-primary" disabled={!!busy || !canImport} onClick={importPack}>
            {t(busy === "import" ? "处理中…" : "确认导入题目")}
          </button>
        </div>
      </> : hasGenerationResponse ? <ModelError error={error} startsOpen /> : <div className="agent-empty" role="status">
        <LoaderCircle className="agent-spinner" size={22} aria-hidden="true" />
        <strong>{t(busy === "generate" ? (isReceiving ? "正在接收题包正文…" : "等待模型输出题包正文…") : "正在解析题包…")}</strong>
        <p>{t(busy === "generate" ? (isReceiving ? "接收完毕后将校验完整题包。" : "最多等待 5 分钟收到第一段正文。") : "正在校验题包结构与用例。")}</p>
      </div>}
    </section>}
    </div> : <div className="form-stack agent-mcp">
      <p className="muted runtime-form-note">{t("给支持 Streamable HTTP 的客户端复制以下配置。令牌有效期为 90 天。")}</p>
      <form className="agent-fields" onSubmit={(event) => { event.preventDefault(); issueToken(); }}>
        <label className="form-label">{t("令牌名称")}
          <input className="field" value={tokenName} maxLength={60} required disabled={!!busy} onChange={(event) => setTokenName(event.target.value)} />
        </label>
        <label className="form-label">{t("权限")}
          <select className="field" value={tokenScope} disabled={!!busy} onChange={(event) => setTokenScope(event.target.value as Token["scope"])}>
            <option value="import">{t("预览和导入")}</option><option value="preview">{t("仅预览")}</option>
          </select>
        </label>
        <button type="submit" className="button button-primary" disabled={!!busy || !tokenName.trim()}>{t("生成令牌")}</button>
      </form>
      {!!tokens.length && <ul className="agent-token-list">{tokens.map((entry) => <li key={entry.id}>
        <span><strong>{entry.name}</strong> <span className="muted">{t(entry.scope === "import" ? "预览和导入" : "仅预览")} · {
          t("有效期至 {0}", new Date(entry.expires_at * 1000).toLocaleDateString(locale))}</span></span>
        <button type="button" className="text-button danger" disabled={!!busy} onClick={() => revokeToken(entry.id)}>{t("撤销令牌")}</button>
      </li>)}</ul>}
      {token && <p className="muted runtime-form-note">{t("新令牌仅显示一次。请复制配置后保存到你的客户端。")}</p>}
      <pre className="agent-config" aria-label={t("MCP 客户端配置")}>{clientConfig}</pre>
      <button type="button" className="button" disabled={!!busy} onClick={() => void perform("copy", async () => {
        await navigator.clipboard.writeText(clientConfig);
        setFeedback(t("配置已复制。"));
      })}>{t("复制 MCP 配置")}</button>
      {busy && <p role="status" className="muted">{t("处理中…")}</p>}
      {feedback && <p role="status" className="text-success">{feedback}</p>}
    </div>}
    {!hasGenerationResponse && <ModelError error={error} />}
  </Modal>;
}
