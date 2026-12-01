import { describe, expect, it } from "vitest";
import { INCIDENT_TUNING, type Dismount } from "@/lib/incidents";
import { BIKE_SWAP_S } from "./fallenHorse";
import { INSET_CAMERA, INSET_LABEL, INSET_TIMING, easeLook, insetAt, insetCues, insetLook, insetPlacement, sideOf } from "./eventInset";

const dismount = (time: number, cause: Dismount["cause"], mode: Dismount["mode"] = "run"): Dismount => ({
  time,
  cause,
  mode,
  horseAt: { progress: 0.3, lane: 2 },
});

describe("which incident the inset shows", () => {
  it("shows nothing in a race without dismounts", () => {
    const cues = insetCues([{ number: 1, dismount: null }]);
    expect(insetAt(cues, 10)).toBeNull();
  });

  it("opens before the dismount, holds, then closes", () => {
    const cues = insetCues([{ number: 3, dismount: dismount(10, "collision") }]);
    expect(insetAt(cues, 10 - INSET_TIMING.lead.collision - 0.01)).toBeNull();
    expect(insetAt(cues, 10)).toMatchObject({ cue: { number: 3, kind: "collision" }, reveal: 1 });
    expect(insetAt(cues, 10 + INSET_TIMING.hold.collision + 0.01)).toBeNull();
  });

  it("fades in from the start and out at the end", () => {
    const cues = insetCues([{ number: 3, dismount: dismount(10, "graze") }]);
    const start = 10 - INSET_TIMING.lead.graze;
    const end = 10 + INSET_TIMING.hold.graze;
    expect(insetAt(cues, start + INSET_TIMING.fadeIn / 2)?.reveal).toBeCloseTo(0.5);
    expect(insetAt(cues, end - INSET_TIMING.fadeOut / 2)?.reveal).toBeCloseTo(0.5);
  });

  it("lets a newer incident take over without fading out", () => {
    const cues = insetCues([
      { number: 1, dismount: dismount(10, "collision") },
      { number: 5, dismount: dismount(16, "titan") },
    ]);
    const handover = 16 - INSET_TIMING.lead.titan + 0.01;
    expect(insetAt(cues, handover)).toMatchObject({ cue: { number: 5, kind: "titan" }, reveal: 1 });
  });

  it("opens on the giant before it comes on and holds on its jockey through the bike's arrival", () => {
    const cues = insetCues([{ number: 5, dismount: dismount(20, "titan", "bike") }]);
    expect(cues).toHaveLength(1);
    const enterAt = 20 - INCIDENT_TUNING.titanRunInS;
    expect(insetAt(cues, enterAt - 0.05)?.cue.kind).toBe("titan");
    expect(insetAt(cues, 20 + BIKE_SWAP_S + 2)).toMatchObject({ cue: { number: 5, kind: "titan" }, reveal: 1 });
  });

  it("shows a sweep as one shot on the first jockey hit, held past the last", () => {
    const cues = insetCues([
      { number: 1, dismount: dismount(11.4, "sweep", "bike") },
      { number: 2, dismount: dismount(10.8, "sweep", "super") },
      { number: 3, dismount: dismount(11.9, "sweep", "run") },
    ]);
    expect(cues).toEqual([{ number: 2, kind: "sweep", start: 10.8 - INSET_TIMING.lead.sweep, end: 11.9 + INSET_TIMING.hold.sweep }]);
    expect(INSET_LABEL.sweep).toBe("거인 역주행");
  });

  it("fades in again for an incident after the inset has closed", () => {
    const cues = insetCues([
      { number: 1, dismount: dismount(10, "collision") },
      { number: 5, dismount: dismount(30, "graze") },
    ]);
    expect(insetAt(cues, 30 - INSET_TIMING.lead.graze + 0.01)?.reveal).toBeLessThan(0.1);
  });

  it("follows a bike jockey into the summon with its own label", () => {
    const cues = insetCues([{ number: 4, dismount: dismount(10, "graze", "bike") }]);
    const arrival = 10 + BIKE_SWAP_S;
    expect(insetAt(cues, arrival)).toMatchObject({ cue: { number: 4, kind: "bike" }, reveal: 1 });
    expect(INSET_LABEL[insetAt(cues, arrival)!.cue.kind]).toBe("오토바이");
    expect(insetAt(cues, arrival + INSET_TIMING.hold.bike - 0.01)?.cue.kind).toBe("bike");
  });
});

describe("where the inset sits", () => {
  const hud = { x: 0, y: 0, width: 1600, height: 900 };

  it("is 16:9, top right, and clear of the rank board", () => {
    const { rect, alpha } = insetPlacement(hud, 1);
    expect(alpha).toBe(1);
    expect(rect.width / rect.height).toBeCloseTo(16 / 9);
    expect(rect.width).toBeCloseTo(480);
    expect(rect.x + rect.width).toBeCloseTo(1600 - 18);
    // Rank board ends at x 762; the commentary ticker starts 118 above the bottom.
    expect(rect.x).toBeGreaterThan(762);
    expect(rect.y + rect.height).toBeLessThan(900 - 118);
  });

  it("slides in from the right while it fades in", () => {
    const shown = insetPlacement(hud, 1).rect;
    const entering = insetPlacement(hud, 0.2);
    expect(entering.alpha).toBeLessThan(1);
    expect(entering.rect.x).toBeGreaterThan(shown.x);
  });

  it("keeps a short, wide phone HUD from giving the inset most of the height", () => {
    const phone = { x: -150, y: 0, width: 1900, height: 900 };
    expect(insetPlacement(phone, 1).rect.height).toBeLessThanOrEqual(900 * 0.38 + 1e-6);
  });
});

describe("where the inset camera looks", () => {
  const jockey = { x: 1000, y: 200, tx: 1, ty: 0 };

  it("frames the jockey alone when nothing is close", () => {
    const look = insetLook("collision", jockey, null, 1);
    expect(look).toMatchObject({ targetX: 1000, targetY: 200, distance: INSET_CAMERA.distance });
  });

  it("frames the jockey and a nearby horse together, then drops the horse once it is far", () => {
    const near = insetLook("collision", jockey, { x: 900, y: 200 }, 1);
    expect(near.targetX).toBeCloseTo(950);
    expect(near.distance).toBeGreaterThan(INSET_CAMERA.distance);
    const far = insetLook("collision", jockey, { x: 0, y: 200 }, 1);
    expect(far.targetX).toBe(1000);
  });

  it("stays on the bike", () => {
    expect(insetLook("bike", jockey, { x: 900, y: 200 }, 1).targetX).toBe(1000);
  });

  it("stands on the side it is told, a little behind the jockey", () => {
    for (const side of [1, -1] as const) {
      const look = insetLook("graze", jockey, null, side);
      const rad = (look.azimuth * Math.PI) / 180;
      // The camera sits at target - (sin, cos) * distance.
      const cameraX = look.targetX - Math.sin(rad) * look.distance;
      const cameraY = look.targetY - Math.cos(rad) * look.distance;
      expect(sideOf(jockey, cameraX, cameraY)).toBe(side);
      expect(cameraX).toBeLessThan(jockey.x);
    }
  });

  it("eases distance and turns the short way round", () => {
    const from = insetLook("collision", jockey, null, 1);
    const to = { ...from, azimuth: from.azimuth + 350, distance: from.distance * 2 };
    const eased = easeLook(from, to, 0.05);
    expect(eased.distance).toBeGreaterThan(from.distance);
    expect(eased.distance).toBeLessThan(to.distance);
    expect(eased.azimuth).toBeLessThan(from.azimuth);
    expect(eased.azimuth).toBeGreaterThan(from.azimuth - 10);
  });
});
