"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, Flame, KeyRound, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";

export function LoginForm() {
  const { t, locale, setLocale } = useLanguage();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loginMethod, setLoginMethod] = useState<"password" | "code">("password");
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const isRegistering = mode === "register";

  function switchMode(next: typeof mode) {
    setMode(next);
    setVisible(false);
    setError("");
    setFeedback("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    try {
      const endpoint = mode === "register" ? "register" : loginMethod === "code" ? "login-code" : "login";
      await api(`/auth/${endpoint}`, { method: "POST", body: JSON.stringify(Object.fromEntries(form)) });
      window.location.replace("/problems");
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  }

  async function sendCode() {
    const form = formRef.current;
    if (!form || pending) return;
    const values = new FormData(form);
    const email = String(values.get("email") ?? "").trim();
    const invite = String(values.get("invite") ?? "").trim();
    if (!email || (isRegistering && !invite)) {
      setError(t(isRegistering ? "请先填写邮箱和邀请码。" : "请先填写邮箱。"));
      return;
    }
    setPending(true);
    setError("");
    setFeedback("");
    try {
      await api("/auth/email-code", {
        method: "POST",
        body: JSON.stringify({ email, purpose: isRegistering ? "register" : "login", ...(isRegistering ? { invite } : {}) }),
      });
      setFeedback(t("如果邮箱和邀请信息有效，验证码邮件已发送。"));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return <main className="login-screen">
    <div className="login-topbar">
      <div className="login-brand"><span className="login-mark"><Flame size={21} aria-hidden="true" /></span>TorchCode</div>
      <label className="language-picker"><span className="visually-hidden">{t("切换界面语言")}</span>
        <select value={locale} onChange={(event) => setLocale(event.target.value as typeof locale)}>
          <option value="zh-CN">中文</option><option value="en">English</option>
        </select>
      </label>
    </div>
    <section className="login-content" aria-labelledby="login-heading">
      <h1 id="login-heading">{t(isRegistering ? "创建账号" : "登录 TorchCode")}</h1>
      <div className="login-modes" role="group" aria-label={t("账号入口")}>
        <button type="button" aria-pressed={!isRegistering} disabled={pending} onClick={() => switchMode("login")}>{t("登录")}</button>
        <button type="button" aria-pressed={isRegistering} disabled={pending} onClick={() => switchMode("register")}>{t("注册")}</button>
      </div>
      {!isRegistering && <div className="login-modes" role="group" aria-label={t("登录方式")}>
        <button type="button" aria-pressed={loginMethod === "password"} disabled={pending} onClick={() => setLoginMethod("password")}>{t("密码登录")}</button>
        <button type="button" aria-pressed={loginMethod === "code"} disabled={pending} onClick={() => setLoginMethod("code")}>{t("验证码登录")}</button>
      </div>}
      <form ref={formRef} onSubmit={(event) => void submit(event)}>
        <fieldset className="login-fields" disabled={pending}>
          <label className="login-label" htmlFor="account-email">{t("邮箱")}</label>
          <div className="login-field">
            <Mail size={17} aria-hidden="true" />
            <input id="account-email" type="email" name="email" autoComplete="username" autoCapitalize="none" maxLength={254} required />
          </div>
          {(isRegistering || loginMethod === "password") && <>
            <label className="login-label" htmlFor="account-password">{t("密码")}</label>
            <div className="login-field">
              <LockKeyhole size={17} aria-hidden="true" />
              <input key={`${mode}-${loginMethod}`} id="account-password" type={visible ? "text" : "password"} name="password"
                autoComplete={isRegistering ? "new-password" : "current-password"} placeholder={isRegistering ? t("至少 10 个字符") : undefined}
                minLength={isRegistering ? 10 : 1} maxLength={128} required />
              <button type="button" className="login-password-toggle" onClick={() => setVisible(!visible)}
                title={t(visible ? "隐藏密码" : "显示密码")} aria-label={t(visible ? "隐藏密码" : "显示密码")}>
                {visible ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </>}
          {(isRegistering || loginMethod === "code") && <>
            <label className="login-label" htmlFor="account-verification-code">{t("邮箱验证码")}</label>
            <div className="login-field">
              <KeyRound size={17} aria-hidden="true" />
              <input id="account-verification-code" name="verification_code" inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]{6}" maxLength={6} required />
              <button type="button" className="login-code-button" disabled={pending} onClick={() => void sendCode()}>{t("发送验证码")}</button>
            </div>
          </>}
          {isRegistering && <>
            <label className="login-label" htmlFor="account-invite">{t("邀请码")}</label>
            <div className="login-field">
              <KeyRound size={17} aria-hidden="true" />
              <input id="account-invite" name="invite" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={128} required />
            </div>
          </>}
          {error && <p className="login-error" role="alert">{t(error)}</p>}
          {feedback && <p className="login-feedback" role="status">{feedback}</p>}
          <button className="login-submit" type="submit">
            {t(isRegistering ? "创建账号" : "登录")}
            {pending ? <LoaderCircle size={17} className="agent-spinner" aria-label={t("处理中…")} /> : <ArrowRight size={17} aria-hidden="true" />}
          </button>
        </fieldset>
      </form>
    </section>
  </main>;
}
