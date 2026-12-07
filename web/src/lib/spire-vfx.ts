/**
 * 60fps HTML5 Canvas Combat VFX Engine for Endless Spire — modeled on Slay the Spire 2's VfxCmd:
 *   - Traveling comet projectiles (`vfx_dagger_throw` / `vfx_flying_slash`) streaking from Hero to Foe
 *   - Towering vertical light pillars & crater fracture rays (`vfx_heavy_blunt` / `vfx_rock_shatter`)
 *   - Astral constellation bursts (`vfx_starry_impact`) & Radium Doom singularity implosions
 *   - Full-arena anime radial speed lines (`vfx_adrenaline`) & Abyssal Eye Gaze (`vfx_gaze`)
 *   - Razor X-cross slashes, triple crimson fang rips (`vfx_bite`), enemy death ash bursts,
 *     and staggered spring-pop multi-hit damage numbers.
 */

export type SpireVfxType =
  | "slash"
  | "sweep"
  | "heavy"
  | "starry"
  | "projectile"
  | "lightning"
  | "fire"
  | "doom"
  | "doom_exec"
  | "block"
  | "heal"
  | "buff"
  | "adrenaline"
  | "hex"
  | "death"
  | "claw";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
  shape: "circle" | "spark" | "star" | "plus" | "pixel" | "shard";
  angle: number;
  spin: number;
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

interface PillarBeam {
  x: number;
  y: number;
  width: number;
  color: string;
  coreColor: string;
  life: number;
  maxLife: number;
}

interface TravelingProjectile {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  ctrlY: number;
  color: string;
  coreColor: string;
  life: number;
  maxLife: number;
  onArrive?: () => void;
  arrived?: boolean;
}

interface GazeEye {
  x: number;
  y: number;
  color: string;
  life: number;
  maxLife: number;
}

interface SpeedLineBurst {
  color: string;
  life: number;
  maxLife: number;
  angles: number[];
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
  const pillars: PillarBeam[] = [];
  const projectiles: TravelingProjectile[] = [];
  const gazes: GazeEye[] = [];
  const speedBursts: SpeedLineBurst[] = [];
  const bolts: LightningBolt[] = [];
  const texts: FloatingText[] = [];
  let flashColor = "rgba(255,255,255,0)";
  let flashAlpha = 0;
  let slashParity = 0;
  let rafId = 0;
  let lastTime = performance.now();
  let destroyed = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function startAnimation() {
    if (destroyed || rafId) return;
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(tick);
  }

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
        vy: Math.sin(ang) * sp - 55,
        size: 3.8 + Math.random() * 6.5,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 0.36 + Math.random() * 0.4,
        gravity,
        shape,
        angle: ang,
        spin: (Math.random() - 0.5) * 11,
      });
    }
  };

  const spawnDirectionalCone = (
    x: number,
    y: number,
    baseAngle: number,
    spread: number,
    count: number,
    colors: string[],
  ) => {
    for (let i = 0; i < count; i++) {
      const ang = baseAngle + (Math.random() - 0.5) * spread;
      const sp = 210 + Math.random() * 380;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * sp,
        vy: Math.sin(ang) * sp,
        size: 4 + Math.random() * 5,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 0.28 + Math.random() * 0.26,
        gravity: 140,
        shape: "shard",
        angle: ang,
        spin: (Math.random() - 0.5) * 8,
      });
    }
  };

  const triggerSlashImpact = (x: number, y: number, parity: number) => {
    const flip = parity % 2 === 0 ? 1 : -1;
    slashes.push({
      cx: x,
      cy: y,
      radius: 96,
      startAngle: flip > 0 ? -Math.PI * 0.92 : -Math.PI * 0.12,
      endAngle: flip > 0 ? Math.PI * 0.28 : Math.PI * 1.05,
      color: "#fb7185",
      coreColor: "#ffffff",
      width: 17,
      life: 0,
      maxLife: 0.25,
    });
    slashes.push({
      cx: x + 8 * flip,
      cy: y - 6,
      radius: 80,
      startAngle: flip > 0 ? Math.PI * 0.14 : -Math.PI * 0.85,
      endAngle: flip > 0 ? Math.PI * 1.18 : Math.PI * 0.25,
      color: "#fde047",
      coreColor: "#fffbeb",
      width: 10,
      life: 0,
      maxLife: 0.23,
    });
    rings.push({ x, y, r: 12, maxR: 96, color: "#fda4af", lineWidth: 5.5, life: 0, maxLife: 0.26 });
    spawnDirectionalCone(x, y, -0.25 * flip, 1.35, 18, ["#ffffff", "#fb7185", "#fde047"]);
    flashColor = "rgba(255, 255, 255, 0.17)";
    flashAlpha = 0.85;
  };

  const play = (
    type: SpireVfxType,
    normX: number,
    normY: number,
    fromNormX = 0.25,
    fromNormY = 0.52,
  ) => {
    if (destroyed || reducedMotion.matches) return;
    startAnimation();
    resize();
    const w = canvas.width || 900;
    const h = canvas.height || 380;
    const x = normX * w;
    const y = normY * h;
    const fx = fromNormX * w;
    const fy = fromNormY * h;

    if (type === "sweep") {
      sweeps.push({
        x1: fx,
        y1: fy + h * 0.14,
        x2: w * 0.93,
        y2: y + h * 0.05,
        color: "#22d3ee",
        coreColor: "#ffffff",
        life: 0,
        maxLife: 0.42,
      });
      sweeps.push({
        x1: fx + w * 0.04,
        y1: fy + h * 0.04,
        x2: w * 0.89,
        y2: y - h * 0.06,
        color: "#f5c451",
        coreColor: "#fef9c3",
        life: 0,
        maxLife: 0.34,
      });
      rings.push({ x, y, r: 16, maxR: 136, color: "#38bdf8", lineWidth: 7, life: 0, maxLife: 0.36 });
      spawnBurst(x, y, 32, ["#38bdf8", "#a5f3fc", "#fde047", "#ffffff"], 140, 480, "shard", 150);
      flashColor = "rgba(56, 189, 248, 0.22)";
      flashAlpha = 1;
    } else if (type === "slash") {
      slashParity += 1;
      triggerSlashImpact(x, y, slashParity);
    } else if (type === "projectile") {
      slashParity += 1;
      const pParity = slashParity;
      projectiles.push({
        x0: fx,
        y0: fy,
        x1: x,
        y1: y,
        ctrlY: Math.min(fy, y) - (35 + (pParity % 3) * 28),
        color: "#38bdf8",
        coreColor: "#ffffff",
        life: 0,
        maxLife: 0.17,
        onArrive: () => {
          triggerSlashImpact(x, y, pParity);
        },
      });
    } else if (type === "heavy") {
      // STS2 Heavy Blunt + Vertical Crater Pillar!
      pillars.push({ x, y, width: 88, color: "#f59e0b", coreColor: "#fef9c3", life: 0, maxLife: 0.42 });
      sweeps.push({ x1: fx, y1: fy - 30, x2: x + 36, y2: y, color: "#f59e0b", coreColor: "#ffffff", life: 0, maxLife: 0.3 });
      rings.push({ x, y, r: 16, maxR: 158, color: "#f5c451", lineWidth: 10, life: 0, maxLife: 0.44 });
      rings.push({ x, y, r: 8, maxR: 104, color: "#ffffff", lineWidth: 5, life: 0, maxLife: 0.3 });
      spawnBurst(x, y, 42, ["#fef08a", "#f5c451", "#fb923c", "#ffffff"], 180, 540, "star", 210);
      spawnDirectionalCone(x, y + 18, -Math.PI * 0.5, 2.2, 16, ["#fde68a", "#fb923c"]);
      flashColor = "rgba(253, 224, 71, 0.28)";
      flashAlpha = 1;
    } else if (type === "starry") {
      // STS2 vfx_starry_impact — Astral Prism Starburst!
      pillars.push({ x, y, width: 64, color: "#38bdf8", coreColor: "#fef08a", life: 0, maxLife: 0.38 });
      rings.push({ x, y, r: 14, maxR: 146, color: "#fde047", lineWidth: 7, life: 0, maxLife: 0.42 });
      rings.push({ x, y, r: 24, maxR: 112, color: "#e879f9", lineWidth: 5, life: 0, maxLife: 0.36 });
      spawnBurst(x, y, 38, ["#fde047", "#38bdf8", "#e879f9", "#ffffff"], 150, 480, "star", 90);
      flashColor = "rgba(192, 132, 252, 0.24)";
      flashAlpha = 0.95;
    } else if (type === "lightning") {
      for (let b = 0; b < 3; b++) {
        const pts: { x: number; y: number }[] = [];
        const steps = 11;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const jitter = i === 0 || i === steps ? 0 : (Math.random() - 0.5) * 72;
          pts.push({
            x: fx + (x - fx) * t + jitter * 0.35,
            y: fy + (y - fy) * t + jitter,
          });
        }
        bolts.push({ points: pts, color: b === 0 ? "#ffffff" : b === 1 ? "#38bdf8" : "#c084fc", life: 0, maxLife: 0.34 });
      }
      pillars.push({ x, y, width: 46, color: "#38bdf8", coreColor: "#ffffff", life: 0, maxLife: 0.28 });
      rings.push({ x, y, r: 10, maxR: 116, color: "#38bdf8", lineWidth: 6, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 30, ["#bae6fd", "#38bdf8", "#e879f9", "#ffffff"], 130, 460, "shard", 110);
      flashColor = "rgba(125, 211, 252, 0.24)";
      flashAlpha = 1;
    } else if (type === "fire") {
      projectiles.push({
        x0: fx,
        y0: fy - 18,
        x1: x,
        y1: y,
        ctrlY: Math.min(fy, y) - 70,
        color: "#f97316",
        coreColor: "#fef08a",
        life: 0,
        maxLife: 0.19,
        onArrive: () => {
          pillars.push({ x, y, width: 68, color: "#ea580c", coreColor: "#fde047", life: 0, maxLife: 0.36 });
          rings.push({ x, y, r: 12, maxR: 122, color: "#f97316", lineWidth: 8, life: 0, maxLife: 0.4 });
          spawnBurst(x, y, 38, ["#fef08a", "#fb923c", "#ef4444", "#f97316"], 100, 410, "pixel", -160);
          flashColor = "rgba(249, 115, 22, 0.24)";
          flashAlpha = 0.95;
        },
      });
    } else if (type === "doom") {
      projectiles.push({
        x0: fx,
        y0: fy,
        x1: x,
        y1: y,
        ctrlY: Math.min(fy, y) - 48,
        color: "#10b981",
        coreColor: "#a7f3d0",
        life: 0,
        maxLife: 0.18,
        onArrive: () => {
          rings.push({ x, y, r: 78, maxR: 14, color: "#34d399", lineWidth: 7, life: 0, maxLife: 0.34 });
          spawnBurst(x, y, 28, ["#6ee7b7", "#10b981", "#ecfdf5"], 90, 320, "pixel", -90);
        },
      });
    } else if (type === "doom_exec") {
      pillars.push({ x, y, width: 112, color: "#10b981", coreColor: "#ecfdf5", life: 0, maxLife: 0.55 });
      rings.push({ x, y, r: 140, maxR: 10, color: "#34d399", lineWidth: 10, life: 0, maxLife: 0.34 });
      rings.push({ x, y, r: 14, maxR: 175, color: "#6ee7b7", lineWidth: 8, life: 0, maxLife: 0.5 });
      spawnBurst(x, y, 52, ["#a7f3d0", "#34d399", "#fde047", "#ffffff"], 180, 560, "star", 40);
      flashColor = "rgba(16, 185, 129, 0.32)";
      flashAlpha = 1;
    } else if (type === "block") {
      rings.push({ x, y, r: 22, maxR: 114, color: "#38bdf8", lineWidth: 9, life: 0, maxLife: 0.44 });
      rings.push({ x, y, r: 14, maxR: 82, color: "#bae6fd", lineWidth: 4, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 24, ["#e0f2fe", "#7dd3fc", "#38bdf8"], 70, 240, "shard", -40);
    } else if (type === "heal") {
      pillars.push({ x, y, width: 56, color: "#22c55e", coreColor: "#dcfce7", life: 0, maxLife: 0.45 });
      rings.push({ x, y, r: 14, maxR: 98, color: "#4ade80", lineWidth: 6, life: 0, maxLife: 0.48 });
      spawnBurst(x, y, 22, ["#bbf7d0", "#4ade80", "#86efac"], 55, 190, "plus", -160);
    } else if (type === "buff") {
      pillars.push({ x, y, width: 62, color: "#a855f7", coreColor: "#fae8ff", life: 0, maxLife: 0.44 });
      rings.push({ x, y, r: 16, maxR: 120, color: "#c084fc", lineWidth: 7, life: 0, maxLife: 0.46 });
      spawnBurst(x, y, 28, ["#f0abfc", "#c084fc", "#fde047"], 85, 300, "star", -190);
    } else if (type === "adrenaline") {
      const angles = Array.from({ length: 28 }, (_, idx) => (idx * Math.PI * 2) / 28 + (Math.random() - 0.5) * 0.08);
      speedBursts.push({ color: "#38bdf8", life: 0, maxLife: 0.46, angles });
      rings.push({ x, y, r: 16, maxR: 150, color: "#fde047", lineWidth: 7, life: 0, maxLife: 0.38 });
      spawnBurst(x, y, 30, ["#38bdf8", "#fde047", "#ffffff"], 130, 420, "star", -80);
      flashColor = "rgba(56, 189, 248, 0.2)";
      flashAlpha = 0.9;
    } else if (type === "hex") {
      gazes.push({ x, y: y - 16, color: "#c084fc", life: 0, maxLife: 0.56 });
      rings.push({ x, y, r: 96, maxR: 18, color: "#a855f7", lineWidth: 6, life: 0, maxLife: 0.42 });
      spawnBurst(x, y, 24, ["#e879f9", "#9333ea", "#fb7185"], 70, 260, "pixel", -50);
      flashColor = "rgba(147, 51, 234, 0.22)";
      flashAlpha = 0.85;
    } else if (type === "death") {
      pillars.push({ x, y, width: 82, color: "#ef4444", coreColor: "#fde047", life: 0, maxLife: 0.48 });
      rings.push({ x, y, r: 12, maxR: 155, color: "#fb7185", lineWidth: 8, life: 0, maxLife: 0.48 });
      spawnBurst(x, y, 48, ["#ef4444", "#fde047", "#fca5a5", "#52525b"], 120, 460, "shard", -90);
    } else if (type === "claw") {
      for (let i = -1; i <= 1; i++) {
        slashes.push({
          cx: x + i * 24,
          cy: y + i * 16,
          radius: 86,
          startAngle: Math.PI * 0.2,
          endAngle: Math.PI * 1.15,
          color: "#ef4444",
          coreColor: "#fecaca",
          width: 12,
          life: 0,
          maxLife: 0.3,
        });
      }
      rings.push({ x, y, r: 14, maxR: 108, color: "#ef4444", lineWidth: 7, life: 0, maxLife: 0.34 });
      spawnBurst(x, y, 28, ["#fecaca", "#ef4444", "#fb7185"], 140, 410, "shard", 250);
      flashColor = "rgba(239, 68, 68, 0.28)";
      flashAlpha = 1;
    }
  };

  const floatText = (text: string, normX: number, normY: number, color: string, scale = 1) => {
    if (destroyed) return;
    startAnimation();
    resize();
    const w = canvas.width || 900;
    const h = canvas.height || 380;
    texts.push({
      x: normX * w + (Math.random() - 0.5) * 42,
      y: normY * h,
      vx: reducedMotion.matches ? 0 : (Math.random() - 0.5) * 70,
      vy: reducedMotion.matches ? 0 : -155 - Math.random() * 60,
      text,
      color,
      scale,
      life: 0,
      maxLife: 1.08,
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
    rafId = 0;
    if (destroyed) return;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (flashAlpha > 0.01) {
        ctx.save();
        ctx.globalAlpha = flashAlpha;
        ctx.fillStyle = flashColor;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();
        flashAlpha = Math.max(0, flashAlpha - dt * 5.0);
      }

      // 0. Full-screen Adrenaline anime speed lines
      for (let i = speedBursts.length - 1; i >= 0; i--) {
        const sb = speedBursts[i];
        sb.life += dt;
        if (sb.life >= sb.maxLife) {
          speedBursts.splice(i, 1);
          continue;
        }
        const p = sb.life / sb.maxLife;
        const cx = canvas.width * 0.5;
        const cy = canvas.height * 0.5;
        const maxR = Math.hypot(cx, cy);
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.72;
        ctx.strokeStyle = sb.color;
        ctx.lineWidth = 3.2;
        ctx.shadowColor = sb.color;
        ctx.shadowBlur = 12;
        for (const ang of sb.angles) {
          const r0 = maxR * (0.48 + p * 0.25);
          const r1 = maxR * 1.05;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 1. Vertical Light Pillars (Heavy Blunt / Doom Execute / Heal)
      for (let i = pillars.length - 1; i >= 0; i--) {
        const pl = pillars[i];
        pl.life += dt;
        if (pl.life >= pl.maxLife) {
          pillars.splice(i, 1);
          continue;
        }
        const p = pl.life / pl.maxLife;
        const curW = pl.width * (p < 0.2 ? p / 0.2 : 1 - (p - 0.2) * 0.85);
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.78;
        const grad = ctx.createLinearGradient(pl.x, 0, pl.x, pl.y + 42);
        grad.addColorStop(0, "rgba(255,255,255,0)");
        grad.addColorStop(0.55, pl.color);
        grad.addColorStop(1, pl.coreColor);
        ctx.fillStyle = grad;
        ctx.shadowColor = pl.color;
        ctx.shadowBlur = 26;
        ctx.fillRect(pl.x - curW * 0.5, 0, curW, pl.y + 28);
        ctx.fillStyle = pl.coreColor;
        ctx.fillRect(pl.x - curW * 0.18, 0, curW * 0.36, pl.y + 24);
        ctx.restore();
      }

      // 2. Traveling Comet Projectiles
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const pr = projectiles[i];
        pr.life += dt;
        const p = Math.min(1, pr.life / pr.maxLife);
        const inv = 1 - p;
        const midX = (pr.x0 + pr.x1) * 0.5;
        const curX = inv * inv * pr.x0 + 2 * inv * p * midX + p * p * pr.x1;
        const curY = inv * inv * pr.y0 + 2 * inv * p * pr.ctrlY + p * p * pr.y1;

        const prevP = Math.max(0, p - 0.24);
        const pInv = 1 - prevP;
        const tailX = pInv * pInv * pr.x0 + 2 * pInv * prevP * midX + prevP * prevP * pr.x1;
        const tailY = pInv * pInv * pr.y0 + 2 * pInv * prevP * pr.ctrlY + prevP * prevP * pr.y1;

        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = pr.color;
        ctx.lineWidth = 14;
        ctx.shadowColor = pr.color;
        ctx.shadowBlur = 22;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(curX, curY);
        ctx.stroke();

        ctx.strokeStyle = pr.coreColor;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(curX, curY);
        ctx.stroke();

        ctx.fillStyle = pr.coreColor;
        drawStar(ctx, curX, curY, 13);
        ctx.restore();

        if (pr.life >= pr.maxLife) {
          if (!pr.arrived && pr.onArrive) {
            pr.arrived = true;
            pr.onArrive();
          }
          projectiles.splice(i, 1);
        }
      }

      // 3. Wide sweeping STS2 crescent waves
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

      // 4. Abyssal Void Gaze Eye (vfx_gaze)
      for (let i = gazes.length - 1; i >= 0; i--) {
        const gz = gazes[i];
        gz.life += dt;
        if (gz.life >= gz.maxLife) {
          gazes.splice(i, 1);
          continue;
        }
        const p = gz.life / gz.maxLife;
        const openH = (p < 0.3 ? p / 0.3 : 1 - (p - 0.3) / 0.7) * 28;
        ctx.save();
        ctx.globalAlpha = 1 - p * 0.75;
        ctx.strokeStyle = gz.color;
        ctx.lineWidth = 4;
        ctx.shadowColor = gz.color;
        ctx.shadowBlur = 20;
        ctx.beginPath();
        ctx.moveTo(gz.x - 52, gz.y);
        ctx.quadraticCurveTo(gz.x, gz.y - openH * 1.6, gz.x + 52, gz.y);
        ctx.quadraticCurveTo(gz.x, gz.y + openH * 1.6, gz.x - 52, gz.y);
        ctx.stroke();
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.ellipse(gz.x, gz.y, 7, Math.max(2, openH * 0.75), 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 5. Shockwave & Implosion rings
      for (let i = rings.length - 1; i >= 0; i--) {
        const rg = rings[i];
        rg.life += dt;
        if (rg.life >= rg.maxLife) {
          rings.splice(i, 1);
          continue;
        }
        const p = rg.life / rg.maxLife;
        const curR = Math.max(2, rg.r + (rg.maxR - rg.r) * (1 - Math.pow(1 - p, 3)));
        ctx.save();
        ctx.globalAlpha = (1 - p) * 0.92;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = Math.max(1, rg.lineWidth * (1 - p * 0.7));
        ctx.shadowColor = rg.color;
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, curR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Curved slash & claw arcs
      for (let i = slashes.length - 1; i >= 0; i--) {
        const s = slashes[i];
        s.life += dt;
        if (s.life >= s.maxLife) {
          slashes.splice(i, 1);
          continue;
        }
        const p = s.life / s.maxLife;
        const curEnd = s.startAngle + (s.endAngle - s.startAngle) * Math.min(1, p * 2.3);
        const curStart = s.startAngle + (s.endAngle - s.startAngle) * Math.max(0, (p - 0.32) * 1.55);
        ctx.save();
        ctx.globalAlpha = 1 - p * 0.85;
        ctx.lineCap = "round";
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * (1 - p * 0.4);
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 24;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.radius, curStart, curEnd);
        ctx.stroke();
        ctx.strokeStyle = s.coreColor;
        ctx.lineWidth = s.width * 0.44;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, s.radius, curStart, curEnd);
        ctx.stroke();
        ctx.restore();
      }

      // 7. Lightning bolts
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

      // 8. Particles, Shards & Pixel Debris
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
        pt.angle += pt.spin * dt;
        const p = pt.life / pt.maxLife;
        ctx.save();
        ctx.globalAlpha = 1 - p;
        ctx.fillStyle = pt.color;
        ctx.shadowColor = pt.color;
        ctx.shadowBlur = 10;
        if (pt.shape === "star") {
          drawStar(ctx, pt.x, pt.y, pt.size * (1 - p * 0.35));
        } else if (pt.shape === "shard") {
          ctx.translate(pt.x, pt.y);
          ctx.rotate(pt.angle);
          const s = pt.size * (1 - p * 0.3);
          ctx.beginPath();
          ctx.moveTo(-s * 1.5, 0);
          ctx.lineTo(0, -s * 0.55);
          ctx.lineTo(s * 1.5, 0);
          ctx.lineTo(0, s * 0.55);
          ctx.closePath();
          ctx.fill();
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

      // 9. Giant STS2-style spring-pop floating damage & status numbers
      for (let i = texts.length - 1; i >= 0; i--) {
        const ft = texts[i];
        ft.life += dt;
        if (ft.life >= ft.maxLife) {
          texts.splice(i, 1);
          continue;
        }
        if (!reducedMotion.matches) ft.vy += 320 * dt;
        ft.x += ft.vx * dt;
        ft.y += ft.vy * dt;
        const p = ft.life / ft.maxLife;
        const pop = reducedMotion.matches ? 1 : p < 0.16 ? 0.55 + (p / 0.16) * 0.78 : 1.33 - (p - 0.16) * 0.32;
        ctx.save();
        ctx.globalAlpha = p < 0.72 ? 1 : 1 - (p - 0.72) / 0.28;
        ctx.translate(ft.x, ft.y);
        ctx.scale(ft.scale * pop, ft.scale * pop);
        ctx.font = "900 44px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 9;
        ctx.strokeStyle = "rgba(8, 8, 16, 0.96)";
        ctx.strokeText(ft.text, 0, 0);
        ctx.fillStyle = ft.color;
        ctx.shadowColor = ft.color;
        ctx.shadowBlur = 16;
        ctx.fillText(ft.text, 0, 0);
        ctx.restore();
      }
    }

    if (flashAlpha > 0.01 || [particles, slashes, sweeps, rings, pillars, projectiles, gazes, speedBursts, bolts, texts].some((effects) => effects.length)) {
      rafId = window.requestAnimationFrame(tick);
    }
  };

  resize();

  return {
    play,
    floatText,
    destroy() {
      destroyed = true;
      window.cancelAnimationFrame(rafId);
    },
  };
}
