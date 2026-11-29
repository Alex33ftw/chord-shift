"use strict";

// Voicings are stored from the lowest E string to the highest e string.
const notes = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const qualities = {
  major: { label: "major", suffix: "", eShape: [0, 2, 2, 1, 0, 0], aShape: [-1, 0, 2, 2, 2, 0] },
  minor: { label: "minor", suffix: "m", eShape: [0, 2, 2, 0, 0, 0], aShape: [-1, 0, 2, 2, 1, 0] },
  seventh: { label: "dominant seventh", suffix: "7", eShape: [0, 2, 0, 1, 0, 0], aShape: [-1, 0, 2, 0, 2, 0] }
};
const openChords = {
  C: [-1, 3, 2, 0, 1, 0], D: [-1, -1, 0, 2, 3, 2], G: [3, 2, 0, 0, 0, 3],
  Dm: [-1, -1, 0, 2, 3, 1], C7: [-1, 3, 2, 3, 1, 0], D7: [-1, -1, 0, 2, 1, 2],
  G7: [3, 2, 0, 0, 0, 1], B7: [-1, 2, 1, 2, 0, 2]
};
const chords = Object.fromEntries(Object.entries(qualities).flatMap(([quality, shape]) =>
  notes.map((note, pitch) => {
    const name = note + shape.suffix;
    const eFret = (pitch + 12 - 4) % 12;
    const aFret = (pitch + 12 - 9) % 12;
    const [form, start] = eFret <= aFret ? [shape.eShape, eFret] : [shape.aShape, aFret];
    const frets = openChords[name] ?? form.map(fret => fret < 0 ? fret : fret + start);
    return [name, { name, quality, detail: `${note} ${shape.label}`, frets }];
  })
));

const defaults = {
  sequence: ["G", "C", "D", "Em"],
  duration: "180",
  customSeconds: 120,
  reveal: 2000,
  advance: 6000
};
const storageKey = "chord-shift-settings-v1";
const revealOptions = [1000, 2000, 3000, 5000];
const advanceOptions = [4000, 6000, 8000, 10000, 15000, 0];
const presets = ["60", "180", "300", "custom"];
const byId = id => document.getElementById(id);
const durationButtons = [...document.querySelectorAll("[data-duration]")];
const qualityButtons = [...document.querySelectorAll("[data-quality]")];
const minutes = byId("minutes");
const seconds = byId("seconds");
const revealDelay = byId("reveal-delay");
const advanceDelay = byId("advance-delay");
const clock = byId("clock");
const editor = byId("editor");
const startButton = byId("start");
const nextButton = byId("next");
const resetButton = byId("reset");
const revealButton = byId("reveal");
const tab = byId("strings");
const sequenceList = byId("sequence");
const draftList = byId("draft-sequence");
const chordPicker = byId("chord-picker");

const settings = loadSettings();
const session = { phase: "idle", index: 0, elapsed: 0, runStarted: 0, cardStarted: 0, revealed: true };
let tickHandle;
let draft = [];
let pickerQuality = "major";

function normalizeAdvance(reveal, advance) {
  if (advanceOptions.includes(advance) && (advance === 0 || advance > reveal)) return advance;
  return advanceOptions.find(option => option > reveal);
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (!saved) return { ...defaults };
    const sequence = Array.isArray(saved.sequence)
      ? saved.sequence.filter(name => typeof name === "string" && Object.hasOwn(chords, name))
      : defaults.sequence;
    const reveal = revealOptions.includes(saved.reveal) ? saved.reveal : defaults.reveal;
    return {
      sequence,
      duration: presets.includes(saved.duration) ? saved.duration : defaults.duration,
      customSeconds: Number.isInteger(saved.customSeconds) && saved.customSeconds >= 5 && saved.customSeconds <= 3600
        ? saved.customSeconds : defaults.customSeconds,
      reveal,
      advance: normalizeAdvance(reveal, saved.advance)
    };
  } catch {
    return { ...defaults };
  }
}

function saveSettings() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(settings));
  } catch {
    // Practice still works when a browser blocks local storage.
  }
}

function durationMs() {
  return 1000 * (settings.duration === "custom" ? settings.customSeconds : Number(settings.duration));
}

function elapsedAt(now = performance.now()) {
  return session.elapsed + (session.phase === "running" ? now - session.runStarted : 0);
}

function drawClock(elapsed = elapsedAt()) {
  const duration = durationMs();
  const left = Math.max(0, duration - elapsed);
  const totalSeconds = Math.ceil(left / 1000);
  const min = String(Math.floor(totalSeconds / 60)).padStart(2, "0");
  const sec = String(totalSeconds % 60).padStart(2, "0");
  const value = `${min}:${sec}`;
  if (clock.textContent !== value) {
    clock.textContent = value;
    clock.dateTime = `PT${Math.floor(totalSeconds / 60)}M${totalSeconds % 60}S`;
  }
  byId("time-fill").style.transform = `scaleX(${left / duration})`;
}

function drawSequence() {
  sequenceList.replaceChildren();
  settings.sequence.forEach((name, index) => {
    const item = document.createElement("li");
    if (index > 0) {
      const join = document.createElement("span");
      join.className = "sequence-join";
      join.textContent = "›";
      join.setAttribute("aria-hidden", "true");
      item.append(join);
    }
    const chip = document.createElement("span");
    chip.className = "chord-chip";
    chip.textContent = name;
    if (index === session.index) {
      chip.classList.add("current");
      chip.setAttribute("aria-current", "step");
    }
    item.append(chip);
    sequenceList.append(item);
  });
}

function drawTab(chord = chords[settings.sequence[session.index]]) {
  const show = Boolean(chord && session.revealed);
  const restoreFocus = show && document.activeElement === revealButton;
  tab.hidden = !show;
  byId("tab-cover").hidden = show;
  revealButton.hidden = !chord;
  if (!show) {
    tab.replaceChildren();
    byId("tab-message").textContent = chord ? "Find the chord shape." : "Add a chord to see its tab.";
    return;
  }
  const stringNames = ["high E", "B", "G", "D", "A", "low E"];
  const stringLabels = ["e", "B", "G", "D", "A", "E"];
  const rows = chord.frets.slice().reverse().map((fret, index) => {
    const row = document.createElement("div");
    row.className = "string";
    const label = document.createElement("span");
    label.className = "string-label";
    label.textContent = stringLabels[index];
    const line = document.createElement("span");
    line.className = "string-line";
    const marker = document.createElement("span");
    marker.className = fret < 0 ? "fret muted" : "fret";
    marker.textContent = fret < 0 ? "×" : String(fret);
    label.setAttribute("aria-hidden", "true");
    marker.setAttribute("aria-hidden", "true");
    const description = document.createElement("span");
    description.className = "visually-hidden";
    description.textContent = `${stringNames[index]} string, ${fret < 0 ? "muted" : fret === 0 ? "open" : `fret ${fret}`}`;
    line.append(marker);
    row.append(label, line, description);
    return row;
  });
  tab.replaceChildren(...rows);
  if (restoreFocus) {
    const target = nextButton.disabled ? startButton : nextButton;
    target.focus();
  }
}

function drawCard() {
  const chord = chords[settings.sequence[session.index]];
  byId("position").textContent = chord ? `Chord ${session.index + 1} of ${settings.sequence.length}` : "No chords selected";
  byId("chord-name").textContent = chord?.name ?? "";
  byId("chord-detail").textContent = chord?.detail ?? "";
  drawSequence();
  drawTab(chord);
}

function drawControls() {
  const phase = session.phase;
  const locked = phase === "running" || phase === "paused";
  for (const control of [byId("edit"), byId("add"), minutes, seconds, revealDelay, advanceDelay, ...durationButtons]) {
    control.disabled = locked;
  }
  startButton.disabled = settings.sequence.length === 0;
  nextButton.disabled = settings.sequence.length < 2;
  resetButton.disabled = phase === "idle" && session.index === 0;
  const copy = {
    idle: ["Start practice", settings.sequence.length ? "Ready to practice" : "Add a chord to start"],
    running: ["Pause", "In progress"],
    paused: ["Resume", "Paused"],
    done: ["Practice again", "Time’s up"]
  };
  byId("start-label").textContent = copy[phase][0];
  byId("play-icon").className = phase === "running" ? "icon icon-pause" : "icon icon-play";
  const status = byId("status");
  status.textContent = copy[phase][1];
  status.classList.toggle("active", phase === "running");
}

function drawSettings() {
  durationButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.duration === settings.duration)));
  byId("custom-duration").hidden = settings.duration !== "custom";
  revealDelay.value = String(settings.reveal);
  advanceDelay.value = String(settings.advance);
  for (const option of advanceDelay.options) {
    option.disabled = Number(option.value) > 0 && Number(option.value) <= settings.reveal;
  }
}

function readCustomDuration(reportErrors = true) {
  const min = minutes.value === "" ? 0 : minutes.valueAsNumber;
  const sec = seconds.value === "" ? 0 : seconds.valueAsNumber;
  const duration = min * 60 + sec;
  const valid = minutes.validity.valid && seconds.validity.valid && duration >= 5 && duration <= 3600;
  byId("duration-error").hidden = valid || !reportErrors;
  for (const field of [minutes, seconds]) field.setAttribute("aria-invalid", String(!valid && reportErrors));
  if (!valid) return false;
  settings.customSeconds = duration;
  return true;
}

function stopTicks() {
  window.clearInterval(tickHandle);
  tickHandle = undefined;
}

function resetSession() {
  stopTicks();
  Object.assign(session, { phase: "idle", index: 0, elapsed: 0, cardStarted: 0, revealed: true });
  drawControls();
  drawClock();
  drawCard();
}

function finishSession() {
  stopTicks();
  session.phase = "done";
  session.elapsed = durationMs();
  session.revealed = true;
  drawControls();
  drawClock();
  drawTab();
}

function tick() {
  if (session.phase !== "running") return;
  const elapsed = elapsedAt();
  if (elapsed >= durationMs()) {
    finishSession();
    return;
  }
  drawClock(elapsed);
  const age = elapsed - session.cardStarted;
  if (settings.advance && settings.sequence.length > 1 && age >= settings.advance) {
    const steps = Math.floor(age / settings.advance);
    session.index = (session.index + steps) % settings.sequence.length;
    session.cardStarted += steps * settings.advance;
    session.revealed = elapsed - session.cardStarted >= settings.reveal;
    drawCard();
  } else if (!session.revealed && age >= settings.reveal) {
    revealTab();
  }
}

function toggleSession() {
  if (startButton.disabled) return;
  if (session.phase === "running") {
    session.elapsed = elapsedAt();
    if (session.elapsed >= durationMs()) {
      finishSession();
      return;
    }
    stopTicks();
    session.phase = "paused";
    drawControls();
    drawClock();
    return;
  }
  if (session.phase !== "paused") {
    if (settings.duration === "custom" && !readCustomDuration()) {
      (minutes.validity.valid ? seconds : minutes).focus();
      return;
    }
    saveSettings();
    Object.assign(session, { elapsed: 0, index: 0, cardStarted: 0, revealed: false });
  }
  session.runStarted = performance.now();
  session.phase = "running";
  drawControls();
  drawClock();
  drawCard();
  tickHandle = window.setInterval(tick, 40);
}

function revealTab() {
  if (session.revealed || !settings.sequence.length) return;
  session.revealed = true;
  drawTab();
}

function nextChord() {
  if (nextButton.disabled) return;
  session.index = (session.index + 1) % settings.sequence.length;
  session.cardStarted = elapsedAt();
  session.revealed = session.phase === "idle" || session.phase === "done";
  drawControls();
  drawCard();
}

function editorButton(label, className, text, disabled, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.disabled = disabled;
  button.addEventListener("click", action);
  return button;
}

function drawDraft() {
  const scroll = draftList.scrollTop;
  draftList.replaceChildren();
  byId("draft-empty").hidden = draft.length > 0;
  draft.forEach((name, index) => {
    const item = document.createElement("li");
    item.className = "draft-item";
    const label = document.createElement("span");
    label.textContent = name;
    item.append(
      label,
      editorButton(`Move ${name} at position ${index + 1} earlier`, "move earlier", "", index === 0, () => moveChord(index, -1)),
      editorButton(`Move ${name} at position ${index + 1} later`, "move later", "", index === draft.length - 1, () => moveChord(index, 1)),
      editorButton(`Remove ${name} at position ${index + 1}`, "remove", "×", false, () => {
        draft.splice(index, 1);
        drawDraft();
        const row = draftList.children[Math.min(index, draft.length - 1)];
        (row?.querySelector(".remove") ?? chordPicker.querySelector("button")).focus();
        byId("editor-status").textContent = `Removed ${name} from position ${index + 1}.`;
      })
    );
    draftList.append(item);
  });
  draftList.scrollTop = scroll;
}

function moveChord(index, offset) {
  const target = index + offset;
  [draft[index], draft[target]] = [draft[target], draft[index]];
  drawDraft();
  const row = draftList.children[target];
  const direction = offset < 0 ? ".earlier" : ".later";
  (row.querySelector(`${direction}:not(:disabled)`) ?? row.querySelector(".move:not(:disabled)")).focus();
  byId("editor-status").textContent = `Moved ${draft[target]} to position ${target + 1}.`;
}

function drawPicker() {
  qualityButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.quality === pickerQuality)));
  const choices = Object.values(chords).filter(chord => chord.quality === pickerQuality);
  chordPicker.replaceChildren(...choices.map(chord => editorButton(`Add ${chord.detail}`, "", chord.name, false, () => {
    draft.push(chord.name);
    drawDraft();
    draftList.scrollTop = draftList.scrollHeight;
    byId("editor-status").textContent = `Added ${chord.detail} at position ${draft.length}.`;
  })));
}

function openEditor(focusPicker) {
  draft = [...settings.sequence];
  byId("editor-status").textContent = "";
  drawDraft();
  drawPicker();
  editor.showModal();
  const firstEdit = draftList.querySelector("button:not(:disabled)");
  (focusPicker ? chordPicker.querySelector("button") : firstEdit ?? chordPicker.querySelector("button")).focus();
}

editor.querySelector("form").addEventListener("submit", event => {
  if (event.submitter?.value !== "apply") return;
  settings.sequence = [...draft];
  saveSettings();
  resetSession();
});
byId("edit").addEventListener("click", () => openEditor(false));
byId("add").addEventListener("click", () => openEditor(true));
qualityButtons.forEach(button => button.addEventListener("click", () => {
  pickerQuality = button.dataset.quality;
  drawPicker();
}));

durationButtons.forEach(button => button.addEventListener("click", () => {
  settings.duration = button.dataset.duration;
  if (settings.duration !== "custom") {
    minutes.value = Math.floor(settings.customSeconds / 60);
    seconds.value = settings.customSeconds % 60;
    byId("duration-error").hidden = true;
  }
  saveSettings();
  drawSettings();
  resetSession();
  if (settings.duration === "custom") minutes.focus();
}));
for (const field of [minutes, seconds]) {
  field.addEventListener("input", () => {
    if (!readCustomDuration()) return;
    saveSettings();
    resetSession();
  });
}
revealDelay.addEventListener("change", () => {
  settings.reveal = Number(revealDelay.value);
  settings.advance = normalizeAdvance(settings.reveal, settings.advance);
  saveSettings();
  drawSettings();
});
advanceDelay.addEventListener("change", () => {
  settings.advance = Number(advanceDelay.value);
  saveSettings();
});

startButton.addEventListener("click", toggleSession);
nextButton.addEventListener("click", nextChord);
resetButton.addEventListener("click", () => {
  resetSession();
  startButton.focus();
});
revealButton.addEventListener("click", revealTab);
document.addEventListener("keydown", event => {
  if (editor.open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
  if (event.target.closest?.("button, input, select, textarea, [contenteditable='true']") &&
      (event.code === "Space" || !event.target.matches("button"))) return;
  if (event.code === "Space") {
    event.preventDefault();
    toggleSession();
  } else if (event.key === "ArrowRight") {
    event.preventDefault();
    nextChord();
  } else if (event.key.toLowerCase() === "r") {
    revealTab();
  }
});
document.addEventListener("visibilitychange", tick);

minutes.value = Math.floor(settings.customSeconds / 60);
seconds.value = settings.customSeconds % 60;
drawSettings();
resetSession();
