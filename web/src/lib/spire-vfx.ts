/**
 * 60fps HTML5 Canvas Combat VFX Engine for Endless Spire — modeled directly on
 * Slay the Spire 2's VfxCmd taxonomy & visceral combat feedback:
 *   - Wide sweeping crescent blade waves (STS2 Cleave/AoE cyan & crimson sweeps)
 *   - Diagonal razor slashes, heavy golden star-burst impacts, jagged chain lightning,
 *     flying meteor fireballs, cyan arcane shield domes, emerald cross heals,
 *     violet buff pillars, red enemy claw/fang rips, screen impact flashes,
 *     and giant spring-pop floating damage numbers.
 */

export type SpireVfxType =
  | "slash"
  | "sweep"
  | "heavy"
  | "lightning"
  | "fire"
  | "block"
  | "heal"
  | "buff"
  | "claw";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  gravity: number;
  shape: "circle" | "spark" | "star" | "plus" | "pixel";
}

interface SlashArc {
  cx: number;
  cy: number;
  radius: number;
  startAngle: number;
  endAngle: number;
  color: string;
  coreColor: string;
  width: number;
  life: number;
  maxLife: number;
}

interface WideSweep {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  coreColor: string;
  life: number;
  maxLife: number;
}

interface Shockwave {
  x: number;
  y: number;
  r: number;
  maxR: number;
  color: string;
  lineWidth: number;
  life: number;
  maxLife: number;
}

interface LightningBolt {
  points: { x: number; y: number }[];
  color: string;
  life: number;
  maxLife: number;
}

interface FloatingText {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export interface SpireVfxHandle {
  play(type: SpireVfxType, normX: number, normY: number, fromNormX?: number, fromNormY?: number): void;
  floatText(text: string, normX: number, normY: number, color: string, scale?: number): void;
  destroy(): void;
}

export function mountSpireVfxCanvas(canvas: HTMLCanvasElement): SpireVfxHandle {
  const particles: Particle[] = [];
  const slashes: SlashArc[] = [];
  const sweeps: WideSweep[] = [];
  const rings: Shockwave[] = [];
  const bolts: LightningBolt[] = [];
  const texts: FloatingText[] = [];
  let flashColor = "rgba(255,255,255,0)";
  let flashAlpha = 0;
  let rafId = 0;
  let lastTime = performance.now();
  let destroyed = false;

  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  };

  const spawnBurst = (
    x: number,
    y: number,
    count: number,
    colors: string[],
    speedMin: number,
    speedMax: number,
    shape: Particle["shape"] = "spark",
    gravity = 220,
  ) => {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp - 45,
        size: 3.5 + Math.random() * 5.5,
        color: colors[i % colors.length],
        alpha: 1,
        life: 0,
        maxLife: 0.34 + Math.random() * 0.36,
        gravity,
        shape,
      });
    }
  };

  const play = (
    type: SpireVfxType,
    normX: number,
    normY: number,
    fromNormX = 0.28,
    fromNormY = 0.54,
  ) => {
    resize();
    const w = canvas.width || 900;
    const h = canvas.height || 380;
    const x = normX * w;
    const y = normY * h;
    const fx = fromNormX * w;
    const fy = fromNormY * h;

    if (type === "sweep") {
      // Iconic Slay-the-Spire 2 huge full-arena glowing crescent wave!
      sweeps.push({
        x1: fx,
        y1: fy + h * 0.14,
        x2: w * 0.92,
        y2: y + h * 0.06,
        color: "#22d3ee",
        coreColor: "#ecfeff",
        life: 0,
        maxLife: 0.42,
      });
      sweeps.push({
        x1: fx + w * 0.04,
        y1: fy + h * 0.06,
        x2: w * 0.88,
        y2: y - h * 0.04,
        color: "#38bdf8",
        coreColor: "#ffffff",
        life: 0,
        maxLife: 0.34,
      });
      rings.push({ x, y, r: 16, maxR: 120, color: "#38bdf8", lineWidth: 6, life: 0, maxLife: 0.36 });
      spawnBurst(x, y, 28, ["#38bdf8", "#a5f3fc", "#fde047", "#ffffff"], 120, 440, "pixel", 160);
      flashColor = "rgba(56, 189, 248, 0.22)";
      flashAlpha = 1;
    } else if (type === "slash") {
      slashes.push({
        cx: x,
        cy: y,
        radius: 86,
        startAngle: -Math.PI * 0.88,
        endAngle: Math.PI * 0.24,
        color: "#fb7185",
        coreColor: "#fff1f2",
        width: 14,
        life: 0,
        maxLife: 0.26,
      });
      slashes.push({
        cx: x + 10,
        cy: y - 6,
        radius: 72,
        startAngle: Math.PI * 0.18,
        endAngle: Math.PI * 1.15,
        color: "#fde047",
        coreColor: "#ffffff",
        width: 8,
        life: 0,
        maxLife: 0.24,
      });
      rings.push({ x, y, r: 10, maxR: 84, color: "#fda4af", lineWidth: 5, life: 0, maxLife: 0.26 });
      spawnBurst(x, y, 20, ["#fff1f2", "#fb7185", "#fde047"], 130, 380, "pixel", 260);
      flashColor = "rgba(255, 255, 255, 0.18)";
      flashAlpha = 0.85;
    } else if (type === "heavy") {
      // Starry heavy impact + double shockwave + screen flash
      sweeps.push({
        x1: fx,
        y1: fy,
        x2: x + 40,
        y2: y,
        color: "#f59e0b",
        coreColor: "#fef9c3",
        life: 0,
        maxLife: 0.32,
      });
      rings.push({ x, y, r: 14, maxR: 138, color: "#f5c451", lineWidth: 9, life: 0, maxLife: 0.42 });
      rings.push({ x, y, r: 6, maxR: 92, color: "#ffffff", lineWidth: 5, life: 0, maxLife: 0.3 });
      spawnBurst(x, y, 36, ["#fef08a", "#f5c451", "#fb923c", "#ffffff"], 150, 500, "star", 190);
      slashes.push({
        cx: x,
        cy: y,
        radius: 100,
        startAngle: -Math.PI * 0.75,
        endAngle: Math.PI * 0.35,
        color: "#f5c451",
        coreColor: "#ffffff",
        width: 18,
        life: 0,
        maxLife: 0.32,
      });
      flashColor = "rgba(253, 224, 71, 0.26)";
      flashAlpha = 1;
    } else if (type === "lightning") {
      for (let b = 0; b < 3; b++) {
        const pts: { x: number; y: number }[] = [];
        const steps = 10;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const jitter = i === 0 || i === steps ? 0 : (Math.random() - 0.5) * 64;
          pts.push({
            x: fx + (x - fx) * t + jitter * 0.35,
            y: fy + (y - fy) * t + jitter,
          });
        }
        bolts.push({ points: pts, color: b === 0 ? "#ffffff" : b === 1 ? "#38bdf8" : "#c084fc", life: 0, maxLife: 0.34 });
      }
      rings.push({ x, y, r: 10, maxR: 108, color: "#38bdf8", lineWidth: 6, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 28, ["#bae6fd", "#38bdf8", "#e879f9", "#ffffff"], 120, 440, "pixel", 110);
      flashColor = "rgba(125, 211, 252, 0.24)";
      flashAlpha = 1;
    } else if (type === "fire") {
      sweeps.push({
        x1: fx,
        y1: fy,
        x2: x + 20,
        y2: y,
        color: "#f97316",
        coreColor: "#fde047",
        life: 0,
        maxLife: 0.32,
      });
      rings.push({ x, y, r: 12, maxR: 112, color: "#f97316", lineWidth: 8, life: 0, maxLife: 0.4 });
      spawnBurst(x, y, 36, ["#fef08a", "#fb923c", "#ef4444", "#f97316"], 90, 380, "pixel", -150);
      flashColor = "rgba(249, 115, 22, 0.22)";
      flashAlpha = 0.9;
    } else if (type === "block") {
      rings.push({ x, y, r: 22, maxR: 110, color: "#38bdf8", lineWidth: 9, life: 0, maxLife: 0.44 });
      rings.push({ x, y, r: 14, maxR: 78, color: "#bae6fd", lineWidth: 4, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 22, ["#e0f2fe", "#7dd3fc", "#38bdf8"], 70, 230, "pixel", -40);
    } else if (type === "heal") {
      rings.push({ x, y, r: 14, maxR: 96, color: "#4ade80", lineWidth: 6, life: 0, maxLife: 0.48 });
      spawnBurst(x, y, 18, ["#bbf7d0", "#4ade80", "#86efac"], 50, 180, "plus", -150);
    } else if (type === "buff") {
      rings.push({ x, y, r: 16, maxR: 118, color: "#c084fc", lineWidth: 7, life: 0, maxLife: 0.46 });
      spawnBurst(x, y, 26, ["#f0abfc", "#c084fc", "#fde047"], 80, 280, "star", -190);
    } else if (type === "claw") {
      // Dramatic 3-claw crimson slash across the hero party!
      for (let i = -1; i <= 1; i++) {
        slashes.push({
          cx: x + i * 24,
          cy: y + i * 16,
          radius: 82,
          startAngle: Math.PI * 0.2,
          endAngle: Math.PI * 1.15,
          color: "#ef4444",
          coreColor: "#fecaca",
          width: 11,
          life: 0,
          maxLife: 0.3,
        });
      }
      rings.push({ x, y, r: 14, maxR: 102, color: "#ef4444", lineWidth: 7, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 24, ["#fecaca", "#ef4444", "#fb7185"], 130, 390, "pixel", 250);
      flashColor = "rgba(239, 68, 68, 0.28)";
      flashAlpha = 1;
    }
  };

  const floatText = (text: string, normX: number, normY: number, color: string, scale = 1) => {
    resize();
    const w = canvas.width || 900;
    const h = canvas.height || 380;
    texts.push({
      x: normX * w + (Math.random() - 0.5) * 36,
      y: normY * h,
      vx: (Math.random() - 0.5) * 65,
      vy: -145 - Math.random() * 55,
      text,
      color,
      scale,
      life: 0,
      maxLife: 1.05,
    });
  };

  const drawStar = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r : r * 0.38;
      const a = (i * Math.PI) / 4;
      if (i === 0) ctx.moveTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
      else ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
  };

  const tick = (now: number) => {
    if (destroyed) return;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // Brief impact screen flash
      if (flashAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = flashAlpha;
        ctx.fillStyle = flashColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        flashAlpha = Math.max(0, flashAlpha - dt * 5.2);
      }

      // 1. Wide sweeping STS2 crescent waves
      for (let i = sweeps.length - 1; i >= 0; i--) {
        const sw = sweeps[i];
        sw.life += dt;
        if (sw.life >= sw.maxLife) {
          sweeps.splice(i, 1);
          continue;
        }
        const p = sw.life / sw.maxLife;
        const alpha = p < 0.25 ? p / 0.25 : 1 - (p - 0.25) / 0.75;
        const midX = (sw.x1 + sw.x2) / 2;
        const midY = Math.min(sw.y1, sw.y2) - 96 - p * 26;
        ctx.save();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.lineCap = "round";
        ctx.strokeStyle = sw.color;
        ctx.lineWidth = 34 * (1 - p * 0.45);
        ctx.shadowColor = sw.color;
        ctx.shadowBlur = 28;
        ctx.beginPath();
        ctx.moveTo(sw.x1, sw.y1);
        ctx.quadraticCurveTo(midX, midY, sw.x2, sw.y2);
        ctx.stroke();

        ctx.strokeStyle = sw.coreColor;
        ctx.lineWidth = 10 * (1 - p * 0.5);
        ctx.beginPath();
        ctx.moveTo(sw.x1, sw.y1);
        ctx.quadraticCurveTo(midX, midY, sw.x2, sw.y2);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Shockwave rings
      for (let i = rings.length - 1; i >= 0; i--) {
        const rg = rings[i];
        rg.life += dt;
        if (rg.life >= rg.maxLife) {
          rings.splice(i, 1);
          continue;
        }
        const p = rg.life / rg.maxLife;
        const curR = rg.r + (rg.maxR - rg.r) * (1 - Math.pow(1 - p, 3));
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.92;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = Math.max(1, rg.lineWidth * (1 - p));
        ctx.shadowColor = rg.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, curR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Curved slash & claw arcs
      for (let i = slashes.length - 1; i >= 0; i--) {
        const s = slashes[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          slashes.splice(i, 1);
          continue;
        }
        const p = s.life / s.maxLife;
        const curEnd = s.startAngle + (s.endAngle - s.startAngle) * Math.min(1, p * 2.2);
        const curStart = s.startAngle + (s.endAngle - s.startAngle) * Math.max(0, (p - 0.35) * 1.55);
        ctx.save();
        ctx.globalAlpha = 1 - p * 0.85;
        ctx.lineCap = "round";
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * (1 - p * 0.4);
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 22;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.radius, curStart, curEnd);
        ctx.stroke();
        ctx.strokeStyle = s.coreColor;
        ctx.lineWidth = s.width * 0.42;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.radius, curStart, curEnd);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Lightning bolts
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i];
        b.life += dt;
        if (b.life >= b.maxLife) {
          bolts.splice(i, 1);
          continue;
        }
        const p = b.life / b.maxLife;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 7 * (1 - p * 0.5);
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 20;
        ctx.beginPath();
        b.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();
        ctx.restore();
      }

      // 5. Particles & Pixel Debris
      for (let i = particles.length - 1; i >= 0; i--) {
        const pt = particles[i];
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        pt.vy += pt.gravity * dt;
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        const p = pt.life / pt.maxLife;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = pt.color;
        ctx.shadowColor = pt.color;
        ctx.shadowBlur = 10;
        if (pt.shape === "star") {
          drawStar(ctx, pt.x, pt.y, pt.size * (1 - p * 0.35));
        } else if (pt.shape === "plus") {
          const s = pt.size * 1.4;
          ctx.fillRect(pt.x - s * 0.25, pt.y - s, s * 0.5, s * 2);
          ctx.fillRect(pt.x - s, pt.y - s * 0.25, s * 2, s * 0.5);
        } else if (pt.shape === "pixel") {
          const s = Math.max(3, Math.round(pt.size * (1 - p * 0.3)));
          ctx.fillRect(Math.round(pt.x), Math.round(pt.y), s, s);
        } else {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size * (1 - p * 0.4), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 6. Giant STS2-style spring-pop floating damage & status numbers
      for (let i = texts.length - 1; i >= 0; i--) {
        const ft = texts[i];
        ft.life += dt;
        if (ft.life >= ft.maxLife) {
          texts.splice(i, 1);
          continue;
        }
        ft.vy += 320 * dt;
        ft.x += ft.vx * dt;
        ft.y += ft.vy * dt;
        const p = ft.life / ft.maxLife;
        const pop = p < 0.16 ? 0.55 + (p / 0.16) * 0.72 : 1.27 - (p - 0.16) * 0.28;
        ctx.save();
        ctx.globalAlpha = p < 0.72 ? 1 : 1 - (p - 0.72) / 0.28;
        ctx.translate(ft.x, ft.y);
        ctx.scale(ft.scale * pop, ft.scale * pop);
        ctx.font = "900 42px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 8;
        ctx.strokeStyle = "rgba(8, 8, 16, 0.94)";
        ctx.strokeText(ft.text, 0, 0);
        ctx.fillStyle = ft.color;
        ctx.shadowColor = ft.color;
        ctx.shadowBlur = 14;
        ctx.fillText(ft.text, 0, 0);
        ctx.restore();
      }
    }

    rafId = window.requestAnimationFrame(tick);
  };

  resize();
  rafId = window.requestAnimationFrame(tick);

  return {
    play,
    floatText,
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(rafId);
    },
  };
}
