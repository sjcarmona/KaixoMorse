// Run with: node --test
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "./core.js";

test("text is reduced to Morse characters", () => {
  assert.equal(M.normalize("  Kaixo,  mundua! "), "KAIXO, MUNDUA!");
  assert.equal(M.normalize("Iruñea está aquí 😀 ça"), "IRUÑEA ESTA AQUI CA");
  assert.equal(M.normalize("😀"), "");
  assert.deepEqual(M.parseMessages("\uFEFFKaixo\r\n\r\n  Oso ondo \nBai\nKaixo\n😀\n"), ["Kaixo", "Oso ondo", "Bai"]);
});
test("standard timing", () => {
  assert.equal(M.units(M.encode("PARIS", false)) + 7, 50);
  assert.equal(M.units(M.encodeSOS()), 23);
});
test("every character at any speed", () => {
  const all = Object.keys(M.TABLE).sort().join("");
  for (const unit of [0.06, 0.12, 0.2, 0.3, 0.6]) {
    const d = new M.Decoder();
    for (const p of M.encode(all)) d.append(p.on, p.length * unit);
    const r = d.read(unit * 7);
    assert.equal(r.text, all);
    assert.ok(r.started && r.ended);
  }
});

test("a damaged start signal does not show up as a letter", () => {
  const on = (length) => ({ on: true, length }), off = (length) => ({ on: false, length });
  const damage = {
    "first flash lost": (p) => p.slice(2),
    "first flash cut short": (p) => [on(1), ...p.slice(1)],
    "two flashes lost": (p) => p.slice(4),
    "flicker just before": (p) => [on(0.8), off(1), ...p],
    "flicker, then first flash lost": (p) => [on(0.8), off(8), ...p.slice(2)],
  };
  for (const [name, change] of Object.entries(damage)) for (const text of ["KAIXO", "BAI", "ONDO NAGO"]) {
    const d = new M.Decoder();
    for (const p of change(M.encode(text))) {
      d.append(p.on, p.length * 0.2);
      assert.ok(!d.read().text.includes("□"), name);
    }
    assert.equal(d.read(2).text, text, name);
  }
});

function random(seed) { // mulberry32: repeatable
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Films a message with a simulated camera and returns the messages received.
function film(pulses, options, seed) {
  const s = { unit: 0.2, fps: 30, background: 20, torch: 230, radius: 3, noise: 6, shake: 0,
    drop: 0, lamp: false, auto: 0, jitter: 0, ...options };
  const rnd = random(seed), size = 144;
  const edges = [];
  let t = 1 + rnd() * 0.05;
  for (const p of pulses) { edges.push([t + rnd() * s.jitter, p.on]); t += p.length * s.unit; }
  edges.push([t, false]);
  const lit = (at) => { let on = false; for (const [e, v] of edges) { if (e > at) break; on = v; } return on; };
  const receiver = new M.Receiver(), got = [], rgba = new Uint8ClampedArray(size * size * 4);
  let px = 0, py = 0, gain = 1;
  for (let f = 0; f < (t + s.unit * 27 + 2) * s.fps; f++) {
    const time = f / s.fps;
    if (rnd() < s.drop) continue;
    let light = 0;
    for (let e = 0; e < 4; e++) light += lit(time + e * 0.003) ? 0.25 : 0;
    px = px * 0.9 + (rnd() * 2 - 1) * s.shake * 0.45;
    py = py * 0.9 + (rnd() * 2 - 1) * s.shake * 0.45;
    let sum = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      let v = s.background;
      if (Math.hypot(x - 86 - px, y - 77 - py) <= s.radius) v += s.torch * light;
      if (s.lamp && Math.hypot(x - 42 - px, y - 45 - py) <= 3) v += 255;
      v *= gain; sum += v;
      const i = (y * size + x) * 4;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = v + rnd() * s.noise;
    }
    // Automatic exposure: chases a mid-grey picture, `auto` is its strength.
    const wish = Math.min(4, Math.max(0.15, 110 / (sum / size / size)));
    gain += (gain * (1 - s.auto) + (s.auto ? wish : 1) * s.auto - gain) * (1 - Math.exp(-1 / s.fps / 0.25));
    const u = receiver.process(M.cellsFromRGBA(rgba, size), time);
    if (u.finished) got.push(u.reading.text);
  }
  return got;
}
const scenes = {
  "night, 30 fps": {},
  "60 fps, fast": { fps: 60, unit: 0.12 },
  "slow": { unit: 0.3 },
  "faint distant light": { background: 40, torch: 60, radius: 1.3, noise: 10 },
  "shaky hands": { shake: 5 },
  "street lamp and shaky hands": { lamp: true, shake: 3 },
  "lost frames": { drop: 0.05 },
  "torch that reacts unevenly": { jitter: 0.05 },
  "camera with automatic exposure": { auto: 1 },
  "bright screen up close, automatic exposure": { auto: 1, radius: 50, torch: 235 },
  "screen filling the square, automatic exposure": { auto: 1, radius: 110, torch: 235, background: 12 },
};
for (const [name, scene] of Object.entries(scenes)) test(name, () => {
  for (const seed of [1, 2, 3]) assert.deepEqual(film(M.encode("KAIXO, ONDO NAGO"), scene, seed), ["KAIXO, ONDO NAGO"], `seed ${seed}`);
});
test("nothing flashing gives no messages", () => assert.deepEqual(film([], { lamp: true, shake: 4 }, 9), []));
test("SOS without start or end sign", () => assert.deepEqual(film(M.encodeSOS(), {}, 3), ["SOS"]));
