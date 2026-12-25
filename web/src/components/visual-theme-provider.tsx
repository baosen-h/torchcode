"use client";

import { useEffect, useRef, useState } from "react";
import {
  applyVisualPreferencesToDocument,
  CELEBRATION_EVENT,
  readVisualPreferences,
  VISUAL_EVENT,
  type AmbientEffectId,
  type CelebrationEffectId,
  type CursorEffectId,
  type VisualPreferences,
} from "@/lib/visual-assets";

type CanvasAmbientMode = "starlight" | "embers" | "sakura" | "snow" | "rain";

function AmbientParticleCanvas({ mode }: { mode: CanvasAmbientMode }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const count = mode === "rain" ? 72 : mode === "sakura" ? 34 : mode === "snow" ? 48 : mode === "embers" ? 34 : 46;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r:
        mode === "sakura" ? 4.2 + Math.random() * 4.5 :
        mode === "snow" ? 1.6 + Math.random() * 2.8 :
        mode === "rain" ? 12 + Math.random() * 14 :
        mode === "embers" ? 1.3 + Math.random() * 2.2 :
        0.9 + Math.random() * 1.7,
      vx:
        mode === "sakura" ? 0.45 + Math.random() * 0.75 :
        mode === "snow" ? (Math.random() - 0.5) * 0.4 :
        mode === "rain" ? -1.8 :
        mode === "embers" ? (Math.random() - 0.5) * 0.35 :
        (Math.random() - 0.5) * 0.16,
      vy:
        mode === "sakura" ? 0.65 + Math.random() * 0.85 :
        mode === "snow" ? 0.55 + Math.random() * 0.95 :
        mode === "rain" ? 9.5 + Math.random() * 5.5 :
        mode === "embers" ? -(0.34 + Math.random() * 0.58) :
        (Math.random() - 0.5) * 0.14,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.04,
    }));

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        p.phase += 0.025;
        p.rot += p.vrot;
        p.x += p.vx + (mode === "sakura" || mode === "snow" ? Math.sin(p.phase) * 0.35 : 0);
        p.y += p.vy;

        if (p.y < -20) { p.y = canvas.height + 16; p.x = Math.random() * canvas.width; }
        if (p.y > canvas.height + 20) { p.y = -16; p.x = Math.random() * canvas.width; }
        if (p.x < -20) p.x = canvas.width + 16;
        if (p.x > canvas.width + 20) p.x = -16;

        const alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(p.phase));
        if (mode === "sakura") {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = `rgba(255, 179, 206, ${(alpha * 0.85).toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (mode === "snow") {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(235, 245, 255, ${(alpha * 0.78).toFixed(2)})`;
          ctx.shadowBlur = 8;
          ctx.shadowColor = "rgba(186, 224, 255, 0.55)";
          ctx.fill();
        } else if (mode === "rain") {
          ctx.strokeStyle = `rgba(118, 208, 255, ${(0.22 + (p.r / 30) * 0.25).toFixed(2)})`;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 2.6, p.y + p.r);
          ctx.stroke();
        } else if (mode === "embers") {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(224, 108, 56, ${alpha.toFixed(2)})`;
          ctx.shadowBlur = 10;
          ctx.shadowColor = "rgba(224, 108, 56, 0.65)";
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(216, 232, 255, ${(alpha * 0.78).toFixed(2)})`;
          ctx.shadowBlur = 6;
          ctx.shadowColor = "rgba(84, 204, 149, 0.45)";
          ctx.fill();
        }
      }
      ctx.shadowBlur = 0;
      rafId = window.requestAnimationFrame(render);
    };
    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [mode]);

  return <canvas ref={canvasRef} className="tc-ambient-canvas" aria-hidden="true" />;
}

/** Interactive overlay canvas for Cursor Trails + Click Ripples + Completion Celebrations */
function InteractiveFxCanvas({
  cursorEffect,
  rippleEnabled,
}: {
  cursorEffect: CursorEffectId;
  rippleEnabled: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    type FxParticle = {
      kind: "star" | "petal" | "confetti" | "ember" | "xp" | "ring";
      x: number;
      y: number;
      vx: number;
      vy: number;
      life: number;
      maxLife: number;
      size: number;
      color: string;
      rot: number;
      vrot: number;
      text?: string;
    };

    const items: FxParticle[] = [];
    const pointer = { x: -999, y: -999, rx: -999, ry: -999, active: false };
    let lastEmit = 0;

    const spawnCelebration = (kind: CelebrationEffectId) => {
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.36;
      if (kind === "pixel-xp") {
        items.push({
          kind: "xp",
          x: cx,
          y: cy,
          vx: 0,
          vy: -1.3,
          life: 0,
          maxLife: 78,
          size: 20,
          color: "#ffd866",
          rot: 0,
          vrot: 0,
          text: "+100 XP ★",
        });
      }
      const colors =
        kind === "sakura-burst"
          ? ["#ffb7d5", "#ff8eb8", "#ffd9e8", "#fff0f6"]
          : kind === "ember-sparks"
            ? ["#e06c38", "#ff9b5e", "#ffd27a", "#ff5e3a"]
            : kind === "pixel-xp"
              ? ["#ffd866", "#54cc95", "#60a5fa", "#f472b6"]
              : ["#f97316", "#54cc95", "#60a5fa", "#f472b6", "#facc15", "#a78bfa"];
      const total = kind === "pixel-xp" ? 36 : 58;
      for (let i = 0; i < total; i++) {
        const angle = (Math.PI * 2 * i) / total + (Math.random() - 0.5) * 0.35;
        const speed = 2.8 + Math.random() * 6.5;
        items.push({
          kind: kind === "sakura-burst" ? "petal" : kind === "ember-sparks" ? "ember" : "confetti",
          x: cx + (Math.random() - 0.5) * 80,
          y: cy + (Math.random() - 0.5) * 30,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - (kind === "ember-sparks" ? 3.2 : 2.2),
          life: 0,
          maxLife: 56 + Math.random() * 36,
          size: kind === "sakura-burst" ? 5 + Math.random() * 4 : 4 + Math.random() * 4.5,
          color: colors[i % colors.length],
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.22,
        });
      }
    };

    const onCelebration = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: CelebrationEffectId }>).detail;
      spawnCelebration(detail?.kind ?? "confetti");
    };

    const onPointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!pointer.active) {
        pointer.rx = e.clientX;
        pointer.ry = e.clientY;
        pointer.active = true;
      }
      if (cursorEffect !== "sparkle" && cursorEffect !== "sakura") return;
      const now = performance.now();
      if (now - lastEmit < 28) return;
      lastEmit = now;
      const palette =
        cursorEffect === "sakura"
          ? ["#ffb7d5", "#ff96bf", "#ffe0ec"]
          : ["#ffd88a", "#e06c38", "#7dd3fc", "#54cc95"];
      items.push({
        kind: cursorEffect === "sakura" ? "petal" : "star",
        x: e.clientX + (Math.random() - 0.5) * 8,
        y: e.clientY + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 1.1,
        vy: cursorEffect === "sakura" ? 0.65 + Math.random() * 0.9 : (Math.random() - 0.6) * 1.1,
        life: 0,
        maxLife: 34 + Math.random() * 18,
        size: cursorEffect === "sakura" ? 4.5 + Math.random() * 3.5 : 3.2 + Math.random() * 3,
        color: palette[Math.floor(Math.random() * palette.length)],
        rot: Math.random() * Math.PI,
        vrot: (Math.random() - 0.5) * 0.14,
      });
    };

    const onPointerDown = (e: PointerEvent) => {
      if (rippleEnabled || cursorEffect === "reticle") {
        items.push({
          kind: "ring",
          x: e.clientX,
          y: e.clientY,
          vx: 0,
          vy: 0,
          life: 0,
          maxLife: 28,
          size: 8,
          color: cursorEffect === "reticle" ? "#54cc95" : "#e06c38",
          rot: 0,
          vrot: 0,
        });
      }
    };

    window.addEventListener(CELEBRATION_EVENT, onCelebration);
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerdown", onPointerDown, { passive: true });

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (pointer.active && cursorEffect === "spotlight") {
        pointer.rx += (pointer.x - pointer.rx) * 0.18;
        pointer.ry += (pointer.y - pointer.ry) * 0.18;
        const grad = ctx.createRadialGradient(pointer.rx, pointer.ry, 0, pointer.rx, pointer.ry, 180);
        grad.addColorStop(0, "rgba(224, 108, 56, 0.13)");
        grad.addColorStop(0.55, "rgba(84, 204, 149, 0.05)");
        grad.addColorStop(1, "rgba(224, 108, 56, 0)");
        ctx.fillStyle = grad;
        ctx.fillRect(pointer.rx - 180, pointer.ry - 180, 360, 360);
      } else if (pointer.active && cursorEffect === "reticle") {
        pointer.rx += (pointer.x - pointer.rx) * 0.22;
        pointer.ry += (pointer.y - pointer.ry) * 0.22;
        ctx.strokeStyle = "rgba(84, 204, 149, 0.58)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(pointer.rx, pointer.ry, 15, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = "rgba(224, 108, 56, 0.85)";
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = items.length - 1; i >= 0; i--) {
        const p = items[i];
        p.life += 1;
        if (p.life >= p.maxLife) {
          items.splice(i, 1);
          continue;
        }
        const progress = p.life / p.maxLife;
        const alpha = 1 - progress;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.kind === "confetti" || p.kind === "ember") p.vy += 0.11;
        if (p.kind === "petal") p.vx += Math.sin(p.life * 0.14) * 0.05;

        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        if (p.kind === "ring") {
          const radius = 8 + progress * 34;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 2 * (1 - progress * 0.65);
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
          ctx.stroke();
        } else if (p.kind === "xp" && p.text) {
          ctx.font = "700 20px 'Silkscreen', 'JetBrains Mono', monospace";
          ctx.textAlign = "center";
          ctx.fillStyle = p.color;
          ctx.shadowBlur = 12;
          ctx.shadowColor = "rgba(255, 216, 102, 0.7)";
          ctx.fillText(p.text, p.x, p.y);
        } else if (p.kind === "star") {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          const s = p.size * (1 - progress * 0.35);
          ctx.beginPath();
          ctx.moveTo(0, -s * 1.4);
          ctx.quadraticCurveTo(0, 0, s * 1.4, 0);
          ctx.quadraticCurveTo(0, 0, 0, s * 1.4);
          ctx.quadraticCurveTo(0, 0, -s * 1.4, 0);
          ctx.quadraticCurveTo(0, 0, 0, -s * 1.4);
          ctx.fill();
        } else if (p.kind === "petal") {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.62);
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(render);
    };
    rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener(CELEBRATION_EVENT, onCelebration);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [cursorEffect, rippleEnabled]);

  return <canvas ref={canvasRef} className="tc-interactive-fx-canvas" aria-hidden="true" />;
}

function ScrollProgressRibbon() {
  const [pct, setPct] = useState(0);

  useEffect(() => {
    const update = (target?: EventTarget | null) => {
      const el =
        target instanceof HTMLElement && target.scrollHeight > target.clientHeight
          ? target
          : document.querySelector("main") || document.documentElement;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      setPct(Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)));
    };
    const onScroll = (e: Event) => update(e.target);
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    update();
    return () => window.removeEventListener("scroll", onScroll, true);
  }, []);

  return (
    <div className="tc-scroll-ribbon" aria-hidden="true">
      <div className="tc-scroll-ribbon-fill" style={{ width: `${pct.toFixed(1)}%` }} />
    </div>
  );
}

const SPOTLIGHT_CARD_SELECTOR = [
  ".home-hero",
  ".home-metric-card",
  ".home-panel",
  ".home-heatmap-card",
  ".home-shortcut-card",
  ".project-card",
  ".plan-card",
  ".visual-card",
  ".visual-font-card",
  ".visual-effect-card",
  ".visual-ui-card",
  ".wishlist-commit-group",
  ".architecture-node",
].join(",");

export function VisualThemeProvider() {
  const [prefs, setPrefs] = useState<VisualPreferences | null>(null);

  useEffect(() => {
    const sync = () => {
      const next = readVisualPreferences();
      applyVisualPreferencesToDocument(next);
      setPrefs(next);
    };
    sync();
    window.addEventListener(VISUAL_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(VISUAL_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // Zero-re-render pointer-tracked specular card spotlight (Linear / Raycast craft)
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let activeCard: HTMLElement | null = null;
    let rafId = 0;
    let pendingEvent: PointerEvent | null = null;

    const flush = () => {
      rafId = 0;
      const ev = pendingEvent;
      pendingEvent = null;
      if (!ev) return;
      const target = ev.target instanceof Element ? ev.target.closest<HTMLElement>(SPOTLIGHT_CARD_SELECTOR) : null;
      if (activeCard && activeCard !== target) {
        activeCard.removeAttribute("data-spotlight-active");
      }
      activeCard = target;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty("--tc-mx", `${(ev.clientX - rect.left).toFixed(1)}px`);
      target.style.setProperty("--tc-my", `${(ev.clientY - rect.top).toFixed(1)}px`);
      target.setAttribute("data-spotlight-active", "true");
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerType !== "mouse") return;
      pendingEvent = ev;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };
    const clear = () => {
      if (activeCard) {
        activeCard.removeAttribute("data-spotlight-active");
        activeCard = null;
      }
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("blur", clear);
    document.addEventListener("mouseleave", clear);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      clear();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("blur", clear);
      document.removeEventListener("mouseleave", clear);
    };
  }, []);

  const effect: AmbientEffectId = prefs?.ambientEffect ?? "none";
  const isCanvasAmbient =
    effect === "starlight" || effect === "embers" || effect === "sakura" || effect === "snow" || effect === "rain";

  return (
    <>
      {prefs?.bgVisual && (
        <div
          className="tc-ambient-wallpaper"
          aria-hidden="true"
          style={{
            backgroundImage: `url("${prefs.bgVisual}")`,
            opacity: prefs.bgOpacity,
          }}
        />
      )}
      {isCanvasAmbient && <AmbientParticleCanvas mode={effect} />}
      {effect === "aurora" && <div className="tc-ambient-aurora" aria-hidden="true" />}
      {effect === "matrix" && <div className="tc-ambient-matrix" aria-hidden="true" />}
      {prefs?.scrollEffect === "progress-bar" && <ScrollProgressRibbon />}
      <InteractiveFxCanvas
        cursorEffect={prefs?.cursorEffect ?? "none"}
        rippleEnabled={prefs?.motionPreset === "ripple"}
      />
    </>
  );
}
