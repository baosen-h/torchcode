"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ImagePlus, KeyRound } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { useLanguage } from "@/lib/i18n";
import { AccountAvatar } from "./account-avatar";
import { useLibrary } from "./library-provider";
import { ErrorNotice } from "./ui";

type Invitation = { code: string; expires_at: number };
type InvitationResponse = { invitation: Invitation | null };
const PROFILE_PATH = "/auth/profile";
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

export function AccountProfile() {
  const { t, locale } = useLanguage();
  const { account } = useLibrary();
  const router = useRouter();
  const avatarInput = useRef<HTMLInputElement>(null);
  const inviteInput = useRef<HTMLInputElement>(null);
  const [avatarRevision, setAvatarRevision] = useState<string>();
  const [avatarError, setAvatarError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [isLoadingInvite, setIsLoadingInvite] = useState(true);
  const [inviteError, setInviteError] = useState("");
  const [isCopied, setIsCopied] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api<InvitationResponse>(PROFILE_PATH + "/invitation", { signal: controller.signal })
      .then((response) => setInvitation(response.invitation))
      .catch((failure) => { if (!controller.signal.aborted) setInviteError(errorMessage(failure)); })
      .finally(() => { if (!controller.signal.aborted) setIsLoadingInvite(false); });
    return () => controller.abort();
  }, []);

  async function uploadAvatar(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setAvatarError("头像大小不能超过 5 MB。");
      return;
    }
    setAvatarError("");
    setIsUploading(true);
    try {
      const result = await api<{ avatar_revision: string }>(PROFILE_PATH + "/avatar", {
        method: "PUT", body: file, headers: { "Content-Type": "application/octet-stream" },
      });
      setAvatarRevision(result.avatar_revision);
      router.refresh();
    } catch (failure) {
      setAvatarError(errorMessage(failure));
    } finally {
      setIsUploading(false);
    }
  }

  async function generateInvitation() {
    setInviteError("");
    setIsLoadingInvite(true);
    try {
      const response = await api<InvitationResponse>(PROFILE_PATH + "/invitation", { method: "POST" });
      setInvitation(response.invitation);
      setIsCopied(false);
    } catch (failure) {
      setInviteError(errorMessage(failure));
    } finally {
      setIsLoadingInvite(false);
    }
  }

  async function copyInvitation() {
    if (!invitation) return;
    try {
      await navigator.clipboard.writeText(invitation.code);
      setIsCopied(true);
    } catch {
      inviteInput.current?.focus();
      inviteInput.current?.select();
      setInviteError("请复制已选中的邀请码。");
    }
  }

  if (!account) return null;
  const expires = invitation && new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" })
    .format(invitation.expires_at * 1000);

  return <main className="library-scroll">
    <div className="profile-content">
      <div className="page-heading"><h1>{t("我的")}</h1></div>
      <section className="profile-card" aria-labelledby="profile-heading">
        <h2 id="profile-heading">{t("个人资料")}</h2>
        <div className="profile-identity">
          <AccountAvatar revision={avatarRevision ?? account.avatar_revision} size={72} />
          <div><span className="muted">{t("邮箱")}</span><strong>{account.email}</strong></div>
        </div>
        <div className="profile-upload">
          <input ref={avatarInput} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(event) => void uploadAvatar(event)} />
          <button type="button" className="button" disabled={isUploading} onClick={() => avatarInput.current?.click()}>
            <ImagePlus size={16} />{t(isUploading ? "上传中…" : "上传头像")}
          </button>
          <span className="muted">{t("PNG、JPEG 或 WebP，最大 5 MB。")}</span>
        </div>
        <ErrorNotice message={avatarError} />
      </section>
      <section className="profile-card" aria-labelledby="invitation-heading">
        <h2 id="invitation-heading"><KeyRound size={18} />{t("我的邀请码")}</h2>
        <p className="muted">{t("把邀请码分享给朋友。每个码可注册一个普通账号，7 天内有效。")}</p>
        {invitation && <>
          <div className="profile-invite-row">
            <input ref={inviteInput} className="field" aria-label={t("我的邀请码")} value={invitation.code} readOnly />
            <button type="button" className="button button-primary" onClick={() => void copyInvitation()}>
              {isCopied ? <Check size={16} /> : <Copy size={16} />}{t(isCopied ? "已复制" : "复制邀请码")}
            </button>
          </div>
          <p className="muted">{t("有效期至 {0}", expires)}</p>
        </>}
        {!invitation && <button type="button" className="button button-primary" disabled={isLoadingInvite} onClick={() => void generateInvitation()}>
          {t(isLoadingInvite ? "加载中…" : "生成邀请码")}
        </button>}
        <ErrorNotice message={inviteError} />
      </section>
    </div>
  </main>;
}
