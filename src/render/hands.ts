import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Assets, Thing } from './models';

interface Pose {
  at: [number, number, number];
  turn: [number, number, number];
}

/** Meters for each unit of the files. */
const SIZE = { rifle: 0.88, minigun: 0.92, hand: 0.36 };
/**
 * Where things are, in meters, with -Z ahead and +X to the right. `at` is from the eyes for the weapons, and from the middle
 * of the weapon for the hands. `turn` comes after the basic pose of each one.
 */
const POSE = {
  rifle: { at: [0.115, -0.15, -0.49], turn: [0.02, 0.05, 0] },
  minigun: { at: [0.2, -0.235, -0.68], turn: [0.07, 0.07, 1.12] },
  /** On the grip, and under the handguard. */
  rifleRight: { at: [0.002, -0.06, 0.145], turn: [0, 0, 0] },
  rifleLeft: { at: [0, 0.022, -0.13], turn: [0.25, 0.55, 0] },
  /** On the grip behind, and on the handle above. */
  minigunRight: { at: [0, 0.07, 0.41], turn: [0, 0, 0] },
  minigunLeft: { at: [0, 0.145, 0.07], turn: [0.22, -0.2, 0] },
} satisfies Record<string, Pose>;
/** In the file of the hand: the middle of what it holds, the way from the wrist to the elbow, and where the sleeve begins to be stretched. */
const HOLD = new THREE.Vector3(-0.25, 0.1, -0.03);
const FOREARM = new THREE.Vector3(0.86, -0.51, 0);
const STRETCH = { from: 0.27, times: 3.2 };
/** In the file of the minigun, where the barrels end and the body begins. */
const BARRELS_END = 0.05;

/** From the middle of the weapon to the end of the barrel, and to where the empty cases jump out. */
const MUZZLE = { rifle: new THREE.Vector3(0, 0.041, -0.43), minigun: new THREE.Vector3(0, 0.03, -0.45) };
const PORT = { rifle: new THREE.Vector3(0.03, 0.045, 0.03), minigun: new THREE.Vector3(0.09, -0.02, 0.15) };
/** How the weapon is carried in a run: across the chest, with the barrel down and to the left. The other one is too heavy for that. */
const CARRY = {
  rifle: { at: [-0.015, -0.05, 0.03], turn: [-0.3, 0.72, 0.28] },
  minigun: { at: [-0.02, -0.05, 0.03], turn: [-0.2, 0.26, 0.1] },
} satisfies Record<string, Pose>;
/** Seconds after a shot in which the weapon stays up. */
const READY = 0.7;
const RECOIL = { rifle: 0.035, minigun: 0.018 };
const CASES = 14;
const SMOKES = 8;

const point = new THREE.Vector3();

/** Fire leaving a barrel: a hot middle and torn tongues, no two alike. */
function flashTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.translate(64, 64);
  c.filter = 'blur(2px)';
  const tongue = (angle: number, long: number, wide: number, light: string) => {
    const g = c.createLinearGradient(0, 0, long, 0);
    g.addColorStop(0, light);
    g.addColorStop(1, 'rgba(255,90,10,0)');
    c.save();
    c.rotate(angle);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -wide);
    c.quadraticCurveTo(long * 0.45, -wide * 1.3, long, wide * 0.5);
    c.quadraticCurveTo(long * 0.4, wide * 0.9, 0, wide);
    c.fill();
    c.restore();
  };
  // The flash hider has five slots, and the gas leaves through them.
  [[0.1, 58, 8], [1.35, 40, 6], [2.7, 52, 7], [3.75, 34, 6], [5.05, 60, 8], [0.75, 26, 5], [4.4, 24, 5], [2, 22, 5]].forEach(([a, l, w]) => tongue(a, l, w, 'rgba(255,170,70,0.85)'));
  const hot = c.createRadialGradient(3, -2, 0, 0, 0, 24);
  hot.addColorStop(0, 'rgba(255,250,225,1)');
  hot.addColorStop(0.4, 'rgba(255,205,120,0.8)');
  hot.addColorStop(1, 'rgba(255,120,30,0)');
  c.fillStyle = hot;
  c.fillRect(-64, -64, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

/** Something thrown out of the weapon. */
interface Loose<T> {
  object: T;
  way: THREE.Vector3;
  age: number;
}

/** A mirrored shape has its faces inside out. */
function flip(geometry: THREE.BufferGeometry): void {
  const index = geometry.index!.array;
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
}

/** The sleeve ends right after the wrist. This takes its end off the screen. */
function longer(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const { position } = geometry.attributes;
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const past = p.dot(FOREARM) - STRETCH.from;
    if (past > 0) p.addScaledVector(FOREARM, past * (STRETCH.times - 1));
    position.setXYZ(i, p.x, p.y, p.z);
  }
  return geometry;
}

/** What is ahead of `border`, and the rest. */
function split(geometry: THREE.BufferGeometry, border: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const { position } = geometry.attributes;
  const index = geometry.index!.array;
  const parts: [number[], number[]] = [[], []];
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i], index[i + 1], index[i + 2]];
    parts[corners.every((v) => position.getZ(v) < border) ? 0 : 1].push(...corners);
  }
  return parts.map((corners) => {
    const part = geometry.clone();
    part.setIndex(corners);
    return part.toNonIndexed();
  }) as [THREE.BufferGeometry, THREE.BufferGeometry];
}

/** The rail on top of the rifle, where the model had a sight that the game doesn't use. */
function rail(): THREE.Mesh {
  const parts = [new THREE.BoxGeometry(0.014, 0.008, 0.095).translate(0, 0.0605, 0.04)];
  for (let z = -0.002; z < 0.086; z += 0.0088) parts.push(new THREE.BoxGeometry(0.019, 0.006, 0.0048).translate(0, 0.0655, z));
  return new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardMaterial({ color: 0x1b1c1d, metalness: 0.5, roughness: 0.55 }));
}

/** What the soldier sees of themself: arms and weapon. Drawn over the finished scene, so walls never cut them. */
export class Hands {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.02, 10);
  private readonly sky = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();
  private readonly shot = new THREE.PointLight(0xffc766, 0, 4);
  /** All that moves with a step or a shot. */
  private readonly rig = new THREE.Group();
  private readonly flash: THREE.Sprite;
  private readonly rifle = new THREE.Group();
  private readonly minigun = new THREE.Group();
  private readonly barrels = new THREE.Group();
  private kick = 0;
  private burst = 0;
  private spin = 0;
  /** From 0 to 1, out of the way. */
  private lowered = 0;
  /** From 0 to 1, moving, and carrying the weapon as in a run. */
  private stride = 0;
  private carried = 0;
  private sinceShot = READY;
  private swayX = 0;
  private swayY = 0;
  private breath = 0;
  private readonly cases: Loose<THREE.Mesh>[] = [];
  private readonly smokes: Loose<THREE.Sprite>[] = [];
  private nextCase = 0;
  /** Size of the fire of this shot. */
  private spread = 1;
  private nextSmoke = 0;

  constructor({ own }: Assets, puff: THREE.Texture, renderer: THREE.WebGLRenderer) {
    // Steel and leather only look like it with something around to reflect.
    const maker = new THREE.PMREMGenerator(renderer);
    this.scene.environment = maker.fromScene(new RoomEnvironment(), 0.04).texture;
    maker.dispose();

    const steel = (thing: Thing) => new THREE.MeshStandardMaterial({ map: thing.map, color: 0xa9abae, metalness: 0.6, roughness: 0.42 });
    const cloth = (thing: Thing) => new THREE.MeshStandardMaterial({ map: thing.map, color: 0x94948c, metalness: 0, roughness: 0.8 });
    const fist = { geometry: longer(own.fist.geometry.clone()).translate(-HOLD.x, -HOLD.y, -HOLD.z), material: cloth(own.fist) };
    // Where the X, Y and Z of the file go. The ones that swap two axes also mirror the hand.
    const [x, y, z] = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    const hand = (of: typeof fist, [a, b, c]: THREE.Vector3[], { at, turn }: Pose) => {
      const pose = new THREE.Matrix4().makeBasis(a, b, c);
      const mesh = new THREE.Mesh(of.geometry.clone().applyMatrix4(pose), of.material);
      if (pose.determinant() < 0) flip(mesh.geometry);
      mesh.scale.setScalar(SIZE.hand);
      mesh.position.fromArray(at);
      mesh.rotation.set(...turn);
      return mesh;
    };
    const weapon = (thing: Thing, size: number) => thing.geometry.clone().rotateY(-Math.PI / 2).scale(size, size, size);

    const metal = steel(own.rifle);
    this.rifle.add(new THREE.Mesh(weapon(own.rifle, SIZE.rifle), metal), rail());
    this.rifle.add(hand(fist, [z, y, x], POSE.rifleRight), hand(fist, [x.clone().negate(), z.clone().negate(), y.clone().negate()], POSE.rifleLeft));

    const [spins, still] = split(weapon(own.minigun, SIZE.minigun), -BARRELS_END * SIZE.minigun);
    const iron = steel(own.minigun);
    const axis = new THREE.Box3().setFromBufferAttribute(spins.getAttribute('position') as THREE.BufferAttribute).getCenter(new THREE.Vector3());
    this.barrels.position.copy(axis);
    this.barrels.add(new THREE.Mesh(spins.translate(-axis.x, -axis.y, -axis.z), iron));
    this.minigun.add(this.barrels, new THREE.Mesh(still, iron));
    this.minigun.add(hand(fist, [z, y, x], POSE.minigunRight), hand(fist, [z, x, y], POSE.minigunLeft));
    for (const k of ['rifle', 'minigun'] as const) {
      this[k].position.fromArray(POSE[k].at);
      this[k].rotation.set(...(POSE[k] as Pose).turn);
    }
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: flashTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    this.rig.add(this.rifle, this.minigun, this.flash, this.shot);
    this.scene.add(this.sky, this.sun, this.sun.target, this.rig);
    this.sun.position.set(-0.7, 1.6, 0.5);
    const brass = new THREE.MeshStandardMaterial({ color: 0x9a7436, metalness: 0.85, roughness: 0.34, side: THREE.DoubleSide });
    // An empty rifle case: the rim, the groove, the body, the shoulder and the open neck.
    const outline = [[0, -0.015], [0.0048, -0.015], [0.0048, -0.0138], [0.0039, -0.0132], [0.0039, -0.0124], [0.0048, -0.0116], [0.0045, 0.0062], [0.0031, 0.0092], [0.0031, 0.015]];
    const shape = new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 12);
    for (let i = 0; i < CASES; i++) this.cases.push({ object: new THREE.Mesh(shape, brass), way: new THREE.Vector3(), age: 9 });
    for (let i = 0; i < SMOKES; i++) {
      const material = new THREE.SpriteMaterial({ map: puff, color: 0x9a948a, transparent: true, depthWrite: false });
      this.smokes.push({ object: new THREE.Sprite(material), way: new THREE.Vector3(), age: 9 });
    }
    for (const { object } of [...this.cases, ...this.smokes]) {
      object.visible = false;
      this.scene.add(object);
    }
  }

  /** How much the last shots push the head back, in radians. */
  get recoil(): number {
    return this.kick * 0.16;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** The same light as the scene, and some more at night, or the weapon would be a black stain. */
  light(sky: THREE.HemisphereLight, sun: THREE.DirectionalLight, night: boolean): void {
    this.sky.copy(sky);
    this.sky.intensity *= night ? 1.15 : 1;
    this.sun.color.copy(sun.color);
    this.sun.intensity = sun.intensity * (night ? 1 : 0.8);
    this.scene.environmentIntensity = night ? 0.26 : 0.42;
  }

  reset(): void {
    this.kick = this.burst = this.lowered = this.swayX = this.swayY = this.stride = this.carried = 0;
    this.sinceShot = READY;
  }

  shoot(heavy: boolean): void {
    this.kick = Math.min(0.08, this.kick + (heavy ? RECOIL.minigun : RECOIL.rifle));
    this.burst = 1;
    this.sinceShot = 0;
    if (heavy) this.spin = 9;
    this.flash.material.rotation = Math.random() * 7;
    this.spread = 0.75 + Math.random() * 0.5;
    const kind = heavy ? 'minigun' : 'rifle';
    const spent = this.cases[this.nextCase++ % CASES];
    spent.age = 0;
    spent.object.position.copy(this[kind].localToWorld(point.copy(PORT[kind])));
    spent.object.rotation.set(Math.random() * 7, Math.random() * 7, 0);
    spent.way.set(1.1 + Math.random() * 0.5, 0.9 + Math.random() * 0.5, 0.15 + Math.random() * 0.3);
    if (this.nextCase % (heavy ? 5 : 2)) return;
    const smoke = this.smokes[this.nextSmoke++ % SMOKES];
    smoke.age = 0;
    smoke.object.position.copy(this[kind].localToWorld(point.copy(MUZZLE[kind])));
    smoke.object.material.rotation = Math.random() * 7;
    smoke.way.set((Math.random() - 0.3) * 0.25, 0.22 + Math.random() * 0.15, -0.5);
  }

  /** The cases fall and the smoke goes away. */
  private letGo(dt: number): void {
    for (const c of this.cases) {
      c.age += dt;
      c.object.visible = c.age < 0.7;
      if (!c.object.visible) continue;
      c.way.y -= 7 * dt;
      c.object.position.addScaledVector(c.way, dt);
      c.object.rotation.x += 19 * dt;
      c.object.rotation.z += 11 * dt;
    }
    for (const s of this.smokes) {
      s.age += dt;
      s.object.visible = s.age < 0.7;
      if (!s.object.visible) continue;
      s.way.z *= Math.exp(-dt * 4);
      s.object.position.addScaledVector(s.way, dt);
      s.object.scale.setScalar(0.09 + s.age * 0.5);
      s.object.material.opacity = 0.2 * (1 - s.age / 0.7);
    }
  }

  /** `pace` goes up by one each time a foot touches the ground, `turned` is how far the eyes turned in this frame, and `away` is when the hands have something else to do. */
  draw(heavy: boolean, pace: number, moving: boolean, turned: { x: number; y: number }, away: boolean, dt: number): void {
    this.rifle.visible = !heavy;
    this.minigun.visible = heavy;
    this.barrels.rotation.z += this.spin * Math.PI * 2 * dt;
    this.spin *= Math.exp(-dt * 2);
    this.kick *= Math.exp(-dt * 16);
    const toward = (now: number, goal: number, speed: number) => now + (goal - now) * (1 - Math.exp(-dt * speed));
    this.lowered = toward(this.lowered, away ? 1 : 0, 11);
    this.stride = toward(this.stride, moving ? 1 : 0, 9);
    this.sinceShot += dt;
    // Up at once to shoot, and down again without hurry.
    const carry = moving && this.sinceShot > READY && !away;
    this.carried = toward(this.carried, carry ? 1 : 0, carry ? 6 : this.sinceShot < READY ? 30 : 10);
    // The weapon comes a little after the eyes.
    if (dt > 0) {
      const limit = (v: number) => THREE.MathUtils.clamp(v, -0.05, 0.05);
      this.swayX = toward(this.swayX, limit((turned.x / dt) * 0.012), 10);
      this.swayY = toward(this.swayY, limit((turned.y / dt) * 0.012), 10);
    }
    this.breath += dt;
    const kind = heavy ? 'minigun' : 'rifle';
    // From one foot to the other, and down with each one. The arms come a little after the body.
    const side = Math.sin((pace - 0.12) * Math.PI) * this.stride;
    const down = Math.cos((pace - 0.22) * Math.PI * 2) * this.stride;
    const run = this.carried;
    const swing = 0.35 + run * (heavy ? 0.45 : 1);
    this.rig.position.set(
      side * 0.03 * swing + this.swayX * 0.5,
      -down * 0.018 * swing - Math.abs(side) * 0.01 * run + Math.sin(this.breath * 1.7) * 0.0025 - this.lowered * 0.42 - this.swayY * 0.4,
      this.kick + side * 0.016 * run,
    );
    this.rig.rotation.set(this.kick * 0.55 - this.lowered * 0.5 - this.swayY, this.swayX, side * 0.016 * swing + this.swayX * 0.6);
    // The weapon turns around its own middle, and the shoulders swing it from side to side.
    const pose: Pose = POSE[kind];
    const { at, turn } = CARRY[kind];
    this[kind].position.fromArray(pose.at).addScaledVector(point.fromArray(at), run);
    this[kind].rotation.set(
      pose.turn[0] + (turn[0] - down * 0.045) * run,
      pose.turn[1] + (turn[1] + side * 0.1) * run,
      pose.turn[2] + (turn[2] + side * 0.06) * run,
      'YXZ',
    );

    this.letGo(dt);
    this[kind].updateMatrix();
    this.flash.position.copy(MUZZLE[kind]).applyMatrix4(this[kind].matrix);
    this.shot.position.copy(this.flash.position).add(point.set(-0.05, 0.25, 0.35));
    this.flash.visible = this.burst > 0.25;
    this.flash.scale.setScalar((heavy ? 0.55 : 0.4) * this.spread * (0.6 + 0.4 * this.burst));
    this.shot.intensity = this.burst * 0.5;
    this.burst *= Math.exp(-dt * 34);
  }
}
