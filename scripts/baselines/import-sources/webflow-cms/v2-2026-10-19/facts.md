# Webflow CMS facts for `sovrium import`, pinned at Data API v2

Retrieved 2026-10-19.

Primary sources: the Data API v2 reference served as Markdown by `developers.webflow.com`
(append `.md` to a page URL; base `https://developers.webflow.com/data/v2.0.0/reference/`) and
the Webflow Help Center through its public JSON API (`https://help.webflow.com/api/v2/help_center/en-us/articles/<id>.json`;
the HTML pages answer 403 to a plain fetch). The pages programme already pinned the CSV and
code-export facts: they are linked as "pages facts row X" to
[`../../../design-system-adapters/webflow/2.2.2/facts.md`](../../../design-system-adapters/webflow/2.2.2/facts.md),
never re-stated.

## a. Endpoints and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Base URL `https://api.webflow.com`; every call sends `Authorization: Bearer <token>`; no other header is required | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/list.md ("Authentication"); https://developers.webflow.com/data/v2.0.0/reference/rate-limits (cURL example) |
| a2 | The token is a site token (created in the site's settings) or an OAuth Data Client app token; reading needs scope `cms:read` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/list.md ("Required scope `cms:read`"); https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks.md (site token or Data Client App) |
| a3 | `GET /v2/sites/{site_id}/collections` returns `{collections: [{id, displayName, singularName, slug, createdOn, lastUpdated}]}`, unpaginated, WITHOUT fields | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/list.md; `samples/list-collections-site.synthetic.json` |
| a4 | `GET /v2/collections/{collection_id}` returns `{id, displayName, singularName, slug, createdOn, lastUpdated, fields: [...], fieldGroups: [...]}`; each field is `{id, isRequired, type, displayName, isEditable, slug, helpText, validations}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/get.md; `samples/get-collection-guide-entries.synthetic.json` |
| a5 | `GET /v2/collections/{collection_id}/items` lists STAGED items (drafts included); `GET /v2/collections/{collection_id}/items/live` lists only published ones. The import reads the staged list | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md; https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/live-items/list-items-live.md |
| a6 | An item is `{id, lastPublished, lastUpdated, createdOn, fieldData: {<field slug>: value}, cmsLocaleId, isArchived, isDraft}`: values are keyed by field SLUG, not display name | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md (example); `samples/list-items.synthetic.json` |
| a7 | Items are per locale: `cmsLocaleId` selects a CMS locale (comma-separated for several); without it the primary locale is returned | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md (query `cmsLocaleId`) |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Items are offset-paginated: query `offset` and `limit`, `limit` max 100; response `pagination: {limit, offset, total}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md ("Maximum number of records to be returned (max limit: 100)") |
| b2 | The default `limit` when none is sent | UNVERIFIED | the parameter description states no default; the doc's own example response shows `"limit": 25`, which is not a statement. The fetcher always sends `limit=100`; https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md |

## c. Field types and values

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | API field `type` enum: Color, DateTime, Email, ExtFileRef, File, Image, Link, MultiImage, MultiReference, Number, Option, Phone, PlainText, Reference, RichText, Switch, VideoLink | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/get.md (`type` allowed values) |
| c2 | The plan's "Video" is spelled `VideoLink` in the API (a URL string to YouTube or Vimeo); `ExtFileRef` exists in the enum but is not described on the field-types page | VERIFIED | c1; https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values ("VideoLink") |
| c3 | A read-only `User` type exists for created-by / updated-by values (`"Person_<id>"`), though absent from the Get Collection enum | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values ("User") |
| c4 | Value shapes: PlainText, RichText (HTML), Link, Email, Phone, Color, VideoLink are strings; Number a number; Switch a boolean; DateTime an ISO 8601 string; Image and File `{fileId, url, alt}`; MultiImage an array of those | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values |
| c5 | Reference is one item id string; MultiReference an array of item id strings; the target collection is `validations.collectionId` on the field | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values; `samples/get-collection-guide-entries.synthetic.json` (`related-entry`, `mentioned-in-entries`) |
| c6 | Option values are option ids; the option names are in the field's `validations.options: [{name, id}]` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values ("Write an option value"); `samples/get-collection-guide-entries.synthetic.json` (`item-type`) |
| c7 | Number fields may carry `validations: {format, allowNegative, allowZero, minValue, maxValue}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collections/get.md; `samples/get-collection-guide-entries.synthetic.json` (`importance-level`) |
| c8 | Rich Text values may contain `<wf-component>` markup for component instances | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/cms/collection-items/staged-items/list-items.md (first paragraph) |
| c9 | The field vocabulary named in the Help Center matches (plain text, rich text, image, multi-image, video, link, email, phone, number, date/time, switch, color, option, file, reference, multi-reference) | VERIFIED | pages facts row f2 (`../../../design-system-adapters/webflow/2.2.2/facts.md`) |

## d. Assets

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | CMS image and file URLs returned by the CMS API live on `cdn.prod.website-files.com` | UNVERIFIED | the field-types page elides the host (`https://.../image.jpg`); the Assets API example uses `https://s3.amazonaws.com/webflow-prod-assets/...` (https://developers.webflow.com/data/v2.0.0/reference/assets/assets/list.md); `cdn.prod.website-files.com` is OBSERVED on Webflow's own published CSS (pages facts row c5, read and not kept). The fake server accepts both hosts |
| d2 | Asset URLs do not expire on a timer: the Help Center names deleting the source site as what breaks them | VERIFIED | https://help.webflow.com/api/v2/help_center/en-us/articles/33961290794771.json ("Image and file field URLs point back to the site you exported the Collection from. If you delete that site, those assets and links break"), updated 2026-08-18. The fetcher still downloads them, since the site may be deleted after migration |

## e. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Requests per minute by site plan: Starter and Basic 60; CMS, eCommerce and Business 120; Enterprise custom. Applied per API key | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/rate-limits |
| e2 | Over the limit: HTTP 429 with a `Retry-After` header ("typically … 60 seconds"); body `{"message": "Too Many Requests", "code": "too_many_requests", "externalReference": null, "details": []}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/rate-limits; `samples/error-429.synthetic.json` |
| e3 | Every response carries `X-RateLimit-Remaining` and `X-RateLimit-Limit` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/rate-limits ("Tracking your API usage") |
| e4 | A lockout beyond the `Retry-After` wait | UNVERIFIED | the page describes none; nothing found; https://developers.webflow.com/data/v2.0.0/reference/rate-limits |

## f. Collection CSV (offline fallback)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Each Collection exports as its own CSV from the CMS panel ("Export"), including archived items, for the CURRENT locale view only | VERIFIED | pages facts row f1; https://help.webflow.com/api/v2/help_center/en-us/articles/33961290794771.json ("including archived items"; "the CSV file only includes items from the current locale view") |
| f2 | The CSV carries an "Item ID" column (used to match items on re-import) | VERIFIED | https://help.webflow.com/api/v2/help_center/en-us/articles/33961290794771.json ("Regular CMS items are matched using the 'Item ID' field included in a CSV export") |
| f3 | The other system columns (Collection ID, Locale ID, Archived, Draft, Created On, Updated On, Published On) and their date format | UNVERIFIED | not stated in any article read; `samples/collection-export.synthetic.csv` guesses them and must be replaced by a real export |
| f4 | Field content exports as plain text or URLs; rich text as HTML; images and files as Webflow-hosted URLs; Reference as plain text; MultiReference as a COMMA-separated list (while CSV import expects SEMICOLONS) | VERIFIED | https://help.webflow.com/api/v2/help_center/en-us/articles/33961290794771.json ("How Collection fields are exported"; import table "separated by semicolons") |
| f5 | Whether a Reference cell holds the target's slug or its name | UNVERIFIED | the export section says "plain text"; the import section matches references by slug. The adapter resolves by slug first, then by name, and reports misses; https://help.webflow.com/api/v2/help_center/en-us/articles/33961290794771.json |
| f6 | The CSV header does not encode field types | UNVERIFIED | pages facts row f4 (no source says it does); with the API available, types come from `GET /v2/collections/{id}`; pages facts (`../../../design-system-adapters/webflow/2.2.2/facts.md`) |
| f7 | Reference and MultiReference do not survive a CSV round trip into Webflow (re-linked by hand) | VERIFIED | pages facts row f3; pages facts (`../../../design-system-adapters/webflow/2.2.2/facts.md`); https://help.webflow.com/api/v2/help_center/en-us/articles/33961342531859.json |
| f8 | The code-export ZIP holds no CMS content | VERIFIED | pages facts rows c3 and f5; pages facts (`../../../design-system-adapters/webflow/2.2.2/facts.md`) |

## g. Plan matrix rows marked ⚠

None of the Webflow CMS matrix row is marked ⚠. Its claims are checked anyway:

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Data API v2 collections + items at 60–120 req/min | VERIFIED | a3, a4, a5, e1; https://developers.webflow.com/data/v2.0.0/reference/cms/collections/list.md; https://developers.webflow.com/data/v2.0.0/reference/rate-limits |
| g2 | Reference and MultiReference become relationships (ids from the API, slugs from the CSV) | VERIFIED | c5, f4; https://developers.webflow.com/data/v2.0.0/reference/field-types-item-values |
| g3 | The code-export ZIP holds no CMS data | VERIFIED | f8; pages facts (`../../../design-system-adapters/webflow/2.2.2/facts.md`) |

## h. What the fake vendor server reproduces

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | For the pinned site `580e63e98c9a982ac9b8b741` the fake lists two collections and serves each under its own id: Guide Entries (`7f15043107e2fc95644e93807ee25dd6`), whose Reference and MultiReference fields name Encyclopedia Entries (`8a26154218f3fd06755f04918ff36ee7`) in `validations.collectionId`, and Encyclopedia Entries itself; every reference value is an Encyclopedia Entries item id | VERIFIED | `samples/list-collections-site.synthetic.json`, `samples/get-collection-guide-entries.synthetic.json`, `samples/get-collection-encyclopedia.synthetic.json`, `samples/list-items-guide-entries.synthetic.json`, `samples/list-items-encyclopedia.synthetic.json` ; reference validation shape: https://developers.webflow.com/data/v2.0.0/reference/cms/collections/get-collection-details |
| h2 | Any other site or collection id still falls back to the same site list, to Guide Entries, and to `samples/list-items.synthetic.json` | VERIFIED | `samples/list-collections-site.synthetic.json`, `samples/get-collection-guide-entries.synthetic.json`, `samples/list-items.synthetic.json` and the manifest's `fake.routes` |

## Verdict for the plan

- **Feasible as planned; the API is the primary input.** List collections, get each one's
  fields, page its staged items at `limit=100` until `offset + limit >= total`, and honour
  `Retry-After` on a 429 (60 req/min on the cheapest plans: a 10 000-item site is ~2 minutes).
  Types, option names and reference targets come from the collection schema (c1–c7).
- **Locales**: import the primary locale in v1 and report the others (a7); per-locale items
  are a later step.
- **CSV is a degraded fallback**: no types (f6), references as text (f4, f5), unknown system
  columns (f3). Keep it, but infer types and say so in the report; replace the synthetic CSV
  with a real export before writing its parser.
- **Download every asset during fetch** (d2): URLs survive only as long as the source site.
