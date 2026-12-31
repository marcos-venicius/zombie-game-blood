const KEY = 'zombie-game-blood:v1';

export interface MatchResult {
  phasesCleared: number;
  rankedKills: number;
}

export interface Save {
  pr: number;
  bestScore: number;
  bestPhase: number;
  /** A match in progress. Still here on load means the page was closed mid-match, and it gets settled then. */
  pending: MatchResult | null;
}

const count = (v: unknown, max = 2 ** 32 - 1) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;

export function loadSave(): Save {
  let raw: any = null;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // Storage blocked or corrupted: start from zero.
  }
  return {
    pr: count(raw?.pr, 3000),
    bestScore: count(raw?.bestScore, Number.MAX_SAFE_INTEGER),
    bestPhase: count(raw?.bestPhase),
    pending: raw?.pending
      ? { phasesCleared: count(raw.pending.phasesCleared), rankedKills: count(raw.pending.rankedKills) }
      : null,
  };
}

export function writeSave(save: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    // Storage blocked: the rank lasts until the page closes.
  }
}
