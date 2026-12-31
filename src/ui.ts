import type { Config, RankInfo, Settlement, State } from './sim';
import type { Save } from './storage';

const $ = (id: string) => document.getElementById(id)!;
const number = new Intl.NumberFormat('pt-BR');
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
const plural = (n: number, one: string, many: string) => `${number.format(n)} ${n === 1 ? one : many}`;
const RANKS = [
  { name: 'Bronze', color: '#a8683a' },
  { name: 'Prata', color: '#8b95a0' },
  { name: 'Ouro', color: '#c99a1e' },
  { name: 'Platina', color: '#3f9a93' },
  { name: 'Diamante', color: '#4577c4' },
  { name: 'Mestre', color: '#c93a24' },
];
const TIERS = 5;
const PR_PER_TIER = 100;
const nameOf = (r: RankInfo) => RANKS[r.rank].name;
const labelOf = (r: RankInfo) => `${nameOf(r)} ${r.tier}`;

export class Hud {
  private readonly text = new Map<string, string>();

  constructor(private readonly config: Config) {}

  show(visible: boolean): void {
    $('hud').hidden = !visible;
  }

  update(sim: State, project: (x: number, z: number) => { x: number; y: number }): void {
    const { goal, player } = sim;
    this.set('score', number.format(sim.score));
    this.set('kills', number.format(sim.kills));
    this.set('phase', `Fase ${sim.phase}`);
    const left = Math.ceil(sim.holdSeconds - sim.held);
    this.set(
      'objective',
      sim.status === 'cleared' ? 'Zona conquistada' : sim.inZone ? `Segure por ${left} s` : sim.held > 0 ? `Volte ao X, faltam ${left} s` : `Chegue ao X e segure ${left} s`,
    );
    this.fill('zone-bar', sim.held / sim.holdSeconds);
    this.set('hp', String(Math.ceil(sim.hp)));
    this.fill('hp-bar', sim.hp / this.config.player.maxHp);
    $('hp-bar').parentElement!.classList.toggle('low', sim.hp <= 30);
    this.set('bomb', sim.bombCooldown > 0 ? `${Math.ceil(sim.bombCooldown)} s` : 'pronta');
    this.fill('bomb-bar', 1 - sim.bombCooldown / this.config.bomb.cooldown);

    // The arrow rides the edge of the screen while the X is out of sight.
    const at = project(goal.x, goal.z);
    const { innerWidth: w, innerHeight: h } = window;
    const visible = at.x > 40 && at.x < w - 40 && at.y > 40 && at.y < h - 40;
    const pointer = $('pointer');
    pointer.hidden = visible || sim.status !== 'running';
    if (pointer.hidden) return;
    const dx = at.x - w / 2;
    const dy = at.y - h / 2;
    const fit = Math.min((w / 2 - 60) / Math.abs(dx || 1), (h / 2 - 160) / Math.abs(dy || 1));
    pointer.style.transform = `translate(${w / 2 + dx * fit}px, ${h / 2 + dy * fit}px) translate(-50%, -50%)`;
    (pointer.firstElementChild as SVGElement).style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    const meters = Math.hypot(goal.x - player.x, goal.z - player.z) - this.config.zoneRadius;
    this.set('pointer-distance', `${Math.max(0, Math.round(meters))} m`);
  }

  banner(text: string, ms: number): void {
    const el = $('banner');
    el.textContent = text;
    el.classList.add('on');
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => el.classList.remove('on'), ms);
  }
  private bannerTimer = 0;

  hurt(): void {
    $('hurt').animate([{ opacity: 0.75 }, { opacity: 0 }], { duration: 350 });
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

function rankSummary(current: RankInfo): string {
  const ladder = RANKS.map((r, i) => {
    const pips = Array.from({ length: TIERS }, (_, t) => `<i class="${i * TIERS + t <= current.level ? 'done' : ''}"></i>`);
    return `<div class="${i === current.rank ? 'current' : ''}" style="--rank:${r.color}">${r.name}<span>${pips.join('')}</span></div>`;
  });
  return `
    <div class="row"><h2>${labelOf(current)}</h2><span>${current.progress} / ${PR_PER_TIER} PR</span></div>
    <div class="bar pr"><i style="transform:scaleX(${current.progress / PR_PER_TIER})"></i></div>
    <div class="ladder">${ladder.join('')}</div>`;
}

function show(html: string, actions: Record<string, () => void>): void {
  const screen = $('screen');
  screen.innerHTML = `<div class="card">${html}</div>`;
  screen.hidden = false;
  for (const [id, action] of Object.entries(actions)) $(id).addEventListener('click', action);
  screen.querySelector<HTMLButtonElement>('button.primary')?.focus();
}

export const Screens = {
  loading(): void {
    show('<h1>Zombie Game</h1><p>Carregando…</p>', {});
  },

  /** The files didn't arrive, so there is nothing to play yet. */
  loadFailed(): void {
    show(
      `<h1>Não foi possível carregar</h1><p>Confira a conexão e tente de novo.</p>
      <div class="actions"><button class="primary" id="reload">Tentar de novo</button></div>`,
      { reload: () => location.reload() },
    );
  },

  hide(): void {
    $('screen').hidden = true;
  },

  menu(save: Save, rank: RankInfo, interrupted: number | null, play: () => void): void {
    const { entryCost } = rank;
    show(
      `<h1>Zombie Game</h1>
      ${rankSummary(rank)}
      ${interrupted === null ? '' : `<p>A última partida foi interrompida e contou para o ranking: ${signed(interrupted)} PR.</p>`}
      <p>${entryCost ? `Cada partida no ${nameOf(rank)} custa ${entryCost} PR.` : 'No Bronze, as partidas não custam PR.'}
      ${save.bestPhase ? `Recorde: ${number.format(save.bestScore)} pontos, fase ${save.bestPhase}.` : ''}</p>
      <dl>
        <dt>WASD</dt><dd>mover</dd>
        <dt>Mouse</dt><dd>mirar</dd>
        <dt>Botão esquerdo</dt><dd>atirar, segure para não parar</dd>
        <dt>Botão direito</dt><dd>soltar uma bomba no ponto clicado</dd>
        <dt>Esc</dt><dd>pausar</dd>
      </dl>
      <div class="actions"><button class="primary" id="play">Jogar</button></div>`,
      { play },
    );
  },

  pause(resume: () => void, quit: () => void): void {
    show(
      `<h1>Pausado</h1><p>Encerrar a partida conta como fim de jogo para o ranking.</p>
      <div class="actions"><button class="primary" id="resume">Continuar</button><button id="quit">Encerrar partida</button></div>`,
      { resume, quit },
    );
  },

  over(end: State, from: RankInfo, to: RankInfo, result: Settlement, record: boolean, again: () => void, menu: () => void): void {
    const change = to.level > from.level ? `Você subiu para ${labelOf(to)}.` : to.level < from.level ? `Você caiu para ${labelOf(to)}.` : '';
    show(
      `<h1>Fim de jogo na fase ${end.phase}</h1>
      <p>${plural(end.score, 'ponto', 'pontos')} e ${plural(end.kills, 'zumbi morto', 'zumbis mortos')}.${record ? ' <b>Novo recorde!</b>' : ''}</p>
      <dl class="totals">
        <dt>Fases concluídas</dt><dd>${signed(result.phasePr)} PR</dd>
        <dt>Zumbis mortos</dt><dd>${signed(result.killPr)} PR</dd>
        <dt>Custo da partida (${nameOf(from)})</dt><dd>${signed(-result.cost)} PR</dd>
        <dt class="sum">Total</dt><dd class="sum">${signed(result.delta)} PR</dd>
      </dl>
      ${change ? `<p><b>${change}</b></p>` : ''}
      ${rankSummary(to)}
      <div class="actions"><button class="primary" id="again">Jogar de novo</button><button id="menu">Menu</button></div>`,
      { again, menu },
    );
  },
};

/** The rules can't go on after an internal error, so the page has to start again. */
export function showCrash(): void {
  $('hud').hidden = true;
  show(
    `<h1>O jogo parou</h1><p>Houve um erro interno. As fases que você já concluiu contam para o ranking.</p>
    <div class="actions"><button class="primary" id="reload">Recarregar</button></div>`,
    { reload: () => location.reload() },
  );
}
