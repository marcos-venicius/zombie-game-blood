import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Block, State } from '../sim';
import { Buildings } from './buildings';
import { PROPS, type Assets, type PropKind } from './models';
import { addTuft, Batch, flat, grassGeometry, grassMaterial, growAround, randomFrom, type Scenery, type Surface } from './scenery';

/** Width of the sidewalks along the two sides of the avenue. */
const SIDEWALK = 8;
const LANE = 4;
/** How far the avenue goes on beyond the barriers that close it. */
const BEYOND = 29;

const color = new THREE.Color();

/** Paint and dirt with worn patches: white where it stays, transparent where it is gone. */
function wornTexture(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 256, 256);
  const random = randomFrom(77);
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 900; i++) {
    c.globalAlpha = 0.25 + random() * 0.7;
    const r = 1 + random() ** 4 * 13;
    c.beginPath();
    c.ellipse(random() * 256, random() * 256, r, r * (0.3 + random() * 0.7), random() * 3, 0, 7);
    c.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** Half the width of a jersey barrier at each height, from the foot to the top. */
const PROFILE = [[0.47, 0], [0.5, 0.015], [0.5, 0.1], [0.48, 0.13], [0.37, 0.27], [0.25, 0.43], [0.215, 0.7], [0.185, 0.93], [0.15, 1]];
const PIECES = 15;

/**
 * A jersey barrier cast in concrete, long in use: chipped edges, dirt at the foot, slots for the water and for the
 * forklift, and two iron loops to lift it. 1 m in every direction, lengthwise along Z.
 */
function barrierGeometry(seed: number): THREE.BufferGeometry {
  const random = randomFrom(seed);
  // From the foot of one side, over the top, to the foot of the other.
  const outline = [...PROFILE.map(([x, y]) => [-x, y]), ...PROFILE.map(([x, y]) => [x, y]).reverse()];
  const chips = Array.from({ length: 9 }, () => {
    const side = random() < 0.5 ? -1 : 1;
    // Cars hit the top edge and the one over the foot.
    const [x, y] = random() < 0.65 ? [0.15 * side, 0.99] : [0.495 * side, 0.11];
    return { x, y, z: random() < 0.35 ? (random() < 0.5 ? -0.49 : 0.49) : random() - 0.5, size: 0.05 + random() * 0.1, deep: 0.03 + random() * 0.05 };
  });
  // Each one shows another part of the picture.
  const [aside, up] = [random(), random()];
  const points: number[] = [];
  const uvs: number[] = [];
  const shades: number[] = [];
  const index: number[] = [];
  const point = (x: number, y: number, z: number, u: number, v: number) => {
    let bite = 0;
    // Three times longer than wide once stretched, so a chip is narrower here.
    for (const c of chips) bite = Math.max(bite, (1 - Math.hypot(x - c.x, y - c.y, (z - c.z) * 2.6) / c.size) * c.deep);
    const wear = bite > 0 ? 1.25 : 1;
    const dirt = 0.5 + 0.5 * Math.min(1, y / 0.34);
    points.push(x * (1 - bite * 1.3), y - bite * (y > 0.5 ? 1 : 0.2), z);
    uvs.push(u + aside, v + up);
    shades.push(dirt * wear, dirt * wear * 0.985, dirt * wear * 0.95);
  };
  let along = 0;
  outline.forEach(([x, y], k) => {
    if (k) along += Math.hypot(x - outline[k - 1][0], y - outline[k - 1][1]);
    for (let i = 0; i <= PIECES; i++) {
      const t = i / PIECES;
      // The ends are narrower, where one barrier meets the next.
      const end = i === 0 || i === PIECES ? 0.95 : 1;
      point(x * end, y * (end === 1 ? 1 : 0.99), (t - 0.5) * 0.985, t * 1.3, along / 2);
    }
  });
  const line = PIECES + 1;
  for (let k = 0; k + 1 < outline.length; k++)
    for (let i = 0; i < PIECES; i++) {
      const [a, b] = [k * line + i, (k + 1) * line + i];
      index.push(a, a + 1, b + 1, a, b + 1, b);
    }
  // The two ends are fans around a point of their own.
  for (const i of [0, PIECES]) {
    const first = points.length / 3;
    const z = (i / PIECES - 0.5) * 0.985;
    outline.forEach(([x, y]) => point(x * 0.95, y * 0.99, z, x / 2, y / 2));
    for (let k = 1; k + 1 < outline.length; k++) index.push(first, ...(i === 0 ? [first + k, first + k + 1] : [first + k + 1, first + k]));
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  body.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  body.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  body.setIndex(index);
  const painted = (g: THREE.BufferGeometry, red: number, green: number, blue: number) => {
    const { count } = g.attributes.position;
    return g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [red, green, blue]).flat(), 3));
  };
  const slots = [-0.24, 0.24].map((z) => painted(new THREE.BoxGeometry(1.004, 0.075, 0.11).translate(0, 0.0375, z).toNonIndexed(), 0.07, 0.07, 0.07));
  const loops = [-0.27, 0.27].map((z) => painted(new THREE.TorusGeometry(0.05, 0.011, 5, 8, Math.PI).rotateY(Math.PI / 2).scale(1, 1, 0.5).translate(0, 0.995, z).toNonIndexed(), 0.5, 0.26, 0.14));
  return mergeGeometries([toCreasedNormals(body, 0.5), ...slots, ...loops]);
}

/** A street lamp: an iron foot with its door, a post in two sizes, and a curved arm reaching toward +Z. */
function lampGeometry(): THREE.BufferGeometry {
  const arm = new THREE.CatmullRomCurve3([[0, 5.55, 0], [0, 6.0, 0.16], [0, 6.24, 0.7], [0, 6.24, 1.4], [0, 6.18, 2.0]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const foot = [[0.24, 0], [0.24, 0.07], [0.19, 0.11], [0.175, 0.2], [0.16, 0.75], [0.19, 0.8], [0.19, 0.86], [0.115, 0.95], [0.09, 1.02]];
  const ring = (radius: number, height: number, y: number) => new THREE.CylinderGeometry(radius, radius, height, 12).translate(0, y, 0);
  return mergeGeometries([
    new THREE.LatheGeometry(foot.map(([x, y]) => new THREE.Vector2(x, y)), 12),
    new THREE.BoxGeometry(0.16, 0.34, 0.05).translate(0, 0.46, 0.165),
    new THREE.CylinderGeometry(0.07, 0.09, 2.8, 12).translate(0, 2.4, 0),
    ring(0.1, 0.09, 3.8),
    new THREE.CylinderGeometry(0.052, 0.066, 2.3, 12).translate(0, 4.95, 0),
    ring(0.085, 0.07, 5.5),
    new THREE.TubeGeometry(arm, 12, 0.036, 7),
    new THREE.CylinderGeometry(0.02, 0.02, 1.15, 5).rotateX(1.02).translate(0, 5.72, 0.48),
    // The head, narrower where it holds the arm.
    new THREE.CylinderGeometry(0.1, 0.19, 0.72, 10).rotateX(-Math.PI / 2).scale(1, 0.5, 1).translate(0, 6.16, 2.28),
  ]);
}

type PutBarrier = (x: number, z: number, width: number, height: number, length: number, yaw: number) => void;

/** Turns the rules' plain obstacles into an abandoned avenue. The shapes keep the exact footprint of each obstacle. */
export class StreetBuilder {
  private readonly materials: Record<PropKind, THREE.Material>;
  private readonly asphalt: THREE.MeshPhongMaterial;
  private readonly sidewalk: THREE.MeshLambertMaterial;
  private readonly concrete: THREE.MeshLambertMaterial;
  private readonly cast: THREE.MeshLambertMaterial;
  private readonly buildings: Buildings;
  private readonly white: THREE.MeshLambertMaterial;
  private readonly yellow: THREE.MeshLambertMaterial;
  private readonly metal: THREE.MeshLambertMaterial;
  private readonly bulb = new THREE.MeshBasicMaterial({ color: 0xffd08a });
  private readonly grassMaterial = grassMaterial();
  private readonly barrier = [11, 52, 97].map(barrierGeometry);
  private readonly grass = grassGeometry();
  private readonly lamp = lampGeometry();
  private readonly bulbShape = new THREE.BoxGeometry(0.22, 0.05, 0.55);

  constructor(private readonly assets: Assets) {
    this.materials = Object.fromEntries(
      PROPS.map((k) => [k, new THREE.MeshLambertMaterial({ map: assets.props[k].map })]),
    ) as unknown as Record<PropKind, THREE.Material>;
    this.asphalt = new THREE.MeshPhongMaterial({ map: assets.asphalt, shininess: 28 });
    // Large soft stains, so the eye doesn't catch the picture repeating.
    this.asphalt.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float stain = texture2D(map, vMapUv.yx * 0.13 + 0.37).g * 0.6 + texture2D(map, vMapUv * 0.041).g * 0.6;
        diffuseColor.rgb *= clamp(0.55 + stain * 1.5, 0.7, 1.3);`,
      );
    };
    this.sidewalk = new THREE.MeshLambertMaterial({ map: assets.sidewalk, color: 0xaaa69d });
    this.concrete = new THREE.MeshLambertMaterial({ map: assets.concrete });
    this.cast = new THREE.MeshLambertMaterial({ map: assets.concrete, bumpMap: assets.concrete, bumpScale: 1.2, vertexColors: true });
    this.metal = new THREE.MeshLambertMaterial({ map: assets.concrete, color: 0x5a5f5c });
    this.buildings = new Buildings(assets);
    const worn = wornTexture();
    const paint = (hex: number) => new THREE.MeshLambertMaterial({ color: hex, map: worn, transparent: true, opacity: 0.72, depthWrite: false });
    this.white = paint(0xd9d6cb);
    this.yellow = paint(0xc79a34);
  }

  /** At night the street is wet, and the lamps are on. */
  setNight(night: boolean): void {
    this.asphalt.specular.setHex(night ? 0x2c2c2c : 0x000000);
    this.asphalt.color.setHex(night ? 0x7d8590 : 0x8f8f90);
    this.bulb.color.setHex(night ? 0xffd08a : 0x8a8578);
    this.buildings.setNight(night);
  }

  build({ width, depth, goal, start }: State, blocks: Block[]): Scenery {
    const group = new THREE.Group();
    const lamps: THREE.Vector3[] = [];
    const side = width / 2;
    const end = depth / 2;
    const random = randomFrom(Math.round((goal.x + start.x + width) * 1000) + 90000);

    this.ground(group, width, depth);

    const props = Object.fromEntries(PROPS.map((k) => [k, new Batch(this.assets.props[k].geometry, this.materials[k])])) as Record<PropKind, Batch>;
    const shapes = this.barrier.map((shape) => new Batch(shape, this.cast));
    /** One of the barriers, either way around, a little lighter or darker. */
    const barriers: PutBarrier = (x, z, width, height, length, yaw) =>
      shapes[Math.floor(random() * shapes.length)].add(x, 0, z, width, height, length, yaw + (random() < 0.5 ? Math.PI : 0), color.setScalar(0.85 + random() * 0.3));
    const surfaces = new Map(blocks.map((block) => [block, this.obstacle(block, props, barriers, random)]));
    // Barriers close the near end, where a building would hide the player.
    for (let x = -side + 1.5; x < side; x += 3) barriers(x, end + 0.5, 0.9, 1.2, 2.9, Math.PI / 2);
    for (const batch of Object.values(props)) batch.addTo(group, true);
    for (const shape of shapes) shape.addTo(group, true);

    const grass = new Batch(this.grass, this.grassMaterial);
    growAround(grass, blocks, 5, random);
    for (let i = 0; i < width + depth; i++) {
      // Most of it follows the curbs.
      const curb = (side - SIDEWALK + (random() - 0.5) * 0.7) * (random() < 0.5 ? -1 : 1);
      addTuft(grass, random() < 0.6 ? curb : (random() - 0.5) * width, (random() - 0.5) * depth, random);
    }
    grass.addTo(group, false);

    const posts = new Batch(this.lamp, this.metal);
    const bulbs = new Batch(this.bulbShape, this.bulb);
    for (const way of [-1, 1]) {
      for (let z = -end + 8; z < end - 4; z += 16) {
        const yaw = (-way * Math.PI) / 2;
        posts.add(way * (side - 0.35), 0, z, 1, 1, 1, yaw);
        bulbs.add(way * (side - 2.65), 6.06, z, 1, 1, 1, yaw);
        lamps.push(new THREE.Vector3(way * (side - 2.6), 5.6, z));
      }
    }
    posts.addTo(group, true);
    bulbs.addTo(group, false);
    this.buildings.build(group, width, depth, lamps, random);
    return { group, lamps, surfaces };
  }

  private ground(group: THREE.Group, width: number, depth: number): void {
    const side = width / 2;
    const end = depth / 2;
    const add = (geometry: THREE.BufferGeometry, material: THREE.Material, order = 0) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.receiveShadow = true;
      mesh.renderOrder = order;
      group.add(mesh);
    };
    add(flat(0, 0, width + 60, depth + 60, 0, 11), this.asphalt);
    const walk = side - SIDEWALK / 2;
    add(mergeGeometries([-walk, walk].map((x) => flat(x + Math.sign(x) * 0.25, BEYOND / 2, SIDEWALK + 0.5, depth + BEYOND, 0.015, 8))), this.sidewalk);
    const curb = side - SIDEWALK;
    add(mergeGeometries([-curb, curb].map((x) => flat(x, BEYOND / 2, 0.3, depth + BEYOND, 0.025, 2))), this.concrete);

    const lines: THREE.BufferGeometry[] = [];
    const line = (x: number, z: number, w: number, d: number) => lines.push(flat(x, z, w, d, 0.02, 5));
    const crossings = [-depth / 4, depth / 4];
    const nearCrossing = (z: number) => crossings.some((c) => Math.abs(z - c) < 4.5);
    for (let x = LANE; x < curb - 1; x += LANE) {
      for (let z = -end + 1.5; z < end; z += 5) if (!nearCrossing(z)) for (const way of [-1, 1]) line(way * x, z, 0.16, 2.2);
    }
    for (const c of crossings) for (let x = -curb + 1; x < curb - 0.5; x += 1.3) line(x, c, 0.65, 4);
    add(mergeGeometries(lines), this.white, 1);

    const middle: THREE.BufferGeometry[] = [];
    let from = -end;
    for (const to of [...crossings, end]) {
      const stop = to === end ? end : to - 3;
      for (const x of [-0.16, 0.16]) middle.push(flat(x, (from + stop) / 2, 0.14, stop - from, 0.02, 5));
      from = to + 3;
    }
    add(mergeGeometries(middle), this.yellow, 1);
  }

  /** Picks what stands on an obstacle's footprint by its size, and says what it is made of. See sim/map.blood. */
  private obstacle(b: Block, props: Record<PropKind, Batch>, barriers: PutBarrier, random: () => number): Surface {
    const turned = b.width > b.depth;
    const length = Math.max(b.width, b.depth);
    const thin = Math.min(b.width, b.depth);
    const quarter = turned ? Math.PI / 2 : 0;
    const flip = random() < 0.5 ? Math.PI : 0;
    /** Places a copy by its offset along and across the obstacle. */
    const at = (along: number, across: number): [number, number] => (turned ? [b.x + along, b.z + across] : [b.x + across, b.z + along]);

    if (thin >= 5) {
      const rows = Math.round(thin / 2.5);
      const wide = thin / rows;
      for (let i = 0; i < rows; i++) {
        const [x, z] = at(0, (i + 0.5) * wide - thin / 2);
        color.setHSL([0.55, 0.02, 0.09, 0.33][Math.floor(random() * 4)], 0.35, 0.62 + random() * 0.2);
        props.container.add(x, 0, z, wide * 0.97, 2.7, length * (0.95 + random() * 0.05), quarter + flip, color);
      }
      return 'metal';
    }
    if (thin === 1) {
      const count = Math.round(length / 2.6);
      for (let i = 0; i < count; i++) {
        const [x, z] = at(((i + 0.5) * length) / count - length / 2, 0);
        barriers(x, z, 1, 1.25, (length / count) * 0.99, quarter);
      }
      return 'concrete';
    }
    if (length >= 5) {
      const [kind, height]: [PropKind, number] = length === 5 ? ['sedan', 1.5] : length <= 7 ? ['van', 2.4] : ['bus', 2.7];
      if (length === 10) {
        // Two cars, bumper to bumper.
        for (const along of [-2.5, 2.5]) {
          const [x, z] = at(along, 0);
          props.sedan.add(x, 0, z, 1.95, 1.5, 4.7, quarter + flip, this.carPaint(random));
        }
      } else props[kind].add(b.x, 0, b.z, 2.05, height, length, quarter + flip, kind === 'sedan' ? this.carPaint(random) : 0xffffff);
      return 'metal';
    }
    if (random() < 0.6) {
      color.setHSL(0, 0, 0.75 + random() * 0.25);
      props.dumpster.add(b.x, 0, b.z, b.depth, 1.6, b.width, Math.PI / 2 + flip, color);
      return 'metal';
    }
    for (let i = 0; i < b.depth; i++) barriers(b.x, b.z - b.depth / 2 + i + 0.5, 0.98, 1.2, b.width, Math.PI / 2);
    return 'concrete';
  }

  private carPaint(random: () => number): THREE.Color {
    const [h, s, l] = [[0.58, 0.1, 0.85], [0.02, 0.5, 0.62], [0.11, 0.45, 0.68], [0.4, 0.15, 0.6], [0.6, 0.35, 0.6]][Math.floor(random() * 5)];
    return color.setHSL(h, s, l);
  }
}
