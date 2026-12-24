# Meteorium Foundation v0.4

This release supports a pilot with public locations. It does not establish forecast accuracy, credit suitability, complete satellite coverage, sovereign hosting or an offline capability.

## What ships

The initial reference was [92f2a69](https://github.com/devXyi/prexus-intelligence/commit/92f2a693e6eaa3549f08eed9c719213fa1afb5be). [PR 25](https://github.com/devXyi/prexus-intelligence/pull/25) repaired portal authentication and walkthrough submissions. [PR 26](https://github.com/devXyi/prexus-intelligence/pull/26) introduced the [v1 observation contract](../contracts/meteorium-v1.openapi.yaml), admission checks and nullable feature handling. The frontend targets its merge commit bea259a.

| Route | Purpose and evidence boundary |
| --- | --- |
| /frontend/index.html | Public site. The sample workspace link explicitly opens demo mode. |
| /app/ | Redirects to the site or sign-in. It does not host a second dashboard. |
| /frontend/products/meteorium.html | Product description. |
| /frontend/landing.html | Portal. Restores identity through the gateway and offers separate live and sample links. |
| /frontend/meteorium.html | The standalone workspace. Loads mode.js, globe.js, workspace.js and telemetry.js. A stored demo flag cannot opt a new page into fixtures. |
| /frontend/meteorium.html?demo=1 | Explicitly labelled local example. Only this mode loads demo-mode.js. Portfolio and simulation data are synthetic. External AI and observation calls are disabled. Static dependencies and external map services still require network access. |

The old modular entry meteorium.js and its dashboard, signals, analysis, portfolio, alerts, pipeline, sources and AI scripts are absent from the workspace script graph. The old js/predict.js is also excluded. Historical scripts remain publicly retrievable as static files. Do not link them back into the workspace. The shared globe no longer draws synthetic hazards.

## Interpreting results

- The dashboard uses authenticated GET /assets and /alerts. Alerts derive from stored scores, with a limit of 100. They do not establish current hazards. The registry has no verified model lineage. An empty array means a successful read of zero records. Errors and malformed rows invalidate coverage.
- New assets start unassessed. The old schema cannot distinguish all-zero triples and all-0.5 triples from legacy defaults. The client conservatively shows them as unassessed and leaves the database untouched. This can hide a genuine matching score. A future migration should add explicit assessment status, input references, model version and time.
- Registration sends just the supported identity, location and value fields. Images and optional underwriting notes were never persisted. Each simulation is illustrative. AI messages go to the selected provider and do not automatically include the portfolio.
- Signals sends coordinates only on request and refreshes selected locations while the page is visible. Remove a location to stop refreshing it. Selecting a stored pin does not trigger a locality lookup. Clicking terrain can send coordinates to public map services.
- The client checks the observation envelope, location, provider states, expiry and fingerprint format. Stale results lose their map markers and download action. The normalized fingerprint is for reproducibility. The browser does not independently authenticate upstream bytes.
- The current feed set cannot supply every feature needed for multi-hazard scoring. Expect unavailable assessments with missing inputs until appropriate connectors and calibrated models exist. Use Signals to inspect individual sources. A thermal anomaly is not confirmation of a wildfire.

## Test evidence and rollout

The [backend checks](https://github.com/devXyi/prexus-intelligence/pull/26/checks) passed on 8679687. They included Go vet, race tests with PostgreSQL, vulnerability checks, 75 Python engine tests with 49 warnings, 23 Rust tests and 61 shared core and separate module tests. The independent control-plane checks cover that component alone. Render reported both services live on bea259a. The deployed Python process reported no Rust extension.

Run `node --test frontend/tests/*.cjs` from the repository root. All 19 tests passed locally with controlled inputs. They exercise authenticated portal behavior, demo isolation, missing and expired evidence, failed provider refresh, unconfirmed asset creation, a failed portfolio refresh, an empty portfolio and AI failure. These tests neither exercise the full browser rendering stack nor verify real provider credentials.

Use the [operations and rollback guide](METEORIUM_OPERATIONS.md) for credentials, source licensing and denial checks. No SQL migration is needed. Deploy both services before the static client. To roll back the client, revert its merge through a reviewed PR and confirm Pages published the revert. Keep gateway and engine secrets in place. Do not re-enable unlicensed retrieval.

Remaining acceptance work includes live credential checks, data rights, independently assessed model skill, durable ingestion, tenant review, approved hosting, restore testing and live authenticated browser validation. The NASA POWER, NOAA GFS and direct ECMWF connectors are inventory entries only. The hosted forecast route is through Open-Meteo. The application can save leads without a configured notification sender.

## Map fallback

When Cesium or WebGL cannot initialize, map2d.js draws the same registered sites and current thermal detections on a local 2D map. The initial view is centered on India. Drag the canvas, use its arrow keys, or select a portfolio record to center the map. Blue points are registered sites. Orange points are satellite detections. They are not hazard areas.

The [Natural Earth 1:110m land dataset](https://github.com/nvkelso/natural-earth-vector/blob/693f11422f4e08d2da4566b854dda53eb7c39fb3/geojson/ne_110m_land.geojson) is [public domain](https://www.naturalearthdata.com/about/terms-of-use/). land-110m.json keeps the polygon coordinates in source order without metadata. This small-scale coastline is only for orientation. It is unsuitable for boundary, parcel or distance measurements. If the file is unavailable the view identifies itself as a coordinate grid. The hosted site still uses external resources. This fallback does not establish offline readiness.
