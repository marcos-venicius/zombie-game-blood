import * as THREE from 'three';
import type { Bomb } from '../sim';
import { createPool, type Glow } from './glow';
import type { Particles } from './particles';

/** Seconds since the click: the flare leaves the hand, touches the ground, and the arm is back on the rifle. */
export const RELEASE = 0.26;
export const LANDING = 0.72;
const THROW_END = 0.55;
/** Seconds the bomb takes to come down, at the end of the wait. */
export const BOMB_DROP = 0.5;
const DROP_HEIGHT = 20;
const RED = 0xff2a1c;
const SMOKE_LIFE = 2;
const SMOKE_EVERY = 0.018;
/** Lit and shaded parts, so the smoke has volume. */
const SHADES = [0x4a0a08, 0x7a110d, 0x9c1a13, 0xb82a20, 0xd4604e];

interface Smoke {
  sprite: THREE.Sprite;
  age: number;
  from: THREE.Vector3;
  drift: THREE.Vector3;
  size: number;
}

/** Directions of the left arm, from the shoulder and from the elbow, and the turn of the chest. +Z is ahead, +X the left. */
interface Pose {
  at: number;
  arm: THREE.Vector3;
  forearm: THREE.Vector3;
  chest: number;
  /** From 0, the arm of the walk, to 1, this pose. */
  weight: number;
}
const pose = (at: number, arm: [number, number, number], forearm: [number, number, number], chest: number, weight: number): Pose => ({
  at, arm: new THREE.Vector3(...arm).normalize(), forearm: new THREE.Vector3(...forearm).normalize(), chest, weight,
});
const POSES = [
  pose(0, [0.7, 0.1, 0.2], [0.2, 0.6, 0.3], 0, 0),
  pose(0.15, [0.8, 0.45, -0.6], [0.3, 0.8, -0.6], 0.55, 1),
  pose(RELEASE, [0.35, 0.5, 0.8], [0, 0.35, 1], -0.25, 1),
  pose(0.36, [0.05, -0.1, 1], [-0.25, -0.4, 1], -0.45, 1),
  pose(THROW_END, [0.3, -0.7, 0.6], [-0.3, -0.1, 1], 0, 0),
];

/** What the left arm does `age` seconds after the click, or null when it has nothing to do. */
export function throwPose(age: number): Pose | null {
  const next = POSES.findIndex((p) => p.at > age);
  if (age < 0 || next < 1) return null;
  const [a, b] = [POSES[next - 1], POSES[next]];
  const t = THREE.MathUtils.smoothstep(age, a.at, b.at);
  const { lerp } = THREE.MathUtils;
  return {
    at: age,
    arm: a.arm.clone().lerp(b.arm, t).normalize(),
    forearm: a.forearm.clone().lerp(b.forearm, t).normalize(),
    chest: lerp(a.chest, b.chest, t),
    weight: lerp(a.weight, b.weight, t),
  };
}

/** The flare the soldier throws, its light and its red smoke, which tell where the bomb will fall. */
export class Signal {
  readonly group = new THREE.Group();
  private readonly stick = new THREE.Group();
  private readonly glow: Glow;
  private readonly light: THREE.PointLight;
  private readonly smoke: Smoke[] = [];
  private readonly spare: THREE.Sprite[] = [];
  private readonly from = new THREE.Vector3();
  private lastAge = Infinity;
  private untilSmoke = 0;
  /** Seconds since the explosion. */
  private blown = 0;

  constructor(private readonly bomb: { delay: number; radius: number }, private readonly puff: THREE.Texture, private readonly particles: Particles, model: THREE.Object3D) {
    // The fire at the tip: a small white heart inside a red light.
    const heart = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: 0xffd9c0, blending: THREE.AdditiveBlending, fog: false, transparent: true, depthWrite: false }));
    heart.position.y = 0.36;
    heart.scale.setScalar(0.42);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: puff, color: RED, blending: THREE.AdditiveBlending, fog: false, transparent: true, depthWrite: false }));
    halo.position.y = 0.3;
    halo.scale.setScalar(1.5);
    this.stick.add(model, heart, halo);

    this.glow = createPool(bomb.radius, [0.95, 0.07, 0.03], [1, 0.62, 0.42], 0.62, 1);
    this.light = new THREE.PointLight(RED, 0, bomb.radius * 2.4);
    this.group.add(this.stick, this.glow, this.light);
  }

  /** Seconds since the click that called this bomb. */
  age(bomb: Bomb | undefined): number {
    return bomb ? this.bomb.delay - bomb.timeLeft : Infinity;
  }

  /** Height of the falling bomb, or null while it is not in sight. */
  height(bomb: Bomb): number | null {
    return bomb.timeLeft > BOMB_DROP ? null : 0.45 + (bomb.timeLeft / BOMB_DROP) * DROP_HEIGHT;
  }

  reset(): void {
    for (const { sprite } of this.smoke.splice(0)) this.keep(sprite);
    this.lastAge = Infinity;
  }

  /** `ground` is the height of what the flare falls on, such as the roof of a container. */
  draw(bomb: Bomb | undefined, ground: number, hand: THREE.Vector3, night: boolean, time: number, dt: number): void {
    const age = this.age(bomb);
    this.stick.visible = this.glow.visible = !!bomb;
    this.light.intensity = 0;
    if (bomb) {
      // The hand leads until it lets go, also when a slow frame jumps over that moment.
      if (age < RELEASE || age < this.lastAge) this.from.copy(hand);
      const flight = THREE.MathUtils.clamp((age - RELEASE) / (LANDING - RELEASE), 0, 1);
      const landed = flight === 1;
      const { stick, from } = this;
      const far = Math.hypot(bomb.x - from.x, bomb.z - from.z);
      stick.position.set(
        THREE.MathUtils.lerp(from.x, bomb.x, flight),
        THREE.MathUtils.lerp(from.y, ground + 0.1, flight) + (1.2 + far * 0.16) * 4 * flight * (1 - flight),
        THREE.MathUtils.lerp(from.z, bomb.z, flight),
      );
      stick.rotation.set(landed ? Math.PI / 2 : 0.4 + flight * 15, bomb.x * 3, 0);
      stick.scale.setScalar(1.15);

      // Faint from the click, so the place is known at once. Full when the flare gets there.
      const strength = landed ? 1 + 0.5 * Math.exp(-(age - LANDING) * 9) : 0.4 * Math.min(1, age / 0.1);
      this.glow.material.uniforms.strength.value = strength;
      this.glow.position.set(bomb.x, 0.06, bomb.z);
      this.light.position.set(stick.position.x, stick.position.y + 1.3, stick.position.z);
      this.light.intensity = (night ? 130 : 90) * (landed ? strength : 0.35) * (1 + Math.sin(time * 27) * 0.14 + Math.sin(time * 43) * 0.08);

      const { x, y, z } = stick.position;
      if (Math.random() < dt * 70) this.particles.burst(1, x, y + 0.15, z, Math.random() < 0.4 ? 0xffd9a0 : RED, { look: 'spark', speed: landed ? 2.4 : 0.8, up: landed ? 4 : 0.5, size: 0.1, life: 0.45, gravity: 9 });
      this.untilSmoke = landed ? this.untilSmoke - dt : 0;
      while (landed && dt > 0 && this.untilSmoke <= 0) {
        this.untilSmoke += SMOKE_EVERY;
        this.release(x, ground, z);
      }
    }
    this.lastAge = age;
    // The explosion blows the smoke away.
    this.blown = bomb ? 0 : this.blown + dt;
    this.drawSmoke(bomb ? dt : dt * 2.5);
  }

  private release(x: number, y: number, z: number): void {
    const sprite = this.spare.pop() ?? this.makePuff();
    sprite.visible = true;
    sprite.material.rotation = Math.random() * 7;
    sprite.material.color.setHex(SHADES[Math.floor(Math.random() * SHADES.length)]);
    const angle = Math.random() * Math.PI * 2;
    const spread = 0.4 + Math.random() * 2;
    this.smoke.push({
      sprite,
      age: 0,
      from: new THREE.Vector3(x, y + 0.3, z),
      // The wind takes all of it to the same side.
      drift: new THREE.Vector3(Math.cos(angle) * spread + 2.2, 4 + Math.random() * 2.5, Math.sin(angle) * spread - 0.8),
      size: 2.4 + Math.random() * 1.9,
    });
  }

  private drawSmoke(dt: number): void {
    for (let i = this.smoke.length - 1; i >= 0; i--) {
      const s = this.smoke[i];
      s.age += dt;
      const t = s.age / SMOKE_LIFE;
      if (t >= 1) {
        this.keep(s.sprite);
        this.smoke.splice(i, 1);
        continue;
      }
      const gone = 1 - (1 - t) ** 3;
      const burst = 1 + 1.6 * (1 - Math.exp(-this.blown * 7));
      s.sprite.position.copy(s.from).addScaledVector(s.drift, gone * burst);
      s.sprite.scale.setScalar(s.size * (0.3 + 0.7 * gone) * burst);
      s.sprite.material.opacity = 0.6 * Math.min(1, t * 20) * (1 - t) ** 1.2;
    }
  }

  private makePuff(): THREE.Sprite {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.puff, transparent: true, depthWrite: false }));
    this.group.add(sprite);
    return sprite;
  }

  private keep(sprite: THREE.Sprite): void {
    sprite.visible = false;
    this.spare.push(sprite);
  }
}
