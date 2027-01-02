# Meteorium map workspace

At first sign-in select a work category. **Workspace** on the map opens [climate workflows](METEORIUM_CLIMATE_WORKFLOWS.md) for that category. Change the selection in **Profile & settings**. Choose another workflow at any time without changing permissions.

Start with Map. Drag to rotate, pinch or scroll to zoom and click a point. The plus marker and Add asset open the same form. Coordinates are editable. Add a site label manually or request an approximate nearby address. Use Signals to check the location before saving. The test environment is for signed-out visitors only. Signing in switches open test tabs to production. The demo at `frontend/meteorium.html?demo=1` only retains changes in memory and disables chat. Use `?demo=0` for authenticated access.

The local 3D globe uses NOAA ETOPO1 relief. Natural Earth supplies the 2D coastline and fallback. Relief is a basemap. Workspace can overlay modelled solar elevation, imported rasters and sampled forecast cells. The coastline is generalized and cannot establish a property's boundary. Selecting Satellite loads Cesium and external imagery and can disclose the viewing area. Choosing address lookup sends coordinates to OpenStreetMap Nominatim. Avoid these actions for private sites. Keep the attribution, observe the [usage policy](https://operations.osmfoundation.org/policies/nominatim/) and switch to a dedicated service before scaling. Session caching and per-browser throttling do not cap aggregate requests across users.

## Forecast review

Open **Forecast review** on the map or in the menu. Select one to five public points. Check their coordinates and set an explicit threshold before consenting. The authenticated gateway accepts one site at a time through `POST /api/v1/lab/review` with the same permission and admission limits as Data lab. The engine requires `METEORIUM_OPEN_DATA=1`.

Use a six-hour rain limit in millimetres or a two-metre air temperature in °C. Rain intervals already under way are excluded. Temperature is sampled at the listed endpoints only. Equality counts as a crossing. A crossing in one period cannot erase a gap elsewhere. Results expire after at most ten minutes, at the next six-hour boundary or earlier if an input expires.

Save evidence before expiry. The local JSON file contains site names, coordinates, the rule, units, source metadata, values, timestamps and coverage gaps. Protect that file. Its checksum detects accidental edits but does not prove authorship. Reopen it after the interval and supply matching station measurements to export a separate outcome comparison. No background monitoring is implied. Demo reports stay separate from production.

See the [research and validation plan](METEORIUM_FIELD_RESEARCH.md). An optional startup probe uses the gateway's ten-minute RFC 3339 window with `METEORIUM_REVIEW_CHECK_UNTIL`. It uses public Mumbai coordinates and logs only coverage.

## Company workspace

Use the account menu to open [Profile & settings, Monte Carlo, saved reports and personal agents](METEORIUM_COMPANY.md). The new event-loss calculation is separate from the illustrative map simulator.

## Release and rollback

1. Deploy the Go gateway first. Startup adds `assets.address` and `assets.value_provided` if absent. Existing values remain usable. Check the schema-ready log before publishing the frontend.
2. Test with an authorized account. Save an unvalued point, reload and search by address. Check that the API returns a null valuation and monetary simulations reject the missing amount. The database preserves the old numeric column. SQL consumers must use `CASE WHEN value_provided THEN value_mm END`.
3. To roll back, restore the previous frontend and keep the new gateway if possible. Leave both additive columns intact. Older gateways interpret unvalued rows as zero. Before reverting the gateway, suspend monetary analysis until every row with `value_provided = false` can be handled correctly.

## Chat checks

### Run Monte Carlo from Meto AI

In a signed-in workspace, choose **Run Monte Carlo** or type “Run the simulation of 1m draws”. The local command opens a form. It can recognize 10,000, 100,000 and 1,000,000 draws. Ambiguous or unsupported counts require a selection. An explicit, complete NASA POWER history command can run directly. Incomplete commands open a prefilled form. See the [Data lab guide](METEORIUM_DATA_LAB.md). Ordinary questions still go to the chosen chat provider. Keep sensitive data out of the message box.

1. Choose NASA POWER daily history or paste a single numeric column. **Use Signals coordinates** copies values you entered. **Use Mumbai rainfall example** fills the city centre, June through August 2024, three records per trial and a rainfall sum greater than 100 mm. The example is a historical exercise. No event threshold is assumed when you open the tool.
2. Preview inputs. The public data option sends the coordinates and date range to the gateway and NASA. Check the count of excluded days and the retained range. A missing value is never a dry day. A pasted column is checked locally. Use Data lab for files or paired observations.
3. Approve the numeric submission and run. The engine samples whole records independently with replacement. For the example, each trial sums three independently sampled daily amounts. This cannot represent wet spells, predict flooding or establish future probabilities.
4. Inspect the returned draw count, events, sampling interval and quantiles in chat. The local command and the engine response are excluded from future model messages. Save the replay before leaving the page. It contains the numeric population and settings, plus location and history when a public source was used. Keep the file private and reopen it in Data lab.

The authenticated `/api/v1/lab/runs` endpoint accepts `stopping` set to `fixed` or `adaptive`. The default is adaptive, including for older replays. Fixed mode checks progress at the same checkpoints and completes the specified count unless interrupted. The sampling target can still be missed. The interface rejects a mismatched fixed-count receipt. The optional time-limited `METEORIUM_LAB_CHECK_UNTIL` startup check uses the public Mumbai exercise with seed 92841 and requires exactly 1,000,000 draws.

### Provider configuration

The model menu reflects the authenticated gateway configuration. The visible checkbox permits a second free OpenRouter model on a GPT-OSS 404 or 503. The checkbox starts off. OpenRouter Free is its own selectable route and uses an automatic model per request. Personal agents always stay on the explicitly configured route. There is no automatic switch to Gemini or a user's Claude key. Rate limits, timeouts and rejected credentials warrant separate checks.

`METEORIUM_VERIFY_AI=1` enables provider metadata checks. To test actual free routing at startup, additionally set `METEORIUM_FREE_CHAT_CHECK_UNTIL` to a UTC RFC 3339 deadline within ten minutes. This sends a fixed short prompt with no user data and logs only status and whether text arrived. Each startup within that window can consume a free request. Leave this variable unset for routine deployments. A metadata success alone does not verify inference.
