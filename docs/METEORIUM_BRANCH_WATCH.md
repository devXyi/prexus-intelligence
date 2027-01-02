# Branch watch · Indian operations pilot

**The handover question** — Which sites need a call, which amounts are linked to them, and which checks are still open?

Use this workflow alongside an existing process, with public sites, fictional balances and team aliases. Do not enter borrower records, confidential facility information or personal contact details. This pilot provides a partial review for humans. It cannot issue warnings, estimate losses, set lending terms or authorize operating decisions.

## First review

1. Sign in and choose **Map → Branch watch** or **More tools → Branch watch** on a phone. Download the template. Enter one unique public label per branch, the official [Local Government Directory](https://lgdirectory.gov.in/) district code and one optional non-overlapping amount in whole rupees. Blank means unknown. Zero means zero. Use plain UTF-8 CSV without quotes or embedded commas.
2. Import `site,lgd,inr` for up to 1,000 branches. The app checks the shape of each code. Confirm the exact code and boundary with the issuing authority. It cannot detect an incorrect but well-formed code. A PIN or Census code is unsuitable.
3. Choose **Check districts**. A single authenticated request asks for the same national sample for every user. Matching happens in the browser. Check the attempt count, gaps and the original [NDMA Sachet](https://sachet.ndma.gov.in/) bulletins, including later changes. Check local conditions before deciding what to do.
4. For model comparisons, begin instead in **Workspace → Branch exposure**. Import up to five public points with `site,lat,lon,inr,lgd`, enter a rule, approve the coordinate request and choose **Prepare brief → Open Branch watch**. The final column is optional. The model request sends coordinates and a rule, excluding labels, balances, district codes and notes. Use the **Evidence JSON** from Workspace to score these forecasts later.
5. Select a branch. Record an owner, next check in India Standard Time and a short note. **Assigned** and **Escalated** stay open. **Reviewed** records a human review of the displayed evidence. A changed basis can reopen it. A reviewed branch can still be flagged. No messages leave the app.
6. Save the text brief and JSON handover. Use the JSON to resume on another shift. A reopened file is history. Refresh the district check and rerun forecasts using the same ordered site labels, coordinates and test balances to continue the same record. Changed lists require a new handover. A checksum detects accidental edits without proving identity. Only open files from trusted colleagues. Use an approved private transfer channel. Files are unencrypted. The page does not save branch work to an account or synchronize multiple users.

## Reading the queue

- **Flagged** is the union of matched district records and available forecast crossings. A branch counts once across warnings, translations, models and intervals. **Flagged balance** adds only the supplied amounts for those rows. A branch is distinct from the properties it serves.
- **Other gaps** counts unflagged rows missing required evidence, including missing codes on a district check or a requested forecast that expired. The overlap between flags and gaps appears separately. The feed can be incomplete even when every branch has a code.
- **No match in batch** only describes the returned records. Other bulletins, unsupported areas, restricted messages, revisions, unavailable documents and local hazards may exist. Do not use this label as clearance.
- **Open work** includes unreviewed flags, individual coverage gaps, changed records and pending assignments. Overdue tasks appear first. Official severity applies to the bulletin area. The queue is a work list, with no ranking by borrower risk.
- **Saved history** travels in the handover file. The last snapshot, current forecast reports and the update log are retained. Refresh replaces snapshot data. Save separate versions to retain past sources. After 3,000 updates start another register. The file limit for reopening is 12 MiB.

## Source and operating limits

The Go gateway protects `GET /api/v1/lab/sachet` with authentication, the existing `risk:run` permission, request limits and private no-store responses. The engine requires service authentication and `METEORIUM_OPEN_DATA=1`. The handler accepts no user-supplied URL or branch register.

The reader uses the [all-India feed](https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml). It attempts the first 24 distinct supported links in feed order with up to four simultaneous reads and an 11-second overall deadline. A larger feed is partial by construction. It uses a three-minute per-process refresh, a one-minute failure cooldown and bounded in-memory caching. It sends stored ETags for repeated reads and uses the matching cached body on HTTP 304. A failed refresh does not present a prior response as current. Nothing polls after the user leaves.

Only public Actual [CAP 1.2](https://docs.oasis-open.org/emergency/cap/v1.2/CAP-v1.2-os.html) messages qualify. Matching uses explicit LGD district geocodes, including equivalent label spellings. No text-based geocoding, inferred district or polygon fallback is used. Records without a usable district are counted as gaps. The reader checks timestamps with offsets and preserves the reporting language. Upcoming information is labelled. Expired info blocks and matching superseded records are excluded. Supported updates and cancellations reference an earlier sender, identifier and timestamp in the same batch. Unseen or unreadable updates can leave a prior district match visible. Always check the source.

See the official [Sachet integration guide](https://sachet.ndma.gov.in/docs/Integration_Guide_For_Agencies.pdf), [message guide](https://sachet.ndma.gov.in/docs/CAP_XML_Structure_and_Interpretation_Guide.pdf) and [feed subscriptions](https://sachet.ndma.gov.in/CapFeed).

## Release and rollback

Deploy the engine and gateway in staging first. With public data enabled, verify one authentic bulletin and a subsequent conditional fetch. Compare its LGD code, sender, language, issue time, effective time and expiry against the portal. Confirm the operator’s usage and retention rights. Test rejection of anonymous and unauthorized calls, an expired bulletin, an unsupported area, a missing model and a source failure. Inspect the network to confirm a bodyless national request. Check a saved handover on a second device before publishing. Roll back the frontend first, then remove the two route changes. No database migration or new secret is required.

The controlled CI fixtures test application behaviour. They cannot prove source availability, operational reliability or investor returns.

## Test the buying decision

Compare the existing workflow and Meteorium with identical source material, site lists and rules. Alternate which runs first. Include preparation, corrections, failed attempts and reviewer time. For each pair record person-minutes through acceptance, missed required flags, unresolved handoffs and amount discrepancies. Have another analyst trace the evidence. Stop expanding the pilot if it hides a gap or adds a missed flag.

Monthly capacity value = mean minutes saved per review × monthly review count × loaded hourly cost ÷ 60. Compare this with implementation costs allocated over the evaluation period, ongoing support and a proposed subscription. Count cash savings only if spend actually falls. No assumptions about prevented defaults or damage enter the calculation.

[The RBI discussion of hazard and vulnerability data](https://rbi.org.in/publications/annual-report/29-may-2025/vi-regulation-supervision-and-financial-stability-109917) explains why balances and losses must remain separate. [Tomorrow.io](https://www.tomorrow.io/weather-intelligence-platform/) and [Everbridge](https://www.everbridge.com/products/risk-stream/) already describe alert and operational workflows. A purchase case depends on performance in the buyer’s own process.
