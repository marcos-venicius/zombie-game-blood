import * as THREE from 'three';
import type { Item, Spit } from '../sim';
import type { Particles } from './particles';

export const ACID = 0x9dff2e;
/** How high the boss's mouth is, and how much higher the acid flies on its way. */
const MOUTH = 3.1;
const ARC = 3.2;

/** A splash seen from above: an uneven blob with drops around it, a bright edge and bubbles. */
function splashTexture(): THREE.Texture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  const blob = (grow: number) => {
    c.beginPath();
    for (let i = 0; i <= 90; i++) {
      const a = (i / 90) * Math.PI * 2;
      const r = 96 + Math.sin(a * 3 + 1) * 8 + Math.sin(a * 7) * 7 + Math.sin(a * 13 + 2) * 4 + grow;
      c.lineTo(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r);
    }
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const r = 109 + (i % 3) * 4;
      const [x, y] = [size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r];
      c.moveTo(x + 9, y);
      c.arc(x, y, 3 + (i % 4) * 1.6 + grow / 3, 0, 7);
    }
    c.fill();
  };
  c.fillStyle = 'rgba(20, 42, 4, 0.75)';
  blob(8);
  c.fillStyle = '#a4dc3a';
  blob(0);
  c.fillStyle = '#4c7a10';
  blob(-9);
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4;
    const r = Math.sqrt(i / 26) * 80;
    const [x, y] = [size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r];
    c.fillStyle = i % 4 ? '#7fb526' : '#d2f27c';
    c.beginPath();
    c.arc(x, y, 2 + ((i * 7) % 5) * 1.5, 0, 7);
    c.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface Shot {
  drop: THREE.Mesh;
  /** Where it will land: a ring, and a disc that fills it as the acid comes down. */
  mark: THREE.Group;
}

/** What the boss spits: drops in the air, the place they will land on, and the puddles they leave. */
export class Acid {
  readonly group = new THREE.Group();
  private readonly shots: Shot[] = [];
  private readonly puddles: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly splash = splashTexture();

  constructor(private readonly config: { radius: number; seconds: number }, private readonly particles: Particles) {}

  draw(spits: Spit[], puddles: Item[], time: number, dt: number): void {
    while (this.shots.length < spits.length) this.shots.push(this.makeShot());
    while (this.puddles.length < puddles.length) this.puddles.push(this.makePuddle());

    this.shots.forEach(({ drop, mark }, i) => {
      const spit = spits[i];
      drop.visible = mark.visible = !!spit;
      if (!spit) return;
      const t = Math.min(1, 1 - spit.timeLeft / spit.flight);
      const x = spit.from.x + (spit.to.x - spit.from.x) * t;
      const z = spit.from.z + (spit.to.z - spit.from.z) * t;
      const y = MOUTH * (1 - t) + ARC * 4 * t * (1 - t);
      drop.position.set(x, y, z);
      // Wobbles like a liquid.
      drop.scale.set(1 + Math.sin(time * 31) * 0.16, 1 + Math.sin(time * 27 + 2) * 0.16, 1 + Math.sin(time * 35 + 4) * 0.16);
      if (Math.random() < dt * 60) this.particles.burst(1, x, y, z, ACID, { speed: 0.8, up: 0.4, size: 0.13, life: 0.45, gravity: 9 });
      mark.position.set(spit.to.x, 0.07, spit.to.z);
      mark.children[1].scale.setScalar(Math.max(0.001, t));
    });

    this.puddles.forEach((mesh, i) => {
      const puddle = puddles[i];
      mesh.visible = !!puddle;
      if (!puddle) return;
      const age = this.config.seconds - puddle.timeLeft;
      const size = this.config.radius * 2.1 * (1 - 0.6 * Math.exp(-age * 14));
      mesh.position.set(puddle.x, 0.055 + i * 0.001, puddle.z);
      mesh.rotation.y = puddle.x * 7 + puddle.z * 3;
      mesh.scale.set(size, 1, size);
      mesh.material.opacity = Math.min(0.92, puddle.timeLeft) * (0.94 + Math.sin(time * 7 + i) * 0.06);
      if (Math.random() > dt * 14) return;
      const angle = Math.random() * 7;
      const reach = Math.sqrt(Math.random()) * this.config.radius * 0.8;
      this.particles.burst(1, puddle.x + Math.cos(angle) * reach, 0.1, puddle.z + Math.sin(angle) * reach, ACID, { speed: 0.4, up: 2, size: 0.1, life: 0.6, gravity: 3 });
    });
  }

  private makeShot(): Shot {
    const drop = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 2), new THREE.MeshBasicMaterial({ color: ACID }));
    drop.castShadow = true;
    const paint = (opacity: number) => new THREE.MeshBasicMaterial({ color: ACID, transparent: true, opacity, depthWrite: false });
    const { radius } = this.config;
    const mark = new THREE.Group().add(
      new THREE.Mesh(new THREE.RingGeometry(radius - 0.14, radius, 48).rotateX(-Math.PI / 2), paint(0.95)),
      new THREE.Mesh(new THREE.CircleGeometry(radius - 0.14, 48).rotateX(-Math.PI / 2), paint(0.35)),
    );
    this.group.add(drop, mark);
    return { drop, mark };
  }

  private makePuddle(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.splash, transparent: true, depthWrite: false }),
    );
    this.group.add(mesh);
    return mesh;
  }
}
