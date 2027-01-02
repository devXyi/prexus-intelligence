# Meteorium pilot operations

## Climate workflows release

Deploy the gateway before serving a frontend with work categories. Check the new nullable users.work_category column, then verify a test account can change category, update its name and retain the category on login. Run the [release checks](METEORIUM_CLIMATE_WORKFLOWS.md#release-checks). Revert the frontend first if needed. Preserve the additive column.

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
| NASA_FIRMS_KEY | Engine. [FIRMS area API](https://firms.modaps.eosdis.nasa.gov/api/area/). Detections are thermal anomalies, including repeated observations. A blank, invalid or rejected response is a failure. A distinct legacy FIRMS_API_KEY is checked only if every instrument explicitly rejects the primary map key. Quota errors never switch keys. If all area lookups reject the key, one [status check](https://firms.modaps.eosdis.nasa.gov/api/map_key/) per worker logs only a diagnostic category and whether the length is typical. |
| CDS_KEY | Engine. Accept the [ERA5 time-series licence](https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels-timeseries?tab=download) as the licensed account holder. Use a CDS personal token. Jobs run asynchronously. Restarting discards pending jobs and in-memory caches. |
| METEORIUM_OPEN_DATA | Engine. Set to 1 for keyless [Open-Meteo public files](https://registry.opendata.aws/open-meteo/) with [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) attribution. No AWS account or API subscription is required. |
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

## Foundation v0.4 rollout

The reference baseline was 92f2a69. The portal session and demo submission repair landed in 9296d5e. Deploy the gateway and engine before switching clients. Keep the same ENGINE_SECRET on both. POST /api/v1/observations and POST /telemetry share authentication, risk:run permission, rate limits and response shape. Use the [OpenAPI contract](../contracts/meteorium-v1.openapi.yaml). No database migration is required. The next lookup replaces old local feature entries. Old entries without the nullable-v1 marker are ignored.

The v1 envelope identifies the provider, product, resolution, units, evidence class and quality for each block. Times are UTC. observed_at is the most recent satellite acquisition in range. Validity dates describe forecasts or historical periods. A null version means the connector has no authoritative product version. normalized_sha256 covers the UTF-8 JSON object with keys lat, lon, source_id and block, encoded with Python json.dumps using sorted keys, ASCII escaping and compact separators. This fingerprint covers a transformed response. It cannot verify raw upstream bytes. Cache freshness is ten minutes for weather and fires, twelve hours for historical reanalysis. Do not use generated_at as the data acquisition time.

### Source controls

- Use a valid NASA FIRMS map key. A partial scan with no reported detections has null count. No detection does not prove absence of fire.
- Open-Meteo public files use ECMWF IFS 0.25° forecasts with no elevation correction. A customer key takes precedence. Public mode reads bounded ranges at openmeteo.s3.us-west-2.amazonaws.com, with at most two readers per process and 1 MiB per variable. The request path contains the model, run and variable. Requested byte ranges may indicate the approximate location. The remaining providers have independent location and credential policies.
- The 24-hour interval begins at the last UTC three-hour boundary. The eight sample times exclude the start and include the end. Temperature is the highest sampled value at 2 m. Precipitation sums the eight preceding three-hour totals. Mean wind averages paired vector magnitudes at 10 m. Gust is the highest three-hour gust. Missing intervals suppress that metric. A run expires after 18 hours even if retrieved recently. Keep the ECMWF and Open-Meteo credits, links and aggregation description with exports.
- After installing engine dependencies, run `METEORIUM_TEST_OPEN_DATA=1 python -m pytest data-engine/python/tests/test_open_data.py -q` to include the public Mumbai smoke test. Confirm four summaries, window, run, grid, quality, credits and JSON in Signals. To disable file access, set `METEORIUM_OPEN_DATA=0` and redeploy the engine. No database change is required.
- The hosted customer API needs OPEN_METEO_API_KEY. Only a local, non-production process explicitly marked METEORIUM_USAGE=noncommercial can use the free service. Forecast hour fractions describe samples and have no claim to calibrated probability.
- The licence holder must accept the CDS dataset terms. Only then set CDS_LICENCE_ACCEPTED=1 and CDS_KEY on the engine. The flag records an operator assertion. The service cannot independently verify the agreement.
- The legacy source catalogue is separate from Data lab. The [public series adapter](../data-engine/python/adapters/public_series.py) reads NASA POWER and distributed GFS and IFS model files when open data is enabled. Verify provider access for each deployment. Carbon Monitor is disabled pending review. For each future adapter, record rights and limits, validate schemas, units and times, add fixture and live acceptance tests and implement admission before enabling retrieval. /sources reports a catalogue separately from runtime connector status.
- The multi-hazard model requires inputs that current connectors cannot supply. Incomplete assessments return HTTP 503 with missing fields and a null result. The interactive scenario endpoint remains illustrative. Do not turn stored user-entered scores into scientific measurements.

If the release regresses, roll the static client back first, then roll back both services to the preceding reviewed revision. Retain the current secrets and commercial restrictions. Disable unlicensed feeds before reverting admission code. Discard local feature caches instead of reusing old computed defaults. Repeat /ready, authenticated observations, denied-access and missing-data checks. A successful CI run or valid HTTP response alone cannot establish provider or scientific validity.
