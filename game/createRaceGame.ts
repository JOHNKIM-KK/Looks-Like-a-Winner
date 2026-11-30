import Phaser from "phaser";
import { skillById } from "@/lib/skills";
import { GALLOP_PLAYBACK, SKILL_WINDOW, laneAt, type RaceHorse, type RaceResult, type SkillCutin } from "@/lib/race";
import {
  BANNER_HOLD,
  BEAT_FOCUS,
  FOCUS_ZOOM,
  HORSE_UNIT,
  INTRO,
  PAYOFF_HOLD,
  ZOOM_IN,
  ZOOM_OUT,
  beatAt,
  type ShowBeat,
} from "@/game/skillShow";
import { endRaceAudio, prepareRaceAudio, raceAudioFrame } from "@/game/audio/engine";
import { projectWithCamera, presentationLogical, finishGoalX, finishOuterLogical, segmentAt, segmentEnds, LANE_GAP, type Camera } from "@/game/track";
import {
  FINISH_START,
  advanceFinish,
  boardDue,
  captionCue,
  captionText,
  clearOfLineCamera,
  finishCamera,
  finishCourseForRace,
  finishPlanForRace,
  gallopOut,
  presentationBoard,
  showsOuterRail,
  showsPhotoFinish,
  timeScale,
  toGoAt,
  type CaptionCue,
  type FinishState,
} from "@/game/finishSequence";
import {
  createInitialState,
  nextCameraState,
  getCameraLookForState,
  cameraFromLook,
  shouldScaleHorseInCorner,
  type CameraLook,
  type CameraState,
  type CameraStateName,
  type RaceSnapshot,
} from "@/game/cameraState";
import {
  advanceCameraPresentation,
  cameraBlendProgress,
  createCameraPresentation,
  type CameraPresentation,
} from "@/game/cameraBlend";
import {
  frameHorseLook,
  createFrameMemory,
  framingRuleFor,
  grassBelowRailFraction,
  horseFit,
  requiredFrameSubjects,
  resetFrameIncludes,
  type FrameMemory,
} from "@/game/cameraFrame";
import { cameraConfig } from "@/game/cameraConfig";
import { laneColorValue, laneNumberInk } from "@/game/laneColors";
import { BACKDROP, HORSE_PX_PER_M, LOGICAL_PER_METER, horseSpriteScale } from "@/game/artScale";
import { createHorseCoatLibrary, type HorseCoatLibrary } from "@/game/horseCoat";
import {
  HORSE_ANGLES,
  cameraElevationDeg,
  gallopFrame,
  headingView,
  IDLE_FRAME,
  glyphFontPx,
  glyphHeightPx,
  glyphRaster,
  multiplyTint,
  pickHorseAngle,
  plateScreenOffset,
  type HorseAngle,
  type PickedAngle,
} from "@/game/horseVisual";
import {
  assignHorseSheet,
  assignRiderSheet,
  createMountedSlots,
  horseSheetKey,
  type MountedSlots,
  type SpriteSheetRef,
} from "@/game/mountedPair";
import { RIDE_ANGLES, ridePose } from "@/game/jockeyRide";
import { paintGallop } from "@/game/spriteFrames";
import { bodyAt, hitStops, stampWord, titanAt, FOOT_START_S, GRAB_CLOSE_S } from "@/game/fallenHorse";
import { sheetsNeeded, type EventSheetId, type EventSheets } from "@/game/eventSheets";
import { eventTextureBytes, loadEventSheets, removeEventTextures } from "@/game/eventLoader";
import {
  buildIncidentTextures,
  createRig,
  footAnimRate,
  grabHandDelta,
  paintBodyClip,
  paintJockey,
  paintTitan,
  preloadFootSheets,
  trailTimes,
  type IncidentRig,
  type MountLayers,
} from "@/game/incidentView";
import { disableRideLayer } from "@/game/mountedPair";
import { createTrackRenderer, trackViewFor } from "@/game/trackRenderer";
import { INTRO_END, INTRO_SKIP_TO, introCamera, introGateSwap, introLine, introShowsStands } from "@/game/droneIntro";
import { createGatePlate, preloadGatePlates } from "@/game/gatePlate";
import { BELL_AT, clearOfStall, countdownLabel, doorState, gateCamera, gateOffset, gatePlateAlpha } from "@/game/gateStart";
import type { GateView } from "@/game/gateViews";
import { overlayLayout, type RaceOverlaySnapshot } from "@/game/overlayLayout";
import { orderByPresentation } from "@/game/rankOrder";
import { PROJECTION_CENTER, REFERENCE, type LandscapeStage, type Rect, type Stage } from "@/game/stage";
import { INSET_LABEL, easeLook, insetAt, insetCamera as insetProjection, insetCues, insetLook, insetPlacement, sideOf, type InsetCue } from "@/game/eventInset";
import { createInsetFrame } from "@/game/insetFrame";

type Hooks = {
  onComment: (message: string) => void;
  onCutin: (cutin: SkillCutin | null) => void;
  onPresentation: (snapshot: RaceOverlaySnapshot) => void;
  onComplete: () => void;
  onLoadProgress: (value: number) => void;
  /** The scene has drawn its first frame and is holding on the title shot. */
  onReady: () => void;
};


const ANGLE_FADE_S = 0.12;
const CORNER_LEAN_DEG = 4;
const CORNER_LEAN_TAU_S = 0.25;

type Actor = {
  horse: RaceHorse;
  container: Phaser.GameObjects.Container;
  sprite: Phaser.GameObjects.Sprite;
  rider: Phaser.GameObjects.Sprite;
  /** Jockey silks, drawn above the rider. */
  silks: Phaser.GameObjects.Sprite;
  /** Saddle cloth and number plate, drawn above the shaded body. */
  marks: Phaser.GameObjects.Sprite;
  mount: MountedSlots;
  setHorseSheet: (sheet: SpriteSheetRef) => void;
  setRiderSheet: (sheet: SpriteSheetRef) => void;
  lines: Phaser.GameObjects.Graphics;
  dust: Phaser.GameObjects.Graphics;
  body: Phaser.GameObjects.Graphics;
  shadow: Phaser.GameObjects.Image;
  number: Phaser.GameObjects.Text;
  stamp: Phaser.GameObjects.Text;
  progress: number;
  shown: number;
  animTime: number;
  flipMismatch: boolean;
  /** Previous sheet drawn over the new one while it fades out. */
  fadeLayers: MountLayers;
  angleFade?: { from: PickedAngle; age: number };
  /** 0 on straights, eases to 1 through a corner. */
  leanAmount: number;
  /** Progress and lane latched once the horse has left the finish side frame. */
  runOutAt: { progress: number; lane: number } | null;
  /** Pooled sprites for a dismounted jockey and his riderless horse. */
  rig: IncidentRig;
};

type TitanNow = { phase: "run" | "grab" | "leave"; since: number; at: Heading; picked: PickedAngle; drawn: number };

/**
 * One projection of the world: the race camera, or the incident inset. The same sprites are painted
 * once per view each frame. Sprite angle picks are hysteretic, so each view keeps its own.
 */
type View = {
  id: "main" | "inset";
  camera: Camera;
  /** Last angle picked per sprite: `h<lane>` horse, `b<lane>` riderless body, `titan`. */
  picks: Map<string, PickedAngle>;
  titan: TitanNow | null;
};

function createView(id: View["id"], camera: Camera): View {
  return { id, camera, picks: new Map(), titan: null };
}

/** Phaser calls `preRender` just before a camera draws, after earlier cameras have drawn. */
class InsetCamera extends Phaser.Cameras.Scene2D.Camera {
  beforeDraw: (() => void) | null = null;

  preRender() {
    this.beforeDraw?.();
    super.preRender();
  }
}

type RaceCameraDebug = {
  state: string;
  from: string | null;
  to: string | null;
  blend: number;
  duration: number;
  raceTime: number;
  wallClock: number;
  leadProgress: number;
  settled: boolean;
  finishPhase: string;
  finishAge: number;
  sinceMark: number;
  result: boolean;
  toGo: number;
  winnerSheet: string | null;
  /** Sprite frame widths on screen, reference px. */
  horseWidths: number[];
  winnerWidth: number;
};

type CameraDebugHost = Window & {
  __raceCamera?: RaceCameraDebug;
  /** Finish phase entries: `at` is performance.now() ms, `clock` the game's frame-capped wall clock. */
  __finishLog?: Array<{ kind: string; at: number; clock: number; raceTime: number }>;
  __raceCameraWant?: { from: CameraStateName; to: CameraStateName } | null;
  __cameraFreeze?: boolean;
  __raceCameraFrozen?: RaceCameraDebug;
  __raceGame?: Phaser.Game;
  /** When false, debug markers and the text overlay are cleared. The frame stays frozen. */
  __raceDebugVisible?: boolean;
};

function cameraDebugHost(): CameraDebugHost {
  return window as CameraDebugHost;
}

function cameraStateLabel(state: CameraState, lead: number, finish: FinishState): string {
  if (finish.phase.kind !== "before") return `FINISH-${finish.phase.kind}`;
  if (state.name === "STRAIGHT") {
    return lead >= segmentEnds().corner34Exit ? "STRAIGHT-home" : "STRAIGHT-early";
  }
  return state.name;
}

/**
 * Golden grade over the frame. The playfield stays near white in multiply so the
 * pre-desaturated turf is not lifted toward beige. Warmth is the 1.07:0.93:0.78
 * ratio (1 : 0.87 : 0.73) only toward the corners, plus a small upper-left sun.
 */
function paintGoldenGrade(scene: Phaser.Scene): Phaser.GameObjects.Image[] {
  const { width, height } = REFERENCE;
  const layers: Phaser.GameObjects.Image[] = [];
  const vignette = scene.textures.createCanvas("grade-vignette", width, height);
  if (vignette) {
    const context = vignette.getContext();
    const ink = context.createRadialGradient(width * 0.42, height * 0.28, height * 0.2, width / 2, height * 0.45, height * 0.85);
    ink.addColorStop(0, "rgba(255,255,255,1)");
    ink.addColorStop(0.72, "rgba(255,255,255,1)");
    ink.addColorStop(1, "rgba(255,222,186,1)");
    context.fillStyle = ink;
    context.fillRect(0, 0, width, height);
    vignette.refresh();
    layers.push(scene.add.image(0, 0, "grade-vignette").setDepth(8000).setBlendMode(Phaser.BlendModes.MULTIPLY));
  }
  const sun = scene.textures.createCanvas("grade-sun", width, height);
  if (sun) {
    const context = sun.getContext();
    context.clearRect(0, 0, width, height);
    const glow = context.createRadialGradient(width * 0.12, height * 0.08, 0, width * 0.2, height * 0.16, height * 0.42);
    glow.addColorStop(0, "rgba(255, 196, 120, 0.07)");
    glow.addColorStop(1, "rgba(255, 196, 120, 0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);
    sun.refresh();
    layers.push(scene.add.image(0, 0, "grade-sun").setDepth(8001).setBlendMode(Phaser.BlendModes.ADD));
  }
  return layers;
}

function farShade(scale: number) {
  const depth = Math.max(0, Math.min(1, (1.05 - scale) / 0.7));
  const channel = Math.round(255 - depth * 25);
  return (channel << 16) | (channel << 8) | channel;
}

/** Hide the canvas until the first painted frame, then fade it in. */
function fadeInCanvas(canvas: HTMLCanvasElement) {
  canvas.style.opacity = "0";
  const startedAt = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - startedAt) / 300);
    canvas.style.opacity = String(t);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

type Heading = { x: number; y: number; tx: number; ty: number };

declare global {
  interface Window {
    /** Dev-only count of horses whose sheet flip disagreed with screen travel (HEADING_RULE §2). */
    __headingFlipMismatch?: number;
    /** Dev-only: who falls, when, and why. Lets capture scripts wait for the event. */
    __raceIncidents?: { number: number; time: number; cause: string; mode: string }[];
    /** Dev-only: the winner's finish time, so audio checks can find the cheer. */
    __raceWinnerAt?: number;
    /** Dev-only: GPU bytes (w x h x 4) each event sheet added once loaded. */
    __eventSheetBytes?: Partial<Record<EventSheetId, number>>;
    /** Dev-only: page position of the actor the incident is happening to, so captures can crop to it. */
    __raceEventFocus?: { x: number; y: number; bodyX: number; bodyY: number };
    /** Dev-only: true hides the incident inset, for A/B captures and fps. */
    __raceInsetOff?: boolean;
    /** Dev-only: scales the frame time so captures can land between slow headless frames. */
    __raceTimeScale?: number;
  }
}

function blendLogical(from: Heading, to: Heading, blend: number): Heading {
  return {
    x: from.x + (to.x - from.x) * blend,
    y: from.y + (to.y - from.y) * blend,
    tx: from.tx + (to.tx - from.tx) * blend,
    ty: from.ty + (to.ty - from.ty) * blend,
  };
}

function getLogicalAt(progress: number, lane: number) {
  return presentationLogical(progress, lane);
}

/** Same presentation progress the ranking HUD sorts by, including an in-progress position swap. */
function liveShown(horse: RaceHorse, progress: number, time: number) {
  const swapping = horse.swapUntil > 0 && time >= horse.swapUntil - 0.6 && time < horse.swapUntil;
  if (!swapping) return progress;
  const swapBlend = 1 - (horse.swapUntil - time) / 0.6;
  return horse.swapFrom + (progress - horse.swapFrom) * swapBlend;
}

const SKILL_LEAD = 0.1;
const HIT_SCALE = 0.35;
const HIT_WALL_S = 0.6;

export type RaceGameHandle = {
  setStage(stage: Stage): void;
  /** Leaves the title shot and runs the drone intro into the race. */
  start(): void;
  destroy(removeCanvas: boolean): void;
};

export function createRaceGame(parent: HTMLElement, race: RaceResult, hooks: Hooks): RaceGameHandle {
  const actors: Actor[] = [];
  let stage: LandscapeStage | null = null;
  let waitingForLandscape = true;
  let created = false;
  let grade: Phaser.GameObjects.Image[] = [];
  let raceTime = 0;
  let introClock = 0;
  let armed = false;
  let wallClock = 0;
  let started = false;
  let gateOpen = 0;
  const restZoom = 0.45;
  let finished = false;
  const zoom = 1;
  let skillFocusNumber = 0;
  let showStart = -1;
  let showSkillTime = 0;
  let beat: ShowBeat | "idle" = "idle";
  let skillLive = false;
  let announced = false;
  let sparked = false;
  let sparkWave = -1;
  let marks: Phaser.GameObjects.Graphics | null = null;
  let cutPath: Phaser.GameObjects.Graphics | null = null;
  let brakeSkid: Phaser.GameObjects.Graphics | null = null;
  let brakeHaze: Phaser.GameObjects.Graphics | null = null;
  let activeCutin: SkillCutin | null = null;
  let crack: Phaser.GameObjects.Graphics | null = null;
  let crackPlate: Phaser.GameObjects.Image | null = null;
  let crackPlateWidth = 1;
  let crackPlateHeight = 1;
  const ghosts: Phaser.GameObjects.Image[] = [];
  let ribbon: Phaser.GameObjects.Image | null = null;
  let muzzle: Phaser.GameObjects.Image | null = null;
  let tracer: Phaser.GameObjects.Image | null = null;
  let beam: Phaser.GameObjects.Image | null = null;
  let crownMark: Phaser.GameObjects.Image | null = null;
  let slash: Phaser.GameObjects.Image | null = null;
  let sparks: Phaser.GameObjects.Particles.ParticleEmitter | null = null;
  let lastPhaseSig = "";
  let lastPresentationAt = -1;
  let lastComment = "";
  let debugOverlay: Phaser.GameObjects.Graphics | null = null;
  let debugText: Phaser.GameObjects.Text | null = null;
  const fired = new Set<number>();
  const releasedSkills = new Set<number>();
  const cutinQueue: SkillCutin[] = [];
  const initialSnapshot: RaceSnapshot = {
    raceTime: 0,
    started: false,
    gateOpen: 0,
    leadProgress: 0,
    horses: [],
  };
  let cameraState: CameraState = createInitialState();
  let cameraPresentation: CameraPresentation = createCameraPresentation(
    cameraState,
    getCameraLookForState(cameraState, initialSnapshot, 0, 0),
  );
  resetFrameIncludes();
  let frameMemory: FrameMemory = createFrameMemory(cameraPresentation.look);
  let frameDt = 0;
  let frameMargin = 0;
  let currentCamera = cameraFromLook(cameraPresentation.look);
  let lastLeadProgress = 0;
  const finishCourse = finishCourseForRace(race.horses);
  const finishPlan = finishPlanForRace(race.ranking);
  const shownAt = gallopOut(race.ranking);
  const trackProgress = (horse: RaceHorse, time: number) => shownAt(horse.rank - 1, time);
  let finishState = FINISH_START;
  let finishCue: CaptionCue | null = null;
  let finishEnteredFrom: Camera | null = null;
  let playback = 1;
  const hits = hitStops(race.horses);
  let hitNext = 0;
  /** Wall-clock end of the slow-mo at a collision or titan grab. Race time slows, results do not change. */
  let hitUntil = -1;
  let titanSprite: Phaser.GameObjects.Sprite | null = null;
  /** Event sheets this race needs, loaded while the intro plays. The intro holds until they are in. */
  let eventSheets: EventSheets = {};
  let eventsReady = sheetsNeeded(race).length === 0;
  const mainView = createView("main", currentCamera);
  const insetView = createView("inset", currentCamera);
  const cues = insetCues(race.horses);
  /** The inset's cue, the track side its camera stands on, and its smoothed look. Null while hidden. */
  let insetShot: { cue: InsetCue; side: 1 | -1; look: CameraLook } | null = null;
  let insetCamera: InsetCamera | null = null;
  const insetFrame = createInsetFrame(parent);
  let photoLine: Phaser.GameObjects.Graphics | null = null;
  let photoLabel: Phaser.GameObjects.Text | null = null;
  let winnerSheet: string | null = null;
  /** Galloping horses on screen this frame, for the hoofbeat bed. */
  let hoofNear = 0;

  const DEBUG_ENABLED = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1';

  // Photo line spans the 12-lane outer rail. Entrant count is not the track width.
  const goalOuterLogical = finishOuterLogical();
  const occupiedStalls = new Set(race.horses.map((horse) => horse.number));
  let world: ReturnType<typeof createTrackRenderer> | null = null;
  let gatePlates: Record<GateView, ReturnType<typeof createGatePlate>> | null = null;
  let coats: HorseCoatLibrary | null = null;

  function paintMount(
    actor: Actor,
    layers: MountLayers,
    angle: HorseAngle,
    picked: PickedAngle,
    frame: number,
    drawn: number,
    mounted: boolean,
    offsetX: number,
    offsetY: number,
  ) {
    const textures = layers.sprite.scene.textures;
    const sheetKey = coats?.horseKey(picked.set, picked.index) ?? `horse-color-${picked.set}-${picked.index}`;
    const horseKey = horseSheetKey(actor.mount, sheetKey);
    const horseSheet = actor.mount.horse;
    const anchorX = horseSheet?.anchorX ?? angle.anchorX;
    const anchorY = horseSheet?.anchorY ?? angle.anchorY;
    const frameW = horseSheet?.frameWidth ?? angle.frameW;
    const frameH = horseSheet?.frameHeight ?? angle.frameH;
    paintGallop(layers.sprite, horseKey, frame, anchorX, anchorY, frameW, frameH, drawn, picked.flip);
    const clothKey = horseSheet ? null : coats?.clothKey(picked.set, picked.index) ?? null;
    const marksVisible = clothKey != null && textures.exists(clothKey);
    if (marksVisible && clothKey) {
      paintGallop(layers.marks, clothKey, frame, anchorX, anchorY, frameW, frameH, drawn, picked.flip);
    }
    layers.sprite.setVisible(mounted);
    layers.marks.setVisible(mounted && marksVisible);
    layers.sprite.setPosition(offsetX, offsetY);
    layers.marks.setPosition(offsetX, offsetY);
    const customRide = actor.mount.rider;
    const rideKey = actor.mount.rideEnabled ? coats?.rideKey(picked.set, picked.index) ?? null : null;
    const rideVisible = mounted && actor.mount.rideEnabled && (customRide != null || (rideKey != null && textures.exists(rideKey)));
    layers.rider.setVisible(rideVisible);
    layers.silks.setVisible(false);
    if (rideVisible && customRide) {
      const rideFrame = frame % Math.max(1, customRide.frames);
      paintGallop(layers.rider, customRide.key, rideFrame, customRide.anchorX, customRide.anchorY, customRide.frameWidth, customRide.frameHeight, drawn, picked.flip);
      layers.rider.setPosition(offsetX, offsetY);
    } else if (rideVisible && rideKey) {
      const seated = ridePose(picked.set, picked.index, frame, angle.anchorX, angle.anchorY, drawn, picked.flip);
      if (seated) {
        const originX = seated.originX * seated.frameW;
        const originY = seated.originY * seated.frameH;
        paintGallop(layers.rider, rideKey, frame, originX, originY, seated.frameW, seated.frameH, drawn, picked.flip);
        layers.rider.setPosition(offsetX + seated.x, offsetY + seated.y);
        const silksKey = coats?.silksKey(picked.set, picked.index) ?? null;
        if (silksKey && textures.exists(silksKey)) {
          paintGallop(layers.silks, silksKey, frame, originX, originY, seated.frameW, seated.frameH, drawn, picked.flip);
          layers.silks.setPosition(offsetX + seated.x, offsetY + seated.y).setVisible(true);
        }
      } else {
        layers.rider.setVisible(false);
      }
    }
  }

  /** Body shade on the horse and rider, lane color on the overlays. */
  function tintMount(layers: MountLayers, lane: number, tint: number, tintMode: Phaser.TintModes) {
    layers.sprite.setTint(tint).setTintMode(tintMode);
    layers.rider.setTint(tint).setTintMode(tintMode);
    layers.marks.setTint(laneColorValue(lane)).setTintMode(Phaser.TintModes.MULTIPLY);
    const silks = tintMode === Phaser.TintModes.FILL ? tint : multiplyTint(laneColorValue(lane), tint);
    layers.silks.setTint(silks).setTintMode(tintMode);
  }

  class RaceScene extends Phaser.Scene {
    constructor() {
      super("race");
    }

    preload() {
      this.load.on("progress", hooks.onLoadProgress);
      this.load.image("ground-turf", "/track/v2/ground_turf.webp");
      this.load.image("ground-dirt", "/track/v2/ground_dirt.webp");
      this.load.image("rail-segment", "/track/v2/rail_segment.png");
      this.load.image("sky", "/track/v2/sky_strip.webp");
      this.load.image("stands-strip", "/track/v2/stands_strip_v4.webp");
      this.load.image("prop-distance", "/track/props/distance_post.webp");
      this.load.image("prop-finish", "/track/props/finish_post.webp");
      this.load.image("finish-checker", "/track/props/finish_line_checker.webp");
      for (const set of ["straight", "corner", "wide"] as const) {
        for (const angle of HORSE_ANGLES[set]) {
          this.load.image(`horse-color-${set}-${angle.index}`, `/horses/${angle.colorFile}`);
          this.load.image(`horse-mask-${set}-${angle.index}`, `/horses/${angle.maskFile}`);
        }
        for (const angle of RIDE_ANGLES[set]) {
          this.load.image(`ride-color-${set}-${angle.index}`, `/jockey/${angle.colorFile}`);
          this.load.image(`ride-mask-${set}-${angle.index}`, `/jockey/${angle.maskFile}`);
        }
      }
      this.load.image("crack-plate", "/fx/screen-crack.jpg");
      preloadFootSheets(this);
      preloadGatePlates(this);
    }

    create() {
      this.load.off("progress", hooks.onLoadProgress);
      this.cameras.main.setBackgroundColor(BACKDROP);
      buildIncidentTextures(this);
      coats = createHorseCoatLibrary(this);
      coats.bakeOverlays();
      world = createTrackRenderer(this);
      gatePlates = {
        drone: createGatePlate(this, "drone", occupiedStalls),
        top: createGatePlate(this, "top", occupiedStalls),
        start: createGatePlate(this, "start", occupiedStalls),
      };
      this.input.on("pointerdown", () => {
        if (armed && introClock < INTRO_SKIP_TO) introClock = INTRO_SKIP_TO;
      });
      grade = paintGoldenGrade(this);

      for (const horse of race.horses) {
        const sprite = this.add.sprite(0, 0, "horse-color-straight-2").setOrigin(0.5, 0.96);
        const marks = this.add.sprite(0, 0, "horse-color-straight-2").setOrigin(0.5, 0.96).setVisible(false);
        const rider = this.add.sprite(0, 0, "horse-color-straight-2").setOrigin(0.5, 0.96).setVisible(false);
        const silks = this.add.sprite(0, 0, "horse-color-straight-2").setOrigin(0.5, 0.96).setVisible(false);
        const fadeLayers: MountLayers = {
          sprite: this.add.sprite(0, 0, "horse-color-straight-2").setVisible(false),
          marks: this.add.sprite(0, 0, "horse-color-straight-2").setVisible(false),
          rider: this.add.sprite(0, 0, "horse-color-straight-2").setVisible(false),
          silks: this.add.sprite(0, 0, "horse-color-straight-2").setVisible(false),
        };
        const lines = this.add.graphics();
        const dust = this.add.graphics();
        const body = this.add.graphics();
        const shadow = this.add.image(0, 0, "horse-color-straight-2").setDepth(80).setVisible(false);
        const ink = laneNumberInk(horse.number);
        const number = this.add
          .text(0, 0, String(horse.number), {
            fontFamily: "sans-serif",
            fontSize: "24px",
            color: ink.color,
            fontStyle: "bold",
            stroke: ink.stroke,
            strokeThickness: 3,
          })
          .setOrigin(0.5);
        const stamp = this.add
          .text(0, -168, "", {
            fontFamily: "sans-serif",
            fontSize: "32px",
            color: "#fffaf2",
            fontStyle: "bold",
            stroke: "#24180f",
            strokeThickness: 6,
          })
          .setOrigin(0.5);
        const container = this.add.container(0, 0);
        const rig = createRig(this, "horse-color-straight-2", horse.dismount?.mode === "bike");
        container.add([dust, lines, body, sprite, marks, rider, silks, fadeLayers.sprite, fadeLayers.marks, fadeLayers.rider, fadeLayers.silks, ...rig.display, number, stamp]);
        const mount = createMountedSlots();
        const actor: Actor = {
          horse,
          container,
          sprite,
          rider,
          silks,
          marks,
          mount,
          setHorseSheet: (sheet) => {
            actor.mount = assignHorseSheet(actor.mount, sheet);
          },
          setRiderSheet: (sheet) => {
            actor.mount = assignRiderSheet(actor.mount, sheet);
          },
          lines,
          dust,
          body,
          shadow,
          number,
          stamp,
          progress: 0,
          shown: 0,
          animTime: 0,
          flipMismatch: false,
          fadeLayers,
          leanAmount: 0,
          runOutAt: null,
          rig,
        };
        actors.push(actor);
      }
      this.paintFxTextures();
      if (race.titan) titanSprite = this.add.sprite(0, 0, "horse-color-straight-2").setVisible(false);
      this.loadEventArt();

      for (let index = 0; index < 6; index += 1) {
        ghosts.push(this.add.image(0, 0, "horse-color-straight-2").setVisible(false).setDepth(3400));
      }
      ribbon = this.add.image(0, 0, "fx-ribbon").setVisible(false).setDepth(3450).setBlendMode(Phaser.BlendModes.ADD);
      muzzle = this.add.image(0, 0, "fx-muzzle").setVisible(false).setDepth(3600).setBlendMode(Phaser.BlendModes.ADD);
      tracer = this.add.image(0, 0, "fx-muzzle").setVisible(false).setDepth(3600).setBlendMode(Phaser.BlendModes.ADD);
      beam = this.add.image(0, 0, "fx-beam").setVisible(false).setDepth(3600).setBlendMode(Phaser.BlendModes.ADD);
      crownMark = this.add.image(0, 0, "fx-crown").setVisible(false).setDepth(3600);
      slash = this.add.image(0, 0, "fx-slash").setVisible(false).setDepth(3550).setBlendMode(Phaser.BlendModes.ADD);
      sparks = this.add.particles(0, 0, "fx-grain", {
        lifespan: 420,
        speed: { min: 40, max: 220 },
        scale: { start: 1, end: 0 },
        quantity: 0,
        blendMode: Phaser.BlendModes.ADD,
        emitting: false,
      });
      sparks.setDepth(3650);
      marks = this.add.graphics().setDepth(3480);
      cutPath = this.add.graphics().setDepth(37);
      brakeSkid = this.add.graphics().setDepth(36);
      brakeHaze = this.add.graphics().setDepth(38);
      crack = this.add.graphics().setDepth(4200);
      const plateSource = this.textures.get("crack-plate").getSourceImage() as CanvasImageSource & {
        width: number;
        height: number;
      };
      crackPlateWidth = plateSource.width;
      crackPlateHeight = plateSource.height;
      const plateCanvas = this.textures.createCanvas("crack-glass", plateSource.width, plateSource.height);
      if (plateCanvas) {
        const context = plateCanvas.getContext();
        context.drawImage(plateSource, 0, 0);
        const pixels = context.getImageData(0, 0, plateSource.width, plateSource.height);
        const data = pixels.data;
        for (let index = 0; index < data.length; index += 4) {
          const lum = Math.max(data[index] ?? 0, data[index + 1] ?? 0, data[index + 2] ?? 0);
          const lift = lum < 26 ? 0 : Math.min(255, ((lum - 26) / 180) ** 0.72 * 300);
          data[index] = 255;
          data[index + 1] = 255;
          data[index + 2] = 255;
          data[index + 3] = lift;
        }
        context.putImageData(pixels, 0, 0);
        plateCanvas.refresh();
      }
      crackPlate = this.add
        .image(0, 0, plateCanvas ? "crack-glass" : "crack-plate")
        .setOrigin(0.5)
        .setDepth(4250)
        .setVisible(false);

      debugOverlay = this.add.graphics().setDepth(10000);
      debugText = this.add.text(10, 10, '', {
        fontFamily: 'monospace',
        fontSize: '20px',
        color: '#ffff00',
        backgroundColor: '#000000dd',
        padding: { x: 10, y: 10 },
      }).setDepth(10001).setVisible(DEBUG_ENABLED).setScrollFactor(0);
      photoLine = this.add.graphics().setDepth(8500);
      photoLabel = this.add
        .text(0, 0, "PHOTO FINISH · 1/1000s", {
          fontFamily: overlayLayout.style.fontFamily,
          fontSize: "18px",
          fontStyle: "600",
          color: "#f4efe8",
          backgroundColor: "#2a2124c8",
          padding: { x: 16, y: 10 },
        })
        .setOrigin(1, 0)
        .setDepth(8501)
        .setVisible(false);
      if (process.env.NODE_ENV !== "production") {
        window.__raceIncidents = race.horses.flatMap((horse) =>
          horse.dismount ? [{ number: horse.number, time: horse.dismount.time, cause: horse.dismount.cause, mode: horse.dismount.mode }] : [],
        );
        window.__raceWinnerAt = race.ranking[0]?.finishTime ?? 0;
      }
      // Drawn after the main camera. It repaints the world from the incident's camera just before it draws.
      insetCamera = new InsetCamera(0, 0, 1, 1);
      insetCamera.setScene(this);
      insetCamera.setOrigin(0, 0).setBackgroundColor(BACKDROP).setVisible(false);
      insetCamera.beforeDraw = () => this.paintInset();
      this.cameras.addExisting(insetCamera, false);
      // Screen-space overlays and skill effects are placed for the main view only.
      const mainOnly: (Phaser.GameObjects.GameObject | null)[] = [
        ...grade, ...ghosts, debugOverlay, debugText, photoLine, photoLabel, crack, crackPlate,
        ribbon, muzzle, tracer, beam, crownMark, slash, sparks, marks, cutPath, brakeSkid, brakeHaze,
      ];
      insetCamera.ignore(mainOnly.filter((object): object is Phaser.GameObjects.GameObject => object != null));
      lastComment = introLine(introClock);
      hooks.onComment(lastComment);
      this.placeHorses();
      this.paintGate(currentCamera);
      created = true;
      if (stage) applyStage(this, stage);
      this.publishField("intro", null);
      this.events.once("render", () => {
        fadeInCanvas(this.game.canvas);
        hooks.onReady();
      });
    }

    /** Loads the sheets this race's incidents draw. A race without incidents requests nothing. */
    loadEventArt() {
      const needed = sheetsNeeded(race);
      if (needed.length === 0) return;
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => removeEventTextures(this, eventSheets));
      void loadEventSheets(this, needed).then((sheets) => {
        eventSheets = sheets;
        if (process.env.NODE_ENV !== "production") {
          window.__eventSheetBytes = Object.fromEntries(Object.values(sheets).map((sheet) => [sheet.id, eventTextureBytes(this, sheet)]));
        }
        eventsReady = true;
      });
    }

    update(_time: number, delta: number) {
      if (waitingForLandscape) return;
      if (DEBUG_ENABLED && cameraDebugHost().__cameraFreeze) {
        if (cameraDebugHost().__raceDebugVisible === false) this.paintDebugOverlay();
        return;
      }
      const wall = (Math.min(delta, 40) / 1000) * (process.env.NODE_ENV !== "production" ? (window.__raceTimeScale ?? 1) : 1);
      frameDt = wall;
      if (introClock < INTRO_END) {
        if (armed && eventsReady) introClock = Math.min(INTRO_END, introClock + wall);
        const intro = introClock < INTRO_END;
        raceTime = 0;
        this.placeHorses();
        this.paintTrack();
        const line = intro ? introLine(introClock) : "게이트 앞에서 대기 중입니다.";
        if (line !== lastComment) {
          lastComment = line;
          hooks.onComment(line);
        }
        this.publishField(intro ? "intro" : "countdown", intro ? null : countdownLabel(wallClock));
        this.publishCameraDebug();
        if (DEBUG_ENABLED) {
          this.paintDebugOverlay();
        }
        return;
      }
      wallClock += wall;
      if (!started) {
        if (wallClock < BELL_AT) {
          raceTime = 0;
          this.placeHorses();
          this.paintTrack();
          this.publishField("countdown", countdownLabel(wallClock));
          this.publishCameraDebug();
          if (DEBUG_ENABLED) {
            this.paintDebugOverlay();
          }
          return;
        }
        started = true;
        lastComment = "게이트가 열렸습니다.";
        hooks.onComment(lastComment);
      }
      if (gateOpen < 1) gateOpen = Math.min(1, gateOpen + wall / 0.28);
      const before = finishState.phase.kind;
      const hitScale = wallClock < hitUntil ? HIT_SCALE : 1;
      finishState = advanceFinish(finishState, wall * hitScale, finishPlan);
      raceTime = finishState.raceTime;
      playback = timeScale(finishState, finishPlan) * hitScale;
      while (hitNext < hits.length && raceTime >= (hits[hitNext]?.time ?? Infinity)) {
        hitUntil = wallClock + HIT_WALL_S;
        if (hits[hitNext]?.shake) this.cameras.main.shake(260, 0.004);
        hitNext += 1;
        // The hit lands this frame: slow from here, so its sound and pose open in slow-mo.
        playback = timeScale(finishState, finishPlan) * HIT_SCALE;
      }
      if (finishState.phase.kind !== before) {
        (cameraDebugHost().__finishLog ??= []).push({ kind: finishState.phase.kind, at: performance.now(), clock: wallClock, raceTime });
      }
      const age = showStart >= 0 ? wallClock - showStart : -1;
      beat = beatAt(age);
      const payoffAge = age - INTRO;
      skillLive = beat === "payoff" && (zoom <= 1.08 || zoom <= restZoom + 0.16);
      if (skillLive) releasedSkills.add(showSkillTime);
      if (beat === "announce" && !announced && activeCutin) {
        announced = true;
        hooks.onCutin(activeCutin);
      }
      if (announced && (beat === "idle" || age >= BEAT_FOCUS + BANNER_HOLD)) {
        announced = false;
        hooks.onCutin(null);
      }
      if (beat === "idle" && showStart >= 0 && age >= INTRO + PAYOFF_HOLD) {
        showStart = -1;
        skillFocusNumber = 0;
        activeCutin = null;
      }

      for (const event of race.events) {
        if (!event.cutin || fired.has(event.time)) continue;
        if (raceTime + 0.0001 < event.time - INTRO) continue;
        fired.add(event.time);
        cutinQueue.push(event.cutin);
        hooks.onComment(event.message);
      }
      if (showStart < 0 && cutinQueue.length > 0) {
        const next = cutinQueue.shift();
        if (next) {
          activeCutin = next;
          announced = false;
          skillFocusNumber = next.number;
          showSkillTime = race.events.find((event) => event.cutin === next)?.time ?? raceTime;
          showStart = wallClock;
          sparked = false;
          sparkWave = -1;
          beat = "focus";
        }
      }

      const cue = captionCue(finishState, finishPlan);
      if (cue) {
        if (cue !== finishCue) {
          finishCue = cue;
          const live = this.orderedField(raceTime).map((horse) => horse.name);
          lastComment = captionText(cue, live, race.ranking.map((horse) => horse.name));
          hooks.onComment(lastComment);
        }
      } else {
        let latest = "";
        for (const event of race.events) {
          if (event.time <= raceTime + 0.0001) latest = event.message;
        }
        if (latest && latest !== lastComment) {
          lastComment = latest;
          hooks.onComment(latest);
        }
      }

      this.placeHorses();
      this.paintTitan(mainView);
      this.paintTrack();
      this.aimInset();
      this.paintPhotoFinish();
      this.publishField("racing", null);
      this.publishCameraDebug();

      if (DEBUG_ENABLED) {
        this.paintDebugOverlay();
        this.holdDebugShot();
      }

      if (!finished && boardDue(finishState, finishPlan)) {
        finished = true;
        hooks.onCutin(null);
        hooks.onComplete();
      }
    }

    paintTrack() {
      const view = trackViewFor(cameraState.name, lastLeadProgress, segmentEnds().corner34Exit);
      if (!introShowsStands(introClock)) view.showStands = false;
      view.showOuterRail = showsOuterRail(finishState);
      world?.paint(currentCamera, view, visibleArea());
      this.paintGate(currentCamera);
    }

    paintGate(camera: Camera) {
      const alpha = gatePlateAlpha(wallClock, introGateSwap(introClock));
      const door = doorState(wallClock);
      for (const view of Object.keys(alpha) as GateView[]) gatePlates?.[view].paint(camera, alpha[view], door);
    }

    /** Picks the incident the inset shows and aims its camera. Runs after the main view is placed. */
    aimInset() {
      const off = process.env.NODE_ENV !== "production" && window.__raceInsetOff === true;
      const frame = stage && !off && finishState.cameraAge < 0 ? insetAt(cues, raceTime) : null;
      const actor = frame ? actors.find((candidate) => candidate.horse.number === frame.cue.number) : undefined;
      if (!frame || !actor || !stage || !insetCamera) {
        insetShot = null;
        insetCamera?.setVisible(false);
        insetFrame.show(null, 0, "");
        return;
      }
      const horse = actor.horse;
      const subject = getLogicalAt(actor.progress, actor.runOutAt?.lane ?? laneAt(horse.lanes, raceTime));
      const kind = frame.cue.kind;
      const body = horse.dismount && horse.fate ? bodyAt(horse.fate, horse.dismount, raceTime, getLogicalAt) : null;
      const titanFate = race.titan?.targetId === horse.id && horse.fate?.kind === "eaten" ? horse.fate : null;
      const titan = race.titan && titanFate
        ? titanAt(race.titan.enterAt, titanFate.grabAt, raceTime, getLogicalAt(titanFate.at.progress, titanFate.at.lane))
        : null;
      const partner = titan?.at ?? body?.at ?? null;
      const sameJockey = insetShot?.cue.number === frame.cue.number;
      const side = sameJockey && insetShot ? insetShot.side : sideOf(subject, currentCamera.groundX, currentCamera.groundY);
      const want = insetLook(kind, subject, partner, side);
      const look = sameJockey && insetShot ? easeLook(insetShot.look, want, frameDt) : want;
      insetShot = { cue: frame.cue, side, look };
      insetView.camera = insetProjection(look);

      const { bleed, backing, scale } = stage;
      const placed = insetPlacement(stage.hud, frame.reveal);
      const zoom = backing.zoom;
      const x = Math.round((placed.rect.x - bleed.x) * zoom);
      const y = Math.round((placed.rect.y - bleed.y) * zoom);
      const width = Math.round(placed.rect.width * zoom);
      const height = Math.round(placed.rect.height * zoom);
      insetCamera.setViewport(x, y, width, height);
      insetCamera.setZoom(width / REFERENCE.width, height / REFERENCE.height);
      insetCamera.setAlpha(placed.alpha).setVisible(placed.alpha > 0);
      const cssPerBacking = scale / zoom;
      insetFrame.show(
        placed.alpha > 0
          ? { left: x * cssPerBacking, top: y * cssPerBacking, width: width * cssPerBacking, height: height * cssPerBacking }
          : null,
        placed.alpha,
        INSET_LABEL[kind],
      );
    }

    /** Repaints the world from the inset camera. Called by the inset camera just before it draws. */
    paintInset() {
      if (!insetShot || !world) return;
      const camera = insetView.camera;
      const view = trackViewFor(cameraState.name, lastLeadProgress, segmentEnds().corner34Exit);
      view.showStands = false;
      view.showOuterRail = showsOuterRail(finishState);
      // The inset draws the reference frame about a third of its size, so its ground mesh can be that much coarser.
      const shrink = insetCamera ? REFERENCE.width / Math.max(1, insetCamera.width / (stage?.backing.zoom ?? 1)) : 1;
      world.paint(camera, view, { x: 0, y: 0, ...REFERENCE }, Math.max(1, Math.min(4, shrink)));
      this.paintGate(camera);
      this.solveTitan(insetView);
      this.paintActors(insetView);
      this.paintTitan(insetView);
      // The display list was sorted for the main view before any camera drew.
      this.sys.displayList.queueDepthSort();
      this.sys.displayList.depthSort();
    }

    paintPhotoFinish() {
      photoLine?.clear();
      const shown = showsPhotoFinish(finishState, finishPlan);
      photoLabel?.setVisible(shown);
      if (!shown) return;
      const area = visibleArea();
      const line = projectWithCamera({ x: finishGoalX(), y: goalOuterLogical.y, tx: 1, ty: 0 }, currentCamera);
      photoLine?.fillStyle(0xffffff, 0.85);
      photoLine?.fillRect(line.x - 1, area.y, 2, area.height);
      photoLabel?.setPosition(area.x + area.width - 25, area.y + 187);
    }

    placeHorses() {
      const leadHorse = [...actors].sort((a, b) => {
        const aProgress = trackProgress(a.horse, raceTime);
        const bProgress = trackProgress(b.horse, raceTime);
        return bProgress - aProgress;
      })[0];
      const leadProgress = leadHorse ? trackProgress(leadHorse.horse, raceTime) : 0;

      const snapshot: RaceSnapshot = {
        raceTime,
        started,
        gateOpen,
        leadProgress: started && gateOpen >= 1 ? leadProgress : 0,
        horses: actors.map((actor, index) => ({
          index,
          progress: trackProgress(actor.horse, raceTime),
        })),
      };

      const nextState = nextCameraState(cameraPresentation.state, snapshot);

      const placed = actors.map((actor) => {
        const sample = trackProgress(actor.horse, raceTime);
        const progress = !started ? 0 : gateOpen < 1 ? sample * gateOpen : sample;
        return { actor, progress, logical: getLogicalAt(progress, laneAt(actor.horse.lanes, raceTime)) };
      });
      const rankClock = started ? raceTime : 0;
      const ranked = orderByPresentation(
        placed.map((item) => ({
          id: item.actor.horse.id,
          number: item.actor.horse.number,
          shown: liveShown(item.actor.horse, item.progress, rankClock),
          finishTime: item.actor.horse.finishTime,
          rank: item.actor.horse.rank,
        })),
        rankClock,
      );
      const rankById = new Map(ranked.map((horse, index) => [horse.id, index + 1]));
      const subjects = placed.map((item) => ({
        ...item.logical,
        id: item.actor.horse.id,
        rank: rankById.get(item.actor.horse.id) ?? item.actor.horse.number,
        lane: laneAt(item.actor.horse.lanes, raceTime),
      }));
      let packCenterX = 0;
      let packCenterY = 0;
      for (const logical of subjects) {
        packCenterX += logical.x;
        packCenterY += logical.y;
      }
      packCenterX /= Math.max(1, subjects.length);
      packCenterY /= Math.max(1, subjects.length);

      const desiredLook = getCameraLookForState(nextState, snapshot, packCenterX, packCenterY);
      // Blends advance on the presentation clock (wallClock), never raceTime.
      cameraPresentation = advanceCameraPresentation(cameraPresentation, nextState, desiredLook, wallClock);
      cameraState = cameraPresentation.state;
      lastLeadProgress = snapshot.leadProgress;
      const framed = frameHorseLook(cameraPresentation.look, subjects, cameraState.name, frameMemory, frameDt);
      frameMemory = framed.memory;
      frameMargin = horseFit(framed.look, requiredFrameSubjects(subjects, cameraState.name)).worst;
      const raceCamera = introCamera(introClock, gateCamera(wallClock, cameraFromLook(framed.look)));
      if (finishState.cameraAge >= 0) finishEnteredFrom ??= currentCamera;
      currentCamera = finishCamera(finishState, {
        enteredFrom: finishEnteredFrom ?? raceCamera,
      }) ?? raceCamera;
      mainView.camera = currentCamera;
      this.solveTitan(mainView);
      hoofNear = 0;
      this.paintActors(mainView);
      this.paintPayoff();
      this.paintShortcut();
      this.paintBrake();
      raceAudioFrame({ raceTime, started, leadProgress: lastLeadProgress, playback, nearHorses: hoofNear });
    }

    /** Places every horse, jockey and riderless body for one view. Only the main view advances clocks, fades and latches. */
    paintActors(view: View) {
      const main = view.id === "main";
      const dt = main ? frameDt : 0;
      const camera = view.camera;
      const intro = introGateSwap(introClock);
      const area = visibleArea();
      for (const actor of actors) {
        const liveLane = laneAt(actor.horse.lanes, raceTime);
        let sample = trackProgress(actor.horse, raceTime);
        const finishedHorse = started && actor.horse.finishTime > 0 && raceTime > actor.horse.finishTime;
        if (main && finishedHorse && actor.runOutAt == null && clearOfLineCamera(sample, liveLane)) {
          actor.runOutAt = { progress: sample, lane: liveLane };
        }
        if (actor.runOutAt) sample = actor.runOutAt.progress;
        actor.progress = !started ? 0 : gateOpen < 1 ? sample * gateOpen : sample;
        const kind = skillById(actor.horse.skillId).kind;
        const since = raceTime - actor.horse.skillTime;
        const casting = actor.horse.skillHit && since >= 0 && since < SKILL_WINDOW;
        const missed = !actor.horse.skillHit && since >= 0 && since < 0.8;
        const onFoot = raceTime >= actor.horse.footFrom && raceTime < actor.horse.footUntil;
        const stopped = raceTime >= actor.horse.stopFrom && raceTime < actor.horse.stopUntil;
        const swapping = actor.horse.swapUntil > 0 && raceTime >= actor.horse.swapUntil - 0.6 && raceTime < actor.horse.swapUntil;
        const swapBlend = swapping ? 1 - (actor.horse.swapUntil - raceTime) / 0.6 : 1;
        actor.shown = swapping
          ? actor.horse.swapFrom + (actor.progress - actor.horse.swapFrom) * swapBlend
          : actor.progress;
        const payoffAge = Math.max(0, wallClock - showStart - INTRO);
        const castingNow = actor.horse.number === skillFocusNumber && skillLive;
        const cutting =
          actor.horse.skillHit &&
          actor.horse.cutUntil > actor.horse.skillTime &&
          raceTime >= actor.horse.skillTime &&
          raceTime < actor.horse.cutUntil;
        const cutBlend = cutting ? (raceTime - actor.horse.skillTime) / (actor.horse.cutUntil - actor.horse.skillTime) : 0;
        const displayLane = actor.runOutAt?.lane ?? liveLane;
        const logical = getLogicalAt(actor.progress, displayLane);
        const path = cutting
          ? blendLogical(getLogicalAt(actor.horse.cutFrom, displayLane), getLogicalAt(actor.horse.cutTo, displayLane), cutBlend)
          : swapping
            ? blendLogical(getLogicalAt(actor.horse.swapFrom, displayLane), logical, swapBlend)
            : logical;
        const offset = gateOffset(actor.horse.number, actor.progress, wallClock, intro);
        const heading = { ...path, x: path.x + offset.x, y: path.y + offset.y };
        const pose = projectWithCamera(heading, camera);
        const dismount = actor.horse.dismount;
        const dismountedFor = dismount && started ? raceTime - dismount.time : -1;
        const dismounted = dismount != null && dismountedFor >= 0;
        if (dismounted && actor.mount.rideEnabled) actor.mount = disableRideLayer(actor.mount);
        this.placeBody(actor, dismounted, view);
        if (process.env.NODE_ENV !== "production" && main && dismounted && actor.container.visible) {
          const rect = this.game.canvas.getBoundingClientRect();
          const body = actor.rig.body.container;
          const toPageX = (value: number) => rect.left + (value * rect.width) / this.scale.width;
          const toPageY = (value: number) => rect.top + (value * rect.height) / this.scale.height;
          window.__raceEventFocus = { x: toPageX(pose.x), y: toPageY(pose.y), bodyX: toPageX(body.x), bodyY: toPageY(body.y) };
        }
        const coasting = finishedHorse && actor.runOutAt == null;
        const ahead = !started ? 0 : coasting || actor.progress < 1 ? 1 : trackProgress(actor.horse, raceTime + 0.2) - actor.progress;
        const braking = actor.progress >= 1 && !coasting;
        const pull = !started ? 0 : braking ? Math.max(0, Math.min(1, ahead / 0.003)) : 1;
        const footAge = raceTime - actor.horse.footFrom;
        const sucking = onFoot && footAge >= 0 && footAge < 0.4;
        const gallopRate =
          (!started
            ? 0
            : coasting
              ? 1
              : braking
                ? actor.runOutAt ? 0 : pull
                : onFoot && !sucking
                  ? 0
                  : casting && (kind === "start" || kind === "final-burst")
                    ? 1.9
                    : 1) * GALLOP_PLAYBACK;
        if (started) actor.animTime += dt * gallopRate * playback;
        if (dismount && dismounted) {
          actor.rig.runAnim += dt * playback * footAnimRate(dismount.mode) * (gallopRate / GALLOP_PLAYBACK);
        }

        actor.container.setVisible(pose.visible);
        actor.shadow.setVisible(false);
        if (!pose.visible) continue;

        actor.container.setPosition(pose.x, pose.y);
        if (castingNow && kind === "final-burst" && payoffAge < 0.35) {
          const lunge = Math.sin((payoffAge / 0.35) * Math.PI) * 52;
          actor.container.x += pose.tangentX * lunge;
          actor.container.y += pose.tangentY * lunge;
        }
        const brakeLean = braking ? Math.sin((1 - pull) * Math.PI) * 20 : 0;
        const leanTarget = segmentAt(actor.progress) === "corner" ? 1 : 0;
        actor.leanAmount += (leanTarget - actor.leanAmount) * (1 - Math.exp(-dt / CORNER_LEAN_TAU_S));
        // (ty, -tx) points at the bend center on both corners of the loop.
        const inward = projectWithCamera(
          { ...heading, x: heading.x + heading.ty * LANE_GAP, y: heading.y - heading.tx * LANE_GAP },
          camera,
        );
        const inwardLength = Math.hypot(inward.x - pose.x, inward.y - pose.y);
        const inwardScreenX = inwardLength > 1e-6 ? (inward.x - pose.x) / inwardLength : 0;
        const cornerLean = CORNER_LEAN_DEG * actor.leanAmount * inwardScreenX;
        actor.container.setAngle(brakeLean * (pose.flipX ? 1 : -1) + cornerLean);
        actor.container.setScale(1);
        actor.container.setDepth(clearOfStall(heading.x) ? 3001 + pose.y / 10 : pose.y);
        const punch = castingNow && kind === "start" && payoffAge < 0.08 ? 1.08 : 1;
        const inCornerCloseup = cameraState.name === "CLOSEUP" &&
          cameraState.closeupHorseIndex === (actor.horse.number - 1) &&
          shouldScaleHorseInCorner(cameraState);
        const closeupScale = inCornerCloseup ? 1.15 : 1;
        const drawn = horseSpriteScale(pose.scale) * punch * closeupScale;
        const toCamX = camera.groundX - heading.x;
        const toCamY = camera.groundY - heading.y;
        const seen = headingView(heading.tx, heading.ty, toCamX, toCamY);
        const pickKey = `h${actor.horse.number}`;
        const previous = view.picks.get(pickKey);
        const picked = pickHorseAngle(seen, cameraElevationDeg(camera.height, toCamX, toCamY), previous);
        view.picks.set(pickKey, picked);
        if (main && actor.horse.id === race.ranking[0]?.id) winnerSheet = `${picked.set}_a${picked.index} flip=${picked.flip}`;
        if (process.env.NODE_ENV !== "production" && main) {
          // pose.flipX is undefined when travel projects straight up or down the screen.
          const mismatch = picked.flip !== pose.flipX && seen.side >= 0.05 && Math.abs(pose.tangentX) >= 0.05;
          if (mismatch && !actor.flipMismatch) {
            console.warn("heading flip mismatch", actor.horse.number, JSON.stringify({ side: seen.side, sheetYaw: seen.sheetYaw, tangentX: pose.tangentX, tangentY: pose.tangentY, progress: actor.progress }));
            window.__headingFlipMismatch = (window.__headingFlipMismatch ?? 0) + 1;
          }
          actor.flipMismatch = mismatch;
        }
        const angle = HORSE_ANGLES[picked.set][picked.index];
        if (!angle) continue;
        const customSheets = actor.mount.horse != null || actor.mount.rider != null;
        if (main && previous && (previous.set !== picked.set || previous.index !== picked.index) && !customSheets) {
          actor.angleFade = { from: previous, age: 0 };
        }
        const frame = started ? gallopFrame(actor.horse.number, actor.animTime) : IDLE_FRAME;
        const mounted = (!onFoot || sucking) && !dismounted;
        const onScreen = pose.x >= area.x && pose.x <= area.x + area.width && pose.y >= area.y && pose.y <= area.y + area.height;
        if (main && mounted && onScreen) hoofNear += Math.min(1, gallopRate / GALLOP_PLAYBACK);
        const recoil = castingNow && kind === "shot" && payoffAge < 0.45 && payoffAge % 0.08 < 0.05;
        const recoilX = recoil ? (picked.flip ? 14 : -14) : 0;
        const recoilY = sucking ? (-footAge / 0.4) * 420 : 0;
        paintMount(actor, actor, angle, picked, frame, drawn, mounted, recoilX, recoilY);
        const fade = sucking ? 1 - footAge / 0.4 : 1;
        actor.sprite.setAlpha(fade);
        actor.marks.setAlpha(fade);
        actor.rider.setAlpha(fade);
        actor.silks.setAlpha(fade);
        const stumbling = raceTime >= actor.horse.slowFrom && raceTime < actor.horse.slowUntil;
        const flash =
          (stopped && raceTime - actor.horse.stopFrom < 0.15) ||
          (stumbling && raceTime - actor.horse.slowFrom < 0.15);
        const tint = flash ? 0xffffff : farShade(pose.scale);
        const tintMode = flash ? Phaser.TintModes.FILL : Phaser.TintModes.MULTIPLY;
        tintMount(actor, actor.horse.number, tint, tintMode);
        actor.number.setTint(0xffffff);
        const wobble = missed || stopped || stumbling ? Math.sin(raceTime * 26) * 8 : 0;
        actor.sprite.setAngle(wobble);
        actor.marks.setAngle(wobble);
        actor.rider.setAngle(wobble);
        actor.silks.setAngle(wobble);
        if (coats) {
          const shadowKey = coats.shadowKey(picked.set, picked.index, frame, picked.flip);
          const origin = coats.shadowOrigin(picked.set, picked.index);
          if (this.textures.exists(shadowKey)) {
            actor.shadow.setTexture(shadowKey).setOrigin(origin.x, origin.y).setScale(drawn).setFlipX(false);
            actor.shadow.setPosition(actor.container.x - 0.12 * LOGICAL_PER_METER * pose.scale, actor.container.y);
            actor.shadow.setVisible(!onFoot && !dismounted);
            actor.shadow.setDepth(80);
          }
        }
        actor.body.clear();
        actor.lines.clear();
        actor.dust.clear();
        const dir = picked.flip ? 1 : -1;
        const puff = (raceTime * 10 + actor.horse.number) % 1;
        // Phaser draws container Text after the gate's Mesh2D front regardless of depth, so the doors cannot hide it.
        actor.number.setVisible(!onFoot && !dismounted && clearOfStall(heading.x));
        if (onFoot && !sucking) {
          const swing = Math.sin(raceTime * 16 + actor.horse.number) * 14;
          actor.body.lineStyle(5, 0x24180f, 1);
          actor.body.lineBetween(0, -78, 0, -36);
          actor.body.lineBetween(0, -36, -12 + swing, 4);
          actor.body.lineBetween(0, -36, 12 - swing, 4);
          actor.body.lineStyle(4, 0x24180f, 1);
          actor.body.lineBetween(0, -62, -16, -46);
          actor.body.lineBetween(0, -62, 16, -46);
          actor.body.fillStyle(laneColorValue(actor.horse.number), 1);
          actor.body.fillCircle(0, -86, 14);
          actor.body.lineStyle(3, 0x24180f, 1);
          actor.body.strokeCircle(0, -86, 14);
          actor.dust.fillStyle(0xc4a06a, 0.7);
          actor.dust.fillCircle(dir * 10, 2, 4);
        } else if (!dismounted && !braking && pull > 0.15) {
          actor.dust.fillStyle(0xf6ead2, 0.7);
          actor.dust.fillCircle(dir * (36 + puff * 34), -4, 7 - puff * 5);
          actor.dust.fillCircle(dir * (58 + puff * 20), -1, 4);
        }
        const plate = angle.plates[frame] ?? angle.plates[0];
        if (plate) {
          const plateAt = plateScreenOffset(plate, angle.anchorX, angle.anchorY, drawn, picked.flip);
          const glyph = glyphHeightPx(plate.h, drawn);
          const raster = glyphRaster(glyphFontPx(glyph));
          actor.number.setPosition(plateAt.x, plateAt.y).setScale(raster.scale);
          if (actor.number.style.fontSize !== `${raster.font}px`) {
            actor.number.setFontSize(raster.font);
            actor.number.setStroke(laneNumberInk(actor.horse.number).stroke, raster.outline);
          }
        }
        if (castingNow && kind === "jaywalk" && !actor.horse.skillHit) {
          const fence = Math.sin(payoffAge * 30) * 18;
          actor.sprite.setAngle(fence);
          actor.marks.setAngle(fence);
          actor.rider.setAngle(fence);
          actor.silks.setAngle(fence);
        }
        const fadeLayers = actor.fadeLayers;
        const angleFade = actor.angleFade;
        if (angleFade) angleFade.age += dt;
        const fadeAge = angleFade ? angleFade.age / ANGLE_FADE_S : 1;
        const fromAngle = angleFade ? HORSE_ANGLES[angleFade.from.set][angleFade.from.index] : undefined;
        if (main && angleFade && fromAngle && fadeAge < 1 && !customSheets) {
          paintMount(actor, fadeLayers, fromAngle, { ...angleFade.from, flip: picked.flip }, frame, drawn, mounted, recoilX, recoilY);
          for (const layer of [fadeLayers.sprite, fadeLayers.marks, fadeLayers.rider, fadeLayers.silks]) {
            layer.setAlpha((1 - fadeAge) * fade).setAngle(actor.sprite.angle);
          }
          tintMount(fadeLayers, actor.horse.number, tint, tintMode);
        } else {
          // The inset skips the crossfade but leaves the main view's fade running.
          if (main) actor.angleFade = undefined;
          fadeLayers.sprite.setVisible(false);
          fadeLayers.marks.setVisible(false);
          fadeLayers.rider.setVisible(false);
          fadeLayers.silks.setVisible(false);
        }
        if (dismount && dismounted) {
          const trail = dismount.mode === "super" && dismountedFor >= FOOT_START_S ? this.trailOffsets(actor, pose, camera) : [];
          const placed = paintJockey(
            actor.rig,
            {
              dismount,
              since: dismountedFor,
              number: actor.horse.number,
              picked,
              drawn,
              laneColor: laneColorValue(actor.horse.number),
              shade: farShade(pose.scale),
              trail,
              ride: eventSheets.ride,
            },
            actor.rig.runAnim,
          );
          if (placed) actor.number.setPosition(0, -placed.topPx - 16).setVisible(clearOfStall(heading.x));
        }
        const skillWord =
          casting && (kind === "start" || kind === "final-burst")
            ? "가속"
            : onFoot
              ? "도보"
              : stopped
                ? "정지"
                : stumbling
                  ? "감속"
                  : kind === "crown" && since >= 0 && since < 2
                    ? actor.horse.skillHit
                      ? "선두"
                      : "유지"
                    : cutting
                      ? "지름길"
                      : kind === "jaywalk" && missed
                        ? "울타리"
                        : "";
        const word = (dismount && dismounted ? stampWord(dismount, dismountedFor) : "") || skillWord;
        actor.stamp.setText(word).setVisible(word.length > 0);
      }
    }


    /** Screen offsets of the super jockey's recent positions, newest first. */
    trailOffsets(actor: Actor, pose: { x: number; y: number }, camera: Camera) {
      return trailTimes(raceTime).map((time) => {
        const at = projectWithCamera(
          getLogicalAt(trackProgress(actor.horse, time), laneAt(actor.horse.lanes, time)),
          camera,
        );
        return { x: at.x - pose.x, y: at.y - pose.y };
      });
    }

    /** The riderless horse after its jockey has left: down, walking off, grazing, or held in the giant's hand. */
    placeBody(actor: Actor, dismounted: boolean, view: View) {
      const { dismount, fate, number } = actor.horse;
      const rig = actor.rig;
      const placement = dismounted && dismount && fate ? bodyAt(fate, dismount, raceTime, getLogicalAt) : null;
      const container = rig.body.container;
      const heading = placement?.at;
      const camera = view.camera;
      const pose = heading ? projectWithCamera(heading, camera) : null;
      container.setVisible(Boolean(placement && pose?.visible));
      if (!placement || !heading || !pose?.visible) return;
      const toCamX = camera.groundX - heading.x;
      const toCamY = camera.groundY - heading.y;
      const pickKey = `b${number}`;
      const picked = pickHorseAngle(
        headingView(heading.tx, heading.ty, toCamX, toCamY),
        cameraElevationDeg(camera.height, toCamX, toCamY),
        view.picks.get(pickKey),
      );
      view.picks.set(pickKey, picked);
      const angle = HORSE_ANGLES[picked.set][picked.index];
      if (!angle) return;
      const drawn = horseSpriteScale(pose.scale);
      const metrePx = drawn * HORSE_PX_PER_M;
      const lifted = placement.pose === "lifted";
      let shownX = pose.x;
      let shownY = pose.y;
      if (lifted) {
        // The horse stays put while the hand closes, then follows the hand.
        const titan = view.titan;
        const hand = titan && placement.since >= GRAB_CLOSE_S ? grabHandDelta(eventSheets, titan.picked, titan.drawn, placement.since) : null;
        shownX += hand?.x ?? 0;
        shownY += (hand?.y ?? 0) + 0.35 * metrePx * placement.lift;
        const lean = picked.flip ? -1 : 1;
        paintMount(actor, rig.body.layers, angle, picked, IDLE_FRAME, drawn, true, 0, 0);
        container.setAngle(20 * lean * placement.lift);
      } else {
        if (!paintBodyClip(rig.body.layers, eventSheets, placement, picked, drawn)) {
          container.setVisible(false);
          return;
        }
        container.setAngle(0);
      }
      container.setPosition(shownX, shownY);
      // One below the actors, so a jockey falling off or standing beside the horse draws over it.
      container.setDepth((clearOfStall(heading.x) ? 3001 + pose.y / 10 : pose.y) - 1);
      tintMount(rig.body.layers, number, farShade(pose.scale), Phaser.TintModes.MULTIPLY);
      rig.body.layers.sprite.setAlpha(placement.alpha);
      rig.body.layers.marks.setAlpha(placement.alpha);
    }

    /** The giant's place on the path and the view it is drawn from, shared by the giant and the horse in its hand. */
    solveTitan(view: View) {
      const plan = race.titan;
      const fate = plan ? race.horses.find((horse) => horse.id === plan.targetId)?.fate : undefined;
      const placed =
        plan && started && fate?.kind === "eaten"
          ? titanAt(plan.enterAt, fate.grabAt, raceTime, getLogicalAt(fate.at.progress, fate.at.lane))
          : null;
      const camera = view.camera;
      const pose = placed ? projectWithCamera(placed.at, camera) : null;
      if (!placed || !pose?.visible) {
        view.titan = null;
        return;
      }
      const toCamX = camera.groundX - placed.at.x;
      const toCamY = camera.groundY - placed.at.y;
      const picked = pickHorseAngle(
        headingView(placed.at.tx, placed.at.ty, toCamX, toCamY),
        cameraElevationDeg(camera.height, toCamX, toCamY),
        view.picks.get("titan"),
      );
      view.picks.set("titan", picked);
      view.titan = { phase: placed.phase, since: placed.since, at: placed.at, picked, drawn: horseSpriteScale(pose.scale) };
    }

    paintTitan(view: View) {
      if (!titanSprite) return;
      const now = view.titan;
      const pose = now ? projectWithCamera(now.at, view.camera) : null;
      if (!now || !pose?.visible) {
        titanSprite.setVisible(false);
        return;
      }
      paintTitan(titanSprite, eventSheets, {
        phase: now.phase,
        since: now.since,
        x: pose.x,
        y: pose.y,
        drawn: now.drawn,
        picked: now.picked,
        shade: farShade(pose.scale),
        depthAt: (groundY) => (clearOfStall(now.at.x) ? 3001 + groundY / 10 : groundY),
      });
    }

    paintShortcut() {
      cutPath?.clear();
      if (!cutPath) return;
      for (const actor of actors) {
        const horse = actor.horse;
        if (!horse.skillHit || horse.cutUntil <= horse.skillTime) continue;
        const age = raceTime - horse.skillTime;
        const span = horse.cutUntil - horse.skillTime;
        if (age < 0 || age > span + 0.8) continue;
        const fade = age <= span ? 1 : 1 - (age - span) / 0.8;
        const lane = laneAt(horse.lanes, raceTime);
        const from = getLogicalAt(horse.cutFrom, lane);
        const to = getLogicalAt(horse.cutTo, lane);
        const dx = to.x - from.x;
        const dy = to.y - from.y;
        const length = Math.hypot(dx, dy) || 1;
        const nx = -dy / length;
        const ny = dx / length;
        const tNow = Math.min(1, Math.max(0, age / Math.max(span, 1e-6)));
        const t0 = Math.max(0, tNow - 90 / length);
        const t1 = Math.min(1, tNow + 24 / length);
        const at = (t: number) => projectWithCamera({
          x: from.x + dx * t,
          y: from.y + dy * t,
          tx: dx / length,
          ty: dy / length,
        }, currentCamera);
        if (!at(tNow).visible) continue;
        const steps = 8;
        const fillStrip = (half: number, color: number, alpha: number) => {
          const edge = (t: number, side: number) => projectWithCamera({
            x: from.x + dx * t + nx * half * side,
            y: from.y + dy * t + ny * half * side,
            tx: dx / length,
            ty: dy / length,
          }, currentCamera);
          cutPath?.fillStyle(color, alpha * fade);
          cutPath?.beginPath();
          const first = edge(t0, 1);
          cutPath?.moveTo(first.x, first.y);
          for (let step = 1; step <= steps; step += 1) {
            const point = edge(t0 + (t1 - t0) * (step / steps), 1);
            cutPath?.lineTo(point.x, point.y);
          }
          for (let step = steps; step >= 0; step -= 1) {
            const point = edge(t0 + (t1 - t0) * (step / steps), -1);
            cutPath?.lineTo(point.x, point.y);
          }
          cutPath?.closePath();
          cutPath?.fillPath();
        };
        fillStrip(16, 0x2f6b3a, 0.95);
        fillStrip(8, 0xc4a06a, 1);
      }
    }

    paintBrake() {
      brakeHaze?.clear();
      for (const actor of actors) {
        if (actor.progress < 1 || (actor.horse.finishTime > 0 && raceTime > actor.horse.finishTime)) continue;
        const ahead = trackProgress(actor.horse, raceTime + 0.2) - actor.progress;
        const pull = Math.max(0, Math.min(1, ahead / 0.003));
        if (pull < 0.08) continue;
        const logical = getLogicalAt(actor.progress, laneAt(actor.horse.lanes, raceTime));
        const pose = projectWithCamera(logical, currentCamera);
        const backX = -pose.tangentX;
        const backY = -pose.tangentY;
        brakeHaze?.fillStyle(0xf7f4ee, 0.34 + pull * 0.4);
        brakeHaze?.fillCircle(pose.x + backX * 26, pose.y + backY * 16, 14 + pull * 12);
        brakeHaze?.fillStyle(0xd7d2c8, 0.28 + pull * 0.25);
        brakeHaze?.fillCircle(pose.x + backX * 56, pose.y + backY * 24, 20 + pull * 16);
        brakeHaze?.fillCircle(pose.x + backX * 86, pose.y + backY * 18, 16 + pull * 10);
        if (!brakeSkid || pull < 0.15) continue;
        brakeSkid.fillStyle(0x6e675d, 0.22);
        brakeSkid.fillCircle(pose.x + backX * 18, pose.y + backY * 12, 5);
      }
    }

    paintFxTextures() {
      this.drawFx("fx-grain", 16, 16, (ctx) => {
        const ink = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
        ink.addColorStop(0, "rgba(255,255,255,1)");
        ink.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = ink;
        ctx.fillRect(0, 0, 16, 16);
      });
      this.drawFx("fx-ribbon", 256, 48, (ctx) => {
        const ink = ctx.createLinearGradient(0, 0, 256, 0);
        ink.addColorStop(0, "rgba(255,255,255,0)");
        ink.addColorStop(0.2, "rgba(255,250,230,0.95)");
        ink.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.moveTo(8, 24);
        ctx.quadraticCurveTo(90, 2, 250, 20);
        ctx.quadraticCurveTo(90, 46, 8, 24);
        ctx.fill();
      });
      this.drawFx("fx-muzzle", 160, 160, (ctx) => {
        ctx.translate(80, 80);
        for (let ray = 0; ray < 14; ray += 1) {
          ctx.rotate((Math.PI * 2) / 14);
          const length = 28 + (ray % 3) * 24;
          const ink = ctx.createLinearGradient(0, 0, length, 0);
          ink.addColorStop(0, "rgba(255,255,255,1)");
          ink.addColorStop(1, "rgba(255,214,120,0)");
          ctx.fillStyle = ink;
          ctx.beginPath();
          ctx.moveTo(0, -4);
          ctx.lineTo(length, 0);
          ctx.lineTo(0, 4);
          ctx.fill();
        }
      });
      this.drawFx("fx-beam", 320, 40, (ctx) => {
        const ink = ctx.createLinearGradient(0, 0, 0, 40);
        ink.addColorStop(0, "rgba(226,59,59,0)");
        ink.addColorStop(0.32, "rgba(226,59,59,0.9)");
        ink.addColorStop(0.5, "rgba(255,255,255,1)");
        ink.addColorStop(0.68, "rgba(226,59,59,0.9)");
        ink.addColorStop(1, "rgba(226,59,59,0)");
        ctx.fillStyle = ink;
        ctx.fillRect(0, 0, 320, 40);
      });
      this.drawFx("fx-crown", 96, 72, (ctx) => {
        ctx.fillStyle = "#f0c14d";
        ctx.beginPath();
        ctx.moveTo(8, 62);
        ctx.lineTo(8, 28);
        ctx.lineTo(28, 46);
        ctx.lineTo(48, 10);
        ctx.lineTo(68, 46);
        ctx.lineTo(88, 28);
        ctx.lineTo(88, 62);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#fff4c2";
        ctx.fillRect(10, 50, 76, 8);
      });
      this.drawFx("fx-slash", 280, 80, (ctx) => {
        ctx.lineCap = "round";
        ctx.strokeStyle = "rgba(240,193,77,0.95)";
        ctx.lineWidth = 14;
        ctx.beginPath();
        ctx.moveTo(18, 62);
        ctx.quadraticCurveTo(140, 8, 262, 22);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,0.95)";
        ctx.lineWidth = 4;
        ctx.stroke();
      });
    }

    drawFx(key: string, width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
      const canvas = this.textures.createCanvas(key, width, height);
      if (!canvas) return;
      const ctx = canvas.getContext();
      ctx.clearRect(0, 0, width, height);
      paint(ctx);
      canvas.refresh();
    }

    paintPayoff() {
      for (const ghost of ghosts) ghost.setVisible(false);
      ribbon?.setVisible(false);
      muzzle?.setVisible(false);
      tracer?.setVisible(false);
      beam?.clearTint()?.setVisible(false);
      crownMark?.setVisible(false);
      slash?.setVisible(false);
      crackPlate?.setVisible(false);
      crack?.clear();
      marks?.clear();
      if (!skillLive) return;
      const caster = actors.find((actor) => actor.horse.number === skillFocusNumber);
      if (!caster) return;
      const kind = skillById(caster.horse.skillId).kind;
      const age = Math.max(0, wallClock - showStart - INTRO);
      const logical = getLogicalAt(caster.progress, laneAt(caster.horse.lanes, raceTime));
      const pose = projectWithCamera(logical, currentCamera);
      const backX = -pose.tangentX;
      const backY = -pose.tangentY;
      const burst = (x: number, y: number, count: number) => {
        if (sparked || age > 0.05) return;
        sparks?.explode(count, x, y);
        sparked = true;
      };
      const showGhosts = (count: number, gap: number) => {
        for (let index = 0; index < count; index += 1) {
          const ghost = ghosts[index];
          if (!ghost) continue;
          const along = (index + 1) * gap;
          const fadeScale = 1 - index * 0.05;
          ghost
            .setTexture(caster.sprite.texture.key, caster.sprite.frame.name)
            .setOrigin(caster.sprite.originX, caster.sprite.originY)
            .setFlipX(caster.sprite.flipX)
            .setPosition(caster.container.x + backX * along, caster.container.y + backY * along)
            .setScale(caster.sprite.scaleX * fadeScale, caster.sprite.scaleY * fadeScale)
            .setAlpha(0.5 - index * 0.06)
            .setBlendMode(Phaser.BlendModes.ADD)
            .setVisible(true)
            .setDepth(caster.container.depth - 1);
        }
      };
      const layRibbon = (length: number, tint: number) => {
        ribbon
          ?.setPosition(caster.container.x + backX * length * 0.5, caster.container.y + backY * length * 0.5)
          .setRotation(Math.atan2(backY, backX))
          .setDisplaySize(length, 46)
          .setTint(tint)
          .setAlpha(0.92)
          .setVisible(true);
      };
      if (kind === "start") {
        showGhosts(6, 54);
        layRibbon(HORSE_UNIT * 6, 0xffffff);
        burst(caster.container.x + backX * 30, caster.container.y, 22);
      } else if (kind === "final-burst") {
        const along = (axis: number) => {
          const slow = axis * 140;
          const fast = axis * 340;
          return { min: Math.min(slow, fast), max: Math.max(slow, fast) };
        };
        sparks?.setParticleTint(0xff6a2a);
        sparks?.setRadial(false);
        sparks?.updateConfig({ speedX: along(pose.tangentX), speedY: along(pose.tangentY) });
        const wave = Math.floor(age / 0.08);
        if (age < 0.36 && wave < 4 && wave !== sparkWave) {
          sparkWave = wave;
          for (let step = 1; step <= 3; step += 1) {
            sparks?.explode(
              5,
              caster.container.x + pose.tangentX * (28 + 46 * step),
              caster.container.y + pose.tangentY * (28 + 46 * step),
            );
          }
        }
        sparks?.setRadial(true);
        sparks?.updateConfig({ speed: { min: 40, max: 220 } });
      } else if (kind === "recall" && marks) {
        marks.lineStyle(7, 0x7ec8ff, 0.9);
        for (let ring = 0; ring < 3; ring += 1) {
          const radius = 78 + ring * 34;
          const start = age * 2.2 + ring * 0.8;
          marks.beginPath();
          marks.arc(caster.container.x, caster.container.y, radius, start, start + 1.5, false);
          marks.strokePath();
        }
        burst(caster.container.x, caster.container.y - 20, 16);
      } else if (kind === "shot") {
        const shot = Math.floor(age / 0.08);
        const shotAge = age - shot * 0.08;
        const firing = shot < 5 && age < 0.45;
        const noseX = caster.container.x + pose.tangentX * 40;
        const noseY = caster.container.y + pose.tangentY * 40 - 24;
        const target = actors.find((actor) => actor.horse.id === caster.horse.skillTargetId);
        const aimX = target ? target.container.x : caster.container.x + pose.tangentX * HORSE_UNIT * 4;
        const aimY = target ? target.container.y : caster.container.y + pose.tangentY * HORSE_UNIT * 4;
        if (firing && shotAge < 0.05) {
          muzzle?.setPosition(noseX, noseY).setDisplaySize(HORSE_UNIT * 0.7, HORSE_UNIT * 0.7).setVisible(true);
        }
        if (firing) {
          const flight = Math.min(1, shotAge / 0.07);
          const endX = noseX + (aimX - noseX) * flight;
          const endY = noseY + (aimY - noseY) * flight;
          beam
            ?.setPosition((noseX + endX) / 2, (noseY + endY) / 2)
            .setRotation(Math.atan2(endY - noseY, endX - noseX))
            .setDisplaySize(Math.max(8, Math.hypot(endX - noseX, endY - noseY)), 8)
            .setTint(0xfff4c2)
            .setVisible(true);
          tracer?.setPosition(endX, endY).setDisplaySize(28, 28).setVisible(true);
        }
        if (firing && shot === 2 && shotAge < 0.04 && !sparked) {
          sparks?.setParticleTint(0xfff4c2);
          sparks?.explode(10, aimX, aimY);
          sparked = true;
        }
      } else if (kind === "glare") {
        const target = actors.find((actor) => actor.horse.id === caster.horse.skillTargetId);
        const reach = caster.horse.skillHit ? 1 : 0.5;
        const fromY = caster.container.y - 36;
        const aimX = target ? target.container.x : caster.container.x + pose.tangentX * HORSE_UNIT * 5;
        const aimY = target ? target.container.y : caster.container.y + pose.tangentY * HORSE_UNIT * 5;
        const endX = caster.container.x + (aimX - caster.container.x) * reach;
        const endY = fromY + (aimY - fromY) * reach;
        beam
          ?.setPosition((caster.container.x + endX) / 2, (fromY + endY) / 2)
          .setRotation(Math.atan2(endY - fromY, endX - caster.container.x))
          .setDisplaySize(Math.max(8, Math.hypot(endX - caster.container.x, endY - fromY)), 26)
          .setVisible(true);
        if (!caster.horse.skillHit && !sparked && age > 0.12) {
          sparks?.explode(12, endX, endY);
          sparked = true;
        }
      } else if (kind === "crown") {
        const target = actors.find((actor) => actor.horse.id === caster.horse.skillTargetId);
        if (caster.horse.skillHit && age < 0.22 && target) {
          slash
            ?.setPosition((caster.container.x + target.container.x) / 2, (caster.container.y + target.container.y) / 2)
            .setDisplaySize(240, 72)
            .setVisible(true);
        }
        crownMark
          ?.setPosition(caster.container.x, caster.container.y - 82)
          .setDisplaySize(56, 42)
          .setVisible(true)
          .setDepth(caster.container.depth + 4);
        showGhosts(3, 24);
        burst(caster.container.x, caster.container.y - 70, 18);
      } else if (kind === "crack" && crackPlate) {
        const area = visibleArea();
        const cover = Math.max(area.width / crackPlateWidth, area.height / crackPlateHeight) * 1.35;
        const fade = age < 0.75 ? 1 : 1 - (age - 0.75) / 0.35;
        crackPlate.setPosition(caster.container.x, caster.container.y).setScale(cover).setAlpha(Math.max(0, fade)).setVisible(true);
        if (age < 0.08 && crack) {
          crack.fillStyle(0xffffff, 0.72);
          crack.fillRect(area.x, area.y, area.width, area.height);
        }
      }
    }

    orderedField(raceNow: number) {
      return orderByPresentation(
        actors.map((actor) => ({
          id: actor.horse.id,
          name: actor.horse.name,
          number: actor.horse.number,
          color: actor.horse.color,
          shown: actor.shown,
          finishTime: actor.horse.finishTime,
          rank: actor.horse.rank,
        })),
        raceNow,
      );
    }

    publishField(phase: RaceOverlaySnapshot["phase"], countdown: string | null) {
      const ordered = this.orderedField(phase === "racing" ? raceTime : 0);
      const nextKey = ordered.map((horse) => horse.id).join(">");
      const board = presentationBoard(finishState, finishPlan);
      const finishBoard = board.winnerName || board.rows.length > 0 || board.complete ? board : null;
      const boardSig = finishBoard
        ? `${finishBoard.complete ? 1 : 0}|${finishBoard.winnerName ?? ""}|${finishBoard.rows.map((row) => row.id).join(",")}`
        : "";
      const phaseSig = `${phase}|${countdown ?? ""}|${nextKey}|${boardSig}`;
      if (phaseSig === lastPhaseSig && wallClock - lastPresentationAt < 0.1) return;
      lastPhaseSig = phaseSig;
      lastPresentationAt = wallClock;
      hooks.onPresentation({
        phase,
        countdown,
        horses: ordered.map((horse, index) => ({
          id: horse.id,
          name: horse.name,
          number: horse.number,
          place: index + 1,
          progress: horse.shown,
        })),
        finishBoard,
      });
    }
    
    publishCameraDebug() {
      const blend = cameraPresentation.blend;
      const blend01 = cameraBlendProgress(blend, wallClock);
      const stateLabel = cameraStateLabel(cameraState, lastLeadProgress, finishState);
      cameraDebugHost().__raceCamera = {
        state: stateLabel,
        from: blend?.fromName ?? null,
        to: blend?.toName ?? null,
        blend: blend01,
        duration: blend?.duration ?? 0,
        raceTime,
        wallClock,
        leadProgress: lastLeadProgress,
        settled: !blend,
        finishPhase: finishState.phase.kind,
        finishAge: "age" in finishState.phase ? finishState.phase.age : 0,
        sinceMark: finishState.sinceMark,
        result: boardDue(finishState, finishPlan),
        toGo: toGoAt(finishCourse, raceTime),
        winnerSheet,
        horseWidths: actors.filter((actor) => actor.container.visible).map((actor) => actor.sprite.displayWidth),
        winnerWidth: actors.find((actor) => actor.horse.id === race.ranking[0]?.id)?.sprite.displayWidth ?? 0,
      };
    }

    paintDebugOverlay() {
      if (!debugOverlay) return;
      debugOverlay.clear();
      if (cameraDebugHost().__raceDebugVisible === false) {
        debugText?.setVisible(false);
        return;
      }
      debugText?.setVisible(true);
      
      // 무리 중심 계산
      let packCenterX = 0;
      let packCenterY = 0;
      let visibleCount = 0;
      const horsePosSum = { x: 0, y: 0 };
      
      actors.forEach(actor => {
        const logical = getLogicalAt(actor.progress, laneAt(actor.horse.lanes, raceTime));
        packCenterX += logical.x;
        packCenterY += logical.y;
        horsePosSum.x += actor.container.x;
        horsePosSum.y += actor.container.y;
      });
      
      packCenterX /= actors.length;
      packCenterY /= actors.length;
      horsePosSum.x /= actors.length;
      horsePosSum.y /= actors.length;
      
      // 화면 중심 (파란 선 - 가로/세로 전체)
      const { x: centerX, y: centerY } = PROJECTION_CENTER;
      debugOverlay.lineStyle(2, 0x0000ff, 0.6);
      debugOverlay.lineBetween(0, centerY, REFERENCE.width, centerY);
      debugOverlay.lineBetween(centerX, 0, centerX, REFERENCE.height);
      
      // 실제 말 평균 위치 (초록 십자선)
      debugOverlay.lineStyle(4, 0x00ff00, 1);
      debugOverlay.lineBetween(horsePosSum.x - 40, horsePosSum.y, horsePosSum.x + 40, horsePosSum.y);
      debugOverlay.lineBetween(horsePosSum.x, horsePosSum.y - 40, horsePosSum.x, horsePosSum.y + 40);
      
      // 각 말의 노란 점
      actors.forEach(actor => {
        const logical = getLogicalAt(actor.progress, laneAt(actor.horse.lanes, raceTime));
        const projected = projectWithCamera(logical, currentCamera);
        
        if (projected.visible && projected.x >= 0 && projected.x <= REFERENCE.width && projected.y >= 0 && projected.y <= REFERENCE.height) {
          visibleCount++;
        }
        
        debugOverlay?.fillStyle(0xffff00, 1);
        debugOverlay?.fillCircle(actor.container.x, actor.container.y, 10);
      });
      
      // 텍스트 정보
      const offsetX = horsePosSum.x - centerX;
      const offsetY = horsePosSum.y - centerY;
      const blend = cameraPresentation.blend;
      const blend01 = cameraBlendProgress(blend, wallClock);
      const blendLine = blend
        ? `${blend.fromName}→${blend.toName} ${Math.round(blend01 * 100)}% (${Math.max(0, wallClock - blend.startedAt).toFixed(2)}/${blend.duration.toFixed(2)}s)`
        : "settled";
      const stateLabel = cameraStateLabel(cameraState, lastLeadProgress, finishState);
      const infoText = [
        `State: ${stateLabel}`,
        `Blend: ${blendLine}`,
        `Race: ${raceTime.toFixed(3)}s`,
        `Wall: ${wallClock.toFixed(3)}s`,
        `Pack: (${horsePosSum.x.toFixed(0)}, ${horsePosSum.y.toFixed(0)})`,
        `Offset: (${offsetX.toFixed(0)}, ${offsetY.toFixed(0)})`,
        `Logic: (${packCenterX.toFixed(0)}, ${packCenterY.toFixed(0)})`,
        `Center: (${centerX}, ${centerY.toFixed(0)})`,
        `Visible: ${visibleCount}/${actors.length}`,
        `Frame: ${framingRuleFor(cameraState.name) === "all" ? "all" : `top${cameraConfig.framing.topN}`}`,
        `Grass: ${(grassBelowRailFraction(currentCamera) * 100).toFixed(1)}%`,
        `Margin: ${frameMargin.toFixed(1)}px`,
      ].join("\n");
      
      debugText?.setText(infoText);
      this.publishCameraDebug();
    }

    holdDebugShot() {
      const host = cameraDebugHost();
      const info = host.__raceCamera;
      const want = host.__raceCameraWant;
      if (!info || !want || host.__cameraFreeze) return;
      if (info.from === want.from && info.to === want.to && info.duration > 0 && info.blend >= 0.5) {
        host.__cameraFreeze = true;
        host.__raceCameraFrozen = { ...info };
      }
    }
  }

  function visibleArea(): Rect {
    return stage?.bleed ?? { x: 0, y: 0, ...REFERENCE };
  }

  function applyStage(scene: Phaser.Scene, next: LandscapeStage) {
    const { backing, bleed, viewport } = next;
    game.scale.resize(backing.width, backing.height);
    // NONE mode only rewrites the canvas CSS size when its own zoom differs, so set it here.
    game.canvas.style.width = `${viewport.width}px`;
    game.canvas.style.height = `${viewport.height}px`;
    const camera = scene.cameras.main;
    camera.setSize(backing.width, backing.height);
    camera.setOrigin(0, 0);
    camera.setZoom(backing.zoom);
    camera.setScroll(bleed.x, bleed.y);
    for (const layer of grade) {
      layer.setPosition(bleed.x + bleed.width / 2, bleed.y + bleed.height / 2).setDisplaySize(bleed.width, bleed.height);
    }
  }

  const game = new Phaser.Game({
    type: Phaser.WEBGL,
    parent,
    width: REFERENCE.width,
    height: REFERENCE.height,
    backgroundColor: BACKDROP,
    callbacks: {
      postBoot: (booted) => {
        booted.canvas.style.opacity = "0";
      },
    },
    scene: RaceScene,
    render: {
      mipmapFilter: "LINEAR_MIPMAP_LINEAR",
    },
    scale: {
      mode: Phaser.Scale.NONE,
    },
    banner: false,
    // Sound runs on one session-wide AudioContext in game/audio/engine.ts, which outlives this game.
    audio: { noAudio: true },
  });
  cameraDebugHost().__raceGame = game;
  return {
    setStage(next) {
      waitingForLandscape = next.kind === "portrait";
      if (next.kind === "portrait") {
        // The scene stops updating while portrait, so the inset frame would stay up over the rotate prompt.
        insetFrame.show(null, 0, "");
        return;
      }
      stage = next;
      if (created) applyStage(game.scene.getScene("race"), next);
    },
    start() {
      if (armed) return;
      armed = true;
      prepareRaceAudio(race);
    },
    destroy: (removeCanvas) => {
      if (armed) endRaceAudio();
      insetFrame.destroy();
      game.destroy(removeCanvas);
    },
  };
}
