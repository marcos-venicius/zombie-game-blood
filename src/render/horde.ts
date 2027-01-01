import * as THREE from 'three';
import type { Walker } from './models';

/** Reads each vertex of the walk from a texture, so the graphics card animates hundreds of zombies by itself. */
const HEAD = /* glsl */ `
attribute vec3 pose; // x: frame of the walk, y: how far it has evaporated, z: how far it has climbed out of its grave
uniform sampler2D walkPositions;
uniform sampler2D walkNormals;
varying float vFade;
varying vec3 vLocal;
vec3 walkAt(sampler2D walk, float frame) {
  return texelFetch(walk, ivec2(gl_VertexID % textureSize(walk, 0).x, int(frame) * WALK_ROWS + gl_VertexID / textureSize(walk, 0).x), 0).xyz;
}
vec3 walkPosition() {
  float next = mod(floor(pose.x) + 1.0, WALK_FRAMES);
  return mix(walkAt(walkPositions, floor(pose.x)), walkAt(walkPositions, next), fract(pose.x));
}
/** The climb comes after the walk in the texture, and ends in it. */
vec3 climbAt(sampler2D walk, vec3 walking) {
  if (pose.z >= 1.0 || CLIMB_FRAMES == 0.0) return walking;
  float frame = pose.z * (CLIMB_FRAMES - 1.001);
  vec3 climbing = mix(walkAt(walk, WALK_FRAMES + floor(frame)), walkAt(walk, WALK_FRAMES + floor(frame) + 1.0), fract(frame));
  return mix(climbing, walking, smoothstep(0.86, 1.0, pose.z));
}`;

function animate(material: THREE.Material, walker: Walker): void {
  material.defines = { ...material.defines, WALK_ROWS: walker.rows, WALK_FRAMES: `${walker.frames}.0`, CLIMB_FRAMES: `${walker.climb}.0` };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.walkPositions = { value: walker.positions };
    shader.uniforms.walkNormals = { value: walker.normals };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${HEAD}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = climbAt(walkNormals, walkAt(walkNormals, floor(pose.x)));')
      .replace('#include <begin_vertex>', 'vec3 transformed = climbAt(walkPositions, walkPosition());\nvFade = pose.y;\nvLocal = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFade;\nvarying vec3 vLocal;')
      .replace(
        'void main() {',
        `void main() {
          vec3 cell = floor(vLocal * 14.0);
          if (fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453) < vFade) discard;`,
      );
  };
}

/** One draw call for all zombies of a kind, each at its own point of the walk. */
export class HordeMesh {
  readonly mesh: THREE.InstancedMesh;
  private readonly pose: THREE.InstancedBufferAttribute;
  private count = 0;

  constructor(readonly walker: Walker, private readonly capacity: number) {
    this.pose = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.pose.setUsage(THREE.DynamicDrawUsage);
    walker.geometry.setAttribute('pose', this.pose);
    const material = new THREE.MeshLambertMaterial({ map: walker.map });
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    animate(material, walker);
    animate(depth, walker);
    this.mesh = new THREE.InstancedMesh(walker.geometry, material, capacity);
    this.mesh.customDepthMaterial = depth;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    const { geometry } = walker;
    const full = geometry.drawRange.count;
    this.mesh.onBeforeShadow = () => geometry.setDrawRange(full, geometry.index!.count - full);
    this.mesh.onAfterShadow = () => geometry.setDrawRange(0, full);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
  }

  begin(): void {
    this.count = 0;
  }

  /** `cycle` counts walk cycles; only its fraction matters. `risen` is below 1 while it climbs out of a grave. */
  add(transform: THREE.Matrix4, tint: THREE.Color, cycle: number, fade: number, risen = 1): void {
    if (this.count >= this.capacity) return;
    this.mesh.setMatrixAt(this.count, transform);
    this.mesh.setColorAt(this.count, tint);
    this.pose.setXYZ(this.count, (cycle - Math.floor(cycle)) * (this.walker.frames - 0.001), fade, risen);
    this.count++;
  }

  end(): void {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.pose.needsUpdate = true;
  }
}
