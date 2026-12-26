"use client";

import "@/app/webai-modals.css";
import { Palette } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import {
  WEB_AI_VISUAL_STYLES,
  type WebAiVisualStyleId,
} from "@/lib/web-ai-visual";

export function WebAiVisualStylePicker({
  value,
  onChange,
  customHint,
  onCustomHintChange,
  wide = false,
}: {
  value: WebAiVisualStyleId;
  onChange: (next: WebAiVisualStyleId) => void;
  customHint: string;
  onCustomHintChange: (next: string) => void;
  wide?: boolean;
}) {
  const { t, locale } = useLanguage();

  return (
    <div className={`webai-visual-picker${wide ? " is-wide" : ""}`}>
      <div className="webai-visual-head">
        <span className="doc-webai-section-label">
          <Palette size={13} aria-hidden="true" />
          {t("选择图解画风")}
        </span>
        <span className="doc-webai-section-hint">{t("发给支持生图的 Web AI 即可直接出图讲解")}</span>
      </div>
      <div className={`webai-visual-grid${wide ? " is-wide" : ""}`} role="radiogroup" aria-label={t("选择图解画风")}>
        {WEB_AI_VISUAL_STYLES.map((style) => {
          const active = style.id === value;
          return (
            <button
              key={style.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`webai-visual-card${active ? " is-active" : ""}`}
              onClick={() => onChange(style.id)}
            >
              <span className="webai-visual-card-top">
                <i
                  className="webai-visual-swatch"
                  style={{ background: style.swatch }}
                  aria-hidden="true"
                />
                <strong>{locale === "en" ? style.labelEn : style.labelZh}</strong>
              </span>
              <small>{locale === "en" ? style.taglineEn : style.taglineZh}</small>
            </button>
          );
        })}
      </div>
      <input
        className="field webai-visual-custom"
        value={customHint}
        maxLength={200}
        onChange={(event) => onCustomHintChange(event.target.value)}
        placeholder={t("可选：自定义画面元素（如 四格漫画 / 横版 16:9 / 拟人讲师 / 深色底…）")}
      />
    </div>
  );
}
