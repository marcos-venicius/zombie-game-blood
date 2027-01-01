import * as THREE from 'three';

/** Light painted on the ground. All of it moves by this clock, in seconds. */
export const glowTime = { value: 0 };

const NOISE = /* glsl */ `
uniform float time;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}`;

const POOL = /* glsl */ `
${NOISE}
uniform float strength;
uniform float softness; // where the light starts to fade, as a share of the radius
uniform float flicker;
uniform vec3 color;
uniform vec3 hot;
varying vec2 vAt;
void main() {
  float d = length(vAt);
  vec2 way = vAt / max(d, 0.001);
  // The edge is never still, as if something passed in front of the light.
  float pace = 0.3 + flicker;
  float edge = (noise(way * 2.3 + time * 1.3 * pace) - 0.5) * 0.3 + (noise(way * 6.0 - time * 2.0 * pace) - 0.5) * 0.14;
  float pool = 1.0 - smoothstep(softness, 1.08, d + edge);
  float core = exp(-d * d * 14.0);
  float beat = 1.0 + flicker * (0.09 * sin(time * 27.0) + 0.05 * sin(time * 43.0 + 1.0) - 0.14) + (1.0 - flicker) * 0.1 * sin(time * 2.6);
  float light = (pool * (0.5 + 0.2 * noise(vAt * 3.0 + time * pace)) + core * 0.8) * beat * strength;
  gl_FragColor = vec4(mix(color, hot, core * 0.8) * light, min(1.0, light * 0.75));
}`;

const TRAIL = /* glsl */ `
${NOISE}
uniform float strength;
uniform vec2 size; // width and length of the plane
uniform float len; // length of the line
varying vec2 vAt;
void main() {
  // In meters: x across the line, y along it from where it starts, so the shape stays put while it is drawn.
  vec2 p = vec2(vAt.x * size.x * 0.5, vAt.y * size.y * 0.5 + len * 0.5);
  float beyond = max(max(-p.y, p.y - len), 0.0);
  float bend = (noise(vec2(p.y * 0.7, 3.0)) - 0.5) * 0.45;
  float d = length(vec2(p.x + bend, beyond));
  float rough = (noise(p * 2.6) - 0.5) * 0.5 + (noise(p * 7.0) - 0.5) * 0.24;
  float wet = 1.0 - smoothstep(0.3, 0.46, d + rough);
  float rim = smoothstep(0.1, 0.4, d + rough) * (1.0 - smoothstep(0.4, 0.66, d + rough));
  // Embers run along the fuel.
  float ember = smoothstep(0.66, 0.98, noise(vec2(p.x * 4.0, p.y * 2.2 - time * 3.0)) * 0.7 + noise(p * 9.0 + time) * 0.45);
  float halo = exp(-d * d * 1.5);
  float beat = 0.9 + 0.07 * sin(time * 23.0) + 0.05 * sin(time * 37.0);
  float tips = exp(-dot(vec2(p.x + bend, p.y), vec2(p.x + bend, p.y)) * 3.0) + exp(-dot(vec2(p.x + bend, p.y - len), vec2(p.x + bend, p.y - len)) * 3.0);
  vec3 fire = vec3(1.0, 0.36, 0.06) * (halo * 0.4 + rim * (0.16 + ember)) + vec3(1.0, 0.66, 0.25) * (wet * ember * 0.7 + tips * 0.4);
  float hide = max(wet * 0.85, min(0.5, halo * 0.3 + tips * 0.3));
  gl_FragColor = vec4(fire * beat * strength, hide * strength);
}`;

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader,
    uniforms: { time: glowTime, strength: { value: 1 }, ...uniforms },
    transparent: true,
    depthWrite: false,
    // The alpha is how much it hides the ground. The rest adds light, so it shows both by day and at night.
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

export type Glow = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
type Rgb = [number, number, number];

/** An uneven pool of light. `flicker` goes from 0, a calm lamp, to 1, a flare. */
export function createPool(radius: number, color: Rgb, hot: Rgb, softness: number, flicker: number): Glow {
  // The plane leaves room for the uneven edge.
  const reach = 1.3;
  const geometry = new THREE.PlaneGeometry(2 * reach * radius, 2 * reach * radius).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(
    geometry,
    material(POOL.replace('float d = length(vAt);', `float d = length(vAt) * ${reach.toFixed(2)};`), {
      color: { value: new THREE.Vector3(...color) },
      hot: { value: new THREE.Vector3(...hot) },
      softness: { value: softness },
      flicker: { value: flicker },
    }),
  );
  return mesh;
}

const TRAIL_WIDTH = 3.4;

/** Spilled fuel about to burn, along Z and centered. Use setTrail to give it a length. */
export function createTrail(): Glow {
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material(TRAIL, { size: { value: new THREE.Vector2(1, 1) }, len: { value: 1 } }));
}

export function setTrail(trail: Glow, length: number, strength: number): void {
  const { uniforms } = trail.material;
  const long = length + TRAIL_WIDTH;
  trail.scale.set(TRAIL_WIDTH, 1, long);
  uniforms.size.value.set(TRAIL_WIDTH, long);
  uniforms.len.value = length;
  uniforms.strength.value = strength;
}
