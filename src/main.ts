import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import { Input } from './input';
import { loadAssets } from './render/models';
import { View } from './render/view';
import { loadRules, type Sim, type State } from './sim';
import { loadSave, writeSave } from './storage';
import { Hud, Screens, showCrash } from './ui';
import wasmUrl from './zombie.wasm?url';

type Mode = 'menu' | 'playing' | 'paused' | 'ending' | 'over';

const PHASE_BREAK = 2.4;
const DEATH_PAUSE = 1.6;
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
const input = new Input(canvas, togglePause, pause);

let mode: Mode = 'menu';
let sim: Sim;
/** The state after the last step. */
let state: State;
/** Counts down after a phase is cleared or the player dies. */
let breakLeft = 0;
let accumulator = 0;
let lastFrame = performance.now();

let interrupted: number | null = null;
if (save.pending) {
  const result = rules.settle(save.pr, save.pending.phasesCleared, save.pending.rankedKills);
  interrupted = result.delta;
  save.pr = result.newPr;
  save.pending = null;
  writeSave(save);
}
newMatch();
showMenu();
window.addEventListener('resize', () => view.resize());
window.addEventListener('pagehide', () => {
  if (mode === 'playing' || mode === 'paused' || mode === 'ending') keepPending();
});
requestAnimationFrame(frame);

function newMatch(): void {
  sim?.free();
  sim = rules.newMatch(1, randomSeed());
  showPhase();
}

function enterPhase(phase: number): void {
  sim.enterPhase(phase, randomSeed());
  showPhase();
}

function showPhase(): void {
  state = sim.state();
  view.load(state, sim.blocks());
  accumulator = 0;
}

function keepPending(): void {
  save.pending = { phasesCleared: state.phasesCleared, rankedKills: state.rankedKills };
  writeSave(save);
}

function showMenu(): void {
  mode = 'menu';
  hud.show(false);
  Screens.menu(save, rules.rank(save.pr), interrupted, play);
  interrupted = null;
}

function play(): void {
  newMatch();
  input.reset();
  mode = 'playing';
  keepPending();
  Screens.hide();
  hud.show(true);
  hud.banner('Fase 1', 1400);
}

function togglePause(): void {
  if (mode === 'paused') resume();
  else pause();
}

function pause(): void {
  if (mode !== 'playing') return;
  mode = 'paused';
  input.reset();
  Screens.pause(resume, endMatch);
}

function resume(): void {
  mode = 'playing';
  input.reset();
  Screens.hide();
}

function endMatch(): void {
  const before = rules.rank(save.pr);
  const result = rules.settle(save.pr, state.phasesCleared, state.rankedKills);
  const record = state.score > save.bestScore;
  save.pr = result.newPr;
  save.bestScore = Math.max(save.bestScore, state.score);
  save.bestPhase = Math.max(save.bestPhase, state.phase);
  save.pending = null;
  writeSave(save);
  mode = 'over';
  hud.show(false);
  Screens.over(state, before, rules.rank(save.pr), result, record, play, showMenu);
}

function step(): void {
  const move = input.move();
  const aim = view.pick(input.mouse.x, input.mouse.y, config.gunHeight);
  const bomb = input.bombClick && view.pick(input.bombClick.x, input.bombClick.y, 0);
  input.bombClick = null;
  const wasRunning = state.status === 'running';
  sim.step({ moveX: move.x, moveZ: move.z, aimX: aim.x, aimZ: aim.z, firing: input.firing, bomb });
  state = sim.state();

  if (wasRunning && state.status === 'cleared') {
    keepPending();
    breakLeft = PHASE_BREAK;
    hud.banner(`Fase ${state.phase} concluída`, PHASE_BREAK * 1000 - 300);
  } else if (wasRunning && state.status === 'dead') {
    mode = 'ending';
    breakLeft = DEATH_PAUSE;
    hud.banner('Você morreu', DEATH_PAUSE * 1000);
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
  if (moving) {
    accumulator = Math.min(accumulator + dt, config.step * MAX_STEPS_PER_FRAME);
    while (accumulator >= config.step) {
      step();
      accumulator -= config.step;
    }
    if (state.status !== 'running' && breakLeft <= 0) {
      if (state.status === 'dead') endMatch();
      else {
        enterPhase(state.phase + 1);
        hud.banner(`Fase ${state.phase}`, 1400);
      }
    }
  }
  const events = sim.takeEvents();
  if (events.some((e) => e.type === 'hurt')) hud.hurt();
  view.render(sim, state, events, accumulator / config.step, moving ? dt : 0);
  if (moving) hud.update(state, (x, z) => view.project(x, z));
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
    jump: enterPhase,
  };
}
