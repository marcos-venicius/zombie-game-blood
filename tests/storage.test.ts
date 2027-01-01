import { beforeEach, expect, it, vi } from 'vitest';
import { loadSave, refreshSave, writeSave } from '../src/storage';

const KEY = 'zombie-game-blood:v1';
let items: Map<string, string>;
beforeEach(() => {
  items = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => items.set(key, value) });
});

it('keeps the rank earned in another tab', () => {
  writeSave(loadSave(), { pr: 250 });
  const old = loadSave();
  writeSave(loadSave(), { pr: 900, bestPhase: 7 });
  writeSave(old, { pending: null });
  expect(loadSave()).toMatchObject({ pr: 900, bestPhase: 7 });
  expect(old.pr).toBe(900);
});

it('keeps what it has when the storage is empty or blocked', () => {
  const save = loadSave();
  writeSave(save, { pr: 120 });
  items.delete(KEY);
  refreshSave(save);
  expect(save.pr).toBe(120);
  vi.stubGlobal('localStorage', { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } });
  writeSave(save, { volume: 0.5 });
  expect(save).toMatchObject({ pr: 120, volume: 0.5 });
});
