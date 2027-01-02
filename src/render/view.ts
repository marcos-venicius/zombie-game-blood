import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KINDS, isBoss, type SceneName, type Block, type Bomb, type Bullet, type Config, type Item, type Line, type Sim, type SimEvent, type State, type ZombieKind } from '../sim';
import { isNight } from '../phase';
import { ACID, Acid } from './acid';
import { Flames } from './flames';
import { BossMoves } from './boss';
import { createLamp, createTrail, glowDay, glowTime, setTrail } from './glow';
import { HordeMesh } from './horde';
import { AFTER_GHOST, createBombModel, createFlareModel, createFuelModel, createMedkitModel, createMinigunItem, createMinigunModel, type Assets, type ItemModel } from './models';
import { Particles } from './particles';
import { CemeteryBuilder } from './cemetery';
import { Graves } from './graves';
import { Hands } from './hands';
import { Portals } from './portals';
import { dispose, type Surface } from './scenery';
import { Sky } from './sky';
import { Signal, throwPose } from './signal';
import { createSpray } from './spray';
import { StreetBuilder } from './street';

const CAMERA_OFFSET = new THREE.Vector3(0, 27, 12);
/** The soldier walks freely around the center of the screen. The camera only moves when they leave this area, which is
 * half of the way to the sides of any window, and these meters towards the top and the bottom. */
const FREE_SIDE = 0.5;
/** Smaller, because the X is always that way and the player needs to see what comes. */
const FREE_TOP = 4.5;
const FREE_BOTTOM = 5.5;
/** Where the camera ends up when the soldier dies: close, but high enough to see over the cars. */
const DEATH_OFFSET = new THREE.Vector3(1.2, 6.6, 3.9);
const DEATH_SECONDS = 2.7;
const FALL_SECONDS = 0.55;
/** Who asks the system for less motion gets a fainter shake. */
const SHAKE = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;
/** How hard a bomb shakes the camera, and at how many meters it is half of that. */
const QUAKE = 2.8;
const QUAKE_REACH = 32;
const MAX_BULLETS = 64;
const FORWARD = new THREE.Vector3(0, 0, 1);
/** In first person, how the head moves with each step of a run: meters to the side and down, and radians of tilt and nod. */
const HEAD = { side: 0.028, down: 0.042, tilt: 0.011, nod: 0.007 };
/** And how much of it is left while shooting. */
const STEADY = 0.35;
/** Degrees the view opens in a run, and radians the head leans when running to the side. */
const RUSH = 4;
const LEAN = 0.014;
/** Slower than this, in meters per second, the soldier isn't running: it is the horde that pushes them. */
const RUNNING = 2;
/** The camera from above, and the one in the eyes of the soldier, with how high they are. */
const LENS = { above: { fov: 50, near: 1 }, eyes: { fov: 70, near: 0.08 } };
export const EYES = 1.64;
/** Where the bullets seem to come from in first person, below the eyes. */
const BARREL = 1.38;
/** How far to the right of the eyes the barrel is, how far ahead a bullet meets the aim, and how long the light behind it is. */
const BARREL_SIDE = 0.2;
const MEETS = 12;
const TRAIL = 5;

const matrix = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const euler = new THREE.Euler();
const scale = new THREE.Vector3(1, 1, 1);
const color = new THREE.Color();
const lerp = THREE.MathUtils.lerp;
/** Slightly different clothes and skin for each zombie, so the horde isn't a row of twins. */
const tint = (id: number, brightness: number) =>
  color.setRGB(0.84 + ((id * 7) % 11) * 0.03, 0.84 + ((id * 5) % 13) * 0.025, 0.82 + ((id * 3) % 7) * 0.04).multiplyScalar(brightness);

/** What the blood, the bombs and the marks on the ground look like. */
const PALETTE = { blood: 0x5e1512, sparks: 0xffd9a0, bullet: 0xffd2a0, heavyBullet: 0xff9a3c, brass: 0xd8a441, fire: 0xff7a1f };

const LIGHTS = {
  day: { sky: 0xdfe7ee, ground: 0x8d8271, ambient: 1.75, sun: 0xfff0d6, sunPower: 2.9, outside: 0x55524c, exposure: 1.25 },
  night: { sky: 0x8fa9d6, ground: 0x4a5266, ambient: 1.7, sun: 0x9db8ec, sunPower: 0.9, outside: 0x11151c, exposure: 1.15 },
};

/** Where the light comes from in the view from above, in meters. */
const SUN = new THREE.Vector3(-14, 34, -12);

/** What flies when the charger runs or hits something, and out of a dead summoner. */
const DUST = 0x8d8272;
const RUBBLE = 0x57534c;
const ASH = 0x3a3330;

/** The light over the boss at night, which is always the summoner: the others only come by day. */
const BOSS_LIGHT = 0x8d7f6d;

/** What flies out of a bloater, much darker than the light of the acid, and the mist left in the air. */
const SPLATTER = { acid: 0x46560b, flesh: 0x2d0a07, mist: [0x6f7d2a, 0x566322, 0x3f4620] };

/** Meters each kind covers in one walk cycle; a bit longer than the real stride, so quick zombies don't flutter. */
const STRIDE: Record<ZombieKind, number> = { common: 5.2, runner: 3.4, tank: 7.5, boss: 9.5, bloater: 4.6, charger: 8.5, summoner: 6.5 };
const SOLDIER_STRIDE = 3.6;
const LAMP_LIGHTS = 2;
/** Zombies farther than this from what the camera sees are skipped. Leaves room for their shadows. */
const MARGIN = 5;
const MIN_QUALITY = 0.6;

const boneTurn = new THREE.Quaternion();
const boneParent = new THREE.Quaternion();
const boneFull = new THREE.Quaternion();
const boneAt = new THREE.Vector3();
const boneWay = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** Turns a bone, and all that hangs from it, around the vertical. */
function turnBone(bone: THREE.Object3D, angle: number): void {
  bone.parent!.getWorldQuaternion(boneParent);
  boneTurn.setFromAxisAngle(UP, angle);
  bone.quaternion.premultiply(boneParent).premultiply(boneTurn).premultiply(boneParent.invert());
  bone.updateMatrixWorld(true);
}

/** Points a bone at a direction, by its first child. `weight` is how much of the way it goes. */
function aimBone(bone: THREE.Object3D, tip: THREE.Object3D, way: THREE.Vector3, weight: number): void {
  bone.getWorldPosition(boneAt);
  tip.getWorldPosition(boneWay).sub(boneAt).normalize();
  bone.parent!.getWorldQuaternion(boneParent);
  boneTurn.identity().slerp(boneFull.setFromUnitVectors(boneWay, way), weight);
  bone.quaternion.premultiply(boneParent).premultiply(boneTurn).premultiply(boneParent.invert());
  bone.updateMatrixWorld(true);
}

interface Blast {
  x: number;
  z: number;
  age: number;
  puffs: { sprite: THREE.Sprite; fire: boolean; x: number; z: number; size: number }[];
}

/** A soft uneven cloud, for fire and smoke. */
function puffTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d')!;
  for (let i = 0; i < 26; i++) {
    const angle = i * 2.4;
    const reach = Math.sqrt(i / 26) * 36;
    const [x, y, r] = [64 + Math.cos(angle) * reach, 64 + Math.sin(angle) * reach, 14 + ((i * 7) % 5) * 3];
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(canvas);
}

/** Dark at the tail, hot at the head, and soft at the sides. */
function trailTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [32, 128];
  const c = canvas.getContext('2d')!;
  const image = c.createImageData(32, 128);
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 32; x++) {
      const along = 1 - y / 127;
      const light = Math.max(0, 1 - Math.abs(x - 15.5) / 15.5) ** 2 * (along < 0.93 ? (along / 0.93) ** 2.4 : (1 - along) / 0.07);
      image.data.set([255, 255, 255, light * 255], (y * 32 + x) * 4);
    }
  c.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(canvas);
}

/** Draws the simulation. Reads it, never changes it. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 1, 160);
  readonly sun = new THREE.DirectionalLight();
  readonly sky = new THREE.HemisphereLight();
  /** Only lit at night: the soldier's flashlight, the flare on the X or over the boss, and the nearest street lamps. */
  private readonly torch = new THREE.SpotLight(0xfff0d0, 110, 26, 0.5, 0.6, 1.6);
  private readonly flare = new THREE.PointLight(0xff3b22, 90, 16);
  private readonly lampLights = Array.from({ length: LAMP_LIGHTS }, () => new THREE.PointLight(0xffb45e, 130, 19));
  private lamps: THREE.Vector3[] = [];
  private night = false;
  private readonly heavens = new Sky();
  /** Where the sun or the moon is, from what the camera looks at. */
  private readonly sunAway = new THREE.Vector3();
  private readonly street: StreetBuilder;
  private readonly cemetery: CemeteryBuilder;
  private scenery: SceneName = 'street';
  /** Under the soldier's feet, to find them in the middle of the horde. */
  private readonly lamp = createLamp();
  /** Seconds since the phase began. */
  private sinceStart = 0;
  private walked = 0;
  /** Steps of the run in first person, in time with their sound: a foot touches the ground at each whole number. */
  private pace = 0.5;
  /** From 0 to 1, how much the run moves the head, and to which side the soldier goes. */
  private running = 0;
  private leaning = 0;
  /** Seconds since the last shot. */
  private sinceShot = 9;
  /** From above, the camera never leaves the soldier, instead of giving them some room. */
  attached = true;
  private legs = 0;
  /** The animation's own pose of the bones that drawSoldier turns. */
  private readonly poses: { bone: THREE.Object3D; pose: THREE.Quaternion }[];
  private readonly hordes = {} as Record<ZombieKind, HordeMesh>;
  /** What is seen of a bullet from the eyes: a thin line of light, gone before one can follow it. */
  private readonly trails: THREE.InstancedMesh;
  private readonly bomb: THREE.Object3D;
  private readonly medkits: ItemModel[] = [];
  private readonly minigunItem: ItemModel[] = [];
  private readonly fuelItem: ItemModel[] = [];
  private readonly flames = new Flames();
  /** The burnt ground and the glow under each wall of fire. */
  private readonly scorches: THREE.Group[] = [];
  private readonly blaze = new THREE.PointLight(0xff7a2a, 0, 15);
  /** Where the next wall of fire would go, while the player draws it. */
  sketch: Line | null = null;
  private readonly sketchMesh = createTrail();
  /** The one in the soldier's hands. */
  private readonly minigun: ReturnType<typeof createMinigunModel>;
  /** Turns per second of its barrels. */
  private spin = 0;
  private readonly blasts: Blast[] = [];
  private readonly puff = puffTexture();
  private readonly particles = new Particles();
  private readonly signal: Signal;
  private readonly leftHand = new THREE.Vector3();
  private readonly acid: Acid;
  private readonly portals: Portals;
  private readonly graves: Graves;
  private readonly bossMoves: BossMoves;
  private readonly flash = new THREE.PointLight(0xffc766, 0, 9);
  private readonly spray: ReturnType<typeof createSpray>;
  private readonly zone: THREE.Mesh;
  private arena = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** Ground point at the center of the screen. */
  readonly focus = new THREE.Vector3();
  /** In first person, where the eyes look. At 0 the yaw is +Z, like in the rules. Null from above. */
  look: { yaw: number; pitch: number } | null = null;
  private readonly looked = { yaw: 0, pitch: 0 };
  private readonly hands: Hands;
  private readonly frustum = new THREE.Frustum();
  private readonly bubble = new THREE.Sphere(new THREE.Vector3(), MARGIN);
  /** How far the camera is thrown around, in meters. */
  private shake = 0;
  /** The same, of a bomb: stronger, and the ground takes longer to settle. */
  private quake = 0;
  /** From 0 to 1, how much of the way to the dead soldier the camera has gone. */
  private closeUp = 0;
  /** From 0 to 1, from standing to lying dead, and the way the soldier faces while falling backwards. */
  private fall = 0;
  private fallYaw = 0;
  private blocks: Block[] = [];
  private surfaces = new Map<Block, Surface>();
  private time = 0;
  /** Share of the full resolution in use, lowered when the computer can't keep up. */
  private quality = 1;
  private lastFrame = 0;
  private frames = 0;
  private slowFrames = 0;

  constructor(canvas: HTMLCanvasElement, private readonly config: Config, private readonly assets: Assets) {
    this.street = new StreetBuilder(assets);
    this.cemetery = new CemeteryBuilder(assets);
    this.acid = new Acid(config.acid, this.particles);
    this.portals = new Portals(this.particles);
    this.graves = new Graves(assets.gravel);
    this.bossMoves = new BossMoves(config, this.particles);
    this.signal = new Signal(config.bomb, this.puff, this.particles, createFlareModel(assets));
    this.bomb = createBombModel(assets);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.background = new THREE.Color();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -34, right: 34, top: 30, bottom: -30, near: 1, far: 125 });
    this.sun.shadow.bias = -0.001;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sky, this.sun, this.sun.target, this.torch, this.torch.target, this.flare, ...this.lampLights, assets.soldier.root, this.particles.mesh, this.flash, this.blaze, this.flames.mesh, this.acid.group, this.portals.group, this.graves.group, this.bossMoves.group, this.signal.group, this.bomb, this.sketchMesh, this.heavens.group, this.arena);

    const capacity = config.maxAlive + config.maxCorpses;
    for (const kind of KINDS) {
      this.hordes[kind] = new HordeMesh(assets.walkers[kind], capacity);
      this.scene.add(this.hordes[kind].mesh);
    }

    // Two crossed sheets one meter long, from the tail at 0 to the head at 1.
    const sheet = new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    this.trails = new THREE.InstancedMesh(
      mergeGeometries([sheet, sheet.clone().rotateZ(Math.PI / 2)]),
      new THREE.MeshBasicMaterial({ map: trailTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }),
      MAX_BULLETS,
    );
    this.trails.frustumCulled = false;
    this.scene.add(this.trails);

    this.spray = createSpray(assets.spray, config.zoneRadius);
    this.zone = this.spray.mesh;
    this.scene.add(this.zone);

    this.scene.add(this.lamp);

    this.sketchMesh.visible = false;

    this.minigun = createMinigunModel(assets);
    this.minigun.root.traverse((o) => (o.renderOrder = AFTER_GHOST));
    assets.soldier.root.add(this.minigun.root);
    const { hips, spine, leftArm, leftForearm } = assets.soldier;
    this.poses = [hips, spine, leftArm, leftForearm].map((bone) => ({ bone, pose: bone.quaternion.clone() }));
    this.hands = new Hands(assets, this.puff, this.renderer);
    this.resize();
  }

  resize(): void {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * this.quality);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.hands.resize(w / h);
  }

  /** Every second, gives up some sharpness if more than a third of the frames came late. */
  private keepPace(): void {
    const now = performance.now();
    const gap = now - this.lastFrame;
    this.lastFrame = now;
    // Longer than this is a hidden tab or a phase loading, not a slow computer.
    if (gap > 250) return;
    this.frames++;
    if (gap > 21) this.slowFrames++;
    if (this.frames < 60) return;
    if (this.slowFrames > 20 && this.quality > MIN_QUALITY) {
      this.quality = Math.max(MIN_QUALITY, this.quality * 0.85);
      this.resize();
    }
    this.frames = this.slowFrames = 0;
  }

  /** Builds the arena of a new phase. */
  load(sim: Sim, state: State, eyes: boolean, seed: number): void {
    this.scene.remove(this.arena);
    dispose(this.arena);
    this.scenery = sim.scene;
    const blocks = sim.blocks();
    const graves = sim.graves();
    const { goal, player, phase, boss } = state;

    this.night = isNight(phase);
    const light = this.night ? LIGHTS.night : LIGHTS.day;
    this.sky.color.setHex(light.sky);
    this.sky.groundColor.setHex(light.ground);
    this.sky.intensity = light.ambient;
    this.sun.color.setHex(light.sun);
    this.sun.intensity = light.sunPower;
    (this.scene.background as THREE.Color).setHex(light.outside);
    this.renderer.toneMappingExposure = light.exposure;
    // Hidden lights cost nothing, so the day doesn't pay for the night.
    for (const l of [this.torch, this.flare, ...this.lampLights]) l.visible = this.night;
    glowDay.value = this.night ? 0 : 1;

    const builder = this.scenery === 'cemetery' ? this.cemetery : this.street;
    builder.setNight(this.night);
    const { group, lamps, surfaces, mounds } = builder.build(state, blocks, graves);
    this.arena = group;
    this.lamps = lamps;
    this.surfaces = surfaces;
    const low = this.heavens.load(this.scene, eyes, this.night, seed, this.scenery === 'street', lamps, this);
    if (low) this.sunAway.copy(low).multiplyScalar(60);
    else this.sunAway.copy(SUN);
    this.graves.reset(graves, mounds ?? null);
    this.scene.add(this.arena);
    // Too low, and the paint right under it would burn white.
    this.flare.position.set(goal.x, boss ? 1.6 : 3.2, goal.z);
    this.flare.color.setHex(boss ? BOSS_LIGHT : 0xff3b22);
    this.zone.position.set(goal.x, this.zone.position.y, goal.z);
    this.zone.visible = !boss;
    this.focus.set(player.x, 0, player.z);
    this.closeUp = this.shake = this.quake = this.fall = this.running = this.leaning = 0;
    this.pace = 0.5;
    this.look = eyes ? { yaw: player.yaw, pitch: 0 } : null;
    Object.assign(this.looked, this.look);
    Object.assign(this.camera, eyes ? LENS.eyes : LENS.above);
    this.camera.updateProjectionMatrix();
    this.hands.reset();
    this.hands.light(this.sky, this.sun, this.night);
    // Nobody is close to the light from above. The eyes are, and so are the faces in front of them.
    Object.assign(this.torch, eyes ? { intensity: 34, distance: 46, decay: 1 } : { intensity: 110, distance: 26, decay: 1.6 });
    this.sinceStart = 0;
    this.signal.reset();
    this.blocks = blocks;
  }

  /** World point under a screen position, at a given height. */
  pick(clientX: number, clientY: number, height: number): { x: number; z: number } {
    this.raycaster.setFromCamera(
      new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, 1 - (clientY / window.innerHeight) * 2),
      this.camera,
    );
    this.plane.constant = -height;
    const hit = this.raycaster.ray.intersectPlane(this.plane, position);
    return hit ? { x: hit.x, z: hit.z } : { x: 0, z: 0 };
  }

  /** Screen position of a point on the ground, in pixels. */
  project(x: number, z: number): { x: number; y: number } {
    const { innerWidth: w, innerHeight: h } = window;
    if (this.look && this.closeUp === 0) {
      position.set(x, 1, z);
      // Under the eyes: what is over the soldier from above goes to the lower part of the screen.
      if (Math.hypot(x - this.camera.position.x, z - this.camera.position.z) < 0.6) return { x: w / 2, y: h * 0.74 };
      position.applyMatrix4(this.camera.matrixWorldInverse);
      // Behind, a projection would show it in front.
      if (position.z > -0.5) return { x: w / 2 + (position.x < 0 ? -2 : 2) * w, y: h / 2 };
      position.applyMatrix4(this.camera.projectionMatrix);
    } else position.set(x, 0, z).project(this.camera);
    return { x: ((position.x + 1) / 2) * w, y: ((1 - position.y) / 2) * h };
  }

  /** `alpha` is how far the frame is between the last two simulation steps; `dt` is 0 while paused. */
  render(sim: Sim, state: State, events: SimEvent[], alpha: number, dt: number): void {
    const { player } = state;
    if (dt > 0) this.keepPace();
    const dead = state.status === 'dead';
    // At a death everything freezes, but for the camera and the falling soldier.
    const sceneDt = dead ? 0 : dt;
    // An explosion still burns out, or it would hide the soldier.
    const fireDt = this.blasts.length > 0 ? dt : sceneDt;
    this.time += sceneDt;
    this.consumeEvents(events);

    const px = lerp(player.prevX, player.x, alpha);
    const pz = lerp(player.prevZ, player.z, alpha);
    const [bomb] = sim.bombs();
    this.drawSoldier(state, px, pz, dt, this.signal.age(bomb));
    // Alive, they are behind the eyes. Dead, the camera leaves the body.
    const inside = this.look !== null && !dead;
    if (this.look) {
      this.assets.soldier.root.visible = dead;
      this.lamp.visible = false;
      this.leftHand.set(px - Math.sin(this.look.yaw) * -0.4 + Math.cos(this.look.yaw) * 0.35, 1.35, pz + Math.cos(this.look.yaw) * 0.4 - Math.sin(this.look.yaw) * 0.35);
    } else this.assets.soldier.root.visible = true;
    this.drawBullets(sim, state.minigun > 0);
    this.drawBomb(bomb);
    this.signal.draw(bomb, bomb ? this.heightAt(bomb.x, bomb.z) : 0, this.leftHand, this.night, this.time, sceneDt);
    this.drawItems(this.medkits, sim.medkits(), createMedkitModel);
    const minigun = sim.minigun();
    this.drawItems(this.minigunItem, minigun ? [minigun] : [], createMinigunItem);
    const fuel = sim.fuel();
    this.drawItems(this.fuelItem, fuel ? [fuel] : [], createFuelModel);
    glowTime.value = this.time;
    this.heavens.draw(this.time);
    this.flames.begin(this.time, !!this.look);
    this.drawWalls(sim, fireDt);
    this.drawSketch(sceneDt);
    this.drawBlasts(fireDt);
    this.acid.draw(sim.spits(), sim.puddles(), this.time, sceneDt);
    const inCemetery = this.scenery === 'cemetery';
    this.portals.draw(inCemetery ? [] : sim.portals(), sceneDt);
    this.graves.draw(inCemetery ? sim.portals() : [], sceneDt);
    this.bossMoves.draw(state, this.blocks, sceneDt);
    this.particles.update(sceneDt);
    this.flash.intensity *= Math.exp(-fireDt * (this.flash.intensity > 60 ? 9 : 30));

    this.spray.held.value = state.held / state.holdSeconds;

    this.follow(dead, px, pz, dt);
    this.shake *= Math.exp(-dt * 5);
    this.quake *= Math.exp(-dt * 2);
    if (dead) this.closeUp = Math.min(1, this.closeUp + dt / DEATH_SECONDS);
    this.camera.position.copy(this.focus).add(position.lerpVectors(CAMERA_OFFSET, DEATH_OFFSET, THREE.MathUtils.smootherstep(this.closeUp, 0, 1)));
    this.camera.lookAt(this.focus);
    if (this.look) {
      this.runWith(player, sceneDt);
      this.seeThroughEyes(px, pz);
    }
    this.shakeCamera();
    this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(matrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    this.drawHorde(sim, state, alpha, sceneDt);
    this.flames.end();
    this.sun.position.copy(this.focus).add(this.sunAway);
    this.sun.target.position.copy(this.focus);

    if (this.night) {
      if (state.boss) this.flare.position.set(state.boss.x, 4.6, state.boss.z);
      this.moveLights(this.look?.yaw ?? player.yaw, px, pz);
    }

    this.renderer.render(this.scene, this.camera);
    if (!inside || !this.look) return;
    const turned = { x: this.look.yaw - this.looked.yaw, y: this.look.pitch - this.looked.pitch };
    Object.assign(this.looked, this.look);
    const age = this.signal.age(bomb);
    const moving = Math.hypot(player.x - player.prevX, player.z - player.prevZ) / this.config.step > RUNNING;
    this.hands.draw(state.minigun > 0, this.pace, moving, turned, state.healing > 0 || age < 0.5, sceneDt);
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.hands.scene, this.hands.camera);
    this.renderer.autoClear = true;
  }

  private runWith({ x, z, prevX, prevZ }: State['player'], dt: number): void {
    const { yaw } = this.look!;
    const speed = Math.hypot(x - prevX, z - prevZ) / this.config.step;
    const moving = speed > RUNNING;
    this.sinceShot += dt;
    // Like the sound of the steps, each run begins in the middle of one.
    this.pace = moving ? this.pace + (speed * dt) / (SOLDIER_STRIDE / 2) : this.running < 0.05 ? 0.5 : this.pace;
    const toward = (now: number, goal: number, rate: number) => now + (goal - now) * (1 - Math.exp(-dt * rate));
    this.running = toward(this.running, moving ? (this.sinceShot < 0.5 ? STEADY : 1) : 0, moving ? 6 : 9);
    const right = moving ? ((z - prevZ) * Math.sin(yaw) - (x - prevX) * Math.cos(yaw)) / (speed * this.config.step) : 0;
    this.leaning = toward(this.leaning, right, 6);
  }

  /** Puts the camera in the eyes, or on its way out of them when the soldier dies. */
  private seeThroughEyes(x: number, z: number): void {
    const { yaw, pitch } = this.look!;
    const { camera } = this;
    const out = THREE.MathUtils.smootherstep(this.closeUp, 0, 1);
    // Lowest right after a foot touches the ground, and over each foot in turn.
    const down = Math.cos((this.pace - 0.1) * Math.PI * 2) * this.running;
    const side = Math.sin(this.pace * Math.PI) * this.running;
    camera.position.lerp(boneAt.set(x - Math.cos(yaw) * side * HEAD.side, EYES - down * HEAD.down, z + Math.sin(yaw) * side * HEAD.side), 1 - out);
    rotation.setFromEuler(euler.set(pitch - down * HEAD.nod, yaw + Math.PI, -side * HEAD.tilt - this.leaning * LEAN, 'YXZ'));
    const fov = LENS.eyes.fov + RUSH * this.running * (1 - out);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    euler.order = 'XYZ';
    camera.quaternion.slerp(rotation, 1 - out);
    if (out === 0) camera.rotateX(this.hands.recoil);
  }

  private follow(dead: boolean, x: number, z: number, dt: number): void {
    const { focus, camera } = this;
    const target = position.copy(focus);
    if (this.look && !dead) {
      focus.set(x, 0, z);
      return;
    }
    if (dead) {
      // The dead soldier lies behind the spot where they stood.
      target.set(x - Math.sin(this.fallYaw) * 0.9, 0, z - Math.cos(this.fallYaw) * 0.9);
    } else if (this.attached) target.set(x, 0, z);
    else {
      const side = FREE_SIDE * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * CAMERA_OFFSET.length() * camera.aspect;
      target.x = THREE.MathUtils.clamp(focus.x, x - side, x + side);
      target.z = THREE.MathUtils.clamp(focus.z, z - FREE_BOTTOM, z + FREE_TOP);
    }
    // Attached, just enough delay to take the edge off each start and stop.
    focus.lerp(target, 1 - Math.exp(-dt * (dead ? 3.5 : this.attached ? 22 : 7)));
  }

  /** Waves that never line up feel like a blow; pure random numbers feel like static. */
  private shakeCamera(): void {
    // Closer, the same movement looks larger.
    const inside = this.look !== null && this.closeUp === 0;
    const force = Math.max(this.shake, this.quake * (inside ? 1.7 : 1)) * SHAKE * (1 - 0.6 * this.closeUp);
    const t = this.time * 60;
    // A bomb also throws up and down what is standing.
    const jump = this.quake * SHAKE * (1 - this.closeUp) * (Math.sin(t * 0.83 + 3) + Math.sin(t * 0.49));
    if (inside) {
      this.camera.position.y += jump * 0.035;
      // Turns the head instead of moving it, which could put it inside a wall.
      this.camera.rotateX(force * (Math.sin(t * 0.9) + Math.sin(t * 0.53 + 1)) * 0.011);
      this.camera.rotateY(force * (Math.sin(t * 0.77 + 2) + Math.sin(t * 0.61)) * 0.011);
      this.camera.rotateZ(force * Math.sin(t * 0.47 + 4) * 0.022);
      return;
    }
    this.camera.position.y += jump * 0.4;
    this.camera.position.x += force * (Math.sin(t * 0.9) + Math.sin(t * 0.53 + 1)) * 0.5;
    this.camera.position.z += force * (Math.sin(t * 0.77 + 2) + Math.sin(t * 0.61)) * 0.5;
    this.camera.rotateZ(force * Math.sin(t * 0.47 + 4) * 0.022);
  }

  private moveLights(yaw: number, x: number, z: number): void {
    // Ahead of the rifle, so it doesn't burn the soldier.
    this.torch.position.set(x + Math.sin(yaw), 1.7, z + Math.cos(yaw));
    this.torch.target.position.set(x + Math.sin(yaw) * 10, 0, z + Math.cos(yaw) * 10);
    if (this.look && this.fall === 0) {
      // Held beside the head, and follows it up and down. With the body in sight, it would burn it.
      this.torch.position.set(x, 1.5, z);
      this.torch.target.position.y = 1.5 + Math.tan(this.look.pitch) * 10;
    }
    this.torch.target.updateMatrixWorld();
    this.flare.intensity = 80 + Math.sin(this.time * 23) * 8 + Math.sin(this.time * 37) * 8;
    const far = (l: THREE.Vector3) => (l.x - this.focus.x) ** 2 + (l.z - this.focus.z) ** 2;
    this.lamps.sort((a, b) => far(a) - far(b));
    this.lampLights.forEach((light, i) => light.position.copy(this.lamps[i]));
  }

  /** The body aims at the mouse while the legs follow the way it walks. */
  private drawSoldier({ player, status, minigun }: State, x: number, z: number, dt: number, sinceThrow: number): void {
    const { root, scene, mixer, action, gun, hand, hips, spine, leftArm, leftForearm, leftHand, rest } = this.assets.soldier;
    const dead = status === 'dead';
    if (dead && this.fall === 0) this.fallYaw = this.roomToFall(player);
    this.fall = dead ? Math.min(1, this.fall + dt / FALL_SECONDS + 0.001) : 0;
    // Falls faster and faster, as bodies do.
    const fall = this.fall ** 2;
    root.position.set(x, 0.3 * fall, z);
    this.lamp.position.set(x, 0.065, z);
    this.lamp.rotation.y = player.yaw;
    this.lamp.visible = !dead;
    // Stronger at first, to show where the soldier starts.
    this.sinceStart += dt;
    this.lamp.material.uniforms.strength.value = 1 + 0.8 * Math.exp(-this.sinceStart * 1.3);
    const turnLeft = Math.atan2(Math.sin(this.fallYaw - player.yaw), Math.cos(this.fallYaw - player.yaw));
    root.rotation.set((-Math.PI / 2) * fall, player.yaw + turnLeft * this.fall, 0, 'YXZ');
    const dx = player.x - player.prevX;
    const dz = player.z - player.prevZ;
    const moved = Math.hypot(dx, dz);
    let turn = 0;
    let backward = false;
    if (moved > 0.01 && !dead) {
      turn = Math.atan2(dx, dz) - player.yaw;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      // Walking away from the target: the legs step back instead of facing the other way.
      backward = Math.abs(turn) > 1.75;
      if (backward) turn -= Math.sign(turn) * Math.PI;
      this.walked += ((backward ? -1 : 1) * (moved / this.config.step) * dt) / SOLDIER_STRIDE;
    } else {
      // Standing still: bring the feet together, by the shorter way.
      const gap = rest - this.walked;
      this.walked += (gap - Math.round(gap)) * (1 - Math.exp(-dt * 12));
    }
    this.legs += (turn - this.legs) * (1 - Math.exp(-dt * 14));
    const cycle = this.walked - Math.floor(this.walked);
    action.time = cycle * action.getClip().duration;
    // The mixer skips bones whose pose didn't change, so undo the last turn or it would add up.
    for (const { bone, pose } of this.poses) bone.quaternion.copy(pose);
    mixer.update(0);
    for (const { bone, pose } of this.poses) pose.copy(bone.quaternion);
    // The recorded run moves forward by itself: keep the hips over the spot where the rules put the soldier.
    const body = scene.parent!;
    body.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    root.worldToLocal(hips.getWorldPosition(position));
    body.position.set(-position.x, 0, -position.z);
    root.updateMatrixWorld(true);
    turnBone(hips, this.legs);
    const thrown = dead ? null : throwPose(sinceThrow);
    turnBone(spine, -this.legs + (thrown?.chest ?? 0));
    if (thrown) {
      aimBone(leftArm, leftForearm, thrown.arm.applyQuaternion(root.quaternion), thrown.weight);
      aimBone(leftForearm, leftHand, thrown.forearm.applyQuaternion(root.quaternion), thrown.weight);
    }
    scene.updateMatrixWorld(true);
    leftHand.getWorldPosition(this.leftHand);
    root.worldToLocal(hand.getWorldPosition(position));
    gun.position.set(position.x, position.y, position.z + 0.05);
    gun.visible = minigun <= 0;
    this.minigun.root.visible = !gun.visible;
    this.minigun.root.position.copy(gun.position);
    this.minigun.barrels.rotation.z += this.spin * Math.PI * 2 * dt;
    this.spin *= Math.exp(-dt * 2);
  }

  /** The facing closest to the current one that leaves room behind for the body, away from cars and barriers. */
  private roomToFall({ x, z, yaw }: State['player']): number {
    const { height } = this.config.player;
    const free = (angle: number) =>
      [0.35, 0.7, 1].every((part) => {
        const px = x - Math.sin(angle) * height * part;
        const pz = z - Math.cos(angle) * height * part;
        return this.blocks.every((b) => Math.abs(px - b.x) > b.width / 2 + 0.3 || Math.abs(pz - b.z) > b.depth / 2 + 0.3);
      });
    for (let i = 0; i < 16; i++) {
      const angle = yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
      if (free(angle)) return angle;
    }
    return yaw;
  }

  private consumeEvents(events: SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          this.hands.shoot(e.heavy);
          this.sinceShot = 0;
          if (e.heavy) {
            this.spin = 9;
            this.shake = Math.max(this.shake, this.look ? 0.3 : 0.16);
            // An empty case, thrown to the right of the soldier. In first person, the hands throw it.
            if (!this.look) this.particles.burst(1, e.x - e.dz * 0.4, 1.2, e.z + e.dx * 0.4, PALETTE.brass, { look: 'chip', speed: 2.5, up: 4, size: 0.12, life: 0.7, gravity: 14 });
          }
          // A shot must not put out the light of an explosion.
          if (this.flash.intensity > 60) break;
          this.flash.distance = 9;
          this.flash.position.set(e.x + e.dx * 1.3, 1.3, e.z + e.dz * 1.3);
          this.flash.intensity = (this.night ? 45 : 16) * (e.heavy ? 1.3 : 1);
          break;
        case 'impact':
          if (this.look && !e.flesh) this.particles.burst(7, e.x, this.shotHeight(e.x, e.z), e.z, 0x8d867a, { look: 'dust', speed: 1.8, up: 1.6, size: 0.05, life: 0.5, gravity: 5 });
          if (e.flesh) this.particles.burst(2, e.x, this.shotHeight(e.x, e.z), e.z, PALETTE.blood, { look: 'dust', speed: 1.4, up: 0.9, size: 0.13, life: 0.4, gravity: 2 });
          this.particles.burst(5, e.x, this.shotHeight(e.x, e.z), e.z, e.flesh ? PALETTE.blood : PALETTE.sparks, { look: e.flesh ? 'drop' : 'spark', speed: 4, up: 3, size: e.flesh ? 0.11 : 0.07, life: 0.35, gravity: 14 });
          break;
        case 'kill':
          if (isBoss(e.kind)) {
            this.particles.burst(60, e.x, 2, e.z, e.kind === 'boss' ? ACID : e.kind === 'charger' ? PALETTE.blood : ASH, { look: e.kind === 'summoner' ? 'chip' : 'drop', speed: 9, up: 9, size: 0.2, life: 1.2, gravity: 16 });
            this.particles.burst(40, e.x, 2, e.z, PALETTE.blood, { look: 'drop', speed: 7, up: 7, size: 0.2, life: 1, gravity: 16 });
            this.shake = Math.max(this.shake, 2);
            break;
          }
          this.particles.burst(e.kind === 'tank' ? 18 : 6, e.x, 1, e.z, e.burned ? PALETTE.fire : PALETTE.blood, { look: e.burned ? 'spark' : 'drop', speed: 5, up: 4, size: 0.13, life: 0.5, gravity: 16 });
          break;
        case 'burst':
          this.splatter(e.x, e.z);
          for (const size of [0.07, 0.12, 0.2]) {
            this.particles.burst(22, e.x, 1, e.z, SPLATTER.acid, { look: 'drop', speed: 10 - size * 20, up: 7, size, life: 0.9, gravity: 17 });
            this.particles.burst(8, e.x, 1, e.z, SPLATTER.flesh, { look: 'drop', speed: 9 - size * 20, up: 8, size, life: 1, gravity: 17 });
          }
          this.shake = Math.max(this.shake, 1.1 / (1 + (Math.hypot(e.x - this.focus.x, e.z - this.focus.z) / 10) ** 2));
          break;
        case 'explosion':
          this.explode(e.x, e.z);
          this.particles.burst(40, e.x, 0.6, e.z, 0xffa04a, { look: 'spark', speed: 13, up: 11, size: 0.13, life: 0.8, gravity: 18 });
          this.particles.burst(24, e.x, 0.6, e.z, 0x2c2925, { look: 'chip', speed: 8, up: 9, size: 0.24, life: 1.1, gravity: 18 });
          this.quake = Math.max(this.quake, QUAKE / (1 + (Math.hypot(e.x - this.focus.x, e.z - this.focus.z) / QUAKE_REACH) ** 2));
          break;
        case 'hurt':
          this.shake = Math.max(this.shake, 0.8);
          break;
        case 'pickup':
          this.particles.burst(14, e.x, 1.1, e.z, 0x8dffae, { look: 'spark', speed: 3.5, up: 4, size: 0.1, life: 0.6, gravity: 7 });
          break;
        case 'fuel':
          this.particles.burst(16, e.x, 1.1, e.z, PALETTE.fire, { look: 'spark', speed: 3.5, up: 4, size: 0.1, life: 0.6, gravity: 7 });
          break;
        case 'lit':
          this.shake = Math.max(this.shake, 0.3);
          for (let i = 0; i < 24; i++)
            this.particles.burst(1, lerp(e.x, e.to.x, i / 23), 0.4, lerp(e.z, e.to.z, i / 23), PALETTE.sparks, { look: 'spark', speed: 3, up: 9, size: 0.1, life: 0.9, gravity: 11 });
          break;
        case 'roar':
          this.shake = Math.max(this.shake, 1.1);
          break;
        case 'spat':
          this.particles.burst(12, e.x, 3, e.z, ACID, { look: 'drop', speed: 4, up: 2, size: 0.12, life: 0.5, gravity: 12 });
          break;
        case 'charged':
          this.particles.burst(20, e.x, 0.3, e.z, DUST, { look: 'dust', speed: 5, up: 4, size: 0.26, life: 0.9, gravity: 6 });
          this.shake = Math.max(this.shake, 0.6);
          break;
        case 'crashed':
          // Pieces of what it hit.
          for (const size of [0.1, 0.2, 0.32]) this.particles.burst(16, e.x, 1.2, e.z, size > 0.3 ? DUST : RUBBLE, { look: size > 0.3 ? 'dust' : 'chip', speed: 9 - size * 12, up: 8, size, life: 1.2, gravity: 15 });
          this.shake = Math.max(this.shake, 2 / (1 + (Math.hypot(e.x - this.focus.x, e.z - this.focus.z) / 14) ** 2));
          break;
        case 'called':
          this.shake = Math.max(this.shake, 0.5);
          break;
        case 'splash':
          this.particles.burst(26, e.x, 0.2, e.z, ACID, { look: 'drop', speed: 5.5, up: 6, size: 0.14, life: 0.7, gravity: 16 });
          break;
        case 'armed':
          this.particles.burst(24, e.x, 1.1, e.z, 0xffb545, { look: 'spark', speed: 4.5, up: 5, size: 0.12, life: 0.7, gravity: 8 });
          break;
        case 'broke':
          // Pieces of barrel and casing.
          this.particles.burst(16, e.x, 1.2, e.z, 0x4a4f54, { look: 'chip', speed: 3.5, up: 5, size: 0.24, life: 1.1, gravity: 13 });
          this.particles.burst(10, e.x, 1.2, e.z, PALETTE.sparks, { look: 'spark', speed: 5, up: 5, size: 0.08, life: 0.5, gravity: 12 });
          this.shake = Math.max(this.shake, 0.5);
          break;
        case 'heal':
          this.particles.burst(26, e.x, 0.4, e.z, 0x8dffae, { look: 'spark', speed: 1.6, up: 5, size: 0.12, life: 0.9, gravity: 2 });
      }
    }
  }

  private inView(at: THREE.Vector3): boolean {
    this.bubble.center.copy(at);
    return this.frustum.intersectsSphere(this.bubble);
  }

  private drawHorde(sim: Sim, state: State, alpha: number, dt: number): void {
    for (const kind of KINDS) this.hordes[kind].begin();
    scale.setScalar(1);
    for (const z of sim.zombies()) {
      position.set(lerp(z.prevX, z.x, alpha), this.config.zombies[z.kind].height / 2, lerp(z.prevZ, z.z, alpha));
      if (this.scenery === 'street') this.portals.comeOut(position);
      if (!this.inView(position)) continue;
      const steps = state.boss && isBoss(z.kind) ? this.bossMoves.pose(state.boss, z, position, rotation, this.time) : null;
      if (steps === null) rotation.setFromEuler(euler.set(0, z.yaw, 0));
      const skin = tint(z.id, z.sinceHit < 0.07 ? 3 : 1);
      if (isBoss(z.kind)) {
        // Shot all the time, a strong flash would hide it. Redder once it is angry.
        const angry = !!state.boss && state.boss.hp < state.boss.maxHp / 2;
        // Only the spitter is greenish.
        const calm = { boss: [0.92, 1.15, 0.88], charger: [0.98, 0.8, 0.7], summoner: [1.12, 1.1, 1.08] }[z.kind];
        skin.setRGB(angry ? 1.25 : calm[0], angry ? 0.85 : calm[1], angry ? 0.7 : calm[2]).multiplyScalar(z.sinceHit < 0.05 ? 1.35 : 1);
      }
      if (z.kind === 'bloater' && z.burning === 0) {
        // Always greenish, to tell it from the others. Swells and glows a little faster the closer it gets to the player.
        const near = Math.max(0, 1 - Math.hypot(z.x - state.player.x, z.z - state.player.z) / 9);
        const beat = 0.5 + 0.5 * Math.sin(this.time * (3 + 9 * near) + z.id);
        skin.setRGB(0.95, 1.18, 0.72).multiplyScalar((z.sinceHit < 0.07 ? 2.4 : 1) + (0.12 + 0.4 * near) * beat);
        scale.set(1 + 0.05 * beat * near, 1, 1 + 0.05 * beat * near);
      }
      if (z.burning > 0) {
        skin.setRGB(1.5, 0.62, 0.3).multiplyScalar(0.75 + 0.25 * Math.sin(this.time * 30 + z.id));
        this.flames.body(position.x, position.y, position.z, position.y * 2, z.id, 1);
      }
      this.hordes[z.kind].add(matrix.compose(position, rotation, scale), skin, steps !== null ? steps / STRIDE[z.kind] : (this.time * z.speed) / STRIDE[z.kind] + z.id * 0.37, 0, z.risen);
      scale.setScalar(1);
    }
    const { corpseSeconds, evaporateSeconds } = this.config;
    const evaporateAt = corpseSeconds - evaporateSeconds;
    for (const [i, c] of sim.corpses().entries()) {
      const fade = Math.max(0, (c.age - evaporateAt) / evaporateSeconds);
      position.set(c.x, c.y + fade * 0.5, c.z);
      if (!this.inView(position)) continue;
      rotation.set(...c.rotation);
      this.hordes[c.kind].add(matrix.compose(position, rotation, scale), color.setScalar(c.burned ? 0.14 : 0.72 + fade * 0.6), 0.1, fade);
      const fire = c.burned ? 1 - c.age / evaporateAt : 0;
      if (fire > 0) this.flames.body(c.x, c.y, c.z, this.config.zombies[c.kind].height * 0.8, i, fire);
      if (fade > 0 && Math.random() < dt * 9)
        this.particles.burst(1, c.x, c.y, c.z, 0x77716a, { look: 'dust', speed: 0.7, up: 2.4, size: 0.13, life: 0.9, gravity: -1 });
    }
    for (const kind of KINDS) this.hordes[kind].end();
  }

  /** In the rules all shots are level. Seen from the eyes, they go where the aim points, up or down. */
  private shotHeight(x: number, z: number): number {
    if (!this.look) return this.config.gunHeight;
    const far = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
    return THREE.MathUtils.clamp(lerp(BARREL, EYES, Math.min(1, far / MEETS)) + Math.tan(this.look.pitch) * far, 0.15, 7);
  }

  private drawBullets(sim: Sim, heavy: boolean): void {
    const bullets = sim.bullets().slice(0, MAX_BULLETS);
    (this.trails.material as THREE.MeshBasicMaterial).color.setHex(heavy ? PALETTE.heavyBullet : PALETTE.bullet);
    if (this.look) this.drawTrails(bullets, heavy);
    else {
      // From above, a bright head with a tail that fades.
      const [wide, long] = heavy ? [0.42, 3] : [0.28, 2.3];
      bullets.forEach((b, i) => {
        rotation.setFromEuler(euler.set(0, Math.atan2(b.dx, b.dz), 0));
        position.set(b.x - b.dx * (long - 0.65), this.config.gunHeight, b.z - b.dz * (long - 0.65));
        this.trails.setMatrixAt(i, matrix.compose(position, rotation, scale.set(wide, wide, long)));
      });
    }
    scale.setScalar(1);
    this.trails.count = bullets.length;
    this.trails.instanceMatrix.needsUpdate = true;
  }

  /** From the barrel to the middle of the screen, `far` meters ahead. */
  private onTheWay(b: Bullet, far: number, out: THREE.Vector3): THREE.Vector3 {
    const { x, z } = this.camera.position;
    const aside = BARREL_SIDE * Math.max(0, 1 - far / MEETS);
    out.set(x + b.dx * far - b.dz * aside, 0, z + b.dz * far + b.dx * aside);
    out.y = this.shotHeight(out.x, out.z);
    return out;
  }

  private drawTrails(bullets: Bullet[], heavy: boolean): void {
    const wide = heavy ? 0.06 : 0.042;
    bullets.forEach((b, i) => {
      const far = Math.hypot(b.x - this.camera.position.x, b.z - this.camera.position.z);
      // Nothing before the end of the barrel.
      const tail = this.onTheWay(b, Math.max(1.1, far - TRAIL), position);
      const way = this.onTheWay(b, Math.max(1.2, far), boneWay).sub(tail);
      const long = way.length();
      rotation.setFromUnitVectors(FORWARD, way.divideScalar(long));
      // Wider far away, or it would be thinner than a pixel.
      const size = wide * (1 + far * 0.04);
      this.trails.setMatrixAt(i, matrix.compose(tail, rotation, scale.set(size, size, long)));
    });
  }

  /** They float and turn, and blink when about to go away. */
  private drawItems(models: ItemModel[], items: Item[], create: (assets: Assets) => ItemModel): void {
    while (models.length < items.length) {
      const model = create(this.assets);
      this.scene.add(model.root);
      models.push(model);
    }
    models.forEach(({ root, item }, i) => {
      const at = items[i];
      root.visible = !!at && (at.timeLeft > 6 || Math.sin(at.timeLeft * 12) > -0.4);
      if (!at) return;
      root.position.set(at.x, 0, at.z);
      item.position.y = 1.15 + Math.sin(this.time * 2.6 + at.x) * 0.2;
      // Leans to the camera, so its top is always seen.
      item.rotation.set(0.35, this.time * 1.5, 0);
    });
  }

  private drawWalls(sim: Sim, dt: number): void {
    const walls = sim.walls();
    while (this.scorches.length < walls.length) {
      const layer = (color: number, width: number, opacity: number, blending: THREE.Blending, y: number) => {
        const material = new THREE.MeshBasicMaterial({ color, map: this.puff, transparent: true, opacity, depthWrite: false, blending, fog: blending === THREE.NormalBlending });
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, 1).rotateX(-Math.PI / 2), material);
        mesh.position.y = y;
        return mesh;
      };
      const scorch = new THREE.Group().add(layer(0x050403, 4, 0.9, THREE.NormalBlending, 0.05), layer(PALETTE.fire, 9, 0.5, THREE.AdditiveBlending, 0.06));
      this.scene.add(scorch);
      this.scorches.push(scorch);
    }
    this.scorches.forEach((scorch, i) => (scorch.visible = i < walls.length));
    walls.forEach((wall, i) => {
      this.flames.wall(wall);
      if (this.look && Math.random() < dt * 22) {
        const at = Math.random();
        this.particles.burst(1, lerp(wall.from.x, wall.to.x, at), 0.6, lerp(wall.from.z, wall.to.z, at), PALETTE.fire, { look: 'spark', speed: 0.9, up: 4.5, size: 0.045, life: 1.1, gravity: 0.6 });
      }
      const length = this.alongLine(this.scorches[i], wall);
      // The texture fades towards its edges, so it has to go past the ends.
      this.scorches[i].scale.z = length + 4;
      const strength = Math.min(1, wall.timeLeft, (wall.seconds - wall.timeLeft) * 4);
      const [burnt, glow] = this.scorches[i].children as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
      burnt.material.opacity = 0.9 * strength;
      glow.material.opacity = (0.42 + Math.sin(this.time * 19) * 0.05 + Math.sin(this.time * 31) * 0.04) * strength;
    });
    const last = walls.at(-1);
    this.blaze.intensity = last ? (this.night ? 150 : 60) * Math.min(1, last.timeLeft) * (1 + Math.sin(this.time * 23) * 0.1 + Math.sin(this.time * 37) * 0.08) : 0;
    if (last) this.blaze.position.set((last.from.x + last.to.x) / 2, 2.2, (last.from.z + last.to.z) / 2);
  }

  /** Puts something in the middle of a line, with its Z along it. Returns the length. */
  private alongLine(object: THREE.Object3D, { from, to }: Line): number {
    object.position.set((from.x + to.x) / 2, 0, (from.z + to.z) / 2);
    object.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    return Math.hypot(to.x - from.x, to.z - from.z);
  }

  /** Fuel spilled along the line, with embers at the end the player drags. */
  private drawSketch(dt: number): void {
    this.sketchMesh.visible = !!this.sketch;
    if (!this.sketch) return;
    const { from, to } = this.sketch;
    const { shortest, longest } = this.config.wall;
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const cut = Math.min(1, longest / (length || 1));
    const end = { x: lerp(from.x, to.x, cut), z: lerp(from.z, to.z, cut) };
    // Faint until it is long enough to be lit.
    setTrail(this.sketchMesh, this.alongLine(this.sketchMesh, { from, to: end }), length < shortest ? 0.4 : 1);
    this.sketchMesh.position.y = 0.07;
    if (Math.random() < dt * 40) this.particles.burst(1, end.x, 0.15, end.z, Math.random() < 0.5 ? PALETTE.sparks : PALETTE.fire, { look: 'spark', speed: 1.6, up: 4.5, size: 0.09, life: 0.6, gravity: 8 });
  }

  /** The height of the car or container at a point, or 0 on the open ground. */
  private heightAt(x: number, z: number): number {
    const under = this.blocks.find((b) => Math.abs(x - b.x) < b.width / 2 && Math.abs(z - b.z) < b.depth / 2);
    return under?.height ?? 0;
  }

  /** What a bullet that stopped here hit. The edges of the street are barriers and buildings. */
  surfaceAt(x: number, z: number): Surface {
    // It stops right on the side of the obstacle.
    for (const [b, surface] of this.surfaces) if (Math.abs(x - b.x) < b.width / 2 + 0.05 && Math.abs(z - b.z) < b.depth / 2 + 0.05) return surface;
    return 'concrete';
  }

  /** Comes down at the end, over the red smoke. */
  private drawBomb(bomb: Bomb | undefined): void {
    const height = bomb ? this.signal.height(bomb) : null;
    this.bomb.visible = height !== null;
    if (bomb && height !== null) this.bomb.position.set(bomb.x, height, bomb.z);
  }

  /** A ball of fire that turns into smoke, as wide as the area it hurts. */
  private explode(x: number, z: number): void {
    const { radius } = this.config.bomb;
    this.flash.position.set(x, 2.5, z);
    this.flash.distance = radius * 3.5;
    this.flash.intensity = this.night ? 900 : 350;
    const puffs = Array.from({ length: 22 }, (_, i) => {
      const fire = i >= 10;
      const material = new THREE.SpriteMaterial({
        map: this.puff,
        color: fire ? (i % 3 ? 0xff7a22 : 0xffc66b) : 0x37322d,
        blending: fire ? THREE.AdditiveBlending : THREE.NormalBlending,
        fog: !fire,
        transparent: true,
        depthWrite: false,
        rotation: Math.random() * 7,
      });
      const sprite = new THREE.Sprite(material);
      const angle = Math.random() * Math.PI * 2;
      const reach = Math.sqrt(Math.random()) * radius * 0.62;
      this.scene.add(sprite);
      return { sprite, fire, x: Math.cos(angle) * reach, z: Math.sin(angle) * reach, size: radius * (0.7 + Math.random() * 0.4) };
    });
    this.blasts.push({ x, z, age: 0, puffs });
  }

  /** The mist of a bloater that burst, as wide as what it reaches. */
  private splatter(x: number, z: number): void {
    const radius = this.config.burstRadius;
    const puffs = Array.from({ length: 9 }, (_, i) => {
      const material = new THREE.SpriteMaterial({ map: this.puff, color: SPLATTER.mist[i % 3], transparent: true, depthWrite: false, rotation: Math.random() * 7 });
      if (!this.night) material.color.multiplyScalar(1.5);
      const sprite = new THREE.Sprite(material);
      const angle = Math.random() * Math.PI * 2;
      const reach = Math.sqrt(Math.random()) * radius * 0.7;
      this.scene.add(sprite);
      return { sprite, fire: false, x: Math.cos(angle) * reach, z: Math.sin(angle) * reach, size: radius * (0.6 + Math.random() * 0.5) };
    });
    this.blasts.push({ x, z, age: 0, puffs });
  }

  private drawBlasts(dt: number): void {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const blast = this.blasts[i];
      blast.age += dt;
      for (const p of blast.puffs) {
        const t = Math.min(1, blast.age / (p.fire ? 0.45 : 1.3));
        const spread = 1 - (1 - t) ** 4;
        p.sprite.position.set(blast.x + p.x * spread, 0.8 + (p.fire ? 1.2 : 3) * t, blast.z + p.z * spread);
        p.sprite.scale.setScalar(p.size * (0.35 + 0.65 * spread));
        p.sprite.material.opacity = p.fire ? (1 - t) ** 1.5 : 0.6 * Math.min(1, t * 6) * (1 - t);
      }
      if (blast.age < 1.3) continue;
      for (const { sprite } of blast.puffs) {
        this.scene.remove(sprite);
        sprite.material.dispose();
      }
      this.blasts.splice(i, 1);
    }
  }
}
