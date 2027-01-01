import * as THREE from 'three';

/** Frames of the climb out of a grave, which has RISE_SECONDS in sim/config.blood. */
export const CLIMB_FRAMES = 30;

type Direction = [number, number, number];

/** A moment of the climb. Heights and distances are shares of the body's height, and directions are out, up and ahead. */
interface Key {
  at: number;
  /** Where the hips are, from the ground and from the spot where the rules put the zombie. */
  up: number;
  ahead: number;
  /** How much it leans forward, in degrees. */
  lean: number;
  /** Upper arm and forearm, thigh and shin. The left side does everything a little earlier. */
  leftArm: [Direction, Direction];
  rightArm: [Direction, Direction];
  leftLeg: [Direction, Direction];
  rightLeg: [Direction, Direction];
}

const HANGING: [Direction, Direction] = [[0.1, -1, 0.05], [0, -1, -0.15]];

const KEYS: Key[] = [
  { at: 0, up: -0.98, ahead: -0.1, lean: 4, leftArm: [[0.2, 1, 0.1], [0, 1, 0.1]], rightArm: [[0.25, 0.7, 0.4], [0, 1, 0]], leftLeg: HANGING, rightLeg: HANGING },
  // One hand reaches over the edge, and then the other.
  { at: 0.15, up: -0.66, ahead: -0.1, lean: 6, leftArm: [[0.2, 1, 0.25], [0, 0.9, 0.5]], rightArm: [[0.3, 0.6, 0.4], [0, 1, 0.1]], leftLeg: HANGING, rightLeg: HANGING },
  { at: 0.25, up: -0.62, ahead: -0.1, lean: 8, leftArm: [[0.25, 0.9, 0.5], [0, -0.1, 1]], rightArm: [[0.25, 1, 0.3], [0, 0.9, 0.5]], leftLeg: HANGING, rightLeg: [[0.1, -0.8, 0.6], [0, -1, -0.3]] },
  { at: 0.34, up: -0.56, ahead: -0.1, lean: 10, leftArm: [[0.3, 0.8, 0.6], [0, -0.15, 1]], rightArm: [[0.3, 0.85, 0.55], [0, -0.1, 1]], leftLeg: [[0.1, -0.7, 0.7], [0, -1, -0.3]], rightLeg: HANGING },
  // Pulls itself up, with the head out.
  { at: 0.46, up: -0.3, ahead: -0.08, lean: 22, leftArm: [[0.55, 0.2, 0.8], [-0.2, -0.3, 1]], rightArm: [[0.55, 0.3, 0.8], [-0.2, -0.35, 1]], leftLeg: HANGING, rightLeg: [[0.1, -0.6, 0.8], [0, -1, -0.2]] },
  { at: 0.52, up: -0.27, ahead: -0.08, lean: 26, leftArm: [[0.6, 0, 0.8], [-0.2, -0.4, 0.9]], rightArm: [[0.55, 0.15, 0.8], [-0.2, -0.4, 0.9]], leftLeg: [[0.2, -0.5, 0.9], [0, -1, -0.2]], rightLeg: HANGING },
  // The chest over the edge, and a knee on it.
  { at: 0.64, up: -0.02, ahead: -0.06, lean: 52, leftArm: [[0.45, -0.5, 0.7], [0, -0.8, 0.5]], rightArm: [[0.45, -0.35, 0.8], [0, -0.8, 0.6]], leftLeg: [[0.45, 0, 0.9], [0, -0.9, -0.4]], rightLeg: [[0.1, -1, -0.3], [0, -1, -0.3]] },
  { at: 0.76, up: 0.2, ahead: -0.02, lean: 64, leftArm: [[0.35, -0.85, 0.4], [0, -1, 0.15]], rightArm: [[0.35, -0.7, 0.7], [0, -0.95, 0.3]], leftLeg: [[0.3, -0.35, 0.9], [0, -1, -0.25]], rightLeg: [[0.15, -0.7, -0.7], [0, -0.25, -1]] },
  { at: 0.89, up: 0.4, ahead: 0, lean: 44, leftArm: [[0.25, -0.95, 0.25], [0, -0.85, 0.5]], rightArm: [[0.25, -0.9, 0.4], [0, -0.8, 0.6]], leftLeg: [[0.15, -0.75, 0.65], [0, -1, -0.2]], rightLeg: [[0.1, -0.85, 0.5], [0, -0.85, -0.6]] },
  { at: 1, up: 0.52, ahead: 0, lean: 10, leftArm: [[0.2, -0.9, 0.35], [0, -0.6, 0.8]], rightArm: [[0.2, -0.9, 0.35], [0, -0.6, 0.8]], leftLeg: [[0.08, -1, 0.15], [0, -1, -0.05]], rightLeg: [[0.08, -1, 0.1], [0, -1, -0.15]] },
];

const LIMBS = ['leftArm', 'rightArm', 'leftLeg', 'rightLeg'] as const;
const X = new THREE.Vector3(1, 0, 0);

/** Poses the skeleton that all the zombies share as it climbs. Starts from the pose it has now. */
export function climber(root: THREE.Object3D): (moment: number) => { hips: THREE.Vector3; up: number; ahead: number } {
  const bone = (name: string) => {
    const found = root.getObjectByName(name);
    if (!found) throw new Error(`The zombie has no ${name} bone`);
    return found;
  };
  const rest = new Map<THREE.Object3D, THREE.Quaternion>();
  root.traverse((o) => rest.set(o, o.quaternion.clone()));
  const [hips, neck] = [bone('Hips'), bone('neck')];
  const chains = {
    leftArm: [bone('LeftArm'), bone('LeftForeArm'), bone('LeftHand')],
    rightArm: [bone('RightArm'), bone('RightForeArm'), bone('RightHand')],
    leftLeg: [bone('LeftUpLeg'), bone('LeftLeg'), bone('LeftFoot')],
    rightLeg: [bone('RightUpLeg'), bone('RightLeg'), bone('RightFoot')],
  };
  const turn = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const parent = new THREE.Quaternion();
  const [from, to, wanted] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

  /** Turns a bone by `turn`, as seen from outside. */
  const apply = (b: THREE.Object3D) => {
    b.getWorldQuaternion(world).premultiply(turn);
    b.quaternion.copy(b.parent!.getWorldQuaternion(parent).invert().multiply(world));
    b.updateWorldMatrix(false, true);
  };

  return (moment) => {
    for (const [o, q] of rest) o.quaternion.copy(q);
    root.updateMatrixWorld(true);
    const next = Math.max(1, KEYS.findIndex((k) => k.at >= moment));
    const [a, b] = [KEYS[next - 1], KEYS[next]];
    const t = THREE.MathUtils.smoothstep(moment, a.at, b.at);
    const mix = (key: 'up' | 'ahead' | 'lean') => a[key] + (b[key] - a[key]) * t;
    const lean = (mix('lean') * Math.PI) / 180;
    turn.setFromAxisAngle(X, lean);
    apply(hips);
    // It looks ahead, and not at the ground.
    turn.setFromAxisAngle(X, -lean * 0.75);
    apply(neck);
    for (const limb of LIMBS) {
      const out = limb.startsWith('left') ? 1 : -1;
      for (const part of [0, 1] as const) {
        const joint = chains[limb][part];
        joint.getWorldPosition(from);
        chains[limb][part + 1].getWorldPosition(to).sub(from).normalize();
        wanted.fromArray(a[limb][part]).lerp(from.fromArray(b[limb][part]), t).normalize();
        wanted.x *= out;
        turn.setFromUnitVectors(to, wanted);
        apply(joint);
      }
    }
    return { hips: hips.getWorldPosition(new THREE.Vector3()), up: mix('up'), ahead: mix('ahead') };
  };
}
