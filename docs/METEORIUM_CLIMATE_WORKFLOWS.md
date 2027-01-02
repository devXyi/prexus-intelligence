# Climate workspace

Open **Workspace** in Map, or use `frontend/meteorium.html?demo=0#workspace` after sign-in. The signed-out loopback developer preview at `?demo=1#workspace` keeps synthetic weather separate. In training, choose **Branch exposure**, **Fill sample**, approve the use of synthetic inputs and select **Prepare brief**. A sample can never be loaded as production evidence.

## Profiles and data boundaries

The signed-in map, Company, Data lab and Forecast review check the account profile. If the category is empty, choose research, finance, government or other. The preference is a nullable field on the existing user record. `PUT /me` accepts just `{"work_category":"research"}`. `GET /me` confirms the result. It changes the starting workflow only. Change it through **Company → Profile & settings → Work category**.

Use public locations and non-sensitive test amounts only. Forecast checks send a public latitude, longitude, metric and rule to the gateway. POWER queries send a point, dataset and dates. These requests can disclose location to providers. Category, plan labels, local files and rupee amounts are excluded from weather requests. Local calculations do not call a chat model. Saved assets still follow the existing account storage policy. The map can load third-party satellite imagery or request external geocoding separately. This is a connected application.

## Build a work list

Use **Add to workspace** on a selected point, choose a site from the list, or import a simple UTF-8 CSV. Amounts are independent, optional, non-overlapping aggregates in whole rupees. Never substitute an asset valuation for a loan balance. Blank means unknown. Zero means zero. Use plain public labels without quotes or embedded commas.

```csv
site,lat,lon,inr
Mumbai centre,19.076,72.8777,
Lucknow centre,26.8467,80.9462,
```

Imports replace the list only after validation. Duplicate coordinates, including equivalent longitudes at the date line, are rejected. Use up to five points for public queries, one for a station file and 1,000 for a local raster. Save a plan to repeat the work. Loading a plan never authorizes a request or starts repeats. A study using a local file requires the original bytes on replay. Exports contain coordinates and can contain amounts. Keep them private.

## Rainfall study

Use NASA POWER daily gridded reanalysis for 5–366 completed UTC days since 1981. For measured data choose **Rainfall study · Station CSV**, enter the station name, source and reporting-day convention and attach a file with `date,rain_mm` columns. Use YYYY-MM-DD and nonnegative daily millimetres. Sort order is immaterial. Reported calendar dates stay as supplied. Set both expected dates to catch missing days at either edge. Without those dates the file defines the span. A record outside an explicit period stops the study. Never compare station days to UTC days until both intervals match.

For stations whose reporting day ends at **08:30 IST** on the date in the file, select **India · 24 h ending 08:30 IST**. This saves the exact period in UTC (03:00 to 03:00) and counts days with at least 2.5 mm separately from the 1 mm wet-day definition. The choice cannot convert calendar-day totals to a different reporting window or authenticate a gauge. See the [IMD forecasting procedure, section 1.7](https://mausam.imd.gov.in/imd_latest/contents/pdf/forecasting_sop.pdf#page=24) and [station rainy-day definition](https://metnet.imd.gov.in/docs/mausamdocs/17619_F.pdf#page=4).

The calculation uses consecutive calendar days and windows fully inside the chosen period. Dry days have less than 1 mm. Ties use the earliest maximum. A missing value or missing internal date withholds period totals, maxima and spell lengths. Source flags such as trace amounts require an explicit quality policy before import. A five-day maximum is descriptive. It is not a flood prediction, climate normal or return period.

The [station calculation test](../frontend/tests/desk.test.cjs) uses ten published daily totals from [Hong Kong Observatory, September 2023, table 4.1.1](https://www.hko.gov.hk/en/publica/mws/files/mws202309.pdf). The 7–16 September total is 878.1 mm. The largest complete five-day sum is 738.4 mm for 7–11 September. This checks date handling and arithmetic only. See [Climdex index definitions](https://www.climdex.org/learn/indices/) and [NASA POWER methodology](https://power.larc.nasa.gov/docs/methodology/data/sources_meteorology/).

## Branch watch

Open **Branch watch** from the map menu or a forecast brief. Add an optional `lgd` column after `inr` to carry official district codes through a forecast plan. The shorter `site,lgd,inr` register is exclusive to Branch watch. See the [district coverage limits and handover guide](METEORIUM_BRANCH_WATCH.md).

## Branch and shift briefs

Choose six-hour rain or a two-metre air temperature endpoint. Enter the review threshold in mm or °C. The existing authenticated [forecast comparison](METEORIUM_WORKSPACE.md#forecast-review) checks each point in sequence. The brief records UTC windows and the first flagged time in UTC and India Standard Time. Government teams must consult [IMD](https://mausam.imd.gov.in/) and [NDMA Sachet](https://sachet.ndma.gov.in/) for authoritative warnings in India. This tool sends no warning or dispatch instruction.

Each location contributes once to the total. A crossing is any available value at or above the threshold. It can coexist with an evidence gap. Unresolved covers locations with no known crossing and incomplete, unavailable or expired data. Below requires all pairs below. The additional count of crossings with gaps is a subset. Amounts are sums of known inputs. A single unknown amount means a subtotal cannot be presented as the whole book. Branch coordinates do not identify borrower locations. Never use this screen for lending, pricing or expected loss.

Optional repeats run ten minutes after completion, twice at most. Changing tabs, closing the workspace, leaving the map, entering focus mode or stopping cancels repeats. The browser must remain open. Changed classifications use matching time windows only. A new window has no previous classification. Each refresh replaces the current view. Export before expiry. Use the same environment in **Forecast review → Check a past review** to compare the JSON evidence to later observations. Checksums protect against accidental edits. They cannot establish authorship.

## Reading the globe

- **Solar elevation** uses the [NOAA approximate equations](https://www.gml.noaa.gov/grad/solcalc/solareqns.PDF) with UTC and east-positive longitude. It reports geometric elevation in degrees, without clouds, topography or atmospheric refraction. It cannot estimate heat stress or solar yield.
- **Forecast** shows the available cell footprints for one model and valid time. Select a site result to zoom. Missing values remain transparent. The display suppresses a model layer if its runs conflict. Do not interpret the edges as hazard boundaries.
- **Local raster screen** accepts the [Esri ASCII grid](https://pro.arcgis.com/en/pro-app/3.1/tool-reference/conversion/raster-to-ascii.htm) corner-origin subset. Confirm WGS84 longitude and latitude independently. Use NCOLS, NROWS, XLLCORNER, YLLCORNER, CELLSIZE and NODATA_VALUE headers in order, followed by one north-to-south row per line. Allow up to 8 MiB and one million cells. West and south edges are included. North and east edges are excluded. Cells are sampled directly without interpolation. Points outside the grid and NoData cells count as unresolved. The colour scale adapts to each layer. Compare numbers across dates.
- Select a map point for the numeric value. Only local 3D and 2D modes support these layers. Outside the workspace the regular basemap remains available.

## Release checks

1. Run `node --test frontend/tests/*.test.cjs` and the normal gateway suite against disposable PostgreSQL with Chrome. Verify the profile survives re-login and remains account-specific. Never point integration tests at a customer database.
2. Apply the additive gateway migration first. Confirm the new profile field is present. Use a staging account with public-data permission and verify both successful and failed requests. Confirm the engine flag `METEORIUM_OPEN_DATA=1`, source availability, units, run time, expiry, license and attribution with public points.
3. Test the signed-out training URL and signed-in redirect, stale views, one-model outages, permission denial, two refreshes and cancellation. Verify that labels, amounts and uploaded files never enter lab requests.
4. Publish only after the above checks. To roll back, restore the previous frontend before the older gateway. Preserve the nullable column and existing profile data. Production testing remains restricted to approved non-sensitive cases pending independent validation and operational review.
