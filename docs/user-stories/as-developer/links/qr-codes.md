# QR Codes

> **Feature Area**: Links - QR encoding and the public `.svg` endpoint
> **Schema**: `src/domain/models/app/links/qr-code-service.ts`
> **E2E Specs**: `specs/links/qr-codes.spec.ts`

---

## Overview

A short link's most valuable property — it is short — is what makes it QR-able. A poster, a
conference badge, a packing slip, a restaurant table: the offline half of a campaign is where a
branded short link earns the most, and where you can least afford to get it wrong, because you cannot
recall the print run.

The encoder is a **pure domain function with no dependency**. That is a deliberate choice against
adding an npm package for it: the algorithm is fully specified and stable, the output is deterministic
SVG, and the project has been actively shrinking its dependency surface.

---

## US-LINKS-QR-CODES: Print a link and measure what the print run did

**As a** developer putting a link on something physical,
**I want to** fetch a scalable QR code for each link,
**so that** I can drop it into a poster or a slide at any size without it going fuzzy, and I can tell
afterwards how many people scanned it rather than clicked it.

### The endpoint

```
GET /l/spring-promo.svg   →  200 image/svg+xml
                             Cache-Control: no-store
```

Because a slug can never contain a dot, `token.endsWith('.svg')` is an _exact_ discriminator — so the
QR route and the redirect route share one handler and can never disagree about which link they
resolved. That is why the slug charset forbids dots, and why relaxing it would break more than it
appears to.

**Rendering a QR records nothing.** A render is not a scan. The scan is recorded when someone actually
follows the encoded URL, which carries a `?qr=1` marker so it can be told apart from an ordinary
click. The marker is stripped before forwarding, so it never reaches the destination.

The alternative heuristic — "no referrer means it was a QR" — is rejected: direct traffic also has no
referrer, so it would misattribute every pasted link.

### Encoder decisions

| Decision         | Choice                               | Why                                                                                                                                                                                  |
| ---------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Versions         | All 40                               | The capacity table is data, not code. Capping versions caps the payload, and the first long UTM'd URL breaks it.                                                                     |
| Error correction | All four levels, default **M**       | Four columns in one table. Level H becomes necessary the moment anyone asks for a centre logo.                                                                                       |
| Encoding mode    | Byte only                            | Slugs are lowercase by schema, so a real payload selects byte mode every time; alphanumeric would be unreachable code.                                                               |
| Masking          | Full penalty evaluation, all 8 masks | A fixed mask is a one-line saving that can produce a symbol scanning fine on a phone and failing on a cheap warehouse scanner — discovered in the field, on print you cannot recall. |
| SVG              | One run-merged `<path>`              | A 45×45 symbol has ~1000 dark modules: separate rects are ~60 KB and 1000 DOM nodes; a merged path is ~12 KB and one node.                                                           |
| PNG              | Rasterised in the browser            | A server-side rasteriser needs a native dependency, which the zero-dependency rule forbids.                                                                                          |

The quiet zone is **painted**, not merely left empty — a transparent QR on a dark page is unscannable.
Output is deterministic (no random ids, no timestamps), so tests
can assert exact strings.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                 | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-LINKS-QR-CODES-001        | `/l/{slug}.svg` returns 200 `image/svg+xml` for a declared link                                                                                                           | ✅     |
| APP-LINKS-QR-CODES-002        | The response is byte-identical across repeated requests and is never stored by a cache (`Cache-Control: no-store`)                                                        | ✅     |
| APP-LINKS-QR-CODES-003        | The SVG encodes the absolute short URL carrying the QR marker                                                                                                             | ✅     |
| APP-LINKS-QR-CODES-004        | Nothing is recorded when the QR image itself is fetched, since a render is not a scan                                                                                     | ✅     |
| APP-LINKS-QR-CODES-005        | Following the encoded URL records `qr_scan`, and the marker does not reach the destination                                                                                | ✅     |
| APP-LINKS-QR-CODES-006        | `/l/{unknown}.svg` returns 404 rather than a QR of a dead link                                                                                                            | ✅     |
| APP-LINKS-QR-CODES-007        | A disabled or expired link's QR endpoint answers 410, consistent with its redirect                                                                                        | ✅     |
| APP-LINKS-QR-CODES-008        | The `.svg` suffix never shadows a link, since no slug can contain a dot                                                                                                   | ✅     |
| API-LINKS-QR-CODES-001        | The SVG carries a painted quiet zone and an accessible `<title>`                                                                                                          | ✅     |
| API-LINKS-QR-CODES-002        | The symbol is emitted as a single merged `<path>`, not one rect per module                                                                                                | ✅     |
| API-LINKS-QR-CODES-003        | The endpoint is public: an anonymous visitor can fetch it                                                                                                                 | ✅     |
| APP-LINKS-QR-CODES-009        | A scan from a visitor sending `Sec-GPC: 1` is forwarded without the marker but not recorded                                                                               | ✅     |
| APP-LINKS-QR-CODES-010        | Under the audience-only profile, a scan stores the slug, the target, the device and the destination without its query string, with one identifier shared by every visitor | ✅     |
| APP-LINKS-QR-CODES-011        | The code encodes the instance's configured origin (`BASE_URL`, else the server's own address) whatever host a request names                                               | ✅     |
| APP-LINKS-QR-CODES-REGRESSION | Fetch, scan, and confirm the scan is attributed separately from a plain click                                                                                             | ✅     |

### The address a code encodes (APP-LINKS-QR-CODES-002, -011)

The code is printed, so it encodes the instance's own address: `BASE_URL`, else the address the
server bound, read by the one helper a form's code uses too ([DEC-1451](../../decisions.md)). It is
served `Cache-Control: no-store`, so the code of a disabled or expired link is never answered from a
cache; that code answers `410`, as the link does. With no `BASE_URL` on a server listening on every
address, no code is drawn (`404`) and the boot prints one warning naming `BASE_URL`.

### Implementation References

- **Encoder**: `src/domain/models/app/links/qr-code-service.ts` — the entry point, with `qr-code-encode.ts`, `qr-code-matrix.ts`, `qr-code-svg.ts` and `qr-code-tables.ts` beside it in the `links` slug
- **Endpoint**: `src/presentation/api/links/routes.ts` — the `/l/:slug.svg` branch
- **Scan attribution**: see [Click events](click-events.md)

### Notes

Encoder _correctness_ — mode selection, version capacity, error-correction blocks, mask penalties — is
verified in co-located unit tests (`src/domain/models/app/links/qr-code-*.test.ts`), not in E2E. An end-to-end
test that decoded a QR would need a decoder dependency, which is exactly what this design avoids. The
unit tests instead assert the published worked example as an exact matrix, re-decode the format
information with a BCH verifier written in the test, and check Reed–Solomon divisibility over random
payloads — each catching a different class of table-transcription error without a second implementation.

**One physical print-and-scan check is manual, once**, on a real phone camera. A symbol can pass every
unit test and still fail a cheap scanner; that is the whole reason the mask penalty is fully evaluated.
