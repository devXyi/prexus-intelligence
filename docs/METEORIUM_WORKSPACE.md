# Meteorium map workspace

Start with Map. Drag to rotate, pinch or scroll to zoom and click a point. The plus marker and Add asset open the same form. Coordinates are editable. Add a site label manually or request an approximate nearby address. Use Signals to check the location before saving. The demo at `frontend/meteorium.html?demo=1` only retains changes in memory and disables chat. Use `?demo=0` for authenticated access.

The default 3D and 2D maps use the bundled Natural Earth coastline. Shading is decorative. The coastline is generalized and cannot establish a property's boundary. Selecting Satellite loads Cesium and external imagery and can disclose the viewing area. Choosing address lookup sends coordinates to OpenStreetMap Nominatim. Avoid these actions for private sites. Keep the attribution, observe the [usage policy](https://operations.osmfoundation.org/policies/nominatim/) and switch to a dedicated service before scaling. Session caching and per-browser throttling do not cap aggregate requests across users.

## Company workspace

Use the account menu to open [Profile & settings, Monte Carlo, saved reports and personal agents](METEORIUM_COMPANY.md). The new event-loss calculation is separate from the illustrative map simulator.

## Release and rollback

1. Deploy the Go gateway first. Startup adds `assets.address` and `assets.value_provided` if absent. Existing values remain usable. Check the schema-ready log before publishing the frontend.
2. Test with an authorized account. Save an unvalued point, reload and search by address. Check that the API returns a null valuation and monetary simulations reject the missing amount. The database preserves the old numeric column. SQL consumers must use `CASE WHEN value_provided THEN value_mm END`.
3. To roll back, restore the previous frontend and keep the new gateway if possible. Leave both additive columns intact. Older gateways interpret unvalued rows as zero. Before reverting the gateway, suspend monetary analysis until every row with `value_provided = false` can be handled correctly.

## Chat checks

The model menu reflects the authenticated gateway configuration. The visible checkbox permits a second free OpenRouter model on a GPT-OSS 404 or 503. The checkbox starts off. OpenRouter Free is its own selectable route and uses an automatic model per request. Personal agents always stay on the explicitly configured route. There is no automatic switch to Gemini or a user's Claude key. Rate limits, timeouts and rejected credentials warrant separate checks.

`METEORIUM_VERIFY_AI=1` enables provider metadata checks. To test actual free routing at startup, additionally set `METEORIUM_FREE_CHAT_CHECK_UNTIL` to a UTC RFC 3339 deadline within ten minutes. This sends a fixed short prompt with no user data and logs only status and whether text arrived. Each startup within that window can consume a free request. Leave this variable unset for routine deployments. A metadata success alone does not verify inference.
