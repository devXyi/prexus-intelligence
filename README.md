# Prexus Intelligence

**Meteorium** helps teams decide which sites need attention when weather forecasts change. Analysts can compare forecasts for the same location, identify gaps in coverage and check each model against later measurements.

[Open Meteorium](https://prexus.in/frontend/meteorium.html?demo=0) · [Sign in](https://prexus.in/frontend/landing.html) · [Workspace guide](docs/METEORIUM_WORKSPACE.md) · [API reference](#api-reference) · [Build and test](#development)

Prexus offers Meteorium free during **production testing with public locations and non-sensitive data**. Early customers will receive a discount when paid plans or contracts start. Signing in opens production, even when the URL contains `?demo=1`. The developer demo is available only on loopback while signed out. It uses synthetic examples and clears changes on reload.

## Install Meteorium and transfer a forecast

In a supporting browser, choose **Install Meteorium** in the signed-in workspace or after a review. The installed Continuum client needs a network connection. It never serves a saved forecast when the network fails.

The separate Meteorium desktop package for Windows and Linux handles signing and Episteme analysis. Ask your institutional administrator for the private package. Provision the signing station and independently confirm the public policy on the receiver before collecting a forecast.

1. In **Forecast review** or a forecast workflow in **Workspace**, use one to five approved public locations. Give each point a unique public label. Keep private IDs and values on the receiver.
2. Choose **Export for Episteme**, confirm the labels and coordinates and keep the downloaded JSON unchanged. It carries public forecasts and explicit gaps. The browser leaves out local portfolio values, plan metadata and error details.
3. On the signing station, inspect and sign this file. Transfer only the signed release through an approved channel. Verify and import it on the receiver before the earliest forecast expires, at most ten minutes from issue.
4. Download the local CSV template in Episteme. Keep the exact site labels and coordinates, then fill in local asset IDs and whole rupees. Export the HTML review and JSON privately. Use completed measurements for later scoring.

## Run a climate workflow

Open **Workspace** on the map. Your first sign-in asks what you work on. Change the default under **Profile & settings**. The category has no effect on permissions.

- Study consecutive rainfall days in NASA POWER or a local station CSV.
- Prepare a branch exposure review or shift brief. Keep missing forecasts and missing amounts separate. Select IFS or GFS on the globe to inspect sampled cells by time.
- Screen up to 1,000 public locations against your own geographic ASCII raster on this device.
- Save a reusable plan, a text brief or a JSON evidence file. Forecast evidence can be reopened in Forecast review.

See [input formats and limits](docs/METEORIUM_CLIMATE_WORKFLOWS.md). Use only public, non-sensitive examples. A threshold crossing does not establish a flood, a financial loss or a safe operating condition.

## Review a forecast

For the local developer exercise below, serve the frontend and open [Forecast review on loopback](http://127.0.0.1:8000/review.html?demo=1) while signed out. Select all three sites, choose **6-hour rainfall**, enter **10 mm**, confirm the use of sample data and select **Compare sample forecasts**.

Compare the three sites in the same [sample forecast window](frontend/modules/meteorium/review-sample.js).

| Site | ECMWF IFS | NOAA GFS | Review result |
| --- | ---: | ---: | --- |
| Training depot | 15 mm | 12 mm | Both models reach the threshold. |
| Training warehouse | 12 mm | 9 mm | The models disagree. |
| Partial coverage example | 12 mm | Missing | One model crosses. The other reading is unknown. |

In production, select up to five points. Meteorium compares rainfall totals for complete future six-hour periods. For temperature, it compares readings at two metres above ground at each six-hour endpoint. IFS and GFS share a data distributor, so one outage can affect both.

Open **Model runs and grid distances** to check how far each model cell is from the site. Choose **Save evidence** before the review expires. Later, reopen the file and enter measurements for matching periods to compare misses, false alarms, bias and mean absolute error.

## Simulation models

| Workflow | Question | How it works |
| --- | --- | --- |
| [Data lab](docs/METEORIUM_DATA_LAB.md) | How often does an event occur when we resample these records? | The [Python engine](data-engine/python/predictive/empirical.py) samples whole rows with replacement, keeping paired measurements together. |
| [Company Monte Carlo](docs/METEORIUM_COMPANY.md) | If the event occurs, how much loss does the company retain? | The [Go model](backend/backend/internal/exposure/model.go) combines property damage, interruption and insurance recovery using site assumptions. |

To run one million draws, sign in, open **Meto AI** and enter `Run 1m draws`. Choose NASA POWER history or paste numeric records. Review the event, units and excluded rows before approving the run. The [command handler](frontend/modules/meteorium/meto-run.js) sends the calculation to the numerical engine and keeps the command, inputs and receipt out of model chat. Save the replay file to rerun the scenario in Data lab.

Data lab supports **10,000**, **100,000** or **1,000,000** draws. Adaptive runs can stop early at a precision target. Fixed runs use the requested count. The reported interval measures sampling uncertainty under the chosen assumptions. More draws cannot recover missing extremes or establish forecast accuracy.

## Architecture

```mermaid
flowchart TD
    UI["Meteorium web client"] -->|Signed-in requests| GW["Go API gateway"]
    GW -->|Accounts, sites and company runs| DB[(PostgreSQL)]
    GW -->|Forecast review and Data lab| API["FastAPI data engine"]
    GW -->|Chat messages| AI["Configured model provider"]
    API -->|Public data requests| DATA["Weather and satellite sources"]
    API -->|Stress tests| RS["Rust extension"]
```

The [web client](frontend/meteorium.html) sends application requests to the Go gateway, which checks sessions, permissions and rate limits. The [engine](data-engine/python/layer6/api.py) authenticates service requests separately. The [data adapters](data-engine/python/adapters) handle provider formats, units and timestamps.

## API reference

Use `Authorization: Bearer <session-token>` for protected routes. The [gateway router](backend/backend/apps/api-gateway/main.go) defines all routes and required permissions.

| Route | Access | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Check gateway liveness. |
| `GET /ready` | Public | Check the database connection. |
| `POST /login` | Public | Start a session. |
| `GET /assets` | `assets:read` | List the caller's sites. |
| `POST /api/v1/observations` | `risk:run` | Check [signals at a point](contracts/meteorium-v1.openapi.yaml). |
| `GET /api/v1/lab/sources` | `risk:run` | List datasets and their availability. |
| `POST /api/v1/lab/series` | `risk:run` | Retrieve a time series for one location. |
| `POST /api/v1/lab/review` | `risk:run` | Compare two models against one threshold. |
| `POST /api/v1/lab/runs` | `risk:run` | Run a numeric scenario and return a receipt. |
| `POST /api/v1/company/runs` | `risk:run` | Run a saved company scenario. |

This JSON body for `POST /api/v1/lab/review` sets a **10 mm** rainfall threshold for a public point in Mumbai. The engine requires `METEORIUM_OPEN_DATA=1` for public data access.

```json
{"lat":19.076,"lon":72.878,"metric":"precipitation","threshold":10}
```

Check `coverage`, `paired` and `expires_at` before interpreting the [comparison windows](data-engine/python/predictive/site_review.py). A successful response can contain partial coverage. The [review endpoint](data-engine/python/layer6/lab.py) returns `424` when no fresh aligned readings are available and `429` when the service is busy or rate-limited.

## Development

From the repository root, serve the static workspace with Python 3.

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory frontend
```

Open [the local demo](http://127.0.0.1:8000/meteorium.html?demo=1) in a signed-out browser. This command serves only the frontend. The sign-in page still targets the hosted gateway.

Run the frontend tests from a second terminal with Node.js 22 or later. Browser checks require Chrome.

```sh
node --test frontend/tests/*.test.cjs
```

For backend development, follow the [build guide](BUILD.md) and [CI workflow](.github/workflows/ci.yml). Use the Go version declared in [go.mod](backend/backend/go.mod).

> **Use a disposable PostgreSQL database for `PREXUS_TEST_DATABASE_URL`.** The [integration tests](backend/backend/apps/api-gateway/pg_integration_test.go) truncate the applications, assets and users tables.

## Operations and research

- Use the [operations guide](docs/METEORIUM_OPERATIONS.md) for configuration, data providers, release checks and rollback. See [account access](docs/ACCOUNT_ACCESS.md) for recovery and personal keys.
- The [gateway audit ledger](docs/GATEWAY_AUDIT_LEDGER.md) records request activity. A ledger entry alone cannot prove a database change committed.
- [Field research and validation plan](docs/METEORIUM_FIELD_RESEARCH.md) documents the operational problems behind forecast review and the evidence still needed for financial or safety decisions.
- [Raksha](docs/RAKSHA_DESIGN.md) is a separate research prototype for infrastructure disruption analysis. Its scores are uncalibrated. The [offline control plane](airgap/README.md) has a separate [deployment runbook](docs/AIRGAP_RUNBOOK.md).

## Licensing

Prexus Intelligence publishes its frontend HTML, CSS and JavaScript under the [Apache License 2.0](LICENSE). The backend, data infrastructure, intelligence pipelines and simulation engines are proprietary. External use, reproduction or deployment of those components requires a signed agreement with Prexus Intelligence.

See [NOTICE](NOTICE) and [third-party notices](frontend/THIRD_PARTY_NOTICES.md). For licensing and pilot enquiries, contact [dev@prexus.in](mailto:dev@prexus.in).
