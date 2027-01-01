const MOVES: Record<string, [number, number]> = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};

/** Keyboard and mouse state. Knows screen positions only; main.ts turns them into world points. */
export class Input {
  readonly mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  firing = false;
  /** Screen point of a right click not yet used. */
  bombClick: { x: number; y: number } | null = null;
  /** The key to use a medkit was pressed and not yet handled. */
  healPress = false;
  /** The same for the key that lights a wall of fire. */
  lightPress = false;
  /** Screen point where the left button went down, not yet used. */
  press: { x: number; y: number } | null = null;
  private readonly held = new Set<string>();

  constructor(canvas: HTMLCanvasElement, onEscape: () => void, onBlur: () => void) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !e.repeat) onEscape();
      if (e.code === 'KeyE' && !e.repeat) this.healPress = true;
      if (e.code === 'KeyF' && !e.repeat) this.lightPress = true;
      if (!MOVES[e.code]) return;
      this.held.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('pointermove', (e) => this.track(e));
    canvas.addEventListener('mousedown', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      if (e.button === 0) {
        this.firing = true;
        this.press = { x: e.clientX, y: e.clientY };
      }
      if (e.button === 2) this.bombClick = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firing = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => {
      this.reset();
      onBlur();
    });
  }

  reset(): void {
    this.held.clear();
    this.firing = false;
    this.bombClick = null;
    this.healPress = this.lightPress = false;
    this.press = null;
  }

  move(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    for (const code of this.held) {
      x += MOVES[code][0];
      z += MOVES[code][1];
    }
    return { x: Math.sign(x), z: Math.sign(z) };
  }

  private track(e: PointerEvent): void {
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
  }
}
