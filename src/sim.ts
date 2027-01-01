/**
 * The browser's side of the game rules, which are written in Blood (sim/*.blood) and run as WebAssembly.
 * The numbers below mirror sim/exports.blood: which function gives which columns, and in which order.
 */

interface Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?(): void;
  /** Returns 0 when there is no memory left. */
  blood_alloc(bytes: number, align: number): number;
  game_new(phase: number, seed: number, scene: number): bigint;
  game_enter_phase(game: bigint, phase: number, seed: number): number;
  game_restore(
    game: bigint, hp: number, bombCooldown: number, score: number, kills: number, rankedKills: number, phaseKills: number,
    medkits: number, medkitIn: number, fury: number, minigunsTaken: number, minigun: number,
    fuel: number, fuelIn: number, cards: number,
  ): number;
  game_take_card(game: bigint, card: number): number;
  game_card_offer(phase: number, cards: number, seed: number, out: number, length: number): number;
  game_step(
    game: bigint, moveX: number, moveZ: number, aimX: number, aimZ: number,
    firing: number, bomb: number, bombX: number, bombZ: number, heal: number,
    light: number, fromX: number, fromZ: number, toX: number, toZ: number, cameraX: number, cameraZ: number, eyes: number,
  ): number;
  game_free(game: bigint): number;
  game_state(game: bigint, out: number, length: number): number;
  game_blocks(game: bigint, out: number, length: number): number;
  game_zombies(game: bigint, out: number, length: number): number;
  game_aimed(game: bigint, yaw: number, last: number, out: number, length: number): number;
  game_corpses(game: bigint, out: number, length: number): number;
  game_bullets(game: bigint, out: number, length: number): number;
  game_bombs(game: bigint, out: number, length: number): number;
  game_medkits(game: bigint, out: number, length: number): number;
  game_minigun(game: bigint, out: number, length: number): number;
  game_fuel(game: bigint, out: number, length: number): number;
  game_walls(game: bigint, out: number, length: number): number;
  game_spits(game: bigint, out: number, length: number): number;
  game_puddles(game: bigint, out: number, length: number): number;
  game_portals(game: bigint, out: number, length: number): number;
  game_graves(game: bigint, out: number, length: number): number;
  game_events(game: bigint, out: number, length: number): number;
  game_config(out: number, length: number): number;
  rank_info(pr: number, out: number, length: number): number;
  rank_settle(pr: number, phasesCleared: number, rankedKills: number, score: number, out: number, length: number): number;
}

/** Where a match can happen, in the order of sim/map.blood. */
export const SCENES = ['street', 'cemetery'] as const;
export type SceneName = (typeof SCENES)[number];

export const KINDS = ['common', 'runner', 'tank', 'boss', 'bloater', 'charger', 'summoner'] as const;
export type ZombieKind = (typeof KINDS)[number];
/** The bosses that take turns. The first one is the spitter. */
export type BossKind = 'boss' | 'charger' | 'summoner';
export const isBoss = (kind: ZombieKind): kind is BossKind => kind === 'boss' || kind === 'charger' || kind === 'summoner';
const ACTS = ['walk', 'aim', 'charge', 'dizzy', 'call'] as const;
/** The cards to choose from between phases, in the order of sim/cards.blood. */
export const CARDS = ['piercing', 'trigger', 'bomber', 'napalm', 'boots', 'vest', 'coldblood', 'tank', 'barrel', 'rubberboots', 'rhythm'] as const;
export type CardName = (typeof CARDS)[number];

export interface Card {
  name: CardName;
  /** How many times it was taken, and how many it can be. */
  level: number;
  most: number;
}

/** Every card already taken, out of the number that holds them: two bits each. */
export const takenCards = (cards: number): { name: CardName; level: number }[] =>
  CARDS.map((name, i) => ({ name, level: (cards >> (i * 2)) & 3 })).filter((card) => card.level > 0);

const STATUSES = ['running', 'cleared', 'dead'] as const;

export interface SimInput {
  moveX: number;
  moveZ: number;
  /** World point under the mouse. */
  aimX: number;
  aimZ: number;
  firing: boolean;
  bomb: { x: number; z: number } | null;
  /** Uses a medkit. */
  heal: boolean;
  /** Lights a wall of fire along this line. */
  light: Line | null;
  /** Ground point at the center of the screen, so no zombie appears in sight. */
  camera: { x: number; z: number };
  /** Seen through the eyes of the soldier: they appear behind them instead. */
  eyes: boolean;
}

/** What a match keeps when the page closes. */
export interface Progress {
  hp: number;
  bombCooldown: number;
  score: number;
  kills: number;
  rankedKills: number;
  /** Kills of the current phase, because only the first ones of each phase count for the rank. */
  phaseKills: number;
  /** Medkits carried, and seconds until the next one appears on the map. */
  medkits: number;
  medkitIn: number;
  /** Kills since the last minigun, less what the hits took. */
  fury: number;
  minigunsTaken: number;
  /** Shots left in the minigun in hand, or 0 when holding the rifle. */
  minigun: number;
  /** Cans of fuel carried, each good for one wall of fire, and seconds until the next one appears on the map. */
  fuel: number;
  fuelIn: number;
  /** The cards chosen in this match, all in one number. */
  cards: number;
}

export interface Point {
  x: number;
  z: number;
}

export interface Line {
  from: Point;
  to: Point;
}

/** A wall of fire. `seconds` is how long it burns in all. */
export interface Wall extends Line {
  timeLeft: number;
  seconds: number;
}

export interface Block extends Point {
  width: number;
  depth: number;
  height: number;
}

export interface Zombie extends Point {
  kind: ZombieKind;
  prevX: number;
  prevZ: number;
  yaw: number;
  id: number;
  speed: number;
  sinceHit: number;
  /** Seconds left to live once on fire, or 0 when not burning. */
  burning: number;
  /** How far out of its grave it has climbed, from 0 to 1. The ones that walk have 1. */
  risen: number;
}

/** Who the aim is helped towards in first person. */
export interface Aimed extends Point {
  kind: ZombieKind;
  id: number;
}

export interface Corpse extends Point {
  kind: ZombieKind;
  y: number;
  rotation: [number, number, number, number];
  age: number;
  burned: boolean;
}

export interface Bullet extends Point {
  dx: number;
  dz: number;
}

export interface Bomb extends Point {
  timeLeft: number;
}

/** A medkit, a can of fuel, a minigun or a puddle of acid, for as long as it stays on the map. */
export interface Item extends Point {
  timeLeft: number;
}

/** Acid in the air, from the boss's mouth to where it will land. */
export interface Spit extends Line {
  timeLeft: number;
  /** Seconds the whole way takes. */
  flight: number;
}

/** Acid on the ground. `seconds` is how long it lasts in all. */
export interface Puddle extends Item {
  radius: number;
  seconds: number;
}

/** A mound the dead can climb out of. `dx` and `dz` go from the head to the feet. */
export interface Grave extends Point {
  dx: number;
  dz: number;
}

/** An opening in a building, and `dx` and `dz` are the way it faces. In the cemetery, one of the graves. */
export interface Portal {
  x: number;
  z: number;
  dx: number;
  dz: number;
  age: number;
  timeLeft: number;
}

export type SimEvent =
  | { type: 'shot'; x: number; z: number; dx: number; dz: number; heavy: boolean }
  | { type: 'impact'; x: number; z: number; flesh: boolean }
  | { type: 'kill'; x: number; z: number; kind: ZombieKind; burned: boolean }
  | { type: 'explosion'; x: number; z: number }
  | { type: 'hurt' }
  | { type: 'pickup'; x: number; z: number }
  | { type: 'bandage'; x: number; z: number }
  | { type: 'heal'; x: number; z: number }
  /** The minigun landed on the map, was picked up, and fell apart. */
  | { type: 'landed'; x: number; z: number }
  | { type: 'armed'; x: number; z: number }
  | { type: 'broke'; x: number; z: number }
  | { type: 'fuel'; x: number; z: number }
  /** A wall of fire was lit. */
  | { type: 'lit'; x: number; z: number; to: Point }
  /** The boss showed up or got angry, spat, and its acid landed. */
  | { type: 'roar'; x: number; z: number }
  | { type: 'spat'; x: number; z: number }
  | { type: 'splash'; x: number; z: number }
  | { type: 'portal'; x: number; z: number }
  | { type: 'burst'; x: number; z: number }
  /** The charger took aim, ran and hit an obstacle. The summoner called its dead. */
  | { type: 'aimed' | 'charged' | 'crashed' | 'called'; x: number; z: number }
  /** Kills gave some life back. */
  | { type: 'mended'; x: number; z: number; life: number };

export interface RankInfo {
  /** 0 to 29. */
  level: number;
  rank: number;
  tier: number;
  entryCost: number;
  /** PR inside the current tier, 0 to 100. */
  progress: number;
}

export interface Settlement {
  phasePr: number;
  killPr: number;
  scorePr: number;
  cost: number;
  newPr: number;
  delta: number;
}

/** Room for the longest list: 300 zombies of 11 columns, with slack for a stall full of events. */
const BUFFER_NUMBERS = 8192;

export type Rules = Awaited<ReturnType<typeof loadRules>>;
export type Sim = ReturnType<Rules['newMatch']>;

export async function loadRules(wasm: BufferSource) {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const e = instance.exports as unknown as Exports;
  e.__wasm_call_ctors?.();
  const buffer = e.blood_alloc(BUFFER_NUMBERS * 8, 16) >>> 0;
  if (!buffer) throw new Error('No memory for the game');

  // Made anew each time, because the memory moves when it grows.
  const doubles = () => new Float64Array(e.memory.buffer, buffer, BUFFER_NUMBERS);
  const floats = () => new Float32Array(e.memory.buffer, buffer, BUFFER_NUMBERS);

  e.game_config(buffer, BUFFER_NUMBERS);
  const c = doubles();
  const config = {
    step: c[0],
    player: { radius: c[1], height: c[2], maxHp: c[3] },
    gunHeight: c[4],
    bomb: { delay: c[5], radius: c[6] },
    zoneRadius: c[7],
    maxAlive: c[8],
    maxCorpses: c[9],
    corpseSeconds: c[10],
    evaporateSeconds: c[11],
    medkit: { carried: c[18], heal: c[19], use: c[20] },
    acid: { radius: c[26], seconds: c[27] },
    burstRadius: c[30],
    wall: { shortest: c[21], longest: c[22], seconds: c[23] },
    zombies: {
      common: { radius: c[12], height: c[13] },
      runner: { radius: c[14], height: c[15] },
      tank: { radius: c[16], height: c[17] },
      boss: { radius: c[24], height: c[25] },
      bloater: { radius: c[28], height: c[29] },
      charger: { radius: c[31], height: c[32] },
      summoner: { radius: c[33], height: c[34] },
    } satisfies Record<ZombieKind, { radius: number; height: number }>,
  };

  const rank = (pr: number): RankInfo => {
    e.rank_info(pr, buffer, BUFFER_NUMBERS);
    const [level, rank, tier, entryCost, progress] = doubles();
    return { level, rank, tier, entryCost, progress };
  };

  const settle = (pr: number, { phasesCleared, rankedKills, score }: { phasesCleared: number; rankedKills: number; score: number }): Settlement => {
    e.rank_settle(pr, phasesCleared, rankedKills, score, buffer, BUFFER_NUMBERS);
    const [phasePr, killPr, cost, newPr, scorePr] = doubles();
    return { phasePr, killPr, scorePr, cost, newPr, delta: newPr - pr };
  };

  /** The cards to choose from before a phase. Empty once all of them were taken. */
  const offer = (phase: number, cards: number, seed: number): Card[] => {
    const count = e.game_card_offer(phase, cards, seed, buffer, BUFFER_NUMBERS);
    const v = doubles();
    return Array.from({ length: count }, (_, i) => ({ name: CARDS[v[i * 3]], level: v[i * 3 + 1], most: v[i * 3 + 2] }));
  };

  /** Starts a match, or continues a saved one. Only one runs at a time, so free() the previous one first. */
  const newMatch = (phase: number, seed: number, scene: SceneName, from?: Progress) => {
    const game = e.game_new(phase, seed, SCENES.indexOf(scene));
    if (!game) throw new Error('No memory for the match');
    if (from) e.game_restore(game, from.hp, from.bombCooldown, from.score, from.kills, from.rankedKills, from.phaseKills, from.medkits, from.medkitIn, from.fury, from.minigunsTaken, from.minigun, from.fuel, from.fuelIn, from.cards);

    type List = (game: bigint, out: number, length: number) => number;
    const list = <T>(read: List, width: number, row: (v: Float32Array, at: number) => T): T[] => {
      const count = read(game, buffer, BUFFER_NUMBERS);
      const v = floats();
      return Array.from({ length: count }, (_, i) => row(v, i * width));
    };

    return {
      scene,
      state() {
        e.game_state(game, buffer, BUFFER_NUMBERS);
        const s = doubles();
        return {
          phase: s[0],
          status: STATUSES[s[1]],
          held: s[2],
          holdSeconds: s[3],
          inZone: s[4] === 1,
          bombCooldown: s[5],
          hp: s[6],
          score: s[7],
          kills: s[8],
          rankedKills: s[9],
          phasesCleared: s[10],
          player: { x: s[11], z: s[12], prevX: s[13], prevZ: s[14], yaw: s[15] },
          /** Meters of the arena. */
          width: s[16],
          depth: s[31],
          goal: { x: s[17], z: s[18] },
          start: { x: s[19], z: s[20] },
          phaseKills: s[21],
          medkits: s[22],
          medkitIn: s[23],
          /** Seconds left to finish using a medkit, or 0. */
          healing: s[24],
          fury: s[25],
          furyNeeded: s[26],
          minigunsTaken: s[27],
          minigun: s[28],
          fuel: s[29],
          fuelIn: s[30],
          /** Only in the phases with a boss, which have no zone. */
          boss: s[32] === 1 ? {
            kind: KINDS[s[44]] as BossKind, hp: s[33], maxHp: s[34], x: s[35], z: s[36],
            /** What it is doing, how far into it from 0 to 1, and which way the charger runs. */
            act: ACTS[s[45]], progress: s[46], dx: s[47], dz: s[48],
          } : null,
          /** Kills in a row, what they multiply the points by, and the share of time left for the next one. */
          streak: { kills: s[37], times: s[38], left: s[39] },
          cards: s[40],
          /** Limits that the cards raise: seconds the bomb takes, cans carried, and shots of a new minigun. */
          bombRecharge: s[41],
          fuelCarried: s[42],
          minigunShots: s[43],
        };
      },
      step(i: SimInput): void {
        const { x, z } = i.bomb ?? { x: 0, z: 0 };
        const { from, to } = i.light ?? { from: { x: 0, z: 0 }, to: { x: 0, z: 0 } };
        e.game_step(game, i.moveX, i.moveZ, i.aimX, i.aimZ, i.firing ? 1 : 0, i.bomb ? 1 : 0, x, z, i.heal ? 1 : 0, i.light ? 1 : 0, from.x, from.z, to.x, to.z, i.camera.x, i.camera.z, i.eyes ? 1 : 0);
      },
      takeCard(card: CardName): void {
        e.game_take_card(game, CARDS.indexOf(card));
      },
      enterPhase(phase: number, seed: number): void {
        e.game_enter_phase(game, phase, seed);
      },
      free(): void {
        e.game_free(game);
      },
      blocks: () =>
        list<Block>(e.game_blocks, 5, (v, a) => ({ x: v[a], z: v[a + 1], width: v[a + 2], depth: v[a + 3], height: v[a + 4] })),
      graves: () => list<Grave>(e.game_graves, 4, (v, a) => ({ x: v[a], z: v[a + 1], dx: v[a + 2], dz: v[a + 3] })),
      aimed: (yaw: number, last: number) =>
        list<Aimed>((game, out, size) => e.game_aimed(game, yaw, last, out, size), 4, (v, a) => ({ id: v[a], x: v[a + 1], z: v[a + 2], kind: KINDS[v[a + 3]] }))[0] ?? null,
      zombies: () =>
        list<Zombie>(e.game_zombies, 11, (v, a) => ({
          kind: KINDS[v[a]], x: v[a + 1], z: v[a + 2], prevX: v[a + 3], prevZ: v[a + 4],
          yaw: v[a + 5], id: v[a + 6], speed: v[a + 7], sinceHit: v[a + 8], burning: v[a + 9], risen: v[a + 10],
        })),
      corpses: () =>
        list<Corpse>(e.game_corpses, 10, (v, a) => ({
          kind: KINDS[v[a]], x: v[a + 1], y: v[a + 2], z: v[a + 3],
          rotation: [v[a + 4], v[a + 5], v[a + 6], v[a + 7]], age: v[a + 8], burned: v[a + 9] === 1,
        })),
      bullets: () => list<Bullet>(e.game_bullets, 4, (v, a) => ({ x: v[a], z: v[a + 1], dx: v[a + 2], dz: v[a + 3] })),
      bombs: () => list<Bomb>(e.game_bombs, 3, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2] })),
      medkits: () => list<Item>(e.game_medkits, 3, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2] })),
      minigun: () => list<Item>(e.game_minigun, 3, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2] }))[0] as Item | undefined,
      fuel: () => list<Item>(e.game_fuel, 3, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2] }))[0] as Item | undefined,
      walls: () =>
        list<Wall>(e.game_walls, 6, (v, a) => ({ from: { x: v[a], z: v[a + 1] }, to: { x: v[a + 2], z: v[a + 3] }, timeLeft: v[a + 4], seconds: v[a + 5] })),
      spits: () =>
        list<Spit>(e.game_spits, 6, (v, a) => ({ from: { x: v[a], z: v[a + 1] }, to: { x: v[a + 2], z: v[a + 3] }, timeLeft: v[a + 4], flight: v[a + 5] })),
      puddles: () => list<Puddle>(e.game_puddles, 5, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2], radius: v[a + 3], seconds: v[a + 4] })),
      portals: () =>
        list<Portal>(e.game_portals, 6, (v, a) => ({ x: v[a], z: v[a + 1], dx: v[a + 2], dz: v[a + 3], age: v[a + 4], timeLeft: v[a + 5] })),
      /** What happened since the last call. */
      takeEvents: () =>
        list<SimEvent>(e.game_events, 5, (v, a) => {
          const at = { x: v[a + 1], z: v[a + 2] };
          switch (v[a]) {
            case 0:
            case 8: return { type: 'shot', ...at, dx: v[a + 3], dz: v[a + 4], heavy: v[a] === 8 };
            case 1: return { type: 'impact', ...at, flesh: v[a + 3] === 1 };
            case 2: return { type: 'kill', ...at, kind: KINDS[v[a + 3]], burned: v[a + 4] === 1 };
            case 3: return { type: 'explosion', ...at };
            case 5: return { type: 'pickup', ...at };
            case 6: return { type: 'heal', ...at };
            case 7: return { type: 'bandage', ...at };
            case 9: return { type: 'landed', ...at };
            case 10: return { type: 'armed', ...at };
            case 11: return { type: 'broke', ...at };
            case 12: return { type: 'fuel', ...at };
            case 13: return { type: 'lit', ...at, to: { x: v[a + 3], z: v[a + 4] } };
            case 14: return { type: 'roar', ...at };
            case 15: return { type: 'spat', ...at };
            case 16: return { type: 'splash', ...at };
            case 17: return { type: 'portal', ...at };
            case 18: return { type: 'burst', ...at };
            case 19: return { type: 'mended', ...at, life: v[a + 3] };
            case 20: return { type: 'aimed', ...at };
            case 21: return { type: 'charged', ...at };
            case 22: return { type: 'crashed', ...at };
            case 23: return { type: 'called', ...at };
            default: return { type: 'hurt' };
          }
        }),
    };
  };

  return { config, rank, settle, offer, newMatch };
}

export type Config = Rules['config'];
export type State = ReturnType<Sim['state']>;
