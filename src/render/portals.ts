import * as THREE from 'three';
import type { Portal } from '../sim';
import { createBreach, createPool, type Glow } from './glow';
import type { Particles } from './particles';

const RUBBLE = 0x3d3832;
const DUST = 0x57504a;
/** Seconds the wall takes to break, and to close again. */
const BREAKING = 1.3;
const CLOSING = 0.8;
/** Where the rules put a zombie that comes out, and where it is drawn instead: still inside the building. */
const OUTSIDE = 0.9;
const INSIDE = -1.1;
/** From here on it is drawn where it really is. */
const OUT = 2.6;
const HALF_WIDTH = 1.7;

/** The breaches in the buildings that zombies come out of. */
export class Portals {
  readonly group = new THREE.Group();
  private readonly models: { root: THREE.Group; breach: Glow; spill: Glow }[] = [];
  private open: Portal[] = [];

  constructor(private readonly particles: Particles) {}

  draw(portals: Portal[], dt: number): void {
    this.open = portals;
    while (this.models.length < portals.length) {
      const breach = createBreach();
      breach.position.z = 0.06;
      // The light that leaks out over the sidewalk.
      const spill = createPool(3.4, [0.34, 0.1, 0.045], [0.34, 0.1, 0.045], 0, 0.2);
      spill.position.set(0, 0.05, 0.3);
      // Longer than wide, so it isn't a round stain.
      spill.scale.set(0.95, 1, 1.25);
      const root = new THREE.Group().add(breach, spill);
      this.models.push({ root, breach, spill });
      this.group.add(root);
    }
    this.models.forEach(({ root, breach, spill }, i) => {
      const portal = portals[i];
      root.visible = !!portal;
      if (!portal) return;
      const { x, z, dx, dz, age, timeLeft } = portal;
      const open = THREE.MathUtils.smoothstep(Math.min(age / BREAKING, timeLeft / CLOSING), 0, 1);
      root.position.set(x, 0, z);
      root.rotation.y = Math.atan2(dx, dz);
      breach.material.uniforms.open.value = open;
      breach.material.uniforms.seed.value = Math.abs(x * 3 + z * 7) % 50;
      spill.material.uniforms.strength.value = open * 0.38;
      const along = (Math.random() - 0.5) * 2 * HALF_WIDTH * Math.max(0.2, open);
      // Pieces fall while it breaks, and then only some dust.
      if (age < BREAKING && Math.random() < dt * 45)
        this.particles.burst(2, x + dx * 0.25 + dz * along, Math.random() * 3.4, z + dz * 0.25 + dx * along, RUBBLE, { look: 'chip', speed: 1.8, up: 1.5, size: 0.16, life: 0.9, gravity: 12 });
      if (Math.random() < dt * 7)
        this.particles.burst(1, x + dx * 0.4 + dz * along, 0.3 + Math.random() * 2, z + dz * 0.4 + dx * along, DUST, { look: 'dust', speed: 0.6, up: 0.8, size: 0.1, life: 1, gravity: -0.4 });
    });
  }

  /** Moves a zombie's drawing back into the building while it comes out, so it walks through the breach. */
  comeOut(at: THREE.Vector3): void {
    for (const { x, z, dx, dz, timeLeft } of this.open) {
      const out = (at.x - x) * dx + (at.z - z) * dz;
      const aside = Math.abs((at.x - x) * dz + (at.z - z) * dx);
      if (out > OUT || aside > HALF_WIDTH) continue;
      const share = Math.min(1, Math.max(0, (OUT - out) / (OUT - OUTSIDE))) * Math.min(1, timeLeft);
      at.x += dx * (INSIDE - OUTSIDE) * share;
      at.z += dz * (INSIDE - OUTSIDE) * share;
      return;
    }
  }
}
