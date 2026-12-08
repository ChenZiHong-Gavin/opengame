import { ITEMS, RUN, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { ForestAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const canvas = byId('trail');
const game = new Game();
const audio = new ForestAudio();
const renderer = new Renderer(canvas);
const storageKey = 'bear-dash-runner-v2';
const scoreFormat = new Intl.NumberFormat('en-US');
const effects = Object.keys(game.boosts).map(key => {
  const node = document.createElement('span');
  node.style.color = ITEMS[key].color;
  node.hidden = true;
  byId('boosts').append(node);
  return { key, node };
});
const heartSlots = Array.from({ length: RUN.health }, () => document.createElement('i'));
byId('hearts').replaceChildren(...heartSlots);

try {
  const saved = JSON.parse(localStorage.getItem(storageKey));
  game.best = Number.isFinite(saved?.best) ? Math.max(0, saved.best) : 0;
  audio.muted = Boolean(saved?.muted);
} catch {
  // Settings remain usable in sandboxed previews without storage.
}

function saveSettings() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ best: game.best, muted: audio.muted }));
  } catch {
    // The session still keeps its best score and sound preference.
  }
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function syncSelection() {
  const stageCount = String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length;
  setText(byId('stage-count'), game.endless ? 'SURVIVAL RUN' : stageCount);
  setText(byId('stage-name'), game.stage.name);
  byId('stages').setAttribute('aria-pressed', String(!game.endless));
  byId('endless').setAttribute('aria-pressed', String(game.endless));
  byId('prev').disabled = game.endless;
  byId('next').disabled = game.endless;
}

function syncAudio() {
  const mute = byId('mute');
  mute.setAttribute('aria-pressed', String(audio.muted));
  const label = audio.muted ? 'Unmute sound' : 'Mute sound';
  mute.setAttribute('aria-label', label);
  mute.title = label + ' (M)';
}

function syncHud() {
  const stats = game.stats();
  setText(byId('score'), scoreFormat.format(stats.score));
  setText(byId('run-name'), game.stage.name);
  byId('hearts').setAttribute('aria-label', stats.health + ' of ' + RUN.health + ' hearts');
  heartSlots.forEach((heart, index) => heart.classList.toggle('empty', index >= stats.health));
  const progress = byId('progress');
  progress.hidden = game.endless;
  progress.firstElementChild.style.transform = 'scaleX(' + stats.progress + ')';
  progress.setAttribute('aria-valuenow', String(Math.floor(stats.progress * 100)));
  for (const { key, node } of effects) {
    const time = Math.ceil(game.boosts[key]);
    node.hidden = !time;
    if (time) setText(node, ITEMS[key].label + ' · ' + time + 's');
  }
  byId('boosts').hidden = effects.every(({ node }) => node.hidden);
  byId('tip').hidden = game.state !== 'playing' || game.time > 7;
}

let previousState;
let gesture;

function syncState() {
  if (previousState === game.state) return;
  const hadButtonFocus = document.activeElement instanceof HTMLButtonElement;
  previousState = game.state;
  const title = game.state === 'title';
  const playing = game.state === 'playing';
  const paused = game.state === 'paused';
  const victory = game.state === 'victory';
  byId('title').hidden = !title;
  byId('hud').hidden = title;
  byId('pause').hidden = !playing;
  byId('overlay').hidden = title || playing;
  if (title || playing) {
    if (hadButtonFocus && title) byId('play').focus({ preventScroll: true });
    return;
  }
  gesture = undefined;
  if (!paused) saveSettings();
  const stats = game.stats();
  setText(byId('overlay-title'), paused ? 'Taking a breather?' : victory ? 'Trail cleared!' : 'Run over');
  setText(byId('overlay-detail'), paused ? 'Pick up right where you left off.'
    : victory ? game.stage.name + ' complete' : 'Ready for another honey haul?');
  setText(byId('result-score'), scoreFormat.format(stats.score));
  setText(byId('result-best'), scoreFormat.format(stats.best));
  setText(byId('result-jars'), String(stats.jars));
  byId('results').hidden = paused;
  byId('retry').hidden = !paused && !victory;
  setText(byId('continue'), paused ? 'Resume' : victory ? (game.level === STAGES.length - 1 ? 'Play Endless' : 'Next stage') : 'Try again');
  byId('continue').focus({ preventScroll: true });
}

function sendAction(action) {
  if (action === 'mute') {
    audio.setMuted(!audio.muted);
    syncAudio();
    saveSettings();
    return true;
  }
  if (action === 'start' || action === 'restart' || action === 'resume' || action === 'next_level') {
    audio.unlock();
    gesture = undefined;
  }
  const accepted = game.action(action);
  if (accepted) {
    syncSelection();
    syncState();
    syncHud();
  }
  return accepted;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = Object.freeze({
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction,
  runSelfTests,
});

function select(level, endless) {
  game.select((level + STAGES.length) % STAGES.length, endless);
  syncSelection();
}

byId('stages').addEventListener('click', () => select(game.level, false));
byId('endless').addEventListener('click', () => select(game.level, true));
byId('prev').addEventListener('click', () => select(game.level - 1, false));
byId('next').addEventListener('click', () => select(game.level + 1, false));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('mute').addEventListener('click', () => sendAction('mute'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('home').addEventListener('click', () => sendAction('title'));
byId('continue').addEventListener('click', () => sendAction(
  game.state === 'paused' ? 'resume' : game.state === 'victory' ? 'next_level' : 'restart'));

window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if ((key === ' ' || key === 'enter') && event.target instanceof HTMLButtonElement) return;
  const action = [' ', 'arrowup', 'w'].includes(key) ? 'jump'
    : ['arrowdown', 's'].includes(key) ? 'drop'
      : ['escape', 'p'].includes(key) ? (game.state === 'paused' ? 'resume' : 'pause')
        : key === 'm' ? 'mute' : null;
  if (!action) return;
  event.preventDefault();
  if (!event.repeat) sendAction(action);
});

canvas.addEventListener('pointerdown', event => {
  if (game.state !== 'playing' || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, y: event.clientY, x: event.clientX, time: performance.now(), acted: false };
});

function detectSwipe(event) {
  if (gesture?.id !== event.pointerId || gesture.acted) return;
  const dx = Math.abs(event.clientX - gesture.x);
  const dy = event.clientY - gesture.y;
  if (dy >= 16 && dy > dx * 0.75) {
    gesture.acted = true;
    sendAction('drop');
  }
}

canvas.addEventListener('pointermove', detectSwipe);
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  detectSwipe(event);
  if (!gesture.acted) sendAction('jump');
  gesture = undefined;
});
canvas.addEventListener('lostpointercapture', event => {
  if (gesture?.id === event.pointerId) gesture = undefined;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

const resizeObserver = new ResizeObserver(() => renderer.resize());
resizeObserver.observe(canvas);
renderer.resize();
syncSelection();
syncAudio();
syncState();

let lastTime = performance.now();
let accumulator = 0;
let hudTime = 0;
const stepSize = 1 / 120;

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (gesture && !gesture.acted && now - gesture.time >= 185) {
    gesture.acted = true;
    sendAction('drop');
  }
  if (game.state === 'playing') {
    accumulator += dt;
    while (accumulator >= stepSize && game.state === 'playing') {
      game.step(stepSize);
      accumulator -= stepSize;
    }
  } else {
    accumulator = 0;
  }

  for (const event of game.events.splice(0)) {
    renderer.effects(event);
    audio.play(event.kind);
  }
  if (game.state !== 'paused') renderer.advance(dt);
  audio.tick(game.state === 'playing', game.boosts.rush > 0);
  syncState();
  if (game.state !== 'title' && now - hudTime >= 70) {
    syncHud();
    hudTime = now;
  }
  renderer.draw(game, canvas.clientWidth < 620);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
