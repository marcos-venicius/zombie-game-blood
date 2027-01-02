import * as THREE from 'three';
import type { Puddle, Spit } from '../sim';
import { createPool, createPuddle, type Glow } from './glow';
import type { Particles } from './particles';

export const ACID = 0x9dff2e;
/** How high the boss's mouth is, and how much higher the acid flies on its way. */
const MOUTH = 3.1;
const ARC = 3.2;

/** A soft round light, for the drops in the air. */
function haloTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d')!;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

/** An uneven lump, so the drop doesn't look like a ball. */
function lumpGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(0.4, 20, 14);
  const { position } = geometry.attributes;
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    p.multiplyScalar(1 + 0.16 * Math.sin(p.x * 9 + 1) * Math.cos(p.z * 8) + 0.12 * Math.sin(p.y * 11 + p.x * 5));
    position.setXYZ(i, p.x, p.y, p.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

interface Shot {
  drop: THREE.Mesh;
  /** The light on the place where it will land, stronger as the acid comes down. */
  mark: Glow;
}

/** What the boss spits: drops in the air and the place they will land on. And every puddle, its own or a bloater's. */
export class Acid {
  readonly group = new THREE.Group();
  private readonly shots: Shot[] = [];
  private readonly puddles: Glow[] = [];
  private readonly lump = lumpGeometry();
  private readonly halo = haloTexture();

  constructor(private readonly config: { radius: number }, private readonly particles: Particles) {}

  draw(spits: Spit[], puddles: Puddle[], time: number, dt: number): void {
    while (this.shots.length < spits.length) this.shots.push(this.makeShot());
    while (this.puddles.length < puddles.length) {
      const puddle = createPuddle(this.config.radius);
      this.puddles.push(puddle);
      this.group.add(puddle);
    }

    this.shots.forEach(({ drop, mark }, i) => {
      const spit = spits[i];
      drop.visible = mark.visible = !!spit;
      if (!spit) return;
      const t = Math.min(1, 1 - spit.timeLeft / spit.flight);
      const x = spit.from.x + (spit.to.x - spit.from.x) * t;
      const z = spit.from.z + (spit.to.z - spit.from.z) * t;
      const y = MOUTH * (1 - t) + ARC * 4 * t * (1 - t);
      drop.position.set(x, y, z);
      // Tumbles and wobbles like a liquid.
      drop.rotation.set(time * 7, time * 5, 0);
      drop.scale.set(1 + Math.sin(time * 31) * 0.16, 1 + Math.sin(time * 27 + 2) * 0.16, 1 + Math.sin(time * 35 + 4) * 0.16);
      if (Math.random() < dt * 60) this.particles.burst(1, x, y, z, ACID, { look: 'drop', speed: 0.8, up: 0.4, size: 0.13, life: 0.45, gravity: 9 });
      mark.position.set(spit.to.x, 0.07, spit.to.z);
      // At full size almost at once: the player needs to know how far to run.
      mark.scale.setScalar(Math.min(1, 0.55 + t * 2.5));
      mark.material.uniforms.strength.value = 0.6 + 0.55 * t * t;
    });

    this.puddles.forEach((mesh, i) => {
      const puddle = puddles[i];
      mesh.visible = !!puddle;
      if (!puddle) return;
      const age = puddle.seconds - puddle.timeLeft;
      const size = ((1.05 * puddle.radius) / this.config.radius) * (1 - 0.6 * Math.exp(-age * 14));
      mesh.position.set(puddle.x, 0.055 + i * 0.001, puddle.z);
      mesh.material.uniforms.seed.value = Math.abs(puddle.x * 7 + puddle.z * 3) % 10;
      mesh.scale.set(size, 1, size);
      mesh.material.uniforms.strength.value = Math.min(1, puddle.timeLeft);
      if (Math.random() > dt * 14 * (puddle.radius / this.config.radius) ** 2) return;
      const angle = Math.random() * 7;
      const reach = Math.sqrt(Math.random()) * puddle.radius * 0.8;
      this.particles.burst(1, puddle.x + Math.cos(angle) * reach, 0.1, puddle.z + Math.sin(angle) * reach, ACID, { look: 'drop', speed: 0.4, up: 2, size: 0.1, life: 0.6, gravity: 3 });
    });
  }

  private makeShot(): Shot {
    const drop = new THREE.Mesh(this.lump, new THREE.MeshPhongMaterial({ color: 0x8fa526, emissive: 0x39480a, specular: 0xf4ffd8, shininess: 70, transparent: true, opacity: 0.93 }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.halo, color: ACID, blending: THREE.AdditiveBlending, fog: false, transparent: true, opacity: 0.6, depthWrite: false }));
    halo.scale.setScalar(2.4);
    drop.add(halo);
    drop.castShadow = true;
    const mark = createPool(this.config.radius, [0.45, 0.78, 0.06], [0.85, 0.95, 0.45], 0.5, 0.8);
    this.group.add(drop, mark);
    return { drop, mark };
  }
}
