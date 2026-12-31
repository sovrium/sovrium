# Access Control

> **Feature Area**: Forms — Authentication and authorization for form submission
> **Schema**: `src/domain/models/app/forms/access.ts`

## US-FORMS-ACCESS-CONTROL: Restrict Form Access by Authentication and Role

**As a** developer,
**I want to** declare per-form access rules that mirror the existing page-level `access` schema — public by default, optionally requiring authentication, optionally restricting to specific roles —
**so that** I can build customer-only intake forms, admin-only configuration forms, and partner-restricted application forms without bolting auth checks into automation actions or duplicating page-level access logic.

### Overview

Forms inherit the `access` field from `app.pages`'s authorization model. By default, every form is public — unauthenticated visitors can fetch the form definition, render it, and submit. Setting `access: 'authenticated'` requires a valid session before the form is rendered and before any submission is accepted. Setting `access: { roles: [...] }` further restricts to listed roles using the `PermissionValueSchema` (`'all' | 'authenticated' | string[]`) shared across the platform per [DEC-018](../../decisions.md).

When access is denied, the response is consistent with the rest of Sovrium: 401 for unauthenticated requests on an `'authenticated'` form, and **404** — never 403 — for a role-restricted form when the caller's role doesn't match. The 404 is deliberate (standing rule S1): a 403 would confirm that a form by that name exists, turning the route into an enumeration oracle. The 401-vs-404 split is the whole distinction — `'authenticated'` advertises "sign in to use this", a role gate hides the form outright. The same form still appears in `app.forms[]` configuration; access is the gate, not the existence.

`$user.*` prefill (e.g. `defaultValue: '$user.email'`) is only resolvable when the form requires authentication. A public form referencing `$user.*` fails app schema validation with a clear error — the security boundary is enforced at config-load time, not silently at submission time.

### Configuration

A public newsletter form (default — no `access`):

```yaml
forms:
  - id: 1
    name: newsletter
    title: Subscribe
    submitTo: { table: subscribers }
    fields:
      - { kind: table-field, column: email, required: true }
```

An authenticated-only feedback form that prefills the user's email:

```yaml
forms:
  - id: 2
    name: feedback
    title: Send Feedback
    access: authenticated
    submitTo: { table: feedback_submissions }
    fields:
      - {
          kind: standalone,
          name: email,
          inputType: email,
          required: true,
          defaultValue: '$user.email',
        }
      - { kind: standalone, name: rating, inputType: number, required: true }
      - { kind: standalone, name: message, inputType: long-text, required: true }
```

A role-restricted partner-only application form:

```yaml
forms:
  - id: 3
    name: partner-application
    title: Partner Application
    access:
      require: [partner, partner-admin]
    submitTo: { table: partner_applications, automation: notify-partnerships }
    fields:
      - { kind: table-field, column: company_name, required: true }
      - { kind: table-field, column: deal_size, required: true }
```

A form referencing `$user.*` without `access` fails validation:

```yaml
forms:
  - id: 4
    name: bad-public-form
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email, defaultValue: '$user.email' } # ❌ public + $user.*
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                                         | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-086                                | A form without an `access` field is publicly accessible: `GET /forms/{name}` returns 200 for unauthenticated visitors and `POST /api/forms/{name}/submissions` accepts anonymous submissions                                                                                                                                                      | ✅     |
| APP-FORMS-087                                | A form with `access: authenticated` returns 401 for unauthenticated requests on both `GET /forms/{name}` and `POST /api/forms/{name}/submissions`; the response body cites the form name and required access level                                                                                                                                | ✅     |
| APP-FORMS-088                                | A form with `access: { roles: ['partner'] }` returns 404 (S1 anti-enumeration, never 403) for authenticated users whose role is not in the list; 200/201 for users whose role matches                                                                                                                                                             | ✅     |
| APP-FORMS-089                                | The `access` schema reuses `PermissionValueSchema` (`'all'` or `'authenticated'` or `string[]`); validation rejects invalid shapes with a schema error pointing at the form                                                                                                                                                                       | ✅     |
| APP-FORMS-090                                | A form referencing `$user.*` (e.g. `defaultValue: '$user.email'`) without `access: authenticated` (or stricter) fails app schema validation with an error naming the form and the offending field                                                                                                                                                 | ✅     |
| APP-FORMS-091                                | When the form is authenticated, `$user.*` prefill resolves to the current session's user properties at render time; the resolved value is sent to the client as the field's initial value                                                                                                                                                         | ✅     |
| APP-FORMS-092                                | The submission ledger row records `submitter_user_id` (the authenticated user's id) when access required authentication; the field is `null` for public-form submissions                                                                                                                                                                          | ✅     |
| APP-FORMS-093                                | When a form is rendered through `formRef` inside a host page that has its own `access`, both gates apply: the user must satisfy the host page's access AND the form's access; failure to satisfy either short-circuits with the appropriate status code                                                                                           | ✅     |
| APP-FORMS-170                                | A form with both `path` and `access: { require: [role] }` returns the same status at its custom path as at `/forms/{name}` for every caller: 404 to anonymous, 404 to an authenticated user without the role, 200 with the rendered form to a user who has it                                                                                     | ✅     |
| APP-FORMS-171                                | A form with both `path` and `access: 'authenticated'` returns 401 at its custom path to anonymous visitors, citing the form name and required access level, and 200 to a signed-in visitor                                                                                                                                                        | ✅     |
| APP-FORMS-172                                | `$user.*` prefill resolves against the caller's session at a form's custom `path`, not only at `/forms/{name}`                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-173                                | `GET /api/forms/{name}/steps/{stepId}` and `POST /api/forms/{name}/steps/{stepId}/advance` enforce the form's `access.require`: a denied caller gets the gate's status and no step content; an allowed caller gets the fragment and advances                                                                                                      | ✅     |
| APP-FORMS-297                                | A role-restricted form accepts a submission made with an API key of a user who holds the role, and records it as that user's: `created-by` and the ledger's `submitter_user_id` name that user; a key of a user without the role gets 404 and writes nothing                                                                                      | ✅     |
| APP-FORMS-418                                | With `redirectTo`, a signed-out visitor the form refuses is answered 302 to `redirectTo` with the form's address as the `redirect` way back, for an `authenticated` gate and a role gate alike; a signed-in reader without the role is answered 404, never the redirect; the submission endpoint keeps 401; a form without `redirectTo` keeps 401 | ✅     |
| APP-FORMS-459                                | A form with `access.password` shows a signed-out visitor a password prompt and nothing of the form: no title, no description, no field, and a `noindex` robots tag                                                                                                                                                                                | ✅     |
| APP-FORMS-460                                | Typing the right password opens the form, and a submission made then is filed; the cookie it sets is HTTP-only                                                                                                                                                                                                                                    | ✅     |
| APP-FORMS-461                                | A wrong password shows the prompt again with an alert and stores nothing; after ten wrong passwords from one address in fifteen minutes, the prompt answers `429` with `Retry-After`, even to the right password                                                                                                                                  | ✅     |
| APP-FORMS-462                                | Without the unlock cookie, a submission or a step request to a locked form is answered `404` and stores nothing in the table or the submission ledger                                                                                                                                                                                             | ✅     |
| APP-FORMS-463                                | The unlock cookie of one form opens no other form, and after the password variable changes value the same cookie opens the prompt again                                                                                                                                                                                                           | ✅     |
| APP-FORMS-464                                | A page with `access.password` shows the same prompt in place of its content, and the right password opens the page                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-465                                | A page with `access.password` that draws the records of a table everyone may read is refused when the config is read, the message naming the page and the table                                                                                                                                                                                   | ✅     |
| APP-FORMS-466                                | A literal `access.password`, on a form or a page, is refused when the config is read, the message asking for `$env.NAME`                                                                                                                                                                                                                          | ✅     |
| APP-FORMS-467                                | An `access.password` naming a variable the app does not declare in `env`, or one that declares a `default`, is refused when the config is read, the message naming the variable                                                                                                                                                                   | ✅     |
| APP-FORMS-493                                | A page that places with `formRef` a form with `access.password` is refused when the config is read, the message naming the page, the form and `access.password`; a page placing a form with no password validates and draws it                                                                                                                    | ✅     |
| APP-FORMS-494                                | A page with `access.password` that draws a table any signed-in account may read (`read: authenticated`) is refused when the config is read, the message naming the page and the table, as for a table everyone may read; a table whose `read` names roles validates                                                                               | ✅     |
| APP-FORMS-495                                | A password variable that is empty or holds only white space keeps the door shut: the same value typed at the prompt is refused with the prompt's alert, and nothing is unlocked                                                                                                                                                                   | ✅     |
| APP-FORMS-496                                | On an app in several languages, the prompt at `/fr/<page>` is written in French in a `lang="fr"` document, a wrong password draws it again in French with its alert, and the page answers the prompt at every language address and at its unprefixed one                                                                                          | ✅     |
| APP-FORMS-497                                | A page with `access.password` that reaches a table everyone may read through a `$ref` template, a `component` reference, its own `dataSource` or its `collection` is refused when the config is read, the message naming the page and the table                                                                                                   | ✅     |
| APP-FORMS-498                                | A password page on a dynamic path (`/:slug`) answers the prompt at every address it renders and at their markdown twins, while `/robots.txt`, `/sitemap.xml`, `/feed.xml`, the stylesheet and `/_admin` answer as they would without it                                                                                                           | ✅     |
| APP-FORMS-499                                | Two pages sharing a `name` and a password are two doors, keyed by their addresses: unlocking one leaves the other asking for the password                                                                                                                                                                                                         | ✅     |
| APP-FORMS-500                                | The unlock cookie holds the second the password was typed, sealed with the door and the password, and expires seven days later whatever the password; a copy naming another issue time opens nothing                                                                                                                                              | ✅     |
| APP-FORMS-544                                | A form's password prompt follows `?lang`, names the app and nothing of the form, marks its field `aria-invalid` described by the alert, keeps the form's address after a post, and once locked says how many minutes `Retry-After` leaves, field and button disabled                                                                              | ✅     |
| APP-FORMS-555                                | On an app without `auth`, a password typed at the form's address, at its own `path` or at `/api/forms/{name}/unlock` counts against one per-address API ceiling shared by the three roads, and each wrong password counts once against the ten attempts whichever road took it                                                                    | ✅     |
| APP-FORMS-556                                | After a wrong password, a prompt drawn with `?lang=` naming a language the app declares is drawn again in that language, the query kept in the address                                                                                                                                                                                            | ✅     |
| APP-FORMS-567                                | With `access.emailDomains`, an account whose confirmed address is in a listed domain, in any letter case, opens and answers the form, while one of another domain or of a subdomain gets at the page, the `path` and the submissions API the same 404 as a form that does not exist; a visitor who is not signed in is sent to sign in            | ✅     |
| APP-FORMS-568                                | An account whose address is in the domain but not confirmed is outside it, answered 404 on every address of the form, and it is let in once its address is confirmed                                                                                                                                                                              | ✅     |
| APP-FORMS-569                                | `emailDomains` on a form or a page everyone may open is refused when the config is read, naming it, and so is a page limited to domains that draws a table any signed-in account may read, naming the page and the table, while the same gates with a sign-in and a table read by a role validate                                                 | ✅     |
| APP-FORMS-570                                | A page limited to domains is drawn for an account of the domain and answers 404 to another; a form limited to domains placed on an open page draws nothing of the form for an account outside it, whose post is answered 404                                                                                                                      | ✅     |
| APP-FORMS-571                                | The domains hold on every other road of the form: a step request and `?embed=true` from an account outside are answered 404, and an edit link issued to an account of the domain, opened by an account outside it, shows nothing of her answer                                                                                                    | ✅     |
| APP-FORMS-578                                | An account outside the domains posting to the form's own `path` is answered as a post to a path nothing declares: the same status, content type, body and headers                                                                                                                                                                                 | ✅     |
| APP-FORMS-593                                | With `SOVRIUM_FORMS_AUDIENCE=signed-in`, a config holding forms everyone may answer is refused when the server starts, the message naming every such form and the variable, while a config whose forms all ask for a sign-in starts and serves them                                                                                               | ✅     |
| APP-FORMS-594                                | `sovrium validate` refuses the same config when the variable is set in its environment and accepts it when it is not, and an embeddable form under the variable is refused naming both reasons                                                                                                                                                    | ✅     |
| APP-FORMS-595                                | A value of `SOVRIUM_FORMS_AUDIENCE` other than `everyone` or `signed-in` stops the start, naming the variable and its two values                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-610                                | The wrong passwords typed on a page are still counted after a reload of the configuration, so the attempt that meets the limit after it locks the prompt                                                                                                                                                                                          | ✅     |
| APP-FORMS-615                                | A form whose `access.require` names `group:<name>` opens for a member of the group and takes her answer, its files and its steps included, while a signed-in account outside the group gets 404 on the form's page and on its submission                                                                                                          | ✅     |
| APP-FORMS-616                                | The appointment question of a form whose `access.require` names `group:<name>` offers its free times to a member of the group, and answers 404 to a signed-in account outside it                                                                                                                                                                  | ✅     |
| APP-FORMS-ACCESS-CONTROL-AUDIENCE-REGRESSION | An operator locks an instance to signed-in respondents and is told which forms to change                                                                                                                                                                                                                                                          | ✅     |

### A Shared Password In Front Of A Form Or A Page (AC459 to AC467, AC493 to AC500)

Some forms are for a group the app has no accounts for: a board, the parents of one class, the guests of one event. The author gives them one password instead of an account each. A page can take the same password, the way a shared view does in a spreadsheet tool.

```yaml
env:
  - key: BOARD_SURVEY_PASSWORD
    description: The password the board members type to open the survey
    required: true

forms:
  - id: 1
    name: board-survey
    title: Board survey
    submitTo: { table: board_answers }
    access:
      require: all
      password: $env.BOARD_SURVEY_PASSWORD
    fields:
      - { kind: table-field, column: member_name }

pages:
  - id: press-kit
    name: press-kit
    path: /press-kit
    access:
      require: all
      password: $env.PRESS_KIT_PASSWORD
    components:
      - { type: text, element: h1, content: Press kit }
```

- **The password lives in the environment.** `password` is always `$env.NAME`, naming a variable the app declares in `env` with no `default`. A literal is refused when the config is read, because a config file is committed. A variable left unset, empty or holding only white space keeps the door shut: every password is refused.
- **A locked address shows a prompt and nothing else**: one password input and an Unlock button, no title, no description, no field of the form, nothing of the page, and a `noindex` robots tag.
- **The right password opens that one form or page**, through an HTTP-only cookie bound to it and to the password's current value. It opens nothing else, and changing the value locks every visitor out again.
- **Guessing is limited**: ten wrong passwords from one address in fifteen minutes lock the prompt with `429` and a `Retry-After`, the right password included.
- **Every route into a locked form carries the lock.** A submission, a step or a draft request without the cookie is answered `404` and stores nothing, exactly as an unknown form.
- **A page password guards the page, not the records it draws.** The records of a table stay reachable through the records API under the table's own `read` grant, so a page with a password that draws a table everyone may read, or any signed-in account may read, is refused when the config is read. Where anyone can open an account, `authenticated` is everyone. A table whose `read` names roles validates: its readers are chosen. Every table the page names counts, wherever it names it: in its components, a template it places by `$ref` or `component`, its own `dataSource` or its `collection`.
- **A form behind a password is opened at its own address only.** A placed form has no prompt of its own, so a page placing it with `formRef` could only answer `404`; the config is refused instead, naming the page and the form. Link to the form.
- **The unlock lasts seven days**, counted from the second the password was typed, whatever the password; the cookie's value carries that second, sealed, so a copy cannot be moved forward. Rotating the password still locks every visitor out at once.
- **A page's door is its address.** Two pages that share a `name` are two doors.
- **The count of wrong guesses is per address**, an IPv6 visitor counted by her /64 network, and per running process: a restart forgets it, a reload of the configuration keeps it (DEC-1540 Amendment A3 point 10, `APP-FORMS-610`), and every visitor behind one shared connection shares one count.

### Every Route Into A Form Carries Its Gate

`access.require` is a property of the form, not of one handler. A form can be
reached by more than one route, and each of them renders or advances the same
fields:

| Route                                           | Reaches                                  |
| ----------------------------------------------- | ---------------------------------------- |
| `GET /forms/{name}`                             | the canonical rendered form              |
| `GET {forms[].path}`                            | the same rendered form                   |
| `GET /api/forms/{name}/steps/{stepId}`          | one step's fields, as an HTML fragment   |
| `POST /api/forms/{name}/steps/{stepId}/advance` | validates a step, reveals the step graph |
| `POST /api/forms/{name}/submissions`            | writes a submission                      |

A gate applied on only some of them is no gate at all.
Denials are consistent across all of them: a role
mismatch is 404 (S1 anti-enumeration, hide the form's existence), an
`'authenticated'` requirement with no session is a 401 challenge.

Two consequences:

- **Denial discloses nothing.** A denied response carries no field names, no
  labels, and no anti-spam honeypot input name.
- **A gate needs a session to gate on.** Denial and admission are two halves of
  one requirement, so every route that enforces `access` is covered by the
  session middleware.

### Validation Errors (illustrative messages)

- `forms[3] "bad-public-form" fields[0]: defaultValue references $user.* but form has no access requirement — set access: authenticated or remove the prefill`
- `forms[2] "feedback" access: invalid shape — expected 'all' | 'authenticated' | string[]`

### Every Form Of An Instance Behind A Sign-In (APP-FORMS-593 to -595)

An operator who must keep every form of an instance internal sets one variable rather than reading
every form's `access` ([DEC-1444](../../decisions.md)):

```bash
SOVRIUM_FORMS_AUDIENCE=signed-in
```

- **`everyone`** (the default) changes nothing; **`signed-in`** refuses any form everyone may answer,
  when the server starts and on a watched reload (the last good config keeps running), with one
  message naming every such form. `sovrium validate` applies it when the variable is in its
  environment.
- **A form asking for a sign-in, roles or email domains passes.** An embeddable form needs an open
  form, so under the variable it is refused, the message naming both reasons.
- **Pages are not covered**: a page open to everyone is how a public site is written.

### Implementation References

- **Schema**: `src/domain/models/app/forms/access.ts` — re-exports `PermissionValueSchema` and the form-specific `AccessSchema`
- **Schema**: `src/domain/models/app/index.ts` — cross-validation filter that catches `$user.*` references on public forms
- **Decision**: `src/domain/models/app/forms/form-access-flow.ts` — `evaluateFormAccess`, the single source of the allow / 401 / 404 decision every route must consult
- **Routes**: `src/presentation/api/forms/routes.ts` — canonical render, custom-`path` aliases, and submissions
- **Routes**: `src/presentation/api/forms/step-handlers.ts` — per-step fragment and advance endpoints
- **Session**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` coverage; every gated route needs it or the gate denies everyone
- **Cross-domain**: [DEC-018](../../decisions.md) — `PermissionValueSchema` shared across buckets, automations, agents, and now forms
- **Related**: [standalone-forms.md](./standalone-forms.md) — base `forms[]` shape
- **Related**: [embedded-in-pages.md](./embedded-in-pages.md) — host-page access intersection
- **Schema (shared password)**: `src/domain/models/app/forms/access.ts` — `SharedPasswordReferenceSchema`, read by `password` on `FormAccessSchema` and on `PageAccessExtendedSchema` (`src/domain/models/app/pages/access.ts`)
- **Env references**: `src/domain/models/app/env-reference-service.ts` — `resolveSecretInString` keeps an unset variable's door shut
- **Gate**: `src/domain/models/app/forms/form-access-flow.ts` — the lock joins the allow / 401 / 404 decision every route consults

### Limited To Email Domains (AC567 to AC571, AC578)

An internal survey, a staff request form or a page of team notes is meant for the people of one organisation. `access.emailDomains` narrows a sign-in to accounts whose confirmed address ends in one of the listed domains, on a form and on a page's extended `access`:

```yaml
forms:
  - id: 6
    name: equipment-request
    title: Equipment request
    submitTo: { table: equipment_requests }
    access:
      require: authenticated
      emailDomains: [atelier-marceau.example, marceau-studio.example]
    fields:
      - { kind: table-field, column: item }
```

- **A domain is the part of an address after the @**, matched exactly and in any letter case, up to 50 of them; a subdomain is another domain, as in `auth.domains`.
- **Only a confirmed address counts.** An account whose address is not verified is outside every domain until it is.
- **It narrows a sign-in**, so it needs `access.require` to ask for one, and adds to a role list when there is one. On a form or page everyone may open it is refused.
- **Outside is a 404**, the same answer as a form or page that does not exist, on every road: the addresses, `?embed=true`, a page placing the form, steps, drafts and resume links, and the submissions API. A post to the form's own `path` is answered as a post to a path nothing declares.
- **A page limited to domains does not guard its tables**: one that draws a table everyone or any signed-in account may read is refused, as a page with a password is.
- **A list of named people is a role or a group**, never addresses written in the config, which would publish them.
