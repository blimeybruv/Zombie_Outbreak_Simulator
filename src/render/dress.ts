// Clothing-coded people at near zoom. Plan view: a hair or hat dot, a sliver of
// skin on the side they face, a shirt oval under it, and — only while moving —
// two leg ticks. Mid and far zoom never come here; they stay dots.
//
// The dot those zooms share is a screen-space square, not a body drawn to scale
// (renderer.ts drawAgents):
//   side = clamp(scale * 1.2, 2.5, 6) * devicePixelRatio
// At the viewer's near shot (2.4 px/m, dpr 1) that is 2.88 px, which rasterises
// to about a 4×4 px speck with a 2×2 solid core. A head, a shirt and two ticks
// do not fit in 3 px, so the near-zoom figure is a larger token, still clamped
// the way the dot is: zooming further in does not grow it without limit.
//
// Colours come from a hash of the agent id. Nothing here draws from the run's
// RNG or writes simulation state. Uniforms replace the shirt, the trousers and
// the hat; skin and hair stay the person's own.
//
// A zombie is a different figure. It keeps the outfit of the person it was
// (that id, and their uniform if they had one), desaturated but still bright,
// with pallid or grey-green skin, one or two dark-red stains, and both arms
// reaching forward. The red ring is the cue it already had.

import type { FrameSnapshot } from '../worker/protocol';
import {
  DRESS_CIVILIAN,
  DRESS_MEDIC,
  DRESS_POLICE,
  DRESS_RESERVIST,
  DRESS_SOLDIER,
  DRESS_SWAT,
  SIM_ARMED,
  SIM_FIGHTING,
  SIM_FROZEN,
  SIM_HIDDEN,
  SIM_INFECTED,
  SIM_PROMOTED,
  ZOMBIE_DORMANT,
  ZOMBIE_INTACT,
} from '../worker/protocol';
import type { Camera } from './camera';
import * as P from './palette';

/** Side of the dot, in device pixels. The same formula drawAgents uses for mid zoom. */
export function agentDotPx(scale: number, dpr: number): number {
  return Math.max(2.5, Math.min(6, scale * 1.2)) * dpr;
}

/**
 * The clothing figure, device pixels across. At 2.4 px/m and dpr 1 the dot is
 * 2.88 px and the figure is 12: enough for a head, a shirt and leg ticks, still
 * a token on the street rather than a portrait.
 */
export function figurePx(scale: number, dpr: number): number {
  const dot = agentDotPx(scale, dpr);
  return Math.round(Math.min(18 * dpr, Math.max(12 * dpr, dot * 3)));
}

/** A fixed hash of an agent id. Render only: not the run's stream. */
export function dressHash(id: number): number {
  let h = Math.imul(id ^ 0x6c8e9cf5, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  return (h ^ (h >>> 13)) >>> 0;
}

/** Eight facing buckets. Heading 0 is east, matching the simulation and the canvas. */
export function dirOf(heading: number): number {
  const turns = heading / (Math.PI * 2);
  const u = turns - Math.floor(turns);
  return Math.round(u * 8) % 8;
}

const SKIN = [
  '#6b3a22', '#8d5524', '#a86b45', '#c48a62', '#d9a066', '#e0ac69', '#f1c27d', '#ffd8b8',
] as const;
/** The dead, not the living palette: pallid, or a grey-green. Bright enough to read. */
export const DEAD_SKIN = ['#d8dcc8', '#c5cebc', '#b7c6b2', '#e4e0d4', '#c9d0c4', '#ece8dc'] as const;
/** A stain or a tear on the torso. Dark red, not the bright cue ring. */
const STAIN = '#8a2a34';
const HAIR = [
  '#1a1816', '#3b2a22', '#6b4423', '#8d6b45', '#c4a36a', '#8f3d2a', '#8e9196', '#d5d0c8',
] as const;
// Everyday hats, then the uniform caps and helmets. Muted, not costume-bright.
const HATS = [
  '#2c3340', '#2a2c30', '#6a7078', '#7a3e3a', '#4d5c48', '#8a7358',
  '#16324f', // police cap
  '#2c3440', // SWAT helmet
  '#3a5340', // reservist cap
  '#3e4a38', // soldier helmet
] as const;
// Light and dull, so a crowd is not confetti and still sits above the city.
const SHIRTS = [
  '#d5dbe2', '#c5d0dc', '#e6d7c8', '#d9c4ae', '#c9d4c6', '#e4d8c8',
  '#dccaca', '#cfc6b4', '#d0d5de', '#cbb6a6', '#b7c3c0', '#d4c6d0',
  P.POLICE, // patrol, detectives, traffic
  '#7fa4c8', // SWAT: the same blue, a step darker
  P.GUARD,
  '#9fbf88', // cordon and Rangers: deeper than a reservist's pale green
  P.AMBULANCE,
] as const;
const PANTS = [
  '#3a4658', '#2a2d33', '#6b5c49', '#454952', '#4e5648', '#5c4e56',
  '#1c3554', '#1a1e24', '#3d5340', '#3a4634', '#3a3e44',
] as const;

const CIVIL_SHIRTS = 12;
const CIVIL_PANTS = 6;
const CIVIL_HATS = 6;
const SHIRT_POLICE = 12;
const SHIRT_SWAT = 13;
const SHIRT_RESERVIST = 14;
const SHIRT_SOLDIER = 15;
const SHIRT_MEDIC = 16;
const PANTS_POLICE = 6;
const PANTS_SWAT = 7;
const PANTS_RESERVIST = 8;
const PANTS_SOLDIER = 9;
const PANTS_MEDIC = 10;
const HAT_POLICE = 6;
const HAT_SWAT = 7;
const HAT_RESERVIST = 8;
const HAT_SOLDIER = 9;

export interface DressIndices {
  shirt: number;
  pants: number;
  hair: number;
  skin: number;
  /** 0 none, 1 cap, 2 beanie, 3 helmet. */
  hat: number;
  hatC: number;
}

/**
 * Which stains a zombie wears, from its id. 0 is the living. Otherwise one or
 * two marks, in one of four places, so the stamp cache stays small.
 */
export function stainPattern(id: number): number {
  const h = dressHash(id);
  return 1 + ((h >>> 28) & 1) + ((h >>> 26) & 3) * 2;
}

/** How many marks `stainPattern` asked for. */
export function stainCount(pattern: number): number {
  return pattern === 0 ? 0 : 1 + ((pattern - 1) & 1);
}

/** Civilian clothes from the id, or a uniform when the snapshot says so. Skin and hair are always the person's. */
export function dressIndices(id: number, role: number): DressIndices {
  const h = dressHash(id);
  const hatRoll = h & 15; // 0–10 none (~70%), 11–13 cap, 14–15 beanie
  const dress: DressIndices = {
    shirt: (h >>> 4) % CIVIL_SHIRTS,
    pants: (h >>> 10) % CIVIL_PANTS,
    hair: (h >>> 14) % HAIR.length,
    skin: (h >>> 18) % SKIN.length,
    hat: hatRoll < 11 ? 0 : hatRoll < 14 ? 1 : 2,
    hatC: (h >>> 22) % CIVIL_HATS,
  };
  if (role === DRESS_POLICE) return { ...dress, shirt: SHIRT_POLICE, pants: PANTS_POLICE, hat: 1, hatC: HAT_POLICE };
  if (role === DRESS_SWAT) return { ...dress, shirt: SHIRT_SWAT, pants: PANTS_SWAT, hat: 3, hatC: HAT_SWAT };
  if (role === DRESS_RESERVIST) return { ...dress, shirt: SHIRT_RESERVIST, pants: PANTS_RESERVIST, hat: 1, hatC: HAT_RESERVIST };
  if (role === DRESS_SOLDIER) return { ...dress, shirt: SHIRT_SOLDIER, pants: PANTS_SOLDIER, hat: 3, hatC: HAT_SOLDIER };
  if (role === DRESS_MEDIC) return { ...dress, shirt: SHIRT_MEDIC, pants: PANTS_MEDIC, hat: 0, hatC: 0 };
  return dress;
}

interface StampParts {
  dir: number;
  legs: number;
  shirt: number;
  pants: number;
  hair: number;
  skin: number;
  hat: number;
  hatC: number;
  zombie: number;
  weapon: number;
  pale: number;
  stain: number;
}

/** Mixed radix, so each part has its own place. Stays under 2^53. */
function stampKey(p: StampParts): number {
  let k = p.dir;
  let m = 8;
  k += p.legs * m; m *= 3;
  k += p.shirt * m; m *= 32;
  k += p.pants * m; m *= 16;
  k += p.hair * m; m *= 16;
  k += p.skin * m; m *= 16;
  k += p.hat * m; m *= 4;
  k += p.hatC * m; m *= 16;
  k += p.zombie * m; m *= 4;
  k += p.weapon * m; m *= 2;
  k += p.pale * m; m *= 2;
  k += p.stain * m;
  return k;
}

function parseHex(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `#rrggbb` or the `rgb()` this file writes. */
function parseColor(c: string): [number, number, number] {
  if (c.startsWith('#')) return parseHex(c);
  const m = c.match(/\d+/g);
  return [Number(m?.[0] ?? 0), Number(m?.[1] ?? 0), Number(m?.[2] ?? 0)];
}

function rgb(r: number, g: number, b: number): string {
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

/** Pull saturation toward grey, then toward `to`. `dark` mixes toward black after that. */
function tint(hex: string, to: readonly [number, number, number], sat: number, mix: number, dark: number): string {
  const [r, g, b] = parseColor(hex);
  const l = (r + g + b) / 3;
  let dr = l + (r - l) * sat;
  let dg = l + (g - l) * sat;
  let db = l + (b - l) * sat;
  dr += (to[0] - dr) * mix;
  dg += (to[1] - dg) * mix;
  db += (to[2] - db) * mix;
  dr *= 1 - dark;
  dg *= 1 - dark;
  db *= 1 - dark;
  return rgb(dr, dg, db);
}

function darken(hex: string, t: number): string {
  const [r, g, b] = parseColor(hex);
  return rgb(r * (1 - t), g * (1 - t), b * (1 - t));
}

/** Trousers are darker than a shirt, and still light enough that a one-pixel tick shows on the ground. */
function lift(hex: string, minL: number): string {
  const [r, g, b] = parseColor(hex);
  const l = (r + g + b) / 3;
  if (l >= minL) return hex;
  const s = minL / (l || 1);
  return rgb(Math.min(255, r * s), Math.min(255, g * s), Math.min(255, b * s));
}

interface Resolved {
  shirt: string;
  pants: string;
  hair: string;
  skin: string;
  hat: string;
  hatKind: number;
  /** The zombie's own colour, stroked on the head. Null for the living. */
  cue: string | null;
  cross: boolean;
  /** 0 for the living. Otherwise `stainPattern`. */
  stain: number;
  /** Arms out in front, and a shambling step. */
  reaching: boolean;
}

/** A hint of the cue in the cloth, then held up so a zombie is not dimmer than the street. */
const ZWASH = [
  null,
  { to: P.ZOMBIE_RGB, sat: 0.32, mix: 0.16, cloth: 168, cue: P.ZOMBIE },
  { to: [106, 35, 40] as const, sat: 0.3, mix: 0.2, cloth: 158, cue: P.ZOMBIE_DORMANT },
  { to: [212, 154, 158] as const, sat: 0.5, mix: 0.1, cloth: 178, cue: P.ZOMBIE_INTACT },
] as const;

function resolve(ix: DressIndices, zombie: number, pale: boolean, stain: number): Resolved {
  let shirt: string = SHIRTS[ix.shirt]!;
  let pants: string = PANTS[ix.pants]!;
  let hair: string = HAIR[ix.hair]!;
  let skin: string = SKIN[ix.skin]!;
  let hat: string = HATS[ix.hatC]!;
  if (pale) shirt = tint(shirt, parseHex(P.INFECTED_PALE), 0.4, 0.82, 0);
  const z = ZWASH[zombie];
  if (z) {
    // The outfit they died in, washed out, still bright. Skin is the dead palette.
    shirt = lift(tint(shirt, z.to, z.sat, z.mix, 0), z.cloth);
    pants = lift(tint(pants, z.to, z.sat, z.mix, 0), 120);
    hair = lift(tint(hair, [150, 154, 142], 0.22, 0.65, 0), 88);
    hat = lift(tint(hat, z.to, z.sat, z.mix, 0), 130);
    skin = DEAD_SKIN[ix.skin % DEAD_SKIN.length]!;
  } else pants = lift(pants, 108);
  return {
    shirt, pants, hair, skin, hat, hatKind: ix.hat, cue: z ? z.cue : null,
    cross: ix.shirt === SHIRT_MEDIC, stain: z ? stain : 0, reaching: !!z,
  };
}

/** The near-zoom zombie, for tests: faded outfit, dead skin, stains. `kind` is 1 awake, 2 dormant, 3 intact. */
export function zombieCloth(id: number, role: number, kind: number): { shirt: string; skin: string; stain: number } {
  const ix = dressIndices(id, role);
  const look = resolve(ix, kind, false, stainPattern(id));
  return { shirt: look.shirt, skin: look.skin, stain: look.stain };
}

/** One figure, facing +x in local space, inside a stamp of side `s`. */
function paint(g: CanvasRenderingContext2D, s: number, dir: number, look: Resolved, legs: number, weapon: boolean): void {
  g.save();
  // Clip in stamp space, before the facing rotation moves the pen.
  g.beginPath();
  g.rect(0, 0, s, s);
  g.clip();
  g.translate(s / 2, s / 2);
  g.rotate((dir * Math.PI) / 4);
  const headR = Math.max(2.1, s * 0.2);
  const hx = s * 0.1;

  if (legs > 0) {
    g.fillStyle = look.pants;
    // Kept inside the stamp. A zombie shambles: one tick trails and sits wider.
    const back = s * 0.22;
    const spread = s * (look.reaching ? 0.16 : 0.13);
    const len = Math.max(1.8, s * 0.12);
    const thick = Math.max(1.4, s * 0.09);
    const step = s * 0.04;
    const lead = legs === 1 ? step : -step;
    const trail = legs === 1 ? -step : step;
    const drag = look.reaching ? s * 0.05 : 0;
    const sway = look.reaching ? s * 0.04 : 0;
    g.fillRect(-back - lead - len, -spread - thick / 2, len, thick);
    g.fillRect(-back - trail - len - drag, spread + sway - thick / 2, len * (look.reaching ? 0.62 : 1), thick);
  }

  g.fillStyle = look.shirt;
  g.beginPath();
  g.ellipse(-s * 0.02, 0, s * 0.24, s * 0.32, 0, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 1;
  g.strokeStyle = darken(look.shirt, 0.28);
  g.stroke();

  if (look.cross) {
    // A zombie medic keeps the cross, faded, so it is not another stain.
    g.fillStyle = look.reaching ? '#b08986' : P.AMBULANCE_MARK;
    const arm = Math.max(1, s * 0.045);
    const len = Math.max(2.2, s * 0.13);
    g.fillRect(-s * 0.02 - len / 2, -arm / 2, len, arm);
    g.fillRect(-s * 0.02 - arm / 2, -len / 2, arm, len);
  }
  if (look.stain > 0) {
    g.fillStyle = STAIN;
    const places: ReadonlyArray<readonly [number, number]> = [
      [-s * 0.08, -s * 0.1],
      [s * 0.05, s * 0.08],
      [-s * 0.01, s * 0.05],
      [s * 0.07, -s * 0.02],
    ];
    const slot = ((look.stain - 1) >> 1) & 3;
    const mark = (px: number, py: number, tear: boolean) => {
      const w = Math.max(1.4, s * 0.07);
      const h = Math.max(1.2, s * 0.05);
      g.fillRect(px, py, w, h);
      if (tear) g.fillRect(px + w * 0.2, py - h * 0.7, Math.max(1, w * 0.35), h * 1.6);
    };
    const [ax, ay] = places[slot]!;
    mark(ax - s * 0.02, ay, false);
    if (stainCount(look.stain) > 1) {
      const [bx, by] = places[(slot + 2) & 3]!;
      mark(bx, by, true);
    }
  }
  g.fillStyle = look.hatKind === 0 ? look.hair : look.hat;
  g.beginPath();
  g.arc(hx, 0, headR, 0, Math.PI * 2);
  g.fill();
  if (look.hatKind === 1) {
    // A cap: the crown is the hat, a short brim toward the face.
    g.fillStyle = look.hat;
    g.beginPath();
    g.arc(hx - headR * 0.08, 0, headR * 0.98, Math.PI * 0.45, Math.PI * 1.55, false);
    g.fill();
    g.fillRect(hx + headR * 0.2, -headR * 0.55, headR * 0.55, headR * 1.1);
  } else if (look.hatKind === 3) {
    g.fillStyle = look.hat;
    g.beginPath();
    g.arc(hx - headR * 0.12, 0, headR * 1.02, 0, Math.PI * 2);
    g.fill();
  }
  // The face: a small skin dot on the forward edge of the head.
  g.fillStyle = look.skin;
  g.beginPath();
  g.arc(hx + headR * 0.62, 0, Math.max(1, headR * 0.42), 0, Math.PI * 2);
  g.fill();

  if (look.cue) {
    g.strokeStyle = look.cue;
    g.lineWidth = Math.max(1, s * 0.08);
    g.beginPath();
    g.arc(hx, 0, headR + g.lineWidth * 0.6, 0, Math.PI * 2);
    g.stroke();
  }
  if (look.reaching) {
    // Two short ticks ahead of the red ring, uneven, so the silhouette is not a walker.
    // After the ring, or the stroke covers them.
    g.fillStyle = look.skin;
    const thick = Math.max(1.5, s * 0.08);
    const y0 = s * 0.12;
    const x0 = hx + headR * 0.85;
    const room = s / 2 - 0.4 - x0;
    const long = Math.max(1.8, Math.min(s * 0.18, room));
    const short = Math.max(1.3, long * 0.62);
    g.fillRect(x0, -y0 - thick / 2, long, thick);
    g.fillRect(x0 + s * 0.02, y0 - thick / 2, short, thick);
  }
  if (weapon) {
    g.fillStyle = '#14181e';
    const ww = Math.max(2, s * 0.3);
    const wh = Math.max(1, s * 0.065);
    g.fillRect(hx + headR * 0.2, s * 0.14, ww, wh);
  }
  g.restore();
}

class Atlas {
  canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private x = 1;
  private y = 1;
  private rowH = 0;
  private readonly index = new Map<number, { x: number; y: number }>();

  constructor(private readonly cell: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 512;
    const g = this.canvas.getContext('2d');
    if (!g) throw new Error('dress atlas');
    this.g = g;
  }

  stamp(key: number, draw: (g: CanvasRenderingContext2D) => void): { x: number; y: number } {
    const hit = this.index.get(key);
    if (hit) return hit;
    const s = this.cell;
    if (this.x + s + 1 > this.canvas.width) {
      this.x = 1;
      this.y += this.rowH + 1;
      this.rowH = 0;
    }
    if (this.y + s + 1 > this.canvas.height) this.grow();
    this.g.save();
    this.g.translate(this.x, this.y);
    draw(this.g);
    this.g.restore();
    const rec = { x: this.x, y: this.y };
    this.index.set(key, rec);
    this.x += s + 1;
    if (s > this.rowH) this.rowH = s;
    return rec;
  }

  private grow(): void {
    const next = document.createElement('canvas');
    next.width = this.canvas.width;
    next.height = this.canvas.height * 2;
    const ng = next.getContext('2d');
    if (!ng) throw new Error('dress atlas');
    ng.drawImage(this.canvas, 0, 0);
    this.canvas = next;
    this.g = ng;
  }
}

// The bitten ring, the same curve as the dot's (renderer.ts drawAgents).
const TURN_SLOW = 1200;
const PULSE_SLOW_MS = 3200;
const PULSE_FAST_MS = 260;
const RING_LEVELS = 6;
const FREEZE_PULSE_MS = 1600;
const STEP_MS = 180; // one beat of the walk, wall time
const MOVE_MIN = 0.015; // m: below this a frame is standing still
const MOVE_MAX = 8; // m: a jump (indoors, a car) is not a step

/** Near-zoom people. Stamps are built once per figure and reused. */
export class Dresser {
  private readonly atlases = new Map<number, Atlas>();
  private prevSim = new Float32Array(0);
  private prevZ = new Float32Array(0);
  private simSeen = new Uint8Array(0);
  private zSeen = new Uint8Array(0);
  private zHead = new Float32Array(0);
  private turnPhase = new Float32Array(0);
  private lastPulseMs = 0;

  draw(
    g: CanvasRenderingContext2D,
    frame: FrameSnapshot,
    cam: Camera,
    dpr: number,
    wallMs: number,
    simXY: Float32Array,
    zombieXY: Float32Array,
    infectedStyle: 'ring' | 'fill' | 'off',
  ): void {
    const span = figurePx(cam.scale, dpr);
    const atlas = this.atlas(span);
    g.setTransform(1, 0, 0, 1, 0, 0);
    const smooth = g.imageSmoothingEnabled;
    g.imageSmoothingEnabled = false;
    const w = g.canvas.width;
    const h = g.canvas.height;
    const sx = (x: number) => cam.toScreenX(x) * dpr;
    const sy = (y: number) => cam.toScreenY(y) * dpr;
    const beat = Math.floor(wallMs / STEP_MS);

    const zk = frame.zombieKind;
    for (let i = 0; i < zk.length; i++) {
      const kind = zk[i]!;
      if (kind === 0) continue;
      const x = zombieXY[i * 2]!;
      const y = zombieXY[i * 2 + 1]!;
      const cx = sx(x);
      const cy = sy(y);
      if (cx < -span || cy < -span || cx > w + span || cy > h + span) continue;
      const moving = this.moving(this.zSeen, this.prevZ, i, x, y);
      const heading = this.zombieHeading(i, x, y, moving);
      const legs = moving ? ((beat + i) & 1) + 1 : 0;
      const zombie = kind === ZOMBIE_DORMANT ? 2 : kind === ZOMBIE_INTACT ? 3 : 1;
      const was = frame.zombieWas[i] ?? -1;
      const clothId = was >= 0 ? was : i;
      this.blit(
        g, atlas, span, cx, cy, clothId, frame.zombieRole[i] ?? DRESS_CIVILIAN, dirOf(heading), legs, zombie, 0, 0, 1,
        stainPattern(clothId),
      );
    }

    const k = frame.simKind;
    const f = frame.simFlags;
    const role = frame.simRole;
    const hd = frame.simHeading;
    const pale = infectedStyle === 'fill';
    const frozenAlpha = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin((wallMs / FREEZE_PULSE_MS) * Math.PI * 2));
    const drawLiving = (frozen: boolean, promoted: boolean) => {
      for (let i = 0; i < k.length; i++) {
        const kind = k[i]!;
        if (kind === SIM_HIDDEN) continue;
        if ((kind === SIM_PROMOTED) !== promoted) continue;
        if (((f[i]! & SIM_FROZEN) !== 0) !== frozen) continue;
        const x = simXY[i * 2]!;
        const y = simXY[i * 2 + 1]!;
        const cx = sx(x);
        const cy = sy(y);
        if (cx < -span || cy < -span || cx > w + span || cy > h + span) continue;
        const moving = this.moving(this.simSeen, this.prevSim, i, x, y);
        const legs = moving ? ((beat + i) & 1) + 1 : 0;
        const scale = promoted ? 1.12 : 1;
        this.blit(
          g, atlas, span, cx, cy, i, role[i] ?? DRESS_CIVILIAN, dirOf(hd[i]!), legs, 0,
          f[i]! & SIM_ARMED ? 1 : 0, pale && f[i]! & SIM_INFECTED ? 1 : 0, scale, 0,
        );
      }
    };
    // Frozen ordinary people dim, as the dots do. Named people stay full strength and on top.
    drawLiving(false, false);
    g.globalAlpha = frozenAlpha;
    drawLiving(true, false);
    g.globalAlpha = 1;
    g.imageSmoothingEnabled = true;
    drawLiving(false, true);
    drawLiving(true, true);
    g.imageSmoothingEnabled = false;

    const fighting = new Path2D();
    let anyFight = false;
    for (let i = 0; i < k.length; i++) {
      if (k[i] === SIM_HIDDEN || !(f[i]! & SIM_FIGHTING)) continue;
      const cx = sx(simXY[i * 2]!);
      const cy = sy(simXY[i * 2 + 1]!);
      if (cx < -span || cy < -span || cx > w + span || cy > h + span) continue;
      const rr = span * (k[i] === SIM_PROMOTED ? 0.58 : 0.52);
      fighting.moveTo(cx + rr, cy);
      fighting.arc(cx, cy, rr, 0, Math.PI * 2);
      anyFight = true;
    }
    if (anyFight) {
      g.strokeStyle = P.FIGHT;
      g.lineWidth = Math.max(1, 0.9 * dpr);
      g.stroke(fighting);
    }

    if (infectedStyle === 'ring') this.drawRings(g, frame, simXY, sx, sy, span, w, h, wallMs);

    g.font = `${11 * dpr}px ui-monospace, Menlo, Consolas, monospace`;
    g.fillStyle = P.LABEL;
    g.textBaseline = 'middle';
    for (const r of frame.roster) {
      if (k[r.id] !== SIM_PROMOTED) continue;
      g.fillText(r.name, sx(simXY[r.id * 2]!) + span * 0.62, sy(simXY[r.id * 2 + 1]!));
    }

    g.imageSmoothingEnabled = smooth;
    this.commitSims(k, simXY);
    this.commitZombies(zk, zombieXY);
  }

  private blit(
    g: CanvasRenderingContext2D,
    atlas: Atlas,
    span: number,
    cx: number,
    cy: number,
    id: number,
    role: number,
    dir: number,
    legs: number,
    zombie: number,
    weapon: number,
    pale: number,
    scale: number,
    stain: number,
  ): void {
    const ix = dressIndices(id, role);
    const key = stampKey({
      dir, legs, shirt: ix.shirt, pants: ix.pants, hair: ix.hair, skin: ix.skin,
      hat: ix.hat, hatC: ix.hatC, zombie, weapon, pale, stain,
    });
    const rec = atlas.stamp(key, (sg) => paint(sg, span, dir, resolve(ix, zombie, pale === 1, stain), legs, weapon === 1));
    const dest = span * scale;
    g.drawImage(atlas.canvas, rec.x, rec.y, span, span, cx - dest / 2, cy - dest / 2, dest, dest);
    if (scale > 1) {
      g.strokeStyle = P.PROMOTED;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(cx, cy, dest * 0.5, 0, Math.PI * 2);
      g.stroke();
    }
  }

  private drawRings(
    g: CanvasRenderingContext2D,
    frame: FrameSnapshot,
    simXY: Float32Array,
    sx: (x: number) => number,
    sy: (y: number) => number,
    span: number,
    w: number,
    h: number,
    wallMs: number,
  ): void {
    const k = frame.simKind;
    const f = frame.simFlags;
    const dt = this.lastPulseMs === 0 ? 0 : Math.min(200, wallMs - this.lastPulseMs);
    this.lastPulseMs = wallMs;
    if (this.turnPhase.length < k.length) {
      const grown = new Float32Array(k.length);
      grown.set(this.turnPhase);
      this.turnPhase = grown;
    }
    const levels = Array.from({ length: RING_LEVELS }, () => new Path2D());
    for (let i = 0; i < k.length; i++) {
      if (k[i] === SIM_HIDDEN || !(f[i]! & SIM_INFECTED)) continue;
      const left = Math.min(1, frame.simTurnIn[i]! / TURN_SLOW);
      this.turnPhase[i] = (this.turnPhase[i]! + dt / (PULSE_FAST_MS * (PULSE_SLOW_MS / PULSE_FAST_MS) ** left)) % 1;
      const cx = sx(simXY[i * 2]!);
      const cy = sy(simXY[i * 2 + 1]!);
      if (cx < -span * 2 || cy < -span * 2 || cx > w + span * 2 || cy > h + span * 2) continue;
      const depth = 0.9 * 0.06 ** left;
      const a = 1 - depth * (0.5 + 0.5 * Math.cos(this.turnPhase[i]! * Math.PI * 2));
      const breath = 0.5 - 0.5 * Math.cos(this.turnPhase[i]! * Math.PI * 2);
      const r = span * (0.62 + 0.1 * depth * breath);
      const p = levels[Math.min(RING_LEVELS - 1, Math.floor(a * RING_LEVELS))]!;
      p.moveTo(cx + r, cy);
      p.arc(cx, cy, r, 0, Math.PI * 2);
    }
    g.strokeStyle = P.INFECTED;
    g.lineWidth = 1.5;
    levels.forEach((p, l) => {
      g.globalAlpha = (l + 1) / RING_LEVELS;
      g.stroke(p);
    });
    g.globalAlpha = 1;
  }

  private atlas(span: number): Atlas {
    let a = this.atlases.get(span);
    if (!a) {
      a = new Atlas(span);
      this.atlases.set(span, a);
    }
    return a;
  }

  private moving(seen: Uint8Array, prev: Float32Array, i: number, x: number, y: number): boolean {
    if (!seen[i]) return false;
    const dx = x - prev[i * 2]!;
    const dy = y - prev[i * 2 + 1]!;
    const d2 = dx * dx + dy * dy;
    return d2 > MOVE_MIN * MOVE_MIN && d2 < MOVE_MAX * MOVE_MAX;
  }

  /** The way it was last walking; a hash until it has moved, so a still zombie is not all facing east. */
  private zombieHeading(i: number, x: number, y: number, moving: boolean): number {
    if (this.zHead.length <= i) {
      const n = new Float32Array(Math.max(i + 1, this.zSeen.length));
      n.set(this.zHead);
      for (let k = this.zHead.length; k < n.length; k++) n[k] = ((dressHash(k) % 8) * Math.PI) / 4;
      this.zHead = n;
    }
    if (moving) this.zHead[i] = Math.atan2(y - this.prevZ[i * 2 + 1]!, x - this.prevZ[i * 2]!);
    return this.zHead[i]!;
  }

  private commitSims(kind: Uint8Array, xy: Float32Array): void {
    const n = kind.length;
    if (this.simSeen.length < n) {
      const s = new Uint8Array(n);
      s.set(this.simSeen);
      this.simSeen = s;
    }
    if (this.prevSim.length < xy.length) {
      const p = new Float32Array(xy.length);
      p.set(this.prevSim);
      this.prevSim = p;
    }
    for (let i = 0; i < n; i++) {
      if (!kind[i]) continue;
      this.prevSim[i * 2] = xy[i * 2]!;
      this.prevSim[i * 2 + 1] = xy[i * 2 + 1]!;
      this.simSeen[i] = 1;
    }
  }

  private commitZombies(kind: Uint8Array, xy: Float32Array): void {
    const n = kind.length;
    if (this.zSeen.length < n) {
      const s = new Uint8Array(n);
      s.set(this.zSeen);
      this.zSeen = s;
    }
    if (this.prevZ.length < xy.length) {
      const p = new Float32Array(xy.length);
      p.set(this.prevZ);
      this.prevZ = p;
    }
    for (let i = 0; i < n; i++) {
      if (!kind[i]) continue;
      this.prevZ[i * 2] = xy[i * 2]!;
      this.prevZ[i * 2 + 1] = xy[i * 2 + 1]!;
      this.zSeen[i] = 1;
    }
  }
}
