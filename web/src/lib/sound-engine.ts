/**
 * Site-wide Web Audio interface sounds and a generative D-major ambient loop.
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
  | "success"
  | "pop";

export type AudioPrefs = {
  sfx: boolean;
  bgm: boolean;
  sfxVolume: number;
  bgmVolume: number;
};

const SFX_STORAGE_KEY = "torchcode.audio.sfx";
const BGM_STORAGE_KEY = "torchcode.audio.bgm";
const SFX_VOLUME_KEY = "torchcode.audio.sfxVolume";
const BGM_VOLUME_KEY = "torchcode.audio.bgmVolume";
const DEFAULT_SFX_VOLUME = 0.75;
const DEFAULT_BGM_VOLUME = 0.65;

type AudioChannel = "sfx" | "bgm";

let ac: AudioContext | null = null;
let master: GainNode | null = null;
let sfxMaster: GainNode | null = null;
let bgmMaster: GainNode | null = null;
let sfxVerbIn: ConvolverNode | null = null;
let bgmVerbIn: ConvolverNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const voiceEnds: number[] = [];

let sfxEnabled = true;
let bgmEnabled = false;
let sfxVolume = DEFAULT_SFX_VOLUME;
let bgmVolume = DEFAULT_BGM_VOLUME;
let bgmTimer = 0;
let bgmStep = 0;
let initializedPrefs = false;
const listeners = new Set<() => void>();

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SFX_VOLUME;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

function perceptualGain(volume: number, enabled: boolean): number {
  if (!enabled || volume <= 0) return 0;
  return Math.pow(clampVolume(volume), 1.55);
}

function syncBusGains() {
  if (!ac) return;
  const now = ac.currentTime;
  if (sfxMaster) {
    sfxMaster.gain.setTargetAtTime(perceptualGain(sfxVolume, sfxEnabled), now, 0.015);
  }
  if (bgmMaster) {
    bgmMaster.gain.setTargetAtTime(perceptualGain(bgmVolume, bgmEnabled), now, 0.03);
  }
}

function loadPrefs() {
  if (initializedPrefs || typeof window === "undefined") return;
  initializedPrefs = true;
  try {
    const savedSfx = window.localStorage.getItem(SFX_STORAGE_KEY);
    if (savedSfx !== null) sfxEnabled = savedSfx === "1";
    const savedBgm = window.localStorage.getItem(BGM_STORAGE_KEY);
    if (savedBgm !== null) bgmEnabled = savedBgm === "1";
    const savedSfxVol = window.localStorage.getItem(SFX_VOLUME_KEY);
    if (savedSfxVol !== null) sfxVolume = clampVolume(Number(savedSfxVol));
    const savedBgmVol = window.localStorage.getItem(BGM_VOLUME_KEY);
    if (savedBgmVol !== null) bgmVolume = clampVolume(Number(savedBgmVol));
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

export function getAudioPrefs(): AudioPrefs {
  loadPrefs();
  return {
    sfx: sfxEnabled,
    bgm: bgmEnabled,
    sfxVolume,
    bgmVolume,
  };
}

function ensureContext(): AudioContext | null {
  if (typeof window === "undefined" || document.hidden) return null;
  try {
    if (ac?.state === "closed") {
      ac = null;
      master = null;
      sfxMaster = null;
      bgmMaster = null;
      sfxVerbIn = null;
      bgmVerbIn = null;
      noiseBuf = null;
    }
    if (!ac) {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ac = new Ctor();
      const comp = ac.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 12;
      comp.ratio.value = 3.2;
      comp.attack.value = 0.004;
      comp.release.value = 0.2;
      master = ac.createGain();
      master.gain.value = 1.2;
      master.connect(comp);
      comp.connect(ac.destination);

      sfxMaster = ac.createGain();
      sfxMaster.gain.value = perceptualGain(sfxVolume, sfxEnabled);
      sfxMaster.connect(master);

      bgmMaster = ac.createGain();
      bgmMaster.gain.value = perceptualGain(bgmVolume, bgmEnabled);
      bgmMaster.connect(master);

      const len = Math.floor(ac.sampleRate * 2.4);
      const ir = ac.createBuffer(2, len, ac.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6) * (i < 400 ? i / 400 : 1);
        }
      }
      sfxVerbIn = ac.createConvolver();
      sfxVerbIn.buffer = ir;
      const sfxWet = ac.createGain();
      sfxWet.gain.value = 0.42;
      sfxVerbIn.connect(sfxWet);
      sfxWet.connect(sfxMaster);

      bgmVerbIn = ac.createConvolver();
      bgmVerbIn.buffer = ir;
      const bgmWet = ac.createGain();
      bgmWet.gain.value = 0.48;
      bgmVerbIn.connect(bgmWet);
      bgmWet.connect(bgmMaster);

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

function route(node: AudioNode, wet: number, channel: AudioChannel = "sfx") {
  const bus = channel === "bgm" ? bgmMaster : sfxMaster;
  const verb = channel === "bgm" ? bgmVerbIn : sfxVerbIn;
  if (!ac || !bus || !verb) return;
  node.connect(bus);
  if (wet > 0) {
    const send = ac.createGain();
    send.gain.value = wet;
    node.connect(send);
    send.connect(verb);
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

function bell(freq: number, t: number, decay: number, volume: number, wet = 0.55, channel: AudioChannel = "sfx") {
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
    route(gain, wet, channel);
    osc.start(t);
    osc.stop(t + decay + 0.1);
  }
}

function pad(freqs: number[], t: number, duration: number, volume: number, cutoff = 1400, channel: AudioChannel = "sfx") {
  if (!ac) return;
  const filter = ac.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = cutoff;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + duration * 0.32);
  gain.gain.linearRampToValueAtTime(0.0001, t + duration);
  filter.connect(gain);
  route(gain, 0.72, channel);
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
  if (!ac || !sfxMaster) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
  shape(gain, t, 0.006, duration, volume);
  osc.connect(gain);
  gain.connect(sfxMaster);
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

export function playSfx(kind: SfxKind) {
  loadPrefs();
  if (!sfxEnabled || sfxVolume <= 0) return;
  const ctx = ensureContext();
  if (!ctx) return;
  syncBusGains();
  markSoundPlayed();

  try {
    const t = ctx.currentTime + 0.012;
    switch (kind) {
      case "tick":
        bell(1568, t, 0.07, 0.045, 0.2);
        hiss(t, 0.03, 0.025, { type: "highpass", f0: 5000 });
        return;
      case "nav":
        hiss(t, 0.12, 0.045, { f0: 800, f1: 2100, q: 0.75 });
        bell(NOTE.A5, t, 0.16, 0.045, 0.32);
        bell(NOTE.D6, t + 0.045, 0.22, 0.04, 0.35);
        return;
      case "tab":
        hiss(t, 0.055, 0.03, { type: "bandpass", f0: 1400, f1: 2400, q: 1.1 });
        bell(NOTE.D6, t, 0.11, 0.042, 0.22);
        return;
      case "sheet":
      case "modalOpen":
        hiss(t, 0.13, 0.045, { type: "lowpass", f0: 1100, f1: 420 });
        bell(NOTE.A5, t, 0.18, 0.04, 0.35);
        bell(NOTE.D6, t + 0.04, 0.24, 0.036, 0.38);
        return;
      case "modalClose":
        hiss(t, 0.1, 0.035, { type: "lowpass", f0: 850, f1: 280 });
        bell(NOTE.A5, t, 0.14, 0.032, 0.25);
        return;
      case "success":
        thump(t, 150, 48, 0.45, 0.42);
        hiss(t, 0.45, 0.045, { type: "highpass", f0: 1800, f1: 9000, attack: 0.25 });
        pad([NOTE.D4, NOTE.A4, NOTE.D5, NOTE.Fs5], t, 1.4, 0.045);
        ["D5", "Fs5", "A5", "D6", "Fs6", "A6", "D7"].forEach((n, i) =>
          bell(NOTE[n], t + i * 0.065, i === 6 ? 1.2 : 0.42, 0.075 - i * 0.004),
        );
        return;
      case "pop":
        hiss(t, 0.09, 0.13, { type: "lowpass", f0: 5200, f1: 700 });
        thump(t, 220, 90, 0.09, 0.14);
    }
  } catch {
    // Audio interruptions should not interrupt the interface.
  }
}

const BGM_CHORDS: number[][] = [
  [NOTE.D3, NOTE.A3, NOTE.E4, NOTE.Fs4],    // Dmaj9
  [NOTE.B3 * 0.5, NOTE.Fs3, NOTE.D4, NOTE.A4], // Bm7
  [NOTE.G3 * 0.5, NOTE.D3, NOTE.B3, NOTE.Fs4], // Gmaj7
  [NOTE.A2, NOTE.E3, NOTE.D4, NOTE.E4],     // Asus4
];
const BGM_MELODY = ["D5", "E5", "Fs5", "A5", "D6", "E6", "Fs6"];

function scheduleBgmBar() {
  if (!bgmEnabled || bgmVolume <= 0 || document.hidden) return;
  const ctx = ensureContext();
  if (!ctx || ctx.state !== "running") return;
  syncBusGains();
  const t = ctx.currentTime + 0.05;
  const chord = BGM_CHORDS[bgmStep % BGM_CHORDS.length];
  pad(chord, t, 5.2, 0.022, 920, "bgm");
  // 2–3 sparse gentle harp/bell notes per bar
  const pick1 = BGM_MELODY[(bgmStep * 3 + 1) % BGM_MELODY.length];
  const pick2 = BGM_MELODY[(bgmStep * 5 + 2) % BGM_MELODY.length];
  bell(NOTE[pick1], t + 0.8, 2.2, 0.022, 0.8, "bgm");
  bell(NOTE[pick2], t + 2.7, 2.4, 0.018, 0.82, "bgm");
  if (bgmStep % 2 === 1) {
    const pick3 = BGM_MELODY[(bgmStep * 2 + 4) % BGM_MELODY.length];
    bell(NOTE[pick3], t + 3.9, 1.8, 0.015, 0.85, "bgm");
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
  if (sfxEnabled && sfxVolume <= 0) {
    sfxVolume = DEFAULT_SFX_VOLUME;
    try { window.localStorage.setItem(SFX_VOLUME_KEY, String(sfxVolume)); } catch { /* ignore */ }
  }
  try {
    window.localStorage.setItem(SFX_STORAGE_KEY, sfxEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  syncBusGains();
  if (sfxEnabled) playSfx("tick");
  notify();
  return sfxEnabled;
}

export function setSfxVolume(nextVolume: number): number {
  loadPrefs();
  sfxVolume = clampVolume(nextVolume);
  sfxEnabled = sfxVolume > 0;
  try {
    window.localStorage.setItem(SFX_VOLUME_KEY, String(sfxVolume));
    window.localStorage.setItem(SFX_STORAGE_KEY, sfxEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  syncBusGains();
  notify();
  return sfxVolume;
}

export function toggleBgm(): boolean {
  loadPrefs();
  bgmEnabled = !bgmEnabled;
  if (bgmEnabled && bgmVolume <= 0) {
    bgmVolume = DEFAULT_BGM_VOLUME;
    try { window.localStorage.setItem(BGM_VOLUME_KEY, String(bgmVolume)); } catch { /* ignore */ }
  }
  try {
    window.localStorage.setItem(BGM_STORAGE_KEY, bgmEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (bgmEnabled) {
    ensureContext();
    syncBusGains();
    startBgmLoop();
    playSfx("nav");
  } else {
    syncBusGains();
    stopBgmLoop();
    playSfx("tick");
  }
  notify();
  return bgmEnabled;
}

export function setBgmVolume(nextVolume: number): number {
  loadPrefs();
  bgmVolume = clampVolume(nextVolume);
  const wasEnabled = bgmEnabled;
  bgmEnabled = bgmVolume > 0;
  try {
    window.localStorage.setItem(BGM_VOLUME_KEY, String(bgmVolume));
    window.localStorage.setItem(BGM_STORAGE_KEY, bgmEnabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (bgmEnabled) {
    ensureContext();
    syncBusGains();
    if (!wasEnabled || !bgmTimer) startBgmLoop();
  } else {
    syncBusGains();
    stopBgmLoop();
  }
  notify();
  return bgmVolume;
}

export function sectionKeyForPath(pathname: string): string {
  const seg = (pathname || "/").split("/").filter(Boolean)[0] || "problems";
  return seg;
}

/**
 * Play a distinct, tasteful signature sound effect for each top-level section of TorchCode
 * (Problem Library, Universe, Study Plans, Projects, Daily News, Documents, Architecture, Account).
 */
export function playSectionSfx(pathname: string) {
  loadPrefs();
  if (!sfxEnabled || sfxVolume <= 0) return;
  const key = sectionKeyForPath(pathname);
  const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  if (key === lastSectionKey && nowMs - lastSectionAt < 260) return;
  lastSectionKey = key;
  lastSectionAt = nowMs;

  const ctx = ensureContext();
  if (!ctx) return;
  syncBusGains();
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
      interactive.matches('[role="tab"], .workspace-tab, .tab-button, [data-sfx="tab"]')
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
