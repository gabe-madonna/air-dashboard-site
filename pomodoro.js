// Pomodoro timer in the middle of the header. Lives outside the 60 s re-render: app.js puts an empty
// .pomo-slot in the header and calls mountPomodoro(slot) after every render, which moves this one element in.
//   idle:    [Focus] [25m] [▶]   click the type to switch it, the minutes to change that type's length, ▶ to start
//   running: ● Focus 24m [■]     shows whole minutes; hover shows mm:ss
//   done:    chime, then the other type is ready to start
// Lengths, the next type and a running timer's end time are kept in localStorage, so a reload changes nothing.

const KEY = "pomodoro";
const TYPES = { focus: { label: "Focus", min: 25 }, break: { label: "Break", min: 5 } };
const other = (t) => (t === "focus" ? "break" : "focus");

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      type: TYPES[s.type] ? s.type : "focus",
      minutes: { focus: s.minutes?.focus ?? TYPES.focus.min, break: s.minutes?.break ?? TYPES.break.min },
      endAt: typeof s.endAt === "number" ? s.endAt : null,
    };
  } catch {
    return { type: "focus", minutes: { focus: TYPES.focus.min, break: TYPES.break.min }, endAt: null };
  }
}
const st = load();
const save = () => localStorage.setItem(KEY, JSON.stringify(st));

let hovered = false;
let editing = false;
let justFinished = 0; // ms timestamp: highlight the next type for a few seconds after a chime
let audio = null;

const el = document.createElement("div");
el.className = "pomo";
el.addEventListener("mouseenter", () => { hovered = true; paint(); });
el.addEventListener("mouseleave", () => { hovered = false; paint(); });

// A soft three-note bell (C6, E6, G6) made with Web Audio, so there's no sound file to host.
function chime() {
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const t0 = audio.currentTime + 0.05;
    [1046.5, 1318.5, 1568].forEach((f, i) => {
      for (const [mult, vol] of [[1, 0.16], [2, 0.03]]) {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.type = "sine";
        o.frequency.value = f * mult;
        const t = t0 + i * 0.28;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
        o.connect(g).connect(audio.destination);
        o.start(t);
        o.stop(t + 1.9);
      }
    });
  } catch {
    // no audio available: the type switch still shows the segment ended
  }
}

function start() {
  audio ??= new AudioContext(); // created inside the click so the browser lets it play later
  void audio.resume();
  st.endAt = Date.now() + st.minutes[st.type] * 60_000;
  save();
  paint();
}

function stop() {
  st.endAt = null;
  save();
  paint();
}

function finish(withSound) {
  st.endAt = null;
  st.type = other(st.type);
  save();
  justFinished = Date.now();
  if (withSound) chime();
  paint();
}

function editMinutes() {
  editing = true;
  paint();
  const input = el.querySelector("input");
  input.focus();
  input.select();
}

function commitMinutes(value) {
  const n = Math.round(Number(value));
  if (n >= 1 && n <= 180) st.minutes[st.type] = n;
  editing = false;
  save();
  paint();
}

function paint() {
  const t = TYPES[st.type];
  el.dataset.type = st.type;
  el.classList.toggle("running", st.endAt !== null);
  el.classList.toggle("ready", st.endAt === null && Date.now() - justFinished < 15_000);
  if (st.endAt !== null) {
    const left = Math.max(0, st.endAt - Date.now());
    const total = st.minutes[st.type] * 60_000;
    const text = hovered
      ? `${Math.floor(left / 60_000)}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}`
      : `${Math.ceil(left / 60_000)}m`;
    el.style.setProperty("--done", String(1 - left / total));
    el.innerHTML = `<span class="dot"></span><span class="type">${t.label}</span><span class="time">${text}</span><button class="btn" title="Stop">■</button>`;
    el.querySelector("button").onclick = stop;
  } else if (editing) {
    el.innerHTML = `<span class="type">${t.label}</span><input type="number" min="1" max="180" value="${st.minutes[st.type]}" aria-label="${t.label} minutes"><span class="unit">m</span>`;
    const input = el.querySelector("input");
    input.onkeydown = (e) => {
      if (e.key === "Enter") commitMinutes(input.value);
      if (e.key === "Escape") { editing = false; paint(); }
    };
    // the 60 s re-render detaches this element for a moment; only a real blur (still on the page) saves
    input.onblur = () => editing && el.isConnected && commitMinutes(input.value);
  } else {
    el.style.removeProperty("--done");
    el.innerHTML = `<button class="type" title="Switch to ${TYPES[other(st.type)].label}">${t.label}</button><button class="time" title="Change ${t.label} length">${st.minutes[st.type]}m</button><button class="btn" title="Start ${t.label}">▶</button>`;
    const [typeBtn, timeBtn, startBtn] = el.querySelectorAll("button");
    typeBtn.onclick = () => { st.type = other(st.type); justFinished = 0; save(); paint(); };
    timeBtn.onclick = editMinutes;
    startBtn.onclick = start;
  }
}

// A segment that ended while the page was closed just flips to the next type, without a chime.
if (st.endAt !== null && st.endAt <= Date.now()) finish(false);

setInterval(() => {
  if (st.endAt !== null && Date.now() >= st.endAt) finish(true);
  else if (st.endAt !== null || el.classList.contains("ready")) {
    if (!editing) paint();
  }
}, 1000);

export function mountPomodoro(slot) {
  if (!slot) return;
  slot.appendChild(el); // moving the node keeps its state and handlers
  if (editing) el.querySelector("input")?.focus();
}

paint();
