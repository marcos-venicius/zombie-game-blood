/**
 * The browser's side of the game rules, which are written in Blood (sim/*.blood) and run as WebAssembly.
 * The numbers below mirror sim/exports.blood: which function gives which columns, and in which order.
 */

interface Exports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?(): void;
  /** Returns 0 when there is no memory left. */
  blood_alloc(bytes: number, align: number): number;
  game_new(phase: number, seed: number): bigint;
  game_enter_phase(game: bigint, phase: number, seed: number): number;
  game_step(
    game: bigint, moveX: number, moveZ: number, aimX: number, aimZ: number,
    firing: number, bomb: number, bombX: number, bombZ: number,
  ): number;
  game_free(game: bigint): number;
  game_state(game: bigint, out: number, length: number): number;
  game_blocks(game: bigint, out: number, length: number): number;
  game_zombies(game: bigint, out: number, length: number): number;
  game_corpses(game: bigint, out: number, length: number): number;
  game_bullets(game: bigint, out: number, length: number): number;
  game_bombs(game: bigint, out: number, length: number): number;
  game_events(game: bigint, out: number, length: number): number;
  game_config(out: number, length: number): number;
  rank_info(pr: number, out: number, length: number): number;
  rank_settle(pr: number, phasesCleared: number, rankedKills: number, out: number, length: number): number;
}

export const KINDS = ['common', 'runner', 'tank'] as const;
export type ZombieKind = (typeof KINDS)[number];
const STATUSES = ['running', 'cleared', 'dead'] as const;

export interface SimInput {
  moveX: number;
  moveZ: number;
  /** World point under the mouse. */
  aimX: number;
  aimZ: number;
  firing: boolean;
  bomb: { x: number; z: number } | null;
}

export interface Point {
  x: number;
  z: number;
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
}

export interface Corpse extends Point {
  kind: ZombieKind;
  y: number;
  rotation: [number, number, number, number];
  age: number;
}

export interface Bullet extends Point {
  dx: number;
  dz: number;
}

export interface Bomb extends Point {
  timeLeft: number;
}

export type SimEvent =
  | { type: 'shot'; x: number; z: number; dx: number; dz: number }
  | { type: 'impact'; x: number; z: number; flesh: boolean }
  | { type: 'kill'; x: number; z: number; kind: ZombieKind }
  | { type: 'explosion'; x: number; z: number }
  | { type: 'hurt' };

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
  cost: number;
  newPr: number;
  delta: number;
}

/** Room for the longest list: 300 zombies of 9 columns, with slack for a stall full of events. */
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
    bomb: { cooldown: c[5], fall: c[6], radius: c[7] },
    zoneRadius: c[8],
    maxAlive: c[9],
    maxCorpses: c[10],
    corpseSeconds: c[11],
    evaporateSeconds: c[12],
    zombies: {
      common: { radius: c[13], height: c[14] },
      runner: { radius: c[15], height: c[16] },
      tank: { radius: c[17], height: c[18] },
    } satisfies Record<ZombieKind, { radius: number; height: number }>,
  };

  const rank = (pr: number): RankInfo => {
    e.rank_info(pr, buffer, BUFFER_NUMBERS);
    const [level, rank, tier, entryCost, progress] = doubles();
    return { level, rank, tier, entryCost, progress };
  };

  const settle = (pr: number, phasesCleared: number, rankedKills: number): Settlement => {
    e.rank_settle(pr, phasesCleared, rankedKills, buffer, BUFFER_NUMBERS);
    const [phasePr, killPr, cost, newPr] = doubles();
    return { phasePr, killPr, cost, newPr, delta: newPr - pr };
  };

  /** Starts a match. Only one runs at a time, so free() the previous one first. */
  const newMatch = (phase: number, seed: number) => {
    const game = e.game_new(phase, seed);
    if (!game) throw new Error('No memory for the match');

    type List = (game: bigint, out: number, length: number) => number;
    const list = <T>(read: List, width: number, row: (v: Float32Array, at: number) => T): T[] => {
      const count = read(game, buffer, BUFFER_NUMBERS);
      const v = floats();
      return Array.from({ length: count }, (_, i) => row(v, i * width));
    };

    return {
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
          size: s[16],
          goal: { x: s[17], z: s[18] },
          start: { x: s[19], z: s[20] },
        };
      },
      step(i: SimInput): void {
        const { x, z } = i.bomb ?? { x: 0, z: 0 };
        e.game_step(game, i.moveX, i.moveZ, i.aimX, i.aimZ, i.firing ? 1 : 0, i.bomb ? 1 : 0, x, z);
      },
      enterPhase(phase: number, seed: number): void {
        e.game_enter_phase(game, phase, seed);
      },
      free(): void {
        e.game_free(game);
      },
      blocks: () =>
        list<Block>(e.game_blocks, 5, (v, a) => ({ x: v[a], z: v[a + 1], width: v[a + 2], depth: v[a + 3], height: v[a + 4] })),
      zombies: () =>
        list<Zombie>(e.game_zombies, 9, (v, a) => ({
          kind: KINDS[v[a]], x: v[a + 1], z: v[a + 2], prevX: v[a + 3], prevZ: v[a + 4],
          yaw: v[a + 5], id: v[a + 6], speed: v[a + 7], sinceHit: v[a + 8],
        })),
      corpses: () =>
        list<Corpse>(e.game_corpses, 9, (v, a) => ({
          kind: KINDS[v[a]], x: v[a + 1], y: v[a + 2], z: v[a + 3],
          rotation: [v[a + 4], v[a + 5], v[a + 6], v[a + 7]], age: v[a + 8],
        })),
      bullets: () => list<Bullet>(e.game_bullets, 4, (v, a) => ({ x: v[a], z: v[a + 1], dx: v[a + 2], dz: v[a + 3] })),
      bombs: () => list<Bomb>(e.game_bombs, 3, (v, a) => ({ x: v[a], z: v[a + 1], timeLeft: v[a + 2] })),
      /** What happened since the last call. */
      takeEvents: () =>
        list<SimEvent>(e.game_events, 5, (v, a) => {
          const at = { x: v[a + 1], z: v[a + 2] };
          switch (v[a]) {
            case 0: return { type: 'shot', ...at, dx: v[a + 3], dz: v[a + 4] };
            case 1: return { type: 'impact', ...at, flesh: v[a + 3] === 1 };
            case 2: return { type: 'kill', ...at, kind: KINDS[v[a + 3]] };
            case 3: return { type: 'explosion', ...at };
            default: return { type: 'hurt' };
          }
        }),
    };
  };

  return { config, rank, settle, newMatch };
}

export type Config = Rules['config'];
export type State = ReturnType<Sim['state']>;
