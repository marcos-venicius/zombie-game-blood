import * as THREE from 'three';
import { haze, hazed } from './glow';
import type { Wall } from '../sim';

const MAX = 1400;
const PER_METER = 15;
/** Seconds a wall takes to run along its line, and to die down at the end. */
const SPREAD = 0.35;
const FADE = 0.9;

const VERTEX = /* glsl */ `
attribute vec4 base; // x, y, z and size
attribute vec2 kind; // x: a random number of its own, y: how strong the fire is
uniform float time;
uniform float close; // 1 when seen from the eyes of the soldier
varying vec2 vAt;
varying float vLife;
varying float vSeed;
void main() {
  vSeed = kind.x;
  vLife = fract(time * (0.95 + 0.7 * fract(kind.x * 7.3)) + kind.x);
  vAt = position.xy * 2.0;
  float size = base.w * kind.y * (0.55 + 0.6 * sin(vLife * 3.1416));
  vec3 at = base.xyz;
  at.y += 0.25 * size + vLife * base.w * kind.y * 2.1;
  at.x += sin(time * 5.0 + kind.x * 40.0) * 0.16 * vLife * base.w;
  vec4 view = viewMatrix * vec4(at, 1.0);
  // Up close, tongues of fire in place of round puffs.
  view.xy += (position.xy + vec2(0.0, 0.18 * close)) * size * mix(vec2(1.0, 1.35), vec2(0.95, 2.1), close);
  gl_Position = projectionMatrix * view;
}`;

const FRAGMENT = /* glsl */ `
uniform float time;
uniform float close;
varying vec2 vAt;
varying float vLife;
varying float vSeed;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
/** From the eyes of the soldier: a tongue that narrows and tears as it goes up, white at the heart and dark red at the tips. */
vec4 tongue() {
  float up = vAt.y * 0.5 + 0.5;
  vec2 flow = vec2(vSeed * 90.0, -time * 2.3);
  vec2 p = vAt;
  p.x += (noise(vec2(vSeed * 50.0, p.y * 1.4 - time * 2.6)) - 0.5) * 1.1 * up;
  float n = noise(p * vec2(2.8, 1.3) + flow) * 0.52 + noise(p * vec2(6.5, 2.8) + flow * 2.1) * 0.3 + noise(p * vec2(15.0, 6.0) + flow * 3.7) * 0.18;
  float width = mix(0.62, 0.1, pow(up, 0.75)) * smoothstep(-0.05, 0.16, up);
  float heat = 1.0 - abs(p.x) / max(width, 0.02) + (n - 0.5) * 2.5 - up * 0.45;
  float edge = (1.0 - smoothstep(0.75, 1.0, abs(vAt.x))) * (1.0 - smoothstep(0.75, 1.0, up));
  float a = smoothstep(0.0, 0.5, heat) * edge * smoothstep(0.0, 0.12, vLife) * (1.0 - smoothstep(0.5, 1.0, vLife));
  heat = heat * 0.75 - vLife * 0.35;
  vec3 c = mix(vec3(0.38, 0.05, 0.01), vec3(1.0, 0.3, 0.04), smoothstep(0.0, 0.35, heat));
  c = mix(c, vec3(1.0, 0.66, 0.22), smoothstep(0.3, 0.7, heat));
  c = mix(c, vec3(1.0, 0.92, 0.68), smoothstep(0.75, 1.15, heat));
  return vec4(c * a * 0.75, a * 0.42);
}
void main() {
  if (close > 0.5 && fract(vSeed * 13.7) >= 0.125) {
    gl_FragColor = tongue();
    return;
  }
  float n = noise(vAt * 2.2 + vec2(vSeed * 90.0, -time * 3.5));
  float body = smoothstep(0.05, 0.6, 1.0 - length(vAt) - n * 0.55);
  float fading = 1.0 - smoothstep(0.55, 1.0, vLife);
  // One in eight is smoke. The alpha is how much it hides what is behind: fire mostly adds light.
  if (fract(vSeed * 13.7) < 0.125) {
    float a = body * fading * 0.45;
    gl_FragColor = vec4(vec3(0.07, 0.06, 0.055) * a, a);
    return;
  }
  vec3 hot = mix(vec3(1.0, 0.72, 0.28), vec3(0.95, 0.27, 0.04), smoothstep(0.0, 0.5, vLife + (1.0 - body) * 0.35));
  vec3 fire = mix(hot, vec3(0.45, 0.06, 0.01), smoothstep(0.5, 1.0, vLife));
  float a = body * fading;
  gl_FragColor = vec4(fire * a * 0.8, a * 0.5);
}`;

const random = (i: number) => {
  const s = Math.sin(i * 12.9898 + 4.1) * 43758.5453;
  return s - Math.floor(s);
};

/** All the fire on screen in one draw call. The graphics card moves the flames by itself. */
export class Flames {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly base = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private readonly kind = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2);
  private readonly time = { value: 0 };
  private readonly close = { value: 0 };
  private count = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.attributes.position);
    this.geometry.setAttribute('base', this.base.setUsage(THREE.DynamicDrawUsage));
    this.geometry.setAttribute('kind', this.kind.setUsage(THREE.DynamicDrawUsage));
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: hazed(FRAGMENT),
      uniforms: { haze, time: this.time, close: this.close },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
  }

  /** `close` when seen from the eyes of the soldier. */
  begin(time: number, close: boolean): void {
    this.close.value = +close;
    this.time.value = time;
    this.count = 0;
  }

  wall({ from, to, timeLeft, seconds }: Wall): void {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const length = Math.hypot(dx, dz);
    const lit = (seconds - timeLeft) / SPREAD;
    const strength = Math.min(1, timeLeft / FADE);
    const flames = Math.round(length * PER_METER);
    for (let i = 0; i < flames; i++) {
      const along = (i + random(i)) / flames;
      if (along > lit) break;
      const side = (random(i + 500) - 0.5) * 0.9;
      const size = 0.8 + random(i + 900) * 0.7;
      this.add(from.x + dx * along - (dz / length) * side, 0, from.z + dz * along + (dx / length) * side, size, random(i + 1300), strength);
    }
  }

  /** Fire over a body of this height whose center is at `y`. */
  body(x: number, y: number, z: number, height: number, id: number, strength: number): void {
    for (let i = 0; i < 7; i++) {
      const r = random(id * 17 + i);
      const angle = r * Math.PI * 2;
      const reach = height * 0.14;
      this.add(x + Math.cos(angle) * reach, Math.max(0, y + (i / 6 - 0.6) * height * 0.8), z + Math.sin(angle) * reach, height * 0.36, r, strength);
    }
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.base.needsUpdate = this.kind.needsUpdate = true;
  }

  private add(x: number, y: number, z: number, size: number, seed: number, strength: number): void {
    if (this.count >= MAX) return;
    this.base.setXYZW(this.count, x, y, z, size);
    this.kind.setXY(this.count++, seed, strength);
  }
}
