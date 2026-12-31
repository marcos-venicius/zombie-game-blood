import * as THREE from 'three';
import { KINDS, type Block, type Config, type Sim, type SimEvent, type State, type ZombieKind } from '../sim';
import { HordeMesh } from './horde';
import { createBombModel, type Assets } from './models';
import { Particles } from './particles';
import { StreetBuilder } from './street';

const CAMERA_OFFSET = new THREE.Vector3(0, 27, 12);
const MAX_BULLETS = 64;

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
const PALETTE = { zone: 0xd8432b, blood: 0x5e1512, sparks: 0xffd9a0, bullet: 0xffe2a0, bomb: 0x1c1d1c };

/** Every third phase is at night. */
const isNight = (phase: number) => phase % 3 === 0;

const LIGHTS = {
  day: { sky: 0xdfe7ee, ground: 0x8d8271, ambient: 1.75, sun: 0xfff0d6, sunPower: 2.9, outside: 0x55524c, exposure: 1.25 },
  night: { sky: 0x8fa9d6, ground: 0x4a5266, ambient: 1.7, sun: 0x9db8ec, sunPower: 0.9, outside: 0x11151c, exposure: 1.15 },
};

/** Meters each kind covers in one walk cycle; a bit longer than the real stride, so quick zombies don't flutter. */
const STRIDE: Record<ZombieKind, number> = { common: 5.2, runner: 3.4, tank: 7.5 };
const SOLDIER_STRIDE = 3.6;
const LAMP_LIGHTS = 2;
/** Zombies farther than this from what the camera sees are skipped. Leaves room for their shadows. */
const MARGIN = 5;
const MIN_QUALITY = 0.6;

const boneTurn = new THREE.Quaternion();
const boneParent = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/** Turns a bone, and all that hangs from it, around the vertical. */
function turnBone(bone: THREE.Object3D, angle: number): void {
  bone.parent!.getWorldQuaternion(boneParent);
  boneTurn.setFromAxisAngle(UP, angle);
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

/** Draws the simulation. Reads it, never changes it. */
export class View {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 1, 160);
  private readonly sun = new THREE.DirectionalLight();
  private readonly sky = new THREE.HemisphereLight();
  /** Only lit at night: the soldier's flashlight, the flare on the X and the nearest street lamps. */
  private readonly torch = new THREE.SpotLight(0xfff0d0, 110, 26, 0.5, 0.6, 1.6);
  private readonly flare = new THREE.PointLight(0xff3b22, 90, 16);
  private readonly lampLights = Array.from({ length: LAMP_LIGHTS }, () => new THREE.PointLight(0xffb45e, 130, 19));
  private lamps: THREE.Vector3[] = [];
  private night = false;
  private readonly street: StreetBuilder;
  private readonly ring: THREE.Mesh;
  private walked = 0;
  private legs = 0;
  /** The animation's own pose of the two bones that drawSoldier turns. */
  private readonly hipsPose = new THREE.Quaternion();
  private readonly spinePose = new THREE.Quaternion();
  private readonly hordes = {} as Record<ZombieKind, HordeMesh>;
  private readonly bullets: THREE.InstancedMesh;
  private readonly bombs: { model: THREE.Object3D; marker: THREE.Mesh }[] = [];
  private readonly blasts: Blast[] = [];
  private readonly puff = puffTexture();
  private readonly particles = new Particles();
  private readonly flash = new THREE.PointLight(0xffc766, 0, 9);
  private readonly zoneFill: THREE.Mesh;
  private readonly zone = new THREE.Group();
  private arena = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly focus = new THREE.Vector3();
  private readonly frustum = new THREE.Frustum();
  private readonly bubble = new THREE.Sphere(new THREE.Vector3(), MARGIN);
  private shake = 0;
  private time = 0;
  /** Share of the full resolution in use, lowered when the computer can't keep up. */
  private quality = 1;
  private lastFrame = 0;
  private frames = 0;
  private slowFrames = 0;

  constructor(canvas: HTMLCanvasElement, private readonly config: Config, private readonly assets: Assets) {
    this.street = new StreetBuilder(assets);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.scene.background = new THREE.Color();
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -34, right: 34, top: 30, bottom: -30, near: 1, far: 90 });
    this.sun.shadow.bias = -0.001;
    this.sun.shadow.normalBias = 0.04;
    this.scene.add(this.sky, this.sun, this.sun.target, this.torch, this.torch.target, this.flare, ...this.lampLights, assets.soldier.root, this.particles.mesh, this.flash, this.arena);

    const capacity = config.maxAlive + config.maxCorpses;
    for (const kind of KINDS) {
      this.hordes[kind] = new HordeMesh(assets.walkers[kind], capacity);
      this.scene.add(this.hordes[kind].mesh);
    }

    this.bullets = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.09, 0.09, 1.3),
      new THREE.MeshBasicMaterial({ color: PALETTE.bullet }),
      MAX_BULLETS,
    );
    this.bullets.frustumCulled = false;
    this.scene.add(this.bullets);

    const paint = (opacity: number) =>
      new THREE.MeshBasicMaterial({ color: PALETTE.zone, transparent: true, opacity, depthWrite: false });
    const zoneRadius = config.zoneRadius;
    const flat = (geometry: THREE.BufferGeometry, opacity: number, y: number) => {
      const mesh = new THREE.Mesh(geometry.rotateX(-Math.PI / 2), paint(opacity));
      mesh.position.y = y;
      this.zone.add(mesh);
      return mesh;
    };
    flat(new THREE.RingGeometry(zoneRadius - 0.25, zoneRadius, 64), 1, 0.03);
    this.zoneFill = flat(new THREE.CircleGeometry(zoneRadius - 0.25, 64), 0.35, 0.02);
    for (const angle of [Math.PI / 4, -Math.PI / 4]) flat(new THREE.PlaneGeometry(0.8, 4.6).rotateZ(angle), 1, 0.04);
    this.scene.add(this.zone);

    // Under the soldier's feet, to find them in the middle of the horde.
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.62, 0.72, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    this.scene.add(this.ring);

    this.hipsPose.copy(assets.soldier.hips.quaternion);
    this.spinePose.copy(assets.soldier.spine.quaternion);
    this.resize();
  }

  resize(): void {
    const { innerWidth: w, innerHeight: h } = window;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * this.quality);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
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
  load(state: State, blocks: Block[]): void {
    this.scene.remove(this.arena);
    this.street.dispose(this.arena);
    const { goal, player, phase } = state;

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
    this.street.setNight(this.night);

    const street = this.street.build(state, blocks);
    this.arena = street.group;
    this.lamps = street.lamps;
    this.scene.add(this.arena);
    this.flare.position.set(goal.x, 1.6, goal.z);
    this.zone.position.set(goal.x, 0, goal.z);
    this.focus.set(player.x, 0, player.z);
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
    position.set(x, 0, z).project(this.camera);
    return { x: ((position.x + 1) / 2) * window.innerWidth, y: ((1 - position.y) / 2) * window.innerHeight };
  }

  /** `alpha` is how far the frame is between the last two simulation steps; `dt` is 0 while paused. */
  render(sim: Sim, state: State, events: SimEvent[], alpha: number, dt: number): void {
    const { player } = state;
    if (dt > 0) this.keepPace();
    this.time += dt;
    this.consumeEvents(events);

    const px = lerp(player.prevX, player.x, alpha);
    const pz = lerp(player.prevZ, player.z, alpha);
    this.drawSoldier(state, px, pz, dt);
    this.drawBullets(sim);
    this.drawBombs(sim);
    this.drawBlasts(dt);
    this.particles.update(dt);
    this.flash.intensity *= Math.exp(-dt * (this.flash.intensity > 60 ? 9 : 30));

    this.zoneFill.scale.setScalar(Math.max(0.001, state.held / state.holdSeconds));

    this.focus.x += (px - this.focus.x) * (1 - Math.exp(-dt * 10));
    this.focus.z += (pz - this.focus.z) * (1 - Math.exp(-dt * 10));
    this.shake *= Math.exp(-dt * 7);
    const shake = () => (Math.random() - 0.5) * this.shake;
    this.camera.position.copy(this.focus).add(CAMERA_OFFSET);
    this.camera.lookAt(this.focus);
    this.camera.position.x += shake();
    this.camera.position.z += shake();
    this.camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(matrix.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    this.drawHorde(sim, alpha, dt);
    this.sun.position.set(this.focus.x - 14, 34, this.focus.z - 12);
    this.sun.target.position.copy(this.focus);

    if (this.night) this.moveLights(player.yaw, px, pz);

    this.renderer.render(this.scene, this.camera);
  }

  private moveLights(yaw: number, x: number, z: number): void {
    // Ahead of the rifle, so it doesn't burn the soldier.
    this.torch.position.set(x + Math.sin(yaw), 1.7, z + Math.cos(yaw));
    this.torch.target.position.set(x + Math.sin(yaw) * 10, 0, z + Math.cos(yaw) * 10);
    this.torch.target.updateMatrixWorld();
    this.flare.intensity = 80 + Math.sin(this.time * 23) * 8 + Math.sin(this.time * 37) * 8;
    const far = (l: THREE.Vector3) => (l.x - this.focus.x) ** 2 + (l.z - this.focus.z) ** 2;
    this.lamps.sort((a, b) => far(a) - far(b));
    this.lampLights.forEach((light, i) => light.position.copy(this.lamps[i]));
  }

  /** The body aims at the mouse while the legs follow the way it walks. */
  private drawSoldier({ player, status }: State, x: number, z: number, dt: number): void {
    const { root, scene, mixer, action, gun, hand, hips, spine, rest } = this.assets.soldier;
    const dead = status === 'dead';
    root.position.set(x, dead ? 0.3 : 0, z);
    this.ring.position.set(x, 0.05, z);
    this.ring.visible = !dead;
    root.rotation.set(dead ? -Math.PI / 2 : 0, player.yaw, 0, 'YXZ');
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
    hips.quaternion.copy(this.hipsPose);
    spine.quaternion.copy(this.spinePose);
    mixer.update(0);
    this.hipsPose.copy(hips.quaternion);
    this.spinePose.copy(spine.quaternion);
    // The recorded run moves forward by itself: keep the hips over the spot where the rules put the soldier.
    const body = scene.parent!;
    body.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    root.worldToLocal(hips.getWorldPosition(position));
    body.position.set(-position.x, 0, -position.z);
    root.updateMatrixWorld(true);
    turnBone(hips, this.legs);
    turnBone(spine, -this.legs);
    scene.updateMatrixWorld(true);
    root.worldToLocal(hand.getWorldPosition(position));
    gun.position.set(position.x, position.y, position.z + 0.05);
  }

  private consumeEvents(events: SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'shot':
          // A shot must not put out the light of an explosion.
          if (this.flash.intensity > 60) break;
          this.flash.distance = 9;
          this.flash.position.set(e.x + e.dx * 1.3, 1.3, e.z + e.dz * 1.3);
          this.flash.intensity = this.night ? 45 : 16;
          break;
        case 'impact':
          this.particles.burst(e.flesh ? 3 : 4, e.x, this.config.gunHeight, e.z, e.flesh ? PALETTE.blood : PALETTE.sparks, { speed: 4, up: 3, size: e.flesh ? 0.11 : 0.07, life: 0.35, gravity: 14 });
          break;
        case 'kill':
          this.particles.burst(e.kind === 'tank' ? 18 : 6, e.x, 1, e.z, PALETTE.blood, { speed: 5, up: 4, size: 0.13, life: 0.5, gravity: 16 });
          break;
        case 'explosion':
          this.explode(e.x, e.z);
          this.particles.burst(40, e.x, 0.6, e.z, 0xffa04a, { speed: 13, up: 11, size: 0.13, life: 0.8, gravity: 18 });
          this.particles.burst(24, e.x, 0.6, e.z, 0x2c2925, { speed: 8, up: 9, size: 0.24, life: 1.1, gravity: 18 });
          this.shake = 1.4;
          break;
        case 'hurt':
          this.shake = Math.max(this.shake, 0.4);
      }
    }
  }

  private inView(at: THREE.Vector3): boolean {
    this.bubble.center.copy(at);
    return this.frustum.intersectsSphere(this.bubble);
  }

  private drawHorde(sim: Sim, alpha: number, dt: number): void {
    for (const kind of KINDS) this.hordes[kind].begin();
    scale.setScalar(1);
    for (const z of sim.zombies()) {
      position.set(lerp(z.prevX, z.x, alpha), this.config.zombies[z.kind].height / 2, lerp(z.prevZ, z.z, alpha));
      if (!this.inView(position)) continue;
      rotation.setFromEuler(euler.set(0, z.yaw, 0));
      this.hordes[z.kind].add(matrix.compose(position, rotation, scale), tint(z.id, z.sinceHit < 0.07 ? 3 : 1), (this.time * z.speed) / STRIDE[z.kind] + z.id * 0.37, 0);
    }
    const { corpseSeconds, evaporateSeconds } = this.config;
    const evaporateAt = corpseSeconds - evaporateSeconds;
    for (const c of sim.corpses()) {
      const fade = Math.max(0, (c.age - evaporateAt) / evaporateSeconds);
      position.set(c.x, c.y + fade * 0.5, c.z);
      if (!this.inView(position)) continue;
      rotation.set(...c.rotation);
      this.hordes[c.kind].add(matrix.compose(position, rotation, scale), color.setScalar(0.72 + fade * 0.6), 0.1, fade);
      if (fade > 0 && Math.random() < dt * 9)
        this.particles.burst(1, c.x, c.y, c.z, 0x77716a, { speed: 0.7, up: 2.4, size: 0.13, life: 0.9, gravity: -1 });
    }
    for (const kind of KINDS) this.hordes[kind].end();
  }

  private drawBullets(sim: Sim): void {
    const bullets = sim.bullets();
    const count = Math.min(MAX_BULLETS, bullets.length);
    for (let i = 0; i < count; i++) {
      const b = bullets[i];
      rotation.setFromEuler(euler.set(0, Math.atan2(b.dx, b.dz), 0));
      this.bullets.setMatrixAt(i, matrix.compose(position.set(b.x, this.config.gunHeight, b.z), rotation, scale));
    }
    this.bullets.count = count;
    this.bullets.instanceMatrix.needsUpdate = true;
  }

  private drawBombs(sim: Sim): void {
    const bombs = sim.bombs();
    while (this.bombs.length < bombs.length) {
      const marker = new THREE.Mesh(
        new THREE.RingGeometry(this.config.bomb.radius - 0.15, this.config.bomb.radius, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: PALETTE.bomb, transparent: true, opacity: 0.7, depthWrite: false }),
      );
      const model = createBombModel();
      this.scene.add(model, marker);
      this.bombs.push({ model, marker });
    }
    this.bombs.forEach(({ model, marker }, i) => {
      const bomb = bombs[i];
      model.visible = marker.visible = !!bomb;
      if (!bomb) return;
      model.position.set(bomb.x, 0.45 + (bomb.timeLeft / this.config.bomb.fall) * 14, bomb.z);
      marker.position.set(bomb.x, 0.05, bomb.z);
    });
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
