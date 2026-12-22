"use client";

import { useEffect, useRef, useState } from "react";
import {
  applyVisualPreferencesToDocument,
  readVisualPreferences,
  VISUAL_EVENT,
  type AmbientEffectId,
  type VisualPreferences,
} from "@/lib/visual-assets";

function AmbientParticleCanvas({ mode }: { mode: "starlight" | "embers" }) {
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

    const count = mode === "embers" ? 32 : 46;
    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: mode === "embers" ? 1.2 + Math.random() * 2.1 : 0.9 + Math.random() * 1.6,
      vx: (Math.random() - 0.5) * (mode === "embers" ? 0.35 : 0.16),
      vy: mode === "embers" ? -(0.32 + Math.random() * 0.55) : (Math.random() - 0.5) * 0.14,
      phase: Math.random() * Math.PI * 2,
    }));

    const render = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.phase += 0.025;
        if (p.y < -12) {
          p.y = canvas.height + 12;
          p.x = Math.random() * canvas.width;
        }
        if (p.x < -12) p.x = canvas.width + 12;
        if (p.x > canvas.width + 12) p.x = -12;
        if (p.y > canvas.height + 12) p.y = -12;

        const alpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(p.phase));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        if (mode === "embers") {
          ctx.fillStyle = `rgba(224, 108, 56, ${alpha.toFixed(2)})`;
          ctx.shadowBlur = 10;
          ctx.shadowColor = "rgba(224, 108, 56, 0.65)";
        } else {
          ctx.fillStyle = `rgba(216, 232, 255, ${(alpha * 0.72).toFixed(2)})`;
          ctx.shadowBlur = 6;
          ctx.shadowColor = "rgba(84, 204, 149, 0.4)";
        }
        ctx.fill();
      }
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

  const effect: AmbientEffectId = prefs?.ambientEffect ?? "none";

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
      {(effect === "starlight" || effect === "embers") && (
        <AmbientParticleCanvas mode={effect} />
      )}
      {effect === "aurora" && <div className="tc-ambient-aurora" aria-hidden="true" />}
      {effect === "matrix" && <div className="tc-ambient-matrix" aria-hidden="true" />}
    </>
  );
}
