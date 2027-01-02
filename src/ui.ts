import type { BossKind, Card, CardName, Config, Item, Point, RankInfo, Settlement, State } from './sim';
import type { Cue } from './sound';
import { draw as drawCard } from './share';
import type { Place, Save, Sight } from './storage';

const EMBLEMS = import.meta.glob<string>('./assets/ui/*.webp', { eager: true, query: '?url', import: 'default' });

const CARD_ART = import.meta.glob<string>('./assets/cards/*.webp', { eager: true, query: '?url', import: 'default' });

const $ = (id: string) => document.getElementById(id)!;
const number = new Intl.NumberFormat('pt-BR');
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + number.format(Math.abs(n));
const RANKS = [
  { name: 'Bronze', color: '#c07a48', emblem: 'bronze' },
  { name: 'Prata', color: '#b9c2cb', emblem: 'silver' },
  { name: 'Ouro', color: '#dcb13c', emblem: 'gold' },
  { name: 'Platina', color: '#7fc4bb', emblem: 'platinum' },
  { name: 'Diamante', color: '#7db4f0', emblem: 'diamond' },
  { name: 'Mestre', color: '#ff4a2e', emblem: 'master' },
];
const BOSS_NAMES: Record<BossKind, string> = { boss: 'Cuspidor', charger: 'Investida', summoner: 'Invocador' };
const TIERS = 5;
const PR_PER_TIER = 100;
const nameOf = (r: RankInfo) => RANKS[r.rank].name;
const labelOf = (r: RankInfo) => `${nameOf(r)} ${r.tier}`;
const emblemOf = (r: RankInfo) => EMBLEMS[`./assets/ui/${RANKS[r.rank].emblem}.webp`];

/** Plays a sound of the menus. main.ts connects it, so this file knows nothing about audio. */
let cue: (name: Cue, rate?: number, gain?: number) => void = () => {};
export const onCue = (play: typeof cue) => void (cue = play);

/** Runs an animation from the start, even if it is still running. */
function replay(el: Element, name: string): void {
  el.classList.remove(name);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(name);
}

/** What each card says. The numbers mirror the CARD_ ones in sim/config.blood. */
const CARD_TEXT: Record<CardName, { title: string; effect: string }> = {
  piercing: { title: 'Munição perfurante', effect: 'O tiro atravessa mais 1 zumbi' },
  trigger: { title: 'Dedo leve', effect: 'Atira 15% mais rápido' },
  bomber: { title: 'Bombardeio rápido', effect: 'A bomba recarrega 1,5 s antes' },
  napalm: { title: 'Napalm', effect: 'A bomba deixa o chão em chamas por 3 s' },
  boots: { title: 'Botas leves', effect: 'Você corre 8% mais rápido' },
  vest: { title: 'Colete', effect: 'Você recebe 12% menos dano' },
  coldblood: { title: 'Sangue frio', effect: 'Recupera 5 de vida a cada 30 mortes' },
  tank: { title: 'Tanque extra', effect: 'Carrega mais 1 galão, e já vem cheio' },
  barrel: { title: 'Cano reforçado', effect: 'A metralhadora vem com mais 100 tiros' },
  rubberboots: { title: 'Bota de borracha', effect: 'O ácido machuca só a metade' },
  rhythm: { title: 'Ritmo de guerra', effect: 'A sequência de mortes dura mais 1 s' },
};
/** The cards ignore clicks for this long, because the player was shooting a moment ago. */
const CARDS_DEAF_MS = 600;
const FUEL_ICON =
  '<svg viewBox="0 0 24 24"><path d="M13 1c1 4-1 5.500-3 8-.8-1-1-2-1-3.200C6 8.500 4 11.500 4 15a8 8 0 0 0 16 0c0-3-1.500-5-2.500-6.500-.3 1.500-1 2.500-2 3C16 8 15.500 4 13 1zM12 21a3.800 3.800 0 0 1-3.800-3.800c0-2 1.800-3.200 2.800-5.200 2.500 1.500 4.800 3 4.800 5.200A3.800 3.800 0 0 1 12 21z" /></svg>';

/** How long the whole HUD shows when a phase begins. */
const FULL_HUD_MS = 2500;
const MAX_POPS = 14;
/** Kills in a row before the counter shows, so it isn't there all the time. */
const STREAK_SHOWN = 5;
/** From the ground to the screen, in pixels. */
type Project = (x: number, z: number) => { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

export class Hud {
  private readonly text = new Map<string, string>();
  private score = 0;
  private hp = 0;
  private ready = true;
  private medkits = -1;
  private fuel = -1;
  private fury = 0;
  private times = 1;
  private compactTimer = 0;
  private firstPerson = false;

  constructor(private readonly config: Config) {}

  /** Seen through the eyes of the soldier. */
  set eyes(on: boolean) {
    this.firstPerson = on;
    $('hud').classList.toggle('eyes', on);
    $('hint-how').textContent = on ? 'Segure o botão direito e arraste para o lado' : 'Segure o botão esquerdo e arraste';
    $('hint-what').textContent = on ? 'para abrir o fogo à sua frente.' : 'para traçar o fogo.';
  }

  /** The notebook is open over it. */
  targeting(on: boolean): void {
    $('hud').classList.toggle('behind', on);
  }

  /** The bomb was called before it was ready. */
  noBomb(): void {
    replay($('bomb-slot'), 'denied');
  }

  show(visible: boolean): void {
    $('hud').hidden = !visible;
    if (!visible) $('danger').classList.remove('on');
  }

  /** A phase begins: everything shows for a moment, then shrinks to the corners and leaves the view free. */
  phase({ phase, boss }: State, again = false): void {
    if (boss) this.banner(again ? `${BOSS_NAMES[boss.kind]}: tente de novo` : `Chefão: ${BOSS_NAMES[boss.kind]}`, 2200, 'boss');
    else this.banner(`Fase ${phase}`, 1400);
    $('hud').classList.remove('compact');
    clearTimeout(this.compactTimer);
    this.compactTimer = window.setTimeout(() => $('hud').classList.add('compact'), FULL_HUD_MS);
  }

  update(sim: State, medkits: Point[], minigun: Item | undefined, fuel: Item | undefined, project: Project): void {
    const { goal, player, boss } = sim;
    // The number runs after the real score instead of jumping to it.
    const gap = sim.score - this.score;
    if (gap < 0) this.score = sim.score;
    else if (gap > 0) this.score += Math.max(1, Math.ceil(gap * 0.18));
    this.set('score', number.format(Math.min(this.score, sim.score)));
    this.set('kills', number.format(sim.kills));
    this.set('phase', `Fase ${sim.phase}`);

    const left = Math.ceil(sim.holdSeconds - sim.held);
    this.set(
      'objective',
      boss ? (sim.status === 'cleared' ? 'Chefão derrotado' : 'Mate o chefão') : sim.status === 'cleared' ? 'Zona conquistada' : sim.inZone ? `Segure por ${left} s` : sim.held > 0 ? `Volte ao X, faltam ${left} s` : `Chegue ao X e segure ${left} s`,
    );
    this.fill('zone-bar', sim.held / sim.holdSeconds);
    $('mission').classList.toggle('no-zone', !!boss);
    $('boss').hidden = !boss || sim.status !== 'running';
    if (boss) {
      this.set('boss-name', BOSS_NAMES[boss.kind]);
      this.fill('boss-bar', boss.hp / boss.maxHp);
      // Falls behind like the one of the player.
      this.fill('boss-ghost', boss.hp / boss.maxHp);
      $('boss').classList.toggle('angry', boss.hp < boss.maxHp / 2);
    }
    $('mission').classList.toggle('active', sim.inZone && sim.status === 'running');

    this.set('hp', String(Math.ceil(sim.hp)));
    this.fill('hp-bar', sim.hp / this.config.player.maxHp);
    // Falls behind the real life by a CSS transition, showing how much a hit took.
    this.fill('hp-ghost', sim.hp / this.config.player.maxHp);
    if (sim.hp < this.hp) replay($('vitals'), 'hit');
    this.hp = sim.hp;
    const low = sim.hp <= 30 && sim.status === 'running';
    $('vitals').classList.toggle('low', low);
    $('danger').classList.toggle('on', low);
    // The death scene has the screen for itself.
    $('hud').classList.toggle('ended', sim.status === 'dead');

    const healing = sim.healing > 0 && sim.status !== 'dead';
    if (sim.medkits !== this.medkits) {
      this.medkits = sim.medkits;
      [...$('medkits').children].forEach((el, i) => el.classList.toggle('full', i < sim.medkits));
      $('medkit-slot').classList.toggle('empty', sim.medkits === 0);
    }
    if ($('fuel').childElementCount !== sim.fuelCarried) {
      $('fuel').innerHTML = FUEL_ICON.repeat(sim.fuelCarried);
      this.fuel = -1;
    }
    if (sim.fuel !== this.fuel) {
      this.fuel = sim.fuel;
      [...$('fuel').children].forEach((el, i) => el.classList.toggle('full', i < sim.fuel));
      $('fuel-slot').classList.toggle('empty', sim.fuel === 0);
    }
    // Calls for the key when a medkit would not be wasted.
    $('medkit-slot').classList.toggle('useful', !healing && sim.medkits > 0 && sim.hp <= this.config.player.maxHp - this.config.medkit.heal);

    const above = project(player.x, player.z);
    this.gauge('healing', above, 0.085, healing ? 1 - sim.healing / this.config.medkit.use : 0);
    this.gauge('gun-wear', above, 0.105, sim.status === 'dead' ? 0 : sim.minigun / sim.minigunShots);

    this.updateFury(sim, minigun);
    this.updateStreak(sim, above);

    const ready = sim.bombCooldown <= 0;
    this.set('bomb', ready ? 'pronta' : `${Math.ceil(sim.bombCooldown)} s`);
    $('bomb-dial').style.setProperty('--left', String(sim.bombCooldown / sim.bombRecharge));
    $('bomb-slot').classList.toggle('waiting', !ready);
    if (ready && !this.ready) replay($('bomb-slot'), 'ready');
    this.ready = ready;

    const radius = this.config.zoneRadius;
    this.point('pointer', boss ?? goal, project, player, boss ? this.config.zombies[boss.kind].radius : radius, sim.status === 'running');
    const nearest = medkits.reduce<Point | null>((a, b) => (a && distance(a, player) <= distance(b, player) ? a : b), null);
    this.point('gun-pointer', minigun ?? goal, project, player, 0, sim.status === 'running' && !!minigun);
    this.point('fuel-pointer', fuel ?? goal, project, player, 0, sim.status === 'running' && !!fuel && sim.fuel < sim.fuelCarried);
    this.point('kit-pointer', nearest ?? goal, project, player, 0, sim.status === 'running' && !!nearest && sim.medkits < this.config.medkit.carried);
  }

  /** A small bar over the soldier, `lift` of the screen's height above the feet. Hidden while empty. */
  private gauge(id: string, { x, y }: { x: number; y: number }, lift: number, amount: number): void {
    const el = $(id);
    el.hidden = amount <= 0;
    if (el.hidden) return;
    el.style.transform = `translate(${x}px, ${y - innerHeight * lift}px) translate(-50%, -50%)`;
    (el.firstElementChild as HTMLElement).style.transform = `scaleX(${amount})`;
  }

  private updateFury(sim: State, minigun: Item | undefined): void {
    const armed = sim.minigun > 0;
    this.set('fury-name', armed ? 'Metralhadora' : minigun ? 'Pegue a arma' : 'Fúria');
    this.set('fury-count', armed ? String(sim.minigun) : minigun ? `${Math.ceil(minigun.timeLeft)} s` : `${Math.floor(sim.fury)}/${sim.furyNeeded}`);
    this.fill('fury-bar', armed ? sim.minigun / sim.minigunShots : sim.fury / sim.furyNeeded);
    $('fury').classList.toggle('armed', armed);
    $('gun-wear').classList.toggle('low', sim.minigun <= sim.minigunShots * 0.25);
    $('fury').classList.toggle('waiting-gun', !!minigun);
    if (sim.fury < this.fury && sim.fury > 0) replay($('fury'), 'hit');
    this.fury = sim.fury;
  }

  private updateStreak({ streak, status }: State, above: { x: number; y: number }): void {
    const { kills, times, left } = streak;
    const on = kills >= STREAK_SHOWN;
    $('streak').classList.toggle('on', on);
    // Fades out with the last numbers instead of dropping to zero.
    if (on) {
      this.set('streak-times', `x${times}`);
      this.set('streak-kills', `${number.format(kills)} seguidas`);
      $('streak').dataset.times = String(times);
    }
    this.fill('streak-bar', left);
    $('streak').classList.toggle('ending', on && left < 0.35);
    if (times > this.times && status === 'running') {
      replay($('streak'), 'up');
      this.float({ x: above.x, y: above.y - innerHeight * 0.13 }, `Pontos x${times}`, 'streak');
      cue('tick', 0.8 + times * 0.2, 1.6);
    } else if (times < this.times) replay($('streak'), 'hit');
    this.times = times;
  }

  /** An arrow that rides the edge of the screen while its target is out of sight. */
  private point(id: string, target: Point, project: Project, player: Point, radius: number, wanted: boolean): void {
    const at = project(target.x, target.z);
    const { innerWidth: w, innerHeight: h } = window;
    const pointer = $(id);
    // The whole panels at the top cover what is under them.
    const compact = $('hud').classList.contains('compact');
    const top = compact ? 40 : Math.max(120, h * 0.16);
    // Below the life of the boss, too.
    const margin = compact ? Math.max(64, h * 0.08) + ($('boss').hidden ? 0 : $('boss').getBoundingClientRect().bottom - 16) : Math.max(160, h * 0.21);
    const inside = at.x > 40 && at.x < w - 40 && at.y > (radius ? 40 : top) && at.y < h - 40;
    // From the eyes, what is ahead can be behind something: it is marked until it is near.
    const marked = this.firstPerson && inside && distance(target, player) > radius + 7;
    pointer.hidden = !wanted || (inside && !marked);
    pointer.classList.toggle('marked', marked);
    if (pointer.hidden) return;
    if (marked) {
      this.set(`${id}-distance`, `${Math.round(distance(target, player) - radius)} m`);
      pointer.style.transform = `translate(${at.x}px, ${at.y - h * 0.09}px) translate(-50%, -100%)`;
      (pointer.firstElementChild as SVGElement).style.transform = 'rotate(90deg)';
      return;
    }
    const dx = at.x - w / 2;
    const dy = at.y - h / 2;
    const fit = Math.min((w / 2 - 60) / Math.abs(dx || 1), (h / 2 - margin) / Math.abs(dy || 1));
    pointer.style.transform = `translate(${w / 2 + dx * fit}px, ${h / 2 + dy * fit}px) translate(-50%, -50%)`;
    (pointer.firstElementChild as SVGElement).style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    this.set(`${id}-distance`, `${Math.max(0, Math.round(distance(target, player) - radius))} m`);
  }

  /** Points rising from where they were earned. */
  pop(at: { x: number; y: number }, points: number): void {
    if (this.float(at, `+${number.format(points)}`, points >= 100 ? 'large' : '')) replay($('score'), 'bump');
  }

  medkit(event: 'pickup' | 'heal', at: { x: number; y: number }): void {
    replay($('medkit-slot'), event === 'pickup' ? 'gained' : 'used');
    this.float(at, event === 'pickup' ? '+1 kit' : `+${this.config.medkit.heal} de vida`, 'health');
    if (event === 'heal') $('healed').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
  }

  /** Life given back by a card. */
  mended(life: number, at: { x: number; y: number }): void {
    this.float(at, `+${life} de vida`, 'health');
  }

  fuelTaken(at: { x: number; y: number }): void {
    replay($('fuel-slot'), 'gained');
    this.float(at, '+1 parede de fogo', 'fire');
  }

  /** The key was pressed with nothing to burn. */
  noFuel(): void {
    replay($('fuel-slot'), 'denied');
  }

  /** While the player chooses where the fire goes. */
  drawing(on: boolean): void {
    $('hint').hidden = !on;
    $('fuel-slot').classList.toggle('active', on);
  }

  private float(at: { x: number; y: number }, text: string, kind: string): boolean {
    const pops = $('pops');
    if (pops.childElementCount >= MAX_POPS) return false;
    const el = document.createElement('b');
    el.textContent = text;
    el.className = kind;
    el.addEventListener('animationend', () => el.remove());
    pops.append(el);
    // The style sheet zooms the text on large screens, and its position with it.
    const zoom = Number(getComputedStyle(el).zoom) || 1;
    el.style.left = `${at.x / zoom}px`;
    el.style.top = `${at.y / zoom}px`;
    return true;
  }

  banner(text: string, ms: number, kind = ''): void {
    const el = $('banner');
    el.innerHTML = `<span>${text}</span>`;
    el.className = `on ${kind}`;
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => el.classList.remove('on'), ms);
  }
  private bannerTimer = 0;

  hurt(): void {
    $('hurt').animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
  }

  private set(id: string, value: string): void {
    if (this.text.get(id) === value) return;
    this.text.set(id, value);
    $(id).textContent = value;
  }

  private fill(id: string, amount: number): void {
    $(id).style.transform = `scaleX(${Math.max(0, Math.min(1, amount))})`;
  }
}

/** The emblem, name and progress of a rank. setRank changes it afterwards. */
const RANK_PANEL = `
  <div class="rank" id="rank">
    <img id="rank-emblem" alt="">
    <div class="grow">
      <div class="row"><h2 id="rank-name"></h2><span><b id="rank-pr"></b> / ${PR_PER_TIER} PR</span></div>
      <div class="bar pr"><i id="rank-bar"></i></div>
      <div class="pips">${'<i></i>'.repeat(TIERS)}</div>
    </div>
  </div>`;

function setRank(rank: RankInfo, progress = rank.progress): void {
  const label = labelOf(rank);
  if ($('rank-name').textContent !== label) {
    $('rank').style.setProperty('--rank', RANKS[rank.rank].color);
    ($('rank-emblem') as HTMLImageElement).src = emblemOf(rank);
    $('rank-name').textContent = label;
    document.querySelectorAll('.pips i').forEach((pip, i) => pip.classList.toggle('done', i < rank.tier));
  }
  $('rank-pr').textContent = String(Math.floor(progress));
  $('rank-bar').style.transform = `scaleX(${Math.min(1, progress / PR_PER_TIER)})`;
}

const LADDER = (current: RankInfo) =>
  `<div class="ladder">${RANKS.map(
    (r, i) => `<figure class="${i === current.rank ? 'current' : i < current.rank ? 'done' : ''}"><img src="${EMBLEMS[`./assets/ui/${r.emblem}.webp`]}" alt=""><figcaption>${r.name}</figcaption></figure>`,
  ).join('')}</div>`;

const keysOf = (sight: Sight) => `
  <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>mover</dd>
  <dt><kbd>Mouse</kbd></dt><dd>${sight === 'eyes' ? 'olhar e mirar' : 'mirar'}</dd>
  <dt><kbd>Botão esquerdo</kbd></dt><dd>atirar</dd>
  <dt><kbd>Botão direito</kbd></dt><dd>${sight === 'eyes' ? 'notebook da bomba: clique no mapa' : 'chamar a bomba'}</dd>
  <dt><kbd>E</kbd></dt><dd>usar kit médico</dd>
  <dt><kbd>F</kbd></dt><dd>parede de fogo: arraste com o botão ${sight === 'eyes' ? 'direito' : 'esquerdo'}</dd>
  <dt><kbd>Esc</kbd></dt><dd>pausar</dd>`;

/** Grows by one with each screen, so an animation knows when its screen is gone. */
let screenId = 0;

function show(kind: string, html: string, actions: Record<string, () => void>): void {
  screenId++;
  closeCeremony();
  const screen = $('screen');
  screen.className = kind;
  screen.innerHTML = `<div class="sheet">${html}</div>`;
  screen.hidden = false;
  for (const [id, action] of Object.entries(actions)) {
    const button = $(id);
    button.addEventListener('pointerenter', () => cue('tick', 0.8, 0.4));
    button.addEventListener('click', () => {
      cue('click');
      action();
    });
  }
  screen.querySelector<HTMLButtonElement>('button.primary')?.focus();
}

// The arrows walk through the buttons, like in any game menu.
window.addEventListener('keydown', (e) => {
  const way = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.code];
  // To the sides, the arrows belong to the volume controls.
  if ($('screen').hidden || !way || (e.target instanceof HTMLInputElement && e.code !== 'ArrowDown' && e.code !== 'ArrowUp')) return;
  const buttons = [...document.querySelectorAll<HTMLButtonElement>($('ceremony').hidden ? '#screen button' : '#ceremony button')];
  const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
  buttons[at < 0 ? 0 : (at + way + buttons.length) % buttons.length]?.focus();
  cue('tick', 0.8, 0.4);
});

export interface Settings {
  volume: number;
  music: number;
  turning: number;
  speech: boolean;
  cameraAttached: boolean;
}
export type SetSetting = <Which extends keyof Settings>(which: Which, value: Settings[Which]) => void;

/** The places a match can happen in, as the menu shows them. */
const PLACES: Record<Place, { name: string; where: string }> = {
  random: { name: 'Aleatório', where: '' },
  street: { name: 'Avenida', where: 'na avenida' },
  cemetery: { name: 'Cemitério', where: 'no cemitério' },
};

const placePicker = (chosen: Place) =>
  `<fieldset class="places"><legend>Onde jogar</legend>${Object.entries(PLACES)
    .map(([place, { name }]) => `<label class="${place}"><input type="radio" name="place" value="${place}" ${place === chosen ? 'checked' : ''}><span>${name}</span></label>`)
    .join('')}</fieldset>`;

const SIGHTS: Record<Sight, string> = { above: 'De cima', eyes: 'Primeira pessoa' };

const sightPicker = (chosen: Sight) =>
  `<fieldset class="places sights"><legend>Como jogar</legend>${Object.entries(SIGHTS)
    .map(([sight, name]) => `<label class="${sight}"><input type="radio" name="sight" value="${sight}" ${sight === chosen ? 'checked' : ''}><span>${name}</span></label>`)
    .join('')}</fieldset>`;

const settings = ({ volume, music, turning, speech, cameraAttached }: Settings) => {
  const slider = (id: string, name: string, value: number) =>
    `<label>${name}<input id="${id}" type="range" min="0" max="1" step="0.05" value="${value}"></label>`;
  return `<div class="volumes">${slider('volume', 'Efeitos', volume)}${slider('music', 'Música', music)}${slider('turning', 'Mouse', turning)}
    <label>Falas<input id="speech" type="checkbox" ${speech ? 'checked' : ''}></label>
    <label class="wide"><input id="cameraAttached" type="checkbox" ${cameraAttached ? 'checked' : ''}>Câmera de cima presa ao soldado</label></div>`;
};

function onSettings(change: SetSetting): void {
  for (const which of ['volume', 'music', 'turning'] as const) {
    const input = $(which) as HTMLInputElement;
    input.addEventListener('input', () => change(which, input.valueAsNumber));
    if (which === 'volume') input.addEventListener('change', () => cue('click'));
  }
  for (const which of ['speech', 'cameraAttached'] as const) {
    const box = $(which) as HTMLInputElement;
    box.addEventListener('change', () => {
      change(which, box.checked);
      cue('click');
    });
  }
}

/** Steps through an animation. After skip(), everything left happens at once. */
class Sequence {
  private readonly screen = screenId;
  private skipped = false;

  skip(): void {
    this.skipped = true;
  }

  /** False once another screen took the place of this one. */
  get alive(): boolean {
    return this.screen === screenId;
  }

  /** Calls `draw` with a number from 0 to 1 until the time is over. */
  run(ms: number, draw: (t: number) => void = () => {}): Promise<void> {
    return new Promise((done) => {
      const start = performance.now();
      const frame = () => {
        if (!this.alive) return done();
        const t = this.skipped ? 1 : Math.min(1, (performance.now() - start) / ms);
        draw(t);
        if (t < 1) requestAnimationFrame(frame);
        else done();
      };
      frame();
    });
  }
}

function closeCeremony(): void {
  $('ceremony').hidden = true;
  $('screen').inert = false;
}

const canShare = (file: File) => !!navigator.canShare?.({ files: [file] });

function download(file: File): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

/** Buttons to take the achievement out of the game as a picture. Each browser gets only the ones that work in it. */
async function offerPicture(box: HTMLElement, title: string, rank: RankInfo, state: State): Promise<void> {
  const note = (text: string) => void (box.querySelector('p')!.textContent = text);
  let file: File;
  try {
    // Drawn beforehand, because browsers only share or copy right after the click.
    const picture = await drawCard({
      title,
      name: labelOf(rank),
      emblem: emblemOf(rank),
      color: RANKS[rank.rank].color,
      pips: [rank.tier, TIERS],
      facts: [
        ['Pontos', number.format(state.score)],
        ['Fase', number.format(state.phase)],
        ['Zumbis', number.format(state.kills)],
      ],
    });
    file = new File([picture], `zombie-game-${labelOf(rank).toLowerCase().replace(' ', '-')}.png`, { type: 'image/png' });
  } catch (error) {
    console.warn('The picture to share could not be drawn', error);
    return note('Não deu para criar a imagem para compartilhar.');
  }
  const ways: [string, boolean, () => Promise<string> | string][] = [
    ['Compartilhar', canShare(file), async () => (await navigator.share({ files: [file], title: 'Zombie Game' }), '')],
    ['Copiar imagem', 'ClipboardItem' in window && !!navigator.clipboard?.write, async () => (await navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]), 'Imagem copiada. Agora é só colar.')],
    ['Baixar imagem', true, () => (download(file), 'Imagem baixada.')],
  ];
  for (const [name, works, act] of ways) {
    if (!works) continue;
    const button = document.createElement('button');
    button.textContent = name;
    button.addEventListener('pointerenter', () => cue('tick', 0.8, 0.4));
    button.addEventListener('click', async () => {
      cue('click');
      try {
        note(await act());
      } catch (error) {
        // Giving up on sharing is not a failure.
        if ((error as Error).name !== 'AbortError') note('O navegador não deixou. Tente baixar a imagem.');
      }
    });
    box.querySelector('nav')!.append(button);
  }
}

/** The emblem slams in over everything, louder for a new rank than for a new tier, and stays until the player closes it. */
async function celebrate(rank: RankInfo, newRank: boolean, state: State): Promise<void> {
  const el = $('ceremony');
  const title = newRank ? 'Novo rank' : 'Subiu de nível';
  el.className = newRank ? 'new-rank' : '';
  el.style.setProperty('--rank', RANKS[rank.rank].color);
  el.innerHTML = `
    <div class="rays"></div>
    <div class="shock"></div>
    ${Array.from({ length: 26 }, (_, i) => `<i class="ember" style="--a:${(i * 137.5) % 360}deg;--d:${200 + ((i * 53) % 260)}px;--s:${3 + (i % 4) * 2}px"></i>`).join('')}
    <img src="${emblemOf(rank)}" alt="">
    <div class="words"><small>${title}</small><strong>${labelOf(rank)}</strong>
    <div class="pips">${Array.from({ length: TIERS }, (_, i) => `<i class="${i < rank.tier ? 'done' : ''}"></i>`).join('')}</div></div>
    <div class="share"><nav></nav><p role="status"></p></div>
    <button class="close" aria-label="Fechar"><svg viewBox="0 0 24 24"><path d="M4 7l3-3 5 5 5-5 3 3-5 5 5 5-3 3-5-5-5 5-3-3 5-5z" /></svg></button>`;
  el.hidden = false;
  // What is behind can't be reached with the keyboard meanwhile.
  $('screen').inert = true;
  cue(newRank ? 'rankup' : 'levelup');
  void offerPicture(el.querySelector('.share')!, title, rank, state);
  const close = el.querySelector<HTMLButtonElement>('.close')!;
  close.addEventListener('pointerenter', () => cue('tick', 0.8, 0.4));
  close.focus({ preventScroll: true });
  await new Promise((closed) => close.addEventListener('click', closed, { once: true }));
  cue('click');
  el.classList.add('leaving');
  await new Promise((gone) => setTimeout(gone, 250));
  closeCeremony();
  $('screen').querySelector<HTMLButtonElement>('button.primary')?.focus();
}

export interface MatchEnd {
  state: State;
  /** PR before the match. */
  before: number;
  result: Settlement;
  record: boolean;
  rankOf: (pr: number) => RankInfo;
}

/** Counts the PR in: first the cost of the match drains, then the gains fill the bar, stopping at each new level. */
async function playResult({ state, before, result, rankOf }: MatchEnd): Promise<void> {
  const sequence = new Sequence();
  const skip = (e: Event) => {
    if (!(e.target as Element).closest?.('button')) sequence.skip();
  };
  $('screen').addEventListener('pointerdown', skip);

  const from = rankOf(before);
  const to = rankOf(result.newPr);
  const gains = result.phasePr + result.killPr + result.scorePr;
  const total = $('total');
  const draw = (pr: number) => {
    const rank = rankOf(Math.floor(pr));
    setRank(rank, pr - rank.level * PR_PER_TIER);
    return rank;
  };
  draw(before);

  await sequence.run(500);
  for (const row of document.querySelectorAll<HTMLElement>('.totals [data-value]')) {
    if (!sequence.alive) return;
    const value = Number(row.dataset.value);
    row.closest('li')!.classList.add('shown');
    let last = 0;
    await sequence.run(Math.min(600, 160 + Math.abs(value) * 12), (t) => {
      const now = Math.round(value * t);
      if (now !== last) cue('tick', 0.8 + 0.4 * t, 0.7);
      last = now;
      row.textContent = signed(now) + row.dataset.unit;
    });
    await sequence.run(120);
  }

  let pr = before;
  const afterCost = Math.min(result.newPr, Math.max(0, before - result.cost));
  if (afterCost < before) {
    await sequence.run(500, (t) => draw((pr = before + (afterCost - before) * t)));
    await sequence.run(200);
  }
  let best = from.level;
  let counted = 0;
  while (pr < result.newPr && sequence.alive) {
    const start = pr;
    const goal = Math.min(result.newPr, (rankOf(Math.floor(start)).level + 1) * PR_PER_TIER);
    // At the very top there is no next level to stop at.
    const end = goal > start ? goal : result.newPr;
    await sequence.run(Math.max(500, Math.min(2200, (end - start) * 38)), (t) => {
      const eased = 1 - (1 - t) ** 2;
      pr = start + (end - start) * eased;
      draw(pr);
      const now = Math.floor(pr - afterCost);
      if (now > counted) cue('tick', 0.9 + 0.8 * Math.min(1, now / Math.max(20, gains)));
      counted = Math.max(counted, now);
    });
    if (!sequence.alive) return;
    pr = end;
    const rank = draw(pr);
    if (rank.level > best) {
      replay($('rank'), 'flash');
      await celebrate(rank, rank.rank > rankOf(best * PR_PER_TIER).rank, state);
      best = rank.level;
    }
  }
  if (!sequence.alive) return;
  setRank(to);
  total.classList.add('shown');
  if (to.level < from.level) {
    cue('leveldown');
    replay($('rank'), 'fall');
    $('verdict').textContent = `Você caiu para ${labelOf(to)}`;
  } else if (to.level > from.level) $('verdict').textContent = `Você subiu para ${labelOf(to)}`;
}

export const Screens = {
  loading(): void {
    show('title', '<h1>Zombie <br>Game</h1><p class="pulse">Carregando…</p>', {});
  },

  /** The files didn't arrive, so there is nothing to play yet. */
  loadFailed(): void {
    show(
      'title',
      `<h1>Sem sinal</h1><p>O jogo não carregou. Confira a conexão e tente de novo.</p>
      <nav><button class="primary" id="reload">Tentar de novo</button></nav>`,
      { reload: () => location.reload() },
    );
  },

  hide(): void {
    screenId++;
    $('screen').hidden = true;
    closeCeremony();
  },

  /** `worth` is what ending the saved match now would do to the rank. */
  menu(save: Save, rank: RankInfo, worth: { delta: number; rank: RankInfo } | null, interrupted: number | null, actions: { play: () => void; resume: () => void; quit: () => void; choosePlace: (place: Place) => void; chooseSight: (sight: Sight) => void }, setSetting: SetSetting): void {
    const { entryCost } = rank;
    const match = save.pending;
    const { play, resume, quit, choosePlace, chooseSight } = actions;
    show(
      'title',
      `<h1>Zombie <br>Game</h1>
      ${RANK_PANEL}
      ${interrupted === null ? '' : `<p class="note">Sua última partida terminou e contou para o ranking: ${signed(interrupted)} PR.</p>`}
      ${
        match
          ? `<nav><button class="primary" id="resume">Continuar fase ${match.phase}</button><button id="quit">Encerrar partida</button></nav>
      <p>Partida salva, ${PLACES[match.scene].where}${match.sight === 'eyes' ? ', em primeira pessoa' : ''}: <b>${number.format(match.score)}</b> pontos e <b>${Math.ceil(match.hp)}</b> de vida.</p>
      ${worth ? `<p class="note">Falta contar no ranking: encerrar agora ${worth.delta < 0 ? 'custa' : 'dá'} <b>${number.format(Math.abs(worth.delta))} PR</b> e ${worth.rank.level === rank.level ? 'mantém você em' : 'leva você para'} <b>${labelOf(worth.rank)}</b>.</p>` : ''}`
          : `<nav><button class="primary" id="play">Jogar</button></nav><div class="pickers">${sightPicker(save.sight)}${placePicker(save.place)}</div>`
      }
      <p>${entryCost ? `Cada partida no ${nameOf(rank)} custa ${entryCost} PR.` : 'No Bronze, as partidas não custam PR.'}
      ${save.bestPhase ? `<br>Recorde: ${number.format(save.bestScore)} pontos, fase ${save.bestPhase}.` : ''}</p>
      ${LADDER(rank)}
      <dl class="keys" id="keys">${keysOf(match?.sight ?? save.sight)}</dl>
      ${settings(save)}`,
      match ? { resume, quit } : { play },
    );
    setRank(rank);
    onSettings(setSetting);
    document.querySelectorAll<HTMLInputElement>('.places input').forEach((el) => {
      el.parentElement!.addEventListener('pointerenter', () => cue('tick', 0.8, 0.4));
      el.addEventListener('change', () => {
        cue('click');
        if (el.name === 'sight') {
          chooseSight(el.value as Sight);
          $('keys').innerHTML = keysOf(el.value as Sight);
        } else choosePlace(el.value as Place);
      });
    });
  },

  /** One of up to three cards, with the mouse, the arrows or the numbers. */
  cards(phase: number, offer: Card[], choose: (card: CardName) => void): void {
    const openAt = performance.now() + CARDS_DEAF_MS;
    let chosen = false;
    const pick = (i: number) => {
      if (chosen || !offer[i] || performance.now() < openAt) return;
      chosen = true;
      window.removeEventListener('keydown', byNumber);
      cue('click');
      choose(offer[i].name);
    };
    const byNumber = (e: KeyboardEvent) => pick(['Digit1', 'Digit2', 'Digit3'].indexOf(e.code.replace('Numpad', 'Digit')));
    show(
      'cards',
      `<h1>Escolha uma carta</h1>
      <p>Ela vale até o fim da partida. Depois começa a fase ${phase}.</p>
      <div class="hand">${offer
        .map(({ name, level, most }, i) => {
          const { title, effect } = CARD_TEXT[name];
          const pips = Array.from({ length: most }, (_, n) => `<i class="${n < level ? 'done' : n === level ? 'next' : ''}"></i>`).join('');
          return `<button class="card" data-card="${i}"><img src="${CARD_ART[`./assets/cards/${name}.webp`]}" alt=""><strong>${title}</strong><span>${effect}</span>
          <div class="row"><div class="pips" title="Nível ${level + 1} de ${most}">${pips}</div><kbd>${i + 1}</kbd></div></button>`;
        })
        .join('')}</div>`,
      {},
    );
    document.querySelectorAll<HTMLElement>('.card').forEach((el, i) => {
      el.addEventListener('pointerenter', () => cue('tick', 0.8, 0.4));
      el.addEventListener('click', () => pick(i));
    });
    window.addEventListener('keydown', byNumber);
  },

  pause(save: Save, fightingBoss: boolean, cards: { name: CardName; level: number }[], resume: () => void, quit: () => void, setSetting: SetSetting): void {
    show(
      'pause',
      `<h1>Pausado</h1>
      <nav><button class="primary" id="resume">Continuar</button><button id="quit">Encerrar partida</button></nav>
      <p>Encerrar conta como fim de jogo para o ranking.${fightingBoss ? '<br>Os pontos desta luta só valem se você matar o chefão.' : ''}</p>
      ${cards.length === 0 ? '' : `<ul class="taken">${cards.map(({ name, level }) => `<li title="${CARD_TEXT[name].effect}"><img src="${CARD_ART[`./assets/cards/${name}.webp`]}" alt="">${CARD_TEXT[name].title}${level > 1 ? ` <b>x${level}</b>` : ''}</li>`).join('')}</ul>`}
      ${settings(save)}`,
      { resume, quit },
    );
    onSettings(setSetting);
  },

  over(end: MatchEnd, again: () => void, menu: () => void): void {
    const { state, result, record, rankOf, before } = end;
    const line = (name: string, value: number, unit = '', note = '') =>
      `<li><span>${name}${note && ` <small>${note}</small>`}</span><b data-value="${value}" data-unit="${unit}">0${unit}</b></li>`;
    show(
      'over',
      `<h1>Fim da linha</h1>
      <p class="reached">Você chegou à fase ${state.phase} com <b>${number.format(state.score)}</b> pontos e <b>${number.format(state.kills)}</b> ${state.kills === 1 ? 'zumbi morto' : 'zumbis mortos'}.
      ${record ? '<strong class="record">Novo recorde</strong>' : ''}</p>
      <ul class="totals">
        ${line('Fases concluídas', result.phasePr, ' PR')}
        ${line('Zumbis mortos', result.killPr, ' PR', state.rankedKills < state.kills ? `${number.format(state.rankedKills)} de ${number.format(state.kills)} contam` : '')}
        ${line('Pontos', result.scorePr, ' PR', result.scorePr < Math.floor(state.score / 1000) ? `limite para quem chega à fase ${state.phasesCleared + 1}` : '')}
        ${result.cost ? line(`Custo da partida no ${nameOf(rankOf(before))}`, -result.cost, ' PR') : ''}
        <li id="total"><span id="verdict">Total</span><b>${signed(result.delta)} PR</b></li>
      </ul>
      ${RANK_PANEL}
      <nav><button class="primary" id="again">Jogar de novo</button><button id="menu">Menu</button></nav>`,
      { again, menu },
    );
    void playResult(end);
  },
};

/** The rules can't go on after an internal error, so the page has to start again. */
export function showCrash(): void {
  $('hud').hidden = true;
  show(
    'pause',
    `<h1>O jogo parou</h1><p>Houve um erro interno. Sua partida está salva: recarregue para continuar.</p>
    <nav><button class="primary" id="reload">Recarregar</button></nav>`,
    { reload: () => location.reload() },
  );
}
