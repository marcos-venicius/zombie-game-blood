import * as THREE from 'three';
import type { Block, Config, State, Zombie } from '../sim';
import { createLane, createPool, setLane } from './glow';
import type { Particles } from './particles';

const LANE_WIDTH = 4;
/** Longest run drawn, in meters. An obstacle ends it earlier. */
const LANE_LENGTH = 27;
const DUST = 0x8d8272;
const SMOKE = 0x2a1512;
const euler = new THREE.Euler(0, 0, 0, 'YXZ');

type Boss = NonNullable<State['boss']>;

/** What the charger and the summoner do besides walking: where one will run, and how both move their bodies. */
export class BossMoves {
  readonly group = new THREE.Group();
  private readonly lane = createLane();
  /** Under the summoner while it calls, in the color of the portals. */
  private readonly pit = createPool(3.2, [0.42, 0.09, 0.03], [0.8, 0.3, 0.1], 0.25, 0.6);
  private shown = 0;
  /** Meters walked, for the legs. */
  private walked = 0;
  /** How fast it walks, as last seen. */
  private speed = 0;

  constructor(private readonly config: Config, private readonly particles: Particles) {
    this.lane.position.y = 0.06;
    this.pit.position.y = 0.06;
    this.group.add(this.lane, this.pit);
  }

  draw({ boss, status, width, depth }: State, blocks: Block[], dt: number): void {
    const live = status === 'running' ? boss : null;
    const aiming = live?.act === 'aim' || live?.act === 'charge';
    this.lane.visible = aiming;
    if (live && aiming) {
      const charging = live.act === 'charge';
      // While it runs, the warning stays ahead of it and fades.
      const length = this.free(live, blocks, width, depth) * (charging ? 1 - live.progress : 1);
      this.lane.position.x = live.x;
      this.lane.position.z = live.z;
      this.lane.rotation.y = Math.atan2(live.dx, live.dz);
      setLane(this.lane, LANE_WIDTH, Math.max(1, length), charging ? 1 : live.progress, charging ? 0.6 * (1 - live.progress) : Math.min(1, live.progress * 5));
      if (Math.random() < dt * (charging ? 90 : 26))
        this.particles.burst(charging ? 2 : 1, live.x - live.dx, 0.2, live.z - live.dz, DUST, { look: 'dust', speed: 2.4, up: 2.6, size: 0.24, life: 0.8, gravity: 4 });
    }

    const calling = live?.act === 'call';
    this.shown += ((calling ? 1 : 0) - this.shown) * (1 - Math.exp(-dt * 5));
    this.pit.visible = this.shown > 0.02;
    this.pit.material.uniforms.strength.value = this.shown;
    if (live && calling) {
      this.pit.position.x = live.x;
      this.pit.position.z = live.z;
      if (Math.random() < dt * 50) {
        const angle = Math.random() * 7;
        const reach = 1 + Math.random() * 1.6;
        this.particles.burst(1, live.x + Math.cos(angle) * reach, 0.2, live.z + Math.sin(angle) * reach, Math.random() < 0.3 ? 0xb4481c : SMOKE, { look: 'dust', speed: 0.5, up: 5.5, size: 0.2, life: 1.1, gravity: -1 });
      }
    }

    if (!live) return;
    // It stands while it aims, calls or is dizzy, and runs with long steps.
    this.walked += live.act === 'charge' ? dt * 15 : live.act === 'walk' ? dt * this.speed : 0;
  }

  /** Places the body of the boss and returns the meters its legs walked. */
  pose(boss: Boss, z: Zombie, position: THREE.Vector3, rotation: THREE.Quaternion, time: number): number {
    this.speed = z.speed;
    let [lean, roll] = [0, 0];
    if (boss.act === 'aim') {
      // Crouches and trembles before it goes.
      lean = 0.3 * Math.min(1, boss.progress * 2);
      roll = Math.sin(time * 38) * 0.018 * boss.progress;
    } else if (boss.act === 'charge') lean = 0.38;
    else if (boss.act === 'dizzy') {
      const weak = Math.min(1, (1 - boss.progress) * 4);
      lean = (-0.16 + Math.sin(time * 3.1) * 0.1) * weak;
      roll = Math.sin(time * 2.3) * 0.2 * weak;
    } else if (boss.act === 'call') {
      const most = Math.sin(Math.PI * boss.progress);
      lean = -0.28 * most;
      position.y += 0.35 * most;
    }
    // Turns around its feet, not its waist.
    const half = this.config.zombies[z.kind].height / 2;
    rotation.setFromEuler(euler.set(lean, z.yaw, roll));
    const up = new THREE.Vector3(0, half, 0).applyQuaternion(rotation);
    position.x += up.x;
    position.z += up.z;
    position.y += up.y - half;
    return this.walked;
  }

  /** Meters until the body hits something, the way it is about to run. */
  private free({ x, z, dx, dz }: Boss, blocks: Block[], width: number, depth: number): number {
    const body = this.config.zombies.charger.radius * 0.8;
    for (let at = 1; at < LANE_LENGTH; at += 0.5) {
      const [px, pz] = [x + dx * at, z + dz * at];
      if (Math.abs(px) > width / 2 - body || Math.abs(pz) > depth / 2 - body) return at;
      if (blocks.some((b) => Math.abs(px - b.x) < b.width / 2 + body && Math.abs(pz - b.z) < b.depth / 2 + body)) return at;
    }
    return LANE_LENGTH;
  }
}
