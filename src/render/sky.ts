import * as THREE from 'three';
import { glowTime, haze, hazed } from './glow';

/** What the sky of a phase looks like in first person. Colors are as they show on the screen. */
interface Weather {
  top: number;
  /** Also the color of the fog, so what is far away melts into the sky. */
  horizon: number;
  /** The clouds where the light reaches them, and below. */
  lit: number;
  shade: number;
  /** How much of the sky the clouds take, from 0 to 1. */
  cover: number;
  /** The sun or the moon: the light around it, and where it is. The X is towards -Z, so that is where the player looks. */
  glow: number;
  disc: number;
  way: [number, number, number];
  /** How much the fog hides in each meter, at the height of the ground. */
  fog: number;
  stars: number;
  /** What changes in the light of the scene: the color of the sun, its strength, and that of the light from all sides. */
  sun?: number;
  power: number;
  ambient: number;
}

const DAYS: Weather[] = [
  // The sun between broken clouds.
  { top: 0x5a7286, horizon: 0xa7aaa2, lit: 0xd6d1c2, shade: 0x6e7174, cover: 0.55, glow: 0xfff0cc, disc: 1, way: [-0.45, 0.66, -0.6], fog: 0.0045, stars: 0, power: 1.1, ambient: 0.95 },
  // The end of the afternoon, with dust in the air.
  { top: 0x4d5661, horizon: 0xa98a6c, lit: 0xd3a67e, shade: 0x564d4e, cover: 0.6, glow: 0xffc890, disc: 1, way: [-0.3, 0.42, -0.86], fog: 0.01, stars: 0, sun: 0xffc898, power: 1.15, ambient: 0.85 },
  // Heavy clouds, before rain.
  { top: 0x4c5257, horizon: 0x858982, lit: 0x9a9c98, shade: 0x464a4e, cover: 0.93, glow: 0xd8d8cc, disc: 0, way: [-0.35, 0.8, -0.4], fog: 0.012, stars: 0, sun: 0xe2e6e8, power: 0.55, ambient: 1.1 },
  // Fog.
  { top: 0x8b8e89, horizon: 0xa3a59e, lit: 0xb4b5ad, shade: 0x8a8d89, cover: 0.9, glow: 0xfff6e0, disc: 0.5, way: [-0.35, 0.55, -0.75], fog: 0.036, stars: 0, sun: 0xf0ece0, power: 0.5, ambient: 1.15 },
];
const NIGHTS: Weather[] = [
  // Full moon and stars.
  { top: 0x0a111f, horizon: 0x25303f, lit: 0x5b6a80, shade: 0x141b27, cover: 0.42, glow: 0xa3afc4, disc: 1, way: [-0.38, 0.42, -0.82], fog: 0.009, stars: 1, power: 1.25, ambient: 1 },
  // Low clouds over a city that still burns somewhere.
  { top: 0x12151b, horizon: 0x2f2b2b, lit: 0x433a37, shade: 0x15171c, cover: 0.88, glow: 0x6a5648, disc: 0, way: [-0.4, 0.7, -0.5], fog: 0.015, stars: 0.3, sun: 0xb9b0ae, power: 0.8, ambient: 0.95 },
  // Fog under the moon.
  { top: 0x1b2430, horizon: 0x2c3845, lit: 0x3f4d5e, shade: 0x1d2530, cover: 0.6, glow: 0x9aa7ba, disc: 0.6, way: [-0.38, 0.45, -0.8], fog: 0.036, stars: 0.35, power: 0.85, ambient: 1.05 },
];

/** How fast the fog gets thinner with the height, per meter. */
const THINNER = 0.07;
/** The fog comes and goes by this much while the phase runs. */
const BREATH = 0.22;
/** From here on, banks of fog drift along the ground. */
const BANKS_FROM = 0.011;
const BANKS = 26;
const HALOS = 24;

// Close to the ground there is more fog than above, as in nature, so each look goes through a different amount of it.
const THICKNESS = /* glsl */ `
float through(vec3 way, float density) {
  float rise = way.y * ${THINNER};
  float mean = abs(rise) < 0.001 ? 1.0 : (1.0 - exp(-rise)) / rise;
  return 1.0 - exp(-density * length(way) * mean * exp(-cameraPosition.y * ${THINNER}));
}`;
Object.assign(THREE.ShaderChunk, {
  fog_pars_vertex: '#ifdef USE_FOG\n  varying vec3 vFogWay;\n#endif',
  fog_vertex: '#ifdef USE_FOG\n  vFogWay = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif',
  fog_pars_fragment: `#ifdef USE_FOG\n  uniform vec3 fogColor;\n  uniform float fogDensity;\n  varying vec3 vFogWay;\n  ${THICKNESS}\n#endif`,
  fog_fragment: '#ifdef USE_FOG\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, through(vFogWay, fogDensity));\n#endif',
});

const SKY = /* glsl */ `
uniform sampler2D noises;
uniform float time;
uniform float density;
uniform float cover;
uniform float disc;
uniform float stars;
uniform float city;
uniform vec3 top;
uniform vec3 horizon;
uniform vec3 lit;
uniform vec3 shade;
uniform vec3 glow;
uniform vec3 sun;
varying vec3 vWay;
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float body(vec2 at) {
  vec2 wind = vec2(time * 0.0016, time * 0.0007);
  vec2 bend = texture2D(noises, at * 0.05 - wind * 0.5).rg - 0.5;
  return texture2D(noises, at * 0.055 + bend * 0.07 + wind).r * 0.68 + texture2D(noises, at * 0.19 + bend * 0.2 + wind * 2.3).g * 0.23 + texture2D(noises, at * 0.6 + wind * 4.0).r * 0.09;
}
void main() {
  vec3 way = normalize(vWay);
  float up = max(way.y, 0.0);
  float near = max(dot(way, sun), 0.0);
  vec3 c = mix(horizon, top, pow(up, 0.5));

  if (stars > 0.0) {
    vec3 at = way * 130.0;
    vec3 cell = floor(at);
    float own = hash(cell);
    vec3 spot = cell + 0.3 + 0.4 * vec3(hash(cell + 7.0), hash(cell + 13.0), hash(cell + 29.0));
    float shine = step(0.965, own) * smoothstep(0.34, 0.0, length(at - spot)) * (0.25 + 0.75 * fract(own * 571.0));
    c += vec3(0.85, 0.9, 1.0) * shine * stars * (0.75 + 0.25 * sin(time * 2.5 + own * 900.0)) * smoothstep(0.03, 0.3, up);
  }
  // By day only a white spot, as it blinds. At night the moon, with its stains.
  float face = 1.0 - near;
  vec3 side = normalize(cross(sun, vec3(0.0, 1.0, 0.0)));
  vec2 on = vec2(dot(way, side), dot(way, cross(side, sun))) / 0.034;
  float stain = texture2D(noises, on * 0.11 + 0.37).r * 0.6 + texture2D(noises, on * 0.3 + 0.1).g * 0.4;
  float moon = (1.0 - smoothstep(0.92, 1.0, length(on))) * step(0.0, dot(way, sun));
  // Thin clouds pass through the light, so it is never a clean circle.
  float veil = 0.45 + 1.1 * texture2D(noises, way.xy * 0.9 + time * 0.0015).r;
  float halo = (exp(-face * 9.0) * 0.17 + exp(-face * 90.0) * 0.26) * veil;
  c += glow * halo * (0.3 + 0.7 * disc);
  if (stars > 0.0) c = mix(c, vec3(0.86, 0.88, 0.9) * (0.72 + 0.36 * stain), moon * min(1.0, disc * 1.2));
  else c += glow * exp(-face * 2600.0) * disc;

  // A flat roof of clouds, bent down at the horizon.
  vec2 at = way.xz / (up + 0.16) * 2.2;
  float here = body(at);
  vec2 toSun = normalize(sun.xz) * 0.5;
  float open = 1.0 - cover;
  float cloud = smoothstep(open - 0.1, open + 0.24, here);
  float thick = smoothstep(open, open + 0.55, here);
  float light = clamp(0.62 + (here - body(at + toSun)) * 2.6 - thick * 0.45, 0.0, 1.0);
  vec3 puff = mix(shade, lit, light);
  // Thin borders let the light through.
  puff += glow * (1.0 - thick) * (pow(near, 10.0) * 0.45 + 0.04) * (0.25 + 0.75 * disc);
  c = mix(c, puff, cloud * (0.96 - 0.25 * (1.0 - thick)));

  // What is left of the world beyond the walls: roofs, or hills with trees.
  float around = atan(way.x, -way.z) / 6.28318;
  float roofs = texture2D(noises, vec2(floor(around * 190.0) / 190.0 * 7.0, 0.31)).r * 0.085 + step(0.8, texture2D(noises, vec2(floor(around * 61.0) / 61.0 * 5.0, 0.77)).g) * 0.05;
  float trees = texture2D(noises, vec2(around * 2.0, 0.13)).r * 0.075 + texture2D(noises, vec2(around * 23.0, 0.53)).g * 0.018 + 0.012;
  float line = mix(trees, roofs, city);
  float soft = fwidth(way.y) + 0.0008;
  float land = 1.0 - smoothstep(line - soft, line + soft, way.y);
  c = mix(c, mix(horizon, shade * 0.55, 0.75 * exp(-density * 32.0)), land);

  // The same fog as in front of everything else, for a look that never ends.
  float fog = 1.0 - exp(-density / ${THINNER} / max(way.y, 0.004));
  c = mix(c, horizon + glow * halo * 0.5 * disc, mix(fog, fog * 0.35, land));
  // Hides the steps between two close colors.
  c += (hash(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 200.0;
  gl_FragColor = vec4(c, 1.0);
}`;

/** Where the sheets of fog stand around the eyes. They drift with the wind, and come back at the other side. */
const BANK_VERTEX = /* glsl */ `
uniform float time;
attribute vec4 own;
varying vec2 vAt;
varying float vOwn;
varying float vShow;
const float ROOM = 46.0;
void main() {
  vAt = uv;
  vOwn = own.w;
  vec2 at = mod(own.xy * ROOM + vec2(0.55, 0.22) * time - cameraPosition.xz, ROOM) - ROOM * 0.5;
  float far = length(at);
  vec2 side = vec2(-at.y, at.x) / max(far, 0.01);
  float wide = 9.0 + own.z * 7.0, tall = 2.0 + own.w * 2.2;
  vec3 p = vec3(cameraPosition.x + at.x + side.x * position.x * wide, (position.y + 0.5) * tall, cameraPosition.z + at.y + side.y * position.x * wide);
  // Never in the face, and never popping up at the edge.
  vShow = smoothstep(2.5, 8.0, far) * smoothstep(ROOM * 0.5, ROOM * 0.34, far);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const BANK = /* glsl */ `
uniform sampler2D noises;
uniform float time;
uniform float strength;
uniform vec3 horizon;
varying vec2 vAt;
varying float vOwn;
varying float vShow;
void main() {
  vec2 p = vec2(vAt.x * 0.34 + vOwn * 7.0 - time * 0.006, vAt.y * 0.1 + vOwn * 3.0);
  float n = texture2D(noises, p).r * 0.6 + texture2D(noises, p * 2.7 + time * 0.004).g * 0.4;
  float edge = smoothstep(0.0, 0.3, vAt.x) * smoothstep(1.0, 0.7, vAt.x) * smoothstep(0.0, 0.22, vAt.y) * smoothstep(1.0, 0.35, vAt.y);
  float a = smoothstep(0.3, 0.85, n) * edge * vShow * strength;
  gl_FragColor = vec4(horizon * 1.06, a);
}`;

/** The light of a lamp caught by the fog around it. */
const HALO_VERTEX = /* glsl */ `
attribute vec3 own;
varying vec2 vAt;
void main() {
  vAt = position.xy * 2.0;
  vec4 p = viewMatrix * vec4(own, 1.0);
  p.xy += position.xy * 8.0;
  // In front of the lamp itself, or it would cut the halo in half.
  p.z += 0.6;
  gl_Position = projectionMatrix * p;
}`;
const HALO = /* glsl */ `
uniform float strength;
varying vec2 vAt;
void main() {
  float d = length(vAt);
  float light = (exp(-d * d * 14.0) * 0.55 + exp(-d * 3.4) * 0.35) * smoothstep(1.0, 0.55, d);
  gl_FragColor = vec4(vec3(1.0, 0.7, 0.36) * light * strength, 0.0);
}`;

/** Two clouds of noise that repeat without a seam. Every value from 0 to 1 is equally common, so a cover of 0.6 takes 60% of the sky. */
function noiseTexture(): THREE.Texture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  for (const channel of [0, 1]) {
    const values = new Float32Array(size * size);
    for (let cells = 4, weight = 1; cells <= 64; cells *= 2, weight *= 0.55) {
      const grid = Float32Array.from({ length: cells * cells }, () => Math.random());
      const smooth = (v: number) => v * v * (3 - 2 * v);
      for (let y = 0; y < size; y++) {
        const gy = (y / size) * cells;
        const [y0, fy] = [Math.floor(gy), smooth(gy % 1)];
        const [a, b] = [y0 * cells, ((y0 + 1) % cells) * cells];
        for (let x = 0; x < size; x++) {
          const gx = (x / size) * cells;
          const [x0, fx] = [Math.floor(gx), smooth(gx % 1)];
          const x1 = (x0 + 1) % cells;
          const above = grid[a + x0] + (grid[a + x1] - grid[a + x0]) * fx;
          const below = grid[b + x0] + (grid[b + x1] - grid[b + x0]) * fx;
          values[y * size + x] += (above + (below - above) * fy) * weight;
        }
      }
    }
    const sorted = values.slice().sort();
    const [low, high] = [sorted[0], sorted[sorted.length - 1]];
    const steps = 1024;
    const rank = new Float32Array(steps + 1);
    for (let i = 0, at = 0; i <= steps; i++) {
      while (at < sorted.length && sorted[at] <= low + ((high - low) * i) / steps) at++;
      rank[i] = at / sorted.length;
    }
    values.forEach((v, i) => (data[i * 4 + channel] = 255 * rank[Math.round(((v - low) / (high - low)) * steps)]));
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** One sheet for each item of an attribute called `own`. */
function sheets(own: THREE.InstancedBufferAttribute): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const { index, attributes } = new THREE.PlaneGeometry(1, 1);
  geometry.setIndex(index);
  geometry.setAttribute('position', attributes.position);
  geometry.setAttribute('uv', attributes.uv);
  geometry.setAttribute('own', own);
  return geometry;
}

/** The sky and the fog of first person. From above there is none of it, or it would hide the ground. */
export class Sky {
  readonly group = new THREE.Group();
  private readonly fog = new THREE.FogExp2(0);
  private readonly noises = { value: noiseTexture() };
  private readonly horizon = { value: new THREE.Color() };
  private readonly dome: THREE.ShaderMaterial;
  private readonly banks: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly halos: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private weather: Weather | null = null;

  constructor() {
    const color = () => ({ value: new THREE.Color() });
    const number = () => ({ value: 0 });
    this.dome = new THREE.ShaderMaterial({
      vertexShader: `varying vec3 vWay;
        void main() {
          gl_Position = vec4(position.xy, 1.0, 1.0);
          vWay = (vec4((inverse(projectionMatrix) * gl_Position).xyz, 0.0) * viewMatrix).xyz;
        }`,
      fragmentShader: SKY,
      uniforms: {
        noises: this.noises, time: glowTime, density: haze, horizon: this.horizon, cover: number(), disc: number(), stars: number(), city: number(),
        top: color(), lit: color(), shade: color(), glow: color(), sun: { value: new THREE.Vector3() },
      },
      depthWrite: false,
    });
    const dome = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.dome);
    // After all that is solid, so it is only drawn where nothing hides it.
    dome.renderOrder = 90;

    this.banks = new THREE.Mesh(
      sheets(new THREE.InstancedBufferAttribute(Float32Array.from({ length: BANKS * 4 }, Math.random), 4)),
      new THREE.ShaderMaterial({
        vertexShader: BANK_VERTEX, fragmentShader: BANK, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { noises: this.noises, time: glowTime, horizon: this.horizon, strength: number() },
      }),
    );
    this.halos = new THREE.Mesh(
      sheets(new THREE.InstancedBufferAttribute(new Float32Array(HALOS * 3), 3)),
      new THREE.ShaderMaterial({
        vertexShader: HALO_VERTEX, fragmentShader: hazed(HALO), transparent: true, depthWrite: false, uniforms: { haze, strength: number() },
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      }),
    );
    this.group.add(dome, this.banks, this.halos);
    for (const mesh of [dome, this.banks, this.halos]) mesh.frustumCulled = false;
  }

  /** Chooses the weather of a phase, never the same twice in a row. Returns where the light comes from, or null from above. */
  load(scene: THREE.Scene, eyes: boolean, night: boolean, seed: number, city: boolean, lamps: THREE.Vector3[], light: { sky: THREE.HemisphereLight; sun: THREE.DirectionalLight }): THREE.Vector3 | null {
    this.group.visible = eyes;
    scene.fog = eyes ? this.fog : null;
    haze.value = 0;
    if (!eyes) return null;
    const choices = (night ? NIGHTS : DAYS).filter((w) => w !== this.weather);
    const weather = (this.weather = choices[seed % choices.length]);
    const { uniforms } = this.dome;
    // As they show on the screen: nothing here goes through the light of the scene.
    const show = (to: THREE.IUniform<THREE.Color>, hex: number) => to.value.setHex(hex, THREE.LinearSRGBColorSpace);
    for (const name of ['top', 'lit', 'shade', 'glow'] as const) show(uniforms[name], weather[name]);
    show(this.horizon, weather.horizon);
    for (const name of ['cover', 'disc', 'stars'] as const) uniforms[name].value = weather[name];
    uniforms.city.value = +city;
    // The renderer turns this one into what shows by itself.
    this.fog.color.setHex(weather.horizon);
    const way = uniforms.sun.value.fromArray(weather.way).normalize() as THREE.Vector3;
    if (weather.sun) light.sun.color.setHex(weather.sun);
    light.sun.intensity *= weather.power;
    light.sky.intensity *= weather.ambient;

    this.banks.visible = weather.fog > BANKS_FROM;
    this.banks.material.uniforms.strength.value = Math.min(0.5, weather.fog * 15);
    this.halos.visible = night;
    this.halos.material.uniforms.strength.value = Math.min(1, 0.3 + weather.fog * 18);
    const own = this.halos.geometry.getAttribute('own');
    const shown = lamps.slice(0, HALOS);
    shown.forEach(({ x, y, z }, i) => own.setXYZ(i, x, y, z));
    own.needsUpdate = true;
    this.halos.geometry.instanceCount = shown.length;
    this.draw(0);
    return way;
  }

  /** The fog comes and goes, slowly enough that nobody sees it move. */
  draw(time: number): void {
    if (!this.group.visible || !this.weather) return;
    this.fog.density = haze.value = this.weather.fog * (1 + BREATH * (0.7 * Math.sin(time * 0.09) + 0.3 * Math.sin(time * 0.23 + 2)));
  }
}
