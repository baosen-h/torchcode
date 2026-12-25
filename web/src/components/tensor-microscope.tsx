"use client";

import "@/app/tensor-microscope.css";

import { useMemo, useRef, useState } from "react";
import {
  Activity,
  Compass,
  Cpu,
  Grid3x3,
  RotateCcw,
  Shuffle,
  Sliders,
  Sparkles,
} from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { playSfx } from "@/lib/sound-engine";

export type TensorInstrumentId = "attention" | "rope" | "memory" | "precision";

export function inferInstrumentForProblem(title: string, description = ""): TensorInstrumentId {
  const hay = `${title} ${description}`.toLowerCase();
  if (/(rope|rotary|positional|sinusoid|alibi|旋转位置|位置编码)/.test(hay)) return "rope";
  if (/(flash|sram|stride|transpose|contiguous|tile|cuda|triton|kernel|memory|hbm|分块|步幅|显存|核函数)/.test(hay)) {
    return "memory";
  }
  if (/(norm|rmsnorm|layernorm|quant|bf16|fp16|mixed.?precision|accum|int8|归一化|混合精度|量化)/.test(hay)) {
    return "precision";
  }
  return "attention";
}

const TOKENS_ZH = ["t0 · 论文", "t1 · 算子", "t2 · 注意力", "t3 · 张量"];
const TOKENS_EN = ["t0 · Paper", "t1 · Kernel", "t2 · Attend", "t3 · Tensor"];

const DEFAULT_Q = [
  [1.4, -0.6, 0.8, 0.3],
  [0.2, 1.5, -0.4, 0.9],
  [-0.7, 0.9, 1.6, -0.2],
  [1.1, 0.4, -0.5, 1.3],
];

const DEFAULT_K = [
  [1.3, -0.4, 0.6, 0.2],
  [0.1, 1.4, -0.3, 0.8],
  [-0.6, 0.8, 1.5, -0.1],
  [0.9, 0.5, -0.4, 1.4],
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function quantizeBf16(x: number): number {
  const buf = new ArrayBuffer(4);
  const f32 = new Float32Array(buf);
  const u32 = new Uint32Array(buf);
  f32[0] = x;
  // Round-to-nearest-even to top 16 bits
  const roundingBias = 0x7fff + ((u32[0] >>> 16) & 1);
  u32[0] = (u32[0] + roundingBias) & 0xffff0000;
  return f32[0];
}

function quantizeFp16(x: number): number {
  if (!Number.isFinite(x)) return x;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  if (ax > 65504) return sign * 65504;
  if (ax < 6.103515625e-5) return 0;
  const exp = Math.floor(Math.log2(ax));
  const step = Math.pow(2, exp - 10);
  return sign * Math.round(ax / step) * step;
}

function quantizeInt8Symmetric(vals: number[]): number[] {
  const maxAbs = Math.max(1e-6, ...vals.map((v) => Math.abs(v)));
  const scale = maxAbs / 127;
  return vals.map((v) => Math.round(clamp(v / scale, -127, 127)) * scale);
}

function MatrixCellScrubber({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (next: number) => void;
  ariaLabel: string;
}) {
  const dragRef = useRef<{ startY: number; startVal: number } | null>(null);
  const norm = clamp(value / 3, -1, 1);
  const bg =
    norm >= 0
      ? `color-mix(in srgb, var(--accent-warm) ${Math.round(12 + norm * 48)}%, var(--surface-0))`
      : `color-mix(in srgb, #38bdf8 ${Math.round(12 + Math.abs(norm) * 44)}%, var(--surface-0))`;

  return (
    <button
      type="button"
      className="tm-matrix-cell"
      style={{ background: bg }}
      aria-label={ariaLabel}
      title={`${value.toFixed(2)} (drag up/down or click)`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { startY: event.clientY, startVal: value };
      }}
      onPointerMove={(event) => {
        if (!dragRef.current) return;
        const dy = dragRef.current.startY - event.clientY;
        const next = Math.round(clamp(dragRef.current.startVal + dy * 0.03, -3, 3) * 10) / 10;
        if (next !== value) onChange(next);
      }}
      onPointerUp={(event) => {
        if (!dragRef.current) return;
        const moved = Math.abs(dragRef.current.startY - event.clientY);
        dragRef.current = null;
        if (moved < 3) {
          playSfx("tick");
          const stepped = value >= 2.5 ? -1.5 : Math.round((value + 0.5) * 10) / 10;
          onChange(stepped);
        }
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onPointerCancel={() => {
        dragRef.current = null;
      }}
    >
      <span>{value >= 0 ? `+${value.toFixed(1)}` : value.toFixed(1)}</span>
    </button>
  );
}

function AttentionInstrument({ zh }: { zh: boolean }) {
  const [qMat, setQMat] = useState<number[][]>(() => DEFAULT_Q.map((r) => [...r]));
  const [kMat, setKMat] = useState<number[][]>(() => DEFAULT_K.map((r) => [...r]));
  const [temperature, setTemperature] = useState(1.0);
  const [causalMask, setCausalMask] = useState(true);
  const [topP, setTopP] = useState(1.0);
  const [focusQuery, setFocusQuery] = useState<number | null>(null);
  const tokens = zh ? TOKENS_ZH : TOKENS_EN;

  const computed = useMemo(() => {
    const dk = qMat[0].length;
    const scale = Math.sqrt(dk) * Math.max(0.15, temperature);
    const logits: number[][] = [];
    const weights: number[][] = [];
    const entropies: number[] = [];
    let keptCells = 0;

    for (let i = 0; i < 4; i += 1) {
      const rowLogits: number[] = [];
      for (let j = 0; j < 4; j += 1) {
        if (causalMask && j > i) {
          rowLogits.push(Number.NEGATIVE_INFINITY);
        } else {
          let dot = 0;
          for (let d = 0; d < dk; d += 1) dot += qMat[i][d] * kMat[j][d];
          rowLogits.push(dot / scale);
        }
      }
      logits.push(rowLogits);

      const finite = rowLogits.filter((v) => Number.isFinite(v));
      const maxV = finite.length ? Math.max(...finite) : 0;
      const exps = rowLogits.map((v) => (Number.isFinite(v) ? Math.exp(v - maxV) : 0));
      const sumExp = exps.reduce((a, b) => a + b, 0) || 1;
      const probs = exps.map((e) => e / sumExp);

      // Apply Top-p nucleus filtering cleanly
      const order = [0, 1, 2, 3].sort((a, b) => probs[b] - probs[a]);
      const filtered = [0, 0, 0, 0];
      let cum = 0;
      for (let k = 0; k < order.length; k += 1) {
        const idx = order[k];
        if (k === 0 || cum < topP - 1e-9) {
          filtered[idx] = probs[idx];
          cum += probs[idx];
        }
      }
      const fSum = filtered.reduce((a, b) => a + b, 0) || 1;
      const normProbs = filtered.map((p) => p / fSum);
      weights.push(normProbs);

      let entropy = 0;
      for (const p of normProbs) {
        if (p > 1e-6) {
          entropy -= p * Math.log2(p);
          keptCells += 1;
        }
      }
      entropies.push(entropy);
    }

    const avgEntropy = entropies.reduce((a, b) => a + b, 0) / entropies.length;
    const maxWeight = Math.max(...weights.flat());
    return { logits, weights, entropies, avgEntropy, maxWeight, keptCells };
  }, [qMat, kMat, temperature, causalMask, topP]);

  function updateCell(which: "q" | "k", r: number, c: number, next: number) {
    const setter = which === "q" ? setQMat : setKMat;
    setter((prev) => prev.map((row, ri) => (ri === r ? row.map((v, ci) => (ci === c ? next : v)) : row)));
  }

  function randomize() {
    playSfx("tick");
    const gen = () =>
      Array.from({ length: 4 }, () =>
        Array.from({ length: 4 }, () => Math.round((Math.random() * 4 - 2) * 10) / 10),
      );
    setQMat(gen());
    setKMat(gen());
  }

  function reset() {
    playSfx("tick");
    setQMat(DEFAULT_Q.map((r) => [...r]));
    setKMat(DEFAULT_K.map((r) => [...r]));
    setTemperature(1.0);
    setCausalMask(true);
    setTopP(1.0);
  }

  return (
    <div className="tm-instrument-body">
      <div className="tm-control-deck">
        <label className="tm-slider-knob">
          <span>{zh ? "温度 τ" : "Temp τ"}</span>
          <strong>{temperature.toFixed(2)}</strong>
          <input
            type="range"
            min={0.2}
            max={3.0}
            step={0.05}
            value={temperature}
            onChange={(e) => setTemperature(Number(e.target.value))}
          />
        </label>
        <label className="tm-slider-knob">
          <span>Top-p</span>
          <strong>{topP.toFixed(2)}</strong>
          <input
            type="range"
            min={0.25}
            max={1.0}
            step={0.05}
            value={topP}
            onChange={(e) => setTopP(Number(e.target.value))}
          />
        </label>
        <button
          type="button"
          className={`tm-toggle-btn${causalMask ? " is-on" : ""}`}
          onClick={() => {
            playSfx("tick");
            setCausalMask((v) => !v);
          }}
        >
          {causalMask ? (zh ? "因果掩码: 开" : "Causal Mask: ON") : (zh ? "因果掩码: 关" : "Causal Mask: OFF")}
        </button>
        <div className="tm-deck-actions">
          <button type="button" className="tm-mini-btn" onClick={randomize}>
            <Shuffle size={13} />
            {zh ? "随机张量" : "Randomize"}
          </button>
          <button type="button" className="tm-mini-btn" onClick={reset}>
            <RotateCcw size={13} />
            {zh ? "重置" : "Reset"}
          </button>
        </div>
      </div>

      <div className="tm-attention-stage">
        {/* Editable Q & K matrices */}
        <div className="tm-matrices-col">
          <div className="tm-matrix-block">
            <div className="tm-block-head">
              <strong>Q ∈ ℝ⁴ˣ⁴</strong>
              <small>{zh ? "上下拖拽任意数值格" : "Drag any cell vertically"}</small>
            </div>
            <div className="tm-matrix-grid">
              {qMat.map((row, r) =>
                row.map((val, c) => (
                  <MatrixCellScrubber
                    key={`q-${r}-${c}`}
                    value={val}
                    ariaLabel={`Q[${r},${c}]`}
                    onChange={(next) => updateCell("q", r, c, next)}
                  />
                )),
              )}
            </div>
          </div>

          <div className="tm-matrix-block">
            <div className="tm-block-head">
              <strong>K ∈ ℝ⁴ˣ⁴</strong>
              <small>{zh ? "实时联动注意力流" : "Drives live flux"}</small>
            </div>
            <div className="tm-matrix-grid">
              {kMat.map((row, r) =>
                row.map((val, c) => (
                  <MatrixCellScrubber
                    key={`k-${r}-${c}`}
                    value={val}
                    ariaLabel={`K[${r},${c}]`}
                    onChange={(next) => updateCell("k", r, c, next)}
                  />
                )),
              )}
            </div>
          </div>
        </div>

        {/* Live SVG Attention Flux Ribbons */}
        <div className="tm-flux-panel">
          <div className="tm-block-head">
            <strong>{zh ? "实时注意力通量图 · Attention Flux" : "Live Attention Flux Graph"}</strong>
            <small>{zh ? "悬停左侧 Query 聚焦单行流向" : "Hover a Query token to isolate row"}</small>
          </div>
          <div className="tm-flux-svg-wrap">
            <div className="tm-flux-tokens is-left">
              {tokens.map((tok, i) => (
                <button
                  key={tok}
                  type="button"
                  className={`tm-flux-token${focusQuery === i ? " is-active" : ""}`}
                  onMouseEnter={() => setFocusQuery(i)}
                  onMouseLeave={() => setFocusQuery(null)}
                  onClick={() => setFocusQuery((cur) => (cur === i ? null : i))}
                >
                  <span>{tok}</span>
                  <em>H={computed.entropies[i].toFixed(2)}</em>
                </button>
              ))}
            </div>

            <svg className="tm-flux-svg" viewBox="0 0 240 220" preserveAspectRatio="none" aria-hidden="true">
              {computed.weights.map((row, i) =>
                row.map((w, j) => {
                  if (w < 0.005) return null;
                  const y1 = 27.5 + i * 55;
                  const y2 = 27.5 + j * 55;
                  const dimmed = focusQuery !== null && focusQuery !== i;
                  const strokeW = Math.max(1, w * 13);
                  const opacity = dimmed ? 0.08 : 0.22 + w * 0.78;
                  return (
                    <path
                      key={`${i}-${j}`}
                      d={`M 0 ${y1} C 96 ${y1}, 144 ${y2}, 240 ${y2}`}
                      fill="none"
                      stroke={w > 0.55 ? "var(--accent-warm)" : "var(--signal-mint, #54cc95)"}
                      strokeWidth={strokeW}
                      strokeOpacity={opacity}
                      strokeLinecap="round"
                    />
                  );
                }),
              )}
            </svg>

            <div className="tm-flux-tokens is-right">
              {tokens.map((tok, j) => {
                const incoming =
                  focusQuery !== null
                    ? computed.weights[focusQuery][j]
                    : computed.weights.reduce((s, row) => s + row[j], 0) / 4;
                return (
                  <div key={tok} className="tm-flux-token is-key">
                    <span>{tok}</span>
                    <em>{Math.round(incoming * 100)}%</em>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Computed Softmax Matrix + Live Telemetry */}
          <div className="tm-heatmap-strip">
            <div className="tm-weight-matrix">
              {computed.weights.map((row, i) =>
                row.map((w, j) => {
                  const masked = causalMask && j > i;
                  return (
                    <div
                      key={`w-${i}-${j}`}
                      className={`tm-weight-cell${masked ? " is-masked" : ""}`}
                      style={
                        masked
                          ? undefined
                          : {
                              background: `color-mix(in srgb, var(--accent-warm) ${Math.round(w * 82)}%, var(--surface-0))`,
                            }
                      }
                    >
                      {masked ? "−∞" : w.toFixed(2)}
                    </div>
                  );
                }),
              )}
            </div>
            <div className="tm-telemetry-cards">
              <div className="tm-tel-item">
                <span>{zh ? "平均注意力熵" : "Mean Entropy"}</span>
                <strong>{computed.avgEntropy.toFixed(2)} bit</strong>
              </div>
              <div className="tm-tel-item">
                <span>{zh ? "峰值权重" : "Peak Weight"}</span>
                <strong>{(computed.maxWeight * 100).toFixed(1)}%</strong>
              </div>
              <div className="tm-tel-item">
                <span>{zh ? "有效连接数" : "Active Links"}</span>
                <strong>{computed.keptCells} / 16</strong>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function RopeInstrument({ zh }: { zh: boolean }) {
  const [posM, setPosM] = useState(5);
  const [posN, setPosN] = useState(2);
  const [shiftK, setShiftK] = useState(0);
  const [thetaBase, setThetaBase] = useState(10000);

  const effM = posM + shiftK;
  const effN = posN + shiftK;

  const pairs = useMemo(() => {
    const baseVecQ = [
      [1.0, 0.3],
      [0.7, -0.7],
      [0.4, 0.9],
    ];
    const baseVecK = [
      [0.8, 0.6],
      [0.9, -0.2],
      [-0.3, 0.95],
    ];
    return [0, 1, 2].map((pairIdx) => {
      const freq = 1 / Math.pow(thetaBase, (2 * pairIdx) / 6);
      const angM = effM * freq;
      const angN = effN * freq;
      const rot = ([x, y]: number[], a: number) => [
        x * Math.cos(a) - y * Math.sin(a),
        x * Math.sin(a) + y * Math.cos(a),
      ];
      const qRot = rot(baseVecQ[pairIdx], angM);
      const kRot = rot(baseVecK[pairIdx], angN);
      const dot = qRot[0] * kRot[0] + qRot[1] * kRot[1];
      return {
        pairIdx,
        freq,
        angM,
        angN,
        deltaDeg: (((angM - angN) * 180) / Math.PI) % 360,
        qRot,
        kRot,
        dot,
      };
    });
  }, [effM, effN, thetaBase]);

  const totalDot = pairs.reduce((acc, p) => acc + p.dot, 0);

  return (
    <div className="tm-instrument-body">
      <div className="tm-control-deck">
        <label className="tm-slider-knob">
          <span>Query m</span>
          <strong>{effM}</strong>
          <input type="range" min={0} max={24} step={1} value={posM} onChange={(e) => setPosM(Number(e.target.value))} />
        </label>
        <label className="tm-slider-knob">
          <span>Key n</span>
          <strong>{effN}</strong>
          <input type="range" min={0} max={24} step={1} value={posN} onChange={(e) => setPosN(Number(e.target.value))} />
        </label>
        <label className="tm-slider-knob">
          <span>{zh ? "平移验证 +k" : "Shift Proof +k"}</span>
          <strong>+{shiftK}</strong>
          <input type="range" min={0} max={20} step={1} value={shiftK} onChange={(e) => setShiftK(Number(e.target.value))} />
        </label>
        <label className="tm-slider-knob">
          <span>Base θ</span>
          <strong>{thetaBase}</strong>
          <input
            type="range"
            min={100}
            max={10000}
            step={100}
            value={thetaBase}
            onChange={(e) => setThetaBase(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="tm-rope-grid">
        {pairs.map((p) => {
          const cx = 80;
          const cy = 80;
          const r = 56;
          return (
            <div key={p.pairIdx} className="tm-rope-scope">
              <div className="tm-block-head">
                <strong>
                  {zh ? `频率对 ${p.pairIdx} · ω=${p.freq.toFixed(3)}` : `Pair ${p.pairIdx} · ω=${p.freq.toFixed(3)}`}
                </strong>
                <small>Δθ = {p.deltaDeg.toFixed(1)}°</small>
              </div>
              <svg viewBox="0 0 160 160" className="tm-rope-svg" aria-hidden="true">
                <circle cx={cx} cy={cy} r={r} className="tm-scope-ring" />
                <circle cx={cx} cy={cy} r={r * 0.5} className="tm-scope-ring is-inner" />
                <line x1={16} y1={cy} x2={144} y2={cy} className="tm-scope-axis" />
                <line x1={cx} y1={16} x2={cx} y2={144} className="tm-scope-axis" />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + p.qRot[0] * r * 0.85}
                  y2={cy - p.qRot[1] * r * 0.85}
                  className="tm-vec-q"
                />
                <circle cx={cx + p.qRot[0] * r * 0.85} cy={cy - p.qRot[1] * r * 0.85} r={4.5} className="tm-dot-q" />
                <line
                  x1={cx}
                  y1={cy}
                  x2={cx + p.kRot[0] * r * 0.85}
                  y2={cy - p.kRot[1] * r * 0.85}
                  className="tm-vec-k"
                />
                <circle cx={cx + p.kRot[0] * r * 0.85} cy={cy - p.kRot[1] * r * 0.85} r={4.5} className="tm-dot-k" />
              </svg>
              <div className="tm-rope-foot">
                <span>⟨R_m q, R_n k⟩</span>
                <strong>{p.dot.toFixed(4)}</strong>
              </div>
            </div>
          );
        })}
      </div>

      <div className="tm-proof-banner">
        <Sparkles size={15} />
        <span>
          {zh
            ? `相对距离 m − n = ${effM - effN} ｜ 总内积 = ${totalDot.toFixed(4)}（拖动上方「平移验证 +k」：两向量同步旋转，但夹角与总内积纹丝不动！）`
            : `Relative offset m − n = ${effM - effN} | Total inner product = ${totalDot.toFixed(4)} (Scrub "Shift Proof +k": both vectors spin together while their dot product stays mathematically invariant!)`}
        </span>
      </div>
    </div>
  );
}

function MemoryStrideInstrument({ zh }: { zh: boolean }) {
  const [layout, setLayout] = useState<"row" | "transpose" | "flash">("row");
  const [hovered, setHovered] = useState<{ r: number; c: number }>({ r: 1, c: 2 });
  const [tileStep, setTileStep] = useState(0);

  const stride: [number, number] = layout === "transpose" ? [1, 4] : [4, 1];
  const activeAddr = hovered.r * stride[0] + hovered.c * stride[1];
  const activeTileRow = Math.floor(tileStep / 2);
  const activeTileCol = tileStep % 2;

  return (
    <div className="tm-instrument-body">
      <div className="tm-control-deck">
        <div className="tm-seg-row" role="tablist">
          {[
            { id: "row" as const, zh: "行主序连续 (4, 1)", en: "Contiguous (4, 1)" },
            { id: "transpose" as const, zh: "转置非连续 (1, 4)", en: "Transposed (1, 4)" },
            { id: "flash" as const, zh: "FlashAttention SRAM 分块", en: "FlashAttention SRAM Tiles" },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={layout === item.id}
              className={`tm-toggle-btn${layout === item.id ? " is-on" : ""}`}
              onClick={() => {
                playSfx("tick");
                setLayout(item.id);
              }}
            >
              {zh ? item.zh : item.en}
            </button>
          ))}
        </div>

        {layout === "flash" && (
          <button
            type="button"
            className="tm-mini-btn"
            onClick={() => {
              playSfx("tick");
              setTileStep((s) => (s + 1) % 4);
            }}
          >
            {zh ? `下一步 SRAM 块 (${tileStep + 1}/4)` : `Next SRAM Tile (${tileStep + 1}/4)`}
          </button>
        )}
      </div>

      <div className="tm-memory-stage">
        <div className="tm-memory-logical">
          <div className="tm-block-head">
            <strong>{zh ? "逻辑 2D 张量坐标 (r, c)" : "Logical 2D Tensor (r, c)"}</strong>
            <small>
              {layout === "flash"
                ? (zh ? `当前 SRAM 计算块: Q_tile[${activeTileRow}] × K_tile[${activeTileCol}]` : `Active SRAM Tile: Q[${activeTileRow}] × K[${activeTileCol}]`)
                : `offset = ${hovered.r}×${stride[0]} + ${hovered.c}×${stride[1]} = ${activeAddr}`}
            </small>
          </div>
          <div className="tm-memory-grid">
            {Array.from({ length: 4 }, (_, r) =>
              Array.from({ length: 4 }, (_, c) => {
                const addr = r * stride[0] + c * stride[1];
                const isSel = hovered.r === r && hovered.c === c;
                const inFlashTile =
                  layout === "flash" &&
                  Math.floor(r / 2) === activeTileRow &&
                  Math.floor(c / 2) === activeTileCol;
                const sameRow = layout !== "flash" && hovered.r === r;
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    className={`tm-mem-cell${isSel ? " is-selected" : ""}${inFlashTile ? " is-sram" : ""}${sameRow ? " is-row-peer" : ""}`}
                    onMouseEnter={() => setHovered({ r, c })}
                    onClick={() => {
                      playSfx("tick");
                      setHovered({ r, c });
                    }}
                  >
                    <span>({r},{c})</span>
                    <em>@{addr}</em>
                  </button>
                );
              }),
            )}
          </div>
        </div>

        <div className="tm-memory-physical">
          <div className="tm-block-head">
            <strong>{zh ? "物理 1D HBM 线性显存地址 [0..15]" : "Physical 1D HBM Memory [0..15]"}</strong>
            <small>
              {layout === "row"
                ? (zh ? "Warp 合并访存效率：100%（单次连续缓存行）" : "Warp Coalescing: 100% (1 contiguous cache line)")
                : layout === "transpose"
                  ? (zh ? "跨步访存步长 4：同逻辑行在物理显存中分散跳变！" : "Strided Jump = 4: logical row scatters across HBM!")
                  : (zh ? "仅将 2×2 分块载入片上 SRAM，无需在 HBM 物化完整 N×N 矩阵！" : "Loads 2×2 tiles into on-chip SRAM — zero N×N HBM write!")}
            </small>
          </div>
          <div className="tm-hbm-strip">
            {Array.from({ length: 16 }, (_, addr) => {
              const rowOfAddr = layout === "transpose" ? addr % 4 : Math.floor(addr / 4);
              const colOfAddr = layout === "transpose" ? Math.floor(addr / 4) : addr % 4;
              const isActive = addr === activeAddr;
              const isRowPeer = layout !== "flash" && rowOfAddr === hovered.r;
              const isFlashPeer =
                layout === "flash" &&
                Math.floor(rowOfAddr / 2) === activeTileRow &&
                Math.floor(colOfAddr / 2) === activeTileCol;
              return (
                <div
                  key={addr}
                  className={`tm-hbm-slot${isActive ? " is-active" : ""}${isFlashPeer ? " is-sram" : isRowPeer ? " is-peer" : ""}`}
                >
                  <small>{addr}</small>
                  <span>{rowOfAddr},{colOfAddr}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function PrecisionNormInstrument({ zh }: { zh: boolean }) {
  const [raw, setRaw] = useState<number[]>([0.8, -1.2, 2.4, 0.4, 14.5, -0.7, 1.9, -2.1]);
  const [normMode, setNormMode] = useState<"raw" | "layernorm" | "rmsnorm">("rmsnorm");
  const [dtype, setDtype] = useState<"fp32" | "bf16" | "fp16" | "int8">("bf16");

  const stats = useMemo(() => {
    const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
    const variance = raw.reduce((a, b) => a + (b - mean) ** 2, 0) / raw.length;
    const rms = Math.sqrt(raw.reduce((a, b) => a + b * b, 0) / raw.length + 1e-5);
    const normalized =
      normMode === "raw"
        ? raw
        : normMode === "layernorm"
          ? raw.map((v) => (v - mean) / Math.sqrt(variance + 1e-5))
          : raw.map((v) => v / rms);

    const quantized =
      dtype === "fp32"
        ? normalized
        : dtype === "bf16"
          ? normalized.map(quantizeBf16)
          : dtype === "fp16"
            ? normalized.map(quantizeFp16)
            : quantizeInt8Symmetric(normalized);

    const errors = normalized.map((v, i) => Math.abs(v - quantized[i]));
    const mse = errors.reduce((a, e) => a + e * e, 0) / errors.length;
    const maxErr = Math.max(...errors);
    const sigPow = normalized.reduce((a, v) => a + v * v, 0) / normalized.length;
    const snrDb = mse > 1e-12 ? 10 * Math.log10(sigPow / mse) : 99.9;
    return { normalized, quantized, errors, mse, maxErr, snrDb, mean, rms };
  }, [raw, normMode, dtype]);

  const maxBar = Math.max(2.5, ...stats.normalized.map((v) => Math.abs(v)));

  return (
    <div className="tm-instrument-body">
      <div className="tm-control-deck">
        <div className="tm-seg-row">
          {(["raw", "layernorm", "rmsnorm"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={`tm-toggle-btn${normMode === m ? " is-on" : ""}`}
              onClick={() => {
                playSfx("tick");
                setNormMode(m);
              }}
            >
              {m === "raw" ? (zh ? "原始激活" : "Raw") : m === "layernorm" ? "LayerNorm" : "RMSNorm"}
            </button>
          ))}
        </div>
        <div className="tm-seg-row">
          {(["fp32", "bf16", "fp16", "int8"] as const).map((dt) => (
            <button
              key={dt}
              type="button"
              className={`tm-toggle-btn${dtype === dt ? " is-on" : ""}`}
              onClick={() => {
                playSfx("tick");
                setDtype(dt);
              }}
            >
              {dt.toUpperCase()}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="tm-mini-btn"
          onClick={() => {
            playSfx("tick");
            setRaw([0.8, -1.2, 2.4, 0.4, 14.5, -0.7, 1.9, -2.1]);
          }}
        >
          <RotateCcw size={13} />
          {zh ? "恢复离群峰" : "Reset Outlier"}
        </button>
      </div>

      <div className="tm-precision-bars">
        {raw.map((rawVal, idx) => {
          const val = stats.normalized[idx];
          const err = stats.errors[idx];
          const pct = Math.min(100, (Math.abs(val) / maxBar) * 100);
          return (
            <div key={idx} className="tm-bar-col">
              <div className="tm-bar-track">
                <div
                  className={`tm-bar-fill${val < 0 ? " is-neg" : ""}`}
                  style={{ height: `${Math.max(6, pct)}%` }}
                />
              </div>
              <input
                type="range"
                aria-label={`Channel ${idx}`}
                min={-20}
                max={20}
                step={0.5}
                value={rawVal}
                className="tm-bar-slider"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setRaw((prev) => prev.map((x, i) => (i === idx ? v : x)));
                }}
              />
              <strong className="tm-bar-val">{val.toFixed(2)}</strong>
              <small className="tm-bar-err">Δ{err.toFixed(4)}</small>
            </div>
          );
        })}
      </div>

      <div className="tm-telemetry-cards is-wide">
        <div className="tm-tel-item">
          <span>{zh ? "最大量化误差" : "Max Abs Error"}</span>
          <strong>{stats.maxErr.toFixed(5)}</strong>
        </div>
        <div className="tm-tel-item">
          <span>MSE</span>
          <strong>{stats.mse.toExponential(2)}</strong>
        </div>
        <div className="tm-tel-item">
          <span>{zh ? "信噪比 SNR" : "Signal-to-Noise"}</span>
          <strong>{stats.snrDb >= 99 ? "∞ dB" : `${stats.snrDb.toFixed(1)} dB`}</strong>
        </div>
        <div className="tm-tel-item">
          <span>{zh ? "原始 RMS / Mean" : "Raw RMS / Mean"}</span>
          <strong>
            {stats.rms.toFixed(2)} / {stats.mean.toFixed(2)}
          </strong>
        </div>
      </div>
    </div>
  );
}

export function TensorMicroscope({
  initialInstrument = "attention",
  compact = false,
}: {
  initialInstrument?: TensorInstrumentId;
  compact?: boolean;
}) {
  const { locale } = useLanguage();
  const zh = locale === "zh-CN";
  const [active, setActive] = useState<TensorInstrumentId>(initialInstrument);

  return (
    <section
      className={`tm-shell${compact ? " is-compact" : ""}`}
      aria-label={zh ? "交互式张量显微镜" : "Interactive Tensor Microscope"}
    >
      <header className="tm-header">
        <div className="tm-title-wrap">
          <span className="tm-kicker">
            <Cpu size={13} aria-hidden="true" />
            {zh ? "LIVE COMPUTATIONAL INSTRUMENT · 实时可操控数学引擎" : "LIVE COMPUTATIONAL INSTRUMENT"}
          </span>
          {!compact && (
            <h2>{zh ? "张量显微镜 · 用双手直接雕塑矩阵、旋转相位与显存分块" : "Tensor Microscope · Sculpt Live Attention, RoPE & HBM Tiles"}</h2>
          )}
        </div>
        <div className="tm-tabs" role="tablist" aria-label={zh ? "切换数学仪器" : "Select mathematical instrument"}>
          {[
            { id: "attention" as const, icon: Activity, zh: "注意力与 Top-p 通量", en: "Attention & Top-p" },
            { id: "rope" as const, icon: Compass, zh: "RoPE 复平面旋转", en: "RoPE Phase" },
            { id: "memory" as const, icon: Grid3x3, zh: "步幅与 SRAM 分块", en: "Stride & SRAM" },
            { id: "precision" as const, icon: Sliders, zh: "归一化与低精度量化", en: "Norm & Precision" },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active === tab.id}
                className={`tm-tab${active === tab.id ? " is-active" : ""}`}
                onClick={() => {
                  playSfx("tick");
                  setActive(tab.id);
                }}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{zh ? tab.zh : tab.en}</span>
              </button>
            );
          })}
        </div>
      </header>

      {active === "attention" && <AttentionInstrument zh={zh} />}
      {active === "rope" && <RopeInstrument zh={zh} />}
      {active === "memory" && <MemoryStrideInstrument zh={zh} />}
      {active === "precision" && <PrecisionNormInstrument zh={zh} />}
    </section>
  );
}
