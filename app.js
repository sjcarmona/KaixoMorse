import * as Morse from "./core.js";
import TEXTS from "./texts.js";

const $ = (id) => document.getElementById(id);
const LANGUAGES = { eu: "Euskara", es: "Español", en: "English" };

// ---------------------------------------------------------------- saved on this phone

const saved = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem("kaixo." + key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem("kaixo." + key, JSON.stringify(value)); } catch { /* private mode */ } },
};
let language = saved.get("language", "eu");
let messages = saved.get("messages", []);
let source = saved.get("source", "torch");
let unit = saved.get("unit", 0.2);

const t = (key) => TEXTS[key][Object.keys(LANGUAGES).indexOf(language)];

// ---------------------------------------------------------------- light out

const wait = (ms) => new Promise((done) => setTimeout(done, Math.max(0, ms)));
const isPhone = matchMedia("(pointer: coarse)").matches;
let noTorch = !isPhone;
let sending = null; // { stopped }

const openCamera = () => navigator.mediaDevices.getUserMedia({
  audio: false,
  video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } },
});
const setTorch = (track, on) => track.applyConstraints({ advanced: [{ torch: on }] });

/** A camera track whose flashlight really answers, or null. */
async function findTorch() {
  if (noTorch || source !== "torch") return null;
  let stream;
  try { stream = camera.stream ?? await openCamera(); } catch { return null; }
  const track = stream.getVideoTracks()[0];
  const release = () => { if (stream !== camera.stream) stream.getTracks().forEach((x) => x.stop()); };
  let works = track.getCapabilities?.().torch === true;
  if (!works) {
    // Some browsers have a flashlight but do not announce it: try, and see if it stayed on.
    try {
      await setTorch(track, true);
      works = track.getSettings().torch === true;
      if (works) { await setTorch(track, false); await wait(700); }
    } catch { works = false; }
  }
  if (works) return { track, release };
  release();
  noTorch = true;
  return null;
}

/** Sends a text; resolves to true when everything was sent. */
async function flash(text, seconds) {
  if (sending) return false;
  const job = sending = { stopped: false };
  const pulses = Morse.encode(text), signs = signsOf(text);
  camera.pause(true);
  const view = $("flash");
  view.classList.remove("lit");
  view.classList.toggle("torch", source === "torch" && !noTorch);
  showSign(signs, 0, -1);
  showProgress(0);
  view.showModal();
  const lock = await navigator.wakeLock?.request("screen").catch(() => null);
  const hadTorch = !noTorch;
  const torch = await findTorch();
  if (!torch && hadTorch && noTorch && !job.stopped) await notice("noTorch");
  view.classList.toggle("torch", !!torch);
  if (!torch) await until(performance.now() + 400, job); // a dark screen first

  const light = async (on) => {
    if (torch) await setTorch(torch.track, on);
    view.classList.toggle("lit", on);
  };
  const total = Morse.units(pulses);
  try {
    // Every change is timed from the start, so small delays never add up.
    const begin = performance.now() + 50;
    let at = 0;
    await wait(begin - performance.now());
    for (const pulse of pulses) {
      if (job.stopped) break;
      await light(pulse.on);
      if (pulse.on) showSign(signs, pulse.sign, pulse.mark);
      at += pulse.length;
      showProgress(at / total);
      await until(begin + at * seconds * 1000, job);
    }
  } catch {
    job.stopped = true; // the flashlight was taken away, for example by another app
  }
  await light(false).catch(() => {});
  torch?.release();
  view.close();
  lock?.release().catch(() => {});
  sending = null;
  camera.pause(false);
  if (torch && camera.stream) camera.adjust(); // the flashlight may have reset the exposure
  return !job.stopped;
}

/** Everything that is sent, in order: start signal, each character, end signal. */
function signsOf(text) {
  const morse = Morse.normalize(text);
  const letters = [...morse].map((name, i) => ({
    name, code: Morse.TABLE[name], before: morse.slice(0, i), after: morse.slice(i + 1),
  })).filter((x) => x.code);
  return [
    { name: t("signalStart"), code: Morse.START, before: "", after: morse, signal: true },
    ...letters,
    { name: t("signalEnd"), code: Morse.END, before: morse, after: "", signal: true },
  ];
}

/** Shows one sign, with its first `mark` + 1 dots and dashes lit up. */
function showSign(signs, index, mark) {
  const { name, code, before, after, signal } = signs[index];
  if (mark <= 0) {
    $("nowSign").textContent = name;
    $("nowSign").classList.toggle("word", !!signal);
    $("nowCode").replaceChildren(...[...code].map((c) =>
      Object.assign(document.createElement("i"), { className: c === "-" ? "dash" : "" })));
    const [left, current, right] = $("nowText").children;
    left.textContent = before.slice(-30);
    current.textContent = signal ? "" : name;
    right.textContent = after.slice(0, 30);
  }
  [...$("nowCode").children].forEach((e, i) => e.classList.toggle("sent", i <= mark));
}
const showProgress = (part) => { $("nowBar").firstElementChild.style.width = part * 100 + "%"; };

async function until(deadline, job) {
  while (!job.stopped) {
    const left = deadline - performance.now();
    if (left <= 0) return;
    await wait(Math.min(left, 60));
  }
}
const stopSending = () => { if (sending) sending.stopped = true; };

// ---------------------------------------------------------------- light in

const PICTURE = 288; // the target is measured at 288 x 288 pixels
const TARGET = 0.7;  // width of the round target, relative to the short side of the picture
/** Ignores the corners, which lie outside the round target. */
const insideTarget = (cells) => cells.map((v, i) =>
  Math.hypot(i % 12 - 5.5, Math.floor(i / 12) - 5.5) <= 6.2 ? v : 0);

const camera = {
  stream: null, receiver: null, paused: false, run: 0, zoom: 1, lock: null, last: "",
  context: Object.assign(document.createElement("canvas"), { width: PICTURE, height: PICTURE })
    .getContext("2d", { willReadFrequently: true }),

  async open() {
    const run = ++this.run;
    $("camera").hidden = false;
    $("app").classList.add("watching");
    $("receive").hidden = true;
    hint("adjusting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotFoundError");
      const stream = await openCamera();
      if (run !== this.run) return stream.getTracks().forEach((x) => x.stop());
      this.stream = stream;
      $("video").srcObject = stream;
      await $("video").play();
    } catch (error) {
      if (run !== this.run) return;
      this.close();
      return notice(error.name === "NotAllowedError" ? "cameraDenied" : "cameraMissing");
    }
    this.lock = await navigator.wakeLock?.request("screen").catch(() => null);
    if (run !== this.run) return this.lock?.release();
    this.adjust();
    this.watch(run);
  },

  close() {
    this.run++;
    this.stream?.getTracks().forEach((x) => x.stop());
    this.lock?.release().catch(() => {});
    this.last = "";
    this.stream = this.receiver = this.lock = null;
    $("video").srcObject = null;
    $("camera").hidden = true;
    $("app").classList.remove("watching");
    $("receive").hidden = false;
    show(null);
  },

  pause(on) { this.paused = on; if (this.receiver) this.receiver = new Morse.Receiver(); show(null); },

  /** Lets the camera settle on a dark picture, then freezes it where the browser allows it. */
  async adjust() {
    const run = this.run, track = this.stream?.getVideoTracks()[0];
    if (!track) return;
    this.receiver = null;
    hint("adjusting");
    const can = track.getCapabilities?.() ?? {};
    const set = (c) => track.applyConstraints({ advanced: [c] }).catch(() => {});
    if (can.exposureMode?.includes("continuous")) await set({ exposureMode: "continuous" });
    if (can.exposureCompensation) await set({ exposureCompensation: Math.max(can.exposureCompensation.min, -2) });
    await wait(1200);
    if (can.exposureMode?.includes("manual")) await set({ exposureMode: "manual" });
    if (run !== this.run) return;
    this.receiver = new Morse.Receiver();
    hint("aim");
  },

  watch(run) {
    const video = $("video");
    const next = (f) => video.requestVideoFrameCallback
      ? video.requestVideoFrameCallback(f) : requestAnimationFrame((now) => f(now, {}));
    let last = 0, clock = null;
    const frame = (now, info) => {
      if (run !== this.run) return;
      next(frame);
      if (!video.videoWidth) return;
      const target = layoutTarget(video.videoWidth, video.videoHeight);
      if (!this.receiver || this.paused) return;
      // Prefer the moment the picture was taken; never switch clocks halfway.
      clock ??= info.captureTime ? "captureTime" : "now";
      const time = (clock === "captureTime" ? info.captureTime : now) / 1000;
      if (!(time > last)) return;
      last = time;
      const w = video.videoWidth, h = video.videoHeight;
      const side = target / this.zoom;
      this.context.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, PICTURE, PICTURE);
      const { data } = this.context.getImageData(0, 0, PICTURE, PICTURE);
      const update = this.receiver.process(insideTarget(Morse.cellsFromRGBA(data, PICTURE)), time);
      if (update.finished) {
        this.last = update.reading.text;
        add({ text: this.last, mine: false });
        navigator.vibrate?.(200);
        show(null);
      } else show(update);
    };
    next(frame);
  },
};

let targetShape = "";
/** Draws the target over the picture and returns its width in camera pixels. */
function layoutTarget(w, h) {
  const box = $("view");
  const scale = Math.max(box.clientWidth / w, box.clientHeight / h);
  const side = Math.min(Math.min(w, h) * TARGET * scale, box.clientHeight * 0.94);
  drawTarget(box, side);
  return side / scale;
}

function drawTarget(box, side) {
  const width = box.clientWidth, height = box.clientHeight, r = side / 2;
  const shape = `path(evenodd, "M0 0H${width}V${height}H0Z M${width / 2 - r} ${height / 2}a${r} ${r} 0 1 0 ${side} 0a${r} ${r} 0 1 0 ${-side} 0Z")`;
  if (shape === targetShape) return;
  targetShape = shape;
  box.style.setProperty("--side", side + "px");
  $("blur").style.clipPath = shape;
}

function show(update) {
  const position = update?.light.position;
  $("target").classList.toggle("lit", !!update?.light.on);
  $("spot").hidden = !position;
  if (position) { $("spot").style.left = position.x * 100 + "%"; $("spot").style.top = position.y * 100 + "%"; }
  // The last message stays on screen until the next one starts.
  const receiving = !!update?.reading.text || !!update?.reading.started;
  if (receiving) camera.last = "";
  const letters = receiving ? update.reading.text : camera.last;
  if ($("caption").textContent !== letters) {
    $("caption").textContent = letters;
    $("caption").scrollTop = $("caption").scrollHeight;
  }
  $("signal").hidden = !receiving && !letters;
  $("signal").classList.toggle("done", !receiving);
  const label = t(receiving ? "reading" : "received");
  if ($("signal").textContent !== label) $("signal").textContent = label;
}

let hintKey = "aim";
function hint(key) {
  hintKey = key;
  $("camera").classList.toggle("ready", key === "aim");
  if ($("hint").textContent !== t(key)) $("hint").textContent = t(key);
}

// ---------------------------------------------------------------- conversation

function add(message) {
  messages.push({ date: Date.now(), ...message });
  store();
  return messages.at(-1);
}
function store() { saved.set("messages", messages); renderLog(); }

function renderLog() {
  const log = $("log");
  log.replaceChildren();
  if (!messages.length) {
    const box = document.createElement("div");
    box.id = "empty";
    box.append(Object.assign(document.createElement("strong"), { textContent: t("emptyTitle") }),
      Object.assign(document.createElement("p"), { textContent: t("emptyHelp") }));
    log.append(box);
    return;
  }
  for (const m of messages) {
    const bubble = document.createElement("details"), head = document.createElement("summary");
    bubble.className = "bubble" + (m.mine ? " mine" : "");
    const time = new Date(m.date).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    head.append(m.text, Object.assign(document.createElement("small"),
      { textContent: time + (m.interrupted ? " · ⚠ " + t("interrupted") : "") }));
    const actions = document.createElement("div");
    const action = (key, run) => {
      const b = Object.assign(document.createElement("button"), { textContent: t(key), onclick: run });
      actions.append(b);
    };
    if (m.mine) action("resend", () => send(m.text));
    if (navigator.clipboard) action("copy", () => { navigator.clipboard.writeText(m.text).catch(() => {}); bubble.open = false; });
    action("delete", () => { messages = messages.filter((x) => x !== m); store(); });
    bubble.append(head, actions);
    log.append(bubble);
  }
  log.scrollTop = log.scrollHeight;
}

// Keep the newest message in view when the area changes size.
new ResizeObserver(() => { $("log").scrollTop = $("log").scrollHeight; }).observe($("log"));

async function send(text) {
  if (!Morse.normalize(text) || sending) return;
  const message = add({ text: text.trim(), mine: true });
  if (!await flash(text, unit)) { message.interrupted = true; store(); }
}

function estimate() {
  const text = $("draft").value, morse = Morse.normalize(text);
  $("send").disabled = !morse;
  $("estimate").hidden = !morse;
  $("estimate").firstElementChild.textContent = morse;
  $("estimate").lastElementChild.textContent = `≈ ${Math.ceil(Morse.units(Morse.encode(text)) * unit)} s`;
}

// ---------------------------------------------------------------- texts and dialogs

function notice(key) {
  const d = $("notice");
  d.querySelector("p").textContent = t(key);
  if (!d.open) d.showModal();
  return new Promise((done) => d.addEventListener("close", done, { once: true }));
}

let offline = false;
function translate() {
  document.documentElement.lang = language;
  for (const e of document.querySelectorAll("[data-t]")) e.textContent = t(e.dataset.t);
  for (const e of document.querySelectorAll("[data-list]")) {
    e.replaceChildren(...t(e.dataset.list).map((step) => Object.assign(document.createElement("li"), { textContent: step })));
  }
  for (const e of document.querySelectorAll("[data-label]")) e.setAttribute("aria-label", t(e.dataset.label));
  for (const e of document.querySelectorAll(".offline")) e.textContent = (offline ? "✓ " : "") + t(offline ? "offlineReady" : "offlineWait");
  for (const e of document.querySelectorAll("select.language")) e.value = language;
  $("draft").placeholder = t("placeholder");
  hint(hintKey);
  renderLog();
}

for (const e of document.querySelectorAll("select.language")) {
  for (const [code, name] of Object.entries(LANGUAGES)) e.append(new Option(name, code));
  e.onchange = () => { language = e.value; saved.set("language", language); translate(); };
}
for (const letter of "ABCDEFGHIJKLMNÑOPQRSTUVWXYZ0123456789.,?!") {
  const box = document.createElement("div"), marks = document.createElement("span");
  marks.role = "img";
  marks.ariaLabel = Morse.TABLE[letter];
  for (const m of Morse.TABLE[letter]) marks.append(Object.assign(document.createElement("i"), { className: m === "-" ? "dash" : "" }));
  box.append(Object.assign(document.createElement("b"), { textContent: letter }), marks);
  $("letters").append(box);
}
for (const e of document.querySelectorAll(".close")) e.onclick = () => e.closest("dialog").close();
for (const e of document.querySelectorAll(".stop")) e.onclick = stopSending;

$("source").value = source;
$("source").onchange = () => { source = $("source").value; noTorch = !isPhone; saved.set("source", source); };
$("speed").value = String(unit);
$("speed").onchange = () => { unit = Number($("speed").value); saved.set("unit", unit); estimate(); };
$("settings").onclick = () => $("settingsSheet").showModal();
$("help").onclick = () => $("helpSheet").showModal();
$("clear").onclick = () => $("confirm").showModal();
$("confirmClear").onclick = () => { messages = []; store(); $("confirm").close(); };
$("flash").oncancel = (e) => { e.preventDefault(); stopSending(); };
$("welcome").onclose = () => saved.set("welcomed", true);

$("receive").onclick = () => camera.open();
$("closeCamera").onclick = () => camera.close();
$("readjust").onclick = () => camera.adjust();
$("zoom").oninput = () => {
  camera.zoom = Number($("zoom").value);
  $("video").style.transform = `scale(${camera.zoom})`;
};
$("draft").oninput = estimate;
$("draft").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("form").requestSubmit(); }
};
$("form").onsubmit = (e) => {
  e.preventDefault();
  const text = $("draft").value;
  if (!Morse.normalize(text)) return;
  $("draft").value = "";
  $("draft").blur();
  estimate();
  send(text);
};
// The phone switches the light and the camera off in the background anyway.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { stopSending(); if (camera.stream) camera.close(); }
});

translate();
estimate();
if (!saved.get("welcomed", false)) $("welcome").showModal();

fetch("defaultMessages.txt").then((r) => r.ok ? r.text() : "").then((text) => {
  for (const phrase of Morse.parseMessages(text)) {
    $("quick").append(Object.assign(document.createElement("button"),
      { textContent: phrase, onclick: () => send(phrase) }));
  }
}).catch(() => {});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.ready.then(() => { offline = true; translate(); });
  navigator.storage?.persist?.().catch(() => {});
}
