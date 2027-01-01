import * as THREE from 'three';
import type { Grave, Portal } from '../sim';
import { randomFrom } from './scenery';

/** Seconds the earth trembles, the hole takes to open after that, and to fill up again. */
const TREMBLING = 0.7;
const OPENING = 0.75;
const CLOSING = 0.95;

/** Half of the sides of the hole, a little less than GRAVE_WIDE and GRAVE_LONG in sim/config.blood, and its depth. */
const WIDE = 0.64;
const LONG = 1.2;
const DEEP = 2.3;
/** Corners of its outline. */
const CORNERS = 72;
/** From the loose earth around it to the bottom: how far out of the outline, how deep and how bright each ring is. */
const RINGS = [
  { out: 0.5, y: -0.04, light: 0.9 },
  { out: 0.2, y: 0.13, light: 1.05 },
  { out: 0, y: 0.02, light: 0.95 },
  { out: -0.05, y: -0.3, light: 0.72 },
  { out: -0.02, y: -1.1, light: 0.36 },
  { out: -0.08, y: -DEEP, light: 0.13 },
];
const LIP = 2;

const MAX_CLODS = 220;
const CLOD_SECONDS = 2.6;
const GRAVITY = 15;

const matrix = new THREE.Matrix4();
const rotation = new THREE.Quaternion();
const euler = new THREE.Euler();
const position = new THREE.Vector3();
const scale = new THREE.Vector3();
const color = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);

/** A real hole with earth around it, whose outline gives way bit by bit. */
class Pit {
  readonly root = new THREE.Group();
  private readonly mouth: THREE.Mesh;
  private readonly walls: THREE.Mesh;
  private readonly corners: { x: number; z: number; nx: number; nz: number; wait: number; bumps: number[] }[];

  constructor(seed: number, earth: THREE.Texture) {
    const random = randomFrom(seed * 977 + 13);
    const ragged = Array.from({ length: CORNERS }, () => random());
    this.corners = ragged.map((_, i) => {
      const angle = (i / CORNERS) * Math.PI * 2;
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      // A rectangle with round corners, with bites taken out of it.
      const corner = (Math.abs(c) ** 5 + Math.abs(s) ** 5) ** -0.2;
      const size = corner * (0.9 + 0.1 * ragged[i] + 0.07 * Math.sin(angle * 5 + seed) + 0.04 * Math.sin(angle * 11 + seed * 2));
      return { x: c * size * WIDE, z: s * size * LONG, nx: c, nz: s, wait: 0.2 + 0.1 * Math.sin(angle * 3 + seed) + 0.06 * Math.sin(angle * 7 + seed * 2) + 0.04 * ragged[i], bumps: RINGS.map(() => random() - 0.5) };
    });
    const walls = new THREE.BufferGeometry();
    const count = RINGS.length * (CORNERS + 1) + 1;
    const uv: number[] = [];
    const shade: number[] = [];
    const index: number[] = [];
    let down = 0;
    RINGS.forEach((ring, k) => {
      if (k > 0) down += Math.hypot(RINGS[k - 1].out - ring.out, RINGS[k - 1].y - ring.y);
      for (let i = 0; i <= CORNERS; i++) {
        uv.push((i / CORNERS) * 3, down * 0.42);
        const light = ring.light * (0.9 + 0.2 * ragged[i % CORNERS]);
        shade.push(light, light * 0.96, light * 0.92);
        if (k === 0 || i === CORNERS) continue;
        const [a, c] = [(k - 1) * (CORNERS + 1) + i, k * (CORNERS + 1) + i];
        index.push(a, c, a + 1, a + 1, c, c + 1);
      }
    });
    uv.push(1, down * 0.42 + 0.3);
    shade.push(0.1, 0.09, 0.08);
    for (let i = 0; i < CORNERS; i++) index.push((RINGS.length - 1) * (CORNERS + 1) + i, count - 1, (RINGS.length - 1) * (CORNERS + 1) + i + 1);
    walls.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    walls.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    walls.setAttribute('color', new THREE.Float32BufferAttribute(shade, 3));
    walls.setIndex(index);
    this.walls = new THREE.Mesh(walls, new THREE.MeshLambertMaterial({ map: earth, color: EARTH, vertexColors: true }));
    this.walls.receiveShadow = this.walls.castShadow = true;

    const mouth = new THREE.BufferGeometry();
    mouth.setAttribute('position', new THREE.BufferAttribute(new Float32Array((CORNERS + 1) * 3), 3));
    mouth.setIndex(this.corners.flatMap((_, i) => [CORNERS, (i + 1) % CORNERS, i]));
    this.mouth = new THREE.Mesh(
      mouth,
      new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side: THREE.DoubleSide, stencilWrite: true, stencilRef: 1, stencilZPass: THREE.ReplaceStencilOp }),
    );
    this.mouth.renderOrder = BEFORE_GROUND;
    this.walls.frustumCulled = this.mouth.frustumCulled = false;
    this.root.add(this.walls, this.mouth);
    this.hide();
  }

  /** Far below the map instead of invisible, so its shader is ready before the first grave opens. */
  hide(): void {
    this.root.position.y = -500;
    this.mouth.visible = false;
  }

  /** `open` goes from 0 to 1. */
  shape(open: number): void {
    this.mouth.visible = open > 0.01;
    const walls = this.walls.geometry.attributes.position;
    const mouth = this.mouth.geometry.attributes.position;
    for (let i = 0; i <= CORNERS; i++) {
      const c = this.corners[i % CORNERS];
      // Starts as a crack along the grave, and then each part of its sides falls at its own time.
      const own = 0.12 * Math.min(1, open * 8) + 0.88 * THREE.MathUtils.smoothstep(open, c.wait, c.wait + 0.55);
      const [x, z] = [c.x * own, c.z * (1 - (1 - Math.min(1, open * 1.6)) ** 2)];
      RINGS.forEach((ring, k) => {
        const bump = c.bumps[k];
        const out = (ring.out + bump * (k < LIP ? 0.26 : 0.1) * (k === LIP ? 0 : 1)) * own;
        const y = k === 1 ? (ring.y + bump * 0.19) * own : k < LIP ? ring.y : ring.y * Math.min(1, own * 1.4);
        walls.setXYZ(k * (CORNERS + 1) + i, x + c.nx * out, y, z + c.nz * out);
      });
      if (i < CORNERS) mouth.setXYZ(i, x, 0, z);
    }
    walls.setXYZ(walls.count - 1, 0, -DEEP - 0.05, 0);
    mouth.setXYZ(CORNERS, 0, 0, 0);
    walls.needsUpdate = mouth.needsUpdate = true;
    this.walls.geometry.computeVertexNormals();
  }
}

/** The ground is drawn after the mouths of the holes, and leaves them out. */
export const BEFORE_GROUND = -3;
export const GROUND = -2;
export const EARTH = 0x8c8f8e;

/** Where a grave's mound goes. `height` is 1 for one that is still, and `sunk` is how far it fell, in meters. */
export function moundMatrix({ x, z, dx, dz }: Grave, height: number, sunk = 0, shift = 0): THREE.Matrix4 {
  return matrix.compose(new THREE.Vector3(x + shift, 0.005 - sunk, z + shift), rotation.setFromAxisAngle(UP, Math.atan2(dx, dz)), new THREE.Vector3(1.15, 0.32 * height, 2.25));
}

interface Clod {
  at: THREE.Vector3;
  speed: THREE.Vector3;
  turn: THREE.Vector3;
  size: number;
  left: number;
  resting: boolean;
}

/** The graves that zombies climb out of. */
export class Graves {
  readonly group = new THREE.Group();
  private readonly pits: Pit[] = [];
  private readonly clods: Clod[] = [];
  private readonly clodMesh: THREE.InstancedMesh;
  private graves: Grave[] = [];
  private mounds: THREE.InstancedMesh | null = null;
  /** The mounds that are not as they were. */
  private moved: number[] = [];

  constructor(private readonly earth: THREE.Texture) {
    const lump = new THREE.IcosahedronGeometry(0.5, 0);
    const p = lump.attributes.position;
    for (let i = 0; i < p.count; i++) {
      // The same for the copies of a corner, or it would come apart.
      const dent = 0.6 + 0.4 * Math.abs(Math.sin(p.getX(i) * 31 + p.getY(i) * 57 + p.getZ(i) * 83));
      p.setXYZ(i, p.getX(i) * dent, p.getY(i) * dent * 0.8, p.getZ(i) * dent);
    }
    lump.computeVertexNormals();
    this.clodMesh = new THREE.InstancedMesh(lump, new THREE.MeshLambertMaterial({ map: earth, color: EARTH, flatShading: true }), MAX_CLODS);
    this.clodMesh.frustumCulled = false;
    this.clodMesh.castShadow = this.clodMesh.receiveShadow = true;
    this.clodMesh.count = 0;
    for (let i = 0; i < MAX_CLODS; i++) this.clodMesh.setColorAt(i, color.setScalar(0.6 + 0.45 * ((i * 0.618) % 1)));
    this.group.add(this.clodMesh);
    for (let i = 0; i < 2; i++) this.addPit();
  }

  private addPit(): void {
    const pit = new Pit(this.pits.length + 1, this.earth);
    pit.shape(1);
    pit.hide();
    this.pits.push(pit);
    this.group.add(pit.root);
  }

  /** The graves of a new map, and the mounds over them, in the same order. */
  reset(graves: Grave[], mounds: THREE.InstancedMesh | null): void {
    this.graves = graves;
    this.mounds = mounds;
    this.moved = [];
    this.clods.length = 0;
    this.group.visible = graves.length > 0;
  }

  draw(portals: Portal[], dt: number): void {
    while (this.pits.length < portals.length) this.addPit();
    for (const i of this.moved) this.setMound(i, 1, 0, 0);
    this.moved = [];
    this.pits.forEach((pit, i) => {
      const portal = portals[i];
      if (!portal) return pit.hide();
      const { x, z, dx, dz, age, timeLeft } = portal;
      const falling = age - TREMBLING;
      const open = THREE.MathUtils.clamp(Math.min(falling / OPENING, timeLeft / CLOSING), 0, 1);
      pit.root.position.set(x, 0, z);
      pit.root.rotation.y = Math.atan2(dx, dz);
      pit.shape(open);
      pit.root.visible = open > 0.01;
      const grave = this.graves.findIndex((g) => Math.abs(g.x - x) < 0.01 && Math.abs(g.z - z) < 0.01);
      if (grave >= 0) {
        this.moved.push(grave);
        if (falling < 0) {
          // Something pushes from below, harder and harder.
          const force = age / TREMBLING;
          const beat = Math.max(0, Math.sin(age * 27)) * force;
          this.setMound(grave, 1 + 0.35 * force + 0.55 * beat, 0, Math.sin(age * 71) * 0.03 * force);
        } else {
          // And then there is nothing under it.
          this.setMound(grave, 1.2, timeLeft < CLOSING ? (timeLeft / CLOSING) * 1.3 : Math.min(DEEP + 1, 9 * falling * falling), 0);
        }
      }

      /** Throws a bit of earth from a point of the grave, in shares of its size. */
      const dig = (along: number, aside: number, out: number, up: number, size: number) => {
        const [fx, fz] = [dx * along * LONG + dz * aside * WIDE, dz * along * LONG - dx * aside * WIDE];
        this.throwClod(x + fx, z + fz, (dz * aside + dx * along * 0.6) * out, up, (-dx * aside + dz * along * 0.6) * out, size);
      };
      const spread = () => (Math.random() - 0.5) * 2;
      const often = (each: number) => Math.random() < dt * each;
      if (falling < 0) {
        if (often(16 + 50 * (age / TREMBLING))) dig(spread(), spread(), 0.7, 1.2 + Math.random() * 1.8, 0.05 + Math.random() * 0.1);
      } else if (falling < OPENING) {
        for (let n = 0; n < 2; n++) if (often(60)) dig(spread(), Math.random() < 0.5 ? -1 : 1, 0.6 + Math.random() * 1.7, 2 + Math.random() * 3.4, 0.08 + Math.random() * 0.2);
        // The edge crumbles into the hole.
        if (often(45)) dig(spread(), Math.random() < 0.5 ? -0.9 : 0.9, -0.5, 0.2, 0.08 + Math.random() * 0.14);
      } else if (timeLeft > CLOSING && often(7)) dig(spread(), Math.random() < 0.5 ? -1 : 1, Math.random() * 0.9 - 0.5, 0.8 + Math.random(), 0.05 + Math.random() * 0.1);
    });
    this.drawClods(portals, dt);
  }

  private throwClod(x: number, z: number, vx: number, vy: number, vz: number, size: number): void {
    if (this.clods.length >= MAX_CLODS) this.clods.shift();
    const any = () => (Math.random() - 0.5) * 14;
    this.clods.push({ at: new THREE.Vector3(x, 0.12, z), speed: new THREE.Vector3(vx, vy, vz), turn: new THREE.Vector3(any(), any(), any()), size, left: CLOD_SECONDS * (0.6 + Math.random() * 0.4), resting: false });
  }

  private drawClods(portals: Portal[], dt: number): void {
    const overHole = ({ x, z }: THREE.Vector3) =>
      portals.some((p) => {
        const [fx, fz] = [x - p.x, z - p.z];
        return p.age > TREMBLING + OPENING * 0.5 && Math.abs(fx * p.dx + fz * p.dz) < LONG * 0.9 && Math.abs(fx * p.dz - fz * p.dx) < WIDE * 0.9;
      });
    for (let i = this.clods.length - 1; i >= 0; i--) {
      const c = this.clods[i];
      c.left -= dt;
      if (!c.resting) {
        c.speed.y -= GRAVITY * dt;
        c.at.addScaledVector(c.speed, dt);
        const floor = c.size * 0.25;
        if (c.at.y < floor && !overHole(c.at)) {
          c.at.y = floor;
          if (c.speed.y < -2.5) c.speed.set(c.speed.x * 0.4, -c.speed.y * 0.25, c.speed.z * 0.4);
          else c.resting = true;
        }
      }
      if (c.left <= 0 || c.at.y < -DEEP) this.clods.splice(i, 1);
    }
    this.clods.forEach((c, i) => {
      const age = CLOD_SECONDS - c.left;
      if (!c.resting) euler.set(c.turn.x * age, c.turn.y * age, c.turn.z * age);
      // A stone keeps the turn it had when it stopped.
      if (c.resting && c.turn.lengthSq() > 0) {
        c.turn.multiplyScalar(age);
        c.speed.copy(c.turn);
        c.turn.set(0, 0, 0);
      }
      if (c.resting) euler.set(c.speed.x, c.speed.y, c.speed.z);
      // Sinks into the ground at the end.
      const size = c.size * Math.min(1, c.left / 0.5);
      this.clodMesh.setMatrixAt(i, matrix.compose(position.copy(c.at), rotation.setFromEuler(euler), scale.setScalar(size)));
    });
    this.clodMesh.count = this.clods.length;
    this.clodMesh.instanceMatrix.needsUpdate = true;
  }

  private setMound(grave: number, height: number, sunk: number, shift: number): void {
    if (!this.mounds) return;
    this.mounds.setMatrixAt(grave, moundMatrix(this.graves[grave], height, sunk, shift));
    this.mounds.instanceMatrix.needsUpdate = true;
  }
}
