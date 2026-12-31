# Analytics and Responses

> **Feature Area**: Forms — Admin "Forms Responses" surface (per docs/vision/VISION.md)
> **Schema**: `src/domain/models/app/forms/analytics.ts`
> **API**: `src/domain/models/api/forms/submissions.ts`

## US-FORMS-ANALYTICS-AND-RESPONSES: Admin Submission Inspection, Export, and Drop-Off Analytics

**As a** business administrator,
**I want to** view, filter, search, and export all form submissions across all forms in the app, see per-form completion-rate and drop-off-by-step analytics, and moderate suspicious submissions —
**so that** I have a single canonical surface for everything that happened on every form (replacing the per-platform admin UIs of Notion/Airtable/Typeform/Tally/Jotform/Google Forms) and so that docs/vision/VISION.md's "Forms Responses" Admin Space commitment is delivered.

### Overview

The Forms Responses admin surface is a built-in admin route at `/admin/forms` and `/admin/forms/{name}/submissions`. It reads exclusively from the built-in `form_submissions` ledger (defined in [submission-storage.md](./submission-storage.md)) — the ledger is the single source of truth for every submission, regardless of where the submission also went (bound table, automation, or both).

The surface provides four capabilities:

1. **Submissions list** — paginated, filterable list of submissions for a single form. Filters: `status` (received/processing/done/failed/spam), date range, submitter (user id when authenticated, hashed IP when anonymous), arbitrary field-value match. Default sort: newest first.
2. **Submission detail** — full ledger row with the raw submission payload, file metadata for attachment fields, automation invocation result, linked-record reference, status timeline.
3. **Export** — CSV, JSON, or Excel export of submissions matching the current filter set. Exports run as background jobs for large result sets and surface a download URL when complete.
4. **Analytics** — per-form aggregates: total count, completion rate (started vs submitted, requires multi-step instrumentation), drop-off by step (where users abandon), per-day submission counts. Read-only, computed from the ledger.

Admin access is gated by the existing platform RBAC: only users with the `admin` role reach this surface. Field-level permissions are honored — if a form field is marked admin-readable-only via `fields[].permissions`, the value is rendered for admins and redacted in exports for non-admins.

The surface is read-only: submissions caught by the anti-spam controls are listed as `spam`, and there is no moderation queue.

### Configuration

The admin surface itself requires zero configuration — it auto-discovers all forms in `app.forms[]`. To enable per-form analytics opt-out (e.g. for a form that handles PHI/PCI data and shouldn't be aggregated), set:

```yaml
forms:
  - id: 1
    name: medical-intake
    submitTo: { table: medical_records }
    analytics:
      enabled: false # opt out of aggregate counts; ledger row still recorded
```

Default behavior (no `analytics` block) — full analytics enabled:

```yaml
forms:
  - id: 2
    name: contact
    submitTo: { table: leads }
    # analytics: enabled by default
```

Analytics integration with `app.analytics` (the cross-domain unified events table per [DEC-019](../../decisions.md)):

```yaml
analytics: true

forms:
  - id: 3
    name: nps-survey
    submitTo: { table: nps_responses }
    # automatically emits event_type: 'form_submission' to system.analytics_events on submit
```

Field-level read redaction (APP-FORMS-126) — mark a sensitive column
admin-read-only so its value is revealed in admin exports but redacted for
other roles. `permissions.read` reuses `PermissionValueSchema`
(`'all' | 'authenticated' | string[]`); when the requesting role is absent from
the allowlist the CSV column header is retained but the value is blanked:

```yaml
forms:
  - id: 4
    name: application
    title: Application
    submitTo: { table: applications }
    fields:
      - { kind: table-field, column: name, required: true }
      - kind: table-field
        column: ssn
        permissions:
          read: [admin] # only admins see the raw value in the export
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                             | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-118                     | `GET /admin/forms` returns a list of all forms in `app.forms[]` with per-form aggregates: total submissions, completion rate, last submission timestamp; the page requires the `admin` role (404 otherwise, S1 anti-enumeration)                                                                                      | ✅     |
| APP-FORMS-119                     | `GET /admin/forms/{name}/submissions` returns paginated submissions for the named form with default sort: newest first; pagination uses cursor-based pagination (`?cursor=<opaque>`); page size 50 (configurable up to 200)                                                                                           | ✅     |
| APP-FORMS-120                     | A list filter on `status` returns only the matching subset: `status=received` yields its 3 rows and non-matching rows are excluded (the date-range, submitter and field-value filters are not asserted)                                                                                                               | ✅     |
| APP-FORMS-121                     | The submission detail endpoint returns the canonical submission with its metadata; the raw body is revealed only behind the `_admin` opt-in envelope                                                                                                                                                                  | ✅     |
| APP-FORMS-122                     | `GET /admin/forms/{name}/submissions/export?format=csv` (also `json`, `xlsx`) returns matching submissions in the requested format; for >1000 rows, returns 202 with a job id and a polling URL `/admin/jobs/{id}` that returns 200 with download URL when ready                                                      | ✅     |
| APP-FORMS-123                     | `GET /admin/forms/{name}/analytics` returns per-form aggregate object: `{ totalCount, completionRate, dropOffByStep: [...], submissionsPerDay: [...], averageCompletionTime, attachmentCount }`. Time window defaults to last 30 days; configurable via `?window=`                                                    | ✅     |
| APP-FORMS-124                     | `dropOffByStep` is computed only for forms with `layout: multi-step`; for `layout: single-page` and `layout: one-question` it is `null`. The computation reads step-progress events from the ledger's `step_history` JSONB column                                                                                     | ✅     |
| APP-FORMS-125                     | A form with `analytics.enabled: false` is excluded from aggregate analytics (no `dropOffByStep`, no `submissionsPerDay`); per-submission inspection still works (admin still sees individual rows). The opt-out is documented in the surface as a banner                                                              | ✅     |
| APP-FORMS-126                     | Field-level `permissions` on form fields are honored in admin export: a field marked `permissions.read: ['admin']` is included for admins; the same field for a `forms:moderate` role (Phase 3) without `read` is redacted as `[redacted]` in the export                                                              | ✅     |
| APP-FORMS-127                     | When `app.analytics.enabled` is true, every successful submission emits an `event_type: 'form_submission'` row to the unified `system.analytics_events` table with `properties: { formName, formId, submissionId, completionTimeMs, stepCount }`                                                                      | ✅     |
| APP-FORMS-388                     | Under the audience-only analytics profile, a submission event names the form and carries no submission id and one identifier shared by every submitter                                                                                                                                                                | ✅     |
| APP-FORMS-389                     | A submission sent with `Sec-GPC: 1` or `DNT: 1` is saved and records no analytics event, on every app                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-178                     | Admin export reveals a field whose `permissions.read` allowlist does not name admin; the admin override applies to CSV redaction as it does to every other read path                                                                                                                                                  | ✅     |
| APP-FORMS-179                     | An export matching ZERO rows still returns the header row: an empty TABLE, not an empty FILE                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-180                     | Every CSV export carries a `Content-Disposition` attachment filename naming the form, so the browser saves it rather than rendering it in the tab and the operator can find it again                                                                                                                                  | ✅     |
| APP-FORMS-EXPORT-SHAPE-REGRESSION | An operator exports an empty inbox and a populated one, and both save as named CSV files with a header row                                                                                                                                                                                                            | [ ]    |
| APP-FORMS-ANALYTICS-REGRESSION-2  | Admin exports every field, including one whose allowlist omits admin                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-TRACKING-001            | A form with `analytics.trackers` draws the consent banner and loads nothing from a provider until its purpose is accepted; accepting loads Google Analytics and the Meta Pixel with the declared ids, and refusing loads none                                                                                         | ✅     |
| APP-FORMS-TRACKING-002            | An accepted submission tells each accepted tracker once: `generate_lead` with the form's name, Meta's `Lead` and the Ads conversion to its label; a refused submission tells none, and no event carries an answer                                                                                                     | ✅     |
| APP-FORMS-TRACKING-003            | A tracker naming a consent purpose the app does not declare, or on an app with no `consent`, is refused when the config is read, naming the form, the provider and the purpose, while the same tracker naming a declared purpose validates                                                                            | ✅     |
| APP-FORMS-TRACKING-004            | The trackers run on the form's own page once accepted, but not at `?embed=true`, where no banner is drawn either, nor on the form's closed page                                                                                                                                                                       | ✅     |
| APP-FORMS-TRACKING-005            | With Global Privacy Control on, no tracker loads even after the purpose is accepted; the form page's security policy names the declared providers' hosts, and a form without trackers keeps its policy without them                                                                                                   | ✅     |
| APP-FORMS-TRACKING-006            | `analytics.trackers` beside `editAfterSubmit` or `saveAndResume.enabled` is refused when the config is read, naming the form and the other key, while the same trackers without them validate                                                                                                                         | ✅     |
| APP-FORMS-TRACKING-007            | A page placing a tracked form with `formRef` draws neither its trackers nor a banner for them and keeps its address, query included, after consent; on the form's own page the query leaves the address before a provider loads, except `lang`, and the form still reads its prefill                                  | ✅     |
| APP-FORMS-TRACKING-008            | A `google-tag-manager` tracker is refused when the config is read, naming the form and the provider; the Meta Pixel is told to configure nothing on its own (`autoConfig` false) before it starts                                                                                                                     | ✅     |
| APP-FORMS-TRACKING-009            | A tracked form's security policy names the providers in `script-src` and `connect-src` and sets no `img-src`, so a picture the form draws from another site still loads                                                                                                                                               | ✅     |
| APP-FORMS-RESULTS-001             | After sending a form whose `results.audience` admits her, a respondent finds « See the results » on the confirmation, clicks it and reads each question named: the count and share of every choice, the average of a rating, and the words used in text answers                                                       | ✅     |
| APP-FORMS-RESULTS-002             | A text question's summary lists only words used in at least two answers, counted once per answer, letter case folded, without the page language's stop words; one answer's own words never appear, and `latest: 2` adds the two newest answers as written                                                             | ✅     |
| APP-FORMS-RESULTS-003             | Until the form holds `minAnswers` accepted answers the page shows how many are still awaited and no figure; a deleted submission stops counting at the next request                                                                                                                                                   | ✅     |
| APP-FORMS-RESULTS-004             | A form without `results`, a draft form, and a reader `audience` does not admit receive at `/forms/<name>/results` and under the form's `path` exactly what an unknown form returns; an admitted reader is served `private, no-store`                                                                                  | ✅     |
| APP-FORMS-RESULTS-005             | A form's own gate applies before `audience`: behind a shared password the results address answers what the form's address answers until the password is typed                                                                                                                                                         | ✅     |
| APP-FORMS-RESULTS-006             | `results` naming a question the form does not have, an email, URL, phone, address, file, signature, matrix, ranking or calculation question, a write-only column, a field its audience may not read, or `latest` on a question that is not text, is refused when the config is read, naming the form and the question | ✅     |
| APP-FORMS-RESULTS-007             | Option labels and answer words are shown as text, markup creating no element, and a form's trackers load nothing on its results page even once consent is given                                                                                                                                                       | ✅     |
| APP-FORMS-RESULTS-008             | On a French page the summary reads « Voir les résultats », « Moyenne : 4,2 » and « 5 réponses », each row carries its count and share as text for a screen reader, and at 320 pixels nothing scrolls sideways                                                                                                         | ✅     |
| APP-FORMS-RESULTS-009             | `results` naming a column masked by `dataProtection` for any reader its `audience` admits is refused when the config is read, naming the form, the question and the mask; the same column without a mask boots                                                                                                        | ✅     |
| APP-FORMS-RESULTS-010             | On a form whose table has a row-level read rule, `latest` on any question, and any question for an audience whose readers do not all read every row, is refused when the config is read, naming the form and the rule; an audience of administrators boots                                                            | ✅     |
| APP-FORMS-RESULTS-011             | An administrators' summary of a form whose table is read row by row counts every answer, the rows a member could not read included                                                                                                                                                                                    | ✅     |
| APP-FORMS-RESULTS-012             | A second reading of a summary while the answers are unchanged reads no stored answer, as the operator's row count shows, and an answer accepted between two readings counts at the next one                                                                                                                           | ✅     |
| APP-FORMS-RESULTS-013             | The results page under a form's own `path` counts against the per-address request limit, as the form's `/forms/<name>/results` address does                                                                                                                                                                           | ✅     |
| APP-FORMS-RESULTS-014             | A question answered fewer than `minAnswers` times shows how many answers it still awaits and no figure, while the questions answered often enough show theirs                                                                                                                                                         | ✅     |
| APP-FORMS-RESULTS-015             | A word longer than 40 characters is never listed, and an answer listed by `latest` is cut at 2,000 characters                                                                                                                                                                                                         | ✅     |
| APP-FORMS-RESULTS-016             | A choice question offering Other shows one more row counting its typed answers, so the shares of its rows add up to the whole                                                                                                                                                                                         | ✅     |

### Validation Errors (illustrative messages)

- `forms[0] "medical-intake" analytics.enabled: must be a boolean`
- `GET /admin/forms/unknown-form: 404 — form "unknown-form" does not exist in app.forms[]`

### Implementation References

- **Schema**: `src/domain/models/app/forms/analytics.ts` — `FormAnalyticsSchema` with `enabled` opt-out
- **API**: `src/domain/models/api/forms/submissions.ts` — list/detail/export response shapes
- **Cross-domain**: [DEC-019](../../decisions.md) — unified `system.analytics_events` table that form submissions feed
- **Related**: [submission-storage.md](./submission-storage.md) — ledger schema that this surface reads
- **Related**: [anti-spam.md](./anti-spam.md) — spam-flagged submissions appear with `status: spam` in the list
- **Related**: docs/vision/VISION.md "Forms Responses" Admin Space
- **Schema**: `src/domain/models/app/forms/results.ts` — `FormResultsSchema` (`forms[].results`), the summary respondents may read

### Tracking Pixels Under Consent (TRACKING-001 to TRACKING-009)

A marketing team measures which campaigns bring sign-ups with its own analytics and ad pixels. `analytics.trackers` names them from a closed list, each by its id and each held behind a purpose the app's `consent` declares:

```yaml
consent:
  purposes:
    - { id: marketing, label: Marketing, description: Measure which campaigns bring requests }
  policyHref: /privacy
forms:
  - id: 8
    name: demo-request
    title: Request a demo
    submitTo: { table: demo_requests }
    analytics:
      trackers:
        - { provider: google-analytics, id: G-XXXXXXXXXX, consent: marketing }
        - { provider: meta-pixel, id: '000000000000000', consent: marketing }
        - {
            provider: google-ads,
            id: AW-0000000000,
            conversionLabel: abcDEF123,
            consent: marketing,
          }
    fields:
      - { kind: table-field, column: work_email }
```

- **Nothing loads before consent**, not even a DNS lookup, and refusing loads nothing. The form page draws the app's consent banner, and a choice already made on the site counts.
- **A tracker learns of the visit and of an accepted submission, nothing else**: the engine sends no answer, no address and no record id, and tells the Meta Pixel to configure nothing on its own. Two account settings no page can switch off must stay off: Meta's automatic advanced matching and Google's automatic detection of user-provided data.
- **On the form's own page only**: its address, its `path` and each language. A page placing the form with `formRef` draws none of its trackers; a page measures itself with its own `meta.analytics`.
- **Never beside a token**: trackers are refused on a form with `editAfterSubmit` or `saveAndResume`, whose links carry a key to someone's answers.
- **The query leaves the address** before a provider loads, except `lang`. The form keeps what it read, but a reload or a copied address after consent opens it without its prefill.
- **Google Tag Manager is not offered**: a container runs code written elsewhere, so it belongs on a page's `meta.analytics`.
- **Withdrawing consent** stops the trackers from the next page load; scripts already running finish the page.
- **Global Privacy Control and Do Not Track stop the trackers** even after acceptance.
- **Not in a frame**: at `?embed=true` and in the launcher the host page is another party; it fires its own conversion on `sovrium:form-submitted`.
- The ids are checked against each provider's pattern, so nothing but an id reaches the page; a free script belongs on a page's `meta.analytics`. The page's security policy names the providers for scripts and connections only, so the form's own pictures from other sites still load.

### A Results Summary Respondents May Read (RESULTS-001 to RESULTS-008)

A workshop asks its participants what they thought and shows them, once they have answered, what everyone said. `results` publishes a summary of chosen questions at the form's `/results` address ([DEC-1460](../../decisions.md)):

```yaml
forms:
  - id: 6
    name: workshop-feedback
    title: How was the workshop?
    access: { require: all }
    submitTo: { table: feedback }
    results:
      audience: all
      minAnswers: 5
      questions:
        - { name: favourite_session }
        - { name: overall }
        - { name: comments, latest: 3 }
```

- **What each question shows**: a choice question the count and share of each choice, and the number of answers; a number, rating or scale question its average to one decimal and, for a rating or a scale, how many chose each mark; a text question the words used in at least two answers, sized by how many answers use them, the 30 most used, counted once per answer, letter case folded, without the page language's common words. A word only one answer uses is never shown, so a sentence cannot be read back from the summary. `latest: n` (1 to 20) also lists a text question's `n` newest answers as written: opt in only for answers meant to be read by the audience.
- **What counts**: the form's accepted answers as they stand now, an edited answer once with its new value, a deleted one not at all; drafts, partial answers, refused posts and a hidden question's absent answer do not count. Nothing new is stored: the summary is computed when it is read, so an erased submission leaves it at once.
- **A threshold first**: until `minAnswers` accepted answers (5 by default, 1 to 1000) the page says how many are still awaited and shows no figure.
- **Who reads it**: the form's own gate first (sign-in, shared password, email domains, countries, role expiry), then `audience` (`all`, `authenticated` or roles). Anyone else, and everyone when the form has no `results` or is a draft, gets exactly what an unknown form returns. The confirmation links to the summary for a respondent the audience admits.
- **Never cached, never tracked**: the page is served `private, no-store`, draws no tracker and no consent banner, and is not offered at `?embed=true` or through `formRef`.
- **Refused when the config is read**: a question the form does not have; an email, URL, phone, address, file, signature, matrix, ranking or calculation question; a write-only column; a field whose `permissions.read` the audience does not meet; `latest` on a question that is not text.

#### The table's rules, a bounded cost, and finer figures (RESULTS-009 to RESULTS-016)

[DEC-1469](../../decisions.md) points 1 to 8.

- **The table's rules hold**: the summary is computed from the stored answers, outside the records API, so a question on a column masked for any reader the audience admits is refused when the config is read, and on a form whose table is read row by row so is `latest` on any question, and any question for an audience whose readers do not all read every row (RESULTS-009, -010). An administrators' summary counts every row (RESULTS-011).
- **One computation per unchanged set of answers**: the summary is kept per form and page language and reused while the form's accepted answers are unchanged; an answer accepted, edited, deleted or erased shows at the next request (RESULTS-012). The words of a text question are counted over at most 200,000 characters of its answers, newest first.
- **The per-address limit covers every address of the page**, `<path>/results` included (RESULTS-013).
- **Each question waits for its own `minAnswers`** (RESULTS-014); a word longer than 40 characters is never listed and a `latest` answer is cut at 2,000 characters (RESULTS-015); a question offering Other shows a row counting the typed answers (RESULTS-016).

**Unit contracts** (no E2E road reaches them):

- a summary of 10,000 answers of 2,000 characters for three text questions is computed within one second; a second request with the answers unchanged reads no stored answer; at most one summary is kept per form and language;
- the per-address limit is mounted on `<path>` and `<path>/*` for every form with a `path`;
- the words of one question are counted over at most 200,000 characters.
