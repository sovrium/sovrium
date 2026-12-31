# Office-Suite Pieces: Calls, Feeds and Invitations

> **Feature Area**: Automations - Connections (office-suite integration that is not a catalogue connector)
> **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/button-field.ts` (`action: call`), `src/domain/models/app/tables/views/feed.ts` (a view's live feed), `src/domain/models/app/pages/components/action-client.ts` (`openEmailExport`), `src/domain/models/app/automations/trigger/form.ts` (`event: opened`)
> **E2E Specs**: `specs/automations/connections/office-suites.spec.ts`

## US-AUTOMATIONS-CONNECTIONS-OFFICE-SUITES: Office-Suite Pieces an App Uses Without a Catalogue Connector

**As a** developer replacing a spreadsheet or a form tool that a team used inside its office suite,
**I want to** give the app the small office-suite gestures that tool had (start a call about a row, publish a view as a feed, invite people to a form),
**so that** the team keeps working the way it did without the app depending on one vendor's suite.

### Overview

Google Sheets lets a collaborator start a Google Meet call from the spreadsheet she is looking at. Sovrium keeps the vendor out: the operator names the video service the instance uses, and a record button opens that record's room on it (DEC-1466). A view can be published as a live CSV or Excel feed a spreadsheet reads (DEC-1481), a page can email a view as an attachment (DEC-1482), and a form's opening can start an automation that invites its respondents (DEC-1483).

**A call about a record**:

- **`action: call` on a button field** draws a "join the call" link on each record the reader may read. It opens, in a new tab, that record's room on the video service named by `VIDEO_ROOM_URL` (a Jitsi Meet server, for instance).
- **One room per record and button**, named from the record by a keyed hash of the instance's `AUTH_SECRET`, so everyone who may read the record meets in the same room, and nobody can work a room's name out from the record id or another room's name. The name carries no record value.
- **The link goes through the app**: `GET /api/tables/{table}/records/{id}/buttons/{field}/call` answers a redirect to the room for a signed-in account that may read the record, `401` to a visitor with no session as every records route does, and `404` to an account that may not read it, for a record that does not exist, a hidden button, or a button whose action is not `call`.
- **Without `VIDEO_ROOM_URL`** no call link is drawn, the route answers `404`, and the config still validates: the operator decides whether the instance has a video service. A value that is not an `http` or `https` address, or an `http` address off this host, refuses the boot naming the variable.
- **The app sends nothing to the video service** and holds no credential for it; the room's own access rules are the service's.
- **Who is sent there** (DEC-1470): only a caller who may read the record and the button field, and see the button on the record as she reads it. The redirect is never stored by a cache and carries no referrer, so the video service never learns the app's address for the record.
- **A room's address stays the same** while the instance's `AUTH_SECRET` does: someone who could once read the record keeps the address she saw. Rotating `AUTH_SECRET` moves every room.

**A view a spreadsheet reads live**:

Google Forms links its answers to a Google Sheets file that fills as they arrive; Microsoft Forms keeps an Excel workbook in sync. A spreadsheet tool already pulls a file from an address: Google Sheets' `IMPORTDATA`, Excel's Power Query "From Web", LibreOffice's "Link to External Data". So a view can be published at an address that answers it as a file, and the spreadsheet refreshes it on its own schedule.

- **`feed` on a view** publishes it at `GET /api/tables/{table}/views/{view}/feed.csv?key=…` and, when `formats` lists it, `feed.xlsx`. The rows and columns are the ones the view answers to the account `readAs` names: the view's filters, sorts and fields, then that account's row rules, field permissions and masks, exactly as her own export of the view would hold. The account must be one the table's `export` permission admits. The values are raw, as the export writes them; a CSV text cell starting a formula is prefixed as the export does.
- **`readAs` must be an account the engine would act as** (DEC-1485): active, its address verified, a role the app declares; otherwise the feed answers `404`. The feed address names the table by its name or by its database name (`workshop_registrations`); every other table route keeps the table's id or name only.
- **The key is the address's only credential**: `key` names an environment variable (`$env.ORDERS_FEED_KEY`) of at least 32 characters, compared in constant time. A wrong or missing key, an unset variable, a format the feed does not list, and a `readAs` account that does not exist or is banned all answer `404`, as a view with no feed does.
- **Unlinking is the operator's**: removing `feed` or the variable closes the address; changing the variable's value moves it, so a new workbook is linked to the new address and the old one answers `404`.
- **Bounds**: a feed answers at most `SOVRIUM_FEED_MAX_ROWS` rows (50,000 by default, 200,000 at most) and says it was cut in `X-Sovrium-Feed-Truncated: true`; one feed answers one read at a time and at most 60 reads a minute, whichever spelling of its address is used, then `429` with `Retry-After`. Every answer is `Cache-Control: no-store`, `X-Robots-Tag: noindex` and `Referrer-Policy: no-referrer`, and the request log never writes the key.

**A view emailed as a file**:

Google Sheets emails the current spreadsheet to people as a PDF, Excel, OpenDocument or CSV attachment, with a message. A page button does the same for a view:

- **`{ action: openEmailExport, table, view? }`** on a button opens a dialog: the addresses (one to ten), the format (`csv` or `xlsx`) and a message. It is drawn only for a signed-in account the table lets export (its `export` permission, the read audience when omitted), and only when the instance sends mail.
- **The attachment is the sender's own export of the view**: the rows and columns she may read, nothing more, named `<table>-<YYYY-MM-DD>.csv` or `.xlsx`. The mail goes from the instance's sender address with her address as `Reply-To`, and her message as plain text.
- **It goes through the app, and only where a page declares it** (DEC-1485): `POST /api/tables/{table}/export/email` answers `401` with no session, and `404` unless a page the sender may open declares an `openEmailExport` action naming that table, exactly the view the send names and the format it asks for, and the table lets her read and export. Ten addresses per send, duplicates removed; per sliding hour fifty addresses per account, 200 per instance and three mails per recipient address (`429` after, counted when the send is attempted, so a `413` counts too); an attachment of at most `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` (10 MiB by default) and at most `SOVRIUM_FEED_MAX_ROWS` rows (`413` beyond, nothing sent). An address holding a line break, not shaped like an address, or longer than 254 characters is refused with `400` and nothing is sent.
- **The body takes `to`, `format`, `view` and `message`.** Any other name answers `400` naming it and nothing is sent. A send with no `view` is the whole table.
- **Each send is audited** under `records.export.emailed`: who sent which table and view, in which format, to how many addresses. The addresses themselves are not kept.

**Invitations when a form opens**:

Google Forms and Microsoft Forms email a form to its respondents when it is sent out, with a short link. A form trigger can start on the form's opening instead of on a submission, and its automation sends the invitations:

- **`trigger: { type: form, form, event: opened }`** runs once per opening of the form: when its `opensAt` passes (seen within 15 seconds), or when a form the engine saw as a `draft` is published. A form the engine first sees already open runs nothing: adding the trigger, or the form, to a running app sends no invitation for an opening that already happened.
- **The trigger data** carries the form's `name`, its `url` on the instance's own address (`BASE_URL`), the `shortUrls` of every declared link pointing at it, and its `opensAt` and `closesAt`. The invitation is the automation's steps, typically a loop over a table of people sending one email each.
- **Once, whatever happens to the server**: an opening is claimed in the same transaction that creates its runs, queued, before the form is recorded open, and each sweep starts the queued runs of openings, so a restart never sends it twice and never loses it (DEC-1485). An `opensAt` passed while the server was stopped runs at the next boot if the form is still open, and not once its `closesAt` has passed or its `maxSubmissions` answers are in. Moving `opensAt` to a new instant is a new opening.
- **`email/suppress` may follow an opening**: an opened trigger starts no run from a visitor's data, so the step is accepted there, and still refused behind a submitted trigger.
- **`event: submitted`** stays the default: an automation without `event` runs on submissions only.

### Configuration

```yaml
tables:
  - id: 1
    name: customer_issues
    fields:
      - { id: 1, name: subject, type: single-line-text }
      - { id: 2, name: discuss, type: button, label: Join the call, action: call }
```

```bash
VIDEO_ROOM_URL=https://meet.example.org
```

```yaml
tables:
  - id: 2
    name: registrations
    fields:
      - { id: 1, name: attendee, type: single-line-text }
      - { id: 2, name: email, type: email }
    views:
      - id: everyone
        name: Everyone
        feed: { readAs: feeds@acme.example, key: $env.REGISTRATIONS_FEED_KEY, formats: [csv, xlsx] }
pages:
  - name: registrations
    path: /registrations
    components:
      - type: button
        content: Email this list
        action: { action: openEmailExport, table: registrations, view: everyone }
automations:
  - name: invite-to-survey
    trigger: { type: form, form: workshop-feedback, event: opened }
    actions:
      - name: people
        type: record
        operator: list
        props: { table: registrations }
      - name: invite
        type: loop
        operator: each
        props:
          items: '{{people.records}}'
          actions:
            - name: send
              type: email
              operator: send
              props:
                to: '{{loop.item.email}}'
                subject: Tell us how the workshop went
                body: 'The survey is open: {{trigger.data.shortUrls.[0]}}'
```

```text
=IMPORTDATA("https://app.acme.example/api/tables/registrations/views/everyone/feed.csv?key=…")
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                    | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-133 | With `VIDEO_ROOM_URL` set, the call route answers a member who may read the record a redirect to a room on that service, the same room for every reader of the record, another room for another record, and a room name holding no record id | ✅     |
| APP-AUTOMATION-CONNECTION-134 | The call route answers 401 to a visitor with no session, as every records route does, and 404 to an account that may not read the record, for a record that does not exist, and for a button whose action is not call                        | ✅     |
| APP-AUTOMATION-CONNECTION-135 | A table on a page draws a Join the call link on each row, and clicking it in a browser opens the room in a new tab                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-136 | Without `VIDEO_ROOM_URL` the page draws no call link, the route answers 404, and the config validates                                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-137 | A `VIDEO_ROOM_URL` that is not an http or https address, or an http address off this host, refuses the boot naming the variable                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-138 | The call route answers 404 to a member whose role may not read the button field, while an admin who may is sent to the room                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-139 | The redirect to a room is never stored by a cache and sends no referrer to the video service                                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-140 | A view with a feed answers its CSV address, with the right key, the rows and columns the readAs account's export of that view holds: the view's filter, sort and fields, that account's row rule and field permissions                       | ✅     |
| APP-AUTOMATION-CONNECTION-141 | The xlsx address of a feed listing xlsx answers a workbook of one sheet, a header row then one row per record, numbers as numbers and dates as dates                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-142 | A wrong key, no key, an unset key variable, a format the feed does not list, a readAs account that is banned or missing, and one the table's export permission does not admit each answer 404, as a view with no feed does                   | ✅     |
| APP-AUTOMATION-CONNECTION-143 | A new value of the key variable moves the feed: after a restart the old address answers 404 and the new one the rows                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-144 | A key variable shorter than 32 characters refuses the boot naming it, and a feed whose key is not an environment variable or whose readAs is not an address is refused at validate                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-145 | A feed answer is never cached, never indexed and sends no referrer, a view holding more rows than SOVRIUM_FEED_MAX_ROWS answers that many and says it was cut, and past 60 reads a minute a feed answers 429                                 | ✅     |
| APP-AUTOMATION-CONNECTION-146 | The server's request log never holds a feed key                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-147 | A reader of the table clicks Email this list, types two addresses, picks CSV and a message, and each address receives the view as a CSV attachment holding her rows, her message as text and her address as Reply-To                         | ✅     |
| APP-AUTOMATION-CONNECTION-148 | The same send in xlsx attaches a workbook of the view                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-149 | The attachment holds only what the sender may read: a field her role may not read is absent, and a row her row rule hides is absent                                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-150 | The email export route answers 401 with no session, and 404 to an account that may not read the table or that its export permission does not admit, and sends nothing                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-151 | More than ten addresses, an address holding a line break, or a malformed address is refused with 400 and nothing is sent, and past fifty addresses in an hour the sender is answered 429                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-152 | A view whose file exceeds SOVRIUM_EMAIL_EXPORT_MAX_BYTES is refused with 413 and nothing is sent, and a value of that variable outside its range refuses the boot naming it                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-153 | Each email export writes an audit entry naming the sender, the table, the view, the format and the number of addresses, and no address                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-154 | A form trigger with event opened runs once when the form's opensAt passes, its data holding the form's name, its address on the instance's origin, its short links and its closing instant, and its loop emails every person of a table      | ✅     |
| APP-AUTOMATION-CONNECTION-155 | Publishing a form the engine saw as a draft runs the opened automation once, and restarting the server does not run it again                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-156 | A form first seen already open runs nothing, and moving its opensAt to a later instant runs the opened automation once at that instant                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-157 | An opensAt passed while the server was stopped runs the opened automation at the next boot when the form is still open, and not once its closesAt has passed                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-158 | A form trigger without event runs on a submission and never on an opening, and one with event opened never runs on a submission                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-159 | On an app whose pages declare no openEmailExport action for the table, the email export route answers 404 to an account the export permission admits and sends nothing, and the same send goes out once a page declares the action           | ✅     |
| APP-AUTOMATION-CONNECTION-160 | An action naming one view sends that view only: a send naming another view, or no view, answers 404, and a format the action does not list answers 404, each sending nothing                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-161 | An account that may export the table but may not open the page declaring the action is answered 404 and nothing is sent, while one who may open the page sends                                                                               | ✅     |
| APP-AUTOMATION-CONNECTION-162 | A send naming one address twice, in two cases, sends one mail and counts one address, and an address longer than 254 characters is refused with 400                                                                                          | ✅     |
| APP-AUTOMATION-CONNECTION-163 | Past three mails to one address in an hour, whoever sends them, a send to that address is answered 429 and nothing is sent                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-164 | Past 200 addresses in an hour across every sender of the instance, a send is answered 429 before its file is built                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-165 | A send refused with 413 counts its addresses, so a sender who repeats it is answered 429 once her hour is spent                                                                                                                              | ✅     |
| APP-AUTOMATION-CONNECTION-166 | A view holding more rows than SOVRIUM_FEED_MAX_ROWS is refused with 413 when emailed, and nothing is sent                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-167 | A SOVRIUM_FEED_MAX_ROWS above 200000 refuses the boot naming the variable                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-168 | A feed's 60 reads a minute are counted once for its table and view, whichever spelling of its table or view the address uses                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-169 | A feed whose readAs account's address is not verified answers 404, and answers the rows once the address is verified                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-170 | A table whose name differs from its database name answers 404 at its database name on the records route and its rows at its name, while its feed answers at both                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-171 | An opening caught up at boot runs nothing when the form already holds its maxSubmissions answers, and runs once when the bound leaves room                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-172 | An email suppress step behind a form trigger with event opened validates, and behind a form trigger on submissions it is still refused                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-173 | The feed of a view filtered on a relative date holds the rows of the day it is read: a CSV of the confirmed registrations since yesterday lists those and no older one                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-176 | An email export whose body holds a name the route does not know, `viewId` for `view`, is refused with `400` naming it and nothing is sent, and one naming its view sends that view                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-177 | An email export button in a card's footer sends for the readers the page draws it for, in a container of that footer too, and a send by a reader it is not drawn for answers 404 and sends nothing                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/fields/field-types/advanced/button-field.ts` (`action: call`)
- **The record button routes**: `src/presentation/api/tables/record-button-handlers.ts`
- **The environment it reads**: `src/domain/models/process-env/` (a `video-room.ts` beside `sms-gateway.ts`)
- **E2E Spec**: `specs/automations/connections/office-suites.spec.ts`
- **Decision**: DEC-1466, amended by DEC-1470

### Unit contracts (DEC-1470)

- **Room name**: `sovrium-` and 32 letters `a` to `p`, one per hex digit of the first 16 bytes of the keyed hash; no digit ever appears.
- **Secret derivation**: the instance secret the room name is keyed by is derived once per process, not on every call.
- **Field permission**: the route answers `404` when the caller's role may not read the button field, before any record read.

### What the manual says about a call

- A room's address never changes while the instance's secret does not: someone who could once read the record keeps the room's address. Rotate `AUTH_SECRET` to move every room.
- The redirect is sent with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

### Implementation References: feeds, email export and form openings

- **Schema**: `src/domain/models/app/tables/views/feed.ts` (`views[].feed`), `src/domain/models/app/pages/components/action-client.ts` (`openEmailExport`), `src/domain/models/app/automations/trigger/form.ts` (`event`)
- **Routes**: `src/presentation/api/tables/` (the feed address beside the export route, and `POST /export/email`), sharing the export's row and column reading
- **XLSX**: the workbook writer the `document/generateXlsx` step already uses (`src/application/use-cases/automations/action-handlers/file/xlsx-write.ts`), hoisted to a shared module
- **Form openings**: a sweep beside the cron tick, and a table of the openings the engine has seen (one migration per dialect)
- **The environment it reads**: `SOVRIUM_FEED_MAX_ROWS` and `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` in `src/domain/models/process-env/`
- **Decisions**: DEC-1481 (feeds), DEC-1482 (email export), DEC-1483 (form openings)

### Unit contracts (feeds, email export and form openings)

- **The feed key** is compared with a constant-time comparison over byte strings of equal length (a key of another length is compared against a fixed-length digest, so the length leaks nothing), and the request logger replaces the `key` query value with `[redacted]` for every path ending in `/feed.csv` or `/feed.xlsx`.
- **`SOVRIUM_FEED_MAX_ROWS`** is an integer from 1 to 200,000, 50,000 when unset; **`SOVRIUM_EMAIL_EXPORT_MAX_BYTES`** an integer from 65,536 to 26,214,400 (25 MiB), 10,485,760 when unset. Both checked at boot, listed in the environment manual and `.env.example`.
- **The email export's message** is at most 2,000 characters, written as plain text and HTML-escaped in the HTML part; the subject is built from the sender's name and the table's label only, with line breaks removed.
- **The email export's hourly bounds** (DEC-1485) count, in memory and per process, over a sliding hour: addresses per account (50), addresses per instance (200), and mails per recipient (3), the last keyed by a hash of the lower-cased address. All three reserve when the send is attempted, before the file is built, so a send then refused with `413` keeps its reservation. Duplicates are removed after lower-casing, before counting. The subject is at most 200 characters, the sender's name cut to 100. With an unverified sender address the mail carries no `Reply-To`.
- **The email export's gate** (DEC-1485) walks every page's component tree, reusable components and layout chrome included, for an `openEmailExport` action naming the route's table (resolved as the button's table is), the send's view (none for none) and a listed format, on a page whose `access` admits the sender. The walk is built once per config and fails closed. A route reached without such an action answers the same `404` as a table that does not exist.
- **The CSV attachment** is written once into chunks and joined once: a 10 MiB file of 100,000 lines builds in under 500 ms and holds at most about twice the bound at its peak. The read asks for at most `SOVRIUM_FEED_MAX_ROWS` rows plus one, and a read that returns more is refused with `413` before any file is built.
- **A feed's reads** (DEC-1485): one in flight per feed (a second is answered `429` with `Retry-After: 1` while the first is answered); the 60-a-minute budget is keyed by the resolved table and view, and every address that resolves to no feed shares one budget. `readAs` is judged at each read by the same rule as a `runAs` account.
- **The table lookup** the records routes share answers a table's id or name only; the feed route alone also accepts the database name.
- **A form's opening** (DEC-1485): in one transaction, the claim row and one `queued` run row per enabled opened automation, marked as an opening's run; then the form is recorded seen open. A sweep (each tick, and the first after a boot) claims every queued opening run from `queued` to `running` by compare-and-set and starts it, admitted by flood protection as any run nobody started. If the transaction fails, nothing is recorded and the next sweep tries again. An opening on a form holding its `maxSubmissions` counted answers is recorded without a run.
- **A form's opening key** is `opensAt:<ISO instant>` or `published:<the apply that saw it published>`; the openings table holds the form name, the key and the instant, unique on the first two, and nothing about a person. Its rows are not exported or erased with a person because they name none.
- **The form-opening sweep** reads only forms with an `opensAt` at or before now and a `closesAt` not passed, and does nothing when no `event: opened` trigger exists.
- **Registration**: the audit action `records.export.emailed` carries its console label in English and French.

### What the manual says about feeds, email export and form openings

- A feed address is a secret: anyone who has it reads what `readAs` reads. Give the feed its own account, with only the rows and fields the spreadsheet needs, and move the key when a person who had the address leaves.
- A spreadsheet refreshes a feed on its own schedule (Google Sheets about every hour); Sovrium does not push to it.
- Emailing a view sends what you may read, as a file, from the instance's mail address; the recipients see your address as the one to reply to.
- An opened trigger runs on an opening it saw happen. A form added already open sends nothing; ship it as a draft or with an `opensAt` to invite people when it opens.
- An opening is never lost and never run twice: if the server stops at the moment a form opens, the invitations go at the next start. A form that already holds its `maxSubmissions` answers sends no invitation when it opens.
- The Email this list route exists only where a page declares the button: the page's audience, then the table's read and export permissions, decide who may send. A send counts against three hourly bounds, kept in memory: 50 addresses per account, 200 per instance, 3 mails to one address. They start empty when the server restarts, and each instance counts its own.
- A view emailed holds at most `SOVRIUM_FEED_MAX_ROWS` rows; a larger view is refused rather than cut.
- When the sender's address is not verified, the mail carries no reply address.
- A feed's `readAs` account must have a verified address and a role the app declares; otherwise the feed answers as if it did not exist.
- The feed's key is part of the address: the spreadsheet's vendor sees it, and it stays in the spreadsheet's history. Move the key when the address may have gone further than it should.
- A feed answers one read at a time; `SOVRIUM_FEED_MAX_ROWS` accepts at most 200,000.
- A feed's address may name the table by its database name (`workshop_registrations`), which needs no space in a spreadsheet formula. Every other route names a table by its id or its name.
