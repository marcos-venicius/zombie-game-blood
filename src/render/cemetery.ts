import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Block, Grave, State } from '../sim';
import { createMist, type Glow } from './glow';
import { EARTH, GROUND, moundMatrix } from './graves';
import { STONES, type Assets, type StoneKind } from './models';
import { addTuft, Batch, flat, grassGeometry, grassMaterial, growAround, randomFrom, type Scenery, type Surface } from './scenery';

/** How far the ground goes past the walls, and how large its pictures are, in meters. */
const BEYOND = 30;
const SOIL_METERS = 9;
/** Pixels per meter of the drawing that says where the paths and the bare earth are. Few, so their edges are soft. */
const PATH_PIXELS = 2;
/** Shorter than this is a row of headstones; taller, a wall. See HEADSTONE and CAR in sim/map.blood. */
const ROW_HEIGHT = 1.5;

const color = new THREE.Color();

/** Loose earth over a grave: 1 m wide, 1 m tall at most and 1 m long, along Z. */
function moundGeometry(): THREE.BufferGeometry {
  const random = randomFrom(31);
  const g = new THREE.PlaneGeometry(1, 1, 9, 16).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i) * 2, p.getZ(i) * 2];
    // A rounded outline that goes under the ground, so its border is where the earth ends and not where the plane does.
    const away = (Math.abs(x) ** 2.6 + Math.abs(z) ** 4) ** 0.5;
    p.setXYZ(i, p.getX(i) + (random() - 0.5) * 0.05, (1 - away) * (0.75 + random() * 0.35) * (away < 0.95 ? 1 : 0.4) - 0.06 * random(), p.getZ(i) + (random() - 0.5) * 0.03);
    g.attributes.uv.setXY(i, p.getX(i) * 0.35, p.getZ(i) * 0.7);
  }
  g.computeVertexNormals();
  return g;
}

const earthMaterial = ({ gravel }: Assets) => new THREE.MeshLambertMaterial({ map: gravel, color: EARTH });

/** A lantern on an iron post. */
function postGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.CylinderGeometry(0.16, 0.2, 0.3, 8).translate(0, 0.15, 0),
    new THREE.CylinderGeometry(0.045, 0.07, 3, 8).translate(0, 1.7, 0),
    new THREE.CylinderGeometry(0.17, 0.1, 0.08, 6).translate(0, 3.2, 0),
    new THREE.CylinderGeometry(0.03, 0.24, 0.22, 6).translate(0, 3.74, 0),
  ]);
}

/** 1 m of iron railing along Z, 1 m tall, with pointed bars. */
function railingGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [0.2, 0.78].map((y) => new THREE.BoxGeometry(0.05, 0.06, 1).translate(0, y, 0));
  for (let i = 0; i < 5; i++) {
    const z = (i + 0.5) / 5 - 0.5;
    parts.push(new THREE.BoxGeometry(0.035, 0.92, 0.035).translate(0, 0.46, z), new THREE.ConeGeometry(0.045, 0.14, 4).translate(0, 0.98, z));
  }
  return mergeGeometries(parts);
}

/** Where the walls of the mausoleum's model end, as a share of its height. Its own roof is too round for stone. */
const EAVES = 0.76;

/** Two stone slabs leaning on each other, over a mausoleum of 1 m in every direction. */
function roofGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape([[-0.53, EAVES], [0.53, EAVES], [0.53, EAVES + 0.05], [0, 1.07], [-0.53, EAVES + 0.05]].map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: 1.04, bevelEnabled: false }).translate(0, 0, -0.52);
  const { position: p, normal: n, uv } = g.attributes;
  // Seen from above, with the joints between the slabs across the slope.
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) * 0.55, n.getY(i) > 0.1 ? p.getZ(i) * 0.8 : p.getY(i) * 0.6);
  return g;
}

/** Turns the rules' plain obstacles into an old cemetery. The shapes keep the exact footprint of each obstacle. */
export class CemeteryBuilder {
  private readonly materials: Record<StoneKind, THREE.Material>;
  private readonly ground: THREE.MeshLambertMaterial;
  private readonly earth: THREE.Material;
  private readonly iron = new THREE.MeshLambertMaterial({ color: 0x3b2f29 });
  private readonly plinth = new THREE.MeshLambertMaterial({ color: 0x7f7b70 });
  private readonly bulb = new THREE.MeshBasicMaterial();
  private readonly wax = new THREE.MeshLambertMaterial({ color: 0xcfc4a6 });
  private readonly grassMaterial = grassMaterial();
  private readonly mound = moundGeometry();
  private readonly grass = grassGeometry();
  private readonly post = postGeometry();
  private readonly lantern = new THREE.CylinderGeometry(0.15, 0.11, 0.38, 6);
  private readonly railing = railingGeometry();
  private readonly roof = roofGeometry();
  private readonly slab: THREE.Material;
  private readonly box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  private readonly candle = new THREE.CylinderGeometry(0.05, 0.06, 0.16, 6).translate(0, 0.08, 0);
  private readonly candleFlame = new THREE.ConeGeometry(0.045, 0.16, 5).translate(0, 0.25, 0);
  private readonly paths = { value: null as THREE.Texture | null };
  private readonly size = { value: new THREE.Vector2(1, 1) };
  private night = false;

  constructor(private readonly assets: Assets) {
    const { stones, soil, gravel } = assets;
    this.materials = Object.fromEntries(STONES.map((k) => [k, new THREE.MeshLambertMaterial({ map: stones[k].map })])) as unknown as Record<StoneKind, THREE.Material>;
    this.earth = earthMaterial(assets);
    this.slab = new THREE.MeshLambertMaterial({ map: assets.sidewalk, color: 0x9c9da0 });
    this.ground = new THREE.MeshLambertMaterial({ map: soil, stencilWrite: true, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc });
    this.ground.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { gravel: { value: gravel }, paths: this.paths, size: this.size });
      shader.fragmentShader = `uniform sampler2D gravel;\nuniform sampler2D paths;\nuniform vec2 size;\n${shader.fragmentShader}`.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec2 ground = vMapUv * ${SOIL_METERS.toFixed(1)};
        vec4 path = texture2D(paths, ground / size + 0.5);
        // Large soft stains, so the eye doesn't catch the picture repeating.
        float far = texture2D(map, vMapUv.yx * 0.13 + 0.37).g * 0.6 + texture2D(map, vMapUv * 0.041).g * 0.6;
        float ragged = texture2D(gravel, ground * 0.05).g + texture2D(map, ground * 0.021).g - 0.9;
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))), diffuseColor.rgb, 0.62);
        diffuseColor.rgb *= clamp(0.35 + far * 1.5, 0.65, 1.3);
        vec3 stones = texture2D(gravel, ground / 6.0).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, stones * clamp(0.6 + far, 0.8, 1.2), smoothstep(0.3, 0.75, path.r + ragged * 0.9) * 0.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, stones * vec3(0.5, 0.46, 0.41), smoothstep(0.2, 0.7, path.g + ragged * 0.7) * 0.85);`,
      );
    };
  }

  setNight(night: boolean): void {
    this.night = night;
    this.ground.color.setHex(night ? 0xa9adb5 : 0xc2c5bb);
    this.bulb.color.setHex(night ? 0xffc27a : 0x6f695c);
  }

  build({ width, depth, goal, start }: State, blocks: Block[], graves: Grave[]): Scenery {
    const group = new THREE.Group();
    const random = randomFrom(Math.round((goal.x + start.x + width) * 1000) + 90000);

    this.size.value.set(width + BEYOND * 2, depth + BEYOND * 2);
    const ground = new THREE.Mesh(flat(0, 0, width + BEYOND * 2, depth + BEYOND * 2, 0, SOIL_METERS), this.ground);
    ground.receiveShadow = true;
    ground.renderOrder = GROUND;
    group.add(ground);
    this.paths.value?.dispose();
    this.paths.value = this.drawPaths(width, depth, start, goal, blocks, graves, random);

    const stones = Object.fromEntries(STONES.map((k) => [k, new Batch(this.assets.stones[k].geometry, this.materials[k])])) as Record<StoneKind, Batch>;
    const roofs = new Batch(this.roof, this.slab);
    const plinths = new Batch(this.box, this.plinth);
    const candles = new Batch(this.candle, this.wax);
    const candleFlames = new Batch(this.candleFlame, this.bulb);
    const light = (x: number, y: number, z: number) => {
      const s = 0.8 + random() * 0.7;
      candles.add(x, y, z, 1.1, s, 1.1, 0);
      if (this.night) candleFlames.add(x, y + 0.16 * (s - 1), z, 1, 1, 1, 0);
    };
    const surfaces = new Map<Block, Surface>();
    for (const block of blocks) {
      this.obstacle(block, stones, roofs, plinths, light, random);
      surfaces.set(block, 'concrete');
    }
    const railings = new Batch(this.railing, this.iron);
    this.walls(width, depth, stones, railings, random);
    this.outside(width, depth, stones, roofs, random);
    for (const batch of Object.values(stones)) batch.addTo(group, true);
    for (const batch of [roofs, plinths, railings, candles]) batch.addTo(group, true);
    candleFlames.addTo(group, false);

    const grass = new Batch(this.grass, this.grassMaterial);
    growAround(grass, blocks, 6, random);
    for (let i = 0; i < (width * depth) / 11; i++) {
      const [x, z] = [(random() - 0.5) * (width + 8), (random() - 0.5) * (depth + 8)];
      // Nothing grows on the earth that the dead move.
      if (!graves.some((g) => Math.hypot(g.x - x, g.z - z) < 2)) addTuft(grass, x, z, random);
    }
    grass.addTo(group, false);

    const posts = new Batch(this.post, this.iron);
    const lanterns = new Batch(this.lantern, this.bulb);
    const lamps: THREE.Vector3[] = [];
    for (const way of [-1, 1]) {
      for (let z = 8 - depth / 2; z < depth / 2 - 4; z += 16) {
        const x = way * (width / 2 - 0.2);
        posts.add(x, 0, z, 1, 1, 1, 0);
        lanterns.add(x, 3.44, z, 1, 1, 1, 0);
        // Higher than the lantern, so the ground under it isn't burnt white.
        lamps.push(new THREE.Vector3(x - way * 1.2, 5, z));
      }
    }
    posts.addTo(group, true);
    lanterns.addTo(group, false);

    const mounds = new THREE.InstancedMesh(this.mound, this.earth, Math.max(1, graves.length));
    mounds.count = graves.length;
    graves.forEach((g, i) => mounds.setMatrixAt(i, moundMatrix(g, 1)));
    mounds.receiveShadow = mounds.castShadow = true;
    mounds.frustumCulled = false;
    group.add(mounds);

    if (this.night) {
      const mist: Glow = createMist(width + 24, depth + 24);
      mist.position.y = 0.55;
      group.add(mist);
    }
    return { group, lamps, surfaces, mounds };
  }

  /** Picks what stands on an obstacle's footprint by its size. */
  private obstacle(b: Block, stones: Record<StoneKind, Batch>, roofs: Batch, plinths: Batch, light: (x: number, y: number, z: number) => void, random: () => number): void {
    const turned = b.width > b.depth;
    const length = Math.max(b.width, b.depth);
    const thin = Math.min(b.width, b.depth);
    const quarter = turned ? Math.PI / 2 : 0;
    /** Places a copy by its offset along and across the obstacle. */
    const at = (along: number, across: number): [number, number] => (turned ? [b.x + along, b.z + across] : [b.x + across, b.z + along]);
    const shade = (low: number) => color.setHSL(0.11, 0.06, low + random() * (1 - low));

    if (thin >= 5) {
      // The doors look at the near end. Side by side when there is width for two.
      const count = b.width >= 7 ? 2 : 1;
      const wide = b.width / count;
      for (let i = 0; i < count; i++) this.mausoleum(stones, roofs, b.x + (i + 0.5) * wide - b.width / 2, b.z, wide * 0.93, 3.3 + random() * 0.6, b.depth * 0.95, random);
      return;
    }
    if (thin === 1 && b.height < ROW_HEIGHT) {
      // Shoulder to shoulder, because no bullet goes through.
      const count = Math.round(length / 1.05);
      for (let i = 0; i < count; i++) {
        const [x, z] = at(((i + 0.5) * length) / count - length / 2, (random() - 0.5) * 0.24);
        const cross = random() < 0.22;
        // The pictures of the stones are wide along Z and look along X.
        stones[cross ? 'cross' : 'headstone'].add(x, -0.06, z, cross ? 0.5 : 0.36 + random() * 0.14, cross ? 1.55 + random() * 0.3 : 0.95 + random() * 0.55, 0.84 + random() * 0.16, quarter + (random() - 0.5) * 0.16, shade(0.7), (random() - 0.5) * 0.12, (random() - 0.5) * 0.2);
        if (random() < 0.1) light(...([x + (turned ? 0 : 0.55), 0, z + (turned ? 0.55 : 0)] as const));
      }
      return;
    }
    if (thin === 1) {
      const count = Math.max(2, Math.round(length / 2.8));
      for (let i = 0; i < count; i++) {
        const [x, z] = at(((i + 0.5) * length) / count - length / 2, 0);
        // Fallen at the ends.
        const height = (i === 0 || i === count - 1 ? 0.75 : 1.15) + random() * 0.4;
        stones.stonewall.add(x, -0.05, z, 0.95, height, length / count + 0.08, quarter + (random() < 0.5 ? Math.PI : 0), shade(0.75));
      }
      return;
    }
    if (length >= 5 || length !== thin) {
      // Tombs, each across the obstacle when there are several.
      const count = length >= 5 ? Math.round(length / 1.45) : 1;
      for (let i = 0; i < count; i++) {
        const [x, z] = at(((i + 0.5) * length) / count - length / 2, 0);
        const height = 0.75 + random() * 0.35;
        if (count > 1) stones.tomb.add(x, 0, z, (length / count) * 0.9, height, 1.96, quarter + Math.PI / 2, shade(0.72));
        else stones.tomb.add(x, 0, z, 1.75, height + 0.15, 2.85, quarter, shade(0.72));
        if (random() < 0.4) for (let n = 0; n < 3; n++) light(x + (random() - 0.5) * 0.7, height + (count > 1 ? -0.03 : 0.12), z + (random() - 0.5) * 0.7);
      }
      return;
    }
    if (length === 3) {
      const { size } = this.assets.stones.angel;
      plinths.add(b.x, 0, b.z, 2.9, 0.22, 2.9, 0);
      plinths.add(b.x, 0.22, b.z, 2.3, 0.22, 2.3, 0);
      const tall = 4;
      stones.angel.add(b.x, 0.44, b.z, (size.x / size.y) * tall, tall, (size.z / size.y) * tall, this.facing.angel, shade(0.85));
      for (let n = 0; n < 5; n++) light(b.x + (random() - 0.5) * 2, 0.44, b.z + 0.95 + random() * 0.15);
      return;
    }
    this.tree(stones, b.x, b.z, 4 + random() * 0.9, random);
  }

  private mausoleum(stones: Record<StoneKind, Batch>, roofs: Batch, x: number, z: number, width: number, height: number, depth: number, random: () => number): void {
    const light = 0.78 + random() * 0.22;
    stones.mausoleum.add(x, 0, z, width, height, depth, 0, color.setHSL(0.11, 0.06, light));
    roofs.add(x, 0, z, width, height, depth, 0, color.setHSL(0.11, 0.04, light * 0.9));
  }

  /** Which way each model has to be turned for its front to look at the near end. */
  private readonly facing = { angel: 0 };

  private tree(stones: Record<StoneKind, Batch>, x: number, z: number, tall: number, random: () => number): void {
    const { size } = this.assets.stones.deadtree;
    stones.deadtree.add(x, -0.08, z, (size.x / size.y) * tall, tall, (size.z / size.y) * tall, random() * 7, color.setScalar(0.75 + random() * 0.25), (random() - 0.5) * 0.1, (random() - 0.5) * 0.1);
  }

  /** The wall around the cemetery, with an iron railing on it. Lower at the near end, where it would hide the player. */
  private walls(width: number, depth: number, stones: Record<StoneKind, Batch>, railings: Batch, random: () => number): void {
    for (const [yaw, size, away, height] of [[Math.PI / 2, depth, width / 2, 1.3], [-Math.PI / 2, depth, width / 2, 1.3], [0, width, depth / 2, 1.3], [Math.PI, width, depth / 2, 0.75]]) {
      const count = Math.round((size + 2) / 3);
      const long = (size + 2) / count;
      for (let i = 0; i < count; i++) {
        const along = (i + 0.5) * long - size / 2 - 1;
        const out = away + 0.55;
        const x = -Math.sin(yaw) * out + Math.cos(yaw) * along;
        const z = -Math.cos(yaw) * out - Math.sin(yaw) * along;
        const broken = random() < 0.16;
        stones.stonewall.add(x, -0.05, z, 0.9, broken ? height * (0.5 + random() * 0.2) : height, long + 0.05, yaw + Math.PI / 2, color.setHSL(0.11, 0.06, 0.78 + random() * 0.2));
        if (!broken) railings.add(x, height - 0.12, z, 1, height * 0.72, long, yaw + Math.PI / 2, 0xffffff, 0, (random() - 0.5) * 0.06);
      }
    }
  }

  /** More of the cemetery past the walls, out of reach. */
  private outside(width: number, depth: number, stones: Record<StoneKind, Batch>, roofs: Batch, random: () => number): void {
    const [side, end] = [width / 2, depth / 2];
    const spot = (out: number, along: number, way: number): [number, number] => (way === 0 ? [along * (width + 20), -end - out] : [way * (side + out), along * depth]);
    for (let i = 0; i < (width + depth * 2) / 3.2; i++) {
      const way = [-1, 0, 1][Math.floor(random() * 3)];
      const [x, z] = spot(3.5 + random() * 15, random() - 0.5, way);
      const roll = random();
      if (roll < 0.34) this.tree(stones, x, z, 4 + random() * 2.2, random);
      else if (roll < 0.42) this.mausoleum(stones, roofs, x, z, 4.4, 3.5, 5.4, random);
      else if (roll < 0.55) stones.tomb.add(x, 0, z, 1.4, 0.9, 2.6, random() * 0.2, color.setScalar(0.85));
      else {
        for (let n = 0; n < 4; n++) stones.headstone.add(x + n * 1.8, -0.06, z, 0.42, 1 + random() * 0.5, 0.9, Math.PI / 2 + (random() - 0.5) * 0.2, color.setScalar(0.75 + random() * 0.2), (random() - 0.5) * 0.14, (random() - 0.5) * 0.2);
      }
    }
  }

  /** Red is how much gravel there is, and green how much bare earth. */
  private drawPaths(width: number, depth: number, start: { x: number; z: number }, goal: { x: number; z: number }, blocks: Block[], graves: Grave[], random: () => number): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = (width + BEYOND * 2) * PATH_PIXELS;
    canvas.height = (depth + BEYOND * 2) * PATH_PIXELS;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#000';
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.globalCompositeOperation = 'lighter';
    const spot = (x: number, z: number, radius: number, red: number, green: number) => {
      const [px, py, r] = [(x + width / 2 + BEYOND) * PATH_PIXELS, (z + depth / 2 + BEYOND) * PATH_PIXELS, radius * PATH_PIXELS];
      const fade = c.createRadialGradient(px, py, 0, px, py, r);
      fade.addColorStop(0, `rgba(${red},${green},0,1)`);
      fade.addColorStop(0.45, `rgba(${red},${green},0,0.75)`);
      fade.addColorStop(1, `rgba(${red},${green},0,0)`);
      c.fillStyle = fade;
      c.fillRect(px - r, py - r, r * 2, r * 2);
    };
    const reach = findWays(width, depth, blocks, random);
    const middle = (random() - 0.5) * depth * 0.4;
    const ways = [reach(start, goal), reach({ x: -width / 2 + 2, z: middle }, { x: width / 2 - 2, z: middle + (random() - 0.5) * 20 })];
    for (const way of ways) for (const { x, z } of way) spot(x + (random() - 0.5) * 0.8, z + (random() - 0.5) * 0.8, 2 + random() * 0.9, 150, 0);
    for (const b of blocks) {
      // Around the statue the ground is worn on all sides.
      if (b.width === 3 && b.depth === 3) for (let i = 0; i < 26; i++) spot(b.x + (random() - 0.5) * 8, b.z + (random() - 0.5) * 8, 2.4, 110, 0);
      for (let i = 0; i < b.width + b.depth; i++) spot(b.x + (random() - 0.5) * (b.width + 0.6), b.z + (random() - 0.5) * (b.depth + 0.6), 1.2, 0, 90);
    }
    for (const g of graves) for (const along of [-0.9, -0.3, 0.3, 0.9]) spot(g.x + g.dx * along + (random() - 0.5) * 0.5, g.z + g.dz * along + (random() - 0.5) * 0.5, 1.3, 0, 130);
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  }
}

/** Finds winding ways over the map that keep away from the obstacles. */
function findWays(width: number, depth: number, blocks: Block[], random: () => number) {
  const [cols, rows] = [Math.round(width), Math.round(depth)];
  const price = Float32Array.from({ length: cols * rows }, () => 1 + random() * 2.5);
  // And from the walls.
  for (let i = 0; i < price.length; i++) {
    const edge = Math.min(i % cols, cols - 1 - (i % cols), Math.floor(i / cols), rows - 1 - Math.floor(i / cols));
    if (edge < 7) price[i] += (7 - edge) * 1.5;
  }
  for (const b of blocks) {
    for (let r = Math.floor(b.z - b.depth / 2 + depth / 2) - 2; r < b.z + b.depth / 2 + depth / 2 + 2; r++) {
      for (let c = Math.floor(b.x - b.width / 2 + width / 2) - 2; c < b.x + b.width / 2 + width / 2 + 2; c++) if (r >= 0 && c >= 0 && r < rows && c < cols) price[r * cols + c] += 6;
    }
  }
  const cell = (p: { x: number; z: number }) =>
    THREE.MathUtils.clamp(Math.floor(p.z + depth / 2), 0, rows - 1) * cols + THREE.MathUtils.clamp(Math.floor(p.x + width / 2), 0, cols - 1);
  return (from: { x: number; z: number }, to: { x: number; z: number }): { x: number; z: number }[] => {
    const cost = new Float32Array(cols * rows).fill(Infinity);
    const back = new Int32Array(cols * rows).fill(-1);
    const end = cell(to);
    // Cells to visit, by their cost in whole numbers.
    const queue: number[][] = [[cell(from)]];
    cost[cell(from)] = 0;
    for (let level = 0; level < queue.length; level++) {
      for (const at of queue[level] ?? []) {
        if (Math.floor(cost[at]) !== level) continue;
        const col = at % cols;
        for (const [next, ok] of [[at - 1, col > 0], [at + 1, col < cols - 1], [at - cols, at >= cols], [at + cols, at < cols * (rows - 1)]] as const) {
          if (!ok || cost[at] + price[next] >= cost[next]) continue;
          cost[next] = cost[at] + price[next];
          back[next] = at;
          (queue[Math.floor(cost[next])] ??= []).push(next);
        }
      }
    }
    const way: { x: number; z: number }[] = [];
    for (let at = end; at !== -1; at = back[at]) way.push({ x: (at % cols) + 0.5 - width / 2, z: Math.floor(at / cols) + 0.5 - depth / 2 });
    return way;
  };
}
