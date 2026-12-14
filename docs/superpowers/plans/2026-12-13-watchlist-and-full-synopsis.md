# Watchlist e sinopse completa — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the full synopsis on title pages, and replace the Favorites tab with a per-user Watchlist kept by the freitas-bridge that accepts downloaded and not-downloaded titles.

**Architecture:** The bridge keeps `watchlist.json` (per Jellyfin user id) next to its `.mjs`, exposes `/api/watchlist*` routes, decorates entries with the existing Discover state and prunes titles finished after they were added. The Freitas+ UI gets pure helpers (`src/apps/freitas/watchlist.ts`), React Query hooks in `bridge.ts`, a shared `WatchlistButton`, and a Watchlist tab in `home.tsx`; without a bridge everything stays as today.

**Tech Stack:** Node 22 ESM (builtins only) for the bridge; React + TypeScript + React Query + SCSS for the UI; vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-watchlist-and-full-synopsis-design.md`

## Global Constraints

- Branch `freitas` is the deploy branch: pushing it builds and publishes. Do **not** push; commit only.
- The bridge stays a **single file** `bridge/freitas-bridge.mjs` (the updater downloads only that file), dependency-free (Node builtins + global `fetch`), user-facing text in Portuguese.
- Jellyfin calls from the bridge authenticate with `jellyfinAuth(token)` (the `Authorization: MediaBrowser … Token="…"` scheme); never `X-Emby-Token` (Jellyfin 10.11 ignores it).
- Without the bridge (`useBridgeMe().isSuccess` false) the UI behaves exactly as today: "Favoritos" tab, Minha lista `+` and `♥`.
- Watchlist keys are `"movie:<tmdbId>"` / `"tv:<tmdbId>"`; Jellyfin `Movie` → `movie`, `Series` → `tv`.
- Auto-removal: an entry leaves only if `UserData.Played === true` **and** `UserData.LastPlayedDate` is after its `addedAt`; a series additionally needs state `library` and not `ongoing`.
- Migration copies (never deletes) Minha lista + ♥ into the Watchlist once per user, skipping items with `UserData.Played`.
- Copy: tab "Watchlist"; rows "Para assistir" and "Ainda não baixados"; button labels "Adicionar à Watchlist" / "Remover da Watchlist"; empty state "Sua Watchlist está vazia. Use o + num título para guardar."
- Local test command (full `npm ci` is blocked here): `npx vitest run --config /tmp/vt/vitest.config.mjs --root .` (runs `bridge/*.test.mjs`, `src/apps/freitas/subtitles*.test.ts`, `src/apps/freitas/watchlist*.test.ts`, player helper tests). UI files without tests are checked with `ts.transpileModule` (0 diagnostics) via the `node_modules` symlink's `typescript`.

## Review Focus

1. `watchlist.json` missing or corrupted → bridge starts with an empty list, keeps the bad file as `watchlist.json.bad`, never crashes (Task 2 test).
2. Two devices adding at the same moment → both entries persisted (Task 2 test: concurrent `add`+`save`).
3. Adding a title already watched long ago → it stays (Task 2 `shouldPrune` test).
4. TMDB lookup failing for one entry → the rest of the Watchlist still returns and the entry is kept in the file (Task 2 `assembleWatchlist` test).
5. Bridge not configured / offline → Favorites tab, Minha lista `+` and `♥` exactly as today (Task 4 reviewer check; no automated test).

---

### Task 1: Full synopsis on title pages

**Files:**
- Modify: `src/apps/freitas/freitas.scss` (`.fp-hero__syn--wide`, ~line 685)

**Interfaces:** none.

- [ ] **Step 1:** Change `.fp-hero__syn--wide` so it never truncates: `display: block`, `-webkit-line-clamp: unset`, `overflow: visible`, `max-width: u(640)`, `text-wrap: pretty`, `color: rgba(240, 240, 243, 0.86)`. Leave base `.fp-hero__syn` (home banner, 3 lines) and `.fp-ep__syn` untouched. Check the TV/mobile overrides further down the file (`grep -n fp-hero__syn`) don't re-clamp `--wide`.
- [ ] **Step 2:** Verify: `grep -n -A10 "fp-hero__syn--wide" src/apps/freitas/freitas.scss` shows no `line-clamp` other than `unset`; full local suite still passes.
- [ ] **Step 3: Commit** `feat(freitas): show the whole synopsis on title pages`.

### Task 2: Watchlist in the bridge

**Files:**
- Modify: `bridge/freitas-bridge.mjs`, `bridge/docker-compose.yml` (document `WATCHLIST_FILE`, commented, default next to the script)
- Test: `bridge/freitas-bridge.test.mjs`

**Interfaces:**
- Produces (exported from `freitas-bridge.mjs`):
  - `config.watchlistFile` — `env.WATCHLIST_FILE` or `watchlist.json` beside the script (`fileURLToPath(new URL('./watchlist.json', import.meta.url))`).
  - `createWatchlistStore(file: string)` → `{ load(): Promise<void>, entries(userId): { migrated: boolean, items: {type, tmdbId, addedAt}[] }, has(userId, type, tmdbId): boolean, add(userId, type, tmdbId, now?: Date): boolean, remove(userId, type, tmdbId): boolean, importItems(userId, refs: {type, tmdbId}[], now?: Date): number /* added */, markMigrated(userId): void, save(): Promise<void> }`. `items` newest first. `save` writes `file + '.tmp'` then `rename`, serialized on a promise chain (each call waits for the previous). `load` on a missing file → empty; on invalid JSON → `log` one Portuguese line, rename to `file + '.bad'`, empty.
  - `shouldPrune(entry: {type, addedAt}, userData?: {Played?, LastPlayedDate?}, state?: {state, ongoing?}): boolean` — per Global Constraints.
  - `assembleWatchlist(entries, { lookup(type, tmdbId) → Promise<item|null>, decorate(items) → Promise<item[]>, userData(jellyfinIds: string[]) → Promise<Map<id, UserData>> })` → `Promise<{ items: (CatalogItem & {addedAt})[], prune: {type, tmdbId}[] }>`: lookup failures/nulls are skipped (not pruned); decorated items with `jellyfinId` are checked with one `userData` call; prunable ones go to `prune` and out of `items`.
- Routes (all after `authenticate`, user = Jellyfin user id):
  - `GET /api/watchlist` → `{ migrated, items }` using `assembleWatchlist` with `byTmdbId`, `decorate(user, …)`, and one `GET {jellyfin}/Items?Ids=…&userId=…&EnableUserData=true&EnableImages=false` with `jellyfinAuth(user.token)`; removes `prune` from the store and `save()`s when non-empty. A `userData` failure → no pruning (log).
  - `GET /api/watchlist/ids` → `{ ids: string[] }` (keys).
  - `POST /api/watchlist` `{ type, tmdbId, on }` (validated with `typeOf`/`intId`) → `{ on }`, then `save()`.
  - `POST /api/watchlist/import` `{ items }` (array, at most 500, invalid refs skipped) → `importItems` + `markMigrated` + `save()` → `{ added }`.
- Startup block: `await watchlist.load()` before `listen` (module-level `const watchlist = createWatchlistStore(config.watchlistFile)`).

- [ ] **Step 1: Write failing tests** (use `fs.mkdtemp(os.tmpdir())`):
  - `store add/has/remove`: add movie 1 → true, add again → false (no duplicate), `has` true, remove → true, `has` false.
  - `store persists`: add `tv:2` for `u1`, `save()`, new store on same file, `load()`, `entries('u1').items[0]` matches `{type:'tv', tmdbId:2}` with `addedAt` string.
  - `store newest first`: add 1 at `2026-01-01`, 2 at `2026-02-01` → items `[2, 1]`.
  - `store corrupted file`: write `"{oops"`, `load()` → `entries('u1')` = `{migrated:false, items:[]}`, `file + '.bad'` exists with `"{oops"`.
  - `store concurrent saves`: `add(u1,movie,1); const a = s.save(); add(u1,movie,2); const b = s.save(); await Promise.all([a,b])` → reload has both.
  - `importItems`: refs `[{movie,1},{movie,1},{tv,3},{type:'x',tmdbId:4},{movie,-1}]` on a store already holding movie 1 → returns 1 (only tv 3); after `markMigrated`, `entries().migrated` true.
  - `shouldPrune` table: movie added `2026-03-01`: `{Played:true, LastPlayedDate:'2026-03-02'}` → true; `LastPlayedDate:'2026-02-01'` → false; `Played:false` → false; no userData → false. tv added `2026-03-01`, Played after: state `{state:'library'}` → true; `{state:'library', ongoing:true}` → false; `{state:'partial'}` → false; `{state:'downloading'}` → false.
  - `assembleWatchlist`: entries movie 1 (lookup ok, decorates to `{jellyfinId:'J1'}`, userData J1 played after add), movie 2 (lookup throws), tv 3 (lookup ok, no jellyfinId) → `items` = only tv 3 with `addedAt`, `prune` = `[{movie,1}]`; `userData` called once with `['J1']`; movie 2 not in prune.
- [ ] **Step 2:** Run the local test command → FAIL (`createWatchlistStore is not a function` etc.).
- [ ] **Step 3:** Implement the interfaces above plus routes, startup load, header comment line and the compose doc line.
- [ ] **Step 4:** Run tests → all pass; `node --check bridge/freitas-bridge.mjs` → OK.
- [ ] **Step 5: Commit** `freitas-bridge: per-user watchlist (store, routes, auto-removal)`.

### Task 3: Watchlist helpers and hooks in the UI

**Files:**
- Create: `src/apps/freitas/watchlist.ts`, `src/apps/freitas/watchlist.test.ts`
- Modify: `src/apps/freitas/bridge.ts` (types + hooks), `src/apps/freitas/components/Icons.tsx` (add `bookmark`)

**Interfaces:**
- Consumes: Task 2 routes and response shapes.
- Produces:
  - `watchlist.ts` (pure, no React): `watchlistKey(type: MediaKind, tmdbId: number): string`; `tmdbRefOf(item: { Type?, ProviderIds? }): { type: MediaKind, tmdbId: number } | undefined` (`Movie`/`Series` only; reads `Tmdb`/`TMDB`/`tmdb`; positive integer only); `migrationRefs(items: BaseItemDto[]): { type, tmdbId }[]` (skips `UserData.Played`, dedupes by key, keeps order); `splitWatchlist(items: WatchlistItem[]): { ready: WatchlistItem[], notYet: WatchlistItem[] }` (`ready` = has `jellyfinId`).
  - `bridge.ts`: `type WatchlistItem = CatalogItem & { addedAt: string }`; `useWatchlist()` (key `['freitas','bridge',userId,'watchlist']`, returns `{ migrated: boolean, items: WatchlistItem[] }`); `useWatchlistIds()` (key `[…,'watchlist-ids']`, returns `string[]`, `staleTime` 60 s); `useToggleWatchlist()` (mutation `{ type, tmdbId, on }` → POST; optimistic update of the ids cache; on settled invalidates both keys); `useImportWatchlist()` (mutation `{ items }` → POST import; invalidates both).
  - `Icon name='bookmark'` (24-px stroke icon in the existing style).

- [ ] **Step 1: Write failing tests** in `watchlist.test.ts`:
  - `watchlistKey('tv', 5)` → `'tv:5'`.
  - `tmdbRefOf({Type:'Movie', ProviderIds:{Tmdb:'550'}})` → `{type:'movie', tmdbId:550}`; `{Type:'Series', ProviderIds:{TMDB:'1399'}}` → tv 1399; `{Type:'Episode', ProviderIds:{Tmdb:'9'}}` → undefined; `{Type:'Movie', ProviderIds:{}}` → undefined; `{Type:'Movie', ProviderIds:{Tmdb:'abc'}}` → undefined.
  - `migrationRefs([movie 550 played, movie 551, series 1399, movie 551 again])` → `[{movie,551},{tv,1399}]`.
  - `splitWatchlist([{tmdbId:1, jellyfinId:'J'}, {tmdbId:2}])` → ready `[1]`, notYet `[2]`.
- [ ] **Step 2:** Run → FAIL (cannot resolve `./watchlist`).
- [ ] **Step 3:** Implement `watchlist.ts`, hooks, icon.
- [ ] **Step 4:** Tests pass; `ts.transpileModule` on `bridge.ts` and `Icons.tsx` → 0 diagnostics.
- [ ] **Step 5: Commit** `feat(watchlist): helpers, bridge hooks and bookmark icon`.

### Task 4: Watchlist in the UI

**Files:**
- Create: `src/apps/freitas/components/WatchlistButton.tsx`
- Modify: `components/Catalog.tsx` (`CatalogCard` optional `href?: string`), `routes/catalogo.tsx`, `routes/titulo.tsx`, `components/Hero.tsx`, `components/Header.tsx`, `routes/home.tsx`, `freitas.scss` only if a style is needed

**Interfaces:**
- Consumes: Task 3 (`tmdbRefOf`, `migrationRefs`, `splitWatchlist`, `watchlistKey`, hooks, `bookmark` icon); existing `useMyList`, `useFavoriteItems`, `useBridgeMe`, `ContinueRow`, `Row`, `CatalogCard`.
- Produces: `WatchlistButton: FC<{ type: MediaKind, tmdbId: number }>` — `fp-btn-round`, `aria-pressed`, icon `check` when in list else `plus`, labels per Global Constraints.

- [ ] **Step 1:** `WatchlistButton` (uses `useWatchlistIds` + `useToggleWatchlist`).
- [ ] **Step 2:** `catalogo.tsx`: add `<WatchlistButton type={t.type} tmdbId={t.tmdbId} />` in the actions row (before the trailer button).
- [ ] **Step 3:** `titulo.tsx` and `Hero.tsx`: when the bridge is up and `tmdbRefOf(item)` exists → `WatchlistButton`; when the bridge is up and there is no TMDB id → no list button; without bridge → existing `ListButton`/Minha lista. Remove `FavoriteButton` from the title page only when the bridge is up.
- [ ] **Step 4:** `Header.tsx`: with bridge, the Favorites entry becomes `#/home?tab=watchlist`, icon `bookmark`, label "Watchlist"; active state for `tab` in `watchlist|favoritos|1`. Without bridge unchanged.
- [ ] **Step 5:** `home.tsx`: `tab` in `watchlist|favoritos|1` → bridge up ? `<WatchlistTab />` : `<FavoritesTab />`. `WatchlistTab`: page title "Watchlist"; `splitWatchlist`; row "Para assistir" with `CatalogCard href={'#/titulo?id=' + jellyfinId}`; row "Ainda não baixados" with `CatalogCard` (its badge already shows download progress); `ContinueRow`; empty state copy; skeleton while pending. Migration: when `data.migrated === false`, once per mount (ref guard), gather Minha lista items + favorites; favorite `Episode`s are replaced by their series (fetch `SeriesId`s via the library API with `ProviderIds` and `UserData` fields); `migrationRefs(...)`; `useImportWatchlist().mutate({ items })` (also when empty, to mark migrated).
- [ ] **Step 6:** Verify: full local suite passes; `ts.transpileModule` on every changed `.ts/.tsx` → 0 diagnostics.
- [ ] **Step 7: Commit** `feat(watchlist): Watchlist tab and + button on every title page`.
