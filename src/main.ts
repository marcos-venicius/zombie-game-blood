import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/saira-stencil-one';
import './style.css';
import { Input } from './input';
import { loadAssets } from './render/models';
import { EYES, View } from './render/view';
import { Sound } from './sound';
import { loadRules, SCENES, takenCards, type Line, type Progress, type Point, type SceneName, type Sim, type State } from './sim';
import { loadSave, refreshSave, writeSave, type Place, type SavedMatch, type Sight } from './storage';
import { Notebook } from './notebook';
import { Hud, onCue, Screens, showCrash, type Settings } from './ui';
import wasmUrl from './zombie.wasm?url';

type Mode = 'menu' | 'playing' | 'choosing' | 'targeting' | 'paused' | 'ending' | 'over';

const PHASE_BREAK = 2.4;
/** The match stands still while the soldier falls and the camera goes to them. */
const DEATH_PAUSE = 3.4;
/** Seconds between saves of the match. Closing the page also saves, but a crash doesn't get to. */
const SAVE_EVERY = 1;
/** After a long stall, drop the lost time instead of trying to catch up. */
const MAX_STEPS_PER_FRAME = 5;
/** In first person: how much a pixel of the mouse turns the eyes, at the slowest and at the fastest, and how far up and down they go. */
const TURN = [0.0007, 0.0045];
const PITCH = 1.25;
/** Help with the aim while shooting in first person: how fast it goes to the target, at most how many radians per second, and where it points, as a share of their height. */
const HELP = { pull: 9, fastest: 1.7, at: 0.68 };
/** In first person, how far ahead the wall of fire goes, and how many meters each pixel of the mouse adds to it. */
const FIRE_AHEAD = 5;
const FIRE_PER_PIXEL = 0.02;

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
view.attached = save.cameraAttached;
const sound = new Sound(config, save.volume, save.music, save.speech);
onCue((name, rate, gain) => sound.cue(name, rate, gain));
const input = new Input(canvas, escape, pause, () => notebook.close());
const notebook = new Notebook(config, () => sound.cue('tick', 1.3, 1.2));

let mode: Mode = 'menu';
let sim: Sim;
/** The state after the last step. */
let state: State;
/** Counts down after a phase is cleared or the player dies. */
let breakLeft = 0;
let accumulator = 0;
/** Choosing where a wall of fire goes, after F. `from` is where the button went down, until it is released. */
let drawing: { from: Point | null } | null = null;
/** The same in first person, where only its width is chosen. `pulled` is how far the mouse went with the button down, in pixels. */
let fire: { pulled: number | null } | null = null;
/** Who the aim is being helped towards, so it doesn't jump between two. */
let target = 0;
/** How the match is seen. */
let sight: Sight = 'above';
/** Where the bomb was called on the notebook, until the next step. */
let called: Point | null = null;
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
  sight = save.sight;
  choosing = false;
  sim = rules.newMatch(1, seed, pickScene());
  showPhase();
}

function continueMatch(match: SavedMatch): void {
  seed = match.seed;
  sight = match.sight;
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
  view.load(sim, state, sight === 'eyes', seed);
  hud.eyes = sight === 'eyes';
  accumulator = 0;
  drawing = fire = called = null;
}

/** The next phase waits behind the cards. Without any left to take, it just starts. */
function chooseCard(): void {
  const offer = rules.offer(state.phase, state.cards, seed);
  if (offer.length === 0) return startPhase();
  mode = 'choosing';
  input.free();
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
  takeMouse();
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
  takeMouse();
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
  const totals = { ...progress(earned()), scene: sim.scene, sight, phasesCleared: state.phasesCleared };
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
  view.attached = save.cameraAttached;
}

function showMenu(): void {
  mode = 'menu';
  hud.show(false);
  sound.playMusic('menu');
  const ended = save.pending && rules.settle(save.pr, save.pending);
  const worth = ended && { delta: ended.delta, rank: rules.rank(ended.newPr) };
  Screens.menu(save, rules.rank(save.pr), worth, interrupted, { play, resume: start, quit: endMatch, choosePlace: (place: Place) => writeSave(save, { place }), chooseSight: (chosen: Sight) => writeSave(save, { sight: chosen }) }, setSetting);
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

/** In first person the game needs the mouse for itself. */
function takeMouse(): void {
  if (sight === 'eyes') input.grab();
}

function escape(): void {
  if (mode === 'targeting') notebook.close();
  else if (mode === 'paused') resume();
  else pause();
}

function pause(): void {
  if (mode !== 'playing') return;
  mode = 'paused';
  input.free();
  keepPending();
  input.reset();
  drawing = fire = null;
  sound.setPaused(true);
  Screens.pause(save, !!state.boss && state.status === 'running', takenCards(state.cards), resume, endMatch, setSetting);
}

function resume(): void {
  sound.setPaused(false);
  mode = 'playing';
  input.reset();
  takeMouse();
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
  input.free();
  hud.show(false);
  sound.setPaused(false);
  sound.playMusic('menu');
  Screens.over({ state: final, before, result, record, rankOf: rules.rank }, play, showMenu);
}

/** In first person, the right button calls the bomb: the match stops until a place is chosen on the notebook. */
function openNotebook(): void {
  if (state.status !== 'running' || state.healing > 0) return;
  if (state.bombCooldown > 0) return hud.noBomb();
  mode = 'targeting';
  input.reset();
  input.free();
  sound.setPaused(true);
  hud.targeting(true);
  sound.cue('click');
  notebook.show(sim, state, view.look!.yaw, (at) => {
    // Only a chosen place spends the bomb.
    called = at;
    mode = 'playing';
    sound.setPaused(false);
    sound.cue('click', at ? 0.8 : 1.2);
    hud.targeting(false);
    input.reset();
    takeMouse();
  });
}

/** The wall of fire in first person: always across the way the soldier looks. */
function wallAhead(width: number): Line {
  const { yaw } = view.look!;
  const { player } = state;
  const [x, z] = [player.x + Math.sin(yaw) * FIRE_AHEAD, player.z + Math.cos(yaw) * FIRE_AHEAD];
  const [dx, dz] = [(-Math.cos(yaw) * width) / 2, (Math.sin(yaw) * width) / 2];
  return { from: { x: x - dx, z: z - dz }, to: { x: x + dx, z: z + dz } };
}

const fireWidth = (pulled: number) => Math.min(config.wall.longest, Math.abs(pulled) * FIRE_PER_PIXEL);

/** Turns the eyes. With the fire ready and the right button down, the mouse opens the wall instead. */
function lookAround(dt: number): void {
  const moved = input.takeMove();
  if (!view.look) return;
  if (fire && input.dragging) {
    fire.pulled = (fire.pulled ?? 0) + moved.x;
    return;
  }
  const speed = TURN[0] + (TURN[1] - TURN[0]) * save.turning;
  const turned = -moved.x * speed;
  view.look.yaw += turned;
  view.look.pitch = Math.max(-PITCH, Math.min(PITCH, view.look.pitch - moved.y * speed));
  helpAim(view.look, turned, dt);
}

/** While shooting, leads the eyes softly to the zombie near the aim. The mouse always wins. */
function helpAim(look: { yaw: number; pitch: number }, turned: number, dt: number): void {
  const shooting = input.firing && state.status === 'running' && state.healing === 0;
  const aimed = shooting ? sim.aimed(look.yaw, target) : null;
  target = aimed?.id ?? 0;
  if (!aimed) return;
  const { radius, height } = config.zombies[aimed.kind];
  const [dx, dz] = [aimed.x - state.player.x, aimed.z - state.player.z];
  const far = Math.hypot(dx, dz);
  // Anywhere in the middle of the body is good enough, so it never feels stuck to it.
  const loose = (off: number, room: number) => Math.sign(off) * Math.max(0, Math.abs(off) - room);
  const off = Math.atan2(dx, dz) - look.yaw;
  const aside = loose(Math.atan2(Math.sin(off), Math.cos(off)), Math.atan2(radius * 0.3, far));
  const above = loose(Math.atan2(height * HELP.at - EYES, far) - look.pitch, Math.atan2(height * 0.12, far));
  const share = 1 - Math.exp(-dt * HELP.pull);
  const most = HELP.fastest * dt;
  const pull = (by: number) => Math.max(-most, Math.min(most, by * share));
  // Turning away from the target is a wish to leave it.
  look.yaw += pull(aside) * (turned * aside < 0 ? 0.15 : 1);
  look.pitch += pull(above);
}

/** F, hold the right button, drag to either side, release. Returns the finished line, once. */
function openFire(): Line | null {
  const toggled = input.lightPress;
  input.lightPress = false;
  if (toggled) {
    if (!fire && state.fuel === 0) hud.noFuel();
    fire = fire || state.fuel === 0 ? null : { pulled: null };
  }
  if (state.status !== 'running' || state.healing > 0) fire = null;
  if (!fire) return null;
  // This click belongs to the fire, not to the bomb.
  input.bombClick = null;
  if (input.dragging || fire.pulled === null) return null;
  const width = fireWidth(fire.pulled);
  const wide = width >= config.wall.shortest;
  // Too short is taken as a slip, and it stays ready.
  fire = wide ? null : { pulled: null };
  return wide ? wallAhead(width) : null;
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
  const { look } = view;
  const light = look ? openFire() : drawWall();
  const move = input.move();
  let aim = look ? state.player : view.pick(input.mouse.x, input.mouse.y, config.gunHeight);
  const bomb = look ? called : input.bombClick && view.pick(input.bombClick.x, input.bombClick.y, 0);
  called = null;
  if (look) {
    const [sin, cos] = [Math.sin(look.yaw), Math.cos(look.yaw)];
    aim = { x: aim.x + sin * 10, z: aim.z + cos * 10 };
    // W is ahead and D is to the right of the eyes.
    Object.assign(move, { x: -move.z * sin - move.x * cos, z: -move.z * cos + move.x * sin });
  } else input.bombClick = null;
  const heal = input.healPress;
  input.healPress = false;
  const wasRunning = state.status === 'running';
  sim.step({ moveX: move.x, moveZ: move.z, aimX: aim.x, aimZ: aim.z, firing: input.firing && !drawing, bomb, heal, light, camera: view.focus, eyes: !!look });
  state = sim.state();
  if (look && input.bombClick) {
    input.bombClick = null;
    openNotebook();
  }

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
  if (moving) lookAround(dt);
  if (mode === 'targeting') notebook.count(dt);
  if (mode === 'ending') {
    breakLeft -= dt;
    if (breakLeft <= 0) {
      if (beforeBoss) retryBoss(beforeBoss);
      else endMatch();
    }
  } else if (mode === 'playing') {
    accumulator = Math.min(accumulator + dt, config.step * MAX_STEPS_PER_FRAME);
    while (accumulator >= config.step && state.status !== 'dead' && mode === 'playing') {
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
  if (state.status !== 'running') drawing = fire = null;
  const cursor = drawing && view.pick(input.mouse.x, input.mouse.y, 0);
  // In first person, a faint line shows where it goes while its width was not chosen.
  if (fire) view.sketch = wallAhead(fire.pulled === null ? config.wall.shortest * 0.95 : Math.max(0.3, fireWidth(fire.pulled)));
  else view.sketch = drawing && cursor && { from: drawing.from ?? cursor, to: cursor };
  // Dead, the scene stays on the last step.
  view.render(sim, state, events, state.status === 'dead' ? 1 : accumulator / config.step, moving ? dt : 0);
  sound.facing = view.look && view.look.yaw;
  if (moving) sound.update(sim, state, events, dt, (x, z) => view.surfaceAt(x, z));
  if (!moving) return;
  hud.drawing(!!drawing || !!fire);
  const aim = state.healing > 0 ? 'heal' : drawing || fire ? 'light' : input.firing ? 'fire' : 'ready';
  if (document.body.dataset.aim !== aim) document.body.dataset.aim = aim;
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
    get sight() {
      return sight;
    },
    view,
    input,
    notebook,
    sound,
    jump(phase: number) {
      nextSeed = randomSeed();
      enterPhase(phase);
    },
  };
}
