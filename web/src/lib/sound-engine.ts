/**
 * Site-wide zero-asset Web Audio synthesizer adapted from 1 in 100 Billion (100bcards),
 * plus a calm generative D-major ambient BGM loop usable across every TorchCode page.
 */

const NOTE: Record<string, number> = {
  D2: 73.42, A2: 110, D3: 146.83, E3: 164.81, Fs3: 185.0, G3: 196.0, A3: 220, B3: 246.94,
  Cs4: 277.18, D4: 293.66, E4: 329.63, Fs4: 369.99, G4: 392.0, A4: 440, B4: 493.88,
  Cs5: 554.37, D5: 587.33, E5: 659.25, Fs5: 739.99, G5: 783.99, A5: 880,
  Cs6: 1108.73, D6: 1174.66, E6: 1318.51, Fs6: 1479.98, A6: 1760, D7: 2349.32,
};

export type SfxKind =
  | "tick"
  | "nav"
  | "tab"
  | "sheet"
  | "modalOpen"
  | "modalClose"
  | "fav"
  | "unfav"
  | "claim"
  | "cell"
  | "levelUp"
  | "levelParty"
  | "tear"
  | "burst"
  | "flip"
  | "pop"
  | "rise"
  | "charge"
  | "impact"
  | "urIntro"
  | "urBuild"
  | "urDrop"
  | "urShimmer"
  | "urLand"
  | "reveal";

const SFX_STORAGE_KEY = "torchcode.audio.sfx";
const BGM_STORAGE_KEY = "torchcode.audio.bgm";

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let verbIn: ConvolverNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const voiceEnds: number[] = [];

let sfxEnabled = true;
let bgmEnabled = false;
let bgmTimer = 0;
let bgmStep = 0;
let initializedPrefs = false;
const listeners = new Set<() => void>();

function loadPrefs() {
  if (initializedPrefs || typeof window === "undefined") return;
  initializedPrefs = true;
  try {
    const savedSfx = window.localStorage.getItem(SFX_STORAGE_KEY);
    if (savedSfx !== null) sfxEnabled = savedSfx === "1";
    const savedBgm = window.localStorage.getItem(BGM_STORAGE_KEY);
    if (savedBgm !== null) bgmEnabled = savedBgm === "1";
  } catch {
    // ignore storage restrictions
  }
}

function notify() {
  listeners.forEach((fn) => fn());
}

export function subscribeAudioPrefs(fn: () => void): () => void {
  loadPrefs();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getAudioPrefs(): { sfx: boolean; bgm: boolean } {
  loadPrefs();
  return { sfx: sfxEnabled, bgm: bgmEnabled };
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined" || document.hidden) return null;
  try {
    if (ac?.state === "closed") {
      ac = null;
      master = null;
      verbIn = null;
      noiseBuf = null;
    }
    if (!ac) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ac = new Ctor();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 3.5;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      master = ac.createGain();
      master.gain.value = 0.8;
      master.connect(comp);
      comp.connect(ac.destination);

      const len = Math.floor(ac.sampleRate * 2.4);
      const ir = ac.createBuffer(2, len, ac.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6) * (i < 400 ? i / 400 : 1);
        }
      }
      verbIn = ac.createConvolver();
      verbIn.buffer = ir;
      const wet = ac.createGain();
      wet.gain.value = 0.42;
      verbIn.connect(wet);
      wet.connect(master);

      const n = ac.sampleRate * 2;
      noiseBuf = ac.createBuffer(1, n, ac.sampleRate);
      const nd = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) nd[i] = Math.random() * 2 - 1;
    }
    if (ac.state === "suspended") {
      void ac.resume().catch(() => {});
    }
    return ac;
  } catch {
    return null;
  }
}

function route(node: AudioNode, wet: number) {
  if (!ac || !master || !verbIn) return;
  node.connect(master);
  if (wet > 0) {
    const send = ac.createGain();
    send.gain.value = wet;
    node.connect(send);
    send.connect(verbIn);
  }
}

function shape(gain: GainNode, t: number, attack: number, decay: number, volume: number) {
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}

function voicesAt(t: number): number {
  while (voiceEnds.length && voiceEnds[0] < t) voiceEnds.shift();
  return voiceEnds.length;
}

function addVoice(end: number) {
  let i = voiceEnds.length;
  while (i && voiceEnds[i - 1] > end) i--;
  voiceEnds.splice(i, 0, end);
}

function bell(freq: number, t: number, decay: number, volume: number, wet = 0.55) {
  if (!ac) return;
  const busy = voicesAt(t);
  if (busy >= 95 && volume < 0.06) return;
  const partials = busy >= 55 ? [[1, 1]] : [[1, 1], [2.76, 0.24], [5.4, 0.08]];
  for (const [ratio, level] of partials) {
    if (freq * ratio > 15000 || volume * level < 0.003) continue;
    addVoice(t + decay + 0.1);
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = freq * ratio;
    shape(gain, t, 0.004, decay / Math.sqrt(ratio), volume * level);
    osc.connect(gain);
    route(gain, wet);
    osc.start(t);
    osc.stop(t + decay + 0.1);
  }
}

function pad(freqs: number[], t: number, duration: number, volume: number, cutoff = 1400) {
  if (!ac) return;
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = cutoff;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + duration * 0.32);
  gain.gain.linearRampToValueAtTime(0.0001, t + duration);
  filter.connect(gain);
  route(gain, 0.72);
  for (const f of freqs) {
    for (const cents of [-6, 6]) {
      const osc = ac.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = f;
      osc.detune.value = cents;
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + duration + 0.08);
    }
  }
}

function hiss(
  t: number,
  duration: number,
  volume: number,
  opts: { type?: BiquadFilterType; f0?: number; f1?: number; q?: number; attack?: number; wet?: number } = {},
) {
  if (!ac || !noiseBuf) return;
  const { type = "bandpass", f0 = 2000, f1 = f0, q = 1, attack = 0.008, wet = 0.12 } = opts;
  const src = ac.createBufferSource();
  const filter = ac.createBiquadFilter();
  const gain = ac.createGain();
  src.buffer = noiseBuf;
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(f0, t);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + duration);
  shape(gain, t, attack, Math.max(0.01, duration - attack), volume);
  src.connect(filter);
  filter.connect(gain);
  route(gain, wet);
  const offset = Math.random() * 1.1;
  src.start(t, offset, duration + 0.08);
}

function thump(t: number, f0: number, f1: number, duration: number, volume: number) {
  if (!ac || !master) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
  shape(gain, t, 0.006, duration, volume);
  osc.connect(gain);
  gain.connect(master);
  osc.start(t);
  osc.stop(t + duration + 0.08);
}

function tone(
  type: OscillatorType,
  f0: number,
  f1: number,
  t: number,
  duration: number,
  volume: number,
  wet = 0.2,
  attack = 0.01,
) {
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  const filter = ac.createBiquadFilter();
  osc.type = type;
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(Math.max(f0, f1) * 3, t);
  shape(gain, t, attack, Math.max(0.02, duration - attack), volume);
  osc.connect(filter);
  filter.connect(gain);
  route(gain, wet);
  osc.start(t);
  osc.stop(t + duration + 0.08);
}

let lastSectionKey = "";
let lastSectionAt = 0;
let lastSoundAt = 0;
let globalListenersAttached = false;

function markSoundPlayed() {
  lastSoundAt = typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function playSfx(kind: SfxKind, tier = 0) {
  loadPrefs();
  if (!sfxEnabled) return;
  const ctx = ensureContext();
  if (!ctx) return;
  markSoundPlayed();

  try {
    const t = ctx.currentTime + 0.012;
    const arp = (notes: string[], step: number, vol: number, decay: number) =>
      notes.forEach((n, i) => bell(NOTE[n], t + i * step, decay, vol * (1 - i * 0.04)));

    if (kind === "tick") {
      bell(1568, t, 0.07, 0.045, 0.2);
      hiss(t, 0.03, 0.025, { type: "highpass", f0: 5000 });
    } else if (kind === "nav") {
      hiss(t, 0.12, 0.045, { f0: 800, f1: 2100, q: 0.75 });
      bell(NOTE.A5, t, 0.16, 0.045, 0.32);
      bell(NOTE.D6, t + 0.045, 0.22, 0.04, 0.35);
    } else if (kind === "tab") {
      hiss(t, 0.055, 0.03, { type: "bandpass", f0: 1400, f1: 2400, q: 1.1 });
      bell(NOTE.D6, t, 0.11, 0.042, 0.22);
    } else if (kind === "sheet" || kind === "modalOpen") {
      hiss(t, 0.13, 0.045, { type: "lowpass", f0: 1100, f1: 420 });
      bell(NOTE.A5, t, 0.18, 0.04, 0.35);
      bell(NOTE.D6, t + 0.04, 0.24, 0.036, 0.38);
    } else if (kind === "modalClose") {
      hiss(t, 0.1, 0.035, { type: "lowpass", f0: 850, f1: 280 });
      bell(NOTE.A5, t, 0.14, 0.032, 0.25);
    } else if (kind === "fav") {
      bell(NOTE.D6, t, 0.28, 0.07);
      bell(NOTE.A6, t + 0.09, 0.42, 0.07);
    } else if (kind === "unfav") {
      bell(NOTE.A5, t, 0.16, 0.04, 0.3);
    } else if (kind === "claim") {
      thump(t, 170, 70, 0.22, 0.38);
      hiss(t, 0.2, 0.08, { f0: 900, f1: 5200, q: 0.8 });
      bell(NOTE.A5, t + 0.05, 0.28, 0.1);
      bell(NOTE.D6, t + 0.14, 0.34, 0.1);
      bell(NOTE.Fs6, t + 0.23, 0.7, 0.11);
      bell(NOTE.A6, t + 0.25, 0.9, 0.06);
    } else if (kind === "cell") {
      const step = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21][tier % 10];
      bell(880 * Math.pow(2, step / 12), t, 0.22, 0.035);
    } else if (kind === "levelUp") {
      thump(t, 150, 48, 0.45, 0.42);
      hiss(t, 0.45, 0.045, { type: "highpass", f0: 1800, f1: 9000, attack: 0.25 });
      pad([NOTE.D4, NOTE.A4, NOTE.D5, NOTE.Fs5], t, 1.4, 0.045);
      ["D5", "Fs5", "A5", "D6", "Fs6", "A6", "D7"].forEach((n, i) =>
        bell(NOTE[n], t + i * 0.065, i === 6 ? 1.2 : 0.42, 0.075 - i * 0.004),
      );
    } else if (kind === "levelParty") {
      thump(t, 140, 50, 0.4, 0.36);
      pad([NOTE.D4, NOTE.A4, NOTE.Fs5], t, 1.0, 0.04);
      pad([NOTE.D4, NOTE.A4, NOTE.D5, NOTE.Fs5], t + 0.9, 1.7, 0.05);
      ([["A5", 0, 0.22], ["D6", 0.24, 0.48], ["Fs6", 0.48, 0.24], ["E6", 0.62, 0.24], ["A6", 0.9, 1.4], ["D7", 1.05, 1.5]] as [string, number, number][])
        .forEach(([n, at, len]) => bell(NOTE[n], t + at, len, 0.085));
    } else if (kind === "tear") {
      hiss(t, 0.68, 0.19, { f0: 1100, f1: 3600, q: 1.1, attack: 0.05 });
      for (let i = 0; i < 20; i++) {
        hiss(t + Math.pow(i / 20, 0.85) * 0.64, 0.035, 0.09 + Math.random() * 0.1, { f0: 2500 + Math.random() * 3800, q: 3 });
      }
      thump(t, 160, 90, 0.12, 0.08);
    } else if (kind === "burst") {
      thump(t, 120, 36, 0.5, 0.45);
      hiss(t, 0.45, 0.18, { type: "highpass", f0: 400, f1: 7000, attack: 0.03, wet: 0.4 });
      for (let i = 0; i < 4 + tier * 3; i++) bell(2200 + Math.random() * 3200, t + 0.04 + Math.random() * 0.38, 0.4, 0.018);
    } else if (kind === "flip") {
      hiss(t, 0.2, 0.075, { f0: 500, f1: 2200, q: 0.8, attack: 0.06 });
      hiss(t + 0.26, 0.18, 0.055, { f0: 2400, f1: 600, q: 0.8, attack: 0.04 });
    } else if (kind === "pop") {
      hiss(t, 0.09, 0.13, { type: "lowpass", f0: 5200, f1: 700 });
      thump(t, 220, 90, 0.09, 0.14);
    } else if (kind === "rise") {
      hiss(t, 0.55, 0.09, { f0: 500, f1: 5200, q: 1.2, attack: 0.35, wet: 0.3 });
      ["D5", "Fs5", "A5", "D6"].forEach((n, i) => bell(NOTE[n], t + i * 0.1, 0.45, 0.045));
    } else if (kind === "charge") {
      tone("sawtooth", 82, 660, t, 0.68, 0.09, 0.3, 0.45);
      tone("sine", 164, 1320, t, 0.68, 0.065, 0.4, 0.5);
      hiss(t, 0.68, 0.12, { type: "highpass", f0: 900, f1: 8000, attack: 0.55, wet: 0.4 });
    } else if (kind === "impact") {
      thump(t, 150, 30, tier >= 4 ? 1.2 : 0.9, tier >= 4 ? 0.65 : 0.52);
      hiss(t, 0.38, 0.22, { type: "lowpass", f0: 7000, f1: 160, wet: 0.5 });
      for (const n of ["D3", "A3", "D4"]) bell(NOTE[n], t, 1.4, 0.065, 0.7);
    } else if (kind === "urIntro") {
      hiss(t, 0.42, 0.2, { type: "highpass", f0: 1500, f1: 9000, attack: 0.36, wet: 0.5 });
      tone("sine", 110, 440, t, 0.4, 0.055, 0.4, 0.3);
      thump(t + 0.35, 120, 40, 1.2, 0.32);
      pad([NOTE.D2, NOTE.A2, NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4, NOTE.A4], t + 0.35, 2.2, 0.048);
      ["D5", "E5", "Fs5", "A5", "Cs6", "D6", "E6", "Fs6", "A6", "D7"].forEach((n, i) =>
        bell(NOTE[n], t + 0.55 + i * 0.05, 0.5, 0.04),
      );
    } else if (kind === "urDrop") {
      thump(t, 90, 30, 1.6, 1.0);
      hiss(t, 2.0, 0.2, { type: "lowpass", f0: 9000, f1: 300, wet: 0.7 });
      pad([NOTE.D2, NOTE.A2, NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4, NOTE.A4, NOTE.Cs5, NOTE.E5], t, 4.6, 0.06);
      for (const n of ["D5", "Fs5", "A5", "D6", "Fs6", "A6"]) bell(NOTE[n], t, 2.8, 0.055, 0.9);
      ["D7", "A6", "Fs6", "E6", "D6", "Cs6", "A5", "Fs5"].forEach((n, i) => bell(NOTE[n], t + 0.14 + i * 0.06, 1.1, 0.042, 0.9));
    } else if (kind === "urShimmer" || kind === "urLand" || kind === "urBuild") {
      for (let i = 0; i < 18; i++) bell(2600 + Math.random() * 4200, t + Math.random() * 0.9, 0.28, 0.014, 0.85);
      pad([NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4, NOTE.A4], t, 2.4, 0.04);
    } else if (kind === "reveal") {
      if (tier === 0) {
        bell(NOTE.A5, t, 0.32, 0.05, 0.25);
        hiss(t, 0.05, 0.03, { type: "highpass", f0: 4000 });
      } else if (tier === 1) {
        arp(["D5", "Fs5", "A5", "D6"], 0.08, 0.075, 1.0);
      } else if (tier === 2) {
        thump(t, 110, 45, 0.45, 0.28);
        pad([NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4], t, 2.2, 0.038);
        arp(["D5", "Fs5", "A5", "D6", "Fs6", "A6"], 0.068, 0.08, 1.4);
      } else {
        const grand = tier >= 4;
        pad(
          grand ? [NOTE.D2, NOTE.D3, NOTE.A3, NOTE.D4, NOTE.E4, NOTE.Fs4, NOTE.A4, NOTE.Cs5] : [NOTE.D3, NOTE.A3, NOTE.D4, NOTE.Fs4, NOTE.A4],
          t,
          grand ? 4.4 : 3.2,
          0.045,
        );
        arp(
          grand ? ["D5", "E5", "Fs5", "A5", "Cs6", "D6", "Fs6", "A6", "D7"] : ["D5", "Fs5", "A5", "Cs6", "E6", "A6"],
          grand ? 0.055 : 0.065,
          0.075,
          1.6,
        );
        const high = ["A5", "Cs6", "D6", "E6", "Fs6", "A6", "D7"];
        for (let i = 0; i < (grand ? 18 : 8); i++) {
          bell(NOTE[high[Math.floor(Math.random() * high.length)]], t + 0.65 + Math.random() * (grand ? 2.4 : 1.4), 0.65, 0.02, 0.85);
        }
      }
    }
  } catch {
    // ignore audio interruption
  }
}

// Calm D-major pentatonic ambient BGM progression for coding & exploring across all TorchCode pages
const BGM_CHORDS: number[][] = [
  [NOTE.D3, NOTE.A3, NOTE.E4, NOTE.Fs4],    // Dmaj9
  [NOTE.B3 * 0.5, NOTE.Fs3, NOTE.D4, NOTE.A4], // Bm7
  [NOTE.G3 * 0.5, NOTE.D3, NOTE.B3, NOTE.Fs4], // Gmaj7
  [NOTE.A2, NOTE.E3, NOTE.D4, NOTE.E4],     // Asus4
];
const BGM_MELODY = ["D5", "E5", "Fs5", "A5", "D6", "E6", "Fs6"];

function scheduleBgmBar() {
  if (!bgmEnabled || document.hidden) return;
  const ctx = ensureContext();
  if (!ctx || ctx.state !== "running") return;
  const t = ctx.currentTime + 0.05;
  const chord = BGM_CHORDS[bgmStep % BGM_CHORDS.length];
  pad(chord, t, 5.2, 0.022, 920);
  // 2–3 sparse gentle harp/bell notes per bar
  const pick1 = BGM_MELODY[(bgmStep * 3 + 1) % BGM_MELODY.length];
  const pick2 = BGM_MELODY[(bgmStep * 5 + 2) % BGM_MELODY.length];
  bell(NOTE[pick1], t + 0.8, 2.2, 0.022, 0.8);
  bell(NOTE[pick2], t + 2.7, 2.4, 0.018, 0.82);
  if (bgmStep % 2 === 1) {
    const pick3 = BGM_MELODY[(bgmStep * 2 + 4) % BGM_MELODY.length];
    bell(NOTE[pick3], t + 3.9, 1.8, 0.015, 0.85);
  }
  bgmStep++;
}

function startBgmLoop() {
  if (bgmTimer || typeof window === "undefined") return;
  scheduleBgmBar();
  bgmTimer = window.setInterval(scheduleBgmBar, 4800);
}

function stopBgmLoop() {
  if (bgmTimer && typeof window !== "undefined") {
    window.clearInterval(bgmTimer);
    bgmTimer = 0;
  }
}

export function toggleSfx(): boolean {
  loadPrefs();
  sfxEnabled = !sfxEnabled;
  try {
    window.localStorage.setItem(SFX_STORAGE_KEY, sfxEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (sfxEnabled) playSfx("tick");
  notify();
  return sfxEnabled;
}

export function toggleBgm(): boolean {
  loadPrefs();
  bgmEnabled = !bgmEnabled;
  try {
    window.localStorage.setItem(BGM_STORAGE_KEY, bgmEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (bgmEnabled) {
    ensureContext();
    startBgmLoop();
    playSfx("fav");
  } else {
    stopBgmLoop();
    playSfx("unfav");
  }
  notify();
  return bgmEnabled;
}

export function sectionKeyForPath(pathname: string): string {
  const seg = (pathname || "/").split("/").filter(Boolean)[0] || "problems";
  return seg;
}

/**
 * Play a distinct, tasteful signature sound effect for each top-level section of TorchCode
 * (Problem Library, Universe, Study Plans, Projects, Daily News, Cards, Documents, Architecture, Account).
 */
export function playSectionSfx(pathname: string) {
  loadPrefs();
  if (!sfxEnabled) return;
  const key = sectionKeyForPath(pathname);
  const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (key === lastSectionKey && nowMs - lastSectionAt < 260) return;
  lastSectionKey = key;
  lastSectionAt = nowMs;

  const ctx = ensureContext();
  if (!ctx) return;
  markSoundPlayed();

  try {
    const t = ctx.currentTime + 0.01;
    switch (key) {
      case "problems":
        // Crisp focused studio fifth (D5 -> A5)
        hiss(t, 0.07, 0.028, { f0: 1200, f1: 2400, q: 0.9 });
        bell(NOTE.D5, t, 0.18, 0.052, 0.28);
        bell(NOTE.A5, t + 0.055, 0.26, 0.048, 0.34);
        break;
      case "universe":
        // Ethereal cosmic shimmer (E5 -> B5 -> Fs6)
        hiss(t, 0.16, 0.032, { type: "highpass", f0: 1600, f1: 4200, wet: 0.45 });
        bell(NOTE.E5, t, 0.32, 0.042, 0.62);
        bell(NOTE.B4 * 2, t + 0.06, 0.36, 0.038, 0.68);
        bell(NOTE.Fs6, t + 0.12, 0.45, 0.032, 0.72);
        break;
      case "study-plans":
        // Warm layered stack chord (D5 + Fs5 + A5)
        hiss(t, 0.09, 0.03, { type: "lowpass", f0: 1100, f1: 500 });
        bell(NOTE.D5, t, 0.22, 0.042, 0.36);
        bell(NOTE.Fs5, t + 0.04, 0.24, 0.042, 0.38);
        bell(NOTE.A5, t + 0.08, 0.3, 0.04, 0.42);
        break;
      case "projects":
        // Grounded blueprint tap + warm fifth (A4 -> E5)
        thump(t, 135, 65, 0.11, 0.11);
        bell(NOTE.A4, t + 0.01, 0.2, 0.05, 0.28);
        bell(NOTE.E5, t + 0.065, 0.26, 0.046, 0.34);
        break;
      case "daily":
        // Newspaper page turn + bright morning chime (Fs5 -> A5 -> D6)
        hiss(t, 0.12, 0.048, { type: "bandpass", f0: 1000, f1: 2800, q: 0.75 });
        bell(NOTE.Fs5, t + 0.015, 0.2, 0.046, 0.35);
        bell(NOTE.A5, t + 0.065, 0.24, 0.044, 0.4);
        bell(NOTE.D6, t + 0.115, 0.32, 0.042, 0.45);
        break;
      case "cards":
        // Collectible sparkle arpeggio (A5 -> Cs6 -> Fs6)
        hiss(t, 0.11, 0.034, { type: "highpass", f0: 2400, f1: 6200, wet: 0.4 });
        bell(NOTE.A5, t, 0.24, 0.048, 0.45);
        bell(NOTE.Cs6, t + 0.05, 0.28, 0.046, 0.5);
        bell(NOTE.Fs6, t + 0.1, 0.38, 0.044, 0.58);
        break;
      case "documents":
        // Soft paper turn + calm reading tone (E5 -> A5)
        hiss(t, 0.14, 0.052, { type: "lowpass", f0: 1300, f1: 380, wet: 0.2 });
        bell(NOTE.E5, t + 0.02, 0.22, 0.04, 0.3);
        bell(NOTE.A5, t + 0.08, 0.26, 0.036, 0.34);
        break;
      case "architecture":
        // Clean studio synth ping (D5 -> Fs5 -> D6)
        bell(NOTE.D5, t, 0.2, 0.044, 0.34);
        bell(NOTE.Fs5, t + 0.045, 0.22, 0.042, 0.38);
        bell(NOTE.D6, t + 0.09, 0.32, 0.04, 0.44);
        break;
      case "me":
      case "categories":
      case "environments":
        // Warm account / settings chime (G5 -> D6)
        bell(NOTE.G5, t, 0.18, 0.042, 0.32);
        bell(NOTE.D6, t + 0.055, 0.24, 0.038, 0.36);
        break;
      default:
        playSfx("nav");
        break;
    }
  } catch {
    // ignore audio interruption
  }
}

/**
 * Unlock Web Audio cleanly on first user gesture and provide gentle, deduplicated
 * tactile SFX across every section of TorchCode (tabs, buttons, filters, links)
 * whenever a component has not already triggered a custom sound for that click.
 */
export function ensureGlobalAudioGestures() {
  if (typeof window === "undefined" || globalListenersAttached) return;
  globalListenersAttached = true;
  loadPrefs();

  const unlockAudio = () => {
    if (sfxEnabled || bgmEnabled) {
      ensureContext();
    }
    if (bgmEnabled && !bgmTimer) {
      startBgmLoop();
    }
  };

  const handleGlobalClick = (event: MouseEvent) => {
    loadPrefs();
    if (!sfxEnabled) return;
    const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    // Skip if React's onClick already fired a specific SFX (nav, section, claim, fav, tear, toggle...)
    if (nowMs - lastSoundAt < 120) return;

    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const interactive = target.closest(
      'button, a[href], summary, [role="tab"], [role="button"], .filter-chip',
    );
    if (!interactive) return;
    if (interactive.matches(":disabled, [aria-disabled='true'], [data-silent='true']")) return;

    // Skip top header nav links (already handled with unique section SFX by SiteHeader)
    if (interactive.closest(".site-header nav, .site-header .brand")) return;

    if (
      interactive.matches('[role="tab"], .cards-tab, .gacha-mode-pill, .workspace-tab, .tab-button, [data-sfx="tab"]')
    ) {
      playSfx("tab");
      return;
    }

    if (interactive.tagName === "A") {
      const href = interactive.getAttribute("href") || "";
      if (href.startsWith("/")) {
        const nextSec = sectionKeyForPath(href);
        const curSec = sectionKeyForPath(window.location.pathname);
        if (nextSec !== curSec) {
          playSectionSfx(href);
          return;
        }
      }
      playSfx("sheet");
      return;
    }

    playSfx("tick");
  };

  window.addEventListener("pointerdown", unlockAudio, { capture: true, passive: true });
  window.addEventListener("keydown", unlockAudio, { capture: true, passive: true });
  window.addEventListener("click", handleGlobalClick, false);
}
