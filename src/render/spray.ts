import * as THREE from 'three';

/** In the picture, the radius of the painted circle as a share of its side. */
const CIRCLE = 0.397;

const SPREAD = /* glsl */ `
uniform float held;
float sprayHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sprayNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sprayHash(i), sprayHash(i + vec2(1, 0)), f.x), mix(sprayHash(i + vec2(0, 1)), sprayHash(i + vec2(1, 1)), f.x), f.y);
}`;

const PAINT = /* glsl */ `
  // From the middle, with the circle at 1.
  vec2 at = (vAlphaMapUv - 0.5) / ${CIRCLE};
  float grain = sprayNoise(at * 110.0) * 0.6 + sprayNoise(at * 47.0) * 0.4;
  float patches = sprayNoise(at * 5.0) * 0.6 + sprayNoise(at * 13.0) * 0.4;
  // The hand shakes: nothing is straight, nor a perfect circle.
  vec2 shake = vec2(sprayNoise(at * 1.7 + 7.0), sprayNoise(at * 1.7 + 31.0)) - 0.5 + (vec2(sprayNoise(at * 4.5 + 3.0), sprayNoise(at * 4.5 + 19.0)) - 0.5) * 0.3;
  float drawn = texture2D(alphaMap, vAlphaMapUv + shake * 0.042).g;
  // The ground shows through the paint where it is worn, and where the can passed too fast.
  float worn = smoothstep(0.42, 0.72, patches * 0.55 + grain * 0.45);
  drawn *= (1.0 - 0.8 * worn) * (0.72 + 0.28 * sprayNoise(at * 2.3 + 11.0));
  // The time held: a mist of paint that spreads up to the circle, thinner and in drops at its border.
  float reach = held * 1.22 - length(at) - (patches - 0.5) * 0.34;
  float mist = smoothstep(0.0, 0.3, reach + (grain - 0.5) * 0.3) * (1.0 - smoothstep(0.93, 0.99, length(at)));
  diffuseColor.a *= max(drawn, mist * (0.2 + 0.4 * grain) * (1.0 - 0.45 * worn));`;

/** The X to reach, sprayed on the ground, with the circle around it `radius` meters from the middle. */
export function createSpray(picture: THREE.Texture, radius: number): { mesh: THREE.Mesh; held: { value: number } } {
  const held = { value: 0 };
  const material = new THREE.MeshLambertMaterial({
    color: 0x8c2116,
    // Enough to be found in the dark.
    emissive: 0x1c0503,
    alphaMap: picture,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.held = held;
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `${SPREAD}\nvoid main() {`)
      .replace('#include <alphamap_fragment>', PAINT);
  };
  const side = radius / CIRCLE;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(side, side).rotateX(-Math.PI / 2), material);
  mesh.position.y = 0.03;
  mesh.receiveShadow = true;
  return { mesh, held };
}
