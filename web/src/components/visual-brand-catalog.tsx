"use client";

import { useState } from "react";
import { Check, Copy, Layers, Palette, RotateCcw, Shapes, Sparkles, Type } from "lucide-react";
import { toast } from "sonner";
import { BRAND_EDITIONS, type BrandEdition } from "@/lib/brand-editions";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import { type VisualPreferences } from "@/lib/visual-assets";

export function VisualBrandCatalog({
  prefs,
  onUpdate,
}: {
  prefs: VisualPreferences;
  onUpdate: (partial: Partial<VisualPreferences>, message: string) => void;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const activeId = prefs.brandEdition || "default";
  const [selectedId, setSelectedId] = useState(activeId);
  const selected: BrandEdition =
    BRAND_EDITIONS.find((b) => b.id === selectedId) || BRAND_EDITIONS[0];
  const isApplied = activeId === selected.id;

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      playSfx("tick");
      toast.success(zh ? `已复制 ${label}` : `Copied ${label}`);
    } catch {
      toast.error(zh ? "复制失败" : "Copy failed");
    }
  }

  function applyWholeSite(edition: BrandEdition) {
    playSfx("success");
    onUpdate(
      edition.wholeSitePatch,
      edition.id === "default"
        ? zh
          ? "已一键切回 TorchCode 原厂整站风格"
          : "Switched whole site back to TorchCode default"
        : zh
          ? `已一键切换整站为 ${edition.name} 整套数字资产（色彩、字体、组件与图标同步生效）`
          : `Applied ${edition.name} whole-site edition (palette, fonts, components & icons)`,
    );
  }

  return (
    <section className="brand-studio-wrap" aria-label={zh ? "品牌整套数字资产" : "Brand Design Editions"}>
      <div className="brand-picker-rail" role="tablist" aria-label={zh ? "选择品牌整套资产" : "Select brand edition"}>
        {BRAND_EDITIONS.map((edition) => {
          const isSel = edition.id === selected.id;
          const isCur = edition.id === activeId;
          return (
            <button
              key={edition.id}
              type="button"
              role="tab"
              aria-selected={isSel}
              className={`brand-picker-card${isSel ? " is-selected" : ""}${isCur ? " is-active" : ""}`}
              onClick={() => {
                playSfx("tick");
                setSelectedId(edition.id);
              }}
            >
              <span
                className="brand-picker-mark"
                style={{
                  background: edition.preview.surface,
                  borderColor: edition.preview.border,
                  color: edition.preview.primary,
                }}
                dangerouslySetInnerHTML={{ __html: edition.markSvg }}
              />
              <span className="brand-picker-info">
                <span className="brand-picker-name-row">
                  <strong>{edition.name}</strong>
                  {isCur && (
                    <span className="brand-active-pill">
                      <Check size={11} />
                      {zh ? "整站生效中" : "Active"}
                    </span>
                  )}
                </span>
                <span className="brand-picker-dots" aria-hidden="true">
                  <i style={{ background: edition.preview.canvas }} />
                  <i style={{ background: edition.preview.surface }} />
                  <i style={{ background: edition.preview.primary }} />
                  <i style={{ background: edition.preview.accent }} />
                </span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="brand-kit-stage">
        <div className="brand-kit-banner">
          <div className="brand-kit-banner-left">
            <span
              className="brand-kit-emblem"
              style={{
                background: selected.preview.surface,
                borderColor: selected.preview.border,
                color: selected.preview.primary,
              }}
              dangerouslySetInnerHTML={{ __html: selected.markSvg }}
            />
            <div>
              <div className="brand-kit-title-row">
                <h2>{selected.name} {zh ? "整套数字资产" : "Complete Edition"}</h2>
                <span className="brand-kit-count-tag">
                  {zh ? "色彩 · 字体 · 组件 · 图标" : "Colors · Fonts · Components · Icons"}
                </span>
              </div>
              <p>{zh ? selected.summaryZh : selected.summaryEn}</p>
            </div>
          </div>

          <div className="brand-kit-actions">
            {activeId !== "default" && selected.id !== "default" && (
              <button
                type="button"
                className="button"
                onClick={() => applyWholeSite(BRAND_EDITIONS[BRAND_EDITIONS.length - 1])}
              >
                <RotateCcw size={14} />
                {zh ? "切回默认" : "Switch Back"}
              </button>
            )}
            <button
              type="button"
              className="button button-primary"
              disabled={isApplied}
              onClick={() => applyWholeSite(selected)}
            >
              {isApplied ? <Check size={14} /> : <Sparkles size={14} />}
              {isApplied
                ? zh
                  ? `当前整站已是 ${selected.name} 风格`
                  : `${selected.name} Active Site-Wide`
                : selected.id === "default"
                  ? zh
                    ? "一键切回 TorchCode 默认风格"
                    : "Switch Back to TorchCode Default"
                  : zh
                    ? `一键切换整站为 ${selected.name}`
                    : `Apply ${selected.name} Whole Site`}
            </button>
          </div>
        </div>

        <div className="brand-kit-grid">
          {/* 1. Color Palette */}
          <article className="brand-pillar-card">
            <div className="brand-pillar-head">
              <Palette size={15} />
              <h3>{zh ? "色彩体系" : "Color Palette"}</h3>
              <span>{selected.palette.length}</span>
            </div>
            <div className="brand-swatch-grid">
              {selected.palette.map((sw) => (
                <button
                  key={sw.hex + sw.roleEn}
                  type="button"
                  className="brand-swatch-tile"
                  onClick={() => void copyText(sw.hex, sw.hex)}
                  title={zh ? `点击复制 ${sw.hex}` : `Click to copy ${sw.hex}`}
                >
                  <span className="brand-swatch-chip" style={{ background: sw.hex }} />
                  <span className="brand-swatch-meta">
                    <strong>{zh ? sw.roleZh : sw.roleEn}</strong>
                    <code>{sw.hex}</code>
                  </span>
                  <Copy size={12} className="brand-swatch-copy" />
                </button>
              ))}
            </div>
          </article>

          {/* 2. Components */}
          <article className="brand-pillar-card">
            <div className="brand-pillar-head">
              <Layers size={15} />
              <h3>{zh ? "核心组件套件" : "Component Kit"}</h3>
              <span>{selected.preview.radius}</span>
            </div>
            <div
              className="brand-comp-sandbox"
              style={{
                background: selected.preview.canvas,
                borderColor: selected.preview.border,
                borderRadius: selected.preview.radius,
                color: selected.preview.ink,
              }}
            >
              <div className="brand-comp-tabs" style={{ borderBottomColor: selected.preview.border }}>
                <span style={{ color: selected.preview.ink, borderBottomColor: selected.preview.tabAccent }}>
                  {zh ? "代码" : "Code"}
                </span>
                <span style={{ color: selected.preview.muted }}>{zh ? "题库" : "Problems"}</span>
                <span style={{ color: selected.preview.muted }}>{zh ? "项目" : "Projects"}</span>
              </div>
              <div
                className="brand-comp-surface"
                style={{
                  background: selected.preview.surface,
                  borderColor: selected.preview.border,
                  borderRadius: selected.preview.radius,
                }}
              >
                <div className="brand-comp-input" style={{ background: selected.preview.canvas, borderColor: selected.preview.border, color: selected.preview.muted, borderRadius: selected.preview.radius }}>
                  {zh ? "搜索算子、项目或文件…" : "Search kernels, projects…"}
                </div>
                <div className="brand-comp-btns">
                  <span
                    className="brand-comp-btn-primary"
                    style={{
                      background: selected.preview.primary,
                      color: selected.preview.primaryText,
                      borderRadius: selected.preview.buttonRadius,
                    }}
                  >
                    {zh ? "主操作" : "Primary"}
                  </span>
                  <span
                    className="brand-comp-btn-secondary"
                    style={{
                      background: selected.preview.elevated,
                      borderColor: selected.preview.border,
                      color: selected.preview.ink,
                      borderRadius: selected.preview.buttonRadius,
                    }}
                  >
                    {zh ? "次操作" : "Secondary"}
                  </span>
                </div>
              </div>
            </div>
            <ul className="brand-comp-specs">
              <li>{zh ? selected.componentNotes.cardZh : selected.componentNotes.cardEn}</li>
              <li>{zh ? selected.componentNotes.buttonZh : selected.componentNotes.buttonEn}</li>
              <li>{zh ? selected.componentNotes.inputZh : selected.componentNotes.inputEn}</li>
            </ul>
          </article>

          {/* 3. Typography */}
          <article className="brand-pillar-card">
            <div className="brand-pillar-head">
              <Type size={15} />
              <h3>{zh ? "字体与排版" : "Typography"}</h3>
              <span>{selected.typography.uiLabel}</span>
            </div>
            <div
              className="brand-type-specimen"
              style={{
                background: selected.preview.canvas,
                borderColor: selected.preview.border,
                borderRadius: selected.preview.radius,
                color: selected.preview.ink,
              }}
            >
              <div className="brand-type-badges">
                <span>UI · {selected.typography.uiLabel}</span>
                <span>Code · {selected.typography.codeLabel}</span>
              </div>
              <p className={`brand-type-heading is-font-${selected.wholeSitePatch.uiFont}`}>
                {zh ? selected.typography.sampleHeadingZh : selected.typography.sampleHeadingEn}
              </p>
              <code
                className="brand-type-code"
                style={{
                  background: selected.preview.surface,
                  borderColor: selected.preview.border,
                  color: selected.preview.accent,
                }}
              >
                {selected.typography.sampleCode}
              </code>
            </div>
          </article>

          {/* 4. Authentic Brand Icon Pack */}
          <article className="brand-pillar-card">
            <div className="brand-pillar-head">
              <Shapes size={15} />
              <h3>{zh ? "专属图标集" : "Icon Set"}</h3>
              <span>{selected.icons.length} · {selected.componentNotes.iconStroke}</span>
            </div>
            <div className="brand-icon-grid">
              {selected.icons.map((ic) => (
                <button
                  key={ic.id}
                  type="button"
                  className="brand-icon-cell"
                  style={{
                    background: selected.preview.canvas,
                    borderColor: selected.preview.border,
                    color: selected.preview.ink,
                    borderRadius: selected.preview.radius,
                  }}
                  onClick={() => void copyText(ic.svg, `${selected.name} ${ic.label} SVG`)}
                  title={zh ? `点击复制 ${ic.label} SVG` : `Copy ${ic.label} SVG`}
                >
                  <span
                    className="brand-icon-glyph"
                    style={{ color: selected.preview.accent }}
                    dangerouslySetInnerHTML={{ __html: ic.svg }}
                  />
                  <span>{ic.label}</span>
                </button>
              ))}
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
