# Meteorium company workspace

**Release boundary** · Single-account cloud pilot for approved, non-sensitive locations and estimates. Company names label records. Sharing a name never gives two accounts access to each other's portfolio. The deployed Render and Supabase services are connected cloud systems. Site selection, approval of business assumptions and decisions remain human responsibilities.

## Run a scenario

1. [Sign in](https://prexus.in/frontend/landing.html) and open [Profile & settings](https://prexus.in/frontend/company.html#profile). Enter your name and company. The server controls email and role. Profile changes leave existing reports intact.
2. Open the [map](https://prexus.in/frontend/meteorium.html?demo=0). Select a public location, use the plus marker and save a named asset. The register accepts sites without a valuation. Reopen the map to confirm the site persisted. The legacy ORG_ADMIN designation has standard workspace permissions. It confers no platform administration privileges.
3. Open [Monte Carlo](https://prexus.in/frontend/company.html#plan). Describe one event and record the valuation date, currency, assumption sources and limitations. Choose common or independent damage percentiles. Choose only affected sites. Remove any unaffected sites from this scenario.
4. Enter site assumptions or import the CSV template. Use full rupees or dollars in one currency. The optional USD shortcut converts a declared asset value from millions to full units. Verify replacement cost with an estimate. Changing currencies clears monetary values after confirmation. No FX rate is inferred.
5. Save the inputs or select **Save & run**. Both actions validate the entire plan. Keep the revision number, input order and seed for review. **Run saved inputs** returns the existing receipt when that revision has already run.
6. In [Run history](https://prexus.in/frontend/company.html#history), inspect the site breakdown, distribution and original inputs. **Use these inputs** copies a previous scenario into the editor. The next save creates a new revision. **Download JSON** includes financial terms, names and source notes. Protect downloaded and printed reports as company records. **Copy financial totals** places rounded totals and the scenario caveat on the clipboard for manual review.

The gateway keeps one current plan and the last 30 completed revisions per account. Saving a new plan replaces the previous draft. A site rename or deletion leaves past reports intact. A new calculation requires currently owned sites. Export before a record ages out. The browser warns about unsaved edits. A stale revision or changed company requires a reload and review.

### Required inputs

CSV accepts 1–50 unique registered sites, a header and up to 100,000 bytes. Leave asset IDs unchanged. Use plain decimal numbers, with a decimal point and no grouping, formula, currency sign or percent sign. Remove irrelevant rows. The browser reads the file locally and validates every row before replacing the draft. Save sends the structured fields to the gateway.

```csv
asset_id,replacement,margin_per_day,outage_days,damage_min_pct,damage_mode_pct,damage_max_pct,deductible,property_limit
```

| Field | Meaning and bounds |
| --- | --- |
| replacement | Cost to replace the affected property, positive and at most 10^14 |
| margin_per_day | Lost daily contribution after avoided variable costs, 0 to 10^12. Avoid counting the same business flow at two sites |
| outage_days | Fixed duration from 0 to 365 days |
| damage_min_pct, damage_mode_pct, damage_max_pct | Minimum, most likely and maximum percentage of replacement cost, ordered from 0 to 100 inclusive |
| deductible | Amount absorbed before property cover pays, 0 to 10^14 |
| property_limit | Maximum property payout for this site and event, 0 to 10^14. Zero explicitly means no recovery |

Missing values fail validation. **Uninsured** and **No interruption** explicitly enter zero for the respective terms. Use an engineering study, replacement estimate, finance records and policy schedule. Document any assumptions that lack independent evidence. Avoid uploading original private documents into chat.

## Model and limitations

The [Go model](../backend/backend/internal/exposure/model.go) computes `event-loss/1.0.0` on the gateway. Each trial assumes the chosen event happens. It draws a triangular damage percentage per site using the supplied minimum, mode and maximum. Equal endpoints give deterministic damage. The common setting draws the same percentile across sites. Independent mode draws a separate percentile for every site. These are alternative assumptions about dependence. Neither is an estimate of geographic correlation.

- Property loss = replacement × damage percentage ÷ 100.
- Recovery = min(property limit, max(0, property loss − deductible)).
- Lost margin = outage days × daily contribution lost.
- Portfolio retained loss = sum of property loss − recovery + lost margin across the included sites.

The PCG stream uses the plan's positive 32-bit seed and stream argument 1, in saved site order. The engine runs 10,000 or 50,000 trials, sorts the portfolio losses and reports nearest-rank P50, P90, P95 and P99. The tail mean averages exactly the largest 5% by count. The 20 bins span the sample minimum through maximum. A constant sample occupies the first bin. Standard error is the sample standard deviation divided by the square root of trials. It measures simulation noise in the mean only. The [reference distribution](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.triang.html) and an analytic expectation test check the sampling logic.

**Interpretation** · P95 describes the conditional distribution under supplied inputs. It gives no probability that the event will happen. Modelled, uncalibrated results exclude event frequency, shared policy limits, business interruption cover, changing outage length, deductibles across multiple events and second-order effects. The separate map scenario sliders remain illustrative. This release provides no validated climate forecast, annual expected loss, solvency metric, insurance quote or investment advice. Weather and fire records never silently become damage estimates.

**Arithmetic fixture** · In the browser test, a replacement cost of 1,000 with fixed 10% damage gives a property loss of 100. Two days at 5 give 10 of lost margin. A deductible of 10 and limit of 70 imply 70 recovery and 40 retained in every trial. A separate test verifies the triangular mean, reproducibility, dependence and cancellation.

### Reproduce an export without network services

Build from the same gateway revision on an approved build host with the Go version pinned in [go.mod](../backend/backend/go.mod). Transfer the approved binary and an authorized export under the site's software and data handling process.

```sh
cd backend/backend
CGO_ENABLED=0 go build -trimpath -o meteorium-replay ./apps/meteorium-replay
./meteorium-replay < meteorium-run-1.json
```

[Replay](../backend/backend/apps/meteorium-replay/main.go) reads one JSON export on standard input, recomputes the result and compares the entire result object. It exits with code 1 on an invalid input, unsupported schema or mismatch. Reproduce with the matching toolchain and CPU architecture if floating point results differ. Replay never contacts the gateway, an LLM, a map provider or the database. It checks numerical consistency only. It cannot prove authorship, identify a coordinated change to inputs and results, validate source notes or establish scientific accuracy.

## My agent

One saved agent belongs to each account. Use [My agent](https://prexus.in/frontend/company.html#agent), choose an eligible source, enter the display name and instructions, then save and send a non-sensitive test question. A saved instruction profile steers inference. Training, dataset upload, arbitrary code and tool execution are outside this interface.

| Source | What to enter | What leaves the gateway |
| --- | --- | --- |
| OpenRouter Free · automatic | Name and instructions. Choose this route to allow free model selection per request | Instructions and conversation. Model and underlying provider can vary. Only send public information |
| GPT-OSS via OpenRouter | Name and instructions. Operator supplies the hosted connection | Instructions and the conversation window. The agent uses the specified free model with no fallback |
| Fireworks | [Deployed chat model or LoRA ID](https://docs.fireworks.ai/fine-tuning/deploying-loras) and personal key with model-read and inference access | Registry lookup, then instructions and chat on use. A LoRA can use `accounts/TEAM/models/MODEL#accounts/TEAM/deployments/DEPLOYMENT` |
| OpenAI | Existing supported chat fine-tune ID beginning with `ft:` and a direct project key | Model lookup, then instructions and chat on use. [Existing models](https://developers.openai.com/api/docs/guides/supervised-fine-tuning) depend on their base model's availability |
| Operator local | Name and instructions. Operator hosts the approved model, including any fine-tuned weights, on loopback | Requests go to the local server. The operator must also restrict its egress |

For external personal models, save checks the returned [Fireworks name](https://docs.fireworks.ai/api-reference/get-model) or [OpenAI ID](https://developers.openai.com/api/reference/resources/models/methods/retrieve). A registry match cannot establish billing, capacity or deployment readiness. Verify an answer on the selected deployment. Model charges can apply. Personal agent keys are encrypted using the gateway's existing key-encryption secret with account, provider and model binding. Keep that secret outside the database. Instructions and plans are ordinary account-scoped database records. Removing an agent deletes its stored key from the active table. Revoke retired keys at their provider and account for backup retention.

The server assembles a fixed instruction prefix, personal instructions and at most nine alternating conversation messages. No portfolio, name, location, key or run is inserted automatically into messages. Pasted data is shared. Agents cannot execute a simulation, issue instructions to systems or change records. A stale version blocks chat. The ordinary chat's separate free-router retry requires an explicit opt-in. Personal Claude access remains a separate option for accounts with their own key.

## How hosted AI and disconnected installations coexist

Palantir's [model registration](https://www.palantir.com/docs/foundry/aip/bring-your-own-model) supports several sources. Its [self-hosted compute modules](https://www.palantir.com/docs/foundry/aip/self-host-models) let an approved model run on infrastructure inside a deployment. A familiar API schema says how a client formats requests. The destination, runtime and reachable network paths determine where information flows. [Apollo export and import](https://www.palantir.com/docs/apollo/export-import) transfer release bundles between installations. That process does not provide a live model connection.

A restricted cloud deployment can run a specifically authorized model service within its boundary. A public provider URL needs a network path to that provider. Open-weight models such as [GPT-OSS](https://openai.com/index/introducing-gpt-oss/) can instead be provisioned locally with appropriate infrastructure. Calling the same model through OpenRouter sends traffic off site.

For isolated **model routing** on a separate installation, configure the following on the Go service. Use the actual ID served by the operator.

```sh
METEORIUM_AI_MODE=local
OPENAI_BASE_URL=http://127.0.0.1:8001/v1
OPENAI_MODEL=approved-local-model
```

Use an IP loopback address in the gateway's own network namespace. Remove hosted keys and supply only an endpoint-specific credential if required. The gateway rejects an external local-mode URL, blocks hosted chat routes, skips provider probes and disallows redirects. Changing the model requires saving the agent again. The gateway can only constrain its own requests. An endpoint that forwards requests externally defeats isolation.

A disconnected **workspace** also requires local frontend hosting, identity, mail recovery alternatives, Postgres, model weights, maps, evidence snapshots, time services, backups, operator controls, an approved import path and default-deny network boundaries including the browser and model process. Disable satellite imagery, reverse geocoding and online feeds. Exercise login, evaluation, export, restart and restore with all external paths blocked, inspect attempted egress and independently verify audit records. The existing [control-plane tests](AIRGAP_RUNBOOK.md) cover a narrower boundary. No air-gap certification follows from those tests.

## Operations and release gates

| Authenticated gateway route | Responsibility |
| --- | --- |
| GET or PUT /me | Identity and bounded profile edits |
| GET or PUT /api/v1/company | Current inputs and run summaries. Submit the current company, expected revision (0 initially) and complete plan |
| POST /api/v1/company/runs | Submit the saved revision. 201 on creation and 200 on repeat. Two active simulations per instance and account-level rate limiting |
| GET /api/v1/company/runs/{revision} | Saved snapshot, schema 1.0, with names, inputs, result, creation time and scope |
| GET or PUT /me/agent | Settings, available destinations and optimistic version check |
| DELETE /me/agent/{version} | Remove the exact saved agent |
| POST /api/v1/ai/free | Ordinary OpenRouter Free chat. Only messages and token limit are accepted. Personal agents use their own endpoint |
| POST /api/v1/agent/chat | Saved version and alternating user/assistant messages. The gateway chooses the destination |

1. **Stage first.** Use a disposable database for the Go integration suite. The test harness truncates tables. Never point PREXUS_TEST_DATABASE_URL at a shared database. Run Go vet and race tests, the Node browser tests and the existing Python, Rust, CodeQL and dependency checks. The [browser test](../backend/backend/apps/api-gateway/company_browser_test.go) serves the actual pages and gateway on loopback, uses PostgreSQL and a test model, and checks the portal, saved map point, profile, manual and imported plans, mobile report, persistence and chat. Check public-origin CORS and hosted provider access separately.
2. **Deploy the gateway.** The [idempotent migration](../backend/backend/apps/api-gateway/db.go) adds company_plans, company_runs and agents in prexus_private with row-level security, public privileges revoked and user foreign keys. The gateway uses a trusted database role. Application queries must continue to scope every read and write to the authenticated user. Verify schema readiness, the absence of browser-role grants and the /ready check before admitting customer data.
3. **Inspect the release.** A UTC RFC 3339 METEORIUM_FEED_CHECK_UNTIL up to ten minutes ahead permits a startup probe of the authenticated engine's v1 observations at a public Mumbai point. Pending sources are checked up to four times. METEORIUM_VERIFY_AI=1 and a similarly limited METEORIUM_FREE_CHAT_CHECK_UNTIL permit a non-customer free chat probe. The diagnostic tests the automatic route directly. Check pinned models separately. Metadata success alone cannot confirm inference. Keep diagnostics off for routine operation. Review [provider controls](METEORIUM_OPERATIONS.md).
4. **Publish and verify.** Test the public portal with a dedicated pilot identity and approved sample locations before allowing sensitive data. A 401 requires a fresh session. A 403 requires checking the role and permission. A 409 means a stale revision or changed configuration. A 422 identifies invalid inputs. Respect 429 and investigate 503 storage failures. Inspect history before retrying a timed-out run.
5. **Before production approval.** Provision and verify the [durable audit ledger and signing key file](GATEWAY_AUDIT_LEDGER.md), trusted proxy boundaries, production configuration, restore drills, secret rotation and deletion policies, capacity, load and failover tests, independent security review, approved hosting regions, provider licences and a scientific evaluation against held-out outcomes. The current browser session uses a script-readable bearer token. Isolate the application origin, review all same-origin scripts and plan migration to hardened server sessions before sensitive workloads. The cloud pilot does not establish Indian data residency.
6. **Rollback.** Restore the previous frontend, then the previous gateway revision if required. Keep the additional tables and key-encryption secret intact. Existing sign-in and map paths remain compatible. A rollback hides new reports and agents until a compatible gateway returns. Never drop data to roll back a binary. A local-only installation must stay network-isolated and must never roll back to a gateway that ignores its routing policy.
