// Morse encoding, decoding and light detection. Same signals as the iPhone app, so both
// can talk to each other. No browser code in here: see test.mjs.

export const START = "-.-.-"; // "KA": lets the receiver measure the sender's speed
export const END = ".-.-.";   // "AR": end of message
export const SOS = "...---..."; // one unbroken sign

export const TABLE = {
  A: ".-", B: "-...", C: "-.-.", D: "-..", E: ".", F: "..-.", G: "--.", H: "....", I: "..",
  J: ".---", K: "-.-", L: ".-..", M: "--", N: "-.", "Ñ": "--.--", O: "---", P: ".--.",
  Q: "--.-", R: ".-.", S: "...", T: "-", U: "..-", V: "...-", W: ".--", X: "-..-", Y: "-.--",
  Z: "--..", 0: "-----", 1: ".----", 2: "..---", 3: "...--", 4: "....-", 5: ".....",
  6: "-....", 7: "--...", 8: "---..", 9: "----.", ".": ".-.-.-", ",": "--..--", "?": "..--..",
  "!": "-.-.--", "'": ".----.", "/": "-..-.", ":": "---...", "-": "-....-", "(": "-.--.",
  ")": "-.--.-", "=": "-...-", "@": ".--.-.", '"': ".-..-.",
};
const REVERSE = Object.fromEntries(Object.entries(TABLE).map(([k, v]) => [v, k]));
const UNKNOWN = "□";

/** Reduces text to what Morse can carry: capitals, no accents (Ñ survives), single spaces. */
export function normalize(text) {
  const swaps = { "’": "'", "‘": "'", "“": '"', "”": '"', "«": '"', "»": '"', "–": "-", "—": "-", "…": "..." };
  let out = "";
  for (const raw of text.toUpperCase().normalize("NFC")) {
    if (/\s/.test(raw)) { if (out && !out.endsWith(" ")) out += " "; continue; }
    if (Object.hasOwn(TABLE, raw)) { out += raw; continue; }
    if (swaps[raw]) { out += swaps[raw]; continue; }
    for (const c of raw.normalize("NFD")) if (Object.hasOwn(TABLE, c)) out += c;
  }
  return out.trimEnd();
}

/** One message per line; empty lines, repeats and lines Morse cannot send are skipped. */
export function parseMessages(text) {
  const lines = text.replaceAll("\uFEFF", "").split(/[\r\n]+/).map((l) => l.trim());
  return [...new Set(lines)].filter((l) => normalize(l));
}

function pulsesFor(words) {
  const out = [];
  let sign = -1; // counts signs, so the screen can show which one is being sent
  words.forEach((word, w) => {
    if (w) out.push({ on: false, length: 7 });
    word.forEach((symbol, s) => {
      if (s) out.push({ on: false, length: 3 });
      sign++;
      [...symbol].forEach((mark, m) => {
        if (m) out.push({ on: false, length: 1 });
        out.push({ on: true, length: mark === "-" ? 3 : 1, sign, mark: m });
      });
    });
  });
  return out;
}

/** Light and dark stretches for a message, in Morse units. */
export function encode(text, framed = true) {
  const words = normalize(text).split(" ").filter(Boolean).map((w) => [...w].map((c) => TABLE[c]));
  if (!words.length) return [];
  return pulsesFor(framed ? [[START], ...words, [END]] : words);
}
export const encodeSOS = () => pulsesFor([[SOS]]);
export const units = (pulses) => pulses.reduce((sum, p) => sum + p.length, 0);

// ---------------------------------------------------------------- decoding

const median = (sorted) => sorted[Math.floor(sorted.length / 2)];
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/** Turns light/dark durations (seconds) into text without knowing the sender's speed. */
export class Decoder {
  pulses = [];
  fallbackUnit = 0.15;

  reset() { this.pulses = []; }

  append(on, length) {
    const p = this.pulses;
    if (!p.length && !on) return;
    if (p.length && p.at(-1).on === on) { p.at(-1).length += length; return; }
    p.push({ on, length });
    if (this.#endsWithStartSign()) p.splice(0, p.length - 10);
  }

  // Recognises the opening "KA" by its proportions alone, so stray flickers before a message
  // are thrown away. The gap after it must be long too, otherwise it is the beginning of "!".
  #endsWithStartSign() {
    const p = this.pulses;
    if (p.length <= 11 || p.at(-1).on) return false;
    const s = p.slice(-10).map((x) => x.length);
    const dashes = [s[0], s[4], s[8]], dots = [s[2], s[6]], gaps = [s[1], s[3], s[5], s[7]];
    const gap = Math.max(...gaps);
    return Math.min(...dashes) > Math.max(...dots) * 1.6
      && Math.max(...dashes) < Math.min(...dashes) * 1.4
      && gap < Math.min(...gaps) * 2 && gap < Math.min(...dashes)
      && p.at(-11).length > gap * 1.8 && s[9] > gap * 1.8;
  }

  /** Reads the message so far. `openGap`: how long it has been dark since the last flash. */
  read(openGap = 0) {
    if (!this.pulses.length) return { text: "", started: false, ended: false, unit: 0 };
    let clean = this.pulses, timing = estimate(clean, this.fallbackUnit);
    const merged = removeGlitches(clean, timing.unit * 0.35);
    if (merged.length !== clean.length) { clean = merged; timing = estimate(clean, this.fallbackUnit); }
    return interpret(clean, timing, openGap);
  }
}

// `bias` is how much longer flashes look than they were sent; gaps shrink equally.
function estimate(pulses, fallback) {
  const up = (a, b) => a - b;
  const marks = pulses.filter((p) => p.on).map((p) => p.length).sort(up);
  const gaps = pulses.filter((p) => !p.on).map((p) => p.length).sort(up);
  if (!marks.length) return { unit: fallback, bias: 0 };

  // Dots and dashes differ by exactly 2 units whatever the bias.
  const skip = Math.floor(marks.length / 10);
  let low = marks[skip], high = marks[marks.length - 1 - skip];
  if (high < low * 1.7) { low = marks[0]; high = marks.at(-1); }
  if (high >= low * 1.7) {
    for (let i = 0; i < 8; i++) {
      const cut = Math.sqrt(low * high);
      const dots = marks.filter((m) => m < cut), dashes = marks.filter((m) => m >= cut);
      if (!dots.length || !dashes.length) break;
      low = median(dots); high = median(dashes);
    }
    const unit = clamp((high - low) / 2, low * 0.6, low * 1.6);
    return { unit, bias: clamp(low - unit, -unit * 0.6, unit * 0.6) };
  }

  // Only one kind of flash so far: compare it with the shortest gap (1 unit).
  const mark = median(marks), gap = gaps[0];
  if (gap === undefined) return { unit: mark > fallback * 2 ? mark / 3 : fallback, bias: 0 };
  if (mark > gap * 2) return { unit: (mark + gap) / 4, bias: 0 };
  if (gap > mark * 2) return { unit: mark, bias: 0 };
  return { unit: (mark + gap) / 2, bias: (mark - gap) / 2 };
}

function removeGlitches(pulses, limit) {
  const out = [];
  for (const p of pulses) {
    const last = out.at(-1);
    if (last && (last.on === p.on || p.length < limit)) last.length += p.length;
    else if (p.length >= limit && (last || p.on)) out.push({ ...p });
  }
  return out;
}

/**
 * The camera often misses part of the very first flash, which turns the opening "KA" into
 * another sign. It always stands alone as a word, so it can still be recognised.
 */
function isDamagedStart(symbol, isFirst) {
  if (!REVERSE[symbol] || symbol.endsWith(START)) return true;
  return isFirst && symbol.length >= 3 && START.endsWith(symbol);
}

function interpret(pulses, { unit, bias }, openGap) {
  const r = { text: "", started: false, ended: false, unit };
  let symbol = "", last = "", total = 0, inWord = 0;
  const closeSymbol = () => {
    if (!symbol) return;
    last = symbol; total++; inWord++;
    if (symbol === START) { r.started = true; r.ended = false; r.text = ""; }
    else if (symbol === END) r.ended = true;
    else if (symbol === SOS) r.text += "SOS";
    else if (!r.ended) r.text += REVERSE[symbol] ?? UNKNOWN;
    symbol = "";
  };
  for (const p of pulses) {
    if (p.on) { symbol += p.length - bias < unit * 2 ? "." : "-"; continue; }
    const gap = p.length + bias;
    if (gap >= unit * 2) closeSymbol();
    if (gap >= unit * 5) {
      if (!r.started && inWord === 1 && total <= 3 && isDamagedStart(last, total === 1)) {
        r.started = true; r.text = "";
      }
      inWord = 0;
      if (r.text && !r.text.endsWith(" ")) r.text += " ";
    }
  }
  if (openGap + bias >= unit * 2.5) closeSymbol();
  r.text = r.text.trim();
  if (!r.started && r.text === UNKNOWN) r.text = ""; // probably a damaged start: wait and see
  return r;
}

// ---------------------------------------------------------------- finding the light

const N = 12;

function dilate(v) {
  const rows = new Float64Array(N * N), out = new Float64Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const x = i % N;
    rows[i] = Math.max(v[i], x ? v[i - 1] : 0, x < N - 1 ? v[i + 1] : 0);
  }
  for (let i = 0; i < N * N; i++) {
    out[i] = Math.max(rows[i], i >= N ? rows[i - N] : 0, i < N * (N - 1) ? rows[i + N] : 0);
  }
  return out;
}

/** Brightest and darkest level of every cell, following a camera that keeps re-exposing. */
class Levels {
  high = new Float64Array(N * N);
  low = new Float64Array(N * N);
  constructor(v) { this.high.set(v); this.low.set(v); }
  follow(v, slow, quick) {
    for (let i = 0; i < v.length; i++) {
      const lit = v[i] > (this.high[i] + this.low[i]) / 2;
      // The level we are looking at now is followed quickly, the other one is remembered.
      this.high[i] = v[i] > this.high[i] ? v[i] : this.high[i] + (v[i] - this.high[i]) * (lit ? quick : slow);
      this.low[i] = v[i] < this.low[i] ? v[i] : this.low[i] + (v[i] - this.low[i]) * (lit ? slow : quick);
    }
  }
  swing(i) { return this.high[i] - this.low[i]; }
}

/**
 * Follows the cell whose brightness changes the most, not the brightest one, so street lamps
 * and windows are ignored.
 */
export class Tracker {
  minimumSwing = 28;
  #near = null; #wide = null; #center = -1; #last = 0; #on = false;

  // A steady lamp in a shaky hand flickers at the edge of a cell but stays inside the wider
  // neighbourhood. A light that really switches off swings in both.
  #score(i) {
    const s = this.#near.swing(i);
    return 0.25 * s + 0.75 * Math.min(s, this.#wide.swing(i));
  }

  process(raw, time) {
    const off = { on: false, contrast: 0, position: null, jumped: false };
    const near = dilate(raw), wide = dilate(near);
    if (!this.#near) {
      this.#near = new Levels(near); this.#wide = new Levels(wide); this.#last = time;
      return off;
    }
    const dt = clamp(time - this.#last, 0, 0.5);
    this.#last = time;
    const slow = 1 - Math.exp(-dt / 6), quick = 1 - Math.exp(-dt / 0.3);
    this.#near.follow(near, slow, quick);
    this.#wide.follow(wide, slow, quick);

    let best = 0, top = -1;
    for (let i = 0; i < N * N; i++) {
      const s = this.#score(i) + raw[i] * 0.01;
      if (s > top) { top = s; best = i; }
    }
    let c = this.#center, jumped = false;
    if (c < 0) c = best;
    else if (this.#score(best) > this.#score(c) * 1.4) {
      jumped = Math.max(Math.abs((best % N) - (c % N)), Math.abs(Math.floor(best / N) - Math.floor(c / N))) > 1;
      c = best;
    }
    if (this.#near.swing(c) < this.minimumSwing) { this.#center = -1; this.#on = false; return off; }

    this.#on = near[c] > this.#near.low[c] + this.#near.swing(c) * (this.#on ? 0.4 : 0.6);
    if (this.#on) {
      // Stay centred on the light, so slow hand movement does not lose it.
      let peak = c;
      const cx = c % N, cy = Math.floor(c / N);
      for (let y = Math.max(0, cy - 1); y <= Math.min(N - 1, cy + 1); y++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(N - 1, cx + 1); x++) {
          if (raw[y * N + x] > raw[peak]) peak = y * N + x;
        }
      }
      if (peak !== c && this.#score(peak) > this.#score(c) * 0.8) c = peak;
    }
    this.#center = c;
    return {
      on: this.#on, jumped, contrast: Math.min(1, this.#near.swing(c) / 160),
      position: { x: ((c % N) + 0.5) / N, y: (Math.floor(c / N) + 0.5) / N },
    };
  }
}

/** Peak brightness of each cell of a square RGBA picture. */
export function cellsFromRGBA(data, size) {
  const cell = Math.floor(size / N), out = new Float64Array(N * N);
  for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
    let peak = 0;
    for (let y = 0; y < cell; y++) {
      let i = ((cy * cell + y) * size + cx * cell) * 4;
      let before = data[i] + 2 * data[i + 1] + data[i + 2];
      for (let x = 1; x < cell; x++) {
        i += 4;
        // Pairs of pixels, so a single noisy pixel does not count as light.
        const v = data[i] + 2 * data[i + 1] + data[i + 2];
        if (before + v > peak) peak = before + v;
        before = v;
      }
    }
    out[cy * N + cx] = peak / 8;
  }
  return out;
}

/** Joins tracker and decoder: camera frames in, message text out. */
export class Receiver {
  static silenceUnits = 25; // darkness that ends a message without an end sign
  #tracker = new Tracker(); #decoder = new Decoder(); #on = false; #changedAt = null;

  process(cells, time) {
    const light = this.#tracker.process(cells, time);
    if (light.jumped && !this.#decoder.read().started) {
      // What we saw so far came from something else.
      this.#decoder.reset(); this.#on = false; this.#changedAt = null;
    }
    if (light.on !== this.#on) {
      if (this.#changedAt !== null) this.#decoder.append(this.#on, time - this.#changedAt);
      this.#on = light.on;
      this.#changedAt = time;
    }
    const open = this.#on ? 0 : time - (this.#changedAt ?? time);
    const reading = this.#decoder.read(open);
    const silent = this.#decoder.pulses.length > 0 && !this.#on
      && open > Math.max(1.5, reading.unit * Receiver.silenceUnits);
    let finished = false;
    if (reading.ended || silent) { finished = !!reading.text; this.#decoder.reset(); }
    return { light, reading, finished };
  }
}
