import { isBoss, type BossKind, type Config, type Point, type Sim, type SimEvent, type State, type Zombie, type ZombieKind } from './sim';
import { isNight } from './phase';
import { BOMB_DROP, LANDING } from './render/signal';
import { KEY, createRadio, transmit } from './radio';
import type { Surface } from './render/scenery';

/** To change a sound, replace its file in src/assets/sounds. */
const FILES = import.meta.glob<string>(['./assets/sounds/*.mp3', './assets/sounds/fala/*.mp3', './assets/sounds/chefao/*.mp3'], { eager: true, query: '?url', import: 'default' });

/** Loudness of each sound, how many copies may play at once and the shortest time between two, in seconds. */
const SOUNDS = {
  shot: { files: ['shot1', 'shot2'], gain: 0.34, voices: 6, gap: 0.03 },
  heavy: { files: ['heavy'], gain: 0.42, voices: 8, gap: 0.03 },
  // First person: recorded from beside the weapon, with the empty case falling now and then.
  near: { files: ['near1', 'near2', 'near3'], gain: 0.42, voices: 9, gap: 0.03 },
  nearheavy: { files: ['nearheavy'], gain: 0.4, voices: 10, gap: 0.03 },
  casing: { files: ['casing'], gain: 0.13, voices: 4, gap: 0.2 },
  // The feet of each zombie, on the street and on the ground of the cemetery.
  tread: { files: ['tread1', 'tread2', 'tread3', 'tread4'], gain: 0.85, voices: 14, gap: 0 },
  crunch: { files: ['crunch1', 'crunch2', 'crunch3', 'crunch4'], gain: 0.85, voices: 14, gap: 0 },
  landed: { files: ['landed'], gain: 0.7, voices: 1, gap: 1 },
  armed: { files: ['armed'], gain: 0.8, voices: 1, gap: 1 },
  broke: { files: ['broke'], gain: 0.9, voices: 1, gap: 1 },
  flesh: { files: ['flesh1', 'flesh2', 'flesh3'], gain: 0.3, voices: 4, gap: 0.05 },
  metal: { files: ['metal1', 'metal2', 'metal3'], gain: 0.24, voices: 4, gap: 0.05 },
  concrete: { files: ['concrete1', 'concrete2', 'concrete3'], gain: 0.3, voices: 4, gap: 0.05 },
  fall: { files: ['fall'], gain: 0.32, voices: 5, gap: 0.05 },
  explosion: { files: ['explosion'], gain: 1.9, voices: 3, gap: 0.1 },
  flare: { files: ['flare'], gain: 0.6, voices: 1, gap: 0.3 },
  smoke: { files: ['smoke'], gain: 0.5, voices: 1, gap: 0.3 },
  // Passes over the place while the bomb falls, and goes away after the blast.
  plane: { files: ['plane'], gain: 0.9, voices: 2, gap: 0.5 },
  whistle: { files: ['whistle'], gain: 0.22, voices: 2, gap: 0.1 },
  step: { files: ['step1', 'step2', 'step3'], gain: 0.16, voices: 3, gap: 0.1 },
  stomp: { files: ['stomp'], gain: 0.5, voices: 3, gap: 0.2 },
  hurt: { files: ['hurt'], gain: 0.5, voices: 1, gap: 0.7 },
  heartbeat: { files: ['heartbeat'], gain: 0.7, voices: 2, gap: 0.3 },
  // A siren, to know the bomb is back without looking down.
  ready: { files: ['ready'], gain: 0.45, voices: 1, gap: 0.3 },
  pickup: { files: ['pickup'], gain: 0.6, voices: 2, gap: 0.1 },
  bandage: { files: ['bandage'], gain: 0.7, voices: 1, gap: 0.3 },
  heal: { files: ['heal'], gain: 0.6, voices: 1, gap: 0.3 },
  fuel: { files: ['fuel'], gain: 0.7, voices: 1, gap: 0.3 },
  lit: { files: ['lit'], gain: 0.9, voices: 2, gap: 0.2 },
  roar: { files: ['roar'], gain: 0.95, voices: 1, gap: 1 },
  spat: { files: ['spat'], gain: 0.8, voices: 2, gap: 0.2 },
  splash: { files: ['splash'], gain: 0.9, voices: 3, gap: 0.08 },
  grave: { files: ['grave'], gain: 0.8, voices: 2, gap: 0.6 },
  portal: { files: ['portal'], gain: 0.8, voices: 2, gap: 0.6 },
  bossdeath: { files: ['bossdeath'], gain: 1, voices: 1, gap: 1 },
  zone: { files: ['zone'], gain: 0.12, voices: 1, gap: 1.5 },
  tick: { files: ['tick'], gain: 0.3, voices: 8, gap: 0.03 },
  click: { files: ['click'], gain: 0.4, voices: 2, gap: 0.05 },
  levelup: { files: ['levelup'], gain: 0.7, voices: 2, gap: 0.2 },
  rankup: { files: ['rankup'], gain: 0.9, voices: 1, gap: 0.5 },
  leveldown: { files: ['leveldown'], gain: 0.7, voices: 1, gap: 0.5 },
  cleared: { files: ['cleared'], gain: 0.5, voices: 1, gap: 1 },
  death: { files: ['death'], gain: 0.7, voices: 1, gap: 1 },
  common: { files: ['groan1', 'groan2'], gain: 0.34, voices: 4, gap: 0.2 },
  runner: { files: ['runner'], gain: 0.24, voices: 2, gap: 0.6 },
  tank: { files: ['tank'], gain: 0.55, voices: 2, gap: 1.2 },
  bloater: { files: ['gurgle'], gain: 0.5, voices: 2, gap: 0.8 },
  burst: { files: ['burst'], gain: 0.9, voices: 4, gap: 0.06 },
  boss: { files: ['tank'], gain: 0.8, voices: 1, gap: 2 },
  charger: { files: ['tank'], gain: 0.8, voices: 1, gap: 2 },
  summoner: { files: ['groan1', 'groan2'], gain: 0.7, voices: 1, gap: 2 },
  aimed: { files: ['aimed'], gain: 0.9, voices: 1, gap: 0.3 },
  charged: { files: ['charged'], gain: 0.95, voices: 1, gap: 0.3 },
  crashed: { files: ['crashed'], gain: 1, voices: 1, gap: 0.3 },
  called: { files: ['called'], gain: 0.9, voices: 1, gap: 0.5 },
} satisfies Record<string, { files: string[]; gain: number; voices: number; gap: number }>;
type Name = keyof typeof SOUNDS;
/** The ones the menus use. */
export type Cue = 'tick' | 'click' | 'levelup' | 'rankup' | 'leveldown';

/**
 * What the soldier says. Nobody is ever cut: a line waits for the one being said, and is left out if by then it would
 * be old news. A more important line goes ahead of those that did not start. `wait` is how many seconds after the event they speak, `gap` the shortest time between two lines of the same kind.
 */
const LINES = {
  strike: { files: ['strike1', 'strike2'], rank: 1, wait: 1, gap: 20 },
  heal: { files: ['heal1', 'heal2'], rank: 2, wait: 0.2, gap: 8 },
  lit: { files: ['lit1', 'lit2'], rank: 2, wait: 0.15, gap: 6 },
  low: { files: ['low'], rank: 3, wait: 0.3, gap: 15 },
  armed: { files: ['armed1', 'armed2'], rank: 3, wait: 0.5, gap: 5 },
  broke: { files: ['broke1', 'broke2'], rank: 3, wait: 0.4, gap: 5 },
  boss: { files: ['boss1', 'boss2'], rank: 4, wait: 1.3, gap: 1 },
  bossdown: { files: ['bossdown1', 'bossdown2'], rank: 5, wait: 1.2, gap: 1 },
  won: { files: ['won1', 'won2', 'won3'], rank: 4, wait: 0.7, gap: 1 },
} satisfies Record<string, { files: string[]; rank: number; wait: number; gap: number }>;
type Line = keyof typeof LINES;
const SPEECH_GAIN = 1;
/** What each boss says, in files named like charger-angry. `wait` lets the roar or the fall be heard first. */
const BOSS_LINES = { appear: 1, angry: 0.7, dead: 0.5 };
const BOSS_GAIN = 1.15;
/** The boss goes ahead of anything the soldier has to say. */
const BOSS_RANK = 6;
/** Seconds of silence between two lines. */
const BREATH = 0.3;
/** How long after its moment a line still makes sense. From this rank on it is always said. */
const PATIENCE = 1.5;
const ALWAYS = 4;
/** One blast that takes this many down deserves a comment. */
const STRIKE = 5;

type Track = 'menu' | 'match' | 'boss';
const MUSIC_GAIN = 0.75;
/** Below this much life the heart is heard. */
const LOW_HP = 30;

/** Overall level. The limiter takes care of the peaks. */
const BOOST = 2.2;
/** What is left of the other sounds when a bomb explodes beside the soldier. */
const DEAFENED = 0.15;
const AMBIENCE_GAIN = 0.32;
const BLAZE_GAIN = 0.6;
/** Seconds over which one copy of the ambience or music turns into the next. */
const CROSSFADE = 3;
/** A filter this high lets everything through. */
const OPEN = 20000;
/** Beyond this many meters a zombie is not heard. */
const HEARING = 26;
/** Meters walked per step. */
const SOLDIER_STEP = 1.8;
const TANK_STEP = 3.75;
/** In first person the feet of the nearest zombies are heard, each from where they are: meters per step, how far and how many. */
const TREAD: Partial<Record<ZombieKind, number>> = { common: 1.15, runner: 1.6, bloater: 0.95 };
const TREAD_REACH = 20;
const TREADS = 7;
/** The music steps back in first person, so the ears can work. */
const CALM = 0.5;

const attacks = new WeakMap<AudioBuffer, number>();

/** Seconds of silence before the sound begins. MP3 files always gain some, and a late shot feels wrong. */
function attackOf(buffer: AudioBuffer): number {
  let at = attacks.get(buffer);
  if (at === undefined) {
    const first = buffer.getChannelData(0).findIndex((v) => Math.abs(v) > 0.01);
    at = Math.max(0, first / buffer.sampleRate - 0.002);
    attacks.set(buffer, at);
  }
  return at;
}

/** Where a sound comes from. In first person `way` is the direction from the eyes: x to the right, z ahead. */
interface Spot {
  pan: number;
  gain: number;
  way?: { x: number; z: number };
}

/** A line with its place in time. Until `start` comes, it can still be left out. */
interface Speech {
  /** The voice, and the noise of the radio under it. */
  sources: AudioScheduledSourceNode[];
  level: GainNode;
  rank: number;
  start: number;
  end: number;
}

/** Repeats a recording by overlapping copies of it, so there is no gap or click where it starts over. */
class Loop {
  private readonly out: GainNode;
  private next: number;

  constructor(readonly name: string, private readonly buffer: AudioBuffer, bus: AudioNode, gain: number) {
    this.out = bus.context.createGain();
    this.out.gain.value = gain;
    this.out.connect(bus);
    this.next = bus.context.currentTime;
    this.keepGoing();
  }

  /** Call often: starts the next copy when the current one is about to end. */
  keepGoing(): void {
    const { context } = this.out;
    const now = context.currentTime;
    if (now < this.next) return;
    const source = context.createBufferSource();
    source.buffer = this.buffer;
    const fade = context.createGain();
    const end = now + this.buffer.duration;
    fade.gain.setValueAtTime(0, now);
    fade.gain.linearRampToValueAtTime(1, now + CROSSFADE);
    fade.gain.setValueAtTime(1, end - CROSSFADE);
    fade.gain.linearRampToValueAtTime(0, end);
    source.connect(fade).connect(this.out);
    source.onended = () => fade.disconnect();
    source.start();
    // Up to half a second late is fine: the next copy still overlaps this one.
    this.next = end - CROSSFADE;
  }

  fadeOut(): void {
    this.out.gain.setTargetAtTime(0, this.out.context.currentTime, 0.8);
    setTimeout(() => this.out.disconnect(), 6000);
  }
}

/** Plays what happens in the simulation. Left and right follow the screen. */
export class Sound {
  private readonly context = new AudioContext();
  private readonly master = this.context.createGain();
  private readonly limiter = this.context.createDynamicsCompressor();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly voices = {} as Record<Name, { playing: number; last: number }>;
  /** What belongs to the match, silent while it is paused. */
  private readonly world = this.context.createGain();
  /** All of the match but the blast of a bomb, which leaves the ears with nothing else for a moment. The music has its own. */
  private readonly rest = this.context.createGain();
  private readonly restOfMusic = this.context.createGain();
  private readonly musicBus = this.context.createGain();
  private readonly muffle = this.context.createBiquadFilter();
  /** Where the soldier looks in first person, so each sound comes from its side. Null from above, where the sides are the screen's. */
  facing: number | null = null;
  private readonly calm = this.context.createGain();
  /** How far each of the zombies being heard has gone since its last step, by id. */
  private treads = new Map<number, number>();
  private shots = 0;
  private ground: 'tread' | 'crunch' = 'tread';
  private ambience: Loop | null = null;
  private music: Loop | null = null;
  /** Plays while a wall of fire burns. */
  private blaze: Loop | null = null;
  private track: Track = 'menu';
  private untilBeat = 0;
  private bombReady = true;
  private inZone = false;
  private heldSeconds = 0;
  private walked = 0;
  private stomped = 0;
  private untilGroan = 1;
  /** Seconds since the flare was thrown. Before the throw, it has no age. */
  private bombAge = Infinity;
  private status: State['status'] = 'running';
  /** The line being said and the ones after it. */
  private speeches: Speech[] = [];
  /** Apart from the match, so a pause or the notebook doesn't swallow half a line. */
  private readonly mouth = this.context.createGain();
  /** What the soldier says goes through it. The bosses don't need one. */
  private readonly radio = createRadio(this.context);
  private readonly said: Partial<Record<Line, { at: number; file: string }>> = {};
  private hp = Infinity;
  /** In a fight, and has already spoken of the boss. */
  private fighting = false;

  constructor(private readonly config: Config, volume: number, music: number, private speech: boolean) {
    // Keeps a burst of shots over an explosion from distorting.
    this.limiter.threshold.value = -10;
    this.limiter.ratio.value = 8;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.15;
    this.master.connect(this.limiter).connect(this.context.destination);
    for (const name of Object.keys(SOUNDS) as Name[]) this.voices[name] = { playing: 0, last: -9 };
    this.rest.connect(this.world).connect(this.master);
    this.mouth.connect(this.master);
    this.radio.output.connect(this.mouth);
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = OPEN;
    this.musicBus.connect(this.muffle).connect(this.calm).connect(this.restOfMusic).connect(this.limiter);
    this.setVolume(volume);
    this.setMusic(music);
    void this.load();
    setInterval(() => this.keepLooping(), 400);
    // Browsers only allow sound after the first click or key.
    const wake = () => void this.context.resume();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    document.addEventListener('visibilitychange', () => void (document.hidden ? this.context.suspend() : this.context.resume()));
  }

  /** From 0 to 1. */
  setVolume(volume: number): void {
    // Squared, because the ear doesn't hear in a straight line.
    this.master.gain.value = BOOST * volume ** 2;
  }

  setMusic(volume: number): void {
    this.musicBus.gain.value = BOOST * MUSIC_GAIN * volume ** 2;
  }

  /** Turned off, whoever is speaking stops in the middle of a line. */
  setSpeech(on: boolean): void {
    this.speech = on;
    if (!on) this.hush(() => true);
  }

  /** Chooses the music. The one playing fades away. */
  playMusic(track: Track): void {
    this.track = track;
    if (track === 'menu') {
      this.calm.gain.setTargetAtTime(1, this.context.currentTime, 0.5);
      this.hush((speech) => speech.start > this.context.currentTime);
    }
    this.keepLooping();
  }

  /** Pausing hides the match and muffles the music, as if heard from another room. */
  setPaused(paused: boolean): void {
    const now = this.context.currentTime;
    this.world.gain.setTargetAtTime(paused ? 0 : 1, now, 0.05);
    this.muffle.frequency.setTargetAtTime(paused ? 420 : OPEN, now, 0.15);
  }

  /** A sound of the menus. */
  cue(name: Cue, rate = 1, gain = 1): void {
    this.play(name, { pan: 0, gain }, rate, undefined, this.master);
  }

  /** Call once per frame while the match runs. */
  update(sim: Sim, state: State, events: SimEvent[], dt: number, surfaceAt: (x: number, z: number) => Surface): void {
    const { player } = state;
    this.calm.gain.setTargetAtTime(this.facing === null ? 1 : CALM, this.context.currentTime, 0.5);
    this.ambience = this.changeLoop(this.ambience, isNight(state.phase) ? 'night' : 'day', this.rest, AMBIENCE_GAIN);
    if (state.status === 'running' && sim.walls().length > 0) this.blaze = this.changeLoop(this.blaze, 'blaze', this.rest, BLAZE_GAIN);
    else {
      this.blaze?.fadeOut();
      this.blaze = null;
    }
    this.ground = sim.scene === 'cemetery' ? 'crunch' : 'tread';
    this.speakOf(state, events);
    for (const e of events) {
      if (e.type === 'impact') this.play(e.flesh ? 'flesh' : surfaceAt(e.x, e.z), this.from(player, e));
      else if (e.type === 'kill' && isBoss(e.kind)) this.play('bossdeath', this.from(player, e, 40));
      else if (e.type === 'aimed' || e.type === 'charged' || e.type === 'crashed' || e.type === 'called') this.play(e.type, this.from(player, e, 40));
      else if (e.type === 'roar' || e.type === 'spat' || e.type === 'splash') this.play(e.type, this.from(player, e, e.type === 'roar' ? 60 : 24));
      // Heard from afar, to know which side they come from.
      else if (e.type === 'portal') this.play(sim.scene === 'cemetery' ? 'grave' : 'portal', this.from(player, e, 60));
      else if (e.type === 'mended') this.play('heal', undefined, 1.3);
      else if (e.type === 'burst') this.play('burst', this.from(player, e, 28), 0.9 + Math.random() * 0.2);
      // It falls in pieces, and the burst already sounds like it.
      else if (e.type === 'kill' && e.kind === 'bloater') continue;
      else if (e.type === 'kill') this.play('fall', this.from(player, e), e.kind === 'tank' ? 0.6 : 1);
      else if (e.type === 'explosion') this.explode(this.from(player, e, 60));
      else if (e.type === 'shot') this.shoot(e.heavy);
      else this.play(e.type);
    }

    const [bomb] = sim.bombs();
    if (bomb) {
      const { delay } = this.config.bomb;
      const age = delay - bomb.timeLeft;
      const before = this.bombAge > age ? -1 : this.bombAge;
      const reached = (moment: number) => before < moment && age >= moment;
      if (reached(0)) {
        this.play('flare');
        this.play('plane');
      }
      if (reached(LANDING)) this.play('smoke', this.from(player, bomb, 30));
      if (reached(delay - BOMB_DROP)) this.play('whistle', this.from(player, bomb, 40), 1, BOMB_DROP);
      this.bombAge = age;
    } else this.bombAge = Infinity;

    if (state.status !== this.status) {
      if (state.status === 'cleared') this.play('cleared');
      if (state.status === 'dead') this.play('death');
      this.status = state.status;
    }
    if (state.status !== 'running') return;
    this.playStatus(state, dt);

    const speed = Math.hypot(player.x - player.prevX, player.z - player.prevZ) / this.config.step;
    this.walked = speed > 0.5 ? this.walked + speed * dt : SOLDIER_STEP / 2;
    if (this.walked > SOLDIER_STEP) {
      this.walked -= SOLDIER_STEP;
      this.play('step');
    }
    this.playZombies(sim.zombies(), player, dt);
  }

  private explode(spot: Spot): void {
    const now = this.context.currentTime;
    for (const { gain } of [this.rest, this.restOfMusic]) {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(1 - (1 - DEAFENED) * spot.gain, now, 0.01);
      gain.setTargetAtTime(1, now + 0.5, 0.6);
    }
    this.play('explosion', spot, 1, undefined, this.world);
  }

  private shoot(heavy: boolean): void {
    if (this.facing === null) return this.play(heavy ? 'heavy' : 'shot');
    this.play(heavy ? 'nearheavy' : 'near');
    if (++this.shots % 4 === 0) this.play('casing', { pan: 0.5, gain: 1 }, 1, undefined, this.rest, 0.4);
  }

  private playStatus(state: State, dt: number): void {
    const ready = state.bombCooldown <= 0;
    if (ready && !this.bombReady) this.play('ready');
    this.bombReady = ready;

    if (state.inZone && !this.inZone) this.play('zone');
    this.inZone = state.inZone;
    // Each second held sounds higher than the last.
    const held = Math.floor(state.held);
    if (state.inZone && held > this.heldSeconds) this.play('tick', { pan: 0, gain: 0.8 }, 0.55 + (0.6 * held) / state.holdSeconds);
    this.heldSeconds = held;

    this.untilBeat -= dt;
    if (state.hp > LOW_HP || this.untilBeat > 0) return;
    this.untilBeat = 0.55 + (state.hp / LOW_HP) * 0.45;
    this.play('heartbeat');
  }

  private playZombies(zombies: Zombie[], player: Point, dt: number): void {
    const near: Zombie[] = [];
    let tank: Zombie | undefined;
    let tankAt = HEARING;
    for (const z of zombies) {
      const distance = Math.hypot(z.x - player.x, z.z - player.z);
      if (distance > HEARING) continue;
      near.push(z);
      if ((z.kind === 'tank' || isBoss(z.kind)) && distance < tankAt) [tank, tankAt] = [z, distance];
    }
    if (tank) {
      this.stomped += tank.speed * dt;
      if (this.stomped > TANK_STEP) {
        this.stomped = 0;
        this.play('stomp', this.from(player, tank));
      }
    }
    if (this.facing !== null) this.playTreads(near, player, dt);
    this.untilGroan -= dt;
    if (this.untilGroan > 0 || near.length === 0) return;
    // The larger the horde, the more often one of them groans.
    this.untilGroan = (0.5 + Math.random()) * Math.max(0.35, 2.4 / Math.sqrt(near.length));
    const one = near[Math.floor(Math.random() * near.length)];
    this.play(one.kind satisfies ZombieKind, this.from(player, one));
  }

  /** To know where each one is without seeing it. Who comes from behind is preferred, because the eyes take care of the others. */
  private playTreads(near: Zombie[], player: Point, dt: number): void {
    const walkers: { z: Zombie; stride: number; spot: Spot; far: number }[] = [];
    for (const z of near) {
      const stride = TREAD[z.kind];
      const distance = Math.hypot(z.x - player.x, z.z - player.z);
      if (!stride || distance > TREAD_REACH || z.risen < 1) continue;
      const spot = this.from(player, z);
      walkers.push({ z, stride, spot: { ...spot, gain: 1 / (1 + (distance / 5) ** 2) }, far: distance * (spot.way!.z < 0 ? 0.7 : 1) });
    }
    walkers.sort((a, b) => a.far - b.far);
    const before = this.treads;
    this.treads = new Map();
    for (const { z, stride, spot } of walkers.slice(0, TREADS)) {
      // Each one starts at its own point of the step, or they would march together.
      let gone = before.get(z.id) ?? Math.random() * stride;
      gone += (Math.hypot(z.x - z.prevX, z.z - z.prevZ) / this.config.step) * dt;
      if (gone > stride) {
        gone %= stride;
        this.play(this.ground, spot, z.kind === 'runner' ? 1.15 : z.kind === 'bloater' ? 0.8 : 1);
      }
      this.treads.set(z.id, gone);
    }
  }

  /** What the soldier has to say about what just happened. */
  private speakOf(state: State, events: SimEvent[]): void {
    const has = (type: SimEvent['type']) => events.some((e) => e.type === type);
    const boss = state.boss;
    const bossDown = !!boss && events.some((e) => e.type === 'kill' && isBoss(e.kind));
    if (bossDown) {
      this.bossSays(boss.kind, 'dead');
      this.say('bossdown');
    }
    // Killing the boss ends the phase, and already has its own line.
    if (state.status === 'cleared' && this.status !== 'cleared' && !bossDown) this.say('won');
    // The dead don't finish what they were saying.
    if (state.status === 'dead' && this.status !== 'dead') this.hush((speech) => speech.rank < BOSS_RANK);
    if (boss && state.status === 'running' && has('roar') && boss.hp < boss.maxHp / 2) this.bossSays(boss.kind, 'angry');
    if (state.status === 'running') {
      // Not on the roar: a saved match roars while still in the menu, and an angry boss roars again.
      // Tried until it is said, because right after the first click the browser may still hold the sound.
      if (boss && !this.fighting && (this.bossSays(boss.kind, 'appear') || !this.speech)) {
        this.say('boss');
        this.fighting = true;
      }
      if (has('armed')) this.say('armed');
      if (has('broke')) this.say('broke');
      if (has('heal')) this.say('heal');
      if (has('lit')) this.say('lit');
      if (state.hp <= LOW_HP && this.hp > LOW_HP) this.say('low');
      if (has('explosion') && events.filter((e) => e.type === 'kill').length >= STRIKE) this.say('strike');
    }
    this.hp = state.hp;
    if (state.status !== 'running' || !boss) this.fighting = false;
  }

  /** False when it can't be heard yet. */
  private bossSays(kind: BossKind, line: keyof typeof BOSS_LINES): boolean {
    return this.speak(`chefao/${kind}-${line}`, BOSS_RANK, BOSS_LINES[line], BOSS_GAIN);
  }

  /** Leaves the line out when one of its kind was just said or there is no good moment for it. */
  private say(line: Line): void {
    const { files, rank, wait, gap } = LINES[line];
    const now = this.context.currentTime;
    const last = this.said[line];
    if (last && now - last.at < gap) return;
    const fresh = files.filter((file) => files.length === 1 || file !== last?.file);
    const file = fresh[Math.floor(Math.random() * fresh.length)];
    if (this.speak(`fala/${file}`, rank, wait, SPEECH_GAIN, true)) this.said[line] = { at: now, file };
  }

  /** Says it as soon as whoever is speaking ends. False when it will not be said. */
  private speak(name: string, rank: number, wait: number, gain: number, byRadio = false): boolean {
    const buffer = this.buffers.get(name);
    if (!this.speech || this.context.state !== 'running' || !buffer) return false;
    const now = this.context.currentTime;
    const waiting = (speech: Speech) => speech.start > now && speech.rank < rank;
    const free = Math.max(0, ...this.speeches.filter((speech) => !waiting(speech)).map(({ end }) => end + BREATH));
    const start = Math.max(now + wait, free);
    if (rank < ALWAYS && start > now + wait + PATIENCE) return false;
    this.hush(waiting);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    const level = this.context.createGain();
    level.gain.value = gain;
    source.connect(level).connect(byRadio ? this.radio.input : this.mouth);
    const speech: Speech = { sources: [source], level, rank, start, end: start + buffer.duration };
    if (byRadio) {
      speech.end += KEY.before + KEY.after;
      speech.sources.push(transmit(this.context, start, speech.end, this.mouth));
    }
    this.speeches.push(speech);
    speech.sources[speech.sources.length - 1].addEventListener('ended', () => {
      level.disconnect();
      this.speeches = this.speeches.filter((other) => other !== speech);
    });
    source.start(byRadio ? start + KEY.before : start);
    return true;
  }

  /** Silences some of the lines. The one being said fades, because a voice that stops at once sounds like a defect. */
  private hush(which: (speech: Speech) => boolean): void {
    const now = this.context.currentTime;
    for (const speech of this.speeches.filter(which)) {
      speech.level.gain.setTargetAtTime(0, now, 0.04);
      for (const source of speech.sources) source.stop(now + (speech.start > now ? 0 : 0.2));
    }
    this.speeches = this.speeches.filter((speech) => !which(speech));
  }

  /** Side and loudness of something at `at`, heard by the player. */
  private from(player: Point, at: Point, reach = 16): Spot {
    const [dx, dz] = [at.x - player.x, at.z - player.z];
    const distance = Math.hypot(dx, dz);
    const gain = 1 / (1 + (distance / reach) ** 2 * 2);
    if (this.facing === null) return { pan: Math.max(-0.8, Math.min(0.8, dx / 18)), gain };
    const [sin, cos] = [Math.sin(this.facing), Math.cos(this.facing)];
    const far = Math.max(0.5, distance);
    return { pan: 0, gain, way: { x: (dz * sin - dx * cos) / far, z: (dx * sin + dz * cos) / far } };
  }

  private play(name: Name, { pan, gain, way }: Spot = { pan: 0, gain: 1 }, rate = 1, seconds?: number, bus = this.rest, wait = 0): void {
    const sound = SOUNDS[name];
    const voice = this.voices[name];
    const now = this.context.currentTime;
    const buffer = this.buffers.get(sound.files[Math.floor(Math.random() * sound.files.length)]);
    // Sound still locked by the browser: starting now would pile everything up for later.
    if (!buffer || this.context.state !== 'running' || voice.playing >= sound.voices || now - voice.last < sound.gap) return;
    voice.playing++;
    voice.last = now;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = seconds ? buffer.duration / seconds : rate * (bus !== this.master ? 0.94 + Math.random() * 0.12 : 1);
    const level = this.context.createGain();
    level.gain.value = sound.gain * gain;
    source.connect(level);
    const out = way ? this.around(level, way) : this.beside(level, pan);
    out.connect(bus);
    source.onended = () => {
      voice.playing--;
      out.disconnect();
    };
    source.start(wait && now + wait, attackOf(buffer));
  }

  private beside(from: AudioNode, pan: number): AudioNode {
    const side = this.context.createStereoPanner();
    side.pan.value = pan;
    return from.connect(side);
  }

  /** As each ear would hear it from there. What is behind loses its high notes, or it would sound like it was ahead. */
  private around(from: AudioNode, way: { x: number; z: number }): AudioNode {
    const head = this.context.createBiquadFilter();
    head.type = 'lowpass';
    head.frequency.value = way.z < 0 ? 3200 + (OPEN - 3200) * (1 + Math.max(-1, way.z)) ** 3 : OPEN;
    const ears = this.context.createPanner();
    ears.panningModel = 'HRTF';
    // The distance is already in the gain.
    ears.rolloffFactor = 0;
    ears.positionX.value = way.x;
    // A listener looks at -Z.
    ears.positionZ.value = -way.z;
    // Real ears hardly tell the side of a low sound. A little more difference than nature gives helps, above all without headphones.
    return this.beside(from.connect(head).connect(ears), way.x * 0.55);
  }

  private keepLooping(): void {
    this.music = this.changeLoop(this.music, this.track, this.musicBus, 1);
    this.ambience?.keepGoing();
  }

  /** The loop to play from now on: the same one, or a new one while the old fades. */
  private changeLoop(playing: Loop | null, name: string, bus: AudioNode, gain: number): Loop | null {
    if (playing?.name === name) {
      playing.keepGoing();
      return playing;
    }
    const buffer = this.buffers.get(name);
    if (!buffer || this.context.state !== 'running') return playing;
    playing?.fadeOut();
    return new Loop(name, buffer, bus, gain);
  }

  /** The game doesn't wait for the sounds, nor stops without them. */
  private async load(): Promise<void> {
    await Promise.all(
      Object.entries(FILES).map(async ([path, url]) => {
        // The lines keep their folder: fala/hurt1, chefao/boss-angry.
        const name = path.slice('./assets/sounds/'.length, -'.mp3'.length);
        try {
          this.buffers.set(name, await this.context.decodeAudioData(await (await fetch(url)).arrayBuffer()));
        } catch (error) {
          console.warn(`Sound ${name} did not load`, error);
        }
      }),
    );
  }
}
