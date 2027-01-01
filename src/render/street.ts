import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Block, State } from '../sim';
import { PROPS, type Assets, type PropKind } from './models';
import { addTuft, Batch, flat, grassGeometry, grassMaterial, growAround, randomFrom, type Scenery, type Surface } from './scenery';

/** Width of the sidewalks along the two sides of the avenue. */
const SIDEWALK = 8;
const LANE = 4;
/** The picture shows a row of buildings this wide and this tall. */
const FACADE = { width: 27, height: 13.5, depth: 12 };

const matrix = new THREE.Matrix4();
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

/** A jersey barrier: wide foot, narrow top. 1 m in every direction, lengthwise along Z. */
function barrierGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape([[-0.5, 0], [0.5, 0], [0.5, 0.12], [0.24, 0.45], [0.17, 1], [-0.17, 1], [-0.24, 0.45], [-0.5, 0.12]].map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.98, bevelEnabled: false }).translate(0, 0, -0.49);
}

/** A post with an arm reaching toward +Z. */
function lampGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    new THREE.CylinderGeometry(0.07, 0.11, 6.2, 8).translate(0, 3.1, 0),
    new THREE.CylinderGeometry(0.05, 0.05, 2.2, 6).rotateX(Math.PI / 2).translate(0, 6.15, 1.05),
    new THREE.BoxGeometry(0.28, 0.14, 0.7).translate(0, 6.1, 2.3),
  ]);
}

/** Turns the rules' plain obstacles into an abandoned avenue. The shapes keep the exact footprint of each obstacle. */
export class StreetBuilder {
  private readonly materials: Record<PropKind, THREE.Material>;
  private readonly asphalt: THREE.MeshPhongMaterial;
  private readonly sidewalk: THREE.MeshLambertMaterial;
  private readonly concrete: THREE.MeshLambertMaterial;
  private readonly facade: THREE.MeshLambertMaterial;
  private readonly roof = new THREE.MeshLambertMaterial({ color: 0x4b4843 });
  private readonly white: THREE.MeshLambertMaterial;
  private readonly yellow: THREE.MeshLambertMaterial;
  private readonly metal = new THREE.MeshLambertMaterial({ color: 0x3a3f42 });
  private readonly bulb = new THREE.MeshBasicMaterial({ color: 0xffd08a });
  private readonly grassMaterial = grassMaterial();
  private readonly barrier = barrierGeometry();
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
    this.concrete = new THREE.MeshLambertMaterial({ color: 0x8f8b82 });
    this.facade = new THREE.MeshLambertMaterial({ map: assets.facade });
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
  }

  build({ width, depth, goal, start }: State, blocks: Block[]): Scenery {
    const group = new THREE.Group();
    const lamps: THREE.Vector3[] = [];
    const side = width / 2;
    const end = depth / 2;
    const random = randomFrom(Math.round((goal.x + start.x + width) * 1000) + 90000);

    this.ground(group, width, depth);

    const props = Object.fromEntries(PROPS.map((k) => [k, new Batch(this.assets.props[k].geometry, this.materials[k])])) as Record<PropKind, Batch>;
    const barriers = new Batch(this.barrier, this.concrete);
    const surfaces = new Map(blocks.map((block) => [block, this.obstacle(block, props, barriers, random)]));
    // Barriers close the near end, where a building would hide the player.
    for (let x = -side + 1.5; x < side; x += 3) barriers.add(x, 0, end + 0.5, 0.9, 1.2, 2.9, Math.PI / 2);
    for (const batch of Object.values(props)) batch.addTo(group, true);
    barriers.addTo(group, true);

    this.buildings(group, width, depth);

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
        posts.add(way * (side - 0.15), 0, z, 1, 1, 1, yaw);
        bulbs.add(way * (side - 2.45), 6, z, 1, 1, 1, yaw);
        lamps.push(new THREE.Vector3(way * (side - 2.6), 5.6, z));
      }
    }
    posts.addTo(group, true);
    bulbs.addTo(group, false);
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
    add(mergeGeometries([-walk, walk].map((x) => flat(x, 0, SIDEWALK, depth, 0.015, 8))), this.sidewalk);
    const curb = side - SIDEWALK;
    add(mergeGeometries([-curb, curb].map((x) => flat(x, 0, 0.3, depth, 0.025, 8))), this.concrete);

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

  private buildings(group: THREE.Group, width: number, depth: number): void {
    const walls: THREE.BufferGeometry[] = [];
    const roofs: THREE.BufferGeometry[] = [];
    const { height, depth: thick } = FACADE;
    // Left, right and far end, all facing the avenue.
    for (const [yaw, size, away] of [[Math.PI / 2, depth, width / 2], [-Math.PI / 2, depth, width / 2], [0, width, depth / 2]]) {
      const repeat = Math.max(1, Math.round((size + 2) / FACADE.width));
      const place = (g: THREE.BufferGeometry) => g.applyMatrix4(matrix.makeRotationY(yaw).multiply(new THREE.Matrix4().makeTranslation(0, 0, -away)));
      const wall = new THREE.PlaneGeometry(size, height).translate(0, height / 2, 0);
      const uv = wall.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * repeat);
      walls.push(place(wall));
      // Slightly behind the wall, only to close the volume and cast its shadow.
      roofs.push(place(new THREE.BoxGeometry(size + thick * 2, height - 0.1, thick).translate(0, height / 2, -thick / 2 - 0.02)));
    }
    const wall = new THREE.Mesh(mergeGeometries(walls), this.facade);
    const roof = new THREE.Mesh(mergeGeometries(roofs), this.roof);
    roof.castShadow = true;
    group.add(wall, roof);
  }

  /** Picks what stands on an obstacle's footprint by its size, and says what it is made of. See sim/map.blood. */
  private obstacle(b: Block, props: Record<PropKind, Batch>, barriers: Batch, random: () => number): Surface {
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
        barriers.add(x, 0, z, 1, 1.25, (length / count) * 0.98, quarter);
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
    for (let i = 0; i < b.depth; i++) barriers.add(b.x, 0, b.z - b.depth / 2 + i + 0.5, 0.98, 1.2, b.width, Math.PI / 2);
    return 'concrete';
  }

  private carPaint(random: () => number): THREE.Color {
    const [h, s, l] = [[0.58, 0.1, 0.85], [0.02, 0.5, 0.62], [0.11, 0.45, 0.68], [0.4, 0.15, 0.6], [0.6, 0.35, 0.6]][Math.floor(random() * 5)];
    return color.setHSL(h, s, l);
  }
}
