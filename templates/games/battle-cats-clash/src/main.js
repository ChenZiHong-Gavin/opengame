import { CANNON, CATS, MODES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { drawFighter, Renderer } from './renderer.js';
import { BattlefieldAudio } from './audio.js';

const game = new Game();

let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.phase),
  getStats: () => ({ ...(game.stats()), tick: ++__omTick }),
  sendAction: action => dispatch(action),
  runSelfTests,
};

const $ = id => document.getElementById(id);
const title = $('title-screen');
const status = $('battle-status');
const modal = $('modal');
const mute = $('mute');
const pause = $('pause');
const roster = $('roster');
const wallet = $('wallet');
const cannon = $('cannon');
const result = $('result-primary');
const location = $('selected-location');
const tip = $('battle-tip');
const previous = $('previous-stage');
const following = $('following-stage');
let tipUntil = 0;
let tipText = '';
let shownPhase = '';
let resultAction = '';
let muted = false;
try { muted = localStorage.getItem('battle-cats-clash-muted') === 'true'; } catch { /* Storage can be blocked inside an embed. */ }

const audio = new BattlefieldAudio(muted);
const renderer = new Renderer($('battlefield'));
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const stageText = level => String(level + 1).padStart(2, '0');
const cardColors = [
  ['#ffd98c', '#987049'], ['#bdc6ff', '#65689c'], ['#d8b5f2', '#80588f'],
  ['#bfeab6', '#587c63'], ['#f9ad96', '#a46660'],
];

const cards = CATS.map((cat, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'unit-card';
  button.title = cat.role + ' · ' + cat.cost + ' energy';
  button.setAttribute('aria-label', 'Deploy ' + cat.name + ' for ' + cat.cost + ' energy');
  button.style.setProperty('--card-color', cardColors[index][0]);
  button.style.setProperty('--card-shadow', cardColors[index][1]);
  const key = document.createElement('span');
  key.className = 'unit-key';
  key.textContent = index + 1;
  key.setAttribute('aria-hidden', 'true');
  const portrait = document.createElement('canvas');
  portrait.className = 'portrait';
  portrait.setAttribute('aria-hidden', 'true');
  const name = document.createElement('span');
  name.className = 'unit-name';
  name.textContent = cat.label;
  const cost = document.createElement('span');
  cost.className = 'cost';
  cost.textContent = cat.cost;
  const cooldown = document.createElement('i');
  cooldown.className = 'cooldown';
  cooldown.setAttribute('aria-hidden', 'true');
  button.append(key, portrait, name, cost, cooldown);
  button.addEventListener('click', () => dispatch({ type: 'deploy', unit: index }));
  roster.append(button);
  return { button, portrait, cooldown };
});

const modes = MODES.map(mode => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = mode.name;
  button.title = mode.id === 'rush' ? 'Quicker waves and faster energy income' : 'Standard enemy waves';
  button.addEventListener('click', () => dispatch({ type: 'select_mode', mode: mode.id }));
  $('modes').append(button);
  return button;
});

const ui = Object.fromEntries([
  'energy', 'capacity', 'energy-meter', 'wallet-status', 'cannon-status', 'charge-fill',
  'home-hp', 'home-health', 'rival-hp', 'rival-health', 'stage-number', 'battle-location',
  'selected-stage', 'result-kicker', 'result-heading', 'result-detail', 'restart',
].map(id => [id, $(id)]));

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function meter(element, progress) {
  element.style.transform = 'scaleX(' + progress + ')';
}

function syncHud() {
  const active = game.phase === 'playing';
  const isTitle = game.phase === 'title';
  const [home, rival] = game.bases;
  const charge = game.charge / CANNON.recharge;
  setText(ui.energy, Math.floor(game.energy));
  setText(ui.capacity, '/ ' + game.capacity);
  meter(ui['energy-meter'], game.energy / game.capacity);
  setText(ui['wallet-status'], game.upgradeCost === undefined ? 'Max level' : 'Lv. ' + (game.wallet + 1) + ' · ' + game.upgradeCost);
  wallet.disabled = !active || game.upgradeCost === undefined || game.energy < game.upgradeCost;
  setText(ui['cannon-status'], charge >= 1 ? 'Ready to fire' : Math.floor(charge * 100) + '% charged');
  cannon.disabled = !active || charge < 1;
  cannon.classList.toggle('ready', active && charge >= 1);
  meter(ui['charge-fill'], charge);
  const atLimit = game.units.filter(unit => unit.side === 0).length >= 30;
  for (const [index, card] of cards.entries()) {
    card.button.disabled = !active || game.energy < CATS[index].cost || game.cooldowns[index] > 0 || atLimit;
    meter(card.cooldown, game.cooldowns[index] / CATS[index].cooldown);
  }
  if (!isTitle) {
    setText(ui['home-hp'], home.hp);
    setText(ui['rival-hp'], rival.hp);
    meter(ui['home-health'], home.hp / home.maxHp);
    meter(ui['rival-health'], rival.hp / rival.maxHp);
  }
  tip.hidden = !active || !tipText || game.time >= tipUntil;
  setText(tip, tipText);
}

function syncStage() {
  const number = 'STAGE ' + stageText(game.level);
  setText(ui['selected-stage'], number + ' / ' + STAGES.length);
  setText(location, game.stage.name);
  setText(ui['stage-number'], number);
  setText(ui['battle-location'], game.stage.name);
  previous.disabled = game.level === 0;
  following.disabled = game.level === STAGES.length - 1;
  modes.forEach((button, index) => button.setAttribute('aria-pressed', String(index === game.mode)));
}

function syncPhase() {
  const phase = game.phase;
  if (phase === shownPhase) return;
  const old = shownPhase;
  shownPhase = phase;
  const inBattle = phase === 'playing';
  const onTitle = phase === 'title';
  title.hidden = !onTitle;
  $('field-caption').hidden = !onTitle;
  status.hidden = onTitle;
  pause.hidden = !inBattle;
  modal.hidden = inBattle || onTitle;
  if (modal.hidden) {
    if (onTitle && old) $('play').focus({ preventScroll: true });
    if (inBattle && old === 'paused') pause.focus({ preventScroll: true });
    return;
  }
  const finalStage = game.level === STAGES.length - 1;
  const won = phase === 'victory';
  const paused = phase === 'paused';
  setText(ui['result-kicker'], 'Stage ' + stageText(game.level) + ' · ' + game.stage.name);
  setText(ui['result-heading'], paused ? 'Battle paused' : won ? (finalStage ? 'Campaign cleared!' : 'Stage cleared!') : 'Fortress fallen');
  setText(ui['result-detail'], paused ? 'Your squad is holding position.' : (won ? 'Rival keep toppled' : 'The rival pack reached your keep') + ' · ' + game.score + ' points');
  setText(result, paused ? 'Resume' : won ? (finalStage ? 'Stage select' : 'Next stage') : 'Try again');
  resultAction = paused ? 'resume' : won ? (finalStage ? 'title' : 'next_level') : 'restart';
  ui.restart.hidden = resultAction === 'restart';
  $('return-title').hidden = resultAction === 'title';
  result.focus({ preventScroll: true });
}

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (type === 'mute' || type === 'toggle_mute') {
    muted = !muted;
    audio.mute(muted);
    updateMute();
    try { localStorage.setItem('battle-cats-clash-muted', String(muted)); } catch { /* Optional preference. */ }
    return true;
  }
  const accepted = game.action(action);
  if (accepted) {
    if (['start', 'restart', 'next_level'].includes(type)) {
      tipText = game.level === 0 ? 'Deploy a cat to get your squad moving.' : '';
      tipUntil = 5;
      renderer.clear();
    }
    if (['deploy', 'summon'].includes(type) || CATS.some(cat => type === cat.id || type === 'deploy_' + cat.id)) tipText = '';
    drainEffects();
    syncStage();
    syncPhase();
    syncHud();
  }
  return accepted;
}

function drainEffects() {
  if (!game.effects.length) return;
  const events = game.effects.splice(0);
  renderer.receive(events);
  audio.play(events);
}

function updateMute() {
  setText(mute, muted ? 'Sound off' : 'Sound on');
  mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  mute.setAttribute('aria-pressed', String(muted));
}

function resize() {
  renderer.resize();
  const ratio = renderer.ratio;
  for (const [index, { portrait }] of cards.entries()) {
    const { width, height } = portrait.getBoundingClientRect();
    portrait.width = Math.max(1, Math.round(width * ratio));
    portrait.height = Math.max(1, Math.round(height * ratio));
    const context = portrait.getContext('2d');
    context.scale(ratio, ratio);
    const scale = Math.min(width / 56, height / 50);
    context.fillStyle = '#ffffff65';
    context.beginPath();
    context.ellipse(width / 2, height * .60, Math.min(width * .34, 24), height * .34, 0, 0, Math.PI * 2);
    context.fill();
    drawFighter(context, CATS[index].id, width / 2, height - 1, scale, { portrait: true });
  }
}
new ResizeObserver(resize).observe($('battlefield'));
new ResizeObserver(resize).observe(roster);

$('play').addEventListener('click', () => dispatch('start'));
pause.addEventListener('click', () => dispatch('pause'));
mute.addEventListener('click', () => dispatch('mute'));
wallet.addEventListener('click', () => dispatch('upgrade_wallet'));
cannon.addEventListener('click', () => dispatch('fire_cannon'));
result.addEventListener('click', () => dispatch(resultAction));
ui.restart.addEventListener('click', () => dispatch('restart'));
$('return-title').addEventListener('click', () => dispatch('title'));
previous.addEventListener('click', () => dispatch({ type: 'select_stage', level: game.level }));
following.addEventListener('click', () => dispatch({ type: 'select_stage', level: game.level + 2 }));

document.addEventListener('pointerdown', () => audio.wake(), { capture: true });
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  audio.wake();
  if (event.key === 'Tab' && !modal.hidden) {
    const controls = [...modal.querySelectorAll('button:not([hidden])')];
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0]).focus();
    }
    return;
  }
  let action;
  if (/^[1-5]$/.test(event.key)) action = { type: 'deploy', unit: Number(event.key) - 1 };
  if (event.key.toLowerCase() === 'w') action = 'upgrade_wallet';
  if (event.key === ' ' && document.activeElement?.tagName !== 'BUTTON') action = 'fire_cannon';
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') action = game.phase === 'paused' ? 'resume' : 'pause';
  if (action && dispatch(action)) event.preventDefault();
});

let last = performance.now();
function frame(now) {
  const dt = Math.min(.034, Math.max(0, (now - last) / 1000));
  last = now;
  game.step(dt);
  drainEffects();
  syncPhase();
  syncHud();
  if (reducedMotion.matches) renderer.shake = 0;
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
updateMute();
syncStage();
syncPhase();
syncHud();
resize();
requestAnimationFrame(frame);
