import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/saira-stencil-one';
import './style.css';
import { Input } from './input';
import { loadAssets } from './render/models';
import { View } from './render/view';
import { Sound } from './sound';
import { loadRules, SCENES, takenCards, type Line, type Progress, type Point, type SceneName, type Sim, type State } from './sim';
import { loadSave, refreshSave, writeSave, type Place, type SavedMatch } from './storage';
import { Hud, onCue, Screens, showCrash, type Settings } from './ui';
import wasmUrl from './zombie.wasm?url';

type Mode = 'menu' | 'playing' | 'choosing' | 'paused' | 'ending' | 'over';

const PHASE_BREAK = 2.4;
/** The match stands still while the soldier falls and the camera goes to them. */
const DEATH_PAUSE = 3.4;
/** Seconds between saves of the match. Closing the page also saves, but a crash doesn't get to. */
const SAVE_EVERY = 1;
/** After a long stall, drop the lost time instead of trying to catch up. */
const MAX_STEPS_PER_FRAME = 5;

const canvas = document.getElementById('game') as HTMLCanvasElement;
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

async function load() {
  Screens.loading();
  const rules = await loadRules(await (await fetch(wasmUrl)).arrayBuffer());
  return { rules, view: new View(canvas, rules.config, await loadAssets(rules.config)) };
}

const { rules, view } = await load().catch((error) => {
  Screens.loadFailed();
  throw error;
});
const { config } = rules;
const hud = new Hud(config);
const save = loadSave();
const sound = new Sound(config, save.volume, save.music, save.speech);
onCue((name, rate, gain) => sound.cue(name, rate, gain));
const input = new Input(canvas, togglePause, pause);

let mode: Mode = 'menu';
let sim: Sim;
/** The state after the last step. */
let state: State;
/** Counts down after a phase is cleared or the player dies. */
let breakLeft = 0;
let accumulator = 0;
/** Choosing where a wall of fire goes, after F. `from` is where the button went down, until it is released. */
let drawing: { from: Point | null } | null = null;
let unsaved = 0;
/** Makes the map of the current phase, and the cards offered before it. */
let seed = 0;
/** The same for the next one, drawn as soon as a phase is cleared. */
let nextSeed = randomSeed();
let lastFrame = performance.now();
/** A phase is ready, but its card was not chosen yet. */
let choosing = false;
/** What the player had when the fight with the boss began. Only killing it makes the rest count. */
let beforeBoss: Progress | null = null;

let interrupted: number | null = null;
if (save.pending && save.pending.hp <= 0) {
  const result = rules.settle(save.pr, save.pending);
  interrupted = result.delta;
  writeSave(save, { pr: result.newPr, pending: null });
}
if (save.pending) continueMatch(save.pending);
else newMatch();
showMenu();
window.addEventListener('resize', () => view.resize());
window.addEventListener('pagehide', () => {
  if (mode !== 'menu' && mode !== 'over') keepPending();
});
requestAnimationFrame(frame);

/** The one the player chose, or any of them. */
function pickScene(): SceneName {
  return save.place === 'random' ? SCENES[Math.floor(Math.random() * SCENES.length)] : save.place;
}

function newMatch(): void {
  sim?.free();
  seed = randomSeed();
  choosing = false;
  sim = rules.newMatch(1, seed, pickScene());
  showPhase();
}

function continueMatch(match: SavedMatch): void {
  seed = match.seed;
  choosing = match.choosing;
  sim = rules.newMatch(match.phase, seed, match.scene, match);
  showPhase();
}

function enterPhase(phase: number): void {
  seed = nextSeed;
  sim.enterPhase(phase, seed);
  showPhase();
  playMatchMusic();
}

function showPhase(): void {
  state = sim.state();
  beforeBoss = state.boss && progress(state);
  view.load(sim, state);
  accumulator = 0;
  drawing = null;
}

/** The next phase waits behind the cards. Without any left to take, it just starts. */
function chooseCard(): void {
  const offer = rules.offer(state.phase, state.cards, seed);
  if (offer.length === 0) return startPhase();
  mode = 'choosing';
  hud.show(false);
  Screens.cards(state.phase, offer, (card) => {
    sim.takeCard(card);
    state = sim.state();
    // The card stays even if the boss wins this try.
    beforeBoss = state.boss && progress(state);
    startPhase();
  });
}

function startPhase(): void {
  choosing = false;
  input.reset();
  mode = 'playing';
  keepPending();
  Screens.hide();
  hud.show(true);
  hud.phase(state);
}

/** Dead in the fight with the boss: the same fight again, with full health and nothing of the last try. */
function retryBoss(from: Progress): void {
  const { phase } = state;
  const { scene } = sim;
  sim.free();
  sim = rules.newMatch(phase, seed, scene, { ...from, hp: config.player.maxHp });
  showPhase();
  input.reset();
  mode = 'playing';
  keepPending();
  hud.phase(state, true);
}

function progress({ hp, bombCooldown, score, kills, rankedKills, phaseKills, medkits, medkitIn, fury, minigunsTaken, minigun, fuel, fuelIn, cards }: Progress): Progress {
  return { hp, bombCooldown, score, kills, rankedKills, phaseKills, medkits, medkitIn, fury, minigunsTaken, minigun, fuel, fuelIn, cards };
}

/** What counts if the match stops now. */
const earned = (): State => (beforeBoss && state.status !== 'cleared' ? { ...state, ...beforeBoss } : state);

function playMatchMusic(): void {
  sound.playMusic(state.boss ? 'boss' : 'match');
}

function keepPending(): void {
  const totals = { ...progress(earned()), scene: sim.scene, phasesCleared: state.phasesCleared };
  // Between phases, the match goes on from the next one.
  const pending =
    state.status === 'cleared'
      ? { ...totals, phase: state.phase + 1, seed: nextSeed, phaseKills: 0, choosing: true }
      : { ...totals, phase: state.phase, seed, choosing };
  unsaved = 0;
  writeSave(save, { pending });
}

function setSetting<Which extends keyof Settings>(which: Which, value: Settings[Which]): void {
  writeSave(save, { [which]: value });
  sound.setVolume(save.volume);
  sound.setMusic(save.music);
  sound.setSpeech(save.speech);
}

function showMenu(): void {
  mode = 'menu';
  hud.show(false);
  sound.playMusic('menu');
  const ended = save.pending && rules.settle(save.pr, save.pending);
  const worth = ended && { delta: ended.delta, rank: rules.rank(ended.newPr) };
  Screens.menu(save, rules.rank(save.pr), worth, interrupted, { play, resume: start, quit: endMatch, choosePlace: (place: Place) => writeSave(save, { place }) }, setSetting);
  interrupted = null;
}

function play(): void {
  newMatch();
  start();
}

/** Goes into the match that is ready, new or saved. */
function start(): void {
  sound.setPaused(false);
  playMatchMusic();
  if (choosing) chooseCard();
  else startPhase();
}

function togglePause(): void {
  if (mode === 'paused') resume();
  else pause();
}

function pause(): void {
  if (mode !== 'playing') return;
  mode = 'paused';
  keepPending();
  input.reset();
  drawing = null;
  sound.setPaused(true);
  Screens.pause(save, !!state.boss && state.status === 'running', takenCards(state.cards), resume, endMatch, setSetting);
}

function resume(): void {
  sound.setPaused(false);
  mode = 'playing';
  input.reset();
  Screens.hide();
}

function endMatch(): void {
  refreshSave(save);
  const before = save.pr;
  const final = earned();
  const result = rules.settle(save.pr, final);
  const record = final.score > save.bestScore;
  writeSave(save, {
    pr: result.newPr,
    bestScore: Math.max(save.bestScore, final.score),
    bestPhase: Math.max(save.bestPhase, state.phase),
    pending: null,
  });
  mode = 'over';
  hud.show(false);
  sound.setPaused(false);
  sound.playMusic('menu');
  Screens.over({ state: final, before, result, record, rankOf: rules.rank }, play, showMenu);
}

/** F, press, drag, release. Returns the finished line, once. */
function drawWall(): Line | null {
  const { press } = input;
  const toggled = input.lightPress;
  input.press = null;
  input.lightPress = false;
  if (toggled) {
    if (!drawing && state.fuel === 0) hud.noFuel();
    drawing = drawing || state.fuel === 0 ? null : { from: null };
  } else if (press && drawing) drawing.from = view.pick(press.x, press.y, 0);
  // The hands are busy with the bandage.
  if (state.status !== 'running' || state.healing > 0) drawing = null;
  if (!drawing?.from || input.firing) return null;
  const line = { from: drawing.from, to: view.pick(input.mouse.x, input.mouse.y, 0) };
  const long = Math.hypot(line.to.x - line.from.x, line.to.z - line.from.z) >= config.wall.shortest;
  // Too short is taken as a slip: the player draws again.
  drawing = long ? null : { from: null };
  return long ? line : null;
}

function step(): void {
  const move = input.move();
  const aim = view.pick(input.mouse.x, input.mouse.y, config.gunHeight);
  const bomb = input.bombClick && view.pick(input.bombClick.x, input.bombClick.y, 0);
  input.bombClick = null;
  const heal = input.healPress;
  input.healPress = false;
  const light = drawWall();
  const wasRunning = state.status === 'running';
  sim.step({ moveX: move.x, moveZ: move.z, aimX: aim.x, aimZ: aim.z, firing: input.firing && !drawing, bomb, heal, light, camera: view.focus });
  state = sim.state();

  if (wasRunning && state.status === 'cleared') {
    nextSeed = randomSeed();
    keepPending();
    breakLeft = PHASE_BREAK;
    hud.banner(state.boss ? 'Chefão derrotado' : `Fase ${state.phase} concluída`, PHASE_BREAK * 1000 - 300);
  } else if (wasRunning && state.status === 'dead') {
    mode = 'ending';
    keepPending();
    breakLeft = DEATH_PAUSE;
    hud.banner('Você morreu', DEATH_PAUSE * 1000 + 500, 'dead');
  } else if (!wasRunning) {
    breakLeft -= config.step;
  }
}

function frame(now: number): void {
  try {
    advance(now);
  } catch (error) {
    console.error(error);
    showCrash();
    return;
  }
  requestAnimationFrame(frame);
}

function advance(now: number): void {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  const moving = mode === 'playing' || mode === 'ending';
  const scoreBefore = state.score;
  if (mode === 'ending') {
    breakLeft -= dt;
    if (breakLeft <= 0) {
      if (beforeBoss) retryBoss(beforeBoss);
      else endMatch();
    }
  } else if (mode === 'playing') {
    accumulator = Math.min(accumulator + dt, config.step * MAX_STEPS_PER_FRAME);
    while (accumulator >= config.step && state.status !== 'dead') {
      step();
      accumulator -= config.step;
    }
    if (state.status === 'cleared' && breakLeft <= 0) {
      choosing = true;
      enterPhase(state.phase + 1);
      keepPending();
      chooseCard();
    }
  }
  unsaved += dt;
  if (mode === 'playing' && unsaved >= SAVE_EVERY) keepPending();
  // While a card is chosen, what the new phase has to say waits. Its boss would roar to nobody.
  const events = mode === 'choosing' ? [] : sim.takeEvents();
  if (events.some((e) => e.type === 'hurt')) hud.hurt();
  if (state.status !== 'running') drawing = null;
  const cursor = drawing && view.pick(input.mouse.x, input.mouse.y, 0);
  view.sketch = drawing && cursor && { from: drawing.from ?? cursor, to: cursor };
  // Dead, the scene stays on the last step.
  view.render(sim, state, events, state.status === 'dead' ? 1 : accumulator / config.step, moving ? dt : 0);
  if (moving) sound.update(sim, state, events, dt, (x, z) => view.surfaceAt(x, z));
  if (!moving) return;
  hud.drawing(!!drawing);
  const aim = state.healing > 0 ? 'heal' : drawing ? 'light' : input.firing ? 'fire' : 'ready';
  if (canvas.dataset.aim !== aim) canvas.dataset.aim = aim;
  for (const e of events) if (e.type === 'pickup' || e.type === 'heal') hud.medkit(e.type, view.project(e.x, e.z));
    else if (e.type === 'fuel') hud.fuelTaken(view.project(e.x, e.z));
    else if (e.type === 'mended') hud.mended(e.life, view.project(e.x, e.z));
    else if (e.type === 'landed') hud.banner('Metralhadora liberada', 1500, 'prize');
  const kill = events.filter((e) => e.type === 'kill').pop();
  if (kill && state.score > scoreBefore) hud.pop(view.project(kill.x, kill.z), state.score - scoreBefore);
  hud.update(state, sim.medkits(), sim.minigun(), sim.fuel(), (x, z) => view.project(x, z));
}

if (import.meta.env.DEV) {
  // Used from the console to test late phases: __game.jump(12)
  (window as any).__game = {
    get sim() {
      return sim;
    },
    get state() {
      return state;
    },
    get mode() {
      return mode;
    },
    view,
    sound,
    jump(phase: number) {
      nextSeed = randomSeed();
      enterPhase(phase);
    },
  };
}
