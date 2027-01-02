import * as THREE from 'three';
import type { Block } from '../sim';

const SQUARE = 24;

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const euler = new THREE.Euler();
const scale = new THREE.Vector3();
const color = new THREE.Color();

/** What a bullet hits. */
export type Surface = 'metal' | 'concrete';

/** Everything of a map that stands still. */
export interface Scenery {
  group: THREE.Group;
  /** Where the lamps shine, for the view to light the nearest ones at night. */
  lamps: THREE.Vector3[];
  /** What each obstacle is made of. */
  surfaces: Map<Block, Surface>;
  /** The mounds over the graves, in the order of the rules. Only in the cemetery. */
  mounds?: THREE.InstancedMesh;
}

/** A fixed sequence for each map, so the street looks the same whenever it is drawn. */
export function randomFrom(seed: number): () => number {
  let s = seed % 233280;
  return () => (s = (s * 9301 + 49297) % 233280) / 233280;
}

/** Collects copies of one model to draw them all at once. */
export class Batch {
  private readonly items: { matrix: THREE.Matrix4; tint: THREE.Color }[] = [];

  constructor(private readonly geometry: THREE.BufferGeometry, private readonly material: THREE.Material) {}

  /** `lean` and `tip` tilt it, in radians. */
  add(x: number, y: number, z: number, width: number, height: number, length: number, yaw: number, tint: number | THREE.Color = 0xffffff, lean = 0, tip = 0): void {
    matrix.compose(position.set(x, y, z), rotation.setFromEuler(euler.set(lean, yaw, tip, 'YXZ')), scale.set(width, height, length));
    this.items.push({ matrix: matrix.clone(), tint: new THREE.Color(tint) });
  }

  addTo(group: THREE.Group, castShadow: boolean): THREE.InstancedMesh[] {
    const meshes: THREE.InstancedMesh[] = [];
    // One mesh per square of the map, so the squares off the screen are skipped.
    const squares = new Map<string, typeof this.items>();
    for (const item of this.items) {
      const { elements: e } = item.matrix;
      const key = `${Math.floor(e[12] / SQUARE)},${Math.floor(e[14] / SQUARE)}`;
      const square = squares.get(key);
      if (square) square.push(item);
      else squares.set(key, [item]);
    }
    for (const items of squares.values()) {
      const mesh = new THREE.InstancedMesh(this.geometry, this.material, items.length);
      items.forEach((item, i) => {
        mesh.setMatrixAt(i, item.matrix);
        mesh.setColorAt(i, item.tint);
      });
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      group.add(mesh);
      meshes.push(mesh);
    }
    return meshes;
  }
}

/** A tuft of grass: thin bent blades, dark at the root. */
export function grassGeometry(): THREE.BufferGeometry {
  const random = randomFrom(5);
  const points: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < 16; i++) {
    const angle = random() * Math.PI * 2;
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const root = random() * 0.16;
    const reach = root + 0.12 + random() * 0.34;
    const height = 0.25 + random() * 0.5;
    const w = 0.03;
    points.push(dx * root - dz * w, 0, dz * root + dx * w, dx * root + dz * w, 0, dz * root - dx * w, dx * reach, height, dz * reach);
    colors.push(0.2, 0.22, 0.1, 0.2, 0.22, 0.1, 0.5 + random() * 0.2, 0.55 + random() * 0.12, 0.27);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  // Lit as if it were flat ground, so no blade turns black.
  g.setAttribute('normal', new THREE.Float32BufferAttribute(points.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

/** Blades have no thickness: light both sides alike, or half of them turn black. */
export function grassMaterial(): THREE.Material {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  return material;
}

/** Adds a tuft of grass of some random size and shade. */
export function addTuft(grass: Batch, x: number, z: number, random: () => number): void {
  const s = 0.5 + random() * 0.9;
  grass.add(x, 0, z, s, s * (0.6 + random() * 0.5), s, random() * 7, color.setHSL(0.17 + random() * 0.08, 0.16 + random() * 0.16, 0.36 + random() * 0.2));
}

/** Grass around the foot of every obstacle. */
export function growAround(grass: Batch, blocks: Block[], each: number, random: () => number): void {
  for (const b of blocks) {
    for (let i = 0; i < each; i++) {
      const along = random() - 0.5;
      const side = random() < 0.5 ? -1 : 1;
      if (random() < 0.5) addTuft(grass, b.x + along * b.width, b.z + (side * b.depth) / 2, random);
      else addTuft(grass, b.x + (side * b.width) / 2, b.z + along * b.depth, random);
    }
  }
}

/** Flat picture lying on the ground, with its texture measured in meters so it never stretches. */
export function flat(x: number, z: number, width: number, depth: number, y: number, meters: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2).translate(x, y, z);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / meters, p.getZ(i) / meters);
  return g;
}

/** Frees what a builder made. The models and textures stay for the next map. */
export function dispose(group: THREE.Group): void {
  group.traverse((o) => {
    if (o instanceof THREE.InstancedMesh) o.dispose();
    else if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}
