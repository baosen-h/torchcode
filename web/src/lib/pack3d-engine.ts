/**
 * 3D WebGL Metallic Foil Pack renderer adapted from 1 in 100 Billion (100bcards).
 * Zero external image assets: procedurally paints Earth, nebula skies, prismatic foil bands,
 * pack emblems, rarity chips, and renders a pillow-inflated crimped-edge 3D foil mesh with tear-off physics.
 */

const TAU = Math.PI * 2;

export interface PackVisualSpec {
  key: string;
  title: string;
  countLabel: string;
  tiers: ("N" | "R" | "SR" | "SSR" | "UR")[];
}

function randomFor(seedNum: number, salt: number): () => number {
  let state = ((seedNum >>> 0) ^ (salt >>> 0)) >>> 0;
  if (!state) state = 0x9e3779b9;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x85ebca6b) + 0x9e3779b9) >>> 0;
    return (state >>> 0) / 4294967296;
  };
}

function hexRgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function rgba(hex: string, a: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

function shade(hex: string, k: number): string {
  const [r, g, b] = hexRgb(hex).map((v) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k))));
  return `rgb(${r},${g},${b})`;
}

const EARTH_LAND: [number, number][][] = [
  [[-168, 66], [-156, 71], [-140, 70], [-125, 70], [-110, 68], [-95, 72], [-82, 73], [-78, 68], [-64, 60], [-55, 52], [-66, 45], [-70, 42], [-75, 36], [-81, 31], [-80, 25], [-84, 30], [-90, 29], [-97, 26], [-97, 20], [-91, 18], [-87, 21], [-87, 15], [-83, 10], [-78, 8], [-80, 7], [-86, 11], [-92, 14], [-97, 16], [-105, 20], [-110, 24], [-112, 30], [-117, 33], [-123, 38], [-124, 46], [-130, 55], [-140, 60], [-152, 59], [-162, 55], [-165, 62]],
  [[-55, 60], [-44, 60], [-22, 70], [-20, 78], [-35, 83], [-58, 82], [-70, 77], [-55, 70]],
  [[-78, 8], [-72, 12], [-62, 10], [-52, 5], [-50, 0], [-35, -6], [-38, -14], [-41, -22], [-48, -27], [-54, -34], [-58, -38], [-65, -42], [-68, -52], [-72, -53], [-75, -46], [-72, -36], [-71, -20], [-76, -14], [-81, -5], [-80, 1]],
  [[-17, 21], [-10, 30], [-6, 35], [10, 37], [20, 32], [32, 31], [35, 28], [38, 18], [43, 12], [51, 12], [48, 4], [40, -3], [40, -15], [35, -22], [32, -28], [27, -34], [19, -35], [15, -28], [12, -17], [13, -8], [9, 0], [9, 4], [-4, 5], [-10, 5], [-16, 12]],
  [[-9, 37], [-9, 43], [-1, 44], [-4, 48], [2, 51], [8, 54], [8, 57], [12, 56], [5, 60], [8, 63], [15, 69], [28, 71], [40, 67], [45, 68], [60, 69], [70, 73], [90, 76], [105, 78], [115, 74], [140, 73], [160, 70], [180, 69], [180, 65], [172, 61], [162, 58], [156, 51], [142, 54], [140, 48], [132, 43], [128, 36], [126, 34], [122, 31], [121, 25], [115, 22], [108, 21], [109, 12], [105, 9], [102, 13], [99, 8], [103, 2], [101, 6], [98, 10], [97, 17], [92, 22], [87, 21], [80, 15], [78, 8], [73, 16], [72, 21], [66, 25], [57, 25], [52, 28], [48, 30], [56, 26], [59, 22], [52, 17], [45, 13], [43, 17], [39, 22], [35, 28], [34, 31], [36, 36], [30, 37], [27, 37], [23, 36], [22, 40], [19, 42], [14, 45], [18, 40], [16, 38], [12, 42], [8, 44], [3, 43], [0, 39], [-5, 36]],
  [[114, -22], [122, -17], [130, -12], [136, -12], [137, -16], [142, -11], [146, -19], [153, -26], [151, -34], [146, -39], [140, -38], [135, -35], [129, -32], [123, -34], [115, -34]],
  [[130, 32], [135, 34], [140, 36], [142, 40], [141, 43], [145, 44], [143, 42], [140, 40], [138, 36], [133, 34]],
];

let earthCanvas: HTMLCanvasElement | null = null;
function paintEarth(): HTMLCanvasElement {
  if (earthCanvas) return earthCanvas;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const X = (lon: number) => ((lon + 180) / 360) * 512;
  const Y = (lat: number) => ((90 - lat) / 180) * 256;
  const rng = randomFor(4543, 0xea27);

  let g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#0c3f8f");
  g.addColorStop(0.3, "#0f58b8");
  g.addColorStop(0.5, "#1668c9");
  g.addColorStop(0.7, "#0f58b8");
  g.addColorStop(1, "#0c3f8f");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);

  const land = () => {
    ctx.beginPath();
    for (const poly of EARTH_LAND) {
      poly.forEach(([lon, lat], i) => (i ? ctx.lineTo(X(lon), Y(lat)) : ctx.moveTo(X(lon), Y(lat))));
      ctx.closePath();
    }
    ctx.rect(0, Y(-70), 512, 30);
  };
  ctx.save();
  ctx.shadowColor = "#4fb3f0";
  ctx.shadowBlur = 5;
  ctx.fillStyle = "#2f8fd8";
  land();
  ctx.fill();
  ctx.restore();

  ctx.save();
  land();
  ctx.clip();
  g = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [lat, color] of [
    [90, "#f4f8fb"], [70, "#e3ecec"], [56, "#3f7d46"], [35, "#a9a866"], [20, "#d1b77b"],
    [0, "#2a7a3c"], [-22, "#b9a765"], [-45, "#5c9450"], [-70, "#e9f0f2"], [-90, "#ffffff"],
  ] as const) {
    g.addColorStop((90 - lat) / 180, color);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  ctx.restore();

  ctx.fillStyle = "#f6fafc";
  ctx.fillRect(0, 0, 512, Y(82));
  for (let i = 0; i < 90; i++) {
    const lat = (rng() * 2 - 1) * 70;
    const x = rng() * 512;
    ctx.fillStyle = `rgba(255,255,255,${0.18 + rng() * 0.36})`;
    ctx.beginPath();
    ctx.ellipse(x, Y(lat), 8 + rng() * 22, 1.5 + rng() * 3.5, (rng() - 0.5) * 0.4, 0, TAU);
    ctx.fill();
  }
  earthCanvas = c;
  return c;
}

function drawGlobe2D(ctx: CanvasRenderingContext2D, cx: number, cy: number, R: number, spin = 1.9) {
  const earth = paintEarth();
  const src = earth.getContext("2d")!.getImageData(0, 0, 512, 256).data;
  const size = Math.max(8, Math.ceil(R * 2));
  const img = ctx.createImageData(size, size);
  const L = [-0.5, -0.62, 0.6];
  const ct = Math.cos(0.41);
  const st = Math.sin(0.41);
  const ca = Math.cos(spin);
  const sa = Math.sin(spin);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5 - R) / R;
      const y = -(py + 0.5 - R) / R;
      const r2 = x * x + y * y;
      if (r2 > 1) continue;
      const z = Math.sqrt(1 - r2);
      const tx = x * ct - y * st;
      const ty = x * st + y * ct;
      const qx = tx * ca + z * sa;
      const qz = -tx * sa + z * ca;
      const u = (((Math.atan2(qx, qz) / TAU + 0.5) * 512) | 0) & 511;
      const v = Math.min(255, Math.max(0, ((0.5 - Math.asin(ty) / Math.PI) * 256) | 0));
      const k = (v * 512 + u) * 4;
      const o = (py * size + px) * 4;
      const day = 0.3 + 0.85 * Math.max(0, Math.min(1, (x * L[0] - y * L[1] + z * L[2] + 0.25) / 0.8));
      const rim = Math.pow(1 - z, 2.4) * 0.7;
      img.data[o] = Math.min(255, src[k] * day * (1 - rim) + 128 * rim);
      img.data[o + 1] = Math.min(255, src[k + 1] * day * (1 - rim) + 190 * rim);
      img.data[o + 2] = Math.min(255, src[k + 2] * day * (1 - rim) + 255 * rim);
      img.data[o + 3] = Math.round(255 * Math.min(1, (1 - Math.sqrt(r2)) * R));
    }
  }
  const tmp = document.createElement("canvas");
  tmp.width = tmp.height = size;
  tmp.getContext("2d")!.putImageData(img, 0, 0);
  ctx.drawImage(tmp, cx - R, cy - R);
}

const FOILS: Record<"blue" | "purple" | "gold", [string[], string]> = {
  blue: [["#bfe0ff", "#5b93f0", "#1f4db8", "#7fb4ff", "#cfe8ff", "#3f73d8"], "#0f2a6e"],
  purple: [["#e2c8ff", "#9a63ee", "#4a1ba6", "#b488fa", "#ecd8ff", "#7038d0"], "#2a0d5e"],
  gold: [["#ffe9a0", "#eab53a", "#a66a08", "#f2cc5e", "#ffefb8", "#c98a18"], "#4a2c05"],
};

const PACK_CHIPS: Record<string, [string, string, string]> = {
  N: ["#d9d1c1", "#f3ede1", "#5a5046"],
  R: ["#1d4590", "#4a86e6", "#eef6ff"],
  SR: ["#4f2796", "#9c6cf0", "#f8efff"],
  SSR: ["#a86c0d", "#f6d470", "#3a2500"],
  UR: ["#ff3d7f", "#f5c400", "#ffffff"],
};

interface PackStyle {
  family: "globe" | "nation" | "era" | "jewel" | "famous" | "ticket";
  foil: "blue" | "purple" | "gold" | null;
  icon: string;
  ground?: [string, string];
  emblemColor?: string;
  accent?: string;
}

function getPackStyle(key: string): PackStyle {
  switch (key) {
    case "base":
      return { family: "globe", foil: null, icon: "globe" };
    case "rare":
      return { family: "globe", foil: "blue", icon: "globe" };
    case "east_asia":
      return { family: "nation", foil: null, icon: "cn", ground: ["#c4161c", "#7c0c11"], emblemColor: "#ffd84a", accent: "#b0121a" };
    case "europe":
      return { family: "nation", foil: null, icon: "europe", ground: ["#234f8a", "#122b4f"], emblemColor: "#e8f0ff", accent: "#f0c860" };
    case "americas":
      return { family: "nation", foil: null, icon: "americas", ground: ["#1f6f8a", "#0d3948"], emblemColor: "#ffd23f", accent: "#9bd45a" };
    case "ancient":
      return { family: "era", foil: null, icon: "antiquity", ground: ["#147078", "#082e34"], emblemColor: "#f4ead0" };
    case "medieval":
      return { family: "era", foil: null, icon: "medieval", ground: ["#6e1d3a", "#2a0a18"], emblemColor: "#efd2a6" };
    case "modern":
      return { family: "era", foil: "blue", icon: "modern", ground: ["#1d4a5c", "#08202a"], emblemColor: "#eef6ff" };
    case "famous":
      return { family: "famous", foil: "purple", icon: "famous" };
    case "super_rare":
      return { family: "jewel", foil: "purple", icon: "superRare" };
    case "gold_famous":
      return { family: "famous", foil: "gold", icon: "goldFamous" };
    case "limited_up":
      return { family: "jewel", foil: "gold", icon: "gold" };
    case "rerun_up":
      return { family: "famous", foil: "purple", icon: "rerun" };
    case "ticket_gift":
      return { family: "ticket", foil: "gold", icon: "ticket" };
    default:
      return { family: "globe", foil: null, icon: "globe" };
  }
}

function paintSpace(ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) {
  const u = w / 104;
  const r = randomFor(seed, 0x57a2c3);
  const g = ctx.createLinearGradient(0, 0, w * 0.6, h);
  g.addColorStop(0, "#2a2f74");
  g.addColorStop(0.5, "#1a1c52");
  g.addColorStop(1, "#0e1136");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const neb = ["#7b52d6", "#2f7fc0", "#c25aa6", "#3a4fd0", "#5ad0d0"];
  for (const [x, y, rad, c, a] of [[0.18, 0.22, 0.6, neb[0], 0.45], [0.88, 0.72, 0.62, neb[1], 0.38], [0.62, 0.12, 0.42, neb[2], 0.24], [0.22, 0.88, 0.5, neb[3], 0.32]] as const) {
    const n = ctx.createRadialGradient(x * w, y * h, 0, x * w, y * h, rad * w);
    n.addColorStop(0, rgba(c, a));
    n.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = n;
    ctx.fillRect(0, 0, w, h);
  }
  for (let i = 0; i < 420; i++) {
    const big = r() > 0.92;
    ctx.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.75})`;
    ctx.beginPath();
    ctx.arc(r() * w, r() * h, (big ? 0.32 + r() * 0.28 : 0.1 + r() * 0.18) * u, 0, TAU);
    ctx.fill();
  }
  for (let i = 0; i < 7; i++) {
    const x = r() * w;
    const y = r() * h;
    const k = (0.7 + r() * 1.2) * u;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(x, y - k * 2);
    ctx.quadraticCurveTo(x, y, x + k * 2, y);
    ctx.quadraticCurveTo(x, y, x, y + k * 2);
    ctx.quadraticCurveTo(x, y, x - k * 2, y);
    ctx.quadraticCurveTo(x, y, x, y - k * 2);
    ctx.fill();
  }
}

function paintFoil(ctx: CanvasRenderingContext2D, w: number, h: number, tone: "blue" | "purple" | "gold", seed: number) {
  const [stops] = FOILS[tone];
  const r = randomFor(seed, 0x51f0);
  const g = ctx.createLinearGradient(0, 0, w, h);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const hues = ["#ff7ad0", "#7ad8ff", "#fff3a0", "#9dffd0", "#c9a0ff"];
  ctx.save();
  ctx.globalCompositeOperation = "soft-light";
  for (let i = 0; i < 14; i++) {
    const x = -h + (i * (w + h)) / 13;
    const bw = 3 + r() * 7;
    ctx.fillStyle = rgba(hues[i % hues.length], 0.5);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + bw, 0);
    ctx.lineTo(x + bw + h * 0.6, h);
    ctx.lineTo(x + h * 0.6, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  for (let i = 0; i < 5; i++) {
    const x = -h * 0.4 + (i * (w + h)) / 4;
    const s = ctx.createLinearGradient(x, 0, x + 16, 0);
    s.addColorStop(0, "rgba(255,255,255,0)");
    s.addColorStop(0.5, "rgba(255,255,255,.32)");
    s.addColorStop(1, "rgba(255,255,255,0)");
    ctx.save();
    ctx.transform(1, 0, 0.6, 1, 0, 0);
    ctx.fillStyle = s;
    ctx.fillRect(x - h * 0.3, 0, 16, h);
    ctx.restore();
  }
  for (let i = 0; i < 24; i++) {
    const x = r() * w;
    const y = r() * h;
    const k = 0.5 + r() * 1.1;
    ctx.fillStyle = "rgba(255,255,255,.95)";
    ctx.beginPath();
    ctx.moveTo(x, y - k * 2);
    ctx.quadraticCurveTo(x, y, x + k * 2, y);
    ctx.quadraticCurveTo(x, y, x, y + k * 2);
    ctx.quadraticCurveTo(x, y, x - k * 2, y);
    ctx.quadraticCurveTo(x, y, x, y - k * 2);
    ctx.fill();
  }
}

function paintGround(ctx: CanvasRenderingContext2D, w: number, h: number, c1: string, c2: string) {
  const g = ctx.createLinearGradient(0, 0, w * 0.3, h);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const v = ctx.createRadialGradient(w / 2, h * 0.42, 10, w / 2, h * 0.42, h * 0.7);
  v.addColorStop(0, "rgba(255,255,255,.15)");
  v.addColorStop(1, "rgba(0,0,0,.22)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

function paintTierRow(ctx: CanvasRenderingContext2D, cx: number, y: number, keys: string[], scale = 1) {
  ctx.font = `700 ${3.4 * scale}px system-ui, sans-serif`;
  const pad = 1.3 * scale;
  const gap = 1.4 * scale;
  const h = 4.9 * scale;
  const widths = keys.map((k) => ctx.measureText(k).width + pad * 2);
  let x = cx - (widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, keys.length - 1)) / 2;
  keys.forEach((k, i) => {
    const [a, b, ink] = PACK_CHIPS[k] || PACK_CHIPS.N;
    const w = widths[i];
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    if (k === "UR") {
      ["#ff3d7f", "#ff9f0a", "#f5c400", "#18c98f", "#2f9bff", "#a855f7"].forEach((c, j, arr) => g.addColorStop(j / (arr.length - 1), c));
    } else {
      g.addColorStop(0, a);
      g.addColorStop(0.5, b);
      g.addColorStop(1, a);
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(x, y - h / 2, w, h, 1.1);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(k, x + w / 2, y + 0.2);
    x += w + gap;
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

function paintEmblem(ctx: CanvasRenderingContext2D, style: PackStyle) {
  const cx = 52;
  const cy = 63;
  const poly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.closePath();
    ctx.fill();
  };
  const dot = (px: number, py: number, r: number) => {
    ctx.beginPath();
    ctx.arc(px, py, r, 0, TAU);
    ctx.fill();
  };

  if (style.family === "famous") {
    const gold = style.foil === "gold";
    const rim = gold ? "#fff0b1" : "#ebd7ff";
    const ink = gold ? "#4a2c05" : "#2a0d5e";
    ctx.save();
    ctx.translate(cx, cy);
    const field = ctx.createRadialGradient(-8, -11, 3, 0, 0, 30);
    field.addColorStop(0, gold ? "#9b5815" : "#6938a3");
    field.addColorStop(1, ink);
    ctx.fillStyle = field;
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 29, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.arc(0, 0, 25.8, 0, TAU);
    ctx.stroke();
    const relief = ctx.createLinearGradient(-12, -19, 13, 20);
    relief.addColorStop(0, "#ffffff");
    relief.addColorStop(0.44, rim);
    relief.addColorStop(1, gold ? "#cd8c35" : "#a171e8");
    ctx.fillStyle = relief;
    ctx.beginPath();
    ctx.moveTo(-16, 18);
    ctx.quadraticCurveTo(-14, 12, -6, 9);
    ctx.lineTo(-5, 3);
    ctx.bezierCurveTo(-12, 0, -13, -12, -7, -17);
    ctx.bezierCurveTo(-2, -22, 7, -19, 9, -13);
    ctx.lineTo(10, -7);
    ctx.lineTo(14, -3);
    ctx.lineTo(11, -1);
    ctx.lineTo(10, 3);
    ctx.quadraticCurveTo(9, 5, 5, 4);
    ctx.lineTo(5, 10);
    ctx.quadraticCurveTo(14, 12, 17, 18);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = ink;
    dot(7, -8, 1);
    ctx.fillStyle = rim;
    if (gold) {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        for (let i = 0; i < 5; i++) {
          const angle = 0.55 + i * 0.25;
          ctx.beginPath();
          ctx.ellipse(22 * Math.sin(angle), 22 * Math.cos(angle), 1.15, 3.25, angle - 0.6, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    } else {
      for (const x of [-19, 19]) {
        poly([[x, -9], [x + 3, -5], [x, -1], [x - 3, -5]]);
      }
    }
    ctx.restore();
    return;
  }

  if (style.family === "jewel" || style.family === "ticket") {
    const gold = style.foil === "gold";
    const dark = gold ? "#3a2206" : "#1e0b45";
    const rim = gold ? "#ffe9a0" : "#e9d2ff";
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.45)";
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    const d = ctx.createRadialGradient(cx - 8, cy - 10, 2, cx, cy, 30);
    d.addColorStop(0, shade(dark, 0.25));
    d.addColorStop(1, dark);
    ctx.fillStyle = d;
    dot(cx, cy, 29);
    ctx.restore();
    ctx.strokeStyle = rim;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, 29, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.arc(cx, cy, 25.5, 0, TAU);
    ctx.stroke();

    if (style.icon === "gold") {
      const g = ctx.createLinearGradient(0, cy - 18, 0, cy + 16);
      g.addColorStop(0, "#fff3b8");
      g.addColorStop(0.5, "#f5c64e");
      g.addColorStop(1, "#c9891a");
      ctx.fillStyle = g;
      poly([[cx - 19, cy + 10], [cx - 21, cy - 10], [cx - 10, cy], [cx, cy - 17], [cx + 10, cy], [cx + 21, cy - 10], [cx + 19, cy + 10]]);
      ctx.fillRect(cx - 19, cy + 12, 38, 4.5);
      for (const [x, y] of [[cx - 21, cy - 11], [cx, cy - 18], [cx + 21, cy - 11]]) dot(x, y, 2.5);
      ctx.fillStyle = "#d7263d";
      dot(cx, cy + 3, 2.6);
      ctx.fillStyle = "#2f7bff";
      dot(cx - 10, cy + 5, 1.8);
      dot(cx + 10, cy + 5, 1.8);
    } else if (style.icon === "ticket") {
      // Glowing 4-point destiny star
      ctx.fillStyle = "#fff3b8";
      ctx.beginPath();
      ctx.moveTo(cx, cy - 19);
      ctx.quadraticCurveTo(cx, cy, cx + 19, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy + 19);
      ctx.quadraticCurveTo(cx, cy, cx - 19, cy);
      ctx.quadraticCurveTo(cx, cy, cx, cy - 19);
      ctx.fill();
    } else {
      const P: [number, number][] = [[cx - 10, cy - 16], [cx + 10, cy - 16], [cx + 20, cy - 5], [cx, cy + 20], [cx - 20, cy - 5]];
      const Q: [number, number][] = [...P, [cx, cy - 5]];
      const facets: [string, string, number[]][] = [
        ["#ffffff", "#d9b8ff", [0, 1, 5]],
        ["#c79bff", "#8a4df0", [1, 2, 5]],
        ["#9a5cf5", "#5a22c0", [2, 3, 5]],
        ["#b98cff", "#6a30d0", [3, 4, 5]],
        ["#f1e2ff", "#b98cff", [4, 0, 5]],
      ];
      for (const [a, b, idx] of facets) {
        const g = ctx.createLinearGradient(cx - 20, cy - 16, cx + 20, cy + 20);
        g.addColorStop(0, a);
        g.addColorStop(1, b);
        ctx.fillStyle = g;
        poly(idx.map((i) => Q[i]));
      }
      ctx.strokeStyle = "rgba(255,255,255,.8)";
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      P.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      ctx.closePath();
      ctx.stroke();
    }
    return;
  }

  if (style.family === "nation") {
    const c = style.emblemColor || "#ffd84a";
    const a = style.accent || "#ffffff";
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = c;
    ctx.strokeStyle = c;
    if (style.icon === "cn") {
      for (let i = 0; i < 3; i++) {
        const w = 22 + i * 13;
        const y = -19 + i * 11;
        poly([[-w / 2 - 4, y + 5], [-w / 2 + 3, y], [w / 2 - 3, y], [w / 2 + 4, y + 5]]);
        ctx.fillRect(-w / 2 + 2, y + 5, w - 4, 6);
      }
      dot(0, -22, 2.6);
      ctx.fillRect(-27, 16, 54, 4);
      ctx.fillRect(-31, 21, 62, 4);
      ctx.fillStyle = a;
      ctx.fillRect(-3, 7, 6, 9);
    } else if (style.icon === "europe") {
      poly([[-9, 28], [9, 28], [5, -6], [-5, -6]]);
      dot(0, -8, 6);
      ctx.fillStyle = "rgba(0,0,0,.4)";
      ctx.fillRect(-2.5, 18, 5, 10);
      ctx.fillStyle = a;
      ctx.translate(0, -8);
      ctx.rotate(0.42);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        poly([[2, -1.2], [27, -1.2], [27, 5.5], [6, 5.5]]);
      }
      dot(0, 0, 2.4);
    } else {
      ctx.beginPath();
      ctx.ellipse(0, -5, 9.5, 24, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = a;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(0, 30);
        ctx.quadraticCurveTo(-25 * s, 16, -15 * s, -12);
        ctx.quadraticCurveTo(-9 * s, 10, 0, 30);
        ctx.fill();
      }
    }
    ctx.restore();
    return;
  }

  if (style.family === "era") {
    const c = style.emblemColor || "#f4ead0";
    ctx.fillStyle = c;
    ctx.strokeStyle = c;
    if (style.icon === "antiquity") {
      poly([[cx, cy - 28], [cx + 28, cy - 11], [cx - 28, cy - 11]]);
      ctx.fillRect(cx - 26, cy - 8, 52, 3.8);
      for (let i = 0; i < 5; i++) ctx.fillRect(cx - 23 + i * 10.6, cy - 2.5, 4.6, 22);
      ctx.fillRect(cx - 27, cy + 20, 54, 3.8);
      ctx.fillRect(cx - 31, cy + 25, 62, 3.8);
    } else if (style.icon === "medieval") {
      const tower = (x: number, w: number, top: number) => {
        ctx.fillRect(x, top + 5, w, cy + 28 - top - 5);
        for (let i = 0; i < 3; i++) ctx.fillRect(x + (i * (w - 4)) / 2, top, 4, 6);
      };
      tower(cx - 28, 15, cy - 24);
      tower(cx + 13, 15, cy - 24);
      tower(cx - 13, 26, cy - 7);
      ctx.fillStyle = "rgba(0,0,0,.45)";
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 28);
      ctx.lineTo(cx - 6, cy + 15);
      ctx.arc(cx, cy + 15, 6, Math.PI, 0);
      ctx.lineTo(cx + 6, cy + 28);
      ctx.fill();
    } else {
      if (style.foil) {
        ctx.save();
        ctx.fillStyle = "#0e2444";
        dot(cx, cy, 29);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, 29, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }
      ctx.fillStyle = c;
      const b = [[cx - 22, cy - 1, 9], [cx - 12, cy - 16, 10], [cx - 1, cy - 8, 8], [cx + 8, cy - 22, 9], [cx + 18, cy + 2, 7]];
      for (const [x, top, w] of b) ctx.fillRect(x, top, w, cy + 20 - top);
    }
    return;
  }

  // Globe glow backdrop
  const g = ctx.createRadialGradient(cx, cy, 21, cx, cy, 32);
  g.addColorStop(0, "rgba(120,190,255,.65)");
  g.addColorStop(1, "rgba(120,190,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 20, 104, 100);
  if (style.foil) {
    ctx.fillStyle = "#0a1638";
    dot(cx, cy, 26.5);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, 26.5, 0, TAU);
    ctx.stroke();
  }
}

function paintLabel(canvas: HTMLCanvasElement, back: boolean, flatGlobe: boolean, spec: PackVisualSpec) {
  const ctx = canvas.getContext("2d")!;
  const s = canvas.width / 104;
  const style = getPackStyle(spec.key);
  ctx.setTransform(s, 0, 0, s, 0, 0);

  if (style.foil) paintFoil(ctx, 104, 150, style.foil, back ? 11 : 7);
  else if (style.ground) paintGround(ctx, 104, 150, style.ground[0], style.ground[1]);
  else paintSpace(ctx, 104, 150, back ? 11 : 7);

  const edge = style.foil ? rgba(FOILS[style.foil][1], 0.62) : "rgba(4,5,24,.45)";
  const line = style.foil ? "rgba(255,255,255,.9)" : "rgba(225,232,255,.72)";
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 104, 13);
  ctx.fillRect(0, 137, 104, 13);
  ctx.fillStyle = line;
  ctx.fillRect(0, 13, 104, 0.35);
  ctx.fillRect(0, 136.65, 104, 0.35);

  if (style.foil) {
    ctx.strokeStyle = "rgba(255,255,255,.85)";
    ctx.lineWidth = 0.9;
    ctx.strokeRect(4.5, 17.5, 95, 115);
    ctx.strokeStyle = rgba(FOILS[style.foil][1], 0.5);
    ctx.lineWidth = 0.35;
    ctx.strokeRect(6.3, 19.3, 91.4, 111.4);
  }

  if (back) {
    ctx.strokeStyle = line;
    ctx.lineWidth = 0.35;
    if (!style.foil) ctx.strokeRect(8, 24, 88, 104);
    ctx.fillStyle = style.foil ? FOILS[style.foil][1] : "#ffffff";
    ctx.font = "700 8px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(spec.title, 52, 76);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    return;
  }

  paintEmblem(ctx, style);
  if (flatGlobe && style.family === "globe") {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawGlobe2D(ctx, 52 * s, 63 * s, 23.6 * s, 1.9);
    ctx.restore();
  }

  // Name plate
  const title = spec.title;
  let size = title.length <= 5 ? 10.2 : title.length <= 8 ? 8.6 : 7.2;
  ctx.font = `700 ${size}px system-ui, sans-serif`;
  let tw = ctx.measureText(title).width;
  while (tw > 82 && size > 5) {
    size *= 0.9;
    ctx.font = `700 ${size}px system-ui, sans-serif`;
    tw = ctx.measureText(title).width;
  }
  const plateW = Math.min(88, tw + 12);
  ctx.fillStyle = style.foil ? rgba(FOILS[style.foil][1], 0.88) : "rgba(6,6,26,.58)";
  ctx.beginPath();
  ctx.roundRect(52 - plateW / 2, 99, plateW, 16, 3.5);
  ctx.fill();
  if (style.foil) {
    ctx.strokeStyle = "rgba(255,255,255,.8)";
    ctx.lineWidth = 0.45;
    ctx.stroke();
  }
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(title, 52, 107.2);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // Top-right card count chip
  ctx.font = "700 6.8px system-ui, sans-serif";
  const cw = ctx.measureText(spec.countLabel).width + 6;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(97 - cw, 17.5, cw, 10.5, 2.4);
  ctx.fill();
  ctx.fillStyle = style.foil ? FOILS[style.foil][1] : "#1a1830";
  ctx.fillText(spec.countLabel, 100 - cw, 25);

  paintTierRow(ctx, 52, 123.5, spec.tiers, spec.tiers.length <= 2 ? 1.4 : 1.0);
}

function paintLabelSquare(square: HTMLCanvasElement, back: boolean, spec: PackVisualSpec) {
  const label = document.createElement("canvas");
  label.width = Math.round(square.width * 0.8125);
  label.height = Math.round(square.width * 1.171875);
  paintLabel(label, back, false, spec);
  square.getContext("2d")!.drawImage(label, 0, 0, square.width, square.height);
}

const PACK_VS = `
attribute vec3 aP;
uniform mat3 uM;uniform float uTear,uPass,uFly,uAspect,uKappa,uScale;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float pillow(vec2 uv){float x=abs(uv.x*2.-1.);float fu=pow(max(1.-x*x*x,0.),.7);float gv=smoothstep(.085,.22,uv.y)*smoothstep(.915,.78,uv.y);return .17*fu*gv+.004;}
void main(){
  vec2 uv=aP.xy;
  vec3 p=vec3(uv.x*2.-1.,(1.-2.*uv.y)*HH,aP.z*pillow(uv));
  float th=0.;
  if(uPass>.5){
    float px=uTear*2.-1.,yl=(1.-2.*V0)*HH,d=max(0.,px-p.x),k=max(uKappa,.001),h=p.y-yl;
    th=k*d;
    if(d>0.){p.xy=vec2(px,yl)+vec2(-sin(th)/k,(1.-cos(th))/k)+h*vec2(sin(th),cos(th));p.z+=d*.24;}
    p.xy+=uFly*vec2(1.5,2.4);p.z+=uFly*.9;
  }
  vTheta=th;vUV=uv;vSide=aP.z;
  vec3 q=uM*(p*uScale);
  float w=9.-q.z;
  gl_Position=vec4(q.x*4.333/uAspect,q.y*4.333,-q.z*.3,w);
}`;

const PACK_FS = `
precision highp float;
uniform sampler2D uTex,uTexB,uTexE;uniform mat3 uM;uniform float uTear,uPass,uTime,uAlpha,uSpin;uniform vec3 uGlow;
varying vec2 vUV;varying float vSide,vTheta;
const float HH=1.4423;const float V0=.118;
float tri(float x){return abs(fract(x)-.5)*2.;}
float pillow(vec2 uv){float x=abs(uv.x*2.-1.);float fu=pow(max(1.-x*x*x,0.),.7);float gv=smoothstep(.085,.22,uv.y)*smoothstep(.915,.78,uv.y);return .17*fu*gv+.004;}
vec2 globe(vec2 uv){return (vec2(uv.x*2.-1.,(1.-2.*uv.y)*HH)-vec2(0.,.22))/.46;}
float height(vec2 uv,float side){
  float h=pillow(uv);
  float seal=1.-smoothstep(.083,.092,uv.y)*smoothstep(.917,.908,uv.y);
  h+=seal*.0055*sin(uv.x*276.46);
  float dS=min(abs(uv.y-.09),abs(uv.y-.91));
  h+=(1.-seal)*.0024*sin(uv.x*58.+sin(uv.y*9.)*1.6)*exp(-dS*11.);
  h+=.0035*sin(uv.x*7.+uv.y*5.+sin(uv.y*11.)*2.);
  if(side>0.&&uSpin>-1500.){float r2=dot(globe(uv),globe(uv));if(r2<1.)h+=.21*sqrt(1.-r2);}
  return h;
}
void main(){
  vec2 uv=vUV;
  float zz=.011*tri(uv.x*26.);
  if(uv.y<zz||uv.y>1.-zz)discard;
  float jag=V0+.008*(tri(uv.x*23.7)-.5)+.005*(tri(uv.x*61.3+.3)-.5);
  bool strip=uv.y<jag;
  if(uPass<.5){if(strip&&uv.x<uTear)discard;}else{if(!strip||uv.x>uTear)discard;}
  float e=.0022;
  float hx=(height(uv+vec2(e,0.),vSide)-height(uv-vec2(e,0.),vSide))/(4.*e);
  float hy=-(height(uv+vec2(0.,e),vSide)-height(uv-vec2(0.,e),vSide))/(4.*e*HH);
  vec3 N=normalize(vec3(-hx,-hy,1.));
  if(uPass>.5){float c=cos(vTheta),s=sin(vTheta);N.xy=vec2(N.x*c+N.y*s,-N.x*s+N.y*c);}
  if(vSide<0.)N=-N;
  vec3 Nw=normalize(uM*N);
  bool inner=Nw.z<0.;
  if(inner)Nw=-Nw;
  vec3 alb=vSide>0.?texture2D(uTex,uv).rgb:texture2D(uTexB,vec2(1.-uv.x,uv.y)).rgb;
  vec3 L1=normalize(vec3(-.5,.75,.8)),L2=normalize(vec3(.75,.15,.5)),V=vec3(0.,0.,1.);
  float diff=.5+.5*max(dot(Nw,L1),0.)+.12*max(dot(Nw,L2),0.);
  float sp=pow(max(dot(Nw,normalize(L1+V)),0.),70.)*1.1+pow(max(dot(Nw,normalize(L2+V)),0.),22.)*.22;
  vec3 R=reflect(-V,Nw);
  float env=pow(.5+.5*sin(R.y*7.+R.x*3.5+1.2),7.)*.27+pow(.5+.5*sin(R.x*5.-R.y*2.+3.),10.)*.12;
  float fres=pow(1.-Nw.z,3.);
  vec3 col=alb*diff+(sp+env)*vec3(1.,.97,.92)+fres*vec3(.62,.68,1.)*.38;
  if(vSide>0.){
    vec2 g=globe(uv);float r=length(g);
    if(r<1.&&uSpin>-500.){
      vec3 n=vec3(g,sqrt(1.-r*r));
      vec3 t=vec3(n.x*.917-n.y*.399,n.x*.399+n.y*.917,n.z);
      float a=uTime*.22+1.9;
      vec3 q=vec3(t.x*cos(a)+t.z*sin(a),t.y,-t.x*sin(a)+t.z*cos(a));
      vec3 tex=texture2D(uTexE,vec2(atan(q.x,q.z)/6.2832+.5,.5-asin(clamp(q.y,-1.,1.))/3.1416)).rgb;
      vec3 Ns=normalize(uM*n);if(Ns.z<0.)Ns=-Ns;
      float day=smoothstep(-.3,.55,dot(Ns,L1));
      float sea=step(tex.r*1.45,tex.b)*step(tex.g,tex.b);
      vec3 ec=tex*(.26+.9*day)+sea*pow(max(dot(Ns,normalize(L1+V)),0.),34.)*.7+pow(max(dot(Ns,normalize(L1+V)),0.),120.)*.5;
      ec=mix(ec,vec3(.5,.76,1.),pow(1.-Ns.z,2.3)*.8);
      col=mix(col,ec,smoothstep(1.,.965,r));
    }
  }
  if(inner)col=vec3(.74,.76,.9)*(.3+.45*diff)+uGlow*.75+sp*.3;
  float edge=smoothstep(.0055,.0,abs(uv.y-jag))*step(uv.x,uTear+.004);
  col=mix(col,vec3(.96,.95,1.),edge*.85);
  gl_FragColor=vec4(col*uAlpha,uAlpha);
}`;

interface GlPackCtx {
  gl: WebGLRenderingContext;
  u: Record<string, WebGLUniformLocation | null>;
  count: number;
  tex: [WebGLTexture, WebGLTexture, WebGLTexture];
}

function createGlPack(canvas: HTMLCanvasElement, nu: number, nv: number, preserveBuffer = false): GlPackCtx | null {
  try {
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: preserveBuffer,
    });
    if (!gl) return null;
    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader err");
      return sh;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, PACK_VS));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, PACK_FS));
    gl.bindAttribLocation(prog, 0, "aP");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || "link err");
    gl.useProgram(prog);

    const verts: number[] = [];
    for (const side of [1, -1]) {
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const u0 = i / nu;
          const u1 = (i + 1) / nu;
          const v0 = j / nv;
          const v1 = (j + 1) / nv;
          verts.push(u0, v0, side, u1, v0, side, u1, v1, side, u0, v0, side, u1, v1, side, u0, v1, side);
        }
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of ["uM", "uTear", "uPass", "uFly", "uAspect", "uKappa", "uScale", "uTime", "uAlpha", "uGlow", "uTex", "uTexB", "uTexE", "uSpin"]) {
      u[name] = gl.getUniformLocation(prog, name);
    }
    const tex: [WebGLTexture, WebGLTexture, WebGLTexture] = [gl.createTexture()!, gl.createTexture()!, gl.createTexture()!];
    gl.uniform1i(u.uTex, 0);
    gl.uniform1i(u.uTexB, 1);
    gl.uniform1i(u.uTexE, 2);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, tex[2]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintEarth());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    return { gl, u, count: verts.length / 3, tex };
  } catch {
    return null;
  }
}

function uploadLabelTextures(ctx: GlPackCtx, spec: PackVisualSpec, texSize = 512) {
  const { gl, tex } = ctx;
  [false, true].forEach((back, idx) => {
    const sq = document.createElement("canvas");
    sq.width = sq.height = texSize;
    paintLabelSquare(sq, back, spec);
    gl.activeTexture(gl.TEXTURE0 + idx);
    gl.bindTexture(gl.TEXTURE_2D, tex[idx]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sq);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  });
}

function rotMat(yaw: number, pitch: number, roll: number): number[] {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  const cz = Math.cos(roll);
  const sz = Math.sin(roll);
  return [
    cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz,
    sy * cx, -sx, cy * cx,
  ];
}

// Shared offscreen WebGL renderer for Market & Tray mini-packs
let miniOffscreen: { canvas: HTMLCanvasElement; ctx: GlPackCtx } | null = null;
const miniCache = new Map<string, HTMLCanvasElement>();

function ensureMiniGl() {
  if (miniOffscreen) return miniOffscreen;
  const c = document.createElement("canvas");
  c.width = 240;
  c.height = 320;
  const ctx = createGlPack(c, 24, 36, true);
  if (!ctx) return null;
  miniOffscreen = { canvas: c, ctx };
  return miniOffscreen;
}

export function renderMiniPackToCanvas(
  target: HTMLCanvasElement,
  spec: PackVisualSpec,
  phase = 0,
  roll = -0.04,
) {
  const cacheKey = `${spec.key}|${spec.title}|${spec.countLabel}|${phase.toFixed(1)}|${roll.toFixed(2)}`;
  const cached = miniCache.get(cacheKey);
  const w = 240;
  const h = 320;
  if (target.width !== w || target.height !== h) {
    target.width = w;
    target.height = h;
  }
  const tctx = target.getContext("2d");
  if (!tctx) return;

  if (cached) {
    tctx.clearRect(0, 0, w, h);
    tctx.drawImage(cached, 0, 0, w, h);
    return;
  }

  const mini = ensureMiniGl();
  if (mini && !mini.ctx.gl.isContextLost()) {
    const { gl, u, count } = mini.ctx;
    uploadLabelTextures(mini.ctx, spec, 512);
    const style = getPackStyle(spec.key);
    const yaw = 0.28 * Math.sin(phase + 0.9);
    const pitch = -0.05;
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(u.uM, false, rotMat(yaw, pitch, roll));
    gl.uniform1f(u.uAspect, w / h);
    gl.uniform1f(u.uTear, 0);
    gl.uniform1f(u.uKappa, 0.55);
    gl.uniform1f(u.uScale, 1.32);
    gl.uniform1f(u.uTime, phase * 2 + 1.2);
    gl.uniform3f(u.uGlow, 0, 0, 0);
    gl.uniform1f(u.uPass, 0);
    gl.uniform1f(u.uFly, 0);
    gl.uniform1f(u.uAlpha, 1);
    gl.uniform1f(u.uSpin, style.family === "globe" ? 0 : -2000);
    gl.drawArrays(gl.TRIANGLES, 0, count);

    tctx.clearRect(0, 0, w, h);
    tctx.drawImage(mini.canvas, 0, 0, w, h);
    const saved = document.createElement("canvas");
    saved.width = w;
    saved.height = h;
    saved.getContext("2d")!.drawImage(target, 0, 0);
    if (miniCache.size > 48) {
      const oldest = miniCache.keys().next().value;
      if (oldest) miniCache.delete(oldest);
    }
    miniCache.set(cacheKey, saved);
    return;
  }

  // Fallback crisp 2D flat pack render
  const flat = document.createElement("canvas");
  flat.width = 208;
  flat.height = 300;
  paintLabel(flat, false, true, spec);
  tctx.clearRect(0, 0, w, h);
  tctx.drawImage(flat, 16, 10, 208, 300);
}

export interface HeroPackHandle {
  updateSpec(spec: PackVisualSpec): void;
  triggerTear(): void;
  destroy(): void;
}

export function mountHeroPack3D(
  canvas: HTMLCanvasElement,
  initialSpec: PackVisualSpec,
): HeroPackHandle {
  const ctx = createGlPack(canvas, 36, 56, false);
  let spec = initialSpec;
  let raf = 0;
  let hoverYaw = 0;
  let hoverPitch = 0;
  let tear = 0;
  let tearing = false;
  let tearStart = 0;

  const paintFallback = () => {
    const w = 312;
    const h = 450;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    paintLabel(canvas, false, true, spec);
  };

  if (ctx) {
    uploadLabelTextures(ctx, spec, 512);
  } else {
    paintFallback();
  }

  const onPointerMove = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    hoverYaw = nx * 0.42;
    hoverPitch = -ny * 0.18;
  };
  const onPointerLeave = () => {
    hoverYaw = 0;
    hoverPitch = 0;
  };
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerleave", onPointerLeave);

  let curYaw = 0;
  let curPitch = 0;

  const frame = (now: number) => {
    raf = 0;
    if (!canvas.isConnected || !ctx || ctx.gl.isContextLost()) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(100, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(140, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const t = now / 1000;
    if (tearing) {
      const elapsed = (now - tearStart) / 380;
      tear = Math.min(1, elapsed);
      if (elapsed >= 1.55) {
        tearing = false;
        tear = 0;
      }
    }
    const fly = tearing && tear >= 0.98 ? Math.min(1, (now - tearStart - 360) / 240) : 0;

    const targetYaw = tearing ? 0 : hoverYaw || 0.36 * Math.sin(t * 0.85);
    const targetPitch = tearing ? 0 : hoverPitch || 0.08 * Math.sin(t * 0.6 + 1) - 0.04;
    curYaw += (targetYaw - curYaw) * 0.12;
    curPitch += (targetPitch - curPitch) * 0.12;
    const roll = tearing ? 0 : -0.05;

    const { gl, u, count } = ctx;
    const style = getPackStyle(spec.key);
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(u.uM, false, rotMat(curYaw, curPitch, roll));
    gl.uniform1f(u.uAspect, w / h);
    gl.uniform1f(u.uTear, tear);
    gl.uniform1f(u.uKappa, 0.55 + 1.25 * tear);
    gl.uniform1f(u.uScale, 1.26);
    gl.uniform1f(u.uTime, t);
    gl.uniform1f(u.uSpin, style.family === "globe" ? 0 : -2000);
    const shine = Math.min(1, tear * 2.5);
    gl.uniform3f(u.uGlow, 1.0 * shine, 0.82 * shine, 0.42 * shine);
    gl.uniform1f(u.uPass, 0);
    gl.uniform1f(u.uFly, 0);
    gl.uniform1f(u.uAlpha, 1);
    gl.drawArrays(gl.TRIANGLES, 0, count);

    if (tear > 0 && fly < 1) {
      gl.uniform1f(u.uPass, 1);
      gl.uniform1f(u.uFly, fly);
      gl.uniform1f(u.uAlpha, 1 - fly);
      gl.drawArrays(gl.TRIANGLES, 0, count);
    }

    if (!document.hidden) {
      raf = requestAnimationFrame(frame);
    }
  };

  if (ctx) {
    raf = requestAnimationFrame(frame);
  }

  return {
    updateSpec(nextSpec) {
      spec = nextSpec;
      if (ctx && !ctx.gl.isContextLost()) uploadLabelTextures(ctx, spec, 512);
      else paintFallback();
    },
    triggerTear() {
      tearing = true;
      tear = 0.02;
      tearStart = performance.now();
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
    },
  };
}
