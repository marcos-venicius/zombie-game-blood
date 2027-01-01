import { isBoss, type Block, type Config, type Point, type Sim, type State } from './sim';

/** Seconds to choose the place. */
export const CHOOSING = 6;
/** How far the soldier throws the flare, in meters. */
const REACH = 30;
/** Meters from the middle of the map to its upper and lower edges. */
const SHOWN = 32;
/** The soldier is under the middle of the map, because what matters is ahead. */
const LOWER = 9;

const INK = { ground: '#0c130e', grid: 'rgb(120 190 130 / 0.1)', tall: '#3f5a45', low: '#26382a', line: '#7fae86', friend: '#e9f5d8', enemy: '#ff5a36', zone: '#ffb040', strike: '#ff3b22' };

/**
 * The laptop that calls the bomb in first person: a map around the soldier, with the way they look up.
 * The match stands still while it is open. Choosing nothing costs nothing.
 */
export class Notebook {
  /** Seconds left to choose, or 0 when closed. */
  left = 0;
  private readonly root = document.getElementById('notebook')!;
  private readonly canvas = document.getElementById('strike-map') as HTMLCanvasElement;
  private readonly pen = this.canvas.getContext('2d')!;
  private readonly clock = document.getElementById('strike-left')!;
  private readonly bar = document.getElementById('strike-bar')!;
  private yaw = 0;
  private player: Point = { x: 0, z: 0 };
  private field = { width: 0, depth: 0 };
  /** The map without what follows the mouse. */
  private picture: ImageData | null = null;
  private target: Point | null = null;
  private done: (at: Point | null) => void = () => {};

  constructor(private readonly config: Config, private readonly tick: () => void) {
    this.canvas.addEventListener('pointermove', (e) => this.aim(e));
    this.canvas.addEventListener('pointerleave', () => {
      this.target = null;
      this.redraw();
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      this.aim(e);
      if (this.target) this.close(this.target);
    });
  }

  get open(): boolean {
    return this.left > 0;
  }

  /** `done` gets the chosen place, or null when it is closed without one. */
  show(sim: Sim, state: State, yaw: number, done: (at: Point | null) => void): void {
    this.left = CHOOSING;
    this.yaw = yaw;
    this.player = { x: state.player.x, z: state.player.z };
    this.field = { width: state.width, depth: state.depth };
    this.done = done;
    this.target = null;
    this.root.hidden = false;
    const sharp = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.canvas.clientWidth * sharp);
    this.canvas.height = Math.round(this.canvas.clientHeight * sharp);
    this.drawMap(sim, state);
    this.count(0);
  }

  /** Call once per frame. Closes by itself when the time is over. */
  count(dt: number): void {
    if (!this.open) return;
    const before = Math.ceil(this.left);
    this.left = Math.max(0, this.left - dt);
    const now = Math.ceil(this.left);
    if (now < before && now > 0) this.tick();
    this.clock.textContent = String(now);
    this.bar.style.transform = `scaleX(${this.left / CHOOSING})`;
    this.root.classList.toggle('ending', this.left < 2);
    if (this.left === 0) this.close(null);
  }

  close(at: Point | null = null): void {
    if (this.root.hidden) return;
    this.left = 0;
    this.root.hidden = true;
    this.done(at);
  }

  private get scale(): number {
    return this.canvas.height / (SHOWN * 2);
  }

  /** From the world to the canvas. What is ahead of the soldier goes up. */
  private place(p: Point): [number, number] {
    const [dx, dz] = [p.x - this.player.x, p.z - this.player.z];
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    return [this.canvas.width / 2 + (dz * sin - dx * cos) * this.scale, this.canvas.height / 2 + (LOWER - (dx * sin + dz * cos)) * this.scale];
  }

  private aim(e: PointerEvent): void {
    const box = this.canvas.getBoundingClientRect();
    let right = (((e.clientX - box.left) / box.width) * this.canvas.width - this.canvas.width / 2) / this.scale;
    let ahead = LOWER - (((e.clientY - box.top) / box.height) * this.canvas.height - this.canvas.height / 2) / this.scale;
    const far = Math.hypot(right, ahead);
    if (far > REACH) [right, ahead] = [(right / far) * REACH, (ahead / far) * REACH];
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const inside = (v: number, size: number) => Math.max(-size / 2 + 0.5, Math.min(size / 2 - 0.5, v));
    this.target = { x: inside(this.player.x + ahead * sin - right * cos, this.field.width), z: inside(this.player.z + ahead * cos + right * sin, this.field.depth) };
    this.redraw();
  }

  private shape(points: Point[]): void {
    this.pen.beginPath();
    for (const p of points) this.pen.lineTo(...this.place(p));
    this.pen.closePath();
  }

  private box({ x, z, width, depth }: Omit<Block, 'height'>): void {
    const [w, d] = [width / 2, depth / 2];
    this.shape([{ x: x - w, z: z - d }, { x: x + w, z: z - d }, { x: x + w, z: z + d }, { x: x - w, z: z + d }]);
  }

  private dot(p: Point, size: number, color: string): void {
    this.pen.fillStyle = color;
    this.pen.beginPath();
    this.pen.arc(...this.place(p), size * this.scale, 0, 7);
    this.pen.fill();
  }

  private drawMap(sim: Sim, state: State): void {
    const { pen, canvas, scale } = this;
    pen.fillStyle = '#050806';
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.lineWidth = Math.max(1, scale * 0.12);
    this.box({ x: 0, z: 0, width: state.width, depth: state.depth });
    pen.fillStyle = INK.ground;
    pen.fill();
    pen.strokeStyle = INK.line;
    pen.stroke();
    pen.strokeStyle = INK.grid;
    for (let at = -100; at <= 100; at += 10) {
      const lines: [Point, Point][] = [[{ x: at, z: -100 }, { x: at, z: 100 }], [{ x: -100, z: at }, { x: 100, z: at }]];
      for (const [a, b] of lines) {
        pen.beginPath();
        pen.moveTo(...this.place(a));
        pen.lineTo(...this.place(b));
        pen.stroke();
      }
    }
    pen.strokeStyle = 'rgb(127 174 134 / 0.45)';
    for (const b of sim.blocks()) {
      this.box(b);
      pen.fillStyle = b.height > 1.7 ? INK.tall : INK.low;
      pen.fill();
      pen.stroke();
    }
    if (!state.boss) {
      this.dot(state.goal, this.config.zoneRadius, 'rgb(255 176 64 / 0.22)');
      const [x, y] = this.place(state.goal);
      const arm = 1.6 * scale;
      pen.strokeStyle = INK.zone;
      pen.lineWidth = scale * 0.5;
      pen.beginPath();
      for (const side of [1, -1]) {
        pen.moveTo(x - arm, y - arm * side);
        pen.lineTo(x + arm, y + arm * side);
      }
      pen.stroke();
    }
    for (const z of sim.zombies()) this.dot(z, isBoss(z.kind) ? 1.9 : z.kind === 'tank' ? 0.8 : 0.48, INK.enemy);
    // How far the throw goes.
    pen.setLineDash([scale, scale]);
    pen.lineWidth = Math.max(1, scale * 0.14);
    pen.strokeStyle = 'rgb(233 245 216 / 0.35)';
    pen.beginPath();
    pen.arc(...this.place(this.player), REACH * scale, 0, 7);
    pen.stroke();
    pen.setLineDash([]);
    const [x, y] = this.place(this.player);
    pen.fillStyle = INK.friend;
    pen.beginPath();
    pen.moveTo(x, y - 1.7 * scale);
    pen.lineTo(x + 1.1 * scale, y + 1.2 * scale);
    pen.lineTo(x, y + 0.6 * scale);
    pen.lineTo(x - 1.1 * scale, y + 1.2 * scale);
    pen.fill();
    this.picture = pen.getImageData(0, 0, canvas.width, canvas.height);
  }

  private redraw(): void {
    if (!this.picture) return;
    const { pen, scale } = this;
    pen.putImageData(this.picture, 0, 0);
    if (!this.target) return;
    this.dot(this.target, this.config.bomb.radius, 'rgb(255 59 34 / 0.26)');
    pen.strokeStyle = INK.strike;
    pen.lineWidth = Math.max(1.5, scale * 0.2);
    pen.stroke();
    const [x, y] = this.place(this.target);
    pen.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      pen.moveTo(x + dx * scale, y + dy * scale);
      pen.lineTo(x + dx * 3 * scale, y + dy * 3 * scale);
    }
    pen.stroke();
  }
}
