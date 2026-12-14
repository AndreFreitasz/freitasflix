# Vinheta de abertura — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Play the 3.5 s Freitas+ intro video before every movie and episode start (including binge), with the title loading underneath and held until the intro ends.

**Architecture:** A pre-rendered MP4 asset played in a full-screen overlay by `src/apps/freitas/intro.ts`; `playbackmanager.js` marks new-title starts with `streamInfo.freitasIntro`; `htmlVideoPlayer` starts the overlay and gates the title's first `playing` through a pure, tested gate.

**Tech Stack:** TypeScript/JS (jellyfin-web fork), vitest, Python + Pillow/numpy/scipy + ffmpeg for the asset.

**Spec:** `docs/superpowers/specs/2026-12-14-intro-vignette-design.md`

## Global Constraints
- Do not push; commit only (the controller publishes after the final review).
- Intro only when `item.MediaType === 'Video'` and `item.Type` is `Movie` or `Episode`.
- Stream changes (`changeStream` / `changeStreamToUrl`) never play the intro.
- Overlay above everything (z-index above `.docspinner` 9999999), black background, no skip control.
- Sound first; on `NotAllowedError` retry muted. Safety cap 5000 ms. Fade-out 250 ms.
- Local tests: `npx vitest run --config /tmp/vt/vitest.config.mjs --root .` (add `src/apps/freitas/intro*.test.ts` to the include list); other files: `ts.transpileModule` 0 diagnostics.

## Review Focus
1. Changing audio/subtitle/quality mid-episode must not replay the intro.
2. Stopping/closing the player during the intro removes the overlay and never leaves the title paused/muted.
3. Title ready before the intro ends: no audio leak, resumes from the right position with the user's mute state restored.
4. Intro video fails to load (404, codec): playback still starts (gate releases on error/timeout).
5. Next episode auto-advance shows the intro again.

---

### Task 1: Intro asset
**Files:** Create `brand/intro.py` (from the approved preview generator, scaled for 1920×1080), Create `src/assets/freitas/intro.mp4`.
- [ ] Port the preview script; all pixel sizes scale by `W / 1280`. Output 1920×1080, 30 fps, 3.5 s, H.264 `-preset veryfast -crf 20`, AAC 160k, `+faststart`.
- [ ] Verify: `ffprobe` duration 3.5 and size < 1 MB; check stills at 0.9 s, 1.9 s, 2.5 s, 3.3 s.
- [ ] Commit.

### Task 2: `intro.ts` helpers (TDD)
**Files:** Create `src/apps/freitas/intro.ts`, `src/apps/freitas/intro.test.ts`.
**Produces:** `shouldPlayIntro(item?: { MediaType?: string | null; Type?: string | null } | null): boolean`; `createIntroGate()` → `{ start(done: Promise<void>): void; active(): boolean; onPlaying(elem: GateMedia): boolean; cancel(): void }` where `GateMedia = { muted: boolean; pause(): void; play(): Promise<unknown> | void }` — `onPlaying` returns true when it held the element (paused + muted, remembers the previous `muted`); when `done` settles, a held element gets its `muted` restored and `play()`; `cancel()` restores `muted` without playing; `playIntro(): { done: Promise<void>; cancel(): void }` (DOM overlay, see spec; `cancel` removes the overlay at once).
- [ ] Tests: shouldPlayIntro true for Movie/Episode video, false for Audio, Trailer, TvChannel, MusicVideo, null; gate: not active before start; onPlaying while active pauses+mutes and returns true; after done resolves → muted restored (true stays true, false back to false) and play called once; onPlaying after done → false, no pause; done rejects → still released; cancel → muted restored, play not called, not active.
- [ ] RED → implement → GREEN; transpile check; commit.

### Task 3: Wiring
**Files:** Modify `src/components/playback/playbackmanager.js` (new-title server path in `playAfterBitrateDetect`: `streamInfo.freitasIntro = shouldPlayIntro(item)`), `src/plugins/htmlVideoPlayer/plugin.js` (in `play()`: after `createMediaElement`, if `options.freitasIntro` start `playIntro()` and `gate.start(...)`; in `onPlaying`: `if (this.#introGate.onPlaying(elem)) return;` before the first-start logic is skipped? — no: hold must not skip the `#started` bookkeeping; call the gate at the top of `onPlaying` and let the rest run; on `stop`/`destroy`: `gate.cancel()` and remove the overlay).
- [ ] Verify: full local suite; transpile both files; commit.
