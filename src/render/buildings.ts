import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Assets } from './models';
import { Batch } from './scenery';

/** The picture of the facades has four buildings side by side. It is measured in its own pixels, from the top left. */
const PICTURE = { width: 2048, height: 1024 };
const METERS = 13.5 / PICTURE.height;
const HEIGHT = 13.5;
/** How far the buildings go back from the street. */
const DEEP = 12;
/** The volume behind a facade starts behind its deepest window. */
const BEHIND = 0.45;
/** Meters of wall in the picture of the bricks. */
const BRICKS = 6;
/** How many buildings go on beyond the barriers that close the near end, and close the avenue after them. */
const BEYOND = 4;

/** Left, top, right and bottom in the picture, and how far it stands out of the wall, in meters. Later ones win. */
type Part = [left: number, top: number, right: number, bottom: number, out: number];
/** A row of equal parts: where each one is, from left to right, and what they share. */
const row = (spans: [number, number][], top: number, bottom: number, out: number): Part[] => spans.map(([l, r]) => [l, top, r, bottom, out]);
const shift = (by: number, parts: Part[]): Part[] => parts.map(([l, t, r, b, out]) => [l + by, t, r + by, b, out]);

const WALL = -0.1;
const GLASS = -0.34;
// Nothing on the ground floor stands out, because that is as far as the soldier can go.
const SHUTTER = -0.24;

/** The heavy cornice of the two stone buildings. */
const STONE_TOP: Part[] = [
  ...row([[0, 45], [162, 196], [318, 352], [470, 512]], 0, 55, 0.02),
  [0, 92, 512, 160, 0.02],
  [0, 148, 512, 160, 0.1],
  [0, 78, 512, 92, 0.2],
  ...row([[60, 75], [117, 133], [214, 228], [247, 261], [283, 300], [364, 378], [400, 414], [433, 447]], 78, 94, 0.36),
  ...row([[0, 15], [25, 41], [170, 190], [321, 340], [470, 486], [495, 512]], 78, 155, 0.3),
  [0, 55, 512, 78, 0.44],
];
/** And the one of the two brick buildings, between 512 and 1024. */
const BRICK_TOP: Part[] = [
  [512, 50, 1024, 104, 0.02],
  [512, 112, 548, 680, 0],
  [988, 112, 1024, 680, 0],
  [512, 25, 1024, 50, 0.16],
  ...row([[570, 586], [607, 623], [644, 660], [721, 737], [758, 774], [796, 812], [876, 892], [913, 929], [951, 967]], 25, 44, 0.34),
  ...row([[518, 546], [681, 700], [835, 855], [990, 1018]], 25, 110, 0.3),
  [512, 0, 1024, 25, 0.42],
];

const PARTS: { from: number; to: number; parts: Part[]; brick?: boolean; windows: Part[] }[] = [
  {
    from: 0,
    to: 512,
    parts: [
      ...STONE_TOP,
      [0, 160, 42, 678, 0],
      [470, 160, 512, 678, 0],
      ...row([[0, 46], [463, 512]], 160, 190, 0.1),
      ...row([[50, 177], [192, 320], [338, 464]], 192, 372, -0.02),
      ...row([[50, 177], [192, 320], [338, 464]], 457, 645, -0.02),
      ...row([[65, 160], [206, 304], [351, 449]], 208, 368, GLASS),
      ...row([[65, 160], [206, 304], [351, 449]], 470, 642, GLASS),
      ...row([[104, 123], [245, 267], [390, 410]], 182, 207, 0.06),
      ...row([[44, 180], [188, 324], [331, 467]], 372, 382, 0.14),
      [40, 427, 470, 437, 0.08],
      ...row([[180, 194], [316, 330]], 440, 495, 0.14),
      [168, 426, 340, 440, 0.22],
      [44, 652, 466, 678, 0],
      [44, 645, 466, 652, 0.12],
      [0, 698, 512, 742, 0],
      [0, 678, 512, 698, 0.2],
      [42, 742, 470, 1024, -0.08],
      ...row([[0, 42], [470, 512]], 742, 1024, 0),
      ...row([[50, 170], [195, 317], [343, 462]], 750, 800, -0.28),
      [50, 840, 172, 980, SHUTTER],
      [340, 840, 466, 980, SHUTTER],
      [190, 840, 322, 1024, -0.4],
      ...row([[42, 178], [184, 326], [333, 470]], 806, 836, 0),
    ],
    windows: row([[206, 304]], 208, 368, GLASS),
  },
  {
    from: 512,
    to: 1024,
    brick: true,
    parts: [
      ...BRICK_TOP,
      ...row([[568, 674], [714, 820], [861, 967]], 183, 205, 0.02),
      ...row([[568, 674], [714, 820], [861, 967]], 455, 478, 0.02),
      ...row([[605, 632], [751, 779], [897, 925]], 171, 205, 0.06),
      ...row([[605, 632], [751, 779], [897, 925]], 443, 478, 0.06),
      ...row([[582, 659], [728, 806], [875, 952]], 205, 368, GLASS),
      ...row([[582, 659], [728, 806], [875, 952]], 478, 641, GLASS),
      ...row([[572, 670], [719, 817], [866, 962]], 370, 380, 0.12),
      ...row([[572, 670], [719, 817], [866, 962]], 641, 651, 0.12),
      [512, 698, 1024, 742, 0],
      [512, 678, 1024, 698, 0.2],
      ...row([[512, 546], [990, 1024]], 665, 742, 0.24),
      [546, 742, 990, 1024, -0.1],
      ...row([[512, 546], [990, 1024]], 742, 1024, 0),
      [548, 746, 798, 806, -0.16],
      [553, 838, 792, 1024, SHUTTER],
      [548, 806, 798, 836, 0],
      ...row([[808, 882], [898, 980]], 750, 798, -0.22),
      [808, 818, 882, 856, -0.22],
      [808, 866, 884, 1024, -0.32],
      [896, 818, 982, 970, -0.26],
    ],
    windows: [...row([[582, 659]], 205, 368, GLASS), ...row([[728, 806]], 478, 641, GLASS)],
  },
  {
    from: 1026,
    to: 1538,
    parts: shift(1024, [
      ...STONE_TOP.map(([l, t, r, b, out]): Part => [l, t, r === 512 ? 514 : r, b, out]),
      [0, 160, 40, 678, 0],
      [474, 160, 514, 678, 0],
      ...row([[0, 44], [466, 514]], 160, 190, 0.1),
      ...[0, 268].flatMap((down): Part[] => [
        ...row([[44, 168], [194, 319], [346, 470]], 198 + down, 235 + down, -0.03),
        ...row([[58, 152], [208, 302], [360, 454]], 188 + down, 200 + down, -0.03),
        // The arches, in steps.
        ...row([[62, 148], [212, 300], [362, 448]], 218 + down, (down ? 368 : 360) + down, GLASS),
        ...row([[68, 142], [218, 294], [368, 442]], 210 + down, 218 + down, GLASS),
        ...row([[82, 128], [232, 280], [382, 428]], 205 + down, 210 + down, GLASS),
        ...row([[94, 116], [245, 267], [396, 418]], 177 + down, 203 + down, 0.06),
        ...row([[38, 58], [152, 208], [302, 360], [452, 474]], 235 + down, 251 + down, 0.04),
      ]),
      [0, 360, 514, 370, 0.1],
      [0, 398, 514, 412, 0.18],
      [0, 642, 514, 652, 0.08],
      [34, 698, 478, 742, 0],
      [0, 684, 514, 698, 0.2],
      ...row([[0, 34], [478, 514]], 676, 742, 0.24),
      [34, 742, 478, 1024, -0.08],
      ...row([[0, 34], [478, 514]], 742, 1024, 0),
      ...row([[38, 170], [188, 322], [342, 476]], 750, 798, -0.22),
      ...row([[40, 168], [346, 474]], 838, 980, SHUTTER),
      [190, 838, 322, 1024, SHUTTER],
      ...row([[34, 172], [185, 327], [340, 478]], 806, 834, 0),
    ]),
    windows: shift(1024, [...row([[212, 300]], 218, 360, GLASS), ...row([[212, 300]], 486, 636, GLASS)]),
  },
  {
    from: 1538,
    to: 2048,
    brick: true,
    parts: shift(1024, [
      ...BRICK_TOP,
      [548, 130, 988, 142, 0.02],
      [548, 219, 988, 231, -0.06],
      [548, 490, 988, 501, -0.06],
      ...row([[566, 675], [713, 823], [861, 971]], 186, 218, 0),
      ...row([[566, 675], [713, 823], [861, 971]], 458, 490, 0),
      ...row([[557, 684], [704, 833], [852, 980]], 172, 186, 0.16),
      ...row([[557, 684], [704, 833], [852, 980]], 444, 458, 0.16),
      ...row([[579, 662], [726, 809], [873, 955]], 203, 368, GLASS),
      ...row([[579, 662], [726, 809], [873, 955]], 474, 641, GLASS),
      ...row([[572, 670], [719, 817], [866, 965]], 370, 380, 0.12),
      ...row([[572, 670], [719, 817], [866, 965]], 641, 652, 0.12),
      [512, 698, 1024, 742, 0],
      [512, 678, 1024, 698, 0.2],
      [548, 742, 988, 1024, -0.08],
      ...row([[512, 548], [988, 1024]], 742, 1024, 0),
      ...row([[554, 678], [704, 832], [860, 976]], 750, 798, -0.24),
      ...row([[550, 682], [700, 836], [855, 988]], 838, 1024, SHUTTER),
      ...row([[546, 686], [697, 840], [851, 992]], 806, 834, 0),
    ]),
    windows: shift(1024, row([[873, 955]], 474, 641, GLASS)),
  },
];

/** How much light reaches the faces that look sideways, down and up. The front is the picture as it is. */
const SIDES = 0.62;
const UNDER = 0.42;
const OVER = 1;

/**
 * Cuts the picture where its parts begin and end, and gives each piece its depth. The faces in between continue the
 * picture of the part that stands out. Its foot is on y = 0, its middle on x = 0, and it faces +Z.
 */
function reliefGeometry(from: number, to: number, parts: Part[]): THREE.BufferGeometry {
  const cuts = (ends: number[], low: number, high: number) => [...new Set([low, high, ...ends.filter((v) => v > low && v < high)])].sort((a, b) => a - b);
  const xs = cuts(parts.flatMap(([l, , r]) => [l, r]), from, to);
  const ys = cuts(parts.flatMap(([, t, , b]) => [t, b]), 0, PICTURE.height);
  const [cols, rows] = [xs.length - 1, ys.length - 1];
  const outs = new Float32Array(cols * rows).fill(WALL);
  for (const [l, t, r, b, out] of parts)
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) if (xs[i] >= l && xs[i + 1] <= r && ys[j] >= t && ys[j + 1] <= b) outs[j * cols + i] = out;
  const at = (i: number, j: number) => outs[j * cols + i];

  const points: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const shades: number[] = [];
  const middle = (from + to) / 2;
  /** Corners in the order bottom left, bottom right, top right, top left, seen from the front of the face. */
  const face = (corners: [x: number, y: number, out: number, u: number, v: number][], normal: [number, number, number], shade: number) => {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [x, y, out, u, v] = corners[k];
      points.push((x - middle) * METERS, (PICTURE.height - y) * METERS, out);
      normals.push(...normal);
      uvs.push(u / PICTURE.width, 1 - v / PICTURE.height);
      shades.push(shade, shade, shade);
    }
  };

  // The fronts, in rectangles as large as possible.
  const done = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (done[j * cols + i]) continue;
      const out = at(i, j);
      let wide = i + 1;
      while (wide < cols && at(wide, j) === out && !done[j * cols + wide]) wide++;
      let tall = j + 1;
      const same = (row: number) => Array.from({ length: wide - i }, (_, k) => i + k).every((c) => at(c, row) === out && !done[row * cols + c]);
      while (tall < rows && same(tall)) tall++;
      for (let r = j; r < tall; r++) done.fill(1, r * cols + i, r * cols + wide);
      const [l, t, r, b] = [xs[i], ys[j], xs[wide], ys[tall]];
      face([[l, b, out, l, b], [r, b, out, r, b], [r, t, out, r, t], [l, t, out, l, t]], [0, 0, 1], 1);
    }
  }
  // And what joins them, in pieces as long as possible.
  const back = -BEHIND;
  for (let i = 0; i <= cols; i++) {
    for (let j = 0; j < rows; ) {
      const pair = (k: number) => [i > 0 ? at(i - 1, k) : back, i < cols ? at(i, k) : back];
      const [left, right] = pair(j);
      const start = j++;
      if (left === right) continue;
      while (j < rows && pair(j)[0] === left && pair(j)[1] === right) j++;
      const [x, t, b] = [xs[i], ys[start], ys[j]];
      const deep = Math.abs(left - right) / METERS;
      if (left > right) face([[x, b, left, x, b], [x, b, right, x - deep, b], [x, t, right, x - deep, t], [x, t, left, x, t]], [1, 0, 0], SIDES);
      else face([[x, b, left, x + deep, b], [x, b, right, x, b], [x, t, right, x, t], [x, t, left, x + deep, t]], [-1, 0, 0], SIDES);
    }
  }
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < cols; ) {
      const pair = (k: number) => [j > 0 ? at(k, j - 1) : back, j < rows ? at(k, j) : back];
      const [above, below] = pair(i);
      const start = i++;
      // Nobody sees the foot.
      if (above === below || j === rows) continue;
      while (i < cols && pair(i)[0] === above && pair(i)[1] === below) i++;
      const [y, l, r] = [ys[j], xs[start], xs[i]];
      const deep = Math.min(20, Math.abs(above - below) / METERS);
      if (below > above) face([[l, y, below, l, y], [r, y, below, r, y], [r, y, above, r, y + deep], [l, y, above, l, y + deep]], [0, 1, 0], OVER);
      else face([[l, y, below, l, y - deep], [r, y, below, r, y - deep], [r, y, above, r, y], [l, y, above, l, y]], [0, -1, 0], UNDER);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(shades, 3));
  return g;
}

/** A box standing on y = 0 whose bricks keep their size. */
function brickBox(width: number, height: number, depth: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(width, height, depth).translate(0, height / 2, 0);
  const { position, normal, uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    if (Math.abs(normal.getX(i)) > 0.5) uv.setXY(i, z / BRICKS, y / BRICKS);
    else uv.setXY(i, x / BRICKS, (Math.abs(normal.getY(i)) > 0.5 ? z : y) / BRICKS);
  }
  return g;
}

const bar = (width: number, height: number, depth: number, x: number, y: number, z: number) => new THREE.BoxGeometry(width, height, depth).translate(x, y, z);

/** An iron stair hanging on the facade: two landings, the stair between them and the ladder that doesn't reach the ground. */
function fireEscapeGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [];
  const [half, out] = [2.3, 0.82];
  const floors = [4.72, 8.32];
  for (const y of floors) {
    // The slats let the light through.
    for (let i = 0; i < 9; i++) pieces.push(bar(half * 2, 0.03, 0.05, 0, y, 0.06 + i * 0.092));
    for (const x of [-half, 0, half]) pieces.push(bar(0.05, 0.08, out, x, y - 0.05, out / 2), bar(0.04, 0.04, 1.05, 0, 0, 0).rotateX(-0.72).translate(x, y - 0.42, 0.38));
    for (const up of [0.5, 0.95]) {
      pieces.push(bar(half * 2, 0.035, 0.035, 0, y + up, out));
      for (const x of [-half, half]) pieces.push(bar(0.035, 0.035, out, x, y + up, out / 2));
    }
    for (let i = 0; i <= 14; i++) pieces.push(bar(0.022, 0.95, 0.022, -half + (i / 14) * half * 2, y + 0.47, out));
  }
  const [low, high] = floors;
  const [from, to] = [-1.9, 1.3];
  const length = Math.hypot(to - from, high - low);
  const tilt = Math.atan2(high - low, to - from);
  for (const z of [0.22, 0.66]) pieces.push(bar(length, 0.12, 0.03, 0, 0, 0).rotateZ(tilt).translate((from + to) / 2, (low + high) / 2, z));
  pieces.push(bar(length, 0.03, 0.03, 0, 0, 0).rotateZ(tilt).translate((from + to) / 2 - 0.1, (low + high) / 2 + 0.85, 0.66));
  for (let i = 1; i < 14; i++) pieces.push(bar(0.2, 0.025, 0.44, from + (i / 14) * (to - from), low + (i / 14) * (high - low), 0.44));
  for (const x of [1.5, 1.95]) pieces.push(bar(0.035, 2.3, 0.035, x, low - 0.95, out - 0.02));
  for (let i = 0; i < 7; i++) pieces.push(bar(0.45, 0.025, 0.025, 1.725, low - 1.95 + i * 0.3, out - 0.02));
  return mergeGeometries(pieces);
}

/** An old wooden water tank on its legs, for the skyline. */
function tankGeometry(): THREE.BufferGeometry {
  const pieces: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(1.25, 1.3, 2.3, 14).translate(0, 2.9, 0), new THREE.ConeGeometry(1.45, 0.9, 14).translate(0, 4.5, 0)];
  for (const y of [2.1, 2.9, 3.7]) pieces.push(new THREE.CylinderGeometry(1.31, 1.33, 0.06, 14).translate(0, y, 0));
  for (const x of [-0.85, 0.85]) for (const z of [-0.85, 0.85]) pieces.push(bar(0.14, 1.8, 0.14, x, 0.9, z));
  for (const z of [-0.85, 0.85]) pieces.push(bar(2.3, 0.08, 0.06, 0, 0, 0).rotateZ(0.75).translate(0, 0.9, z));
  return mergeGeometries(pieces);
}

/** One side of the avenue: where its left end is when seen from the avenue, the angle it faces, and how many buildings. */
interface Row {
  x: number;
  z: number;
  yaw: number;
  width: number;
  count: number;
}

/** The buildings on both sides of the avenue and at its ends, each with its own height, colour and wear. */
export class Buildings {
  private readonly facade: THREE.MeshLambertMaterial;
  private readonly brick: THREE.MeshLambertMaterial;
  private readonly iron: THREE.MeshLambertMaterial;
  private readonly wood: THREE.MeshLambertMaterial;
  /** Someone is still up there, by the light of a fire. Only seen at night. */
  private readonly lit: THREE.MeshBasicMaterial;
  private readonly models = PARTS.map(({ from, to, parts, windows, brick }) => ({
    brick: !!brick,
    width: (to - from) * METERS,
    relief: reliefGeometry(from, to, parts),
    windows: windows.map(([l, t, r, b, out]) => {
      const pane = new THREE.PlaneGeometry((r - l) * METERS, (b - t) * METERS).translate(((l + r) / 2 - (from + to) / 2) * METERS, (PICTURE.height - (t + b) / 2) * METERS, out + 0.01);
      const { uv } = pane.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (l + uv.getX(i) * (r - l)) / PICTURE.width, 1 - (b + (t - b) * uv.getY(i)) / PICTURE.height);
      return pane;
    }),
  }));
  private readonly body = brickBox(7, HEIGHT - 0.3, DEEP);
  private readonly chimney = mergeGeometries([brickBox(1.1, 2.2, 0.8), brickBox(1.3, 0.2, 1).translate(0, 2.2, 0)]);
  private readonly escape = fireEscapeGeometry();
  private readonly tank = tankGeometry();
  private night = false;

  constructor(assets: Assets) {
    this.facade = new THREE.MeshLambertMaterial({ map: assets.facade, bumpMap: assets.facade, bumpScale: 0.7, color: 0xffffff, vertexColors: true });
    this.brick = new THREE.MeshLambertMaterial({ map: assets.brick, bumpMap: assets.brick, bumpScale: 0.9 });
    this.iron = new THREE.MeshLambertMaterial({ map: assets.concrete, color: 0x4d3a30 });
    this.wood = new THREE.MeshLambertMaterial({ map: assets.concrete, color: 0x6b4c38 });
    this.lit = new THREE.MeshBasicMaterial({ map: assets.facade });
  }

  setNight(night: boolean): void {
    this.night = night;
  }

  /** `lamps` are the posts, so no stair hangs over one. */
  build(group: THREE.Group, width: number, depth: number, lamps: THREE.Vector3[], random: () => number): void {
    const reliefs = this.models.map(({ relief }) => new Batch(relief, this.facade));
    const panes = this.models.map(({ windows }) => windows.map((pane) => new Batch(pane, this.lit)));
    const bodies = new Batch(this.body, this.brick);
    const chimneys = new Batch(this.chimney, this.brick);
    const escapes = new Batch(this.escape, this.iron);
    const tanks = new Batch(this.tank, this.wood);

    const sides = Math.max(1, Math.round(depth / 6.75));
    const each = depth / sides;
    const ends = Math.max(1, Math.round(width / 6.75));
    const wide = width / ends;
    const far = depth / 2 + BEYOND * each;
    const rows: Row[] = [
      { x: -width / 2, z: far, yaw: Math.PI / 2, width: each, count: sides + BEYOND },
      { x: width / 2, z: -depth / 2, yaw: -Math.PI / 2, width: each, count: sides + BEYOND },
      // One more at each end closes the corners.
      { x: -width / 2 - wide, z: -depth / 2, yaw: 0, width: wide, count: ends + 2 },
      { x: width / 2 + wide, z: far, yaw: Math.PI, width: wide, count: ends + 2 },
    ];
    for (const { x, z, yaw, width: slot, count } of rows) {
      const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)];
      let last = -1;
      for (let i = 0; i < count; i++) {
        // Never two alike side by side.
        let kind = Math.floor(random() * (last < 0 ? 4 : 3));
        if (last >= 0 && kind >= last) kind++;
        last = kind;
        const model = this.models[kind];
        const along = (i + 0.5) * slot;
        const tall = 0.94 + random() * 0.2;
        const stretch = slot / model.width;
        const shade = 0.86 + random() * 0.22;
        const tint = new THREE.Color(shade * (0.97 + random() * 0.06), shade, shade * (0.95 + random() * 0.07));
        /** From the middle of the facade: along it, up and out of it. */
        const place = (batch: Batch, aside: number, up: number, out: number, w = 1, h = 1, l = 1, turn = 0, color = tint) =>
          batch.add(x + cos * (along + aside) + sin * out, up, z - sin * (along + aside) + cos * out, w, h, l, yaw + turn, color);
        place(reliefs[kind], 0, 0, 0, stretch, tall);
        place(bodies, 0, 0, -BEHIND - DEEP / 2, (slot + 0.02) / 7, tall);
        const roof = (HEIGHT - 0.3) * tall;
        if (random() < 0.55) place(chimneys, (random() - 0.5) * 4, roof, -2 - random() * 3, 1, 0.7 + random() * 0.6);
        else if (random() < 0.3) place(tanks, (random() - 0.5) * 2.5, roof, -3.5 - random() * 2, 1, 1, 1, random() * 6);
        const [cx, cz] = [x + cos * along, z - sin * along];
        if (model.brick && random() < 0.6 && !lamps.some((lamp) => Math.hypot(lamp.x - cx, lamp.z - cz) < 5.2)) place(escapes, 0, 0, 0, 1, tall);
        if (this.night && random() < 0.16) {
          const chosen = panes[kind][Math.floor(random() * panes[kind].length)];
          place(chosen, 0, 0, 0, stretch, tall, 1, 0, new THREE.Color().setHSL(0.055 + random() * 0.025, 0.72, 0.36 + random() * 0.12));
        }
      }
    }
    for (const batch of [...reliefs, bodies, escapes, chimneys, tanks]) batch.addTo(group, true);
    for (const pane of panes.flat()) for (const mesh of pane.addTo(group, false)) mesh.onBeforeRender = () => this.flicker();
  }

  /** The fire behind the windows is never still. */
  private flicker(): void {
    const t = performance.now() / 1000;
    this.lit.color.setScalar(2.7 + Math.sin(t * 2.3) * 0.3 + Math.sin(t * 7.1 + 1) * 0.25 + Math.sin(t * 13.7) * 0.15);
  }
}
