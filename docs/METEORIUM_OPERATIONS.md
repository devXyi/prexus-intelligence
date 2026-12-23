# Meteorium pilot operations

## Release scope

Use non-sensitive public sites for evaluation. This cloud build calls external services. The map uses third-party tiles, scripts and geocoding. AI messages go to the selected provider. Risk scoring may request telemetry for supplied locations. An isolated deployment requires separate infrastructure and review. Do not enter classified, personal or borrower data.

Signals sends coordinates only when an operator checks a location. Up to ten checks are retained in page memory and refreshed every ten minutes while visible. Remove a location to stop its future refreshes. The JSON download contains coordinates and provider data. Handle it as sensitive. Demo mode uses illustrative data and disables telemetry and AI. Exit it with `?demo=0` and sign in.

The legacy asset API stores three zeros when no score has been supplied. The dashboard treats that combination as unassessed and excludes it from the weighted score. This conservative convention also hides a genuine triple-zero result until the schema distinguishes it. Registration and location checks do not write calculated risk scores. A simulation for an unassessed asset discloses its illustrative default.

## Before rollout

1. Run `node frontend/tests/meteorium.test.cjs` and the repository CI jobs. Require the gateway tests, database integration, engine tests, Rust tests, audits, secret checks and static analysis to pass.
2. Capture the running commit on each service. The native Python build installs packages in `data-engine/python`. The separate Docker image builds the Rust extension. Check the authenticated `/risk/health` response before claiming Rust execution.
3. Keep an identical strong `ENGINE_SECRET` on the gateway and engine. Generate a separate random `JWT_SECRET` for the gateway. Its rotation invalidates all sessions. Restrict origins to the portal. Provision an approved persistent audit directory and Ed25519 key file before setting `ENV=production`. Confirm durable database backups and test restore in isolation.
4. Configure secrets in the hosting provider. Do not put them in HTML, logs or source. Keep anonymous and authenticated Supabase REST access to gateway-owned tables disabled.

## Optional services

| Setting | Location and purpose |
| --- | --- |
| NASA_FIRMS_KEY | Engine. [FIRMS area API](https://firms.modaps.eosdis.nasa.gov/api/area/). Detections are thermal anomalies, including repeated observations. A blank, invalid or rejected response is a failure. A distinct legacy FIRMS_API_KEY is checked only if every instrument explicitly rejects the primary map key. Quota errors never switch keys. |
| CDS_KEY | Engine. Accept the [ERA5 time-series licence](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries?tab=download) as the licensed account holder. Use a CDS personal token. Jobs run asynchronously. Restarting discards pending jobs and in-memory caches. |
| OPEN_METEO_API_KEY | Engine. Selects the customer forecast endpoint. HTTP 429 pauses new forecast calls on that worker for one minute. The [free service](https://open-meteo.com/en/terms) permits non-commercial use only. Verify commercial rights before a commercial pilot. |
| NOTIFY_EMAILS, NOTIFY_FROM, RESEND_API_KEY | Gateway. HTTPS delivery via [Resend](https://resend.com/docs/api-reference/emails/send-email) with a verified sender. SMTP remains available on networks that allow it. Notifications include only a reference. Review pending notifications via the admin applications endpoint. Delivery is best effort. |
| ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY | Gateway. Configure approved providers only. Provider selection reflects configuration. It cannot verify quota, billing or model access. |

## Smoke test and rollback

- Verify gateway `GET /health`, `GET /ready` and engine `GET /health`. Readiness requires the database. A deployment status alone cannot establish source availability.
- For a deployment check, set `METEORIUM_VERIFY_FEEDS=1` on the gateway for one release. It sends public Mumbai coordinates to the engine after startup. Review `[feed-check]` statuses then reset to `0`. Avoid this option on isolated networks.
- Sign in and use Signals to check a public location. Verify acquisition and retrieval times, instrument coverage, map markers, Sources and the JSON download. An incomplete satellite scan is partial. ERA5 is delayed historical context. Forecast-hour fractions and simulation scores are illustrative. Do not use them as calibrated loss or credit probabilities.
- Check that unsigned telemetry requests receive 401, viewers receive 403, and a permitted user can access the gateway. Use only approved non-sensitive prompts for AI checks. Verify application persistence independently of notifications.
- If the release fails, revert the release commit through a reviewed pull request and verify the web client and both service versions again. Keep the rotated signing secret. Do not restore weak credentials. No schema migration is needed for this release.

## Conditions for institutional use

Require observed-loss backtesting, model versioning, source licences, independent access-control review, an approved data region and provider list, durable audit and backup storage, alerting, load tests, recovery drills and a verified egress policy. The repository's offline control-plane checks cover that component only.
