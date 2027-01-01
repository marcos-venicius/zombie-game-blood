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
  /** In first person the mouse is held by the page: how far it went since the last time someone asked. */
  private readonly moved = { x: 0, y: 0 };
  /** The right button is down. */
  dragging = false;
  private readonly held = new Set<string>();
  /** First person wants the mouse for itself. */
  private wantsMouse = false;
  private freedAt = -Infinity;

  constructor(private readonly canvas: HTMLCanvasElement, onEscape: () => void, onBlur: () => void, onClose: () => void) {
    window.addEventListener('keydown', (e) => {
      // Esc also frees the mouse, which already paused the game.
      if (e.code === 'Escape' && !e.repeat && performance.now() - this.freedAt > 250) onEscape();
      if (e.code === 'KeyQ' && !e.repeat) onClose();
      if (e.code === 'KeyE' && !e.repeat) this.healPress = true;
      if (e.code === 'KeyF' && !e.repeat) this.lightPress = true;
      if (!MOVES[e.code]) return;
      this.held.add(e.code);
      if (e.code.startsWith('Arrow')) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('pointermove', (e) => this.track(e));
    document.addEventListener('pointerlockchange', () => {
      if (this.locked || !this.wantsMouse) return;
      this.freedAt = performance.now();
      this.wantsMouse = false;
      this.reset();
      onBlur();
    });
    canvas.addEventListener('mousedown', (e) => {
      // The browser refused to give the mouse before: this click is to take it, not to shoot.
      if (this.wantsMouse && !this.locked) return this.grab();
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      if (e.button === 0) {
        this.firing = true;
        this.press = { x: e.clientX, y: e.clientY };
      }
      if (e.button === 2) {
        this.bombClick = { x: e.clientX, y: e.clientY };
        this.dragging = true;
      }
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.firing = false;
      if (e.button === 2) this.dragging = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => {
      this.reset();
      onBlur();
    });
  }

  reset(): void {
    this.held.clear();
    this.firing = this.dragging = false;
    this.moved.x = this.moved.y = 0;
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

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** Takes the mouse for the game. The browser refuses for a second after Esc, so it tries again. */
  grab(tries = 4): void {
    this.wantsMouse = true;
    if (this.locked) return;
    const again = () => {
      if (tries > 0) setTimeout(() => this.wantsMouse && !this.locked && this.grab(tries - 1), 450);
    };
    try {
      // Older browsers return nothing, and only tell by an event.
      void Promise.resolve(this.canvas.requestPointerLock()).catch(again);
    } catch {
      again();
    }
  }

  /** Gives the mouse back to the menus. */
  free(): void {
    this.wantsMouse = false;
    if (this.locked) document.exitPointerLock();
  }

  /** How far the mouse went since the last call, in pixels. */
  takeMove(): { x: number; y: number } {
    const moved = { ...this.moved };
    this.moved.x = this.moved.y = 0;
    return moved;
  }

  private track(e: PointerEvent): void {
    if (this.locked) {
      // Some browsers now and then report a jump across the whole screen.
      if (Math.abs(e.movementX) < 400 && Math.abs(e.movementY) < 400) {
        this.moved.x += e.movementX;
        this.moved.y += e.movementY;
      }
      return;
    }
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
  }
}
