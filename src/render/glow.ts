import * as THREE from 'three';

/** Light painted on the ground. All of it moves by this clock, in seconds. */
export const glowTime = { value: 0 };
/** 1 by day, 0 at night, for what shines with the light around it. */
export const glowDay = { value: 1 };

/** How much the fog hides in each meter. 0 from above. */
export const haze = { value: 0 };
/** Makes a shader with the alpha already in the color fade in the fog, which is drawn by what is behind it. It needs `haze` as a uniform. */
export const hazed = (shader: string) => `uniform float haze;
${shader.replace('void main()', 'void paint()')}
void main() {
  paint();
  gl_FragColor *= exp(-haze * 0.9 / gl_FragCoord.w);
}`;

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

const PUDDLE = /* glsl */ `
${NOISE}
uniform float strength;
uniform float seed;
uniform float day;
varying vec2 vAt;
float own(float i) { return fract(sin(i * 91.7 + seed * 37.3) * 4375.85); }
float join(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
// Distance to the border, below 0 inside: lobes that ran together, and drops that fell around them.
float border(vec2 p) {
  p += (vec2(noise(p * 2.2 + seed * 7.0), noise(p * 2.2 + seed * 11.0 + 40.0)) - 0.5) * 0.34;
  p += (vec2(noise(p * 7.0 + seed), noise(p * 7.0 + seed + 20.0)) - 0.5) * 0.07;
  float d = length(p * vec2(1.0, 0.85 + 0.4 * own(50.0))) - 0.5;
  for (float i = 0.0; i < 7.0; i++) {
    float a = (i + own(i)) * 0.9;
    vec2 at = vec2(cos(a), sin(a)) * (0.42 + 0.4 * own(i + 10.0));
    d = join(d, length(p - at) - (0.1 + 0.24 * own(i + 20.0)), 0.22);
  }
  for (float i = 0.0; i < 8.0; i++) {
    float a = (i + own(i + 30.0)) * 0.8;
    vec2 way = vec2(cos(a), sin(a));
    vec2 q = p - way * (0.95 + 0.38 * own(i + 40.0));
    // Thrown outwards, so they are longer that way.
    q -= way * dot(q, way) * 0.45;
    d = join(d, length(q) - (0.02 + 0.07 * own(i + 60.0)), 0.06);
  }
  return d;
}
// A few bubbles that swell under the surface and burst.
float bubbles(vec2 p) {
  vec2 cell = floor(p);
  float mine = hash(cell + seed);
  float life = fract(time * (0.25 + 0.5 * mine) + mine * 7.0);
  float size = 0.3 * sqrt(life) * step(0.62, mine);
  vec2 at = fract(p) - 0.35 - 0.3 * vec2(hash(cell + 3.1), hash(cell + 8.7));
  return sqrt(max(size * size - dot(at, at), 0.0)) * (1.0 - smoothstep(0.93, 1.0, life));
}
float thickness(vec2 p, float d) {
  // The border of a thick liquid is round, not cut.
  float x = clamp(-d * 7.0, 0.0, 1.0);
  float h = sqrt(1.0 - (1.0 - x) * (1.0 - x));
  float slow = noise(p * 2.4 + vec2(time * 0.16, seed * 3.0)) + 0.4 * noise(p * 5.5 - vec2(time * 0.22, seed));
  return h * (0.03 + 0.13 * smoothstep(0.25, 1.05, slow)) + h * bubbles(p * 4.2) * 0.2;
}
void main() {
  vec2 at = vAt * 1.45;
  float d = border(at);
  float e = 0.012;
  float h = thickness(at, d);
  vec2 slope = vec2(thickness(at + vec2(e, 0.0), border(at + vec2(e, 0.0))), thickness(at + vec2(0.0, e), border(at + vec2(0.0, e)))) - h;
  vec3 normal = normalize(vec3(-slope / e, 1.0));
  float inside = smoothstep(0.006, -0.012, d);
  float deep = clamp(h / 0.14, 0.0, 1.0);
  float dirt = noise(at * 3.4 + seed * 5.0) * 0.6 + noise(at * 11.0 + seed) * 0.4;
  vec3 liquid = mix(vec3(0.44, 0.43, 0.1), vec3(0.17, 0.215, 0.03), deep) * (0.55 + 0.75 * dirt);
  float sun = max(dot(normal, vec3(-0.36, 0.31, 0.88)), 0.0);
  float shine = pow(max(dot(normal, vec3(-0.25, 0.02, 0.968)), 0.0), 90.0);
  float sky = pow(1.0 - normal.z, 1.5);
  // It gives some light of its own, which is what is left at night.
  vec3 lit = liquid * (mix(0.3, 0.45, day) + mix(0.2, 0.85, day) * sun) + vec3(0.09, 0.145, 0.01) * (1.15 - deep * 0.5) * mix(2.1, 1.0, day);
  lit += vec3(0.95, 1.0, 0.8) * shine * mix(0.3, 0.55, day) + vec3(0.5, 0.58, 0.45) * sky * mix(0.15, 0.4, day);
  float alpha = inside * mix(0.42, 0.93, deep);
  // The ground around it is wet and eaten away, and catches a little of the green.
  float stain = exp(-max(d, 0.0) * 11.0) * (1.0 - inside) * (1.0 - smoothstep(1.2, 1.43, length(at))) * (0.5 + 0.7 * dirt);
  vec3 color = lit * alpha + vec3(0.09, 0.14, 0.01) * stain * 0.6;
  gl_FragColor = vec4(color * strength, (alpha + (1.0 - alpha) * stain * 0.55) * strength);
}`;

const LANE = /* glsl */ `
${NOISE}
uniform float strength;
uniform float progress; // how far into the aim, from 0 to 1
uniform float day;
uniform vec2 size; // width and length, in meters
varying vec2 vAt;
void main() {
  // In meters: x across the way it will run, y from its feet on.
  vec2 p = vec2(vAt.x * size.x * 0.5, (vAt.y + 1.0) * size.y * 0.5);
  // Neither side is straight.
  p.x += (noise(vec2(p.y * 0.35, 8.0)) - 0.5) * 1.1;
  float half_width = size.x * 0.34 * (0.7 + 0.6 * noise(vec2(p.y * 0.6, 4.0)));
  float rough = (noise(p * 1.7) - 0.5) * 0.9 + (noise(p * 5.5) - 0.5) * 0.35;
  float inside = 1.0 - smoothstep(half_width - 0.9, half_width + 0.25, abs(p.x) + rough * 0.9);
  // Runs out from its feet, and fades where the run ends.
  float reach = size.y * min(1.0, progress * 2.6);
  float ends = smoothstep(0.0, 1.3, p.y + rough) * (1.0 - smoothstep(reach - 2.5, reach, p.y + rough));
  // Dust shaken off the ground, moving the way it will run, over cracks that heat up.
  float dust = noise(vec2(p.x * 1.6, p.y * 0.45 - time * 5.0)) * 0.6 + noise(vec2(p.x * 3.6, p.y * 1.1 - time * 8.0)) * 0.4;
  float crack = abs(noise(p * vec2(1.5, 0.9) + 9.0) - 0.5) + abs(noise(p * 3.7) - 0.5) * 0.4;
  float heat = (1.0 - smoothstep(0.0, 0.07, crack)) * (0.3 + 0.7 * progress) * smoothstep(0.35, 0.7, noise(p * 0.8 + 3.0));
  float shape = inside * ends * strength;
  vec3 color = vec3(0.3, 0.085, 0.05) * (0.3 + 0.9 * dust) * (0.5 + 0.5 * progress) * mix(0.6, 1.0, day) + vec3(0.62, 0.2, 0.07) * heat * 0.5;
  gl_FragColor = vec4(color * shape, (0.4 + 0.3 * dust) * shape);
}`;

/** Half of the side of the soldier's light, in meters. */
const LAMP_REACH = 4.4;
const LAMP = /* glsl */ `
${NOISE}
uniform float strength;
uniform float day;
varying vec2 vAt;
void main() {
  // In meters, with the way the soldier faces up.
  vec2 p = vec2(vAt.x, -vAt.y) * ${LAMP_REACH.toFixed(1)};
  // Leans ahead, where the lamp on the chest points, and fades with no border at all.
  vec2 q = p - vec2(0.0, 0.35);
  q.y *= q.y > 0.0 ? 0.62 : 1.0;
  float d = length(q);
  float fade = exp(-d * d * 0.55) * (1.0 - smoothstep(2.6, 4.0, length(p)));
  float uneven = 0.86 + 0.28 * noise(p * 0.9 + 7.0);
  float light = fade * uneven * mix(0.5, 0.62, day) * (0.97 + 0.03 * sin(time * 1.7)) * strength;
  gl_FragColor = vec4(vec3(0.56, 0.74, 0.86) * light * 0.62, min(0.6, light * 0.16));
}`;

/** Width and height of a portal's plane, in meters. */
const BREACH = { width: 6, height: 5.6 };
const PORTAL = /* glsl */ `
${NOISE}
uniform float strength;
uniform float open; // 0 is a closed wall, 1 is open all the way
uniform float seed;
uniform float day;
varying vec2 vAt;
void main() {
  // In meters, from the middle of its base.
  vec2 p = vec2(vAt.x * ${(BREACH.width / 2).toFixed(2)}, (vAt.y + 1.0) * ${(BREACH.height / 2).toFixed(2)});
  // Broken masonry: big bites and small chips, none of them moving.
  float chips = (noise(p * 1.1 + seed) - 0.5) * 0.9 + (noise(p * 3.4 + seed) - 0.5) * 0.42 + (noise(p * 9.0 + seed) - 0.5) * 0.14;
  // It starts as a crack, and tears to the sides.
  float half_width = 1.75 * open * open + 0.12 * open;
  float top = 3.9 * min(1.0, open * 1.6);
  float lean = (noise(vec2(p.y * 0.8, seed)) - 0.5) * 0.7;
  float above = max(p.y - top + 1.3, 0.0) / 1.3;
  float d = length(vec2((p.x + lean) / (half_width + 0.02), above)) - 1.0;
  d = d * max(half_width, 0.25) + chips * min(1.0, open * 1.5) * 0.75;
  float hole = (1.0 - smoothstep(-0.04, 0.05, d)) * smoothstep(0.0, 0.08, open);
  // Smoke turning in the dark, lit from far inside.
  vec2 s = p * 0.9 + vec2(noise(p * 1.3 + time * 0.35), noise(p * 1.3 - time * 0.3 + 5.0)) * 1.3;
  float smoke = noise(s + vec2(0.0, -time * 0.5)) * 0.65 + noise(s * 2.3 + vec2(time * 0.3, -time * 0.8)) * 0.35;
  float deep = smoothstep(0.0, 1.0, -d);
  vec3 inside = vec3(0.2, 0.05, 0.022) * smoothstep(0.45, 0.9, smoke) * (0.15 + 0.85 * deep) + vec3(0.01, 0.007, 0.007);
  // The broken edge smoulders here and there, and the wall around it is burnt.
  float edge = exp(-abs(d) * 15.0) * smoothstep(0.42, 0.8, noise(p * 2.4 + vec2(seed, time * 0.7)));
  float around = exp(-max(d, 0.0) * 2.3) * (1.0 - hole) * smoothstep(0.0, 0.3, open);
  float fade = (1.0 - smoothstep(0.78, 1.0, abs(vAt.x))) * (1.0 - smoothstep(0.72, 0.98, vAt.y));
  vec3 color = inside * hole + vec3(0.9, 0.3, 0.08) * edge * 0.55 + vec3(0.16, 0.04, 0.018) * around * mix(0.3, 0.14, day);
  float hide = max(hole, around * (0.45 + 0.35 * smoke) * fade);
  gl_FragColor = vec4(color * max(hole, fade), hide) * strength;
}`;

/** Fog close to the ground. */
const MIST = /* glsl */ `
${NOISE}
uniform float strength;
uniform vec2 size;
varying vec2 vAt;
void main() {
  vec2 p = vAt * size * 0.5;
  vec2 wind = vec2(time * 0.32, time * 0.1);
  vec2 bend = vec2(noise(p * 0.09 + wind * 0.2), noise(p * 0.09 - wind * 0.15 + 9.0)) * 5.0;
  float body = noise(p * 0.1 + bend * 0.3 - wind * 0.12) * 0.55 + noise(p * 0.27 + bend * 0.5 - wind * 0.3) * 0.3 + noise(p * 0.8 + bend - wind * 0.5) * 0.15;
  vec2 border = smoothstep(vec2(1.0), vec2(0.82), abs(vAt));
  float thick = smoothstep(0.42, 0.85, body) * border.x * border.y * 0.34 * strength;
  gl_FragColor = vec4(vec3(0.34, 0.41, 0.53) * thick, thick);
}`;

function material(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: hazed(fragmentShader),
    uniforms: { haze, time: glowTime, strength: { value: 1 }, ...uniforms },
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

/** The way the charger is about to run, from the origin along +Z. Use setLane to give it a length. */
export function createLane(): Glow {
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0, 0.5), material(LANE, { size: { value: new THREE.Vector2(1, 1) }, progress: { value: 0 }, day: glowDay }));
}

export function setLane(lane: Glow, width: number, length: number, progress: number, strength: number): void {
  const { uniforms } = lane.material;
  lane.scale.set(width, 1, length);
  uniforms.size.value.set(width, length);
  uniforms.progress.value = progress;
  uniforms.strength.value = strength;
}

/** The soldier's own light, the only cold one in the game. Ahead is +Z. */
export function createLamp(): Glow {
  return new THREE.Mesh(new THREE.PlaneGeometry(2 * LAMP_REACH, 2 * LAMP_REACH).rotateX(-Math.PI / 2), material(LAMP, { day: glowDay }));
}

/** A puddle of acid as wide as `radius`, with its own shape for each `seed`. */
export function createPuddle(radius: number): Glow {
  const size = 2 * 1.45 * radius;
  return new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), material(PUDDLE, { seed: { value: 0 }, day: glowDay }));
}

/** A breach in a wall, standing on its base and facing +Z. */
export function createBreach(): Glow {
  return new THREE.Mesh(new THREE.PlaneGeometry(BREACH.width, BREACH.height).translate(0, BREACH.height / 2, 0), material(PORTAL, { open: { value: 0 }, seed: { value: 0 }, day: glowDay }));
}

/** Patches of fog drifting over the ground. */
export function createMist(width: number, depth: number): Glow {
  return new THREE.Mesh(new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), material(MIST, { size: { value: new THREE.Vector2(width, depth) } }));
}
