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
    return [name, { name, root: note, quality, detail: `${note} ${shape.label}`, frets }];
  })
));

const defaults = {
  sequence: ["G", "C", "D", "Em"],
  duration: "180",
  customSeconds: 120,
  reveal: 2000,
  advance: 6000,
  quizSource: "all",
  quizChords: []
};
const storageKey = "chord-shift-settings-v1";
const revealOptions = [1000, 2000, 3000, 5000];
const advanceOptions = [4000, 6000, 8000, 10000, 15000, 0];
const presets = ["60", "180", "300", "custom"];
const quizSources = ["all", "sequence", "custom"];
const byId = id => document.getElementById(id);
const durationButtons = [...document.querySelectorAll("[data-duration]")];
const qualityButtons = [...document.querySelectorAll("[data-quality]")];
const quizQualityButtons = [...document.querySelectorAll("[data-quiz-quality]")];
const minutes = byId("minutes");
const seconds = byId("seconds");
const revealDelay = byId("reveal-delay");
const advanceDelay = byId("advance-delay");
const clock = byId("clock");
const editor = byId("editor");
const quizEditor = byId("quiz-editor");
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
let activeMode = "practice";
let quizRound;
let quizDraft = new Set();
let quizPickerQuality = "major";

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
      advance: normalizeAdvance(reveal, saved.advance),
      quizSource: quizSources.includes(saved.quizSource) ? saved.quizSource : defaults.quizSource,
      quizChords: Array.isArray(saved.quizChords) ? Object.keys(chords).filter(name => saved.quizChords.includes(name)) : []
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

function drawStrings(target, frets) {
  const stringNames = ["high E", "B", "G", "D", "A", "low E"];
  const stringLabels = ["e", "B", "G", "D", "A", "E"];
  const rows = frets.slice().reverse().map((fret, index) => {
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
  target.replaceChildren(...rows);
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
  drawStrings(tab, chord.frets);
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

function shuffled(values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function quizDeckNames(source) {
  if (source === "custom") return settings.quizChords;
  return source === "sequence" ? [...new Set(settings.sequence)] : Object.keys(chords);
}

function quizChoices(answer) {
  const inDeck = shuffled(quizDeckNames(settings.quizSource).filter(name => name !== answer));
  const otherChords = shuffled(quizDeckNames("all").filter(name => name !== answer));
  const sameRoot = inDeck.find(name => chords[name].root === chords[answer].root);
  const distractors = new Set([...(sameRoot ? [sameRoot] : []), ...inDeck, ...otherChords]);
  return shuffled([answer, ...[...distractors].slice(0, 3)]);
}

function drawQuizScore() {
  byId("quiz-correct").textContent = quizRound.correct;
  byId("quiz-missed").textContent = quizRound.missed.length;
}

function startQuiz(deck = quizDeckNames(settings.quizSource), reviewing = false) {
  quizRound = { deck: shuffled(deck), reviewing, index: 0, answered: false, correct: 0, missed: [] };
  for (const source of quizSources) {
    const size = quizDeckNames(source).length;
    byId(`quiz-${source}`).setAttribute("aria-pressed", String(settings.quizSource === source));
    byId(`quiz-${source}-count`).textContent = `${size} ${size === 1 ? "chord" : "chords"}`;
  }
  byId("quiz-edit-custom").textContent = settings.quizChords.length ? "Edit quiz chords" : "Choose quiz chords";
  drawQuizCard();
}

function selectQuizDeck(source) {
  settings.quizSource = source;
  saveSettings();
  startQuiz();
  byId("quiz-card-title").focus();
}

function drawQuizCard() {
  const { deck, index, reviewing, correct, missed } = quizRound;
  const answer = deck[index];
  const complete = !answer && deck.length > 0;
  byId("quiz-position").textContent = answer ? `${reviewing ? "Review card" : "Card"} ${index + 1} of ${deck.length}` : "";
  byId("quiz-card-title").textContent = answer ? "Which chord is this?" : complete ? "Round complete" : "No chords in this deck";
  byId("quiz-question").hidden = !answer;
  byId("quiz-results").hidden = !complete;
  byId("quiz-empty").hidden = Boolean(answer || complete);
  byId("quiz-restart").hidden = !answer;
  drawQuizScore();

  if (!answer) {
    byId("quiz-strings").replaceChildren();
    byId("quiz-answers").replaceChildren();
    if (complete) {
      byId("quiz-total").textContent = `${correct} of ${deck.length} correct`;
      byId("quiz-review").textContent = missed.length ? `Review these chords next. ${missed.join(", ")}` : "You recognized every chord in this round.";
      byId("quiz-retry").hidden = missed.length === 0;
    } else {
      const custom = settings.quizSource === "custom";
      byId("quiz-empty-message").textContent = custom
        ? "Choose at least one chord to start a custom round."
        : "Add chords to your practice sequence or switch to All chords.";
      byId("quiz-edit").textContent = custom ? "Choose quiz chords" : "Edit practice sequence";
    }
    return;
  }

  quizRound.answered = false;
  drawStrings(byId("quiz-strings"), chords[answer].frets);
  const buttons = quizChoices(answer).map((name, slot) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quiz-choice";
    button.dataset.chord = name;
    button.setAttribute("aria-label", `${slot + 1}. ${chords[name].detail}`);
    button.setAttribute("aria-keyshortcuts", String(slot + 1));
    const key = document.createElement("kbd");
    key.textContent = slot + 1;
    key.setAttribute("aria-hidden", "true");
    button.append(key, name);
    button.addEventListener("click", () => answerQuiz(name));
    return button;
  });
  byId("quiz-answers").replaceChildren(...buttons);
  const feedback = byId("quiz-feedback");
  feedback.className = "";
  feedback.textContent = "Choose the chord to check your answer.";
  const next = byId("quiz-next");
  next.textContent = index + 1 === deck.length ? "See results" : "Next card";
  next.disabled = true;
}

function answerQuiz(picked) {
  const answer = quizRound.deck[quizRound.index];
  if (!answer || quizRound.answered) return;
  quizRound.answered = true;
  const correct = picked === answer;
  if (correct) quizRound.correct += 1;
  else quizRound.missed.push(answer);
  for (const button of byId("quiz-answers").children) {
    button.setAttribute("aria-disabled", "true");
    button.tabIndex = -1;
    button.classList.toggle("is-right", button.dataset.chord === answer);
    button.classList.toggle("is-wrong", !correct && button.dataset.chord === picked);
  }
  const feedback = byId("quiz-feedback");
  feedback.className = correct ? "is-right" : "is-wrong";
  feedback.textContent = correct ? `Correct! ${chords[answer].detail}.` : `The answer is ${chords[answer].detail}.`;
  drawQuizScore();
  const next = byId("quiz-next");
  next.disabled = false;
  next.focus();
}

function showMode(mode) {
  if (activeMode === mode) return;
  const quizzing = mode === "quiz";
  if (quizzing && session.phase === "running") toggleSession();
  activeMode = mode;
  byId("practice-view").hidden = quizzing;
  byId("quiz-view").hidden = !quizzing;
  byId("mode-practice").setAttribute("aria-pressed", String(!quizzing));
  byId("mode-quiz").setAttribute("aria-pressed", String(quizzing));
  byId("page-title").textContent = quizzing ? "Chord recognition" : "Chord practice";
  byId("page-description").textContent = quizzing
    ? "Test your memory by naming the chord shown in the tab."
    : "Drill the chord changes you choose, one flashcard at a time.";
  if (quizzing && !quizRound) startQuiz();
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

function drawQuizSelection() {
  byId("quiz-chord-count").textContent = `${quizDraft.size} selected`;
  byId("quiz-clear-chords").disabled = quizDraft.size === 0;
  byId("quiz-save-chords").disabled = quizDraft.size === 0;
}

function drawQuizPicker() {
  for (const button of quizQualityButtons) {
    button.setAttribute("aria-pressed", String(button.dataset.quizQuality === quizPickerQuality));
  }
  const choices = Object.values(chords).filter(chord => chord.quality === quizPickerQuality);
  const buttons = choices.map(chord => {
    const button = editorButton(chord.detail, "", chord.name, false, () => {
      if (quizDraft.has(chord.name)) quizDraft.delete(chord.name);
      else quizDraft.add(chord.name);
      button.setAttribute("aria-pressed", String(quizDraft.has(chord.name)));
      drawQuizSelection();
    });
    button.setAttribute("aria-pressed", String(quizDraft.has(chord.name)));
    return button;
  });
  byId("quiz-chord-picker").replaceChildren(...buttons);
  drawQuizSelection();
}

function openQuizEditor() {
  quizDraft = new Set(settings.quizChords);
  drawQuizPicker();
  quizEditor.showModal();
  quizQualityButtons.find(button => button.dataset.quizQuality === quizPickerQuality).focus();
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
  if (settings.quizSource === "sequence" && JSON.stringify(draft) !== JSON.stringify(settings.sequence)) {
    quizRound = undefined;
  }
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
byId("mode-practice").addEventListener("click", () => showMode("practice"));
byId("mode-quiz").addEventListener("click", () => showMode("quiz"));
for (const source of quizSources) {
  byId(`quiz-${source}`).addEventListener("click", () => {
    if (source === "custom" && !settings.quizChords.length) openQuizEditor();
    else if (source !== settings.quizSource) selectQuizDeck(source);
  });
}
byId("quiz-edit-custom").addEventListener("click", openQuizEditor);
for (const button of quizQualityButtons) {
  button.addEventListener("click", () => {
    quizPickerQuality = button.dataset.quizQuality;
    drawQuizPicker();
  });
}
byId("quiz-clear-chords").addEventListener("click", () => {
  quizDraft.clear();
  drawQuizPicker();
  byId("quiz-chord-picker").querySelector("button").focus();
});
quizEditor.querySelector("form").addEventListener("submit", event => {
  if (event.submitter?.value !== "apply") return;
  event.preventDefault();
  if (!quizDraft.size) return;
  const selection = Object.keys(chords).filter(name => quizDraft.has(name));
  const changed = JSON.stringify(selection) !== JSON.stringify(settings.quizChords);
  settings.quizChords = selection;
  quizEditor.close("apply");
  if (changed || settings.quizSource !== "custom") selectQuizDeck("custom");
});
byId("quiz-next").addEventListener("click", () => {
  quizRound.index += 1;
  drawQuizCard();
  byId("quiz-card-title").focus();
});
for (const action of ["new", "restart", "retry"]) {
  byId(`quiz-${action}`).addEventListener("click", () => {
    if (action === "retry") startQuiz(quizRound.missed, true);
    else startQuiz();
    byId("quiz-card-title").focus();
  });
}
byId("quiz-edit").addEventListener("click", () => {
  if (settings.quizSource === "custom") {
    openQuizEditor();
    return;
  }
  showMode("practice");
  const add = byId("add");
  add.focus();
  add.click();
});
document.addEventListener("keydown", event => {
  if (editor.open || quizEditor.open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
  if (activeMode === "quiz") {
    const slot = ["1", "2", "3", "4"].indexOf(event.key);
    const choice = byId("quiz-answers").children[slot];
    if (choice && !quizRound.answered) {
      event.preventDefault();
      choice.click();
    }
    return;
  }
  if (event.target.closest?.(".mode-switch")) return;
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
