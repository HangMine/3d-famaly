export const radius = 153;
export const bridge = { x: 0, z: 0, halfWidth: 22, halfDepth: 2.75, deck: 8.85, rail: 9.65 };
export const mill = { x: 33, z: -46 };
export const meadow = { x: -22, z: 29 };
export const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
export const speedRange = { min: 12, max: 64, initial: 28 };
export const accelerationRange = { min: 8, max: 96, initial: 48 };
export const cameraZoomRange = { min: 60, max: 180, initial: 100 };
const riders = ['koala', 'sunglasses', 'cloud'] as const;
export const mounts = [
  { id: 'car', label: '共生车' },
  { id: 'broom', label: '扫把' }
] as const;
export const weapons = [
  { id: 'straw', label: '绿色吸管' },
  { id: 'cylinder', label: '黄色大圆柱' },
  { id: 'bubble', label: '泡泡剑' },
  { id: 'reader', label: '小彼恩点读笔' },
  { id: 'ada', label: 'ADA 木杆' },
  { id: 'none', label: '不携带' }
] as const;
export type Rider = (typeof riders)[number];
export type Mount = (typeof mounts)[number]['id'];
export type Weapon = (typeof weapons)[number]['id'];
export type Perspective = 'first' | 'third';
export type FlightSettings = {
  maxSpeed: number; acceleration: number; cameraZoom: number; perspective: Perspective; rider: Rider; mount: Mount; weapon: Weapon;
};

export function flightSettings(saved: unknown = {}): FlightSettings {
  const data = (saved && typeof saved === 'object' ? saved : {}) as Record<string, unknown>;
  const selected = data.rider === 'bear' ? 'sunglasses' : data.rider;
  const bounded = (value: unknown, range: typeof speedRange) =>
    typeof value === 'number' && Number.isFinite(value) ? clamp(Math.round(value), range.min, range.max) : range.initial;
  return {
    maxSpeed: bounded(data.maxSpeed, speedRange),
    acceleration: bounded(data.acceleration, accelerationRange),
    cameraZoom: bounded(data.cameraZoom, cameraZoomRange),
    perspective: data.perspective === 'first' ? 'first' : 'third',
    rider: riders.find((rider) => rider === selected) ?? 'koala',
    mount: mounts.find(({ id }) => id === data.mount)?.id ?? mounts[0].id,
    weapon: weapons.find(({ id }) => id === data.weapon)?.id ?? weapons[0].id
  };
}
export function smooth(low: number, high: number, value: number) {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
}
export const riverX = (z: number) => -13 * Math.sin(z * 0.035) + 3.4 * Math.sin(z * 0.071);
export function ground(x: number, z: number) {
  const bank = Math.abs(x - riverX(z));
  const hill = (cx: number, cz: number, width: number) => Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (width * width));
  const grass =
    2.0 +
    0.82 * Math.sin(x * 0.056 + z * 0.026) +
    0.72 * Math.sin(z * 0.081 - x * 0.029) +
    13 * hill(mill.x, mill.z, 23) +
    14 * hill(-69, -72, 42) +
    11 * hill(79, 56, 37) +
    11 * smooth(110, 180, Math.hypot(x, z));
  const land = -1.45 + (grass + 1.45) * Math.max(smooth(3.1, 10.2, bank), smooth(145, 195, Math.abs(z)));
  const ax = Math.abs(x);
  const approach = smooth(18, 22, ax) * (1 - smooth(22, 42, ax)) * (1 - smooth(2.7, 8.6, Math.abs(z)));
  return land + (bridge.deck - land) * approach;
}

export const arches = [
  { x: -15.3, width: 3.9, height: 4.9 },
  { x: 0, width: 8.1, height: 7.7 },
  { x: 15.3, width: 3.9, height: 4.9 }
];
export function archCeiling(x: number, inset = 0) {
  for (const arch of arches) {
    const offset = (Math.abs(x - arch.x) + inset) / arch.width;
    if (offset < 1) return 0.3 + arch.height * Math.sqrt(1 - offset * offset);
  }
  return -2;
}

export type Command = { turn: number; lift: number; throttle: number };
export const rest: Command = { turn: 0, lift: 0, throttle: 0 };
type Spot = { x: number; y: number; z: number };
type PetalMark = Spot & { at: number; heading: number };
type Trunk = { x: number; z: number; reach: number; top: number };
// Distance from the flight origin to the underside, including the lean of the vehicle.
const underside: Record<Mount, number> = { car: 1.62, broom: .78 };
const millGround = ground(mill.x, mill.z);
export function hitsMill(x: number, y: number, z: number, margin = 0) {
  const height = y - millGround;
  const towerRadius = Math.max(2.75, 4.19 - height * .075) + margin;
  return (height < 16.4 + margin && (x - mill.x) ** 2 + (z - mill.z) ** 2 < towerRadius ** 2) ||
    (height < 5.2 + margin && Math.abs(x - mill.x - 5.2) < 2.65 + margin && Math.abs(z - mill.z + 2.5) < 2.86 + margin);
}
function hitsBridge(x: number, y: number, z: number, bottom: number) {
  return Math.abs(z) < bridge.halfDepth + 0.45 &&
    Math.abs(x) < bridge.halfWidth + 0.45 &&
    y + 2.22 > archCeiling(x, 0.55) &&
    y - bottom < bridge.rail;
}
export function flightBlocked(x: number, y: number, z: number, bottom: number, trunks: Trunk[], fromX = x, fromZ = z) {
  if (hitsBridge(x, y, z, bottom) || hitsMill(x, y, z)) return true;
  const dx = x - fromX, dz = z - fromZ, travelSquared = dx * dx + dz * dz;
  return trunks.some((tree) => {
    if (y >= tree.top) return false;
    const along = travelSquared ? clamp(((tree.x - fromX) * dx + (tree.z - fromZ) * dz) / travelSquared, 0, 1) : 0;
    return (fromX + along * dx - tree.x) ** 2 + (fromZ + along * dz - tree.z) ** 2 < tree.reach ** 2;
  });
}
const approach = (from: number, to: number, rate: number, dt: number) => to + (from - to) * Math.exp(-rate * dt);

export class Flight {
  settings: FlightSettings;
  constructor(settings = flightSettings()) {
    this.settings = settings;
  }
  x = 0;
  z = 40;
  floor = ground;
  y = this.floor(this.x, this.z) + 2.75;
  heading = 0;
  speed = 0;
  climb = 0;
  bank = 0;
  time = 0;
  windAt = -100;
  windOrigin: Spot = { x: 0, y: 0, z: 0 };
  marks: PetalMark[] = [];
  trunks: Trunk[] = [];
  extraCollision?: (x: number, y: number, z: number, bottom: number, fromX: number, fromZ: number) => boolean;
  get windAge() {
    return this.time - this.windAt;
  }
  get windy() {
    return this.windAge < 8;
  }
  get clearance() {
    return this.y - Math.max(0.04, this.floor(this.x, this.z));
  }
  setMount(mount: Mount) {
    if (this.settings.mount === mount) return;
    this.settings.mount = mount;
    const overBridge = Math.abs(this.z) < bridge.halfDepth + .45 && Math.abs(this.x) < bridge.halfWidth + .45 && this.y >= bridge.deck;
    const bottom = underside[mount];
    const minHeight = () => Math.max(.04, this.floor(this.x, this.z), overBridge ? bridge.rail : 0) + bottom + .09;
    this.y = Math.max(this.y, minHeight());
    if (hitsBridge(this.x, this.y, this.z, bottom)) {
      // If only the broom fit under this arch, finish the change at its nearest opening.
      const side = Math.sign(this.z) || (Math.cos(this.heading) >= 0 ? -1 : 1);
      this.z = side * (bridge.halfDepth + 2);
      this.y = Math.max(this.y, minHeight());
    }
  }
  gust() {
    if (this.windAge < 1.3) return false;
    this.windAt = this.time;
    this.windOrigin = { x: this.x + Math.sin(this.heading) * 4.2, y: this.y, z: this.z - Math.cos(this.heading) * 4.2 };
    return true;
  }
  step(dt: number, input: Command) {
    this.time += dt;
    this.speed = Math.min(this.speed, this.settings.maxSpeed);
    const targetSpeed = clamp(input.throttle, 0, 1) * this.settings.maxSpeed;
    this.speed = targetSpeed >= this.speed
      ? Math.min(targetSpeed, this.speed + this.settings.acceleration * dt)
      : approach(this.speed, targetSpeed, 6, dt);
    this.climb = approach(this.climb, input.lift * 8, 5.5, dt);
    if (this.speed < 0.025) this.speed = 0;
    if (Math.abs(this.climb) < 0.025) this.climb = 0;
    this.heading = (this.heading + input.turn * 1.5 * dt + Math.PI * 2) % (Math.PI * 2);
    this.bank = approach(this.bank, -input.turn * (0.12 + 0.31 * Math.min(1, this.speed / this.settings.maxSpeed)), 5, dt);
    let x = this.x + Math.sin(this.heading) * this.speed * dt;
    let z = this.z - Math.cos(this.heading) * this.speed * dt;
    const distance = Math.hypot(x, z);
    if (distance > radius) {
      x *= radius / distance;
      z *= radius / distance;
    }
    const bottom = underside[this.settings.mount];
    let y = clamp(this.y + this.climb * dt, Math.max(0.04, this.floor(x, z)) + bottom + .09, 77);
    const collides = (px: number, py: number, pz: number) =>
      flightBlocked(px, py, pz, bottom, this.trunks, this.x, this.z) || this.extraCollision?.(px, py, pz, bottom, this.x, this.z);
    if (collides(x, y, z)) {
      if (!collides(this.x, y, this.z)) {
        x = this.x;
        z = this.z;
        this.speed *= Math.exp(-6 * dt);
      } else if (!collides(x, this.y, z)) {
        y = this.y;
        this.climb = 0;
      } else {
        x = this.x;
        y = this.y;
        z = this.z;
        this.speed = 0;
        this.climb = 0;
      }
    }
    this.x = x;
    this.y = y;
    this.z = z;
    const last = this.marks.at(-1);
    if (
      this.windy &&
      (!last ||
        last.at < this.windAt ||
        (this.time - last.at > 0.085 && Math.hypot(x - last.x, y - last.y, z - last.z) > 0.8))
    ) {
      this.marks.push({ x, y: y - 0.26, z, heading: this.heading, at: this.time });
    }
    while (this.marks.length && this.time - this.marks[0].at > 45) this.marks.shift();
  }
  place() {
    if (Math.hypot(this.x - mill.x, this.z - mill.z) < 26) return '风车山';
    if (Math.hypot(this.x, this.z) < 19) return '溪上石桥';
    return Math.hypot(this.x - meadow.x, this.z - meadow.z) < 53 ? '春日花田' : '花谷原野';
  }
}
