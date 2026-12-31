# Forms — User Stories

> **Feature Area**: Top-level Forms (`app.forms[]`)
> **Persona**: Developer

---

## Overview

Sovrium forms are first-class top-level entities in the app schema. A developer declares forms under `app.forms[]` and they become reachable as standalone HTML pages (at `/forms/{name}` and an optional custom `path`), as page components (via `formRef`), and as automation triggers (via `form: <name>`) — all from a single configuration source. There is no `/forms/{name}/embed` route (DEC-264). Forms work even when an app has zero `pages` configured.

This category replaces the SaaS form builders (Notion Forms, Airtable Forms, Typeform, Tally, Jotform, Google Forms) with a configuration-as-code surface that respects digital sovereignty: submissions land in PostgreSQL and Sovrium-managed buckets, never on a third-party CDN.

The page `type: 'form'` component (see [pages/data-components/data-form.md](../pages/data-components/data-form.md)) stays, with a different job: it works on data already inside an app. The two surfaces meet only through `formRef` on that component. The rule for choosing between them is below.

---

## When to Use Which

> Use a top-level `forms[]` entry when the form **takes something in**: a submission that deserves its own address, a record in the Submissions inbox, protection against spam, an opening window or a cap, its own access rule, a one-question or multi-step layout, or an automation that starts when it is submitted. Use the page `form` component when the form **works on data already inside the app**: editing the record the page shows, posting to an endpoint of your own, or signing someone in or up. To let someone **add a record from inside an app page**, declare the form in `forms[]` and place it on the page with `formRef` — that is the only bridge between the two, and the page `form` never creates a table row on its own.

| You need…                                                            | Use                                        |
| -------------------------------------------------------------------- | ------------------------------------------ |
| A public form with its own URL (contact, sign-up for an event, demo) | `forms[]`                                  |
| Submissions in the console's Submissions inbox                       | `forms[]`                                  |
| Anti-spam, an opening window, a submission cap, form-level access    | `forms[]`                                  |
| One question per screen, or a multi-step layout                      | `forms[]`                                  |
| An automation that starts on submit (`trigger.form`)                 | `forms[]`                                  |
| A "new record" button or dialog inside an app page                   | `forms[]` placed with `formRef`            |
| Editing the record a page shows                                      | page `form` (`dataSource`, `mode: single`) |
| Posting to an endpoint of your own                                   | page `form` (`endpoint`)                   |
| Sign-in, sign-up, password reset                                     | page `form` (`action: { type: auth }`)     |

**Two form surfaces, one job each** ([DEC-264](../../decisions.md), executed in [DEC-273](../../decisions.md)): the page `form`'s own create path — its `crud` create action, `wizard`, conditional fields, file-upload options, `fieldGroups`, create-only success and reset behaviour, and `inlinePrefill` on a form declared in place — is refused at validation, so each of those exists once, in `forms[]`, placed on a page with `formRef`. A submission made through a `formRef` embed writes no submission-ledger row unless the form sets `submitTo.storeSubmission: true` explicitly (a form with `availability.maxSubmissions` keeps writing it, since the cap is counted there).

> **Cross-references**:
>
> - [Form automation trigger](../automations/triggers/form.md) — Reference forms by `name`.
> - [Data Form component (inline)](../pages/data-components/data-form.md) — The `dataSource` mode for forms defined inline in a page.
> - [Buckets](../buckets/) — File upload destinations for form fields.
> - [Tables](../tables/) — Submission persistence target.
> - [Automations](../automations/) — Submission-driven workflows.

---

## Base Stories

| #   | Story                                                 | Summary                                                                                                                                         |
| --- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | [Standalone Forms](./standalone-forms.md)             | Declare `forms[]` at the root with required `name`, `id`, `title`, `submitTo`. Form-only apps work.                                             |
| 2   | [Public Routes](./public-routes.md)                   | Optional `path` makes a form reachable at that path AND at canonical `/forms/{name}`. Path collisions with `pages[]` fail validation.           |
| 3   | [Fields](./fields.md)                                 | Explicit `fields[]` mixing table-bound and standalone field kinds; prefill from URL `$query`; per-field labels/placeholders/help/defaults.      |
| 4   | [Conditional Logic](./conditional-logic.md)           | `visibleWhen`, `requiredWhen`, with AND/OR composition (lifted from `data-form.md` advanced section).                                           |
| 5   | [Multi-Step](./multi-step.md)                         | `layout: multi-step` with `steps[]`, navigation, branching via `goToWhen`, per-step validation.                                                 |
| 6   | [One Question at a Time](./one-question-at-a-time.md) | `layout: one-question` Typeform-style rendering with auto-advance and keyboard navigation.                                                      |
| 7   | [Submission Storage](./submission-storage.md)         | Dual-write semantics: bound table + built-in `form_submissions` ledger; transactional behavior; lifecycle states.                               |
| 8   | [On Success / On Error](./onsuccess-and-onerror.md)   | `onSuccess` modes (successPage, redirect, reset, toast) + `onError` handling; lifted from `data-form.md` and shared with the in-page component. |
| 9   | [File Uploads](./file-uploads.md)                     | Attachment fields backed by `app.buckets`; parity with the in-page form component AC for accept/dropZone/maxFiles.                              |
| 10  | [Embedded in Pages](./embedded-in-pages.md)           | The page-level `type: 'form'` component gains `formRef` to render a top-level form inline; mutually exclusive with legacy `dataSource`.         |

---

## Access, Protection and Answers

| #   | Story                                                   | Summary                                                                                                                                                        |
| --- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 11  | [Access Control](./access-control.md)                   | Per-form `access` reusing `PermissionValueSchema`: public default, `'authenticated'`, or role list. `$user.*` prefill restricted to authenticated forms.       |
| 12  | [Anti-Spam](./anti-spam.md)                             | Honeypot, per-IP and per-form rate limits with hashed-IP storage. No CAPTCHA layer.                                                                            |
| 13  | [Availability](./availability.md)                       | `opensAt` / `closesAt` (ISO 8601) and `maxSubmissions` cap with atomic enforcement; configurable closed-page UI.                                               |
| 15  | [Analytics and Responses](./analytics-and-responses.md) | Admin surface at `/admin/forms` (per docs/vision/VISION.md): list, filter, export (CSV/JSON/Excel), per-form analytics, drop-off-by-step for multi-step forms. |

---

## Further Stories

| #   | Story                                                             | Summary                                                                                                                           |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 16  | [Save and Resume](./save-and-resume.md)                           | `saveAndResume: { enabled, expiresIn }` — a draft behind a single-use hashed token, resumed from a mailed link.                   |
| 17  | [Edit After Submit](./edit-after-submit.md)                       | `editAfterSubmit: { window }` — a private edit link that updates the same submission, audited, `404` past the window.             |
| 18  | [Calculation Fields](./calculation-fields.md)                     | `kind: calculation` — one `{{...}}` template expression over sibling fields, recomputed and enforced by the server.               |
| 19  | [Field Option Subset](./fields-option-subset.md)                  | `options` on a select-column table field — the form offers, and accepts, only the column values it lists.                         |
| 20  | [Question in an Email](./question-in-email.md)                    | `emailQuestion: { enabled }` — the first question drawn inside an email; a click opens the form with the answer kept.             |
| 21  | [Question References](./question-references.md)                   | `kind: question-ref` — a question declared in one form, placed in others; expanded and checked when the config is read.           |
| 22  | [Progress and Question Numbers](./progress-and-numbering.md)      | `display.progress`, `display.timeToComplete`, `display.questionNumbers` — a percentage and a bar, a duration, numbered questions. |
| 23  | [Country Gates and Role Expiry](./access-countries-and-expiry.md) | `access.countries`, `access.expires` — a visitor admitted or refused by her country, a role's access ended on a date.             |
| 24  | [Quizzes](./quizzes.md)                                           | `quiz` — an answer key with points or outcomes, a score the server computes, endings by score, a released result, a locked mode.  |
| 25  | [Repeating Groups and Limited Options](./repeating-groups.md)     | `kind: repeat` and an option's `limit` — several rows written as child records in one submission, options that sell out.          |
| 26  | [Assigning a Form to People](./assignments.md)                    | A recipe with no new key: an assignments table, a form gated by role, a step stamping the submitter's row, a follow-up page.      |
| 27  | [Marking Optional Fields](./optional-mark.md)                     | `display.requiredMark: optional` — « Optional » after each optional field's label instead of `*` and a legend.                    |

Payment fields, a CAPTCHA layer and a moderation queue are **not planned**.

---

## Design Decisions

These decisions shape every story below:

1. **Trigger contract**. A trigger references a form as `form: <name>`, against `app.forms[].name`, never by its path or its `id`.
2. **Identifier strategy**. Every form has BOTH a numeric `id` (positive int) and a kebab-case `name` (unique, URL-safe). All cross-references (`formRef`, `form: <name>` trigger) use `name`.
3. **Path collisions fail validation**. When a `forms[].path` and a `pages[].path` resolve to the same URL, the schema validator fails with an error naming both definitions.
4. **Multi-step and one-question are layouts of every form**, for full Typeform/Tally layout parity.
5. **`storeSubmission` is read by surface**. Omitted, every submission made on the form's own route lands in the built-in `form_submissions` ledger (in an internal `app` Postgres schema, mirroring `auth.*`), and a submission made through a `formRef` embed on an app page does not — it is an in-app edit, not an intake. `true` stores on both, `false` on neither; a form with `availability.maxSubmissions` stores everywhere.
6. **One job per surface**. `forms[]` takes things in; the page `form` works on data inside an app; `formRef` is the only bridge. See [When to Use Which](#when-to-use-which) and DEC-264.

---

## Coverage Summary

The criteria and their state are in each story. Counts below are its criteria, regression rows left out; ✅ means every one of them is built and tested.

| Story                            | Criteria | Status                        |
| -------------------------------- | -------: | ----------------------------- |
| US-FORMS-STANDALONE-FORMS        |       15 | ✅                            |
| US-FORMS-PUBLIC-ROUTES           |       18 | ✅                            |
| US-FORMS-FIELDS                  |       50 | ✅                            |
| US-FORMS-CONDITIONAL-LOGIC       |       48 | ✅                            |
| US-FORMS-MULTI-STEP              |       35 | ✅                            |
| US-FORMS-ONE-QUESTION-AT-A-TIME  |       13 | ✅                            |
| US-FORMS-SUBMISSION-STORAGE      |       32 | ✅                            |
| US-FORMS-ONSUCCESS-AND-ONERROR   |       47 | ✅                            |
| US-FORMS-FILE-UPLOADS            |       50 | 49 ✅, 1 ⏳ (`APP-FORMS-639`) |
| US-FORMS-EMBEDDED-IN-PAGES       |       42 | ✅                            |
| US-FORMS-ACCESS-CONTROL          |       46 | ✅                            |
| US-FORMS-ANTI-SPAM               |       12 | ✅                            |
| US-FORMS-AVAILABILITY            |       32 | ✅                            |
| US-FORMS-ANALYTICS-AND-RESPONSES |       40 | ✅                            |
