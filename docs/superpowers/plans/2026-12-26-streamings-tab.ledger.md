# SDD ledger — plan: docs/superpowers/plans/2026-12-26-streamings-tab.md
Branch: freitas (deploy branch; commit only, never push — user asks before push)
Spec: docs/superpowers/specs/2026-12-26-streamings-tab-design.md

## Pre-flight
| Tasks | Shared | Finding |
|---|---|---|
| T1→T2 | streamingSections/sectionParams | consistent |
| T3→T5/T6 | parseStreamingsQuery, streamingsHref, SERVICES, updatedLabel, hooks | consistent |
| T4→T5/T6 | windowRange, toLines, shouldLoadMore, mergePages, pickHero; T5 adds rowMounted, T6 adds gridView to windowing.ts | consistent |
| T5 ↔ T3 | T5 adds emptyMessage/errorState to streamings.ts | consistent |
| T3 self | updatedLabel test TZ | Ruling: test computes expected with the same local formatting rather than mutating TZ — TZ set after import is unreliable — cost: weaker test only |
| T7 self | QA needs sass/postcss node modules | Ruling: tester locates/installs deps per scripts/qa/README (QA_NODE_MODULES); if unavailable, reports BLOCKED — cost: QA delay |
| each T1–T6 self | tests vs code | consistent |
Task 1: Ruling: service labels come from the plan's SERVICES table (max → "HBO Max"), not PROVIDERS.name — carried to Task 2 — cost: one label
Task 1: Ruling: grid sort overrides only order/vote minimum; section filters (genre, trending window, date cap) stay — matches "sort override" intent — cost: grid ordering semantics tweak
Task 1: complete (commits 36ef09a..caeb99d, review clean; 2 minors carried to Task 2: validate service/kind in routes; never mutate section constants)
Task 2: minor (deferred): popular page-1 can reuse providerRow's 6h cache entry (same TMDB URL)
Task 2: minor (deferred): startStreamings scheduling untested
Task 2: minor (deferred): route test depends on shared tmdb cache key order
Task 2: fix round 1/5 (1 addressed, 0 open — partial failure retries; commits 08c3a4c..45168ab)
Task 2: minor (deferred): home with empty+failed sections returns 502 until next 10-min tick
Task 2: minor (deferred): retryFailed persists to disk only after whole loop
Task 2: complete (commits caeb99d..45168ab, review clean after 1 fix round)
Task 3: Ruling: useGrab must also invalidate the streamings queries — carried to Task 5 — cost: stale badge up to 30 min
Task 3: complete (commits 45168ab..ad005a2, review clean; minor → Task 5 ruling: invalidate streamings in useGrab)
Task 4: Ruling: windowRange(-1,10,2) = {0,2} (clamp focus to 0, then radius) — the {0,1} in the fix message was a controller error — cost: none
Task 4: fix round 1/5 (1 addressed, 0 open — windowRange clamp; commits ebccbc0..0870d27)
Task 4: minor (deferred): shouldLoadMore(0,0) true — Task 6 caller must guard in-flight/empty
Task 4: complete (commits ad005a2..0870d27, review clean after 1 fix round)
Task 5: Ruling: hero badge 'Na biblioteca' (global constraint wording, consistent with cards) over prototype's 'Você tem' — cost: one string
Task 5: minor (deferred): row horizontal scroll resets when it leaves the ±2 window
Task 5: minor (deferred): ServiceBar effect deps may trip react-hooks/exhaustive-deps lint
Task 5: minor (deferred): errorState ignores its arg (plan-mandated signature)
Task 5: fix round 1/5 (2 addressed, 0 open — empty/BridgeHelp under backdrop; lint disable; commits 5254181..e49fc3c)
Task 5: complete (commits 0870d27..e49fc3c, review clean after 1 fix round)
Task 6: Ruling: grid header scrolls with the page (prototype kept it fixed) — accepted, less layout work on TV — cost: cosmetic
Task 6: Ruling: the pointer/touch-scroll windowing gap also affects Task 5 rows (window by focused row) — fixed in the same round — cost: one extra file in scope
Task 6: minor (deferred): background refetch reordering can drop focus (refocus by data-fkey)
Task 6: minor (deferred): stale refetch of all loaded pages delays next page
Task 6: minor (deferred): page 1 empty but more pages → shows empty, stops
Task 6: minor (deferred): line height measured once (resize/rotate)
Task 6: fix round 1/5 (2 addressed, 0 open — gcTime override; pointer-scroll windowing incl. rows; commits efb4ca5..a6b1b8c)
Task 6: minor (deferred): useScrollLine count change cancels pending frame
Task 6: minor (deferred): off-TV restore guard can ignore scroll up to 5 s
Task 6: minor (deferred): TV pointer wheel far unmounts focused card until next arrow
Task 6: complete (commits e49fc3c..a6b1b8c, review clean after 1 fix round)
Task 7: QA 94 PASS / 3 FAIL (one defect: Left/Right on hero "Ver detalhes" jumps to service chips, tv/tv-legacy/firetv); Fire TV: first row 571 ms, focus p95 8–9 ms, 0 long tasks >200 ms, grid mounted 56 (commit 222f8ae)
Task 7: Ruling: Back from rows leaves Streamings (browser history, per plan) instead of prototype's go-to-service-bar — consistent with other tabs — cost: one extra press pattern differs from prototype
Task 7: minor (deferred): Ver tudo reopens at last position instead of first card
Task 7: minor (deferred): phone grid cramped (80 px cards, badge wraps); long unbroken word cut without ellipsis; posterless title name hidden on TV until focus
Task 7: minor (deferred): Up/Down keydown→next frame p95 88–105 ms (focus change itself 8 ms)
Task 7: hero ←/→ fix (commit 516ce1a): data-nav-group on hero; QA streamings 0 FAIL /97, full QA 0 FAIL /129, vitest 242/242
Task 7: complete (commits a6b1b8c..516ce1a)
Final: review "ready with fixes" — Important: #1 grid refetchOnWindowFocus; #2 Fire TV row-mount frame cost (88–105 ms p95); #3 Animes library reachability unchecked. Minors #4–#10.
Final: Ruling: #3 fixed by hiding the Animes header tab only when its CollectionType is movies/tvshows (those are listed on Início); otherwise keep the tab — cost: an extra tab on odd setups
Final: Ruling: #2 mitigated in code (incoming row mounts first 8 cards, rest on idle) + real-device check left to the user — cost: device-only stutter may remain
Final: Ruling: fold cheap minors #4 (new lint/stylelint errors), #5, #6, #7, #9 into the single fix wave; #8 and #10 stay deferred
Final: minor (deferred): #8 unfocused TV card without poster shows no title (.fp-plate hidden)
Final: minor (deferred): #10 global cached() map can grow with many grid pages for 24 h
Final: fix wave addressed 8/8 (commits 516ce1a..9c465bd); re-review clean
Final: Ruling: parked — grid refetchOnMount after 30 min staleTime (returning from a long film) can still shift titles behind restored focus — no second fix wave allowed; surfaced to user with a one-line fix offer — cost: focus can drop on return after >30 min
