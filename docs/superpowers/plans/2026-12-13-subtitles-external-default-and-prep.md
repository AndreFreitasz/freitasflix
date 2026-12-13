# Legenda externa como padrão + preparação noturna — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every playback opens with the external Portuguese subtitle when one exists, and embedded text subtitles are extracted overnight so the first open never waits.

**Architecture:** A pure helper (`src/apps/freitas/subtitles.ts`) decides the subtitle index; the legacy `playbackManager` calls it at its single track-decision point (covers every way playback starts, including next-episode autoplay) and the title page uses it to show the right default. The bridge gets a nightly job that asks Jellyfin for one embedded text subtitle per item, which makes Jellyfin extract and cache all of that file's text subtitles.

**Tech Stack:** TypeScript/React (Freitas+), legacy jellyfin-web JS player, Node 18+ ESM bridge without dependencies, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-external-subtitle-default-design.md`

## Global Constraints

- Branch `freitas` is the deploy branch: pushing it builds and publishes. Do **not** push; commit only.
- Bridge stays dependency-free (Node builtins + global `fetch`), user-facing log text in Portuguese like the rest of the file.
- "Português" = language codes `pt`, `pt-BR`, `pt-PT`, `por`, `pob`, `ptb`, case-insensitive.
- Preference order among external Portuguese tracks: not forced, then not hearing-impaired, then `pt-BR`/`pob`/`ptb`, then lowest `Index`.
- A subtitle chosen explicitly always wins; a remembered "off" (-1) from the previous item stays off.
- Night window defaults: start 4h (`SUBTITLE_PREP_HOUR`), no new item after 8h (`SUBTITLE_PREP_END_HOUR`); requires `JELLYFIN_API_KEY`, otherwise the job is off and logs that once.
- Local test command (the repo's full `npm ci` is blocked in this sandbox): `npx vitest run --config /tmp/vt/vitest.config.mjs --root .` — it runs `src/apps/freitas/subtitles*.test.ts`, `bridge/*.test.mjs` and the player helper tests in a node environment.

## Review Focus

1. Item whose only Portuguese subtitles are embedded (no external) → behaviour unchanged (server/remembered choice). Pinned in Task 1 (`returns undefined when no external Portuguese track`).
2. Next episode starts by itself after the viewer turned subtitles off → stays off. Pinned in Task 1 (`keeps remembered off`).
3. External track with language `null`/missing (Bazarr file Jellyfin couldn't tag) → not treated as Portuguese. Pinned in Task 1.
4. Item with only image subtitles (PGS) or no subtitles → nightly job skips it without a request. Pinned in Task 3 (`embeddedTextSubtitle` returns null).
5. Jellyfin slow/failing on one item during the night → job logs and continues with the next item; never two runs at once. Pinned in Task 3 (`continues after a failed item`).

---

### Task 1: Subtitle preference helper

**Files:**
- Create: `src/apps/freitas/subtitles.ts`
- Test: `src/apps/freitas/subtitles.test.ts`

**Interfaces:**
- Produces:
  - `interface SubtitleStreamLike { Type?: string | null; Index?: number | null; IsExternal?: boolean | null; Language?: string | null; IsForced?: boolean | null; IsHearingImpaired?: boolean | null }`
  - `isPortuguese(language?: string | null): boolean`
  - `preferredExternalSubtitle(streams?: SubtitleStreamLike[] | null): number | undefined` — index of the best external Portuguese subtitle, per Global Constraints order.
  - `resolveSubtitleIndex(explicit: number | null | undefined, remembered: number | null | undefined, streams?: SubtitleStreamLike[] | null): number | undefined` — explicit → explicit; remembered `-1` → `-1`; else preferred external; else remembered; else `undefined` (let the server decide).

- [ ] **Step 1: Write the failing tests** in `subtitles.test.ts` (vitest), using these streams:

```ts
const embPt = { Type: 'Subtitle', Index: 3, IsExternal: false, Language: 'por' };
const embForced = { Type: 'Subtitle', Index: 4, IsExternal: false, Language: 'por', IsForced: true };
const extPt = { Type: 'Subtitle', Index: 7, IsExternal: true, Language: 'pt-BR' };
const extForced = { Type: 'Subtitle', Index: 8, IsExternal: true, Language: 'pt-BR', IsForced: true };
const extHi = { Type: 'Subtitle', Index: 9, IsExternal: true, Language: 'por', IsHearingImpaired: true };
const extEn = { Type: 'Subtitle', Index: 10, IsExternal: true, Language: 'eng' };
const extNoLang = { Type: 'Subtitle', Index: 11, IsExternal: true, Language: null };
const audio = { Type: 'Audio', Index: 1, IsExternal: true, Language: 'por' };
```

  Tests and assertions:
  - `isPortuguese`: true for `pt`, `PT-br`, `pt-PT`, `por`, `pob`, `ptb`; false for `eng`, `spa`, `''`, `null`, `undefined`, `portugal`.
  - `prefers external Portuguese over embedded`: `preferredExternalSubtitle([embPt, embForced, extPt])` → `7`.
  - `prefers full over forced`: `[extForced, extPt]` → `7`.
  - `prefers non hearing-impaired`: `[extHi, extPt]` → `7`; `[extHi]` → `9`.
  - `prefers pt-BR when the rest ties`: `[{...extPt, Index: 12, Language: 'pt-PT'}, extPt]` → `7`.
  - `ignores audio, non-Portuguese and untagged externals`: `[audio, extEn, extNoLang]` → `undefined`.
  - `returns undefined when no external Portuguese track`: `[embPt, embForced]` → `undefined`; `undefined` and `[]` → `undefined`.
  - `resolveSubtitleIndex`: `(5, 2, [extPt])` → `5`; `(-1, undefined, [extPt])` → `-1`; `(undefined, -1, [extPt])` → `-1` (**keeps remembered off**); `(undefined, 3, [extPt])` → `7`; `(undefined, 3, [embPt])` → `3`; `(null, undefined, [embPt])` → `undefined`.

- [ ] **Step 2: Run to verify they fail**
Run: `npx vitest run --config /tmp/vt/vitest.config.mjs --root . src/apps/freitas/subtitles.test.ts`
Expected: FAIL — cannot resolve `./subtitles`.

- [ ] **Step 3: Implement the four exports in `subtitles.ts`** (no imports needed; ranking by a sort key over the filtered external Portuguese subtitle streams).

- [ ] **Step 4: Run to verify they pass** — same command, Expected: all PASS.

- [ ] **Step 5: Commit**
```bash
git add src/apps/freitas/subtitles.ts src/apps/freitas/subtitles.test.ts
git commit -m "feat(subtitles): pick the external Portuguese subtitle when there is one"
```

### Task 2: Use the preference in the player and on the title page

**Files:**
- Modify: `src/components/playback/playbackmanager.js` (inside `playAfterBitrateDetect`, right after the `autoSetNextTracks(...)` block that copies `trackOptions.DefaultSubtitleStreamIndex` into `options.subtitleStreamIndex`)
- Modify: `src/apps/freitas/components/Tracks.tsx` (the `subtitleIndex` default)

**Interfaces:**
- Consumes: `resolveSubtitleIndex`, `preferredExternalSubtitle` from Task 1 (`apps/freitas/subtitles`).

- [ ] **Step 1: Wire the player.** In `playAfterBitrateDetect`, compute
  `resolveSubtitleIndex(playOptions.subtitleStreamIndex, trackOptions.DefaultSubtitleStreamIndex, mediaStreams)`;
  when it returns a number different from `options.subtitleStreamIndex`, assign it to `options.subtitleStreamIndex` and set `isIdFallbackNeeded = true` (so `mediaSourceId ||= item.Id` still runs). Import path follows the file's existing absolute imports (e.g. `import { resolveSubtitleIndex } from 'apps/freitas/subtitles';`). Add a one-line comment saying why (external subtitles open instantly; embedded ones make the server read the whole file).

- [ ] **Step 2: Title page default.** In `Tracks.tsx`, the shown default becomes
  `subtitle ?? preferredExternalSubtitle(source?.MediaStreams) ?? source?.DefaultSubtitleStreamIndex ?? -1`.
  Do not change the `chosen`/`tracks` logic: when the viewer did not pick, nothing is passed and the player applies the same rule.

- [ ] **Step 3: Check nothing else broke.** Run the local test command from Global Constraints; Expected: all PASS. Syntax-check both edited files (the full typecheck runs in CI's build; this sandbox lacks the repo's packages):
`node -e "const ts=require('/tmp/vt/node_modules/typescript');for(const f of ['src/components/playback/playbackmanager.js','src/apps/freitas/components/Tracks.tsx']){const r=ts.transpileModule(require('fs').readFileSync(f,'utf8'),{fileName:f,reportDiagnostics:true,compilerOptions:{jsx:'react-jsx',allowJs:true}});console.log(f,r.diagnostics.length)}"`
Expected: both files print `0`.

- [ ] **Step 4: Commit**
```bash
git add src/components/playback/playbackmanager.js src/apps/freitas/components/Tracks.tsx
git commit -m "feat(subtitles): start every playback on the external Portuguese subtitle"
```

### Task 3: Nightly subtitle preparation in the bridge

**Files:**
- Modify: `bridge/freitas-bridge.mjs` (config, new section, startup)
- Modify: `bridge/docker-compose.yml` (document `JELLYFIN_API_KEY`, `SUBTITLE_PREP_HOUR`, `SUBTITLE_PREP_END_HOUR`, commented, no real key)
- Test: `bridge/freitas-bridge.test.mjs`

**Interfaces:**
- Produces (exported from `freitas-bridge.mjs`):
  - `config.jellyfinKey: string` (`JELLYFIN_API_KEY`), `config.subtitlePrepHour: number` (default `4`), `config.subtitlePrepEndHour: number` (default `8`)
  - `embeddedTextSubtitle(item): { mediaSourceId: string, index: number } | null` — first media source's first stream with `Type === 'Subtitle'`, `IsTextSubtitleStream === true`, `IsExternal !== true`; `null` otherwise.
  - `inPrepWindow(date: Date, startHour: number, endHour: number): boolean` — `startHour <= date.getHours() < endHour` (local time).
  - `prepareSubtitles(options?: { now?: () => Date, done?: Set<string> }): Promise<{ prepared: number, failed: number, skipped: number }>` — pages through `GET {jellyfin}/Items?Recursive=true&IncludeItemTypes=Movie,Episode&Fields=MediaSources&StartIndex=…&Limit=100` with header `X-Emby-Token: <key>`; for each item not in `done` with an `embeddedTextSubtitle`, requests `GET {jellyfin}/Videos/{Id}/{mediaSourceId}/Subtitles/{index}/Stream.srt` (timeout 15 min) one at a time; adds the item id to `done` on success; logs and counts a failure and continues; stops starting new items once `inPrepWindow(now(), …)` is false.
  - `startSubtitlePrep()` — no-op that logs once `preparação de legendas desligada: defina JELLYFIN_API_KEY` when the key is missing; otherwise checks every 10 min and runs `prepareSubtitles` when inside the window and not already running (one run per night: remember the date of the last completed run).

- [ ] **Step 1: Write the failing tests** in `bridge/freitas-bridge.test.mjs` (vitest; stub `globalThis.fetch` with `vi.stubGlobal`, set `config.jellyfin = 'http://jf'` and `config.jellyfinKey = 'k'` in `beforeEach`):
  - `embeddedTextSubtitle` → `{ mediaSourceId: 'ms1', index: 3 }` for `{ MediaSources: [{ Id: 'ms1', MediaStreams: [{ Type: 'Audio', Index: 1 }, { Type: 'Subtitle', Index: 2, IsTextSubtitleStream: true, IsExternal: true }, { Type: 'Subtitle', Index: 3, IsTextSubtitleStream: true, IsExternal: false }] }] }`; `null` for only `{ Type: 'Subtitle', Index: 5, IsTextSubtitleStream: false }` (PGS), for no `MediaSources`, and for an empty object.
  - `inPrepWindow(new Date(2026, 11, 14, 4, 0), 4, 8)` true; `… 7, 59` true; `… 8, 0` false; `… 3, 59` false.
  - `prepareSubtitles requests one embedded subtitle per item`: items page `{ Items: [A, B, C], TotalRecordCount: 3 }` where A has an embedded text sub (ms `a`, index 3), B only external, C embedded (ms `c`, index 2); expect subtitle requests exactly to `http://jf/Videos/A/a/Subtitles/3/Stream.srt` and `http://jf/Videos/C/c/Subtitles/2/Stream.srt`, every request carrying header `X-Emby-Token: k`, result `{ prepared: 2, failed: 0, skipped: 1 }`.
  - `skips items already done`: same items with `done = new Set(['A'])` → only C requested.
  - `continues after a failed item`: A's subtitle request answers 500 → C still requested; result `{ prepared: 1, failed: 1, skipped: 1 }`; `done` contains `C` and not `A`.
  - `stops starting items outside the window`: `now` returns 04:00 for the first call and 08:00 afterwards → only the first eligible item requested.

- [ ] **Step 2: Run to verify they fail**
Run: `npx vitest run --config /tmp/vt/vitest.config.mjs --root . bridge/freitas-bridge.test.mjs`
Expected: FAIL — exports not defined.

- [ ] **Step 3: Implement** the config entries, the three exported functions and `startSubtitlePrep()` in a new `/* ---------------- subtitle preparation ---------------- */` section; call `startSubtitlePrep()` next to `startAutoImport()` at startup; add the three variables to the header comment and the startup log JSON (`legendas: !!config.jellyfinKey`). Reuse `fetchJson` for the items listing; for the subtitle request use `fetch` + `AbortController` (body is SRT text, discard it).

- [ ] **Step 4: Run to verify they pass** — same command, Expected: all PASS; then the full local test command, Expected: all PASS; then `node --check bridge/freitas-bridge.mjs` — Expected: no output.

- [ ] **Step 5: Commit**
```bash
git add bridge/freitas-bridge.mjs bridge/freitas-bridge.test.mjs bridge/docker-compose.yml
git commit -m "freitas-bridge: prepare embedded subtitles overnight so the first open doesn't wait"
```
