"use client";

import { useEffect, useRef, useState } from "react";
import {
  applySyncedVisualDefaults,
  applyVisualPreferencesToDocument,
  CELEBRATION_EVENT,
  hasUserCustomizedVisuals,
  readVisualPreferences,
  VISUAL_EVENT,
  type AmbientEffectId,
  type CelebrationEffectId,
  type CursorEffectId,
  type VisualPreferences,
} from "@/lib/visual-assets";
import { api } from "@/lib/api";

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
    let resizeTimer = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(resize, 120);
    };
    resize();
    window.addEventListener("resize", onResize, { passive: true });

    const count = mode === "rain" ? 64 : mode === "sakura" ? 30 : mode === "snow" ? 42 : mode === "embers" ? 30 : 40;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r:
        mode === "sakura" ? 4.2 + Math.random() * 4.2 :
        mode === "snow" ? 1.6 + Math.random() * 2.6 :
        mode === "rain" ? 12 + Math.random() * 14 :
        mode === "embers" ? 1.3 + Math.random() * 2.1 :
        0.9 + Math.random() * 1.6,
      vx:
        mode === "sakura" ? 0.45 + Math.random() * 0.72 :
        mode === "snow" ? (Math.random() - 0.5) * 0.38 :
        mode === "rain" ? -1.8 :
        mode === "embers" ? (Math.random() - 0.5) * 0.34 :
        (Math.random() - 0.5) * 0.16,
      vy:
        mode === "sakura" ? 0.65 + Math.random() * 0.82 :
        mode === "snow" ? 0.55 + Math.random() * 0.92 :
        mode === "rain" ? 9.5 + Math.random() * 5.2 :
        mode === "embers" ? -(0.34 + Math.random() * 0.56) :
        (Math.random() - 0.5) * 0.14,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.04,
    }));

    const render = () => {
      rafId = 0;
      if (document.hidden) return;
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

        const isLight = document.documentElement.dataset.theme === "light";
        const alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(p.phase));
        if (mode === "sakura") {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = isLight
            ? `rgba(232, 86, 140, ${(alpha * 0.82).toFixed(2)})`
            : `rgba(255, 179, 206, ${(alpha * 0.85).toFixed(2)})`;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else if (mode === "snow") {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = isLight
            ? `rgba(79, 134, 214, ${(alpha * 0.65).toFixed(2)})`
            : `rgba(235, 245, 255, ${(alpha * 0.78).toFixed(2)})`;
          ctx.fill();
        } else if (mode === "rain") {
          ctx.strokeStyle = isLight
            ? `rgba(37, 99, 235, ${(0.28 + (p.r / 30) * 0.26).toFixed(2)})`
            : `rgba(118, 208, 255, ${(0.22 + (p.r / 30) * 0.25).toFixed(2)})`;
          ctx.lineWidth = 1.15;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 2.6, p.y + p.r);
          ctx.stroke();
        } else if (mode === "embers") {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = isLight
            ? `rgba(194, 65, 12, ${(alpha * 0.82).toFixed(2)})`
            : `rgba(224, 108, 56, ${alpha.toFixed(2)})`;
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fillStyle = isLight
            ? `rgba(79, 70, 229, ${(alpha * 0.62).toFixed(2)})`
            : `rgba(216, 232, 255, ${(alpha * 0.78).toFixed(2)})`;
          ctx.fill();
        }
      }
      rafId = window.requestAnimationFrame(render);
    };

    const onVisibility = () => {
      if (!document.hidden && !rafId) {
        rafId = window.requestAnimationFrame(render);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) rafId = window.requestAnimationFrame(render);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [mode]);

  return <canvas ref={canvasRef} className="tc-ambient-canvas" aria-hidden="true" />;
}

/** Demand-driven overlay canvas: runs rAF ONLY while particles are active or cursor glow is moving. */
function InteractiveFxCanvas({
  cursorEffect,
  rippleEnabled,
  pendingCelebration,
  onCelebrationIdle,
}: {
  cursorEffect: CursorEffectId;
  rippleEnabled: boolean;
  pendingCelebration: { id: number; kind: CelebrationEffectId } | null;
  onCelebrationIdle?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spawnRef = useRef<((kind: CelebrationEffectId) => void) | null>(null);
  const idleCbRef = useRef(onCelebrationIdle);

  useEffect(() => {
    idleCbRef.current = onCelebrationIdle;
  }, [onCelebrationIdle]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let resizeTimer = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(resize, 120);
    };
    resize();
    window.addEventListener("resize", onResize, { passive: true });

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
    const tracksPointer = cursorEffect !== "none";
    const tracksClick = rippleEnabled || cursorEffect === "reticle";

    const scheduleFrame = () => {
      if (!rafId && !document.hidden) {
        rafId = window.requestAnimationFrame(render);
      }
    };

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
      const total = kind === "pixel-xp" ? 36 : 54;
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
          maxLife: 54 + Math.random() * 32,
          size: kind === "sakura-burst" ? 5 + Math.random() * 4 : 4 + Math.random() * 4.5,
          color: colors[i % colors.length],
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.22,
        });
      }
      scheduleFrame();
    };
    spawnRef.current = spawnCelebration;

    const onPointerMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (!pointer.active) {
        pointer.rx = e.clientX;
        pointer.ry = e.clientY;
        pointer.active = true;
      }
      if (cursorEffect === "sparkle" || cursorEffect === "sakura") {
        const now = performance.now();
        if (now - lastEmit >= 28) {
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
            maxLife: 32 + Math.random() * 16,
            size: cursorEffect === "sakura" ? 4.5 + Math.random() * 3.5 : 3.2 + Math.random() * 3,
            color: palette[Math.floor(Math.random() * palette.length)],
            rot: Math.random() * Math.PI,
            vrot: (Math.random() - 0.5) * 0.14,
          });
        }
      }
      scheduleFrame();
    };

    const onPointerDown = (e: PointerEvent) => {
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
      scheduleFrame();
    };

    if (tracksPointer) window.addEventListener("pointermove", onPointerMove, { passive: true });
    if (tracksClick) window.addEventListener("pointerdown", onPointerDown, { passive: true });

    const render = () => {
      rafId = 0;
      if (document.hidden) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let keepRunning = false;
      if (pointer.active && (cursorEffect === "spotlight" || cursorEffect === "reticle")) {
        const dx = pointer.x - pointer.rx;
        const dy = pointer.y - pointer.ry;
        const factor = cursorEffect === "reticle" ? 0.22 : 0.18;
        pointer.rx += dx * factor;
        pointer.ry += dy * factor;
        if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4) keepRunning = true;

        if (cursorEffect === "spotlight") {
          const isLight = document.documentElement.dataset.theme === "light";
          const grad = ctx.createRadialGradient(pointer.rx, pointer.ry, 0, pointer.rx, pointer.ry, 180);
          grad.addColorStop(0, isLight ? "rgba(194, 65, 12, 0.14)" : "rgba(224, 108, 56, 0.13)");
          grad.addColorStop(0.55, isLight ? "rgba(37, 99, 235, 0.06)" : "rgba(84, 204, 149, 0.05)");
          grad.addColorStop(1, "rgba(224, 108, 56, 0)");
          ctx.fillStyle = grad;
          ctx.fillRect(pointer.rx - 180, pointer.ry - 180, 360, 360);
        } else {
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

      if (items.length > 0 || keepRunning) {
        rafId = window.requestAnimationFrame(render);
      } else if (!tracksPointer && !tracksClick) {
        idleCbRef.current?.();
      }
    };

    return () => {
      spawnRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      if (tracksPointer) window.removeEventListener("pointermove", onPointerMove);
      if (tracksClick) window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [cursorEffect, rippleEnabled]);

  useEffect(() => {
    if (pendingCelebration) {
      spawnRef.current?.(pendingCelebration.kind);
    }
  }, [pendingCelebration]);

  return <canvas ref={canvasRef} className="tc-interactive-fx-canvas" aria-hidden="true" />;
}

/** Zero-re-render GPU-composited scroll progress ribbon */
function ScrollProgressRibbon() {
  const fillRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let rafId = 0;
    let lastTarget: EventTarget | null = null;
    const flush = () => {
      rafId = 0;
      const fill = fillRef.current;
      if (!fill) return;
      const el =
        lastTarget instanceof HTMLElement && lastTarget.scrollHeight > lastTarget.clientHeight
          ? lastTarget
          : document.querySelector("main") || document.documentElement;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      const ratio = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
      fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
    };
    const onScroll = (e: Event) => {
      lastTarget = e.target;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    flush();
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, []);

  return (
    <div className="tc-scroll-ribbon" aria-hidden="true">
      <div
        ref={fillRef}
        className="tc-scroll-ribbon-fill"
        style={{ width: "100%", transform: "scaleX(0)", transformOrigin: "left center" }}
      />
    </div>
  );
}

export function VisualThemeProvider() {
  const [prefs, setPrefs] = useState<VisualPreferences | null>(null);
  const [celebration, setCelebration] = useState<{ id: number; kind: CelebrationEffectId } | null>(null);

  useEffect(() => {
    const sync = () => {
      const next = readVisualPreferences();
      applyVisualPreferencesToDocument(next);
      setPrefs(next);
    };
    sync();
    if (!hasUserCustomizedVisuals()) {
      void api<{ visuals?: Partial<VisualPreferences> }>("/demo/visual-defaults")
        .then((res) => {
          if (res?.visuals) {
            const updated = applySyncedVisualDefaults(res.visuals);
            if (updated) setPrefs(updated);
          }
        })
        .catch(() => undefined);
    }
    const onCelebration = (ev: Event) => {
      const detail = (ev as CustomEvent<{ kind?: CelebrationEffectId }>).detail;
      setCelebration({ id: Date.now() + Math.random(), kind: detail?.kind ?? "confetti" });
    };
    window.addEventListener(VISUAL_EVENT, sync);
    window.addEventListener("storage", sync);
    window.addEventListener(CELEBRATION_EVENT, onCelebration);
    return () => {
      window.removeEventListener(VISUAL_EVENT, sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener(CELEBRATION_EVENT, onCelebration);
    };
  }, []);

  const effect: AmbientEffectId = prefs?.ambientEffect ?? "none";
  const isCanvasAmbient =
    effect === "starlight" || effect === "embers" || effect === "sakura" || effect === "snow" || effect === "rain";
  const cursorEffect: CursorEffectId = prefs?.cursorEffect ?? "none";
  const rippleEnabled = prefs?.motionPreset === "ripple";
  const needFxCanvas = cursorEffect !== "none" || rippleEnabled || celebration !== null;

  return (
    <>
      {prefs?.bgVisual && (
        <div
          className="tc-ambient-wallpaper"
          aria-hidden="true"
          style={
            {
              backgroundImage: `url("${prefs.bgVisual}")`,
              opacity: prefs.bgOpacity,
              "--tc-wallpaper-opacity": String(prefs.bgOpacity),
            } as React.CSSProperties
          }
        />
      )}
      {isCanvasAmbient && <AmbientParticleCanvas mode={effect} />}
      {effect === "aurora" && <div className="tc-ambient-aurora" aria-hidden="true" />}
      {effect === "matrix" && <div className="tc-ambient-matrix" aria-hidden="true" />}
      {prefs?.scrollEffect === "progress-bar" && <ScrollProgressRibbon />}
      {needFxCanvas && (
        <InteractiveFxCanvas
          cursorEffect={cursorEffect}
          rippleEnabled={rippleEnabled}
          pendingCelebration={celebration}
          onCelebrationIdle={() => setCelebration(null)}
        />
      )}
    </>
  );
}
