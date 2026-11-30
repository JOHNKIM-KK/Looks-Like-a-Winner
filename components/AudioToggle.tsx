"use client";

import { useSyncExternalStore } from "react";
import { getAudioPrefs, setAudioPrefs, subscribeAudioPrefs } from "@/game/audio/engine";
import { DEFAULT_PREFS } from "@/game/audio/mix";

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      {muted ? (
        <path d="M17 9l5 6M22 9l-5 6" />
      ) : (
        <>
          <path d="M16.5 8.5a5 5 0 0 1 0 7" />
          <path d="M19 6a8.5 8.5 0 0 1 0 12" />
        </>
      )}
    </svg>
  );
}

const CORNERS = {
  // Empty on every screen until the results board takes the top right.
  topRight: { right: "calc(env(safe-area-inset-right) + 12px)", top: "calc(env(safe-area-inset-top) + 12px)" },
  // Inside the scaled race HUD, so it shrinks with the HUD and the event inset can sit just below it.
  hud: { right: 18, top: 12 },
  // Free while the results board is up: the ticker is hidden then.
  bottomLeft: { left: "calc(env(safe-area-inset-left) + 12px)", bottom: "calc(env(safe-area-inset-bottom) + 12px)" },
} as const;

/** Mute button and volume slider. Persists in localStorage; sound is on at a modest level by default. */
export function AudioToggle({ corner }: { corner: keyof typeof CORNERS }) {
  const prefs = useSyncExternalStore(subscribeAudioPrefs, getAudioPrefs, () => DEFAULT_PREFS);
  const silent = prefs.muted || prefs.volume === 0;
  return (
    <div
      className="pointer-events-auto absolute z-40 flex items-center gap-2 rounded-full bg-[#2a2124]/70 px-2 py-1 text-[#f4efe8] backdrop-blur-sm"
      style={CORNERS[corner]}
    >
      <button
        type="button"
        data-testid="audio-toggle"
        aria-pressed={prefs.muted}
        aria-label={prefs.muted ? "소리 켜기" : "소리 끄기"}
        className="grid h-8 w-8 place-items-center rounded-full hover:bg-white/10"
        onClick={() => setAudioPrefs({ ...prefs, muted: !prefs.muted })}
      >
        <SpeakerIcon muted={silent} />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        aria-label="음량"
        data-testid="audio-volume"
        value={Math.round(prefs.volume * 100)}
        onChange={(event) => setAudioPrefs({ muted: false, volume: Number(event.target.value) / 100 })}
        className="w-20 accent-[#f4efe8]"
      />
    </div>
  );
}
