import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KINDS, type Config, type ZombieKind } from '../sim';

/**
 * Loads the 3D models and textures. Everything that comes out of here has the size the rules use, and faces +Z.
 * To change a model, replace its file in src/assets.
 */
const FILES = import.meta.glob<string>('../assets/*', { eager: true, query: '?url', import: 'default' });
const urlOf = (name: string) => FILES[`../assets/${name}`];

export const PROPS = ['sedan', 'van', 'bus', 'container', 'dumpster'] as const;
export type PropKind = (typeof PROPS)[number];

/** A walk cycle, with every vertex of every frame stored in textures. Stands with its center at half its height. */
export interface Walker {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
  positions: THREE.DataTexture;
  normals: THREE.DataTexture;
  frames: number;
  /** Texture rows each frame takes. */
  rows: number;
  /** Seconds the original animation takes. */
  seconds: number;
}

/** 1 m wide, 1 m tall and 1 m long, to be stretched over an obstacle, standing on y = 0. */
export interface Prop {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
}

export interface Soldier {
  root: THREE.Group;
  scene: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  action: THREE.AnimationAction;
  gun: THREE.Object3D;
  hand: THREE.Object3D;
  hips: THREE.Object3D;
  spine: THREE.Object3D;
  /** Moment of the run, from 0 to 1, when the feet pass each other: the closest it gets to standing. */
  rest: number;
}

export interface Assets {
  soldier: Soldier;
  walkers: Record<ZombieKind, Walker>;
  props: Record<PropKind, Prop>;
  asphalt: THREE.Texture;
  sidewalk: THREE.Texture;
  facade: THREE.Texture;
}

const WALK_FRAMES: Record<ZombieKind, number> = { common: 48, runner: 20, tank: 40, boss: 48 };
const TEXTURE_WIDTH = 1024;

type Gltf = Awaited<ReturnType<GLTFLoader['loadAsync']>>;

function meshOf(root: THREE.Object3D): THREE.Mesh {
  let found: THREE.Mesh | undefined;
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) found ??= o;
  });
  if (!found) throw new Error('The model has no mesh');
  return found;
}

const mapOf = (mesh: THREE.Mesh) => (mesh.material as THREE.MeshStandardMaterial).map!;

/** The same body with far fewer triangles, for the shadow: merges the vertices that are close together. */
function coarseIndex({ attributes: { position, skinIndex } }: THREE.BufferGeometry, index: number[]): number[] {
  const cell = 0.09;
  const first = new Map<string, number>();
  const merged = Array.from({ length: position.count }, (_, i) => {
    // The bone keeps an arm from merging with the body beside it.
    const key = [position.getX(i), position.getY(i), position.getZ(i)].map((v) => Math.round(v / cell)).join() + ':' + skinIndex.getX(i);
    if (!first.has(key)) first.set(key, i);
    return first.get(key)!;
  });
  const out: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [merged[index[i]], merged[index[i + 1]], merged[index[i + 2]]];
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  }
  return out;
}

/** Plays the animation once and writes down where every vertex goes. */
function bakeWalker(gltf: Gltf, height: number, frames: number): Walker {
  const mesh = meshOf(gltf.scene) as THREE.SkinnedMesh;
  const clip = gltf.animations[0];
  const mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(clip).play();
  const source = mesh.geometry;
  const count = source.attributes.position.count;
  const rows = Math.ceil(count / TEXTURE_WIDTH);
  const size = TEXTURE_WIDTH * rows * frames * 4;
  const positions = new Float32Array(size);
  const normals = new Float32Array(size);
  const posed = new THREE.BufferGeometry();
  posed.setIndex(source.index);
  posed.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const box = new THREE.Box3();

  const frameAt = (frame: number) => {
    mixer.setTime((clip.duration * frame) / frames);
    gltf.scene.updateMatrixWorld(true);
    mesh.skeleton.update();
    const start = TEXTURE_WIDTH * rows * frame * 4;
    for (let i = 0; i < count; i++) {
      mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
      p.toArray(positions, start + i * 4);
      // The normal is what the pose does to a short step along it.
      n.fromBufferAttribute(source.attributes.normal, i).multiplyScalar(0.001);
      tip.fromBufferAttribute(source.attributes.position, i).add(n);
      mesh.applyBoneTransform(i, tip).applyMatrix4(mesh.matrixWorld);
      tip.sub(p).normalize().toArray(normals, start + i * 4);
    }
  };
  for (let f = 0; f < frames; f++) frameAt(f);

  // Same size for the whole walk, and each frame centered over the spot where the rules put the zombie.
  box.makeEmpty();
  for (let i = 0; i < count; i++) box.expandByPoint(p.fromArray(positions, i * 4));
  const scale = height / (box.max.y - box.min.y);
  for (let f = 0; f < frames; f++) {
    const start = TEXTURE_WIDTH * rows * f * 4;
    box.makeEmpty();
    for (let i = 0; i < count; i++) box.expandByPoint(p.fromArray(positions, start + i * 4));
    box.getCenter(n);
    for (let i = 0; i < count; i++) {
      const at = start + i * 4;
      positions[at] = (positions[at] - n.x) * scale;
      positions[at + 1] = (positions[at + 1] - box.min.y) * scale - height / 2;
      positions[at + 2] = (positions[at + 2] - n.z) * scale;
    }
  }

  const texture = (data: Float32Array) => {
    const half = Uint16Array.from(data, THREE.DataUtils.toHalfFloat);
    const t = new THREE.DataTexture(half, TEXTURE_WIDTH, rows * frames, THREE.RGBAFormat, THREE.HalfFloatType);
    t.needsUpdate = true;
    return t;
  };
  const geometry = new THREE.BufferGeometry();
  const full = Array.from(source.index!.array);
  // The coarse body comes after the full one; HordeMesh picks which part to draw.
  geometry.setIndex([...full, ...coarseIndex(source, full)]);
  geometry.setDrawRange(0, full.length);
  const first = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) first.set(positions.subarray(i * 4, i * 4 + 3), i * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(first, 3));
  geometry.setAttribute('normal', source.attributes.normal);
  geometry.setAttribute('uv', source.attributes.uv);
  return { geometry, map: mapOf(mesh), positions: texture(positions), normals: texture(normals), frames, rows, seconds: clip.duration };
}

function makeProp(gltf: Gltf): Prop {
  gltf.scene.updateMatrixWorld(true);
  const mesh = meshOf(gltf.scene);
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  geometry.computeBoundingBox();
  let size = geometry.boundingBox!.getSize(new THREE.Vector3());
  // Lengthwise along Z.
  if (size.x > size.z) geometry.rotateY(Math.PI / 2);
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  size = box.getSize(size);
  geometry.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  geometry.scale(1 / size.x, 1 / size.y, 1 / size.z);
  geometry.computeVertexNormals();
  return { geometry, map: mapOf(mesh) };
}

/** A compact rifle, pointing at +Z from the grip. */
function makeRifle(): THREE.Object3D {
  const part = (w: number, h: number, d: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(0, y, z);
  const tan = mergeGeometries([part(0.06, 0.1, 0.42, 0.05, 0.12), part(0.05, 0.13, 0.24, 0.02, -0.24), part(0.055, 0.07, 0.3, 0.05, 0.46)]);
  const black = mergeGeometries([part(0.03, 0.03, 0.28, 0.06, 0.72), part(0.04, 0.05, 0.16, 0.13, 0.12), part(0.035, 0.2, 0.08, -0.08, 0.18), part(0.035, 0.12, 0.05, -0.05, 0)]);
  const group = new THREE.Group();
  group.add(
    new THREE.Mesh(tan, new THREE.MeshLambertMaterial({ color: 0x5a4a38 })),
    new THREE.Mesh(black, new THREE.MeshLambertMaterial({ color: 0x1d1f22 })),
  );
  return group;
}

function makeSoldier(gltf: Gltf, height: number): Soldier {
  const { scene } = gltf;
  const bone = (name: string) => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`The soldier has no ${name} bone`);
    return found;
  };
  const mesh = meshOf(scene) as THREE.SkinnedMesh;
  mesh.material = new THREE.MeshLambertMaterial({ map: mapOf(mesh) });
  mesh.frustumCulled = false;
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(gltf.animations[0]);
  action.play();
  mixer.update(0);
  scene.updateMatrixWorld(true);
  mesh.skeleton.update();
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++)
    box.expandByPoint(mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld));
  const scale = height / (box.max.y - box.min.y);
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  body.add(scene);
  const [left, right] = [bone('LeftFoot'), bone('RightFoot')];
  let rest = 0;
  let closest = Infinity;
  for (let i = 0; i < 40; i++) {
    action.time = (i / 40) * action.getClip().duration;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    const gap = left.getWorldPosition(new THREE.Vector3()).distanceTo(right.getWorldPosition(p));
    if (gap < closest) [closest, rest] = [gap, i / 40];
  }
  const gun = makeRifle();
  root.add(body, gun);
  root.traverse((o) => (o.castShadow = true));
  return { root, scene, mixer, action, gun, hand: bone('RightHand'), hips: bone('Hips'), spine: bone('Spine02'), rest };
}

export async function loadAssets(config: Config): Promise<Assets> {
  const gltf = new GLTFLoader();
  const textures = new THREE.TextureLoader();
  const model = (name: string) => gltf.loadAsync(urlOf(`${name}.glb`));
  const texture = async (name: string) => {
    const t = await textures.loadAsync(urlOf(`${name}.webp`));
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const [soldier, zombies, props, asphalt, sidewalk, facade] = await Promise.all([
    model('soldier'),
    Promise.all(KINDS.map(model)),
    Promise.all(PROPS.map(model)),
    texture('asphalt'),
    texture('sidewalk'),
    texture('facade'),
  ]);
  return {
    soldier: makeSoldier(soldier, config.player.height),
    walkers: Object.fromEntries(
      KINDS.map((k, i) => [k, bakeWalker(zombies[i], config.zombies[k].height, WALK_FRAMES[k])]),
    ) as Record<ZombieKind, Walker>,
    props: Object.fromEntries(PROPS.map((k, i) => [k, makeProp(props[i])])) as Record<PropKind, Prop>,
    asphalt,
    sidewalk,
    facade,
  };
}

/** What floats, and a root that also has the light on the ground, which stays still. */
export interface ItemModel {
  root: THREE.Group;
  item: THREE.Object3D;
}

function itemLight(color: number): THREE.Object3D {
  const light = (geometry: THREE.BufferGeometry, opacity: number) => {
    const mesh = new THREE.Mesh(
      geometry.rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    mesh.position.y = 0.05;
    return mesh;
  };
  return new THREE.Group().add(light(new THREE.RingGeometry(0.92, 1.05, 40), 0.8), light(new THREE.CircleGeometry(0.92, 40), 0.2));
}

/** Six barrels that spin, pointing at +Z from the grip. */
export function createMinigunModel(): { root: THREE.Group; barrels: THREE.Object3D } {
  const metal = (color: number, glow: number, parts: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(
      mergeGeometries(parts.map((g) => g.toNonIndexed())),
      new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: glow }),
    );
    mesh.castShadow = true;
    return mesh;
  };
  const tube = (radius: number, length: number, x: number, y: number, z: number) =>
    new THREE.CylinderGeometry(radius, radius, length, 10).rotateX(Math.PI / 2).translate(x, y, z);
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const around = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3) * 0.065, Math.sin((i * Math.PI) / 3) * 0.065]);
  const barrels = new THREE.Group().add(
    metal(0x5c6166, 0.12, around.map(([x, y]) => tube(0.024, 0.85, x, y, 0.72))),
    metal(0x24272a, 0.1, [tube(0.105, 0.05, 0, 0, 0.5), tube(0.105, 0.05, 0, 0, 0.82), tube(0.1, 0.04, 0, 0, 1.12)]),
  );
  const root = new THREE.Group().add(
    barrels,
    metal(0x34393a, 0.12, [tube(0.125, 0.42, 0, 0, 0.12), tube(0.09, 0.16, 0, 0, -0.16), box(0.05, 0.16, 0.05, 0, 0.17, 0.02), box(0.05, 0.16, 0.05, 0, 0.17, 0.26), box(0.06, 0.05, 0.36, 0, 0.26, 0.14)]),
    metal(0x59603c, 0.12, [box(0.24, 0.26, 0.32, -0.24, -0.1, 0.06)]),
    metal(0xc8963c, 0.25, [0, 1, 2, 3].map((i) => box(0.12, 0.03, 0.045, -0.15, 0.06 + i * 0.012, -0.04 + i * 0.06))),
  );
  return { root, barrels };
}

/** The minigun waiting on the map. */
export function createMinigunItem(): ItemModel {
  const item = createMinigunModel().root;
  item.children.forEach((part) => (part.position.z -= 0.45));
  item.scale.setScalar(1.7);
  return { root: new THREE.Group().add(item, itemLight(0xffb545)), item };
}


export function createMedkitModel(): ItemModel {
  const part = (color: number, glow: number, ...boxes: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.55 }));
    mesh.castShadow = true;
    return mesh;
  };
  const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const kit = new THREE.Group();
  kit.add(
    part(0xe9e6dc, 0.22, box(1.3, 0.2, 0.95, 0, 0.12), box(1.3, 0.2, 0.95, 0, -0.12)),
    part(0xc8201a, 0.5, box(0.6, 0.03, 0.2, 0, 0.23), box(0.2, 0.03, 0.6, 0, 0.23), box(0.6, 0.03, 0.2, 0, -0.23), box(0.2, 0.03, 0.6, 0, -0.23)),
    part(0x34383a, 0, box(1.26, 0.05, 0.91), box(0.5, 0.08, 0.08, 0, 0, -0.68), box(0.08, 0.08, 0.2, -0.22, 0, -0.56), box(0.08, 0.08, 0.2, 0.22, 0, -0.56), box(0.12, 0.16, 0.06, -0.38, 0, 0.49), box(0.12, 0.16, 0.06, 0.38, 0, 0.49)),
  );
  const root = new THREE.Group();
  root.add(kit, itemLight(0x6dff9a));
  return { root, item: kit };
}

/** A can of fuel, lying down so its label faces the camera. */
export function createFuelModel(): ItemModel {
  const part = (color: number, glow: number, ...parts: THREE.BufferGeometry[]) => {
    const mesh = new THREE.Mesh(
      mergeGeometries(parts.map((g) => g.toNonIndexed())),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: glow, roughness: 0.5 }),
    );
    mesh.castShadow = true;
    return mesh;
  };
  const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  // The fold that every can of this kind has on its sides.
  const cross = (y: number) => [0.72, -0.72].map((turn) => new THREE.BoxGeometry(0.09, 0.05, 1.1).rotateY(turn).translate(0, y, 0.06));
  const can = new THREE.Group().add(
    part(0xb5260f, 0.35, box(0.96, 0.42, 1.2, 0, 0, 0.06), box(0.7, 0.36, 0.16, -0.08, 0, -0.6)),
    part(0xff9a3c, 0.6, ...cross(0.21), ...cross(-0.21)),
    part(0x2c2e2f, 0.05, ...[-0.3, -0.1, 0.1].map((x) => box(0.07, 0.1, 0.24, x, 0, -0.76)), box(0.5, 0.1, 0.07, -0.1, 0, -0.88)),
    part(0xd8a441, 0.3, new THREE.CylinderGeometry(0.11, 0.11, 0.24, 12).rotateX(Math.PI / 2).translate(0.34, 0, -0.64)),
  );
  return { root: new THREE.Group().add(can, itemLight(0xff7a1f)), item: can };
}

export function createBombModel(): THREE.Object3D {
  const shell = new THREE.Mesh(new THREE.CapsuleGeometry(0.26, 0.6, 4, 12), new THREE.MeshLambertMaterial({ color: 0x4a5138 }));
  const fins = new THREE.Mesh(
    mergeGeometries([new THREE.BoxGeometry(0.7, 0.3, 0.04), new THREE.BoxGeometry(0.04, 0.3, 0.7)]).translate(0, 0.6, 0),
    new THREE.MeshLambertMaterial({ color: 0x2b2e26 }),
  );
  const group = new THREE.Group();
  group.add(shell, fins);
  group.traverse((o) => (o.castShadow = true));
  return group;
}
