import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { KINDS, isBoss, type Config, type ZombieKind } from '../sim';
import { CLIMB_FRAMES, climber } from './climb';
import { createPool } from './glow';

/**
 * Loads the 3D models and textures. Everything that comes out of here has the size the rules use, and faces +Z.
 * To change a model, replace its file in src/assets.
 */
const FILES = import.meta.glob<string>('../assets/*', { eager: true, query: '?url', import: 'default' });
const urlOf = (name: string) => FILES[`../assets/${name}`];

export const PROPS = ['sedan', 'van', 'bus', 'container', 'dumpster'] as const;
export type PropKind = (typeof PROPS)[number];
/** What the cemetery is made of. */
export const STONES = ['mausoleum', 'tomb', 'headstone', 'cross', 'angel', 'deadtree', 'stonewall'] as const;
export type StoneKind = (typeof STONES)[number];
/** What the soldier sees of themself in first person: two weapons and a closed hand, which serves for both sides. */
const OWN = ['rifle', 'minigun', 'fist'] as const;
const ITEMS = ['medkit', 'fuel', 'minigun', 'rifle', 'bomb'] as const;

/** A walk cycle, with every vertex of every frame stored in textures. Stands with its center at half its height. */
export interface Walker {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
  positions: THREE.DataTexture;
  normals: THREE.DataTexture;
  frames: number;
  /** Frames of the climb out of a grave, after the ones of the walk. Bosses have none. */
  climb: number;
  /** Texture rows each frame takes. */
  rows: number;
  /** Seconds the original animation takes. */
  seconds: number;
}

/** A thing to carry, in the size and position it has in the game. */
export interface Thing {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
}

/** 1 m wide, 1 m tall and 1 m long, to be stretched over an obstacle, standing on y = 0. */
export interface Prop {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
  /** Its proportions before that. */
  size: THREE.Vector3;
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
  /** The arm that throws. */
  leftArm: THREE.Object3D;
  leftForearm: THREE.Object3D;
  leftHand: THREE.Object3D;
  /** Moment of the run, from 0 to 1, when the feet pass each other: the closest it gets to standing. */
  rest: number;
}

export interface Assets {
  soldier: Soldier;
  walkers: Record<ZombieKind, Walker>;
  props: Record<PropKind, Prop>;
  stones: Record<StoneKind, Prop>;
  items: Record<(typeof ITEMS)[number], Thing>;
  /** As they come in the files, with their middle at 0. The weapons point at -X. */
  own: Record<(typeof OWN)[number], Thing>;
  /** White paint on black. */
  spray: THREE.Texture;
  /** The stick the soldier throws, seen from the side with its tip to the left. */
  flare: THREE.Texture;
  asphalt: THREE.Texture;
  sidewalk: THREE.Texture;
  facade: THREE.Texture;
  /** The sides of the buildings. */
  brick: THREE.Texture;
  /** Old cast concrete, 2 m wide. */
  concrete: THREE.Texture;
  /** The ground of the cemetery, and its paths. */
  soil: THREE.Texture;
  gravel: THREE.Texture;
}

const WALK_FRAMES: Record<ZombieKind, number> = { common: 48, runner: 20, tank: 40, boss: 48, bloater: 40, charger: 48, summoner: 48 };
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
function bakeWalker(gltf: Gltf, height: number, frames: number, climb: number): Walker {
  const mesh = meshOf(gltf.scene) as THREE.SkinnedMesh;
  const clip = gltf.animations[0];
  const mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(clip).play();
  const source = mesh.geometry;
  const count = source.attributes.position.count;
  const rows = Math.ceil(count / TEXTURE_WIDTH);
  const size = TEXTURE_WIDTH * rows * (frames + climb) * 4;
  const positions = new Float32Array(size);
  const normals = new Float32Array(size);
  const posed = new THREE.BufferGeometry();
  posed.setIndex(source.index);
  posed.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const box = new THREE.Box3();

  const write = (frame: number) => {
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
  for (let f = 0; f < frames; f++) {
    mixer.setTime((clip.duration * f) / frames);
    write(f);
  }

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

  if (climb > 0) {
    mixer.setTime(0);
    const pose = climber(gltf.scene);
    for (let f = 0; f < climb; f++) {
      const { hips, up, ahead } = pose(f / (climb - 1));
      write(frames + f);
      const start = TEXTURE_WIDTH * rows * (frames + f) * 4;
      for (let at = start; at < start + count * 4; at += 4) {
        positions[at] = (positions[at] - hips.x) * scale;
        positions[at + 1] = (positions[at + 1] - hips.y) * scale + up * height - height / 2;
        positions[at + 2] = (positions[at + 2] - hips.z) * scale + ahead * height;
      }
    }
  }

  const texture = (data: Float32Array) => {
    const half = Uint16Array.from(data, THREE.DataUtils.toHalfFloat);
    const t = new THREE.DataTexture(half, TEXTURE_WIDTH, rows * (frames + climb), THREE.RGBAFormat, THREE.HalfFloatType);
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
  return { geometry, map: mapOf(mesh), positions: texture(positions), normals: texture(normals), frames, climb, rows, seconds: clip.duration };
}

/** `crease` is the sharpest angle, in radians, that still looks round. Without it everything does. */
function makeProp(gltf: Gltf, crease?: number): Prop {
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
  return { geometry: crease ? toCreasedNormals(geometry, crease) : geometry, map: mapOf(mesh), size };
}

/** How each file is laid: turned, then scaled, then moved. The guns point at +Z from the grip; the others lie with their front up. */
const LAYOUT: Record<(typeof ITEMS)[number], { turn: [number, number, number]; scale: number; move: [number, number, number] }> = {
  medkit: { turn: [-Math.PI / 2, 0, 0], scale: 1.45, move: [0, 0, 0] },
  fuel: { turn: [-Math.PI / 2, 0, 0], scale: 1.5, move: [0, 0, 0] },
  minigun: { turn: [0, Math.PI / 2, 0], scale: 1.5, move: [0, 0, 0.42] },
  rifle: { turn: [0, Math.PI / 2, 0], scale: 1.25, move: [0, 0.06, 0.25] },
  // Nose down.
  bomb: { turn: [0, 0, Math.PI / 2], scale: 2.1, move: [0, 0.6, 0] },
};

function makeThing(gltf: Gltf, kind: (typeof ITEMS)[number]): Thing {
  gltf.scene.updateMatrixWorld(true);
  const mesh = meshOf(gltf.scene);
  const { turn, scale, move } = LAYOUT[kind];
  const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
  geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn))).scale(scale, scale, scale).translate(...move);
  return { geometry, map: mapOf(mesh) };
}

function makeOwn(gltf: Gltf): Thing {
  const mesh = meshOf(gltf.scene);
  const map = mapOf(mesh);
  // So close to the eyes, and at such a slant, it would be a blur.
  map.anisotropy = 8;
  return { geometry: mesh.geometry.clone().center(), map };
}

/** `glow` is how much of its own light it gives, to be found in the dark. */
function meshOfThing({ geometry, map }: Thing, glow: number): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: glow }));
  mesh.castShadow = true;
  return mesh;
}

/** The soldier and what they hold are drawn after the silhouette, so they never count as something that hides them. */
export const AFTER_GHOST = 2;

function makeSoldier(gltf: Gltf, height: number, rifle: Thing): Soldier {
  const { scene } = gltf;
  const bone = (name: string) => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`The soldier has no ${name} bone`);
    return found;
  };
  const mesh = meshOf(scene) as THREE.SkinnedMesh;
  const map = mapOf(mesh);
  const skin = new THREE.MeshLambertMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.3 });
  // A cold light around the outline, which no zombie has.
  skin.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'outgoingLight += vec3(0.42, 0.66, 0.82) * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.5) * 0.65;\n#include <opaque_fragment>',
    );
  };
  mesh.material = skin;
  mesh.frustumCulled = false;
  // The same body, drawn only where something hides it. It goes before the real one, or it would show through itself.
  const ghost = new THREE.SkinnedMesh(mesh.geometry, new THREE.MeshBasicMaterial({ color: 0x3fb4ee, depthFunc: THREE.GreaterDepth, depthWrite: false }));
  ghost.bind(mesh.skeleton, mesh.bindMatrix);
  ghost.frustumCulled = false;
  ghost.renderOrder = AFTER_GHOST - 1;
  mesh.parent!.add(ghost);
  ghost.position.copy(mesh.position);
  ghost.quaternion.copy(mesh.quaternion);
  ghost.scale.copy(mesh.scale);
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
  const gun = meshOfThing(rifle, 0.25);
  root.add(body, gun);
  root.traverse((o) => {
    if (o === ghost) return;
    o.castShadow = true;
    o.renderOrder = AFTER_GHOST;
  });
  return {
    root, scene, mixer, action, gun, hand: bone('RightHand'), hips: bone('Hips'), spine: bone('Spine02'),
    leftArm: bone('LeftArm'), leftForearm: bone('LeftForeArm'), leftHand: bone('LeftHand'), rest,
  };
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
  const [soldier, zombies, props, things, own, stones, spray, flare, asphalt, sidewalk, facade, brick, concrete, soil, gravel] = await Promise.all([
    model('soldier'),
    Promise.all(KINDS.map(model)),
    Promise.all(PROPS.map(model)),
    Promise.all(ITEMS.map(model)),
    Promise.all(OWN.map((k) => model(`fp-${k}`))),
    Promise.all(STONES.map(model)),
    texture('spray'),
    texture('flare'),
    texture('asphalt'),
    texture('sidewalk'),
    texture('facade'),
    texture('brick'),
    texture('concrete'),
    texture('soil'),
    texture('gravel'),
  ]);
  const items = Object.fromEntries(ITEMS.map((k, i) => [k, makeThing(things[i], k)])) as Assets['items'];
  return {
    soldier: makeSoldier(soldier, config.player.height, items.rifle),
    walkers: Object.fromEntries(
      KINDS.map((k, i) => [k, bakeWalker(zombies[i], config.zombies[k].height, WALK_FRAMES[k], isBoss(k) ? 0 : CLIMB_FRAMES)]),
    ) as Record<ZombieKind, Walker>,
    props: Object.fromEntries(PROPS.map((k, i) => [k, makeProp(props[i])])) as Record<PropKind, Prop>,
    stones: Object.fromEntries(STONES.map((k, i) => [k, makeProp(stones[i], 0.5)])) as Record<StoneKind, Prop>,
    items,
    own: Object.fromEntries(OWN.map((k, i) => [k, makeOwn(own[i])])) as Assets['own'],
    spray,
    flare,
    asphalt,
    sidewalk,
    facade,
    brick,
    concrete,
    soil,
    gravel,
  };
}

/** What floats, and a root that also has the light on the ground, which stays still. */
export interface ItemModel {
  root: THREE.Group;
  item: THREE.Object3D;
}

/** The light an item throws on the ground below it. */
function itemLight(...color: [number, number, number]): THREE.Object3D {
  const hot = color.map((c) => 0.55 + c * 0.45) as [number, number, number];
  const light = createPool(1.75, color, hot, 0.12, 0);
  light.material.uniforms.strength.value = 1.05;
  light.position.y = 0.05;
  return light;
}

/** In the file, in meters from its middle, where the barrels end and the body begins. */
const BARRELS_END = 0.03;

/** Its barrels spin, and point at +Z from the grip. */
export function createMinigunModel({ items }: Assets, glow = 0.2): { root: THREE.Group; barrels: THREE.Object3D } {
  const { geometry, map } = items.minigun;
  const { scale, move } = LAYOUT.minigun;
  const { position } = geometry.attributes;
  const index = geometry.index!.array;
  const border = move[2] - BARRELS_END * scale;
  const parts: { barrels: number[]; body: number[] } = { barrels: [], body: [] };
  const box = new THREE.Box3();
  const p = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]];
    const isBarrel = corners.every((v) => position.getZ(v) > border);
    parts[isBarrel ? 'barrels' : 'body'].push(...corners);
    if (isBarrel) for (const v of corners) box.expandByPoint(p.fromBufferAttribute(position, v));
  }
  const axis = box.getCenter(new THREE.Vector3()).setZ(0);
  const piece = (corners: number[]) => {
    const part = geometry.clone();
    part.setIndex(corners);
    return meshOfThing({ geometry: part, map }, glow);
  };
  const turning = piece(parts.barrels);
  turning.position.copy(axis).negate();
  const barrels = new THREE.Group().add(turning);
  barrels.position.copy(axis);
  return { root: new THREE.Group().add(barrels, piece(parts.body)), barrels };
}

/** The minigun waiting on the map. */
export function createMinigunItem(assets: Assets): ItemModel {
  const gun = createMinigunModel(assets, 0.35).root;
  gun.children.forEach((part) => (part.position.z -= LAYOUT.minigun.move[2]));
  // On its side, because from above it is only a thin line.
  gun.rotation.z = 1.15;
  gun.scale.setScalar(1.9);
  const item = new THREE.Group().add(gun);
  return { root: new THREE.Group().add(item, itemLight(1, 0.62, 0.14)), item };
}

export function createMedkitModel({ items }: Assets): ItemModel {
  const item = meshOfThing(items.medkit, 0.25);
  return { root: new THREE.Group().add(item, itemLight(0.2, 0.95, 0.45)), item };
}

export function createFuelModel({ items }: Assets): ItemModel {
  const item = meshOfThing(items.fuel, 0.18);
  return { root: new THREE.Group().add(item, itemLight(1, 0.34, 0.05)), item };
}

export function createBombModel(assets: Assets): THREE.Object3D {
  const { geometry, map } = assets.items.bomb;
  // Its paint is darker than all around it.
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map, color: new THREE.Color().setScalar(2) }));
  mesh.castShadow = true;
  return mesh;
}

/** The stick the soldier throws: turned around its length, from the cap below to the burnt tip above, with the picture of a real one around it. */
export function createFlareModel(assets: Assets): THREE.Object3D {
  // Radius and height, from the cap to the tip.
  const outline = [[0, -0.3], [0.05, -0.3], [0.054, -0.29], [0.054, -0.24], [0.047, -0.235], [0.047, 0.165], [0.052, 0.17], [0.052, 0.225], [0.044, 0.23], [0.042, 0.27], [0.036, 0.3], [0.02, 0.312], [0, 0.31]];
  const geometry = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 14);
  const { position, uv } = geometry.attributes;
  // The picture is of one side, so it goes around twice, there and back.
  for (let i = 0; i < position.count; i++) uv.setXY(i, 0.995 - ((position.getY(i) + 0.3) / 0.612) * 0.99, 0.08 + 0.84 * Math.abs(((uv.getX(i) * 2) % 2) - 1));
  return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ map: assets.flare }));
}
