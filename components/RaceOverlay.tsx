"use client";

import { AudioToggle } from "@/components/AudioToggle";
import type { CSSProperties } from "react";
import { laneColor } from "@/game/laneColors";
import {
  clamp01,
  formatRaceMeters,
  leadMeters,
  overlayLayout,
  rankBoardHeight,
  type OverlayHorse,
  type RaceOverlaySnapshot,
} from "@/game/overlayLayout";
import { RACE_METERS } from "@/game/track";
import type { LandscapeStage } from "@/game/stage";
import { LaneBadge } from "@/components/LaneBadge";
import { RaceResult } from "@/components/RaceResult";

type Props = {
  stage: LandscapeStage;
  snapshot: RaceOverlaySnapshot;
  comment: string;
  finished?: boolean;
  onRematch: () => void;
  onChangeSettings: () => void;
};

export function RaceOverlay({ stage, snapshot, comment, finished = false, onRematch, onChangeSettings }: Props) {
  const { frame, scale, hud } = stage;
  const showHud = snapshot.phase !== "countdown";
  const board = snapshot.finishBoard;
  const showBoard = !!board && board.rows.length > 0;

  return (
    <div data-testid="race-overlay" data-phase={snapshot.phase} className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      <div
        style={{
          position: "absolute",
          left: frame.x,
          top: frame.y,
          width: overlayLayout.view.width,
          height: overlayLayout.view.height,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      >
        {!showHud && snapshot.countdown ? <Countdown label={snapshot.countdown} /> : null}
        <div
          data-testid="race-hud"
          style={{ position: "absolute", left: hud.x, top: hud.y, width: hud.width, height: hud.height }}
        >
          {!showBoard ? <AudioToggle corner="hud" /> : null}
          {showHud ? <RankBoard horses={snapshot.horses} /> : null}
          {showHud && !showBoard ? <Ticker comment={comment} horses={snapshot.horses} /> : null}
          {showHud && board && (board.winnerName || showBoard) ? (
            <RaceResult
              rows={board.rows}
              winnerName={board.winnerName}
              complete={board.complete || finished}
              hudHeight={hud.height}
              onRematch={onRematch}
              onChangeSettings={onChangeSettings}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function panelStyle(radius: number): CSSProperties {
  return {
    position: "absolute",
    boxSizing: "border-box",
    borderRadius: radius,
    background: overlayLayout.style.panel,
    boxShadow: `inset 0 0 0 1px ${overlayLayout.style.panelEdge}`,
  };
}

function textStyle(fontSize: number, color: string, fontWeight = 700): CSSProperties {
  return {
    color,
    fontFamily: overlayLayout.style.fontFamily,
    fontWeight,
    fontSize,
    lineHeight: 1,
    whiteSpace: "nowrap",
  };
}

function RankBoard({ horses }: { horses: OverlayHorse[] }) {
  const board = overlayLayout.board;
  const podium = horses.filter((horse) => horse.place >= 1 && horse.place <= 3);
  const chase = horses.filter((horse) => horse.place >= 4);

  return (
    <div
      data-testid="ranking"
      data-podium-count={podium.length}
      data-chase-count={chase.length}
      style={{
        ...panelStyle(board.radius),
        left: board.left,
        top: board.top,
        width: board.width,
        height: rankBoardHeight(horses.length),
      }}
    >
      <ol style={rowStyle(board.padX, board.podium.top, board.podium.gap)}>
        {podium.map((horse) => (
          <PodiumCard key={horse.id} horse={horse} />
        ))}
      </ol>
      <ol style={rowStyle(board.padX, board.chase.top, board.chase.gap)}>
        {chase.map((horse) => (
          <ChaseChip key={horse.id} horse={horse} />
        ))}
      </ol>
    </div>
  );
}

function rowStyle(left: number, top: number, gap: number): CSSProperties {
  return {
    position: "absolute",
    left,
    top,
    display: "flex",
    gap,
    margin: 0,
    padding: 0,
    listStyle: "none",
  };
}

function PodiumCard({ horse }: { horse: OverlayHorse }) {
  const card = overlayLayout.board.podium;
  const { style } = overlayLayout;
  const first = horse.place === 1;
  return (
    <li
      data-testid="podium-card"
      data-place={horse.place}
      data-lane={horse.number}
      style={{
        width: card.width,
        height: card.height,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        paddingLeft: card.padLeft,
        borderRadius: card.radius,
        border: `${card.border}px solid ${first ? style.first : style.border}`,
      }}
    >
      <span style={{ ...textStyle(card.placeSize, first ? style.first : style.text, 800), width: card.placeWidth }}>
        {horse.place}
      </span>
      <LaneBadge number={horse.number} size={card.badge} fontSize={card.badgeSize} />
      <span data-testid="rank-slot-name" style={{ ...textStyle(card.nameSize, style.text, 800), marginLeft: card.nameGap }}>
        {horse.name}
      </span>
    </li>
  );
}

function ChaseChip({ horse }: { horse: OverlayHorse }) {
  const chip = overlayLayout.board.chase;
  return (
    <li
      data-testid="chase-chip"
      data-place={horse.place}
      data-lane={horse.number}
      style={{
        width: chip.width,
        height: chip.height,
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        paddingLeft: chip.padLeft,
        borderRadius: chip.radius,
        border: `${chip.border}px solid ${overlayLayout.style.border}`,
      }}
    >
      <span style={{ ...textStyle(chip.placeSize, overlayLayout.style.text, 600), width: chip.placeWidth, letterSpacing: -0.5 }}>
        {horse.place}
      </span>
      <LaneBadge number={horse.number} size={chip.badge} fontSize={chip.badgeSize} />
    </li>
  );
}

function Ticker({ comment, horses }: { comment: string; horses: OverlayHorse[] }) {
  const ticker = overlayLayout.ticker;
  const { caption } = ticker;
  const { style } = overlayLayout;
  return (
    <div
      data-testid="ticker"
      style={{ ...panelStyle(ticker.radius), left: ticker.left, right: ticker.right, bottom: ticker.bottom, height: ticker.height }}
    >
      <div
        style={{
          position: "absolute",
          left: caption.insetX,
          right: caption.insetX,
          top: caption.top,
          height: caption.height,
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          gap: caption.labelGap,
          padding: `0 ${caption.padX}px`,
          borderRadius: caption.radius,
          border: `${caption.border}px solid ${style.border}`,
        }}
      >
        <span style={textStyle(caption.labelSize, style.border)}>{caption.label}</span>
        <p aria-live="polite" style={{ ...textStyle(caption.textSize, style.text, 800), margin: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
          {comment}
        </p>
      </div>
      <Progress horses={horses} />
    </div>
  );
}

function Progress({ horses }: { horses: OverlayHorse[] }) {
  const bar = overlayLayout.ticker.progress;
  const lead = horses.reduce((max, horse) => Math.max(max, clamp01(horse.progress)), 0);
  const back = [...horses].sort((a, b) => b.place - a.place);
  return (
    <>
      <div
        data-testid="progress"
        style={{
          position: "absolute",
          left: bar.left,
          right: bar.right,
          top: bar.centerY - bar.barHeight / 2,
          height: bar.barHeight,
          borderRadius: bar.barHeight / 2,
          background: bar.track,
        }}
      >
        <div style={{ width: `${lead * 100}%`, height: "100%", borderRadius: "inherit", background: bar.fill }} />
        {back.map((horse) => (
          <span
            key={horse.id}
            data-testid="progress-marker"
            data-lane={horse.number}
            style={{
              position: "absolute",
              left: `calc(${clamp01(horse.progress) * 100}% - ${bar.marker / 2}px)`,
              top: (bar.barHeight - bar.marker) / 2,
              width: bar.marker,
              height: bar.marker,
              boxSizing: "border-box",
              borderRadius: "50%",
              background: laneColor(horse.number),
              border: `${bar.markerEdge}px solid #FFFFFF`,
            }}
          />
        ))}
      </div>
      <span
        style={{
          ...textStyle(bar.distanceSize, overlayLayout.style.text, 600),
          position: "absolute",
          right: bar.distanceRight,
          top: bar.centerY,
          transform: "translateY(-50%)",
        }}
      >
        {formatRaceMeters(leadMeters(horses))} / {formatRaceMeters(RACE_METERS)}m
      </span>
    </>
  );
}

const COUNTDOWN_EXTRUDE = Array.from({ length: overlayLayout.countdown.depth }, (_, step) => {
  const t = step / (overlayLayout.countdown.depth - 1);
  const shade = `rgb(${Math.round(150 - 92 * t)}, ${Math.round(96 - 62 * t)}, ${Math.round(34 - 22 * t)})`;
  return `${-(step + 1) * 0.6}px ${step + 1}px 0 ${shade}`;
})
  .concat("-18px 34px 28px rgba(30, 14, 4, 0.55)")
  .join(", ");

const COUNTDOWN_FACE = [
  "repeating-linear-gradient(178deg, rgba(255, 250, 225, 0) 0 6px, rgba(255, 250, 225, 0.22) 6px 8px, rgba(140, 86, 24, 0.12) 8px 11px)",
  "linear-gradient(180deg, #fff6d6 0%, #f5d68c 28%, #dba552 50%, #c98a36 62%, #f2cf82 82%, #fff0c2 100%)",
].join(", ");

function Countdown({ label }: { label: string }) {
  const box = overlayLayout.countdown;
  const glyph: CSSProperties = {
    position: "absolute",
    inset: 0,
    ...textStyle(box.fontSize, "transparent", 900),
    fontFamily: "var(--font-geist-sans), sans-serif",
    fontStyle: "italic",
    textAlign: "center",
  };
  return (
    <div
      data-testid="countdown"
      role="status"
      aria-label={label}
      style={{
        position: "absolute",
        left: 0,
        width: overlayLayout.view.width,
        height: box.fontSize,
        top: box.centerY - box.fontSize / 2,
      }}
    >
      <div key={label} style={{ position: "absolute", inset: 0, animation: "countdown-pop 0.8s ease-out both" }}>
        <span aria-hidden style={{ ...glyph, color: "#2a1406", WebkitTextStroke: "6px #2a1406", textShadow: COUNTDOWN_EXTRUDE }}>
          {label}
        </span>
        <span aria-hidden style={{ ...glyph, WebkitTextStroke: "5px #fff0c4" }}>
          {label}
        </span>
        <span aria-hidden style={{ ...glyph, background: COUNTDOWN_FACE, WebkitBackgroundClip: "text", backgroundClip: "text" }}>
          {label}
        </span>
      </div>
    </div>
  );
}
