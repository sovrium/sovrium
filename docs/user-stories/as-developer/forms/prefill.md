# Form Prefill

> **Feature Area**: Forms — Default values from URL query and authenticated user
> **Schema**: `src/domain/models/app/forms/prefill.ts`, `src/domain/models/app/forms/prefetch.ts` (`FormPrefetchSchema`)

## US-FORMS-PREFILL: Prefill Field Defaults from URL or User Context

**As a** developer,
**I want to** prefill form field values from URL query parameters or the authenticated user's profile, alongside literal defaults,
**so that** I can build campaign-specific landing forms (`?utm_source=…`), member-aware contact forms (auto-filled email), and one-click acknowledgement flows — without writing client-side JavaScript or exposing arbitrary server state to the renderer.

### Overview

`prefill` is a per-form map: keys are form field names, values are either **literal defaults** (string, number, boolean) or **server-resolved references** in these narrow shapes:

- `$query.<name>` — pulls the value from a URL query parameter
- `$user.<prop>` — pulls the value from the authenticated user's session profile
- `$parent.<path>` / `$record.<path>` — pull the value from the **host record** of an inline-relationship form (the host page's `dataSource: { mode: 'single' }` record — see `inlinePrefill` and [InlinePrefillSchema](../../../../src/domain/models/app/forms/prefill.ts)). These roots resolve **only** in a host-record context; in a plain standalone `forms[].prefill` they have no host record to read and the renderer treats them as opaque literals.

Resolution happens server-side at form render time: the server inspects the request URL and (when the form requires authentication) the active session — and, for inline-relationship forms, the host record — substitutes resolved values into rendered field defaults, and emits the form. The reference syntax is regex-enforced (`^\$(query|user|parent|record)\.[a-zA-Z_][a-zA-Z0-9_.]*$`), which is the security guarantee — only these four documented roots match the regex, so a developer cannot accidentally **alias** a sensitive root like `$env.SECRET_KEY` or `$db.users[0].password` as a server-resolved reference.

**Standalone vs embedded `$query`**: `$query.<name>` resolves at render time against the request URL for BOTH the standalone `/forms/:name` route AND an embedded `{ type: 'form', formRef }` page component (APP-FORMS-155) — the host page's request query threads into the embed expansion so a campaign landing page (`/lp?campaign=spring`) prefills an embedded form the same way the standalone route does. A `$query` value also reaches a `hidden: true` field so the resolved value is carried into the submitted record (APP-FORMS-156), not just rendered into a visible input.

`$user` references are further gated: when the form's access policy does NOT require authentication, the renderer treats `$user.*` as empty rather than leaking unauthenticated user state. `$user.*` references are always resolved on the server.

> **What the submission checks**: a `hidden` field filled from `$user.*` keeps only a value the server could have rendered for the person submitting (`APP-FORMS-245`, `APP-FORMS-365`). A visible prefilled field is a default she may change.

### Configuration

```yaml
forms:
  - id: 4
    name: feedback
    title: Share Feedback
    access: { require: authenticated }
    submitTo: { table: feedback }
    fields:
      - { kind: standalone, name: email, inputType: email, required: true }
      - { kind: standalone, name: campaign, inputType: short-text }
      - { kind: standalone, name: priority, inputType: select, options: [Low, Medium, High] }
      - { kind: standalone, name: subscribed, inputType: checkbox }
      - { kind: standalone, name: message, inputType: long-text, required: true }
    prefill:
      email: $user.email # Server-resolved from session
      campaign: $query.utm_campaign # Server-resolved from URL ?utm_campaign=...
      priority: Medium # Literal string default
      subscribed: true # Literal boolean default
```

### Browser autofill hints

`prefill` fills a field from what the server knows. The other half is what the visitor's own browser knows: her name, her email, her address. Every field's input carries the autofill hint its type implies, so the browser can offer them — an email field `email`, a phone field `tel`, a link field `url` — whether it is a `standalone` field (`inputType: email`, `phone`, `url`) or a `table-field` over an `email`, `phone-number` or `url` column. Any other field carries no hint unless the author names one, and a field's name never implies one: a `name` column on a product form is not a person's name.

```yaml
fields:
  - { kind: standalone, name: first_name, inputType: short-text, autocomplete: given-name }
  - { kind: standalone, name: email, inputType: email } # autocomplete="email", derived
  - { kind: standalone, name: colleague, inputType: email, autocomplete: 'off' }
```

`autocomplete` names another hint (`given-name`, `organization`, `postal-code`, `shipping street-address`…), written to the input as declared, and `autocomplete: off` turns autofill off for one field — the address of a colleague being invited, which the visitor's own must not fill. The value must be an autofill detail of the HTML standard; anything else is refused when the config is loaded, naming the form, the field and the value, because a browser silently ignores a hint it does not know (DEC-411). A page `form`'s fields take the same key: `US-PAGES-DATA-COMPONENTS-DATA-FORM-002`.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-146                              | `prefill` is optional; when omitted, all fields render with their schema-level defaults (or empty)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-147                              | A `prefill` value that is a string starting with `$` is treated as a server-resolved reference **only when it matches** the security regex documented in the Overview (`$query.<name>`, `$user.<prop>`, `$parent.<path>`, or `$record.<path>`, with a strict identifier shape after the dot). A `$`-rooted string that does NOT match a documented root (e.g. `$env.X`, `$db.users[0]`, `$query.foo-bar`, `$user.first-name`) is accepted as an opaque **literal** via the union's string fallback and rendered verbatim, never resolved against server state, never aliasing a sensitive root. The regex message is `Prefill source must be a literal value or a reference like $query.<name>, $user.<prop>, $parent.<path>, or $record.<path>` | ✅     |
| APP-FORMS-148                              | Literal string, number, or boolean values in `prefill` are accepted as fixed defaults and rendered verbatim without server-side substitution. Strings that do NOT start with `$` are always treated as literals (e.g. `priority: Medium`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-149                              | `$query.<name>` references resolve from the request URL's query string at render time. When the named parameter is absent or empty, the field renders with no prefilled value (NOT the literal `$query.<name>` string)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-150                              | `$user.<prop>` references resolve only when the form's `access` requires authentication AND a session is present. On a form without authenticated access (or for an anonymous request to such a form), `$user.*` references resolve to empty: they do not error and do not expose unauthenticated user state. The renderer's allow-list of resolvable `<prop>` values is restricted to non-sensitive session profile fields (e.g. `id`, `email`, `name`); attempts to resolve unsupported props render empty                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-156                              | A `$query.<name>` prefill targeting a `hidden: true` field carries the resolved value into the **submitted record** (not merely a rendered visible input): loading the form with `?ref=partnerX` and submitting stores the hidden field's column value as `partnerX`. When the param is absent the hidden field falls back to its literal `defaultValue` (or empty), and the resolved value is never exposed as an editable input                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-364                              | A field declared `hidden: true` with a `defaultValue` and a form `prefill` of `$query.<name>` stores the query value it was rendered with (`?src=newsletter` stores `newsletter`), and stores its `defaultValue` when the parameter is absent, or when the submitted value is empty or missing                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-242                              | `$now` in an embedded form's `inlinePrefill` resolves to the date and time the page was rendered, never the literal token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-243                              | `$user.<prop>` in an embedded form's `inlinePrefill` resolves to the signed-in viewer on a page that requires a session, and the submitted record carries that value, never the literal token                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-INLINE-PREFILL-TOKENS-REGRESSION | `$now` and `$user.*` resolve inside an embedded form's inline prefill                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | [ ]    |
| APP-FORMS-245                              | A hidden `user` column prefilled with `$user.id` accepts only the submitter; any other account is answered exactly as an account that does not exist, and nothing is stored                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-365                              | A field declared `hidden: true` with a `defaultValue` accepts only a value the server could have rendered into it for the person submitting: a literal or `$user` value of the form's own `prefill`, or of the `inlinePrefill` of a page that embeds the form and whose `access` admits them. Any other submitted value is replaced by the `defaultValue` and the submission is accepted, so a hand-made request never stores text of its own choosing                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-366                              | A hidden relationship field with a literal `defaultValue`, embedded on a record page with `inlinePrefill: { prefill: { <field>: $parent.id } }`, links the new record to the page's record, not the default row; an id that names no record is answered as a record that does not exist, and nothing is stored                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-367                              | A hidden relationship field with a literal `defaultValue`, filled by the `inlinePrefill` of a page as `$query.<name>`, links any row of the related table the submitter reads when that page's `access` admits them; a row the related table's row-level read rule hides from them is answered as a record that does not exist, and when no page filling it admits them, an id other than the `defaultValue` is answered the same way; nothing is stored for a refused submission                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-368                              | A page's `inlinePrefill` of `$query.<name>` renders the value of that query-string parameter into the embedded form, as the form's own `prefill` does, so a hidden field submitted from `/portal?p=2` stores `2` and not its `defaultValue`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-658                              | A hidden field filled by a page `inlinePrefill` from the page address (`$param.<name>`) is answered as one filled from the query string: a hidden text with a `defaultValue` keeps the value sent, and a hidden `user` column stores an account of the app and answers an id naming no account as an account that does not exist                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-657                              | A date-and-time reading posted with no zone for a `datetime` column kept on the reader's own clock (`timeZone: local`) is stored as the instant it names on the operator clock (`SOVRIUM_TIMEZONE`), and a reading that names its zone is stored as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-380                              | A hidden field with a `defaultValue`, filled by a page's `inlinePrefill` from a translatable column of the page's record, stores the value that page rendered in its own language, and a value no language of that record holds stores the `defaultValue`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-PREFILL-REGRESSION-2             | A rep logs calls only in their own name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-292                              | An email, a phone and a link field on a hosted form carry the autofill hint their type implies (`email`, `tel`, `url`), as a standalone field or bound to a column, and a text field carries none, whatever its name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-FORMS-293                              | `autocomplete` gives a field the hint the author names, and `autocomplete: off` turns autofill off for that field only, wherever the form is shown                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-294                              | An `autocomplete` value that is not an autofill detail of the HTML standard is refused when the config is loaded, naming the form, the field and the value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-FORMS-PREFILL-REGRESSION-3             | A visitor's browser fills her own details on a newsletter sign-up, and never the colleague she invites                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-FORMS-335                              | A relationship field whose `defaultValue` is `{ lookup: { table, where } }` starts on the related row meeting the condition, and the record saves that row when the person leaves it as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-336                              | A lookup default is found each time the form is served: a row renamed to match is found on the next load, and no matching row leaves the field on its empty choice without failing the form                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-337                              | A lookup default is refused when the configuration is read if its column is not a relationship or its `table` is not the column's related table, naming the field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-346                              | A `datetime` field whose default is `$now` opens on the render time, written as a `datetime-local` value (`yyyy-MM-ddTHH:mm`) in the field's time zone (the app's when the field names none), and submitting it unchanged stores that minute                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-347                              | A prefilled `datetime` value is shown at its own instant's offset in the field's time zone, whatever today's offset is (an instant in November reads 10:00 in Paris, one in July 11:00), and submitting it unchanged stores the same instant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-353                              | A date and time the visitor types into a `datetime` field is stored as the instant that wall-clock reading means in the field's `timeZone` (10:00 in Paris is 09:00 UTC in November and 08:00 UTC in July), as UTC in a field with no zone on an app that sets none, and an automation started by the submission receives it as an ISO instant ending in `Z`                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-654                              | On an instance whose operator timezone is ahead of UTC, a `$now` prefill into a `date` field, with or without its time, and a `$record` prefill of an instant into a `date` field open on the operator's day, never the UTC one, and are stored as that day                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-FORMS-402                              | A `$query` prefill of a select, a text or a checkbox field on a step after the first of a multi-step form shows the value the page was opened with on that step, and that value is filed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-FORMS-403                              | On a multi-step form, an answer the visitor gives in place of a `$query` prefill is kept over the query value after Previous and Next, and is the one filed: what she answered wins over the link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-420                              | A hidden field filled by `prefill` on a step after the first of a multi-step form is rendered on that step, carrying the prefilled value, and filed with the submission, exactly as on the first step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-PREFETCH-001                     | A signed-in member opens a form with `prefetch.record` and finds her phone and company filled from her own row of the members table; she changes the phone and sends, a new record holds her answers and her members row is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-FORMS-PREFETCH-002                     | A member with no matching row, and a member matching two rows, get the form with the prefetched questions empty and no sentence about it, and every page carrying a prefetched value is served `private, no-store`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-PREFETCH-003                     | A prefetched value the question does not offer is left out, a value holding markup is written as text in its input, and a hidden question filled by the prefetch accepts only the value fetched for the person sending: another value is refused with the hidden field's sentence                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-PREFETCH-004                     | A prefetch on a form open to everyone, from an unknown table or column, reading a column that is write-only, masked or readable only by a role the form does not require, or on a form a page places with `formRef`, is refused when the config is read, naming the form and the column                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-PREFETCH-005                     | With `prefetch.earlierSubmission`, a signed-in respondent sees her own two earlier submissions listed newest first, named by their `labelField` answer and date; choosing one opens the form filled with its answers, sending it files a third submission and the two earlier ones are unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-PREFETCH-006                     | Opening the form from another person's submission, a deleted submission or an unknown one returns the same page as an unknown one, with no answer filled, and her list never names another person's submission                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-FORMS-PREFETCH-007                     | `earlierSubmission` on a form open to everyone, a `labelField` that is not a question of the form or is a file or signature question, or a question written to a write-only or masked column, is refused when the config is read; a file or signature answer is never filled from an earlier submission                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-PREFETCH-008                     | On the edit link, a hidden question filled from her record keeps the value stored with the submission: an edit posting another value is refused with the hidden field's sentence and the stored value is unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-FORMS-PREFETCH-009                     | On a multi-step form, the step fragment holding a prefetched question carries her fetched value and is served `private, no-store`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-PREFETCH-010                     | On a shared browser, a second account opening a multi-step form another account had advanced through gets none of the first account's answers: each step shows the second account's own prefetched values, and its draft starts empty                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |

### A hidden field with a default keeps what the server rendered (APP-FORMS-363..368)

A field declared `hidden: true` keeps a value the server rendered into it, and never one of the
visitor's own choosing (DEC-1007). A newsletter sign-up embedded on a campaign page files its campaign,
and a hidden company link embedded on a company page files the contact under that company.

**The contract.** For a field declared `hidden: true` with a `defaultValue`,
the submission keeps the submitted value only when it is one the server could
have rendered into that input for the person submitting, worked out again at
submission from the configuration alone (nothing the browser sends vouches for
it):

1. the field's `defaultValue`, as it resolves for this submission;
2. the form's own `prefill` entry for the field — a literal is itself,
   `$user.<prop>` the submitter's own (nothing when nobody is signed in), and
   `$query.<name>` **any** value;
3. the `inlinePrefill` entry of each page that embeds the form and names the
   field, **when that page's `access` admits the submitter** — the same three
   rules, plus `$parent.<col>` / `$record.<col>`: any value that column holds
   on a record the page reads for this submitter, under the read rules of the
   hidden-link check (the table's read grant, groups and assigned roles, its
   row-level rule, live rows only, the column readable, the page's own filter).
   `$now` and any other token re-derive nothing.

Anything else — another value, an empty value, or no value — stores the
`defaultValue`, and the submission is accepted. It is not refused: the field
is not a link, so a value outside the set attaches nothing to anyone, and the
default is what the form stores when nothing filled the field.

Why `$query` admits any value: the form posts to its own endpoint, so the
server never sees the URL the form was rendered on, and the visitor writes that
URL anyway. A query-fed field is therefore the visitor's to choose, exactly as
the hidden-link check already leaves a query-fed link unheld. An author who
needs a source the visitor cannot pick fills the field from a literal, the
session or a record page.

A hidden `relationship` or `user` field keeps the hidden-link contract above
(APP-FORMS-245): a value outside the set is answered as a record or an account
that does not exist, and nothing is stored. A
`$parent.id` the page rendered is kept
(APP-FORMS-366), and the `defaultValue` is always part of the accepted
set. An empty submitted value stores the `defaultValue`.

A hidden link a page fills from `$query` is therefore bounded only by the
rows the form offers the submitter: a page that admits them lets the link name
any row they read, and the related table's row-level read rule still answers a
row it hides from them as a missing one; a submitter no such page admits is
held to the `defaultValue` (APP-FORMS-367). A page's `inlinePrefill` of
`$query.<name>` resolves against the page request's own query string, exactly
as the form's own `prefill` does, so the hidden input carries the query value
and a submission from that page stores it (APP-FORMS-368).

A `$record.<col>` whose column is translatable holds one value per language,
and the page renders the one for its own language. The submission's re-check
compares the submitted value against that same per-language value — the one
the page the form was posted from rendered — so a hidden field filled from a
translatable title stores « Hello » from the English page and « Bonjour »
from the French one, and a value no language of that record holds still
stores the `defaultValue` (APP-FORMS-380).

A field with no prefill anywhere keeps its `defaultValue`
(APP-FORMS-023, APP-FORMS-239..241).

### A relationship default found by a lookup (APP-FORMS-335..337)

A relationship column stores
the related row's id, which the database mints — different in every
environment and changed by a re-seed — so a "Log time" form that starts
on the product named "Temps" names the row by what
it holds, not by its id.

```yaml
forms:
  - id: 1
    name: log-time
    title: Log time
    submitTo:
      table: time_entries
    fields:
      - kind: table-field
        column: hours
        required: true
      - kind: table-field
        column: product
        defaultValue:
          lookup:
            table: products
            where:
              field: name
              operator: eq
              value: Temps
```

`lookup` names the row by a stable attribute. It is found on the server each
time the form is served, so the default follows the data rather than the
deploy: the first matching row (lowest id) is preselected, and no match leaves
the field on its empty choice. `where` is one condition in the same
`{ field, operator, value }` shape a data binding's `filter` uses. The `table`
is spelled out, and must be the column's related table;
a lookup on any other column is refused at boot.

There is no seed-key reference (`'@products.time'`): a lookup on a unique column gives the same
stability.

### A date and time in a form's field (APP-FORMS-346, APP-FORMS-347)

A `datetime` column is drawn as the browser's date-and-time control, which takes a wall-clock reading (`2026-11-04T10:00`), never an instant with a zone (`2026-11-04T09:00:00Z`). Every value the form starts from — `$now`, a literal `defaultValue`, a `$query` or `$record` prefill — is therefore written as the reading of that instant in the field's `timeZone`, or the app's time zone when the field names none, at the offset in force **at that instant**: a meeting on 4 November reads 10:00 in Paris even when the form is opened in October, while Paris is still on summer time. Submitting the field unchanged stores the instant it started from. A reading the visitor types is stored as the instant that wall-clock time means in the same zone (field `timeZone`, else `SOVRIUM_TIMEZONE`, else UTC); a `local` zone or an impossible reading (30 February) is stored as typed; automations receive an ISO instant ending in `Z` (unit-covered in `zoned-calendar.test.ts`). A `date` column receives the day alone: the calendar day of that instant in the field's `timeZone`, else the operator timezone, never the UTC day, with or without `includeTime` (`APP-FORMS-654`, DEC-1778 A1). Decided in DEC-873.

### A record or an earlier submission fetched for a signed-in respondent (PREFETCH-001 to PREFETCH-010)

[DEC-1479](../../decisions.md). Two keys under a form's `prefetch` fill a signed-in respondent's form when it opens, the way Fillout pre-fetches a record and offers a submission picker. Both give defaults she may change; sending files a new submission and never edits what the values came from.

```yaml
forms:
  - id: 5
    name: event-signup
    title: Sign up for an event
    access: { require: authenticated }
    submitTo: { table: event_signups }
    prefetch:
      record:
        table: members
        match: { email: $user.email }
        fields: { phone: phone, company: company_name }
      earlierSubmission: { limit: 5, labelField: event_name }
    fields:
      - { kind: table-field, column: event_name }
      - { kind: table-field, column: phone }
      - { kind: table-field, column: company }
```

- **`prefetch.record`** reads her own row of a table: `table`, `match` (one column equal to a property of her account, `{ email: $user.email }`; a value from the address is refused by the schema, since it would let anyone read another person's record) and `fields` (each question and the column it takes its value from, 1 to 50). The row is read with her rights: the table's row rules and field permissions apply, so a row she may not read is a row not found. No row, or more than one, leaves the questions empty and says nothing, so the page is no oracle of who is listed.
- **`prefetch.earlierSubmission`** lists her own earlier submissions of the form, the newest `limit` (5 by default, 20 at most), each named by its `labelField` answer and its date; choosing one opens the form at `?from=<id>` filled with its answers. Only a submission whose submitter is her account is read; any other id, a deleted one and an unknown one give the same page with nothing filled. File and signature answers are never filled.
- **Every road applies the answer rules**: a prefetched value is a default, checked like any answer when sent; a value a choice question does not offer is left out; a hidden question filled by the prefetch accepts only the value fetched for the person sending, as a hidden default does (APP-FORMS-365). Values are escaped in the page. A draft she resumes wins over the prefetch, and the edit link shows the stored answers, never a prefetch. On the edit link, a hidden question the prefetch filled keeps the value stored with the submission: an edit posting another value is refused, one posting none keeps it ([DEC-1486](../../decisions.md) ruling 7). A multi-step form's step fragments carry the fetched values and are served `private, no-store` like the page.
- **Refused when the config is read**: a prefetch on a form open to everyone (`access.require` must admit only signed-in accounts); an unknown table or column; a column that is write-only, masked for anyone the form admits, or readable only by a role the form does not require; a question written to such a column for `earlierSubmission`; and a form a page places with `formRef`, since a page may be served to everyone from one copy.
- **A draft follows its account**: a multi-step form's draft is used only under the account that wrote it; opened under another account on the same browser it is dropped, and the form opens with that account's own prefetched values ([DEC-1486](../../decisions.md) A1, PREFETCH-010).
- **Bounded**: the record is one query on one indexed match, the list one query of at most 20 rows of the ledger by form and submitter, the chosen submission one row; every page carrying a fetched value is served `private, no-store`.

**Unit contracts** (no E2E road reaches them):

- the list of earlier submissions reads at most `limit` ledger rows, whatever the number of her submissions, and the chosen one is read by its id and her account in one query;
- the record read goes through the records read path with her session, never a raw row.

### Validation Errors (illustrative messages)

- `forms[<n>] "<form>" fields[<i>]: autocomplete "e-mail" is not an autofill detail of the HTML standard`
- `forms[<n>] "<form>": prefill[email] — Prefill source must be a literal value or a reference like $query.<name>, $user.<prop>, $parent.<path>, or $record.<path>`

### Implementation References

- **Schema**: `src/domain/models/app/forms/prefill.ts` — `PrefillSchema` (per-field map) and `PrefillSourceSchema` (literal-or-reference union with the four-root security regex `$query`/`$user`/`$parent`/`$record`)
- **E2E spec**: `specs/forms/prefill.spec.ts` (APP-FORMS-156 hidden-field `$query` carry; APP-FORMS-335..337 lookup defaults), `specs/forms/embedded-in-pages.spec.ts` (APP-FORMS-155 embedded `$query` prefill)
- **Renderer sites (APP-FORMS-155)**: the request query goes through `src/presentation/render/page/page-component-filters.tsx` (the `expandFormRefs` call site) → `src/presentation/render/forms/form-ref-resolver.ts` (`FormRefExpansionContext` carries `query`) → `renderEmbeddedFormBody`, so `resolveFormPrefill` (`src/presentation/render/forms/form-prefill-resolver.ts`) runs the form's `$query.<name>` prefill in the embedded path as on the standalone `/forms/:name` route
- **Renderer sites (APP-FORMS-156)**: `src/presentation/render/forms/form-field-elements.tsx` — a `hidden: true` field emits an `<input type="hidden">` carrying the resolved `$query` prefill value (mirroring `LockedHiddenInput`) so the value is submitted with the record
- **Lookup defaults (APP-FORMS-335..337)**: schema `src/domain/models/app/table-option-source.ts` → `RecordLookupDefaultSchema`, widening `defaultValue` on `TableBoundFieldSchema` (`src/domain/models/app/forms/fields/table-bound.ts`)
- **Autofill hints (APP-FORMS-292..294)**: schema `src/domain/models/app/forms/form-field-props.ts` → `FormFieldAutocompleteSchema`, declared on `StandaloneFieldSchema` and `TableBoundFieldSchema`; renderer `src/presentation/render/forms/form-field-elements.tsx`; E2E `specs/forms/prefill.spec.ts`
- **Related**: [access-control.md](./access-control.md) — the `access` rule that gates `$user.*` resolution
- **Related**: [submission-storage.md](./submission-storage.md) — submitter metadata captured on the ledger row is independent of `prefill`; the renderer treats `$user.*`-prefilled values as defaults, not as trusted assertions
- **Security note**: the schema's regex is the **only** schema-level allow-list for `$`-rooted references; the renderer's `<prop>` allow-list (which `$user.*` props are actually resolvable) is enforced separately at render time and is documented in the application-layer story (out of scope here)
