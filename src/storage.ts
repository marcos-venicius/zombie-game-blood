import { SCENES, type Progress, type SceneName } from './sim';

const KEY = 'zombie-game-blood:v1';

/** How a match is seen: from above, or through the eyes of the soldier. */
export const SIGHTS = ['above', 'eyes'] as const;
export type Sight = (typeof SIGHTS)[number];

/** A match in progress. It goes on from the start of `phase`, on the same map. */
export interface SavedMatch extends Progress {
  scene: SceneName;
  sight: Sight;
  phase: number;
  seed: number;
  phasesCleared: number;
  /** The card for this phase was not chosen yet. */
  choosing: boolean;
}

/** What the player picks before a match. */
export type Place = SceneName | 'random';

export interface Save {
  place: Place;
  sight: Sight;
  pr: number;
  bestScore: number;
  bestPhase: number;
  /** From 0 to 1. */
  volume: number;
  music: number;
  /** How fast the mouse turns the eyes, from 0 to 1. */
  turning: number;
  /** Whether the soldier talks. */
  speech: boolean;
  /** From above, whether the camera is attached to the soldier, instead of giving them room to move. */
  cameraAttached: boolean;
  /** Still here on load means the page was closed mid-match. With no health left, the match is only waiting to be settled. */
  pending: SavedMatch | null;
}

const count = (v: unknown, max = 2 ** 32 - 1) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;

const amount = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : 0);

const level = (v: unknown, otherwise: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : otherwise);

const scene = (v: unknown): SceneName | undefined => SCENES.find((name) => name === v);

const sight = (v: unknown): Sight => SIGHTS.find((name) => name === v) ?? 'above';

const readMatch = (raw: any): SavedMatch => ({
  // Matches saved before there was a choice were on the street.
  scene: scene(raw.scene) ?? 'street',
  sight: sight(raw.sight),
  phase: Math.max(1, count(raw.phase, 9999)),
  seed: count(raw.seed),
  phasesCleared: count(raw.phasesCleared),
  hp: amount(raw.hp, 100),
  bombCooldown: amount(raw.bombCooldown, 60),
  score: count(raw.score, Number.MAX_SAFE_INTEGER),
  kills: count(raw.kills),
  rankedKills: count(raw.rankedKills),
  phaseKills: count(raw.phaseKills),
  medkits: count(raw.medkits),
  medkitIn: amount(raw.medkitIn, 60),
  fury: amount(raw.fury, 1e6),
  minigunsTaken: count(raw.minigunsTaken),
  minigun: count(raw.minigun),
  fuel: count(raw.fuel),
  // Matches saved before the fuel existed wait for the first can like a new one.
  fuelIn: amount(raw.fuelIn ?? 25, 60),
  cards: count(raw.cards),
  choosing: raw.choosing === true,
});

function stored(): unknown {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // Storage blocked or corrupted: start from zero.
    return null;
  }
}

export function loadSave(raw: any = stored()): Save {
  return {
    place: scene(raw?.place) ?? 'random',
    sight: sight(raw?.sight),
    pr: count(raw?.pr, 3000),
    bestScore: count(raw?.bestScore, Number.MAX_SAFE_INTEGER),
    bestPhase: count(raw?.bestPhase),
    volume: level(raw?.volume, 0.8),
    music: level(raw?.music, 0.7),
    turning: level(raw?.turning, 0.4),
    speech: raw?.speech !== false,
    cameraAttached: raw?.cameraAttached !== false,
    pending: raw?.pending ? readMatch(raw.pending) : null,
  };
}

/** Brings what another tab saved since. Without it, this one would write its old rank over the new one. */
export function refreshSave(save: Save): void {
  const raw = stored();
  if (raw) Object.assign(save, loadSave(raw));
}

/** Writes only these changes, and keeps the rest as it is stored. */
export function writeSave(save: Save, changes: Partial<Save>): void {
  refreshSave(save);
  Object.assign(save, changes);
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // Storage blocked: the progress lasts until the page closes.
  }
}
