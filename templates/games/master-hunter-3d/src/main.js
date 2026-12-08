import { RANGE, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'master-hunter-3d:v2';
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const get = id => document.getElementById(id);
const scoreLabel = get('score');
const hitsLabel = get('hits');
const timeLabel = get('time');
const timerFill = get('timer-fill');
const range = get('range');
const canvas = get('world');
const selector = get('stage');
const effects = get('effects');
const reticle = get('reticle');
const flash = get('flash');
const sound = get('sound');
const game = createGame();
const { state } = game;
const audio = createAudio();
const aim = { x: .5, y: .52 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let renderer;
let previousPhase;
let activePointer = null;
let aimVisible = false;
let muted = false;
let flashLife = 0;
let previousTime;
let accumulator = 0;

function readBest() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_SLOT));
    return STAGES.map((_, index) => Number.isFinite(stored?.[index]) ? Math.max(0, stored[index]) : 0);
  } catch {
    return STAGES.map(() => 0);
  }
}

const best = readBest();

function saveBest() {
  if (state.score <= best[state.level]) return;
  best[state.level] = state.score;
  try { localStorage.setItem(STORAGE_SLOT, JSON.stringify(best)); }
  catch { /* Progress remains available in memory. */ }
}

function stageLabel() {
  return String(state.level + 1).padStart(2, '0') + '  /  ' + STAGES[state.level].name;
}

function updateStage() {
  selector.value = state.level;
  const stage = STAGES[state.level];
  const record = best[state.level];
  get('stage-note').textContent = `${stage.quota} targets · ${stage.seconds}s · ${record ? 'Best ' + record.toLocaleString('en-US') : stage.note}`;
  get('field-name').textContent = stageLabel();
}

function updateHud() {
  const score = String(state.score).padStart(4, '0');
  const hits = `${state.hits} / ${STAGES[state.level].quota}`;
  const seconds = Math.ceil(state.remaining);
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  if (scoreLabel.textContent !== score) scoreLabel.textContent = score;
  if (hitsLabel.textContent !== hits) hitsLabel.textContent = hits;
  if (timeLabel.textContent !== time) timeLabel.textContent = time;
  timerFill.style.transform = `scaleX(${state.remaining / STAGES[state.level].seconds})`;
  timerFill.classList.toggle('urgent', seconds <= 8);
}

function clearAim() {
  if (activePointer !== null && canvas.hasPointerCapture(activePointer)) canvas.releasePointerCapture(activePointer);
  activePointer = null;
  aimVisible = false;
  reticle.hidden = true;
}

function showPhase() {
  const { phase } = state;
  if (phase === previousPhase) return;
  const previous = previousPhase;
  previousPhase = phase;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  range.dataset.phase = phase;
  get('title').hidden = !title;
  get('hud').hidden = title;
  get('field-controls').hidden = !playing;
  get('overlay').hidden = title || playing;
  if (!playing) clearAim();
  if (title || playing) {
    if (previous) (title ? get('play') : range).focus({ preventScroll: true });
    return;
  }
  if (!paused) {
    saveBest();
    audio.finish(won);
  }
  const finalStage = state.level === STAGES.length - 1;
  get('overlay-label').textContent = stageLabel();
  get('overlay-title').textContent = paused ? 'RANGE PAUSED' : won ? (finalStage ? 'CIRCUIT COMPLETE' : 'STAGE CLEAR') : 'TIME’S UP';
  get('overlay-detail').textContent = paused ? 'Resume when you’re ready.' :
    won ? (finalStage ? 'You cleared the final range.' : 'Your next range is ready.') :
    `${state.hits} of ${STAGES[state.level].quota} targets cleared.`;
  get('summary').hidden = paused;
  get('final-score').textContent = state.score.toLocaleString('en-US');
  get('accuracy').textContent = Math.round(100 * state.hits / Math.max(1, state.shots)) + '%';
  get('streak').textContent = state.bestCombo;
  get('continue-label').textContent = paused ? 'RESUME' : won ? (finalStage ? 'STAGE SELECT' : 'NEXT STAGE') : 'TRY AGAIN';
  get('retry').hidden = !paused && !won;
  get('exit').hidden = won && finalStage;
  get('continue').focus({ preventScroll: true });
}

function setAim(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  aim.x = Math.max(0, Math.min(1, x));
  aim.y = Math.max(0, Math.min(1, y));
  aimVisible = true;
  return true;
}

function updateReticle() {
  reticle.hidden = state.phase !== 'playing' || !aimVisible;
  if (reticle.hidden) return;
  reticle.style.left = `${aim.x * 100}%`;
  reticle.style.top = `${aim.y * 100}%`;
  reticle.classList.toggle('is-on', Boolean(renderer?.pick(state, aim.x, aim.y)));
}

function fire() {
  const hit = renderer?.pick(state, aim.x, aim.y);
  const event = game.fire(hit);
  if (!event) return false;
  renderer?.impact(event);
  audio.shoot(event.type);
  flashLife = reducedMotion.matches ? 0 : .16;
  const point = event.target ? renderer.project(event.target) : aim;
  const popup = document.createElement('div');
  popup.className = event.target ? 'popup' : 'popup miss';
  popup.textContent = event.type === 'miss' ? 'MISS' :
    `${event.type === 'bullseye' ? 'BULLSEYE ' : ''}+${event.points}${event.combo > 1 ? ' · ×' + event.combo : ''}`;
  popup.style.left = `${Math.max(.18, Math.min(.82, point.x)) * 100}%`;
  popup.style.top = `${Math.max(.19, Math.min(.86, point.y)) * 100}%`;
  effects.append(popup);
  popup.addEventListener('animationend', () => popup.remove(), { once: true });
  updateReticle();
  updateHud();
  showPhase();
  return true;
}

function freshRound() {
  accumulator = 0;
  clearAim();
  aim.x = .5;
  aim.y = .52;
  effects.replaceChildren();
  flashLife = 0;
  flash.style.opacity = '0';
  renderer?.reset();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'aim') {
    if (state.phase !== 'playing' || !setAim(action.x, action.y)) return false;
    updateReticle();
    return true;
  }
  if (type === 'fire' || type === 'shoot') {
    if (typeof action === 'object' && (action.x !== undefined || action.y !== undefined) &&
        (state.phase !== 'playing' || !setAim(action.x, action.y))) return false;
    return fire();
  }
  let changed;
  switch (type) {
    case 'start': changed = game.start(); break;
    case 'restart': changed = game.restart(); break;
    case 'next_level': changed = game.next(); break;
    case 'pause': changed = game.pause(); break;
    case 'resume': changed = game.resume(); break;
    case 'select_stage': changed = game.select(action.level - 1); break;
    case 'title': game.title(); changed = true; break;
    default: return false;
  }
  if (!changed) return false;
  if (type === 'pause' || type === 'resume') accumulator = 0;
  else freshRound();
  updateStage();
  updateHud();
  showPhase();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: state.score, level: state.level + 1, tick: state.tick, hits: state.hits,
      shots: state.shots, remaining: state.remaining, combo: state.combo, bullseyes: state.bullseyes,
      bestCombo: state.bestCombo, goal: STAGES[state.level].quota, best: best[state.level]
    };
  },
  sendAction,
  runSelfTests
};

STAGES.forEach((stage, index) => {
  const label = String(index + 1).padStart(2, '0') + '  /  ' + stage.name;
  selector.add(new Option(label, index));
});
selector.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(selector.value) + 1 }));
get('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
get('pause').addEventListener('click', () => sendAction('pause'));
get('retry').addEventListener('click', () => sendAction('restart'));
get('exit').addEventListener('click', () => sendAction('title'));
get('continue').addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'paused') sendAction('resume');
  else if (state.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) sendAction('title');
});
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setEnabled(!muted);
  sound.setAttribute('aria-pressed', String(!muted));
});

function aimAtPointer(event) {
  const rect = canvas.getBoundingClientRect();
  setAim((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  updateReticle();
}

canvas.addEventListener('pointerdown', event => {
  if (state.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
  event.preventDefault();
  audio.unlock();
  activePointer = event.pointerId;
  canvas.setPointerCapture(activePointer);
  aimAtPointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === activePointer) aimAtPointer(event);
});
canvas.addEventListener('pointerup', event => {
  if (event.pointerId !== activePointer) return;
  aimAtPointer(event);
  activePointer = null;
  fire();
});
for (const event of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, ({ pointerId }) => {
    if (pointerId === activePointer) clearAim();
  });
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (state.phase === 'playing' || state.phase === 'paused')) {
    event.preventDefault();
    sendAction(state.phase === 'playing' ? 'pause' : 'resume');
  }
  if (state.phase !== 'playing' || event.target.closest?.('button, select')) return;
  const direction = directions[event.code];
  if (direction) {
    event.preventDefault();
    setAim(aim.x + direction[0] * .025, aim.y + direction[1] * .015);
    updateReticle();
  } else if (event.code === 'Space') {
    event.preventDefault();
    audio.unlock();
    aimVisible = true;
    if (!event.repeat) fire();
  }
});
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

updateStage();
updateHud();
showPhase();
try {
  renderer = createRenderer(canvas);
  renderer.resize();
  new ResizeObserver(renderer.resize).observe(canvas);
} catch {
  const error = get('error');
  error.textContent = 'The 3D range needs WebGL. Enable hardware acceleration or try another browser.';
  error.hidden = false;
  get('play').disabled = true;
}

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.05, (now - previousTime) / 1000);
  previousTime = now;
  if (state.phase === 'playing' || state.phase === 'title') {
    accumulator += dt;
    while (accumulator >= RANGE.fixedStep && (state.phase === 'playing' || state.phase === 'title')) {
      game.update(RANGE.fixedStep);
      accumulator -= RANGE.fixedStep;
    }
  }
  if (renderer && !document.hidden) {
    renderer.render(state, state.phase === 'paused' ? 0 : dt);
    updateReticle();
  }
  if (flashLife) {
    flashLife = Math.max(0, flashLife - dt);
    flash.style.opacity = String(flashLife * 2.4);
  }
  if (state.phase === 'playing' || state.phase !== previousPhase) updateHud();
  showPhase();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
