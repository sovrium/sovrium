# Availability

> **Feature Area**: Forms — Scheduled open/close windows and submission caps
> **Schema**: `src/domain/models/app/forms/availability.ts`

## US-FORMS-AVAILABILITY: Schedule Form Open/Close and Cap Total Submissions

**As a** developer,
**I want to** declare an `availability` block per form with `opensAt`, `closesAt` (ISO 8601), and `maxSubmissions` (positive integer) —
**so that** I can run time-bounded campaigns (event registration, application windows, limited beta sign-ups) without writing imperative scheduling code or polluting the form's automation logic with capacity checks.

### Overview

A form's `availability` defines when it accepts submissions and how many in total. The schema validates the values at config-load (e.g. `opensAt < closesAt` if both set), and the runtime enforces them at submission time:

- Before `opensAt`: `GET /forms/{name}` renders a configurable "not yet open" page; `POST /api/forms/{name}/submissions` returns HTTP 403 with `{ error: 'form not yet open', opensAt }`.
- After `closesAt`: same pattern, with `'form closed'` and `closedAt`.
- After `maxSubmissions` count is reached: same pattern, with `'submission limit reached'`. The count is enforced atomically — concurrent submissions that race past the cap are rejected with the same 403.

The closed-page rendering reuses the form's `onError` page-shape (covered in [onsuccess-and-onerror.md](./onsuccess-and-onerror.md)) so developers don't author a separate template; a default closed page is rendered when `availability.closedPage` is omitted.

Counts toward `maxSubmissions` are scoped to non-spam, non-failed submissions only. A submission filtered out by the honeypot or rate limiter (per [anti-spam.md](./anti-spam.md)) does NOT consume a slot. A submission whose automation invocation later fails counts as one (the submission itself succeeded).

### Configuration

A time-bounded application form:

```yaml
forms:
  - id: 1
    name: hackathon-2026
    title: Hackathon 2026 Application
    submitTo: { table: hackathon_applications }
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: project_idea, required: true }
    availability:
      opensAt: '2026-05-01T00:00:00Z'
      closesAt: '2026-05-31T23:59:59Z'
      maxSubmissions: 200
```

A capped beta sign-up with no time bounds:

```yaml
forms:
  - id: 2
    name: beta-signup
    submitTo: { table: beta_users, automation: send-invite-email }
    fields:
      - { kind: table-field, column: email, required: true }
    availability:
      maxSubmissions: 100
```

A scheduled-open-only form (no close date, no cap):

```yaml
forms:
  - id: 3
    name: q3-survey
    submitTo: { table: survey_responses }
    availability:
      opensAt: '2026-07-01T00:00:00Z'
```

A form with a custom `closedPage` UI (used after `closesAt` or when `maxSubmissions` is reached) — per APP-FORMS-109:

```yaml
forms:
  - id: 4
    name: spring-cohort
    title: Spring 2026 Cohort Application
    submitTo: { table: cohort_applications }
    fields:
      - { kind: table-field, column: name, required: true }
    availability:
      opensAt: '2026-03-01T00:00:00Z'
      closesAt: '2026-04-15T23:59:59Z'
      closedPage:
        type: page
        title: Spring 2026 cohort closed
        message: 'Applications for the Spring 2026 cohort are no longer accepted. Subscribe below to hear about the Fall cohort.'
        cta:
          label: Notify me about Fall 2026
          href: /newsletter
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                                                                                      | Status |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-103 | An `availability` block with `opensAt > closesAt` fails app schema validation with an error naming the form and citing both timestamps                                                                                                                                                         | ✅     |
| APP-FORMS-104 | A submission posted before `opensAt` returns HTTP 403 with body `{ error: 'form not yet open', opensAt: <ISO 8601> }`; `GET /forms/{name}` renders the closed-page UI; the request is NOT recorded in the submission ledger                                                                    | ✅     |
| APP-FORMS-105 | A submission posted after `closesAt` returns HTTP 403 with body `{ error: 'form closed', closedAt: <ISO 8601> }`; `GET /forms/{name}` renders the closed-page UI; the request is NOT recorded in the submission ledger                                                                         | ✅     |
| APP-FORMS-106 | A submission attempted after `maxSubmissions` count of `status: received` or `processing` or `done` ledger rows is reached returns HTTP 403 with `{ error: 'submission limit reached', maxSubmissions, currentCount }`                                                                         | ✅     |
| APP-FORMS-107 | The `maxSubmissions` cap is enforced atomically: concurrent submissions racing past the cap (e.g. 5 simultaneous requests when `currentCount = maxSubmissions - 2`) result in exactly 2 successful submissions and 3 rejections, no 4th-row corruption                                         | ✅     |
| APP-FORMS-108 | Spam submissions (honeypot, rate-limit) and `status: failed` submissions do NOT count against `maxSubmissions`. Only `status IN ('received', 'processing', 'done')` rows count                                                                                                                 | ✅     |
| APP-FORMS-109 | The closed-page UI is configurable via `availability.closedPage` reusing the form's `onError` page-shape (`type: 'page'` with `title`, `message`, optional `cta`); when omitted, a default closed page is rendered with the form's `title` and "form is closed" copy                           | ✅     |
| APP-FORMS-174 | A form with both `path` and a closed `availability` window renders the closed-page UI at its custom path as well as at `/forms/{name}`, with HTTP 200 and no submittable form markup                                                                                                           | ✅     |
| APP-FORMS-390 | A form placed on a page with `formRef` follows its availability window exactly as its own page does: past `closesAt` it draws the closed notice (the authored `closedPage`, or the default one) and before `opensAt` the not-yet-open notice, in place of the form and with no form to fill in | ✅     |
| APP-FORMS-468 | With `oneResponsePer: account`, a signed-in respondent who answered sees an "already answered" notice and no submit button on the form, her second submission is answered `403` with `error: "already answered"` and adds no row, and another account still answers                            | ✅     |
| APP-FORMS-469 | `oneResponsePer: account` on a form everyone may answer is refused when the config is read, the message naming the form and suggesting `browser`, while `oneResponsePer: browser` there validates                                                                                              | ✅     |
| APP-FORMS-470 | With `oneResponsePer: browser`, a browser that answered sees the notice and its next submission is refused with `403`, while another browser is still offered the form; the marker cookie is HTTP-only and carries none of the answers                                                         | ✅     |
| APP-FORMS-471 | `oneResponsePer` holds on every route into the form: an embed on a page shows the same notice to a respondent who answered on the form's own page, and refuses her submission                                                                                                                  | ✅     |
| APP-FORMS-472 | A submission refused as spam or as invalid does not use the respondent's answer: her next valid submission is accepted, and only that one is refused a second time                                                                                                                             | ✅     |
| APP-FORMS-501 | With `oneResponsePer: account`, a page placing the form with `formRef` shows an account that answered the "already answered" notice in the form's place and draws none of its fields, while an account that has not answered is offered the form there                                         | ✅     |
| APP-FORMS-538 | The closed page and the "already answered" page are drawn in the hosted form's own document (its viewport, stylesheet, icon and typeface) and fit a 375 pixel screen; the default closed notice says it once, in the reader's language: « This form is closed. », « Ce formulaire est fermé. » | ✅     |
| APP-FORMS-557 | With `availability.draft: true`, every visitor address of the form answers as an unknown form name does, in status, body and headers: its page, `path`, `?embed=true`, `?lang`, `HEAD`, and the submission, step and draft requests. Nothing is stored; robots and static files still answer   | ✅     |
| APP-FORMS-558 | A page placing a draft form with `formRef` draws its own content and nothing of the form, neither its title, a field nor a closed notice, while a published form placed on the same page is drawn                                                                                              | ✅     |
| APP-FORMS-559 | An admin sees a draft form under a status saying only admins see it; her submission runs its checks, stores nothing, fires no automation, and the page says it was not kept, in « vous » in French. A member and a visitor get the 404                                                         | ✅     |
| APP-FORMS-560 | An edit link issued while the form was published answers 404 while the form is a draft, and is not used up, so it opens the answer again once the draft is removed                                                                                                                             | ✅     |
| APP-FORMS-561 | With `availability.timeLimit`, the form says how long the respondent has and a timer named Time left counts down; at zero it sends the answers it holds, an empty required question included, and says time is up and they were sent                                                           | ✅     |
| APP-FORMS-562 | A submission whose signed start is over 30 seconds past the limit, or that has no valid start, is refused 403 with `error: "time is up"` and stores nothing, while one inside the limit is filed; a late step request is refused the same way                                                  | ✅     |
| APP-FORMS-563 | A submission marked as sent when time ran out, whose start shows the limit not reached, is checked like any other: its empty required question is refused with the usual field error                                                                                                           | ✅     |
| APP-FORMS-564 | A signed-in respondent keeps one clock: reopening the form later or in another browser counts from her first opening, while a visitor who is not signed in starts again; an account recreated after deletion starts afresh                                                                     | ✅     |
| APP-FORMS-565 | `timeLimit` beside `saveAndResume.enabled` or `editAfterSubmit` is refused when the config is read, naming the form and the other key, while the same timed form without them validates                                                                                                        | ✅     |
| APP-FORMS-566 | The timer is drawn at `?embed=true` and on a `formRef` page, and opening the form sets no cookie; the start travels in a request header; in French the form says « Vous avez 20 minutes pour répondre. », names its timer « Temps restant » and warns at five minutes                          | ✅     |
| APP-FORMS-577 | A post to a draft form's own `path` is answered as a post to a path nothing declares: the same status, content type, body and headers, with nothing of the form                                                                                                                                | ✅     |
| APP-FORMS-579 | An admin's preview of a timed draft starts a clock for that page only and keeps none; once the form is published, her first opening starts her full time                                                                                                                                       | ✅     |
| APP-FORMS-580 | A preview submission checks an uploaded file and a drawn signature and stores neither, so the storage holds no file afterwards, and the page says the answers were not kept                                                                                                                    | ✅     |
| APP-FORMS-581 | A timed form that is closed, or that a respondent has already answered once under `oneResponsePer`, keeps no clock for her: its page and its clock request write none, the clock request answering as for an untimed form; a restart without `timeLimit` deletes the clocks kept for the form  | ✅     |
| APP-FORMS-582 | An admin's preview of a draft and a form page served to a signed-in respondent carry `Cache-Control: private, no-store`, so no shared cache keeps one person's page for another                                                                                                                | ✅     |
| APP-FORMS-600 | On a form with `availability.maxSubmissions`, a submission the table refuses after it reserved a place takes no place: the next valid submission is accepted, and nothing of the refused answers is stored, with or without `storeSubmission: false`                                           | ✅     |

### One Answer Per Respondent (AC468 to AC472)

A vote, a satisfaction survey or an event sign-up wants one answer from each person. `availability.oneResponsePer` asks for it, in one of two strengths:

```yaml
forms:
  - id: 1
    name: staff-pulse
    title: Staff pulse survey
    submitTo: { table: pulse_answers }
    access: { require: authenticated }
    availability:
      oneResponsePer: account
    fields:
      - { kind: table-field, column: mood }

  - id: 2
    name: open-day-feedback
    title: Open day feedback
    submitTo: { table: open_day_answers }
    availability:
      oneResponsePer: browser
    fields:
      - { kind: table-field, column: comment }
```

- **`account`** is a rule the server keeps. Once a signed-in account has an accepted answer, the form shows that account an "already answered" notice in place of its fields, and a further submission from it is answered `403` with `error: "already answered"`, on every route into the form, an embed included. Another account still answers. It needs a form that asks for a sign-in: on a form everyone may answer it is refused when the config is read.
- **`browser`** is a courtesy. After an accepted answer, the browser receives an HTTP-only cookie scoped to the form, carrying no answer and no identifier of the respondent. While it is present the browser sees the notice and its submission is refused the same way. Clearing the browser's data removes it, so a vote that must hold uses `account`. On a form that can be embedded on another site, the mark is a partitioned cookie kept per site showing the form, and a browser that keeps nothing for frames of other sites keeps no mark there ([embed-launcher.md](./embed-launcher.md), AC010).
- **No IP address is read.** It would refuse every colleague behind one office connection.
- **Only accepted submissions count.** A submission refused as spam, as invalid or over a limit leaves the respondent free to answer.

### The Window Applies To Every Route That Renders The Form

`availability` is a property of the form, so a form published at a custom
`forms[].path` shows the closed page there too. A window enforced on only one of
a form's URLs still takes submissions through the other one — the "closed" form
renders its fields, the visitor submits, and only the API's 403 stops it, after
the visitor has filled the form in.

Note the status: the closed page is **HTTP 200**, on both routes. It is a page a
visitor is meant to read, not an error. Only the submission endpoint answers 403.
A test asserting `403` on `GET` is asserting against the wrong contract; assert on
the closed-page marker instead.

### Validation Errors (illustrative messages)

- `forms[0] "hackathon-2026" availability: opensAt (2026-06-01T00:00:00Z) must be earlier than closesAt (2026-05-31T23:59:59Z)`
- `forms[1] "beta-signup" availability.maxSubmissions: must be a positive integer; got 0`

### Implementation References

- **Schema**: `src/domain/models/app/forms/availability.ts` — `FormAvailabilitySchema` with cross-field validation
- **Decision**: `src/domain/models/app/forms/form-availability-flow.ts` — `evaluateAvailabilityWindow`, consulted by every route that renders the form
- **Routes**: `src/presentation/api/forms/routes.ts` — canonical render and custom-`path` aliases
- **Related**: [public-routes.md](./public-routes.md) — the custom `path` alias that has to carry this window (APP-FORMS-174)
- **Related**: [submission-storage.md](./submission-storage.md) — ledger `status` lifecycle that drives the cap counter
- **Related**: [anti-spam.md](./anti-spam.md) — spam submissions excluded from cap
- **Related**: [onsuccess-and-onerror.md](./onsuccess-and-onerror.md) — closed-page reuses error-page shape
- **Schema (one answer per respondent)**: `src/domain/models/app/forms/availability.ts` — `oneResponsePer`; the public-form refusal is a check in `src/domain/models/app/forms/form.ts`
- **Ledger**: the `account` rule reads `submitter_user_id` of the accepted ledger rows, so a form with `oneResponsePer` writes its ledger row on every surface, as a form with `maxSubmissions` does

### Draft Forms (AC557 to AC560, AC577, AC579, AC580, AC582)

A form being written should not be found before it is ready. `availability.draft: true` keeps it offline; removing the key publishes it, and a published form closes with `closesAt`, so draft, published and closed are all said in the config.

```yaml
forms:
  - id: 4
    name: autumn-survey
    title: Autumn survey
    submitTo: { table: survey_answers }
    availability:
      draft: true
    fields:
      - { kind: table-field, column: rating }
```

- **To a visitor it does not exist.** Every address answers as an unknown form name does, the same status, body and headers: someone guessing names learns nothing about what is coming. A page placing it with `formRef` draws itself without it.
- **An admin previews it** at its address, under a status saying only admins see it. A preview submission runs every check of the form and keeps nothing: no row, no automation, no mail, no analytics.
- **Links issued while it was published** (an edit link) answer the same 404 while it is a draft, and are not used up by it.
- **At its own `path` it answers as a path nothing declares**, a post included.
- **A preview keeps nothing**: no file and no drawn signature reach the storage, a timed draft keeps no clock, and a signature field bound to a signing flow signs nothing, even inside that flow's signing session.
- **A preview, and any form page served to a signed-in visitor, carries `Cache-Control: private, no-store`.**

Unit contracts (DEC-1420, covered by unit tests where no browser reaches): a flow-bound signature in a preview answers the preview confirmation and changes no request; the draft gate reads the session only for a declared draft's name (DEC-1420 point 11).

### Time Limit (AC561 to AC566, AC579, AC581)

A quiz or a timed test gives each respondent a set time. `availability.timeLimit` takes a number followed by `m` or `h`, from one minute to 24 hours.

```yaml
forms:
  - id: 5
    name: entry-test
    title: Entry test
    submitTo: { table: test_answers }
    access: { require: authenticated }
    availability:
      timeLimit: 20m
    fields:
      - { kind: table-field, column: answer_one, required: true }
```

- **The server keeps the time.** The form page carries a start signed with the instance's secret; every step request and the submission send it back in a request header, never a cookie, so it holds in a frame of another site. Past the limit, with 30 seconds of grace, a request is refused `403` with `error: "time is up"` and nothing is stored.
- **A signed-in respondent has one clock**, kept from her first opening: a reload or a second device continues it. The instant is deleted when she submits, is part of her data export while it exists, and goes with her account. A visitor who is not signed in gets a clock per opening, so a reload starts again: use a sign-in when the limit must hold.
- **When time runs out the form sends what it holds**, required questions left empty included, and says so before its `onSuccess`. The server accepts such a submission only once the limit is reached.
- `saveAndResume` and `editAfterSubmit` cannot sit beside it: a saved draft would stop the clock, and an edit would give the time back.
- **For a visitor who is not signed in, the limit is a courtesy**: a reload starts it again, and the answers can be prepared before opening. Only a sign-in makes it hold.
- **A clock belongs to the account that opened the form**: a respondent who opens it signed out and signs in on the way is refused at sending, so she signs in first. Once her kept clock has run out, the form stays closed to her; removing `timeLimit` and restarting gives every respondent a fresh start.
- **No clock is kept for a form that cannot be answered** (closed, a draft, or already answered under `oneResponsePer`), and a restart deletes the clocks of a form no longer declared or no longer timed. A clock that ran out is kept until the account goes.

Unit contract (DEC-1420 point 16): `SOVRIUM_DEV_CLOCK` is refused when `TRUSTED_PROXY_HOPS` is set, beside the refusals under `NODE_ENV=production` and a public `BASE_URL`.
