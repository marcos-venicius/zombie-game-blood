import * as THREE from 'three';
import { glowDay, haze, hazed } from './glow';

const MAX = 700;

/** Each one has its own shape and way to move: liquid, hot metal, dust in the air, and hard bits. */
const LOOKS = { drop: 0, spark: 1, dust: 2, chip: 3 } as const;
export type Look = keyof typeof LOOKS;

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  size: number;
  life: number;
  maxLife: number;
  gravity: number;
  look: number;
}

export interface Burst {
  look: Look;
  speed: number;
  up: number;
  size: number;
  life: number;
  gravity: number;
}

const color = new THREE.Color();

const VERTEX = /* glsl */ `
attribute vec4 place; // x, y, z and size
attribute vec4 way; // the speed, and the life left from 1 to 0
attribute vec4 tint; // the color and the look
attribute float seed;
varying vec2 vAt;
varying vec3 vTint;
varying vec3 vKind; // look, life left and seed
varying float vFade;
void main() {
  float look = tint.w;
  float left = way.w;
  vec4 view = viewMatrix * vec4(place.xyz, 1.0);
  vec3 moving = mat3(viewMatrix) * way.xyz;
  float fast = length(moving.xy);
  vec2 size = vec2(place.w);
  float angle = seed * 6.2832;
  if (look < 1.5) {
    // Liquid and sparks are drawn along the way they go.
    angle = atan(moving.y, moving.x) - 1.5708;
    size *= look < 0.5 ? vec2(1.5, 1.5 + min(fast * 0.14, 1.6)) * (0.45 + 0.55 * left) : vec2(0.55, 0.9 + min(fast * 0.42, 5.0)) * (0.5 + 0.5 * left);
  } else if (look < 2.5) {
    size *= 1.9 + 2.6 * (1.0 - left);
    angle += (1.0 - left) * (seed - 0.5) * 2.0;
  } else {
    // It tumbles, so its sides come and go.
    float turn = seed * 40.0 + (1.0 - left) * (8.0 + 14.0 * seed);
    angle += turn;
    size *= vec2(1.35, 1.35 * (0.5 + 0.5 * abs(cos(turn * 0.8)))) * min(1.0, left * 5.0);
  }
  vec2 corner = position.xy * size;
  view.xy += vec2(corner.x * cos(angle) - corner.y * sin(angle), corner.x * sin(angle) + corner.y * cos(angle));
  // Nothing may cover the whole screen when it flies by the eyes.
  vFade = smoothstep(0.25, 1.1, -view.z);
  vAt = position.xy * 2.0;
  vTint = tint.rgb;
  vKind = vec3(look, left, seed);
  gl_Position = projectionMatrix * view;
}`;

const FRAGMENT = /* glsl */ `
uniform float day;
varying vec2 vAt;
varying vec3 vTint;
varying vec3 vKind;
varying float vFade;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float look = vKind.x, left = vKind.y;
  vec2 own = vec2(vKind.z * 91.0, vKind.z * 37.0);
  float lit = mix(0.5, 1.0, day);
  float a, hide = 1.0;
  vec3 c = vTint;
  if (look < 0.5) {
    // A torn blob with a thin tail behind it, and smaller drops around.
    vec2 p = vAt + (vec2(noise(vAt * 2.6 + own), noise(vAt * 2.6 + own + 17.0)) - 0.5) * 0.7;
    float width = mix(0.38, 0.06, smoothstep(0.35, -0.9, p.y));
    float body = length(vec2(p.x / width, max(0.0, p.y - 0.25) / 0.5)) + smoothstep(-0.55, -1.0, p.y);
    vec2 spot = vec2(hash(own) - 0.5, hash(own + 3.0) - 0.5) * 1.3;
    vec2 other = vec2(hash(own + 7.0) - 0.5, hash(own + 11.0) - 0.5) * 1.5;
    float drop = min(length(vAt - spot) / (0.1 + 0.1 * hash(own + 5.0)), length(vAt - other) / (0.06 + 0.07 * hash(own + 13.0)));
    a = max(1.0 - smoothstep(0.75, 1.05, body), 1.0 - smoothstep(0.7, 1.0, drop));
    a *= 1.0 - smoothstep(0.85, 1.0, length(vAt));
    // Wet: darker at the border, with a small shine.
    float shine = 1.0 - smoothstep(0.0, 0.16, length(p - vec2(-0.12, 0.34)));
    c *= (0.5 + 0.45 * (1.0 - min(1.0, body)) + shine * 0.7) * lit;
    a *= smoothstep(0.0, 0.25, left) * 0.95;
  } else if (look < 1.5) {
    // A hot head with a tail that cools down.
    float along = vAt.y * 0.5 + 0.5;
    float thin = 1.0 - smoothstep(0.0, 0.2 + 0.7 * along, abs(vAt.x));
    a = thin * along * along * (1.0 - smoothstep(0.9, 1.0, along)) * smoothstep(0.0, 0.4, left);
    c = mix(c * vec3(1.0, 0.3, 0.08), c * vec3(2.2, 1.7, 1.1), along * along * thin * left);
    a *= 1.6;
    hide = 0.25;
  } else if (look < 2.5) {
    float d = length(vAt) + (noise(vAt * 1.8 + own) - 0.5) * 0.75 + (noise(vAt * 4.5 + own) - 0.5) * 0.35;
    a = (1.0 - smoothstep(0.1, 0.9, d)) * (1.0 - smoothstep(0.75, 1.0, length(vAt))) * left * min(1.0, (1.0 - left) * 9.0 + 0.3) * 0.5;
    c *= (0.8 + 0.4 * noise(vAt * 3.0 + own)) * lit;
  } else {
    // A broken piece: straight sides of uneven length, one lighter than the other.
    float side = 1.0;
    for (int i = 0; i < 5; i++) {
      float turn = (float(i) + 0.7 * hash(own + float(i))) * 1.2566;
      side = min(side, (0.45 + 0.4 * hash(own + float(i) + 9.0)) - dot(vAt, vec2(cos(turn), sin(turn))));
    }
    a = smoothstep(0.0, 0.07, side);
    float face = smoothstep(-0.05, 0.05, dot(vAt, normalize(vec2(hash(own + 21.0) - 0.5, 0.6))) + 0.1);
    c *= (0.5 + 0.75 * face) * (0.75 + 0.5 * noise(vAt * 6.0 + own)) * lit;
  }
  a = min(1.0, a * vFade);
  if (a < 0.004) discard;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * a, a * hide);
}`;

/** Small bits for sparks, splashes, smoke and evaporation, in one draw call. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private readonly items: Particle[] = [];
  private readonly place = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly way = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
  private next = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('place', this.place);
    geometry.setAttribute('way', this.way);
    geometry.setAttribute('tint', this.tint);
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: MAX }, Math.random), 1));
    geometry.instanceCount = MAX;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: hazed(FRAGMENT),
      uniforms: { haze, day: glowDay },
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    for (let i = 0; i < MAX; i++) this.items.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, life: 0, maxLife: 1, gravity: 0, look: 0 });
  }

  burst(count: number, x: number, y: number, z: number, hex: number, o: Burst): void {
    color.setHex(hex);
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
        life, maxLife: life, gravity: o.gravity, look: LOOKS[o.look],
      });
      this.tint.setXYZW(this.next, color.r, color.g, color.b, LOOKS[o.look]);
      this.next = (this.next + 1) % MAX;
    }
    this.tint.needsUpdate = true;
  }

  update(dt: number): void {
    this.items.forEach((p, i) => {
      if (p.size === 0) return;
      p.life -= dt;
      if (p.life <= 0) p.size = 0;
      // The air holds the dust back.
      const drag = p.look === LOOKS.dust ? Math.exp(-dt * 2.5) : 1;
      p.vx *= drag;
      p.vz *= drag;
      p.vy = (p.vy - p.gravity * dt) * drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.05) {
        p.y = 0.05;
        // Hard bits bounce. The rest stays where it falls.
        const kept = p.look === LOOKS.chip ? 0.35 : 0;
        p.vy *= -kept;
        p.vx *= kept;
        p.vz *= kept;
      }
      this.place.setXYZW(i, p.x, p.y, p.z, p.size);
      this.way.setXYZW(i, p.vx, p.vy, p.vz, Math.max(0, p.life / p.maxLife));
    });
    this.place.needsUpdate = this.way.needsUpdate = true;
  }
}
