"use client";

import { useState } from "react";
import { VisualAssetPager } from "./visual-asset-pager";
import {
  Check,
  CloudRain,
  Flame,
  Frame,
  Layers,
  MousePointer2,
  MousePointerClick,
  PartyPopper,
  Play,
  ScrollText,
  Sparkles,
  Wand2,
  Zap,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";
import {
  triggerCelebration,
  type AmbientEffectId,
  type CelebrationEffectId,
  type CursorEffectId,
  type MotionPresetId,
  type ScrollEffectId,
  type StyleEffectId,
  type TransitionPresetId,
  type VisualPreferences,
} from "@/lib/visual-assets";

const MOTION_PRESETS: {
  id: MotionPresetId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  demoLabelZh: string;
  demoLabelEn: string;
  demoClass: string;
}[] = [
  {
    id: "tactile",
    nameZh: "磁吸弹性按压 · Tactile Spring",
    nameEn: "Tactile Spring Press",
    tagZh: "默认交互",
    tagEn: "Default",
    descZh: "克制干脆的微缩放阻尼按压与弹性回弹，全站按钮、卡片与行点击瞬间利落。",
    descEn: "Crisp damped micro-scale press and spring return across all buttons and cards.",
    demoLabelZh: "按下试弹性回弹",
    demoLabelEn: "Press for Spring",
    demoClass: "demo-motion-tactile",
  },
  {
    id: "specular",
    nameZh: "流光扫边 · Specular Sweep",
    nameEn: "Specular Light Sweep",
    tagZh: "高光流线",
    tagEn: "Specular",
    descZh: "悬停全站按钮、标签与卡片时，一道亮暖橙流光横扫表面并点亮外沿高光。",
    descEn: "A luminous warm-ember light beam sweeps smoothly across hovered buttons and cards site-wide.",
    demoLabelZh: "滑过看流光横扫",
    demoLabelEn: "Hover for Beam",
    demoClass: "demo-motion-specular",
  },
  {
    id: "levitation",
    nameZh: "玻璃浮升 · Glass Levitation",
    nameEn: "Glass Levitation",
    tagZh: "立体浮空",
    tagEn: "Depth Lift",
    descZh: "悬停按钮与卡片时轻盈上浮并展开立体深阴影与顶部玻璃光沿，层次鲜明。",
    descEn: "Lifts cards and buttons smoothly on hover with luminous top rim and floating depth shadow.",
    demoLabelZh: "悬停感受浮空层次",
    demoLabelEn: "Hover to Levitate",
    demoClass: "demo-motion-levitation",
  },
  {
    id: "ripple",
    nameZh: "暖橙脉冲波纹 · Ember Ripple",
    nameEn: "Ember Click Ripple",
    tagZh: "点击扩散",
    tagEn: "Click Wave",
    descZh: "全站任意点击立即在指尖炸开一道暖橙能量光环波纹，每次操作都有清晰回应。",
    descEn: "Emits a crisp warm-ember energy ring at your pointer on every click across the entire site.",
    demoLabelZh: "点我释放波纹",
    demoLabelEn: "Click for Ripple",
    demoClass: "demo-motion-ripple",
  },
  {
    id: "jelly",
    nameZh: "Q弹果冻弹跳 · Anime Jelly",
    nameEn: "Anime Jelly Bounce",
    tagZh: "元气可爱",
    tagEn: "Playful Cute",
    descZh: "二次元 Q 弹果冻挤压与回弹动画，悬停和点击按钮都像戳一颗软糖一样好玩！",
    descEn: "Squishy rubber-band anime jelly bounce on hover and click — lively and irresistibly fun.",
    demoLabelZh: "戳我 Q 弹一下！",
    demoLabelEn: "Squish Me!",
    demoClass: "demo-motion-jelly",
  },
  {
    id: "neon",
    nameZh: "赛博霓虹光晕 · Cyber Neon",
    nameEn: "Cyber Neon Pulse",
    tagZh: "赛博电光",
    tagEn: "Cyber Tech",
    descZh: "悬停按钮与卡片瞬间点亮青蓝与暖橙双色霓虹外辉，赛博实验室气场拉满。",
    descEn: "Electrifies hovered buttons and cards with dual cyan-and-ember cyber neon edge glow.",
    demoLabelZh: "悬停点亮赛博霓虹",
    demoLabelEn: "Hover for Neon",
    demoClass: "demo-motion-neon",
  },
];

const TRANSITION_PRESETS: {
  id: TransitionPresetId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  animClass: string;
}[] = [
  {
    id: "fade-slide",
    nameZh: "丝滑浮入 · Smooth Slide",
    nameEn: "Smooth Upward Slide",
    tagZh: "默认转场",
    tagEn: "Default",
    descZh: "页面切屏与弹窗打开时克制上浮 10px 并柔和渐显，清爽利落不晃眼。",
    descEn: "Calm upward slide and opacity fade for pages, dialogs, and popovers.",
    animClass: "demo-trans-fade",
  },
  {
    id: "zoom-spring",
    nameZh: "弹性缩放弹出 · Spring Pop",
    nameEn: "Bouncy Spring Pop",
    tagZh: "活泼Q弹",
    tagEn: "Playful",
    descZh: "弹窗与页面切换带有轻微过冲弹簧缩放，像动漫界面一样充满生命力。",
    descEn: "Lively spring overshoot scale-in when switching views or opening modals.",
    animClass: "demo-trans-zoom",
  },
  {
    id: "blur-focus",
    nameZh: "景深对焦显影 · Lens Blur-In",
    nameEn: "Cinematic Lens Focus",
    tagZh: "电影质感",
    tagEn: "Cinematic",
    descZh: "从柔和虚焦迅速拉清至锐利画面，切页和弹窗极具摄影镜头高级感。",
    descEn: "Smooth blur-to-sharp camera focus transition for views and dialogs.",
    animClass: "demo-trans-blur",
  },
  {
    id: "cyber-wipe",
    nameZh: "扫描展开 · Tech Scan Wipe",
    nameEn: "Tech Scan Reveal",
    tagZh: "机甲科技",
    tagEn: "Sci-Fi",
    descZh: "沿横向光幕快速展开界面，搭配高达或赛博壁纸仿佛开启机甲战术 HUD。",
    descEn: "Crisp horizontal clip-path scan reveal inspired by mecha tactical HUDs.",
    animClass: "demo-trans-wipe",
  },
];

const CURSOR_EFFECTS: {
  id: Exclude<CursorEffectId, "none">;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "sparkle",
    nameZh: "星光魔法尾迹 · Anime Sparkles",
    nameEn: "Magic Star Sparkle Trail",
    tagZh: "二次元可爱",
    tagEn: "Anime Cute",
    descZh: "移动鼠标时指尖洒下闪烁的四芒星光粒子，像魔法少女或动漫主角滑过画布。",
    descEn: "Scatters twinkling 4-point anime stars trailing smoothly behind your pointer.",
    previewClass: "preview-cursor-sparkle",
  },
  {
    id: "sakura",
    nameZh: "樱花花瓣跟随 · Petal Drift",
    nameEn: "Sakura Petal Trail",
    tagZh: "浪漫季节",
    tagEn: "Seasonal",
    descZh: "指针划过之处轻轻飘落粉嫩樱花花瓣，温柔治愈且完全不遮挡点击。",
    descEn: "Gentle pink cherry blossom petals drift gracefully off your cursor movement.",
    previewClass: "preview-cursor-sakura",
  },
  {
    id: "spotlight",
    nameZh: "暖光聚光光晕 · Ambient Spotlight",
    nameEn: "Ambient Pointer Spotlight",
    tagZh: "质感氛围",
    tagEn: "Ambient",
    descZh: "一团柔和的暖橙与翠绿环境光晕随指针轻缓流动，像手电筒照亮暗哑玻璃面板。",
    descEn: "A soft ember-emerald ambient aura follows your cursor smoothly over dark surfaces.",
    previewClass: "preview-cursor-spotlight",
  },
  {
    id: "reticle",
    nameZh: "精密准星光环 · Precision Reticle",
    nameEn: "Cyber Precision Reticle",
    tagZh: "机甲科技",
    tagEn: "Tech HUD",
    descZh: "带弹簧阻尼延迟的翠绿精密外环跟随指针，点击时绽放雷达脉冲圈。",
    descEn: "Smooth spring-lagging emerald HUD ring with radar pulse rings on click.",
    previewClass: "preview-cursor-reticle",
  },
];

const STYLE_EFFECTS: {
  id: Exclude<StyleEffectId, "none">;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "gradient-title",
    nameZh: "流光渐变标题 · Flowing Gradient",
    nameEn: "Flowing Gradient Headings",
    tagZh: "流光文字",
    tagEn: "Gradient Text",
    descZh: "全站 H1/H2 大标题点亮缓缓流动的烈焰金橙渐变色，每一页主标题都醒目吸睛。",
    descEn: "Infuses main headings with an animated ember-gold-coral gradient sheen site-wide.",
    previewClass: "preview-style-gradient",
  },
  {
    id: "neon-border",
    nameZh: "霓虹流光描边 · Prism Rim",
    nameEn: "Cyber Prism Borders",
    tagZh: "电光边框",
    tagEn: "Neon Rim",
    descZh: "全站主卡片与悬停卡片亮起细腻的霓虹青橙棱镜边光，层次感与未来感倍增。",
    descEn: "Adds luminous cyan-ember prism edge lighting to primary and hovered cards.",
    previewClass: "preview-style-neon",
  },
  {
    id: "pixel-frame",
    nameZh: "复古像素硬边 · 8-Bit Frame",
    nameEn: "Retro 8-Bit Pixel Borders",
    tagZh: "复古游戏",
    tagEn: "Pixel Art",
    descZh: "将卡片与按钮切换为硬朗的像素阶梯偏移投影，搭配像素字体直接变身掌机 RPG！",
    descEn: "Applies crisp stepped 8-bit pixel drop-shadows to cards and buttons — pairs with pixel fonts.",
    previewClass: "preview-style-pixel",
  },
  {
    id: "soft-glow",
    nameZh: "星光柔焦文字 · Soft Glow",
    nameEn: "Soft Luminous Text",
    tagZh: "梦幻氛围",
    tagEn: "Dreamy",
    descZh: "为标题与高亮数字添加柔和暖光光晕，搭配深色星空或动漫壁纸格外温柔。",
    descEn: "Wraps titles and key metrics in a gentle luminous glow ideal for night study.",
    previewClass: "preview-style-glow",
  },
];

const SCROLL_EFFECTS: {
  id: Exclude<ScrollEffectId, "none">;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "progress-bar",
    nameZh: "顶部阅读进度光条 · Scroll Ribbon",
    nameEn: "Top Scroll Progress Ribbon",
    tagZh: "实用动态",
    tagEn: "Progress",
    descZh: "页面顶部常驻一条 2.5px 烈焰渐变发光进度条，浏览长题库、文档或许愿池一目了然。",
    descEn: "A sleek 2.5px ember-emerald progress bar at the viewport top tracks scroll depth live.",
    previewClass: "preview-scroll-ribbon",
  },
  {
    id: "card-reveal",
    nameZh: "柔和入场动态 · Gentle Cascade",
    nameEn: "Gentle Stagger Cascade",
    tagZh: "流畅滚动",
    tagEn: "Cascade",
    descZh: "卡片与列表面板渲染时带轻快柔和的浮现节奏，长列表切换页面更加顺滑自然。",
    descEn: "Cards and panels gently glide into place as views load and update.",
    previewClass: "preview-scroll-cascade",
  },
];

const CELEBRATION_EFFECTS: {
  id: CelebrationEffectId;
  nameZh: string;
  nameEn: string;
  tagZh: string;
  tagEn: string;
  descZh: string;
  descEn: string;
  previewClass: string;
}[] = [
  {
    id: "confetti",
    nameZh: "彩色礼花弹 · Confetti Pop",
    nameEn: "Festive Confetti Burst",
    tagZh: "欢快庆祝",
    tagEn: "Festive",
    descZh: "刷题 AC、提交许愿或达成里程碑时绽放缤纷礼花，成就感瞬间拉满！",
    descEn: "Colorful confetti bursts across the viewport when solving problems or shipping wishes.",
    previewClass: "preview-celeb-confetti",
  },
  {
    id: "sakura-burst",
    nameZh: "樱花吹雪祝贺 · Sakura Shower",
    nameEn: "Anime Sakura Shower",
    tagZh: "动漫浪漫",
    tagEn: "Anime",
    descZh: "完成任务时漫天粉樱花瓣旋转纷飞，满满日式动漫通关仪式感。",
    descEn: "A flurry of swirling pink cherry blossom petals celebrates every milestone.",
    previewClass: "preview-celeb-sakura",
  },
  {
    id: "ember-sparks",
    nameZh: "烈焰火花喷泉 · Torch Sparks",
    nameEn: "Torch Ember Fireworks",
    tagZh: "品牌专属",
    tagEn: "Brand",
    descZh: "金色与烈焰橙火花冲天绽放，呼应 TorchCode 火炬精神，热血燃爆！",
    descEn: "Blazing golden-ember TorchCode sparks erupt in celebration.",
    previewClass: "preview-celeb-ember",
  },
  {
    id: "pixel-xp",
    nameZh: "像素升级 +100 XP · Level Up!",
    nameEn: "8-Bit +100 XP Level Up",
    tagZh: "游戏升级",
    tagEn: "RPG Game",
    descZh: "弹出复古像素金字「+100 XP ★」与彩星爆发，做完每道题都像游戏升级！",
    descEn: "Pops a retro golden '+100 XP ★' RPG banner with pixel stars on completion.",
    previewClass: "preview-celeb-xp",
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
    id: "sakura",
    nameZh: "春日樱吹雪 · Falling Sakura",
    nameEn: "Drifting Sakura Petals",
    tagZh: "季节浪漫",
    tagEn: "Spring",
    descZh: "全屏缓缓飘舞的柔和樱花花瓣，搭配芙莉莲、甘雨或 Claude 暖阳壁纸温柔治愈。",
    descEn: "Soft pink sakura petals gently drifting across the workspace — pure spring anime mood.",
    previewClass: "preview-ambient-sakura",
  },
  {
    id: "snow",
    nameZh: "冬日柔雪 · Cozy Snowfall",
    nameEn: "Cozy Winter Snowfall",
    tagZh: "冬季治愈",
    tagEn: "Winter",
    descZh: "轻盈微光雪花徐徐飘落，配龙猫星夜或极光露台，安静得像冬夜壁炉旁写代码。",
    descEn: "Soft glowing winter snowflakes gliding calmly over your workspace.",
    previewClass: "preview-ambient-snow",
  },
  {
    id: "rain",
    nameZh: "赛博霓虹细雨 · Cyber Rain",
    nameEn: "Neon Cyber Rain",
    tagZh: "雨夜赛博",
    tagEn: "Cyberpunk",
    descZh: "细腻斜落的青蓝霓虹雨丝，与雨夜赛博书房、高达或宇智波鼬壁纸氛围绝佳。",
    descEn: "Atmospheric diagonal cyan rain streaks pairing effortlessly with dark cyber scenes.",
    previewClass: "preview-ambient-rain",
  },
  {
    id: "starlight",
    nameZh: "星尘微粒 · Starlight Dust",
    nameEn: "Starlight Dust Canvas",
    tagZh: "星空沉浸",
    tagEn: "Starlight",
    descZh: "极轻 60fps 漂浮微光星尘，搭配 DeepSeek 鲸鱼娘与星空壁纸静谧唯美。",
    descEn: "Ultra-lightweight floating starlight particles pairing with night & cosmic wallpapers.",
    previewClass: "preview-ambient-starlight",
  },
  {
    id: "embers",
    nameZh: "烈焰余烬 · Torch Embers",
    nameEn: "Rising Torch Embers",
    tagZh: "品牌专属",
    tagEn: "Brand",
    descZh: "暖橙余烬从画布底部缓缓升腾闪烁，搭配暗黑君王或路飞壁纸热血十足。",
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
    tagEn: "Blueprint",
    descZh: "清晰精密的工程点阵与周期性暖橙扫描光带，强化 AI 实验室与仪表盘质感。",
    descEn: "High-clarity engineering dot-grid matrix with a crisp periodic amber scan beam.",
    previewClass: "preview-ambient-matrix",
  },
];

export const TOTAL_EFFECT_COUNT =
  MOTION_PRESETS.length +
  TRANSITION_PRESETS.length +
  CURSOR_EFFECTS.length +
  STYLE_EFFECTS.length +
  SCROLL_EFFECTS.length +
  CELEBRATION_EFFECTS.length +
  AMBIENT_EFFECTS.length;

type EffectSectionId = "all" | "motion" | "transition" | "cursor" | "style" | "celebration" | "scroll" | "ambient";

const ALL_EFFECT_SECTIONS: Exclude<EffectSectionId, "all">[] = [
  "motion",
  "transition",
  "cursor",
  "style",
  "celebration",
  "scroll",
  "ambient",
];
const EFFECT_SECTIONS_PER_PAGE = 2;

export function VisualEffectsCatalog({
  prefs,
  onUpdate,
}: {
  prefs: VisualPreferences;
  onUpdate: (partial: Partial<VisualPreferences>, toastMsg: string) => void;
}) {
  const { t, locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [pulseKey, setPulseKey] = useState(0);
  const [transPlayKeys, setTransPlayKeys] = useState<Record<string, number>>({});
  const [sectionFilter, setSectionFilter] = useState<EffectSectionId>("all");
  const [page, setPage] = useState(1);

  const visibleSections =
    sectionFilter === "all"
      ? ALL_EFFECT_SECTIONS.slice((page - 1) * EFFECT_SECTIONS_PER_PAGE, page * EFFECT_SECTIONS_PER_PAGE)
      : [sectionFilter];
  const totalPages =
    sectionFilter === "all" ? Math.ceil(ALL_EFFECT_SECTIONS.length / EFFECT_SECTIONS_PER_PAGE) : 1;

  return (
    <section className="visual-effects-section" aria-label={t("动效与氛围特效库")}>
      <div className="visual-filter-bar" role="tablist" aria-label={t("动效分类")}>
        {[
          { id: "all" as const, zh: `全部动效 (${TOTAL_EFFECT_COUNT})`, en: `All FX (${TOTAL_EFFECT_COUNT})` },
          { id: "motion" as const, zh: `交互手感 (${MOTION_PRESETS.length})`, en: `Hover & Click (${MOTION_PRESETS.length})` },
          { id: "transition" as const, zh: `转场 (${TRANSITION_PRESETS.length})`, en: `Transitions (${TRANSITION_PRESETS.length})` },
          { id: "cursor" as const, zh: `鼠标拖尾 (${CURSOR_EFFECTS.length})`, en: `Cursor (${CURSOR_EFFECTS.length})` },
          { id: "style" as const, zh: `文字边框 (${STYLE_EFFECTS.length})`, en: `Text & Rim (${STYLE_EFFECTS.length})` },
          { id: "celebration" as const, zh: `庆祝反馈 (${CELEBRATION_EFFECTS.length})`, en: `Celebration (${CELEBRATION_EFFECTS.length})` },
          { id: "scroll" as const, zh: `滚动动态 (${SCROLL_EFFECTS.length})`, en: `Scroll (${SCROLL_EFFECTS.length})` },
          { id: "ambient" as const, zh: `氛围天气 (${AMBIENT_EFFECTS.length})`, en: `Ambient (${AMBIENT_EFFECTS.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={sectionFilter === tab.id}
            className={`visual-filter-pill${sectionFilter === tab.id ? " is-active" : ""}`}
            onClick={() => {
              playSfx("tick");
              setSectionFilter(tab.id);
              setPage(1);
            }}
          >
            {zh ? tab.zh : tab.en}
          </button>
        ))}
      </div>

      {/* 1. Hover & Click Interactions */}
      {visibleSections.includes("motion") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <MousePointerClick size={16} />
          {zh ? `悬停与点击交互手感 (${MOTION_PRESETS.length})` : `Hover & Click Feel (${MOTION_PRESETS.length})`}
        </h2>
        <span>{t("所见即所得：选定后立即作用于全站所有按钮、卡片、导航与列表行")}</span>
      </div>
      <div className="visual-effect-grid">
        {MOTION_PRESETS.map((item) => {
          const active = prefs.motionPreset === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview is-motion preview-stage-${item.id}`}>
                <button
                  type="button"
                  key={item.id === "ripple" ? pulseKey : item.id}
                  className={`visual-motion-demo-btn ${item.demoClass}`}
                  onClick={() => {
                    playSfx("tick");
                    if (item.id === "ripple") setPulseKey((k) => k + 1);
                  }}
                >
                  {item.id === "jelly" ? <Sparkles size={14} /> : item.id === "neon" ? <Flame size={14} /> : <Zap size={14} />}
                  {zh ? item.demoLabelZh : item.demoLabelEn}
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
                    onClick={() =>
                      onUpdate(
                        { motionPreset: item.id },
                        zh ? `全站已切换交互手感：${item.nameZh}` : `Equipped motion: ${item.nameEn}`,
                      )
                    }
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

      {/* 2. Page & Modal Transitions */}
      </>
      )}
      {visibleSections.includes("transition") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <Layers size={16} />
          {zh ? `页面与弹窗转场 (${TRANSITION_PRESETS.length})` : `Page & Modal Transitions (${TRANSITION_PRESETS.length})`}
        </h2>
        <span>{t("点击预览框可重播转场，选定后全站切页与弹窗立即生效")}</span>
      </div>
      <div className="visual-effect-grid is-four">
        {TRANSITION_PRESETS.map((item) => {
          const active = prefs.transitionPreset === item.id;
          const runKey = transPlayKeys[item.id] ?? 0;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <button
                type="button"
                className="visual-effect-preview is-transition"
                onClick={() => {
                  playSfx("tick");
                  setTransPlayKeys((prev) => ({ ...prev, [item.id]: (prev[item.id] ?? 0) + 1 }));
                }}
              >
                <div key={runKey} className={`visual-trans-mock ${item.animClass}`}>
                  <div className="visual-trans-mock-bar" />
                  <div className="visual-trans-mock-lines">
                    <span />
                    <span className="short" />
                  </div>
                </div>
                <span className="visual-preview-replay-chip">
                  <Play size={11} />
                  {zh ? "点我重播" : "Replay"}
                </span>
              </button>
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
                    onClick={() =>
                      onUpdate(
                        { transitionPreset: item.id },
                        zh ? `全站已切换转场：${item.nameZh}` : `Equipped transition: ${item.nameEn}`,
                      )
                    }
                  >
                    {active && <Check size={13} />}
                    {active ? t("当前转场") : t("设为全站转场")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* 3. Cursor Trails & Follow Effects */}
      </>
      )}
      {visibleSections.includes("cursor") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <MousePointer2 size={16} />
          {zh ? `鼠标跟随与拖尾特效 (${CURSOR_EFFECTS.length})` : `Cursor Trails & Follow (${CURSOR_EFFECTS.length})`}
        </h2>
        <span>{t("开启后移动鼠标即可全站看到跟随特效，再次点击随时关闭")}</span>
      </div>
      <div className="visual-effect-grid is-four">
        {CURSOR_EFFECTS.map((item) => {
          const active = prefs.cursorEffect === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview ${item.previewClass}`} aria-hidden="true">
                <span className="cursor-trail-node n1" />
                <span className="cursor-trail-node n2" />
                <span className="cursor-trail-node n3" />
                <span className="cursor-trail-node n4" />
                <span className="cursor-trail-pointer" />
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
                    onClick={() =>
                      onUpdate(
                        { cursorEffect: active ? "none" : item.id },
                        active
                          ? (zh ? "已关闭鼠标跟随特效" : "Disabled cursor effect")
                          : (zh ? `已开启鼠标特效：${item.nameZh}` : `Enabled cursor: ${item.nameEn}`),
                      )
                    }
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

      {/* 4. Text & Border Effects */}
      </>
      )}
      {visibleSections.includes("style") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <Frame size={16} />
          {zh ? `文字与边框视觉特效 (${STYLE_EFFECTS.length})` : `Text & Border Effects (${STYLE_EFFECTS.length})`}
        </h2>
        <span>{t("为全站标题、主卡片与按钮赋予流光、霓虹或复古像素质感")}</span>
      </div>
      <div className="visual-effect-grid is-four">
        {STYLE_EFFECTS.map((item) => {
          const active = prefs.styleEffect === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview ${item.previewClass}`} aria-hidden="true">
                <div className="visual-style-mock">
                  <strong>TorchCode</strong>
                  <span>Tensor · Craft</span>
                </div>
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
                    onClick={() =>
                      onUpdate(
                        { styleEffect: active ? "none" : item.id },
                        active
                          ? (zh ? "已恢复默认文字与边框" : "Restored clean text & borders")
                          : (zh ? `已开启特效：${item.nameZh}` : `Enabled style: ${item.nameEn}`),
                      )
                    }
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

      {/* 5. Completion Celebrations + Scroll Dynamics */}
      </>
      )}
      {visibleSections.includes("celebration") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <PartyPopper size={16} />
          {zh ? `完成庆祝反馈 (${CELEBRATION_EFFECTS.length})` : `Completion Celebrations (${CELEBRATION_EFFECTS.length})`}
        </h2>
        <span>{t("点「试放庆祝」立刻满屏试玩！提交许愿与通过题目时自动触发")}</span>
      </div>
      <div className="visual-effect-grid is-four">
        {CELEBRATION_EFFECTS.map((item) => {
          const active = prefs.celebrationEffect === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview ${item.previewClass}`}>
                <button
                  type="button"
                  className="visual-celeb-test-btn"
                  onClick={() => {
                    playSfx("tick");
                    triggerCelebration(item.id);
                  }}
                >
                  <Wand2 size={14} />
                  {zh ? "点我试放庆祝！" : "Test Celebration!"}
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
                    onClick={() => {
                      triggerCelebration(item.id);
                      onUpdate(
                        { celebrationEffect: item.id },
                        zh ? `已设为默认庆祝特效：${item.nameZh}` : `Equipped celebration: ${item.nameEn}`,
                      );
                    }}
                  >
                    {active && <Check size={13} />}
                    {active ? t("当前庆祝反馈") : t("设为庆祝反馈")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* 6. Scroll Dynamics */}
      </>
      )}
      {visibleSections.includes("scroll") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <ScrollText size={16} />
          {zh ? `滚动与入场动态 (${SCROLL_EFFECTS.length})` : `Scroll & Reveal Dynamics (${SCROLL_EFFECTS.length})`}
        </h2>
        <span>{t("增强长列表与文档阅读时的进度感知与入场顺滑感")}</span>
      </div>
      <div className="visual-effect-grid">
        {SCROLL_EFFECTS.map((item) => {
          const active = prefs.scrollEffect === item.id;
          return (
            <article key={item.id} className={`visual-effect-card${active ? " is-active" : ""}`}>
              <div className={`visual-effect-preview ${item.previewClass}`} aria-hidden="true">
                {item.id === "progress-bar" ? (
                  <div className="preview-ribbon-stage">
                    <div className="preview-ribbon-bar" />
                    <div className="preview-ribbon-skeleton" />
                    <div className="preview-ribbon-skeleton short" />
                  </div>
                ) : (
                  <div className="preview-cascade-stage">
                    <span className="c1" />
                    <span className="c2" />
                    <span className="c3" />
                  </div>
                )}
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
                    onClick={() =>
                      onUpdate(
                        { scrollEffect: active ? "none" : item.id },
                        active
                          ? (zh ? "已关闭滚动动态" : "Disabled scroll dynamics")
                          : (zh ? `已开启滚动动态：${item.nameZh}` : `Enabled scroll FX: ${item.nameEn}`),
                      )
                    }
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

      {/* 7. Ambient Weather, Seasons & Tech Backdrops */}
      </>
      )}
      {visibleSections.includes("ambient") && (
      <>
      <div className="visual-subsection-head">
        <h2>
          <CloudRain size={16} />
          {zh ? `氛围背景与季节天气 (${AMBIENT_EFFECTS.length})` : `Ambient & Seasonal Weather (${AMBIENT_EFFECTS.length})`}
        </h2>
        <span>{t("支持樱花、飘雪、霓虹细雨、星尘、余烬、极光与清晰工程点阵，可叠加于任意动漫壁纸之上")}</span>
      </div>
      <div className="visual-effect-grid">
        {AMBIENT_EFFECTS.map((item) => {
          const active = prefs.ambientEffect === item.id;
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
                    onClick={() =>
                      onUpdate(
                        { ambientEffect: active ? "none" : item.id },
                        active
                          ? (zh ? "已关闭全站氛围特效" : "Disabled ambient effect")
                          : (zh ? `已开启全站氛围：${item.nameZh}` : `Enabled ambient: ${item.nameEn}`),
                      )
                    }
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
      </>
      )}

      <VisualAssetPager
        page={page}
        totalPages={totalPages}
        totalItems={ALL_EFFECT_SECTIONS.length}
        pageSize={EFFECT_SECTIONS_PER_PAGE}
        onChange={setPage}
        label={zh ? "动效分区分页" : "Motion & FX sections pagination"}
      />
    </section>
  );
}
