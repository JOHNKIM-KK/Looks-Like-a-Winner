import { INCIDENT_TUNING, type Dismount, type DismountCause } from "@/lib/incidents";
import { cameraFromLook, type CameraLook } from "./cameraState";
import { BIKE_SWAP_S, type Heading } from "./fallenHorse";
import { PROJECTION_CENTER, REFERENCE, type Rect } from "./stage";
import type { Camera } from "./track";

/**
 * Picture-in-picture replay of an incident: which one is on, how far it has faded in, where the
 * inset sits on screen, and where its camera looks. Pure, so the renderer only draws it.
 */

export type InsetKind = DismountCause | "bike";

export const INSET_LABEL: Record<InsetKind, string> = {
  collision: "낙마",
  titan: "거인 난입",
  sweep: "거인 역주행",
  graze: "풀 뜯기",
  bike: "오토바이",
};

/**
 * Race seconds. The race is precomputed, so an inset can open before its incident. The giant's
 * cues open just before it comes on, and hold until its jockeys are up and running, bikes included.
 */
export const INSET_TIMING = {
  lead: {
    collision: 0.8,
    titan: INCIDENT_TUNING.titanRunInS + 0.4,
    sweep: INCIDENT_TUNING.sweepRunInS + 0.4,
    graze: 0.6,
    bike: 0.5,
  } satisfies Record<InsetKind, number>,
  /** After the dismount, after the bike arrives, or after the sweep's last hit. */
  hold: { collision: 4.5, titan: 5.5, sweep: 5.5, graze: 4.5, bike: 3.5 } satisfies Record<InsetKind, number>,
  fadeIn: 0.35,
  fadeOut: 0.45,
} as const;

export type InsetCue = {
  /** Lane number of the dismounted jockey the inset follows. */
  number: number;
  kind: InsetKind;
  start: number;
  end: number;
};

/**
 * One cue per dismount, plus one for a bike's arrival. The giant's cue already holds through the
 * bike, so its jockeys get no bike cue. A sweep is one cue on the first jockey hit, held past the last.
 * Sorted by start.
 */
export function insetCues(horses: readonly { number: number; dismount: Dismount | null }[]): InsetCue[] {
  const cues: InsetCue[] = [];
  const cue = (number: number, kind: InsetKind, at: number, until = at) =>
    cues.push({ number, kind, start: at - INSET_TIMING.lead[kind], end: until + INSET_TIMING.hold[kind] });
  const swept: { number: number; time: number }[] = [];
  for (const { number, dismount } of horses) {
    if (!dismount) continue;
    if (dismount.cause === "sweep") {
      swept.push({ number, time: dismount.time });
      continue;
    }
    cue(number, dismount.cause, dismount.time);
    if (dismount.mode === "bike" && dismount.cause !== "titan") cue(number, "bike", dismount.time + BIKE_SWAP_S);
  }
  const first = swept.reduce<{ number: number; time: number } | null>((best, hit) => (!best || hit.time < best.time ? hit : best), null);
  if (first) cue(first.number, "sweep", first.time, Math.max(...swept.map((hit) => hit.time)));
  return cues.sort((a, b) => a.start - b.start);
}

export type InsetFrame = { cue: InsetCue; reveal: number };

/**
 * The newest cue covering `time` owns the inset. A cue that starts while another is showing takes
 * over without fading out, so the fade-in counts from the first cue of the overlapping run.
 */
export function insetAt(cues: readonly InsetCue[], time: number): InsetFrame | null {
  let active: InsetCue | null = null;
  let runStart = -Infinity;
  let runEnd = -Infinity;
  for (const cue of cues) {
    if (cue.start > time) break;
    if (cue.start > runEnd) runStart = cue.start;
    runEnd = Math.max(runEnd, cue.end);
    if (cue.end > time) active = cue;
  }
  if (!active) return null;
  const fadeIn = clamp01((time - runStart) / INSET_TIMING.fadeIn);
  const fadeOut = clamp01((active.end - time) / INSET_TIMING.fadeOut);
  return { cue: active, reveal: Math.min(fadeIn, fadeOut) };
}

/** Reference units, measured from the HUD rect like the rest of the overlay. */
export const INSET_LAYOUT = {
  widthShare: 0.3,
  /** Keeps a short, wide phone from giving the inset most of the height. */
  maxHeightShare: 0.38,
  /** Clears the volume control in the top-right corner. */
  top: 64,
  right: 18,
  /** The inset slides in from the right by this much while it fades. */
  slide: 36,
} as const;

/** Where the 16:9 inset sits, in reference units, and its opacity. */
export function insetPlacement(hud: Rect, reveal: number): { rect: Rect; alpha: number } {
  const width = Math.min(hud.width * INSET_LAYOUT.widthShare, (hud.height * INSET_LAYOUT.maxHeightShare * 16) / 9);
  const height = (width * 9) / 16;
  const eased = smoothstep(reveal);
  const x = hud.x + hud.width - INSET_LAYOUT.right - width + (1 - eased) * INSET_LAYOUT.slide;
  return { rect: { x, y: hud.y + INSET_LAYOUT.top, width, height }, alpha: eased };
}

/** Engine px (37.42 per m). A trackside camera a little behind the subject. */
export const INSET_CAMERA = {
  distance: 240,
  /** Extra distance per px between the jockey and his horse or the giant, so both fit across the frame. */
  spreadDistance: 1.2,
  /** The partner leaves the frame once it is this far from the jockey. */
  partnerRange: [220, 420] as const,
  /** The sweeping giant stays in the shot while it ploughs back through the field. */
  sweepRange: [700, 1500] as const,
  /** The giant is tall, so its shot pulls back. Once it has gone the shot pushes in on the jockey. */
  titanDistance: 1150,
  afterTitanDistance: 520,
  elevation: 15,
  /** Degrees the camera swings from square-on toward behind the subject. Near square-on keeps along-track gaps across the frame. */
  behind: 12,
  focalLength: 1400,
  /** Screen height share where the target's ground point lands, so the jockey above it sits mid-frame. */
  groundAt: 0.66,
} as const;

/** The inset's projection: the look tilted up so the ground point sits low, and sprites free to grow up close. */
export function insetCamera(look: CameraLook): Camera {
  const camera = cameraFromLook(look);
  const drop = INSET_CAMERA.groundAt * REFERENCE.height - PROJECTION_CENTER.y;
  return { ...camera, pitch: camera.pitch - Math.atan2(drop, look.focalLength), maxScale: Number.POSITIVE_INFINITY };
}

/**
 * Camera look for the inset. `side` is +1 for the outside of the track, -1 for the infield.
 * `other` is the riderless horse or the giant, framed with the jockey while it is close. The bike
 * shot stays on the bike.
 */
export function insetLook(kind: InsetKind, subject: Heading, other: { x: number; y: number } | null, side: 1 | -1): CameraLook {
  const C = INSET_CAMERA;
  const partner = kind === "bike" ? null : other;
  const spread = partner ? Math.hypot(partner.x - subject.x, partner.y - subject.y) : 0;
  const [near, far] = kind === "sweep" ? C.sweepRange : C.partnerRange;
  const weight = partner ? 1 - clamp01((spread - near) / (far - near)) : 0;
  const targetX = subject.x + (partner ? (partner.x - subject.x) * 0.5 * weight : 0);
  const targetY = subject.y + (partner ? (partner.y - subject.y) * 0.5 * weight : 0);
  const length = Math.hypot(subject.tx, subject.ty) || 1;
  const tx = subject.tx / length;
  const ty = subject.ty / length;
  // (-ty, tx) points away from the bend center, out of the oval.
  const behind = (C.behind * Math.PI) / 180;
  const toCameraX = side * -ty * Math.cos(behind) - tx * Math.sin(behind);
  const toCameraY = side * tx * Math.cos(behind) - ty * Math.sin(behind);
  const giant = kind === "titan" || kind === "sweep";
  const base = giant ? (other ? C.titanDistance : C.afterTitanDistance) : C.distance;
  return {
    targetX,
    targetY,
    distance: base + spread * weight * C.spreadDistance,
    azimuth: (Math.atan2(-toCameraX, -toCameraY) * 180) / Math.PI,
    elevation: C.elevation,
    focalLength: C.focalLength,
  };
}

/** Wall seconds for the inset camera to close most of the gap to where it wants to be. */
const EASE_TAU_S = 0.25;

/**
 * Eases one look toward another over `dt` wall seconds. The target is not eased: the jockey's path is
 * already smooth, and easing it would leave a running jockey behind. Azimuth takes the short way round.
 */
export function easeLook(from: CameraLook, to: CameraLook, dt: number): CameraLook {
  const k = 1 - Math.exp(-Math.max(0, dt) / EASE_TAU_S);
  const turn = ((((to.azimuth - from.azimuth) % 360) + 540) % 360) - 180;
  return {
    targetX: to.targetX,
    targetY: to.targetY,
    distance: from.distance + (to.distance - from.distance) * k,
    azimuth: from.azimuth + turn * k,
    elevation: from.elevation + (to.elevation - from.elevation) * k,
    focalLength: from.focalLength + (to.focalLength - from.focalLength) * k,
  };
}

/** Which side of the track a camera at (x, y) is on, seen from `subject`. */
export function sideOf(subject: Heading, x: number, y: number): 1 | -1 {
  return (x - subject.x) * -subject.ty + (y - subject.y) * subject.tx >= 0 ? 1 : -1;
}

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function smoothstep(value: number) {
  const x = clamp01(value);
  return x * x * (3 - 2 * x);
}
