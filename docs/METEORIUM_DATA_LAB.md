# Meteorium Data lab

Data lab runs conditional empirical scenarios from numeric records. The separate Company Monte Carlo worksheet still uses financial assumptions for registered assets. The lab does not recalibrate the portfolio model or write scores to assets.

## Start in Meteorium

Sign in with simulation access and open **Data lab** from the workspace menu or the Company page.

- **My data** accepts multiple CSV, TSV, JSONL and NDJSON files, including gzip, a folder or pasted CSV/TSV. Supply a header for delimited files or one flat object per line. Use UTF-8, a dot decimal separator and common field names. Reordered columns are supported. Choose columns with consistent units, periods, geographic meaning and measurement methods across all files.
- **Public history** reads a single public location and 1–366 complete UTC days. NASA POWER provides daily temperature, precipitation, humidity and wind derived from model and Earth observation products. ERA5 and ERA5-Land provide historical 2 m temperatures derived from 24 hourly values per day. There is no elevation correction. A gridded value is not a site measurement.
- **Match by date** joins one company metric to a historical public variable for the same location. First aggregate to one value per UTC day and convert dates to YYYY-MM-DD. The engine pairs only exact dates. The operator must check location and units. Duplicate dates with conflicting valid values fail the import. Invalid and unmatched dates are excluded and counted.
- **Forecasts** shows four six-hour model samples, the issue time, grid point and attribution. The start is the most recent six-hour UTC boundary. Accumulated precipitation includes the full time interval ending at each timestamp. The table provides context only. Treating different forecasts or successive time steps as exchangeable ensemble members would give misleading results.
- **Source directory** distinguishes integrated data products from external download links. Downloads may require registration, permission, conversion or payment for a particular use. Review the terms of the exact dataset and retain its attribution. Import only data you may process. Gridded GRIB or NetCDF files need conversion to suitable records before import.

## Meto chat commands

An explicit, complete NASA POWER historical simulation command runs directly from the signed-in composer. Include the supported draw count, provider, signed latitude and longitude, ISO start and end dates, measure, records per trial, aggregation (a single record uses the identity/mean), strict comparison and threshold with units. The local parser prefills partial commands and leaves missing or contradictory choices for manual review. Unsupported clauses never authorize automatic execution; pasted records always require manual approval. A complete public-data command authorizes sending the requested public coordinates to NASA POWER and the selected numerical population and settings to the existing cloud engine. Cancellation, session checks, fixed-count receipt verification and replay downloads remain available. No prompt or tool data is sent to an LLM for this action.

## Import and review

A dedicated browser worker reads selected files in chunks. File contents, filenames and unmapped columns stay local. Unique file detection uses a manifest digest of the original byte count and ordered SHA-256 hashes of 1 MiB blocks. Byte-identical files are counted once. Different encodings of the same data require a stable ID column. Equal readings are meaningful and retain their multiplicities. Conflicting values for the same ID stop an import. Use the record identifier only when it uniquely identifies a record across all files.

Blank, invalid, non-finite, out-of-range or explicitly marked missing values are excluded. An actual zero is preserved. Rows of the wrong width are counted separately. Broken quoting, incompatible headers and truncated compressed input fail closed. No statistical outlier deletion, interpolation, inferred units or fabricated replacements occur. Conditional results can still be biased by missingness.

The input cap is 2,000 files, 2 GiB compressed and expanded, 20 million rows, 256 columns and 12,000 distinct value pairs. Record length is limited to 1,048,576 decoded characters. An optional ID index holds at most 250,000 distinct IDs. These are safeguards, not throughput guarantees. With many distinct pairs, select rounding explicitly or use a smaller, meaningful population. Rounding may change threshold counts. Do not average probabilities from independent batches to simulate one combined population.

**Privacy** depends on what you select. The simulation sends distinct numeric values with their counts, units, thresholds, settings and a client manifest digest to the cloud. Exact pairs may still reveal individual records. Avoid personal, borrower, sensitive or classified data. The server is outside India. Public data queries disclose coordinates to NASA POWER or an approximate location through Open-Meteo file ranges. The separately approved Meto action sends only the displayed numerical summary through OpenRouter Free. No AI call is needed for a result.

## Reproducibility and interpretation

A trial samples 1–31 complete records with replacement. A row's two values share one draw index. The chosen aggregation applies separately to each column. Strict greater-than or less-than comparisons define the event. With two measures, both conditions must hold. Serial and spatial dependence across separate rows are not modelled. Use meaningful, comparable blocks as rows, such as precomputed three-day totals for one site and season. Do not interpret a sum of independently sampled days as a physical storm trajectory.

The kernel uses NumPy PCG64 with integer draws weighted by exact row frequencies. The request includes the seed. The model checks progress at 10k, 20k, 50k, 100k, 200k, 500k and 1M draws, stopping at the chosen budget. At each planned look it computes [exact binomial limits](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.binomtest.html) with a [Bonferroni adjustment](https://www.itl.nist.gov/div898/handbook/prc/section4/prc473.htm) over the eligible looks. For L looks each tail receives 0.05/(2L). This guards against repeated peeking within the planned schedule. The separate quantile rank bound uses the Dvoretzky–Kiefer–Wolfowitz inequality with its own 95% simultaneous coverage over the same looks.

Convergence requires the larger distance to a probability endpoint to be at most 0.003, a rank error at most 0.01 and, for intervals reaching below 1%, a positive lower bound with radius at most 10% of that bound. Zero observed hits preserve a nonzero upper bound. Budget exhaustion is explicit. Draw count measures independent numerical trials. It never increases the number of independent historical observations. The kernel stores one primary aggregate per trial and processes paths in batches of 10,000. It reports no calibrated forecast skill.

Save a replay JSON file and keep the original files and source permissions. Receipts contain the numeric population, mapping, exclusions, public reference if used, input and run identifiers, seed and software versions. To rerun, open **Replay a saved run**, review the population and approve resubmission. Fingerprints aid change detection. They do not certify authorship or the quality of user inputs. Keep the same engine and package versions for exact reproduction.

## Connect a company pipeline

The [v1 OpenAPI schema](../contracts/meteorium-lab-v1.openapi.yaml) defines the authenticated source, series and simulation routes. Use the gateway session authorized for the data owner. Keep credentials out of file contents and URLs. Request a product by ID from the catalogue. Never supply a remote URL to the engine.

For a private ETL job, group approved numeric rows by the exact one- or two-column tuple and count multiplicity. Use null for the second value when running one variable. Set rows equal to the sum of counts. Supply the SHA-256 digest of your versioned input and processing manifest. Keep the manifest, the original data and the exact request with your run record. The engine independently hashes the normalized submitted population. It cannot verify the original files or their timestamps.

## Providers and operation

- [NASA POWER](https://power.larc.nasa.gov/llms.txt) supplies global daily records via the AG API, UTC time standard. Data are derived from the NASA Langley Research Center POWER Project. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) applies.
- [Open-Meteo on AWS](https://registry.opendata.aws/open-meteo/) distributes [OM files](https://github.com/open-meteo/open-data) under CC BY 4.0. The engine reads bounded validated ranges from a fixed origin. Attribution in exported files must be retained. This route requires no free hosted Open-Meteo API calls.
- The catalogue covers ERA5, ERA5-Land, ECMWF IFS, AIFS, NOAA GFS, Météo-France ARPEGE, JMA GSM, CMA GRAPES, UK Met Office Global, CAMS air quality, ECMWF WAM and NOAA GFS Wave. The two wave products require an ocean point. Copernicus information is modified by grid selection and aggregation. Neither the European Commission nor ECMWF is responsible for its use. See [ECMWF terms](https://apps.ecmwf.int/datasets/licences/general/).
- Public file reads require METEORIUM_OPEN_DATA=1 on the engine. Disable this flag and redeploy to stop lab provider access. My data remains usable. The paid Signals API option has separate admission. Local AI mode does not imply offline data access controls. No new credential, persistent table or paid tier is required.
- Public queries use a small, in-memory location cache with a maximum age of 30 minutes for historical responses and five minutes for forecasts. Run age is checked separately. Runs older than 18 hours, or 24 hours for CAMS, are refused. Wave points over land may have no usable values. A provider outage or delay must remain visible.
- The gateway requires a session with risk:run and rate-limits all three endpoints. Simulation results can be reused in the existing per-account, request-specific five-minute memory cache. Two compute slots and two public read slots apply per engine process. Disconnects cancel simulation work between batches. Retry the identical request with the same seed for replay. No resumable worker queue or durable raw-data store is provided. Original records remain the customer's responsibility.

## Verification and rollback

Run `node --test frontend/tests/*.test.cjs`, the Go gateway tests with an isolated PostgreSQL database, and `python -m pytest data-engine/python/tests -q` with the engine dependencies. Use METEORIUM_TEST_SERIES=1 for the public Mumbai and offshore smoke suite. The release-only METEORIUM_LAB_CHECK_UNTIL gateway setting accepts an RFC 3339 UTC timestamp at most ten minutes ahead and verifies 92 NASA POWER days and a seeded three-record scenario without private inputs. METEORIUM_FREE_CHAT_CHECK_UNTIL checks the shared free model with an independent minimal prompt. Both checks expire automatically.

Deploy both services and the static client from one reviewed commit. If needed, revert the release on the static client, gateway and engine. No database recovery is required for the lab. Before operational prediction, verify independently timestamped holdouts and forecast baselines, empirical calibration, geographic generalization, licence suitability, backup and restore procedures, durability, capacity and data residency.
