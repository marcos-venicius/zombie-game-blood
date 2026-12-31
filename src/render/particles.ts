import * as THREE from 'three';

const MAX = 700;

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number;
  life: number;
  maxLife: number;
  gravity: number;
}

const matrix = new THREE.Matrix4();
const color = new THREE.Color();

/** Small bits for sparks, splashes, smoke and evaporation. */
export class Particles {
  readonly mesh: THREE.InstancedMesh;
  private readonly items: Particle[] = [];
  private next = 0;

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshBasicMaterial(), MAX);
    this.mesh.frustumCulled = false;
    matrix.makeScale(0, 0, 0);
    for (let i = 0; i < MAX; i++) {
      this.mesh.setMatrixAt(i, matrix);
      this.mesh.setColorAt(i, color);
      this.items.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, life: 0, maxLife: 1, gravity: 0 });
    }
  }

  burst(count: number, x: number, y: number, z: number, hex: number, o: { speed: number; up: number; size: number; life: number; gravity: number }): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = o.speed * (0.3 + Math.random() * 0.7);
      const life = o.life * (0.6 + Math.random() * 0.4);
      Object.assign(this.items[this.next], {
        x, y, z,
        vx: Math.cos(angle) * speed,
        vy: o.up * (0.4 + Math.random() * 0.6),
        vz: Math.sin(angle) * speed,
        size: o.size * (0.6 + Math.random() * 0.8),
        life, maxLife: life, gravity: o.gravity,
      });
      this.mesh.setColorAt(this.next, color.setHex(hex));
      this.next = (this.next + 1) % MAX;
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number): void {
    this.items.forEach((p, i) => {
      if (p.size === 0) return;
      p.life -= dt;
      if (p.life <= 0) p.size = 0;
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.05, p.y + p.vy * dt);
      p.z += p.vz * dt;
      const s = p.size * Math.max(0, p.life / p.maxLife);
      this.mesh.setMatrixAt(i, matrix.makeScale(s, s, s).setPosition(p.x, p.y, p.z));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
