"use client";

import { useState } from "react";
import { Check, MousePointerClick, Sparkles, Zap } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import type { AmbientEffectId, MotionPresetId } from "@/lib/visual-assets";

const MOTION_PRESETS: {
  id: MotionPresetId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  demoClass: string;
}[] = [
  {
    id: "tactile",
    nameZh: "磁吸弹性按压 · Tactile Spring",
    nameEn: "Tactile Spring Press",
    tagZh: "默认交互",
    tagEn: "Default",
    descZh: "Linear / Raycast 式克制阻尼按压与弹性回弹，按键反馈干脆利落不拖沓。",
    descEn: "Crisp damped micro-scale press and spring return inspired by Linear & Raycast.",
    demoClass: "demo-motion-tactile",
  },
  {
    id: "specular",
    nameZh: "流光扫边 · Specular Sweep",
    nameEn: "Specular Edge Sweep",
    tagZh: "高光交互",
    tagEn: "Specular",
    descZh: "悬停按钮与卡片时，边框泛起一道细腻暖橙高光流线，科技质感立显。",
    descEn: "A warm ember highlight glides smoothly across hovered buttons and cards.",
    demoClass: "demo-motion-specular",
  },
  {
    id: "levitation",
    nameZh: "玻璃浮升 · Glass Levitation",
    nameEn: "Glass Levitation",
    tagZh: "空间层次",
    tagEn: "Depth",
    descZh: "悬停时轻盈上浮 2px 并点亮顶部高光沿与柔和阴影，拉开立体卡片层次。",
    descEn: "Subtle 2px lift with luminous rim highlight and soft elevation shadow on hover.",
    demoClass: "demo-motion-levitation",
  },
  {
    id: "ripple",
    nameZh: "暖橙脉冲 · Ember Pulse",
    nameEn: "Ember Pulse Ring",
    tagZh: "点击反馈",
    tagEn: "Pulse",
    descZh: "点击交互元素时触发克制的暖橙外环脉冲扩散，操作确认感极强。",
    descEn: "Emits a crisp warm-ember outer pulse ring on click for unmistakable confirmation.",
    demoClass: "demo-motion-ripple",
  },
];

const AMBIENT_EFFECTS: {
  id: Exclude<AmbientEffectId, "none">;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "starlight",
    nameZh: "星尘微粒 · Starlight Dust",
    nameEn: "Starlight Dust Canvas",
    tagZh: "Canvas 60fps",
    tagEn: "Canvas 60fps",
    descZh: "极轻 60fps 漂浮微光星尘，搭配星空与动漫壁纸营造沉浸静谧的深夜写码氛围。",
    descEn: "Ultra-lightweight floating starlight particles that pair seamlessly with dark wallpapers.",
    previewClass: "preview-ambient-starlight",
  },
  {
    id: "embers",
    nameZh: "烈焰余烬 · Torch Embers",
    nameEn: "Rising Torch Embers",
    tagZh: "品牌专属",
    tagEn: "Brand Signature",
    descZh: "呼应 TorchCode 烈焰品牌色，柔和暖橙余烬从画布底部缓缓升腾闪烁。",
    descEn: "Warm #E06C38 ember sparks drifting softly upward in harmony with TorchCode's palette.",
    previewClass: "preview-ambient-embers",
  },
  {
    id: "aurora",
    nameZh: "极光氛围光晕 · Aurora Glow",
    nameEn: "Aurora Ambient Glow",
    tagZh: "纯 CSS GPU",
    tagEn: "GPU CSS",
    descZh: "画布顶部与边角缓慢呼吸的暖橙与翠绿极光柔雾，零 JS 开销且不遮挡文字。",
    descEn: "Slow-breathing warm ember & emerald aurora aura with zero JS overhead.",
    previewClass: "preview-ambient-aurora",
  },
  {
    id: "matrix",
    nameZh: "工程微点阵 · Blueprint Matrix",
    nameEn: "Blueprint Dot Matrix",
    tagZh: "精密底纹",
    tagEn: "Micro Texture",
    descZh: "精密暗哑工程点阵与周期性微光扫描，强化 AI 实验室与系统工程仪表盘质感。",
    descEn: "Precision engineering dot-grid texture with a calm periodic light scan.",
    previewClass: "preview-ambient-matrix",
  },
];

export const TOTAL_EFFECT_COUNT = MOTION_PRESETS.length + AMBIENT_EFFECTS.length;

export function VisualEffectsCatalog({
  motionPreset,
  ambientEffect,
  onSelectMotion,
  onToggleAmbient,
}: {
  motionPreset: MotionPresetId;
  ambientEffect: AmbientEffectId;
  onSelectMotion: (preset: MotionPresetId) => void;
  onToggleAmbient: (effect: AmbientEffectId) => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [pulseKey, setPulseKey] = useState(0);

  return (
    <section className="visual-effects-section" aria-label={t("动效与氛围特效库")}>
      <div className="visual-subsection-head">
        <h2>
          <MousePointerClick size={16} />
          {t("全站交互动效（悬停 / 点击实时试玩）")}
        </h2>
        <span>{t("将鼠标悬停或点击下方演示按钮即可直观感受不同交互手感，一键应用于整站")}</span>
      </div>

      <div className="visual-effect-grid">
        {MOTION_PRESETS.map((item) => {
          const active = motionPreset === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className="visual-effect-preview is-motion">
                <button
                  type="button"
                  key={item.id === "ripple" ? pulseKey : item.id}
                  className={`visual-motion-demo-btn ${item.demoClass}`}
                  onClick={() => {
                    playSfx("tick");
                    if (item.id === "ripple") setPulseKey((k) => k + 1);
                  }}
                >
                  <Zap size={14} />
                  {zh ? "悬停 / 点击试手感" : "Hover / Click Demo"}
                </button>
              </div>
              <div className="visual-effect-body">
                <div className="visual-font-card-top">
                  <strong>{zh ? item.nameZh : item.nameEn}</strong>
                  <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                </div>
                <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                <div className="visual-font-foot">
                  <button
                    type="button"
                    className={`visual-equip-btn${active ? " is-active" : ""}`}
                    onClick={() => onSelectMotion(item.id)}
                  >
                    {active && <Check size={13} />}
                    {active ? t("当前全站动效") : t("设为全站动效")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="visual-subsection-head">
        <h2>
          <Sparkles size={16} />
          {t("氛围装饰特效（粒子 / 极光 / 工程底纹）")}
        </h2>
        <span>{t("支持叠加于动漫壁纸或暗色画布之上，自动尊重系统减弱动画偏好")}</span>
      </div>

      <div className="visual-effect-grid">
        {AMBIENT_EFFECTS.map((item) => {
          const active = ambientEffect === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview ${item.previewClass}`} aria-hidden="true">
                <span className="visual-effect-orb orb-1" />
                <span className="visual-effect-orb orb-2" />
                <span className="visual-effect-orb orb-3" />
                <span className="visual-effect-orb orb-4" />
                <span className="visual-effect-orb orb-5" />
                <span className="visual-effect-scan" />
              </div>
              <div className="visual-effect-body">
                <div className="visual-font-card-top">
                  <strong>{zh ? item.nameZh : item.nameEn}</strong>
                  <span className="visual-font-tag">{zh ? item.tagZh : item.tagEn}</span>
                </div>
                <p className="visual-font-desc">{zh ? item.descZh : item.descEn}</p>
                <div className="visual-font-foot">
                  <button
                    type="button"
                    className={`visual-equip-btn${active ? " is-active" : ""}`}
                    onClick={() => onToggleAmbient(active ? "none" : item.id)}
                  >
                    {active && <Check size={13} />}
                    {active ? t("已开启（点击关闭）") : t("全站开启此特效")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
