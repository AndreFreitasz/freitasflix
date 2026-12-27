# Streamings tab — design

Approved by André on 2026-12-26.

## Intent

Let people browse each streaming service the way they would browse inside its own app (Netflix, Prime Video, Disney+, HBO Max, Apple TV+…), with far more titles than the rows of the Filmes / Séries tabs. Every title is one click away from its catalog page, where it can be downloaded. The lists follow what is hot today: a show that premiered yesterday, like *Harry Potter* on HBO Max, must show up.

## Goals

- A **Streamings** tab in the header, in place of the Animes library tab.
- A service picker: Netflix, Prime Video, Disney+, HBO Max, Apple TV+, Paramount+, Globoplay, Crunchyroll. Crunchyroll keeps the animes in the tab.
- Inside a service:
  - a large highlight at the top;
  - rows: "Em alta hoje", "Lançamentos", "Mais populares", then genre rows;
  - a **Filmes / Séries** switch.
- Each row has **Ver tudo**, which opens a large grid with continuous scrolling and a sort option (em alta, lançamento, nota).
- Library state on every card, as in the catalog today: you have it, downloading, or missing.
- The lists renew every day.

## Non-goals

- The Filmes and Séries tabs stay as they are, with their short rows.
- No Top 10 from outside sources such as FlixPatrol. "Em alta" comes from TMDB.

## Anti-goals

These would make the work a failure even if it technically works:

- remote navigation that lags or loses focus on the Fire TV;
- a page that fetches the TMDB on every open;
- the Animes library vanishing with no way to reach it.

## Constraints

- **TVs come first.** The targets are Samsung (2023+ and the 2017 Chromium 47) and Fire TV (4K 2nd gen is the weakest), all driven by the remote. Phone and desktop must work, but they are not the yardstick.
- **Speed targets, measured on the `firetv` QA platform:**
  - the first row in 1.5 s or less from opening the tab with a warm bridge cache;
  - a remote step moves the focus in under 100 ms;
  - no long tasks over 200 ms while scrolling with 500 titles loaded.
- **Bridge:**
  - The bridge builds the lists. TMDB keys never reach the client.
  - The client gets pages of 20 titles.
- **Visual identity:** the Freitas+ identity (the purple F, the existing tokens in `freitas.scss`), with the TV focus rules the QA `focus` check enforces.

## Approaches

1. **(Chosen) Daily snapshot in the bridge, plus paged reads.**
   - Around 04:00, and on start, the bridge builds every service × kind × section and keeps it in memory, with a JSON copy on disk so a restart serves at once.
   - "Em alta hoje" uses TMDB discover with the provider, sorted by popularity, with no vote minimum, limited to the last 90 days for series and 180 days for movies; it can be merged with `/trending/{type}/day` items that are on the provider.
   - Client endpoints:
     - `/api/streamings/:service/:kind` for the sections of a service, the first 20 of each;
     - `/api/streamings/:service/:kind/:section?page=` for the grid.
2. **Query TMDB on demand with a 6 h cache**, as the rows do today. Simpler, but the first open after expiry is slow on the TV. Rejected.
3. **Client-side TMDB.** It would expose the key. Rejected.

**UI:**
- Only rows and cards near the viewport are mounted (windowing). Images use the TMDB `w185`/`w342` sizes with lazy loading.
- The grid loads the next page before the focus reaches the end.
- A plain "carregar mais" button was rejected: after a few pages it gets heavy on the Fire TV.

## Decided

- **Where it goes:** the tab replaces Animes. The Animes library stays reachable from Início and from search. *(Builder's call, see below.)*
- **How a service is browsed:** rows plus a grid through "Ver tudo".
- **Who builds it:** three saved project agents in `.claude/agents/`.
  1. The designer prototypes first, and André approves the look before code.
  2. The developer builds it with TDD.
  3. The tester verifies it on the `tv`, `tv-legacy` and `firetv` QA platforms, against the speed targets above.

## Left to the builder

- Exact genre list per kind. Use TMDB genre ids, around 6 to 8 rows.
- The exact windowing technique. It must run on Chromium 47.
- How the Animes library is surfaced once its header tab is gone. Today Início rows already list it, so check that and add a link if it is not there.
