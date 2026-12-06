/**
 * 60fps HTML5 Canvas Combat VFX engine inspired by Slay the Spire 2's VfxCmd vocabulary:
 * slash arcs, starry impacts, jagged lightning bolts, fire bursts, shield domes,
 * healing crosses, adrenaline buff pillars, enemy claws, and arcing floating damage numbers.
 */

export type SpireVfxType =
  | "slash"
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
  age: number;
  life: number;
  star?: boolean;
  gravity?: number;
}

interface SlashArc {
  x: number;
  y: number;
  angle: number;
  radius: number;
  color: string;
  core: string;
  age: number;
  life: number;
}

interface ShockRing {
  x: number;
  y: number;
  maxR: number;
  color: string;
  width: number;
  age: number;
  life: number;
}

interface LightningBolt {
  points: { x: number; y: number }[];
  color: string;
  age: number;
  life: number;
}

interface FloatingText {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  age: number;
  life: number;
}

export interface SpireVfxHandle {
  play: (type: SpireVfxType, nx: number, ny: number, fromNx?: number, fromNy?: number) => void;
  floatText: (text: string, nx: number, ny: number, color?: string, scale?: number) => void;
  destroy: () => void;
}

export function mountSpireVfxCanvas(canvas: HTMLCanvasElement): SpireVfxHandle {
  const ctx = canvas.getContext("2d");
  let particles: Particle[] = [];
  let slashes: SlashArc[] = [];
  let rings: ShockRing[] = [];
  let bolts: LightningBolt[] = [];
  let texts: FloatingText[] = [];
  let raf = 0;
  let last = performance.now();
  let destroyed = false;

  const toPx = (nx: number, ny: number) => ({
    x: (canvas.clientWidth || 800) * nx,
    y: (canvas.clientHeight || 360) * ny,
  });

  const spawnBurst = (
    x: number,
    y: number,
    count: number,
    colors: string[],
    speedMin: number,
    speedMax: number,
    opts: { star?: boolean; gravity?: number; upward?: boolean; sizeMax?: number } = {},
  ) => {
    for (let i = 0; i < count; i++) {
      const a = opts.upward
        ? -Math.PI / 2 + (Math.random() - 0.5) * 1.4
        : Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      particles.push({
        x: x + (Math.random() - 0.5) * 18,
        y: y + (Math.random() - 0.5) * 18,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 1.8 + Math.random() * (opts.sizeMax ?? 3.6),
        color: colors[Math.floor(Math.random() * colors.length)],
        age: 0,
        life: 0.35 + Math.random() * 0.45,
        star: opts.star ?? Math.random() < 0.35,
        gravity: opts.gravity ?? 260,
      });
    }
  };

  const makeBoltPoints = (x0: number, y0: number, x1: number, y1: number) => {
    const segs = 7;
    const pts = [{ x: x0, y: y0 }];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      pts.push({
        x: x0 + (x1 - x0) * t + (Math.random() - 0.5) * 44,
        y: y0 + (y1 - y0) * t + (Math.random() - 0.5) * 28,
      });
    }
    pts.push({ x: x1, y: y1 });
    return pts;
  };

  const play = (type: SpireVfxType, nx: number, ny: number, fromNx = 0.25, fromNy = 0.5) => {
    const { x, y } = toPx(nx, ny);
    const src = toPx(fromNx, fromNy);

    if (type === "slash") {
      slashes.push({ x, y, angle: -0.65 + (Math.random() - 0.5) * 0.5, radius: 74, color: "#fb7185", core: "#fff7ed", age: 0, life: 0.28 });
      slashes.push({ x, y, angle: 0.55 + (Math.random() - 0.5) * 0.4, radius: 62, color: "#f59e0b", core: "#ffffff", age: -0.05, life: 0.26 });
      rings.push({ x, y, maxR: 68, color: "#f59e0b", width: 3.5, age: 0, life: 0.3 });
      spawnBurst(x, y, 26, ["#fff7ed", "#fbbf24", "#fb7185", "#f97316"], 120, 360);
    } else if (type === "heavy") {
      rings.push({ x, y, maxR: 135, color: "#f5c451", width: 6, age: 0, life: 0.42 });
      rings.push({ x, y, maxR: 92, color: "#ffffff", width: 3, age: 0.04, life: 0.34 });
      slashes.push({ x, y, angle: -0.4, radius: 92, color: "#f5c451", core: "#ffffff", age: 0, life: 0.34 });
      spawnBurst(x, y, 48, ["#ffffff", "#fde68a", "#f59e0b", "#fb7185", "#c084fc"], 150, 480, { star: true, sizeMax: 5 });
    } else if (type === "lightning") {
      bolts.push({ points: makeBoltPoints(src.x, src.y - 40, x, y), color: "#38bdf8", age: 0, life: 0.34 });
      bolts.push({ points: makeBoltPoints(x + (Math.random() - 0.5) * 40, 12, x, y), color: "#fde68a", age: 0.03, life: 0.3 });
      rings.push({ x, y, maxR: 95, color: "#38bdf8", width: 4, age: 0, life: 0.34 });
      spawnBurst(x, y, 36, ["#e0f2fe", "#38bdf8", "#fde047", "#ffffff"], 130, 420, { star: true, gravity: 80 });
    } else if (type === "fire") {
      rings.push({ x, y, maxR: 120, color: "#f97316", width: 5, age: 0, life: 0.45 });
      rings.push({ x, y, maxR: 78, color: "#fde047", width: 3, age: 0.05, life: 0.36 });
      spawnBurst(x, y, 44, ["#fef08a", "#fb923c", "#ef4444", "#f97316"], 90, 340, { upward: true, gravity: -90, sizeMax: 5.2 });
    } else if (type === "block") {
      rings.push({ x, y, maxR: 112, color: "#38bdf8", width: 5, age: 0, life: 0.45 });
      rings.push({ x, y, maxR: 74, color: "#bae6fd", width: 2.5, age: 0.06, life: 0.38 });
      spawnBurst(x, y, 28, ["#e0f2fe", "#38bdf8", "#60a5fa", "#ffffff"], 70, 220, { star: true, gravity: 40 });
    } else if (type === "heal") {
      rings.push({ x, y, maxR: 94, color: "#4ade80", width: 3.5, age: 0, life: 0.5 });
      spawnBurst(x, y, 32, ["#dcfce7", "#4ade80", "#34d399", "#fde68a"], 60, 210, { upward: true, gravity: -70, star: true });
    } else if (type === "buff") {
      rings.push({ x, y, maxR: 105, color: "#c084fc", width: 4, age: 0, life: 0.46 });
      spawnBurst(x, y, 34, ["#f3e8ff", "#c084fc", "#f5c451", "#e879f9"], 90, 280, { upward: true, gravity: -80, star: true });
    } else if (type === "claw") {
      slashes.push({ x, y: y - 16, angle: 0.55, radius: 68, color: "#ef4444", core: "#fecaca", age: 0, life: 0.28 });
      slashes.push({ x, y, angle: 0.55, radius: 74, color: "#dc2626", core: "#ffffff", age: 0.04, life: 0.28 });
      slashes.push({ x, y: y + 16, angle: 0.55, radius: 64, color: "#f87171", core: "#fecaca", age: 0.08, life: 0.26 });
      spawnBurst(x, y, 28, ["#fecaca", "#ef4444", "#b91c1c", "#fb923c"], 100, 320);
    }
  };

  const floatText = (text: string, nx: number, ny: number, color = "#fde68a", scale = 1) => {
    const { x, y } = toPx(nx, ny);
    texts.push({
      x: x + (Math.random() - 0.5) * 32,
      y: y - 10,
      vx: (Math.random() - 0.5) * 44,
      vy: -125 - Math.random() * 35,
      text,
      color,
      scale,
      age: 0,
      life: 0.95,
    });
  };

  const frame = (now: number) => {
    if (destroyed || !ctx) return;
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = canvas.clientWidth || 800;
    const ch = canvas.clientHeight || 360;
    if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    // 1. Shockwave rings
    rings = rings.filter((r) => {
      r.age += dt;
      return r.age < r.life;
    });
    for (const r of rings) {
      if (r.age < 0) continue;
      const u = r.age / r.life;
      const ease = 1 - Math.pow(1 - u, 3);
      ctx.save();
      ctx.globalAlpha = Math.max(0, (1 - u) * 0.9);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(1, r.width * (1 - u * 0.7));
      ctx.shadowColor = r.color;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.maxR * ease, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Curved sword / claw slash arcs
    slashes = slashes.filter((s) => {
      s.age += dt;
      return s.age < s.life;
    });
    for (const s of slashes) {
      if (s.age < 0) continue;
      const u = s.age / s.life;
      const alpha = u < 0.25 ? u / 0.25 : 1 - (u - 0.25) / 0.75;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.angle);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.shadowColor = s.color;
      ctx.shadowBlur = 18;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = (1 - u * 0.65) * 14;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(0, s.radius * 0.55, s.radius, -Math.PI * 0.82, -Math.PI * 0.18);
      ctx.stroke();
      ctx.strokeStyle = s.core;
      ctx.lineWidth = (1 - u * 0.65) * 5;
      ctx.stroke();
      ctx.restore();
    }

    // 3. Lightning bolts
    bolts = bolts.filter((b) => {
      b.age += dt;
      return b.age < b.life;
    });
    for (const b of bolts) {
      if (b.age < 0) continue;
      const u = b.age / b.life;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - u);
      ctx.strokeStyle = b.color;
      ctx.shadowColor = b.color;
      ctx.shadowBlur = 18;
      ctx.lineWidth = 5 * (1 - u * 0.6);
      ctx.lineJoin = "round";
      ctx.beginPath();
      b.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2 * (1 - u * 0.6);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Particles & star sparks
    particles = particles.filter((p) => {
      p.age += dt;
      return p.age < p.life;
    });
    for (const p of particles) {
      p.vx *= Math.exp(-2.2 * dt);
      p.vy = p.vy * Math.exp(-1.6 * dt) + (p.gravity ?? 240) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const u = p.age / p.life;
      const alpha = u < 0.12 ? u / 0.12 : 1 - (u - 0.12) / 0.88;
      const rad = p.size * (1.1 - 0.6 * u);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      if (p.star) {
        const k = rad * 2.4;
        ctx.moveTo(p.x, p.y - k);
        ctx.quadraticCurveTo(p.x, p.y, p.x + k, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + k);
        ctx.quadraticCurveTo(p.x, p.y, p.x - k, p.y);
        ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - k);
      } else {
        ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();
    }

    // 5. Floating damage & status numbers
    texts = texts.filter((t) => {
      t.age += dt;
      return t.age < t.life;
    });
    for (const t of texts) {
      t.vy += 240 * dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      const u = t.age / t.life;
      const alpha = u < 0.15 ? u / 0.15 : u > 0.65 ? (1 - u) / 0.35 : 1;
      const pop = u < 0.16 ? 0.7 + (u / 0.16) * 0.55 : 1.15 - u * 0.2;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `900 ${Math.round(24 * t.scale * pop)}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = "rgba(8, 8, 12, 0.92)";
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }

    raf = requestAnimationFrame(frame);
  };

  raf = requestAnimationFrame(frame);
  return {
    play,
    floatText,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
    },
  };
}
