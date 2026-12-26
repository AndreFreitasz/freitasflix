# Streamings tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Streamings" header tab, in place of the Animes library tab. It lets you browse each streaming service as you would inside its own app: highlight, rows, and a "Ver tudo" grid with continuous loading. It must stay fast on Samsung TVs and the Fire TV.

**Architecture:**
- **Bridge:** it builds each service × kind's first page of every section once a day (04:00, and at start), keeps them in memory with a JSON copy on disk, and serves:
  - `/api/streamings` (the service list);
  - `/api/streamings/:service/:kind` (sections);
  - `/api/streamings/:service/:kind/:section?page=&sort=` (grid pages). Pages after the first are fetched on demand and cached for 24 h.
- **Client:** a new route `#/streamings`. Rows and grid lines are windowed: only those near the focused one are mounted, so remote navigation stays light.

**Tech Stack:** Node (bridge, no framework), React 18 + TypeScript + SCSS + @tanstack/react-query, vitest, the QA harness in `scripts/qa` (Playwright).

**Spec:** `docs/superpowers/specs/2026-12-26-streamings-tab-design.md`. Approved prototype: `prototypes/streamings.html`. Copy its look, layout, focus behavior and wording. Its design note is at the top of the file.

## Global Constraints

- **Services, in this order, with these keys:**

  | key | label |
  |---|---|
  | netflix | Netflix |
  | prime | Prime Video |
  | disney | Disney+ |
  | max | HBO Max |
  | apple | Apple TV+ |
  | paramount | Paramount+ |
  | globoplay | Globoplay |
  | crunchyroll | Crunchyroll |

  Reuse `PROVIDERS` and `providerIds()` from the bridge.
- **Kinds:** `movie` | `tv`. The UI labels are "Filmes" / "Séries". For `crunchyroll`, both kinds filter to Japanese animation (`with_genres=16`, `with_original_language=ja`), as `providerRow` does for anime today.
- **Section ids and titles (pt-BR, exact):**

  | id | title |
  |---|---|
  | `trending` | Em alta hoje |
  | `new` | Lançamentos |
  | `popular` | Mais populares |
  | `g<tmdbGenreId>` | the genre name |

- **Genres:**
  - movie: 28 Ação, 35 Comédia, 27 Terror, 878 Ficção científica, 18 Drama, 10749 Romance, 16 Animação, 99 Documentário
  - tv: 10759 Ação e aventura, 35 Comédia, 18 Drama, 80 Crime, 10765 Ficção científica e fantasia, 9648 Mistério, 16 Animação, 99 Documentário
  - Crunchyroll has no genre rows.
- **Section TMDB params.** All of them use `/discover/{movie|tv}` with `with_watch_providers`, `watch_region=config.region`, `with_watch_monetization_types=flatrate`.
  - `trending`: `sort_by=popularity.desc`, **no vote minimum**, date window: the last 90 days for tv, the last 180 days for movie, on `first_air_date` / `primary_release_date` up to today. This fixes premieres such as Harry Potter.
  - `new`: `sort_by=primary_release_date.desc` (movie) / `first_air_date.desc` (tv), date ≤ today, `vote_count.gte=5`.
  - `popular`: `sort_by=popularity.desc`, `vote_count.gte` 50 (movie) / 20 (tv).
  - `g<id>`: `popular` plus `with_genres=<id>`.
- **Grid sort override `sort`:**
  - `trending` → `popularity.desc` with no vote minimum;
  - `new` → as the `new` section;
  - `rating` → `vote_average.desc` with `vote_count.gte=200` (movie) / `100` (tv).
- **Items:**
  - built with `mapTmdbItem`, skipping those with no `poster_path`, de-duplicated by `tmdbId`;
  - in the `tv` kind, animes are skipped except on Crunchyroll (`isAnime`);
  - the library state is added per request with `decorate(user, items, ctx)`, never stored in the snapshot.
- **Page size:** 20 per bridge page. Rows show the first 20 plus a "Ver tudo" card.
- **Cache:**
  - The snapshot is refreshed daily at 04:00 local and at start. It is stored in `STREAMINGS_FILE`, default `streamings.json` beside the bridge script, and can be served from the file right after a restart.
  - Grid pages above 1 use `tmdb(..., 24 * 3600000)`.
- **URLs:**
  - `#/streamings?s=<service>&k=<movie|tv>` for the rows;
  - `#/streamings?s=<service>&k=<kind>&ver=<section>&sort=<trending|new|rating>` for the grid.
  - Defaults: `s=netflix`, `k=tv`. Back is browser history.
- **UI copy (exact):**
  - "Ver tudo", "Ver detalhes", "Voltar", "Ordenar", "Em alta", "Lançamento", "Nota", "Filmes", "Séries"
  - "Atualizado hoje às HH:MM" (or "Atualizado em DD/MM às HH:MM" when not today)
  - error: "Não deu para carregar agora." with a button "Tentar de novo"
  - empty: "Nada aqui em {label} agora."
- **Card states:** reuse `CatalogCard` (`components/Catalog`) and its badges: Na biblioteca / Baixando N%. A card opens `#/catalogo?type=<kind>&tmdb=<id>`, or `#/titulo?id=<jellyfinId>` when it is in the library, as `CatalogCard` already does.
- **Windowing:**
  - rows: mount cards only for rows within ±2 of the focused row, and render the other rows as fixed-height shells (title + empty track);
  - grid: 8 per line, mount lines within ±3 of the focused line, with top and bottom spacers keeping the scroll height;
  - load the next page when the focused line is within 2 lines of the last loaded line.
- **TV rules:**
  - must run on Chromium 47: no CSS `gap` in flex, `aspect-ratio`, `inset`, `:is()`/`:where()`, `clamp()`;
  - no `backdrop-filter`, no per-card shadows, no focus transition on TV;
  - posters `w342` (already from `mapTmdbItem`), `loading='lazy'`.
- **Speed targets on QA `firetv` with CPU throttle 4:**
  - first row painted in 1.5 s or less (mocked bridge);
  - focus-move p95 under 100 ms;
  - no long task over 200 ms while scrolling with 500 grid titles loaded.
- **Never push.** Commit locally only.

## Review Focus

1. **A service with no titles for a kind**, such as Crunchyroll › Filmes in some regions: the page shows the empty message and the service bar still works. *Task 5 test.*
2. **First start with no snapshot file and TMDB unreachable:** the endpoint returns 502 with a message, and the page shows the error with "Tentar de novo", never a blank page. *Task 2 and Task 5 tests.*
3. **A grid page that fails mid-scroll:** the loaded cards stay, and a retry card appears at the end. *Task 6 test.*
4. **The same title on two grid pages** (TMDB pages shift between fetches): it is shown once. *Task 4 test (`mergePages`).*
5. **The first trending item has no backdrop:** the hero uses the first item that has one, and with none at all the hero is hidden. *Task 4 test (`pickHero`).*

---

### Task 1: Bridge — section definitions and TMDB params

**Files:**
- Modify: `bridge/freitas-bridge.mjs`, near the `/* streaming services */` block.
- Test: `bridge/freitas-bridge.test.mjs`

**Interfaces:**
- Produces:
  - `export const STREAMINGS_SERVICES: string[]`, the 8 keys in order;
  - `export function streamingSections(service: string, kind: 'movie'|'tv'): {id: string, title: string}[]`;
  - `export function sectionParams(service: string, kind: 'movie'|'tv', section: string, sort: ''|'trending'|'new'|'rating', providerId: number, now: number): Record<string,string|number>`. It returns the TMDB discover params from Global Constraints and throws an `HttpError(404)` for an unknown section.

- [ ] **Step 1: Write the failing tests** in `describe('streamings sections')`:
  - `streamingSections('max','tv').map(s=>s.id)` equals `['trending','new','popular','g10759','g35','g18','g80','g10765','g9648','g16','g99']`; the titles start with `'Em alta hoje','Lançamentos','Mais populares','Ação e aventura'`.
  - `streamingSections('crunchyroll','tv').map(s=>s.id)` equals `['trending','new','popular']`.
  - `sectionParams('max','tv','trending','',1899, Date.UTC(2026,11,26))` has `sort_by:'popularity.desc'`, `'first_air_date.gte':'2026-09-27'`, `'first_air_date.lte':'2026-12-26'`, `with_watch_providers:1899`, and **no** `vote_count.gte`.
  - `sectionParams('netflix','movie','trending','',8, Date.UTC(2026,11,26))['primary_release_date.gte']` is `'2026-06-29'`.
  - `sectionParams('netflix','movie','g27','',8,now)` has `with_genres:27` and `'vote_count.gte':50`.
  - `sectionParams('netflix','tv','popular','rating',8,now)` has `sort_by:'vote_average.desc'` and `'vote_count.gte':100`.
  - `sectionParams('crunchyroll','movie','popular','',283,now)` has `with_genres:16` and `with_original_language:'ja'`.
  - `sectionParams('netflix','tv','nope','',8,now)` throws a 404 error.
- [ ] **Step 2: Run** `npx vitest run --config /tmp/vt/vitest.config.mjs --root . bridge/freitas-bridge.test.mjs`. Expected: FAIL, the exports are missing.
- [ ] **Step 3: Implement** the three exports. Reuse `isoDay` and `DAY`.
- [ ] **Step 4: Run the same command.** Expected: PASS. Then run the full suite: all pass.
- [ ] **Step 5: Commit** `feat(bridge): streamings section definitions and TMDB params`.

### Task 2: Bridge — snapshot store and endpoints

**Files:**
- Modify: `bridge/freitas-bridge.mjs` (store, warm-up, routes in the request handler next to `/api/streaming/`); `bridge/docker-compose.yml` (a commented `STREAMINGS_FILE` example); the header comment that lists env vars.
- Test: `bridge/freitas-bridge.test.mjs`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces:
  - `export function createStreamingsStore({ file, fetchPage, now })`.
    - `fetchPage(service, kind, section, sort, page) => Promise<{items, totalPages}>`. Here `items` are already mapped with `mapTmdbItem`, filtered and de-duplicated.
    - It returns `{ load(): void`, which reads the file if present; `refresh(): Promise<void>`, which builds page 1 of every service × kind × section, keeps the old entry when one fetch fails, writes the file and sets `updatedAt`; `home(service, kind): {updatedAt, sections:[{id,title,items}]}`, where sections with 0 items are dropped; `page(service, kind, section, sort, page): Promise<{items, page, totalPages}>`, where page 1 with no sort reads the snapshot and anything else calls `fetchPage`; `updatedAt: string|null }`.
  - Routes, all behind the existing `user` auth:
    - `GET /api/streamings` → `{ services:[{key,name,logo}] }` (`providerIds`, both media types merged);
    - `GET /api/streamings/:service/:kind` → `{ service:{key,name,logo}, kind, updatedAt, sections }`, items decorated;
    - `GET /api/streamings/:service/:kind/:section?page=&sort=` → `{ items, page, totalPages }`, items decorated, `page` limited to 1–25.
    - An unknown service or kind gives 404. When there is no snapshot entry and the fetch fails, it gives 502 "Não deu para buscar no TMDB agora.".
  - Warm-up: `store.load()`, then `refresh()` at start (not awaited) and every day at 04:00 local, using the same scheduling helper style as `startSubtitlePrep`.

- [ ] **Step 1: Write the failing tests** with a temp file (`os.tmpdir()`) and a fake `fetchPage` that returns `{items:[{tmdbId:1,...},{tmdbId:2,...}], totalPages:3}`:
  - after `refresh()`, `home('max','tv').sections[0].id === 'trending'`, the file exists, and `updatedAt` is set;
  - a new store on the same file, after `load()` only, returns the same `home(...)` without calling `fetchPage`;
  - when `fetchPage` rejects for `max/tv/new` on a second `refresh()`, that section keeps its previous items;
  - a section whose fetch returns `[]` is absent from `home()`;
  - `await page('max','tv','trending','',1)` does not call `fetchPage`; `page(...,'rating',1)` and `page(...,'',2)` do;
  - on a store with no file where every fetch rejects, `home('max','tv')` returns `{updatedAt:null, sections:[]}`, and the route layer maps this to 502. Test that through an exported `streamingsHomeResponse(store, service, kind)` that throws `HttpError(502)` when there are no sections and no `updatedAt`.
- [ ] **Step 2: Run** the bridge tests. Expected: FAIL.
- [ ] **Step 3: Implement** the store, `streamingsHomeResponse`, the real `fetchPage` (TMDB discover via `tmdbLimit(() => tmdb(path, params, 24*3600000))`, mapping and filtering as in Global Constraints), the routes and the warm-up.
- [ ] **Step 4: Run** the full suite (all pass) and `node --check bridge/freitas-bridge.mjs`.
- [ ] **Step 5: Commit** `feat(bridge): daily streamings snapshot and /api/streamings endpoints`.

### Task 3: Client — data hooks and navigation helpers

**Files:**
- Create: `src/apps/freitas/streamings.ts`, `src/apps/freitas/streamings.test.ts`. Add `'src/apps/freitas/streamings*.test.ts'` to `/tmp/vt/vitest.config.mjs` include.
- Modify: `src/apps/freitas/bridge.ts`, `src/apps/freitas/components/Header.tsx`.

**Interfaces:**
- Produces in `streamings.ts`:
  - `SERVICES: {key: string, label: string}[]` (Global Constraints order);
  - `parseStreamingsQuery(params: URLSearchParams): {service: string, kind: 'movie'|'tv', section?: string, sort: ''|'trending'|'new'|'rating'}`, with defaults and invalid values falling back to `netflix` / `tv` / `''`;
  - `streamingsHref(q: {service, kind, section?, sort?}): string`;
  - `navLibraries<T extends {Name?: string|null}>(views: T[], hasBridge: boolean): T[]`, which drops the anime library (`/anime/i` on Name) only when `hasBridge`;
  - `updatedLabel(iso: string|null, now: Date): string`, giving "Atualizado hoje às 04:00" or "Atualizado em 25/12 às 04:00", or `''` for null.
- Produces in `bridge.ts`:
  - types `StreamingService {key,name,logo}`, `StreamingSection {id,title,items: CatalogItem[]}`;
  - `useStreamingServices()`;
  - `useStreamingHome(service, kind)`, with staleTime 30 min;
  - `useStreamingGrid(service, kind, section, sort)`, using `useInfiniteQuery` with `getNextPageParam: last => last.page < last.totalPages ? last.page + 1 : undefined`.
- Header: when `hasBridge`, a "Streamings" link to `#/streamings` (icon `sparkles`, `aria-current` on `/streamings`), placed where the anime library tab was (after the library tabs), with libraries passed through `navLibraries`.

- [ ] **Step 1: Write the failing tests** for every `streamings.ts` export:
  - `parseStreamingsQuery(new URLSearchParams('s=max&k=movie&ver=g27&sort=rating'))` equals `{service:'max',kind:'movie',section:'g27',sort:'rating'}`;
  - `'s=foo&k=bar&sort=x'` gives `{service:'netflix',kind:'tv',section:undefined,sort:''}`;
  - `streamingsHref` round-trips through `parseStreamingsQuery`;
  - `navLibraries([{Name:'Filmes'},{Name:'Animes'}], true)` gives only Filmes, and with `false` both are kept;
  - `updatedLabel('2026-12-26T07:00:00Z', new Date('2026-12-26T15:00:00-03:00'))` gives `'Atualizado hoje às 04:00'`, in the local TZ. Pin `TZ=America/Sao_Paulo` in the test via `process.env.TZ` before the import, or compute the expected value with the same local-time formatting.
- [ ] **Step 2: Run** `npx vitest run --config /tmp/vt/vitest.config.mjs --root . src/apps/freitas/streamings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `streamings.ts`, the hooks and the Header change.
- [ ] **Step 4: Run** the full suite. Expected: all pass.
- [ ] **Step 5: Commit** `feat(streamings): client data hooks, URL helpers, header tab`.

### Task 4: Client — windowing and list helpers

**Files:**
- Create: `src/apps/freitas/windowing.ts`, `src/apps/freitas/windowing.test.ts` (add it to the vitest include).

**Interfaces:**
- Produces:
  - `windowRange(focus: number, count: number, radius: number): {start: number, end: number}`. It is inclusive and clamped to `[0, count-1]`; an empty `count` gives `{start:0,end:-1}`.
  - `toLines<T>(items: T[], perLine: number): T[][]`.
  - `shouldLoadMore(focusLine: number, loadedLines: number, threshold = 2): boolean`.
  - `mergePages<T extends {tmdbId: number}>(pages: T[][]): T[]`, which keeps the first occurrence.
  - `pickHero<T extends {backdrop: string}>(items: T[]): T | undefined`.

- [ ] **Step 1: Write the failing tests:**
  - `windowRange(0,10,2)` gives `{0,2}`; `windowRange(5,10,2)` gives `{3,7}`; `windowRange(9,10,3)` gives `{6,9}`; `windowRange(0,0,2)` gives `{0,-1}`.
  - `toLines([1..17],8).map(l=>l.length)` gives `[8,8,1]`.
  - `shouldLoadMore(3,6)` is true; `shouldLoadMore(2,6)` is false.
  - `mergePages([[{tmdbId:1},{tmdbId:2}],[{tmdbId:2},{tmdbId:3}]]).map(i=>i.tmdbId)` gives `[1,2,3]`.
  - `pickHero([{backdrop:''},{backdrop:'b'}])` returns the second item; `pickHero([{backdrop:''}])` is `undefined`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the full suite.** Expected: all pass.
- [ ] **Step 5: Commit** `feat(streamings): windowing and list helpers`.

### Task 5: Streamings page — service bar, highlight, windowed rows

**Files:**
- Create: `src/apps/freitas/routes/streamings.tsx`; `src/apps/freitas/components/streamings/ServiceBar.tsx`, `StreamHero.tsx`, `StreamRows.tsx`.
- Modify:
  - `src/apps/modern/routes/asyncRoutes/user.ts` and `src/apps/legacy/routes/asyncRoutes/user.ts`: add `{ path: 'streamings', type: AppType.Freitas }`;
  - `src/apps/modern/AppLayout.tsx`: add `'/streamings'` to `isFreitasPage`;
  - `src/apps/freitas/freitas.scss`: add `.fp-st-*` styles following the prototype.

**Interfaces:**
- Consumes: Task 3 (`parseStreamingsQuery`, `streamingsHref`, `SERVICES`, `updatedLabel`, the hooks), Task 4 (`windowRange`, `pickHero`), `CatalogCard`, `FreitasPage`, `SkeletonRow`, `BridgeHelp`.
- Behavior:
  - **Service bar:**
    - OK on a service navigates with `replace`, so the history does not fill with service switches.
    - The Filmes/Séries switch also uses `replace`.
    - The focus moving over a service does not switch it.
  - **Hero:** `pickHero(trending.items)`, with "Ver detalhes" opening the card's target.
  - **Rows:**
    - each row has a `data-nav-group`;
    - the focused row index is tracked through `focusin`;
    - rows outside `windowRange(focusedRow, rows.length, 2)` render as fixed-height shells with no cards;
    - every row ends with a "Ver tudo" card linking to `streamingsHref({...q, section: id})` with `push`.
  - **Header line:** `updatedLabel(updatedAt, new Date())` next to "Em alta hoje".
  - **States:** loading shows `SkeletonRow`×3; an error shows "Não deu para carregar agora." with "Tentar de novo" (`refetch`); no sections shows "Nada aqui em {label} agora.".
  - **Focus:** when the page opens on a TV, the focus goes to the active service in the bar, using the same `layoutManager.tv` pattern as `catalogo.tsx`.

- [ ] **Step 1: Write the failing test.** The UI has no React test setup, so the testable rule goes into a pure helper. Add `rowMounted(index: number, focusedRow: number, count: number): boolean` to `windowing.ts`, with tests: rows 0–2 are mounted for focus 0 among 10, row 3 is not, and focus 5 mounts 3–7. Also add `emptyMessage(label: string)` to `streamings.ts`, asserting `'Nada aqui em Crunchyroll agora.'` *(Review Focus 1)*, and `errorState(err: unknown)` returning `{message:'Não deu para carregar agora.', retry:'Tentar de novo'}` *(Review Focus 2)*.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and the page and components, following `prototypes/streamings.html`.
- [ ] **Step 4: Run** the full suite. Then run the type check on the new pure modules: add `streamings.ts`, `windowing.ts` and their tests to `/tmp/tsc-tests.json` files and run `npx tsc -p /tmp/tsc-tests.json`. Expected: no errors. Review the TSX by reading it; CI type-checks it on push.
- [ ] **Step 5: Commit** `feat(streamings): page with service bar, highlight and windowed rows`.

### Task 6: "Ver tudo" grid with continuous loading

**Files:**
- Create: `src/apps/freitas/components/streamings/StreamGrid.tsx`.
- Modify: `src/apps/freitas/routes/streamings.tsx` (when `section` is set, render the grid), `windowing.ts` (+ tests), `freitas.scss`.

**Interfaces:**
- Consumes: `useStreamingGrid`, `toLines`, `windowRange`, `shouldLoadMore`, `mergePages`.
- Behavior:
  - **Header:** a "Voltar" button that goes back in history, the path line "{Serviço} / {Filmes|Séries}", the section title, "{N} títulos carregados", and the sort chips "Em alta" / "Lançamento" / "Nota". Switching the sort uses `replace`.
  - **Grid:**
    - 8 per line, each line a `data-nav-group`;
    - mounted lines: `windowRange(focusedLine, lines.length, 3)`, with spacer divs above and below sized as `lines × lineHeight` (lineHeight measured once from the first mounted line);
    - when `shouldLoadMore(focusedLine, lines.length)` and `hasNextPage` and not fetching, call `fetchNextPage()`;
    - while fetching, one line of skeleton cards appears.
  - **A page fails:** the loaded cards stay, and the last line gets a "Tentar de novo" card that calls `fetchNextPage()` *(Review Focus 3)*.
  - **Duplicates:** items come from `mergePages(data.pages.map(p => p.items))` *(Review Focus 4)*.

- [ ] **Step 1: Write the failing test.** Add `gridView(pages: {items: T[]}[], perLine: number, focusedLine: number, failed: boolean)` to `windowing.ts`. It returns `{lines, start, end, topLines, bottomLines, retryCard}`. Assert:
  - with 3 pages of 20 and 8 per line: `lines.length===8`, focus 0 gives start 0, end 3, bottomLines 4;
  - focus 7 gives start 4, end 7, topLines 4;
  - with `failed` true, `retryCard===true`;
  - a duplicate `tmdbId` across pages is counted once.
- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** `gridView`, `StreamGrid` and the route switch.
- [ ] **Step 4: Run the full suite and the tsc check from Task 5.**
- [ ] **Step 5: Commit** `feat(streamings): Ver tudo grid with windowed lines and continuous loading`.

### Task 7: QA — fixture, navigation and speed on TVs (freitas-tester)

**Files:**
- Create: `scripts/qa/fixtures/streamings.html`, with the real markup of the rows page and the grid as the components render them, and 500 mock titles for the grid.
- Modify: `scripts/qa/qa.py`, adding a `streamings` check registered in `--only`; `scripts/qa/README.md`.

- [ ] **Step 1: Write the check:**
  - On `tv`, `tv-legacy`, `firetv`:
    - every service and row is reachable by arrows;
    - Down keeps the column;
    - the focused card is fully in view after each step;
    - the mounted card count with 500 grid titles stays at or below `8 × 7`.
  - On `firetv`, with CPU throttle 4:
    - the first row is painted within 1.5 s or less;
    - the p95 of keydown→focus change is under 100 ms, over 60 presses;
    - no long task over 200 ms while holding Down for 40 presses in the grid.
  - On `phone` and `desktop`: no sideways overflow.
  - Each sub-check saves screenshots.
- [ ] **Step 2: Run** `python3 scripts/qa/qa.py --only streamings` and read the report. Expected: all PASS. Any FAIL goes back to the developer with steps, the measured value and the screenshot.
- [ ] **Step 3: Run** `python3 scripts/qa/qa.py` (all checks) to catch regressions in nav, focus, font, phone and back. Expected: all PASS.
- [ ] **Step 4: Commit** `test(qa): streamings fixture, TV navigation and Fire TV speed checks`.
