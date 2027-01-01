import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { CARDS, loadRules, takenCards, type SimInput } from '../src/sim';

// The rules have their own tests, in Blood. These check the bridge: that each number arrives in the right place.
const rules = await loadRules(readFileSync(new URL('../src/zombie.wasm', import.meta.url)));
const still: SimInput = { moveX: 0, moveZ: 0, aimX: 0, aimZ: 0, firing: false, bomb: null, heal: false, light: null, camera: { x: 0, z: 0 }, eyes: false };

it('reads the configuration and the ranking', () => {
  expect(rules.config.step).toBeCloseTo(1 / 60);
  expect(rules.config.zombies.tank).toEqual({ radius: 0.85, height: 2.6 });
  expect(rules.rank(2950)).toEqual({ level: 29, rank: 5, tier: 5, entryCost: 100, progress: 50 });
  expect(rules.settle(505, { phasesCleared: 1, rankedKills: 20, score: 3999 })).toEqual({ phasePr: 10, killPr: 1, scorePr: 3, cost: 20, newPr: 499, delta: -6 });
});

it('plays: moves, shoots, bombs and reports it all', () => {
  const sim = rules.newMatch(1, 7, 'street');
  const before = sim.state();
  expect(before).toMatchObject({ phase: 1, status: 'running', hp: 100, holdSeconds: 10, phasesCleared: 0, boss: null });
  expect(before.width * before.depth).toBeGreaterThan(50 * 60);
  expect(before.player).toMatchObject(before.start);
  expect(sim.blocks().length).toBeGreaterThan(20);
  expect(sim.zombies().length).toBe(23);
  const { x, z } = before.player;
  sim.step({ ...still, moveX: 1, aimX: x, aimZ: z - 10, firing: true, bomb: { x: x + 3, z: z - 6 } });
  const after = sim.state();
  expect(after.player.x).toBeGreaterThan(x);
  expect(after.bombCooldown).toBe(8);
  expect(sim.bombs()[0].x).toBeCloseTo(x + 3);
  expect(sim.bullets()[0].dz).toBeCloseTo(-1, 2);
  expect(sim.takeEvents().map((e) => e.type)).toEqual(['shot']);
  expect(sim.takeEvents()).toEqual([]);
  for (let i = 0; i < 95; i++) sim.step(still);
  expect(sim.takeEvents().some((e) => e.type === 'explosion')).toBe(true);
  sim.enterPhase(4, 9);
  expect(sim.state()).toMatchObject({ phase: 4, holdSeconds: 13, phasesCleared: 3 });
  sim.free();
});

it('continues a saved match on the same map', () => {
  const saved = { hp: 42.5, bombCooldown: 3, score: 5_000_000_000, kills: 640, rankedKills: 500, phaseKills: 199, medkits: 2, medkitIn: 1.5, fury: 12.5, minigunsTaken: 2, minigun: 0, fuel: 1, fuelIn: 30, cards: 0 };
  const first = rules.newMatch(4, 77, 'street');
  const map = first.blocks();
  first.free();
  const sim = rules.newMatch(4, 77, 'street', saved);
  expect(sim.state()).toMatchObject({ ...saved, phase: 4, status: 'running', phasesCleared: 3, held: 0 });
  expect(sim.blocks()).toEqual(map);
  sim.step({ ...still, heal: true });
  expect(sim.state()).toMatchObject({ hp: 42.5, medkits: 2, healing: rules.config.medkit.use });
  expect(sim.takeEvents().map((e) => e.type)).toEqual(['bandage']);
  for (let i = 0; i < 100; i++) sim.step(still);
  expect(sim.state()).toMatchObject({ medkits: 1, healing: 0 });
  expect(sim.takeEvents().some((e) => e.type === 'heal')).toBe(true);
  expect(sim.medkits()[0].timeLeft).toBeGreaterThan(39);
  sim.free();
});

it('takes the totals to the next phase', () => {
  const saved = { hp: 42.5, bombCooldown: 3, score: 90, kills: 9, rankedKills: 9, phaseKills: 9, medkits: 2, medkitIn: 12.5, fury: 7, minigunsTaken: 1, minigun: 5, fuel: 2, fuelIn: 9, cards: 0 };
  const sim = rules.newMatch(4, 77, 'street', saved);
  sim.enterPhase(6, 1);
  expect(sim.state()).toMatchObject({ ...saved, phaseKills: 0 });
  sim.free();
});

it('drops a minigun, hands it over and shoots with it', () => {
  const full = { hp: 100, bombCooldown: 0, score: 0, kills: 0, rankedKills: 0, phaseKills: 0, medkits: 0, medkitIn: 20, fury: 55, minigunsTaken: 2, minigun: 0, fuel: 1, fuelIn: 30, cards: 0 };
  const waiting = rules.newMatch(1, 7, 'street', full);
  waiting.step(still);
  expect(waiting.state()).toMatchObject({ fury: 55, furyNeeded: 55 });
  expect(waiting.minigun()!.timeLeft).toBeCloseTo(20);
  expect(waiting.takeEvents().map((e) => e.type)).toEqual(['landed']);
  waiting.free();
  const armed = rules.newMatch(1, 7, 'street', { ...full, fury: 0, minigun: 5 });
  armed.step({ ...still, firing: true });
  expect(armed.takeEvents()[0]).toMatchObject({ type: 'shot', heavy: true });
  expect(armed.state().minigun).toBe(4);
  for (let i = 0; i < 12; i++) armed.step({ ...still, firing: true });
  expect(armed.takeEvents().some((e) => e.type === 'broke')).toBe(true);
  expect(armed.state().minigun).toBe(0);
  armed.free();
});

it('finds fuel, lights a wall of fire and burns who touches it', () => {
  const ready = { hp: 100, bombCooldown: 0, score: 0, kills: 0, rankedKills: 0, phaseKills: 0, medkits: 0, medkitIn: 20, fury: 0, minigunsTaken: 0, minigun: 0, fuel: 1, fuelIn: 0, cards: 0 };
  const sim = rules.newMatch(1, 7, 'street', ready);
  const { x, z } = sim.state().player;
  const line = { from: { x: x - 5, z: z - 3 }, to: { x: x + 5, z: z - 4 } };
  sim.step({ ...still, light: line });
  expect(sim.state().fuel).toBe(0);
  expect(sim.fuel()!.timeLeft).toBeCloseTo(35);
  const [wall] = sim.walls();
  expect(wall.from.x).toBeCloseTo(line.from.x);
  expect(wall.to.z).toBeCloseTo(line.to.z);
  expect(wall.timeLeft).toBeCloseTo(rules.config.wall.seconds, 1);
  const lit = sim.takeEvents().find((e) => e.type === 'lit')!;
  expect(lit.to.x).toBeCloseTo(line.to.x);
  sim.free();

  // The horde walks into a wall lit at the player's feet.
  const horde = rules.newMatch(1, 7, 'street', ready);
  let burning = false;
  let burned = false;
  for (let i = 0; i < 60 * 40 && !burned; i++) {
    const { player, status, fuel } = horde.state();
    if (status !== 'running') break;
    const near = horde.zombies().some((one) => Math.hypot(one.x - player.x, one.z - player.z) < 5);
    horde.step({ ...still, light: near && fuel ? { from: { x: player.x - 5, z: player.z }, to: { x: player.x + 5, z: player.z } } : null });
    burning ||= horde.zombies().some((one) => one.burning > 0);
    burned ||= horde.takeEvents().some((e) => e.type === 'kill' && e.burned);
  }
  expect(burning && burned).toBe(true);
  expect(horde.corpses().some((c) => c.burned)).toBe(true);
  horde.free();
});

it('keeps 300 zombies well under the 16 ms of a frame', () => {
  let sim = rules.newMatch(61, 9, 'street');
  const times: number[] = [];
  for (let i = 0; times.length < 600 && i < 6000; i++) {
    // Starts over whenever the horde kills the player.
    if (sim.state().status === 'dead') {
      sim.free();
      sim = rules.newMatch(61, 9 + i, 'street');
    }
    const t = performance.now();
    sim.step({ ...still, aimX: Math.sin(i / 30) * 40, aimZ: Math.cos(i / 30) * 40, firing: true });
    const alive = sim.zombies().length;
    if (alive >= 280) times.push(performance.now() - t);
  }
  sim.free();
  expect(times.length).toBe(600);
  times.sort((a, b) => a - b);
  console.log(`280 to 300 zombies: median ${times[300].toFixed(2)} ms, p99 ${times[594].toFixed(2)} ms`);
  expect(times[300]).toBeLessThan(4);
});

it('counts kills in a row', () => {
  const sim = rules.newMatch(1, 7, 'street');
  expect(sim.state().streak).toEqual({ kills: 0, times: 1, left: 0 });
  let best = sim.state().streak;
  for (let i = 0; i < 60 * 40 && sim.state().status === 'running' && best.kills < 2; i++) {
    const { player } = sim.state();
    const [near] = sim.zombies().sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
    sim.step({ ...still, aimX: near?.x ?? 0, aimZ: near?.z ?? 0, firing: true });
    best = sim.state().streak;
  }
  expect(best).toMatchObject({ kills: 2, times: 1 });
  expect(best.left).toBeCloseTo(1, 1);
  sim.free();
});

it('brings a boss that charges and one that calls the dead', () => {
  const fights = [
    [10, 'charger', ['aimed', 'charged'], ['aim', 'charge']],
    [15, 'summoner', ['called', 'portal'], ['call']],
  ] as const;
  for (const [phase, kind, events, acts] of fights) {
    const seen = new Set<string>();
    for (let seed = 1; seed < 9; seed++) {
      const sim = rules.newMatch(phase, seed, 'street');
      expect(sim.state().boss).toMatchObject({ kind, act: 'walk', progress: 0 });
      expect(rules.config.zombies[kind].height).toBeGreaterThan(rules.config.zombies.tank.height);
      for (let i = 0; i < 60 * 40 && sim.state().status === 'running'; i++) {
        sim.step(still);
        for (const e of sim.takeEvents()) seen.add(e.type);
        const boss = sim.state().boss!;
        seen.add(boss.act);
        if (boss.act === 'charge') expect(Math.hypot(boss.dx, boss.dz)).toBeCloseTo(1, 3);
      }
      sim.free();
    }
    for (const name of [...events, ...acts]) expect(seen).toContain(name);
    expect(seen).not.toContain('spat');
  }
});

it('brings a boss that spits acid', () => {
  const sim = rules.newMatch(5, 7, 'street');
  const { boss } = sim.state();
  expect(boss!.hp).toBe(boss!.maxHp);
  expect(sim.zombies().filter((z) => z.kind === 'boss')).toHaveLength(1);
  expect(sim.takeEvents()).toEqual([{ type: 'roar', x: expect.closeTo(boss!.x, 3), z: expect.closeTo(boss!.z, 3) }]);
  expect(rules.config.zombies.boss.height).toBeGreaterThan(rules.config.zombies.tank.height);
  sim.free();
  const seen = new Set<string>();
  let puddle = 0;
  // Who stands still may die to the others before the acid lands, so it takes a few matches.
  for (let seed = 1; seed < 9; seed++) {
    const match = rules.newMatch(5, seed, 'street');
    for (let i = 0; i < 60 * 40 && match.state().status === 'running'; i++) {
      match.step(still);
      for (const e of match.takeEvents()) seen.add(e.type);
      const [spit] = match.spits();
      if (spit) {
        expect(spit.flight).toBeGreaterThan(0.7);
        expect(spit.timeLeft).toBeLessThanOrEqual(spit.flight);
      }
      puddle = Math.max(puddle, match.puddles()[0]?.timeLeft ?? 0);
    }
    match.free();
  }
  expect(puddle).toBeCloseTo(rules.config.acid.seconds, 1);
  expect([...seen]).toEqual(expect.arrayContaining(['spat', 'splash', 'hurt']));
});

it('offers cards, takes one and keeps it', () => {
  expect(rules.offer(2, 0, 5)).toEqual(rules.offer(2, 0, 5));
  const offer = rules.offer(2, 0, 5);
  expect(offer).toHaveLength(3);
  for (const card of offer) expect(CARDS).toContain(card.name);
  const sim = rules.newMatch(2, 5, 'street');
  expect(sim.state()).toMatchObject({ cards: 0, bombRecharge: 8, fuelCarried: 2, minigunShots: 300, fuel: 0 });
  for (const card of ['bomber', 'tank', 'barrel', 'barrel', 'napalm', 'napalm'] as const) sim.takeCard(card);
  const { cards, ...state } = sim.state();
  expect(state).toMatchObject({ bombRecharge: 6.5, fuelCarried: 3, minigunShots: 500, fuel: 1 });
  const taken = [{ name: 'bomber', level: 1 }, { name: 'napalm', level: 1 }, { name: 'tank', level: 1 }, { name: 'barrel', level: 2 }];
  expect(takenCards(cards)).toEqual(taken);
  const again = rules.newMatch(3, 5, 'street', { ...state, cards, fuel: 3, minigun: 450 });
  expect(again.state()).toMatchObject({ cards, fuel: 3, minigun: 450 });
  const all = Array.from({ length: 40 }, (_, seed) => rules.offer(9, cards, seed)).flat();
  expect(all.find((card) => card.name === 'barrel')).toEqual({ name: 'barrel', level: 2, most: 3 });
  expect(all.some((card) => card.name === 'napalm')).toBe(false);
  again.step({ ...still, bomb: { x: 0, z: 0 } });
  sim.free();
  again.free();
});

it('plays in the cemetery, and gives its graves', () => {
  const sim = rules.newMatch(4, 21, 'cemetery');
  expect(sim.scene).toBe('cemetery');
  const graves = sim.graves();
  expect(graves.length).toBeGreaterThan(3);
  for (const { dx, dz } of graves) expect(Math.hypot(dx, dz)).toBeCloseTo(1);
});
