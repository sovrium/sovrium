# Command-line Approval Page

> **Feature Area**: Authentication - Device Authorization
> **Schema**: `src/domain/models/app/auth/device-authorization.ts` (`auth.deviceAuthorization`, no new key), wire contracts `src/domain/models/api/auth/device/device-approval.ts`
> **API Routes**: `GET /device`, `GET /api/auth/device`, `POST /api/auth/device/approve`, `POST /api/auth/device/deny`, `POST /api/auth/device/decide`
> **E2E Specs**: `specs/authentication/device-approval-page.spec.ts`
> **Decision**: DEC-2065 (points 9, 10, 14, 26)
> **Status**: `[x]` Complete, on SQLite and on PostgreSQL

---

## Overview

`sovrium login` opens a browser at `/device` for a person to approve the sign-in. The engine answers every step and draws that page, for every app that lets its people sign in from the command line, with or without organisations.

What an approval gives is [Device Authorization](./device-authorization.md); this story draws it. The page is drawn for every app that declares the option, with or without organisations (DEC-2065, point 10).

---

## US-AUTH-DEVICE-APPROVAL-PAGE: A person approves the sign-in of her command line on a page the engine draws

**As a** developer whose users connect a program,
**I want to** have the page that approves it come with the option,
**so that** `sovrium login` works on the day I turn it on.

### Configuration

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  apiKeys: true
  deviceAuthorization: true
```

A page the app declares at `/device` takes its place, as the pages written before this one do.

### Where a sign-in lands is not this page

A signed-in person who opens `auth.landingPath` is sent on to the landing of her role. Set to `/device`, a page the app draws there would send her on before she can approve, and the code of its address would be lost. The page Sovrium draws lets her in, with a code in its address or without one: a request is approved as anywhere else, but her sign-in ends on a page asking for a code. In an app with organisations that address is refused ([Organisation Pages](./organization-pages.md)). In an app without, it is accepted, and `sovrium validate` prints:

> auth.landingPath is "/device", the page that approves the command line. One address cannot be both: either a signed-in person is sent on from it before she can approve, or her sign-in ends on a page asking for a code. Set auth.landingPath to another page of the app, and name "/device" as the defaultLanding of a role in auth.roles if she should arrive there.

### Acceptance Criteria

> **Status legend**: `[ ]` no spec yet, `⏳` RED (spec written, feature absent), `✅` GREEN.

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTH-DEVICE-APPROVAL-PAGE-001        | Opened with a code in its address, the page names the machine that asks, or none when the program named none, repeats the code in two halves as the computer shows it (`WDJB-MJHT`), says how long ago it was asked and with which address she is signed in, and says to approve only a sign-in she has just asked for                                                                                                                                                   | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-002        | Opened without a code it asks for one, read with or without its dash, and a code that is unknown, spent or past its time gives one same sentence that says to start again on the computer, above the same field left empty, where a mistake is mended                                                                                                                                                                                                                    | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-003        | A person signed out signs in and comes back with the same code; an API key is sent to sign in too, and approving or denying with one answers 404 while the request still waits                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-004        | Approved, the program receives a key that works, and the page says she may go back to the computer; denied, it receives a refusal and no key exists                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-005        | For a sign-in that returns by itself, either answer sends the browser back to the program                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-006        | A person of two organisations picks where it will work before she can approve, none being picked for her, and the key works there and not in the other                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-007        | A person of one organisation reads its name with nothing to pick                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-008        | A person of none is told that there is nothing for it to work in, and is offered no approval; "Close" closes the tab, or leads to where a sign-in lands when the browser keeps it open, and the request still waits                                                                                                                                                                                                                                                      | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-009        | What the program asked for is listed in words, tables and automations by their name in the app: the records it is held to, by their number, with what is linked to them, and the tables every organisation shares, which it still reads; the automations it may start; the one door it works through. Held to less than she can do, the list ends with what it will not do; otherwise it says it will do what she can do                                                 | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-010        | The name the program gives its key is shown before she approves, as text and never as markup                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-011        | In an app without organisations the page is the same less where it works, and its code and name are shown                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-012        | Opening the page approves nothing: a code in the address fills it, and only a press answers                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-013        | Two presses, or an answer given in another tab, end in one key at most, and the second reads that the request has been answered                                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-014        | A page the app declares at `/device` is served instead, with the code in its address                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-015        | Without `deviceAuthorization` the address is a missing page                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-016        | The page is kept by no shared cache, is not offered to search engines, and is not shown inside a page of another site                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-017        | In an app in French every word of the page is French                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-018        | The first person who opens a request signed in is the only one who can answer it, though opening it answers nothing; to anybody else its code reads as one that no longer works, with nothing of the request, and the first still finds it waiting                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-019        | A request held to a record she cannot open is not approved: the page says why without saying what the record is, the request still waits, and she may deny it                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-020        | After five codes that name nothing for her within half an hour, counted by network address together with those asked of `GET /api/auth/device`, every code that is not already hers reads that too many were tried, whether it exists or not, and none is claimed; her own request opens however often she loads it                                                                                                                                                      | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-021        | In an app without organisations, an `auth.landingPath` of `/device` is accepted, and `sovrium validate` prints one warning that names the key, says that one address cannot be both where a sign-in lands and where the command line is approved, and gives the way out: another `landingPath`, and `/device` as the `defaultLanding` of a role; a person who opens a request on the page Sovrium draws there is not sent on to the landing of her role, and approves it | ✅     |
| APP-AUTH-DEVICE-APPROVAL-PAGE-REGRESSION | A person signs in the command line: she signs in, picks her organisation among two, reads the limits, approves, and the key works; a second request is denied                                                                                                                                                                                                                                                                                                            | ✅     |

### Words

The key of each sentence in the engine's words, and its English. A part in braces is filled in.

| Key                                | English                                                                                                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `deviceApproval.title`             | Sign in the command line on {device}?                                                                       |
| `deviceApproval.title.unnamed`     | Sign in the command line?                                                                                   |
| `deviceApproval.enter.title`       | Enter the code                                                                                              |
| `deviceApproval.enter.body`        | The command line shows it when it asks you to sign in.                                                      |
| `deviceApproval.enter.label`       | Code shown on the computer                                                                                  |
| `deviceApproval.enter.continue`    | Continue                                                                                                    |
| `deviceApproval.gone`              | This code no longer works. Start again on the computer.                                                     |
| `deviceApproval.tooMany`           | Too many codes were tried. Wait half an hour, then start again on the computer.                             |
| `deviceApproval.askedNow`          | Asked just now                                                                                              |
| `deviceApproval.asked`             | Asked {moment}                                                                                              |
| `deviceApproval.keyName`           | Its key will be named “{name}”                                                                              |
| `deviceApproval.warning`           | Only approve if you just asked for it on that computer.                                                     |
| `deviceApproval.code`              | Code {code}                                                                                                 |
| `deviceApproval.worksIn`           | It will work in                                                                                             |
| `deviceApproval.worksInOne`        | It will work in {organization} only.                                                                        |
| `deviceApproval.may`               | It will be able to                                                                                          |
| `deviceApproval.may.read`          | Read {tables}                                                                                               |
| `deviceApproval.may.change`        | Change {tables}                                                                                             |
| `deviceApproval.may.all`           | Do everything you can do yourself                                                                           |
| `deviceApproval.may.readAll`       | Read everything you can read                                                                                |
| `deviceApproval.may.records.one`   | 1 record of {table} and what is linked to it                                                                |
| `deviceApproval.may.records.many`  | {count} records of {table} and what is linked to them                                                       |
| `deviceApproval.may.start`         | Start {automations}                                                                                         |
| `deviceApproval.may.quoted`        | “{name}”                                                                                                    |
| `deviceApproval.may.startAny`      | Start any automation you can start                                                                          |
| `deviceApproval.may.onlyAssistant` | Only through an AI assistant                                                                                |
| `deviceApproval.may.onlyApi`       | Never through an AI assistant                                                                               |
| `deviceApproval.may.nothingElse`   | Nothing else, whatever your role                                                                            |
| `deviceApproval.approve`           | Approve                                                                                                     |
| `deviceApproval.deny`              | Deny                                                                                                        |
| `deviceApproval.unreachable`       | It is limited to something you cannot open, so you cannot approve it.                                       |
| `deviceApproval.approved.title`    | You can go back to the computer                                                                             |
| `deviceApproval.approved.body`     | The command line finishes signing in by itself.                                                             |
| `deviceApproval.denied.title`      | Nothing was allowed                                                                                         |
| `deviceApproval.denied.body`       | The command line gets no key. You can close this page.                                                      |
| `deviceApproval.answered.title`    | This request has been answered already                                                                      |
| `deviceApproval.answered.body`     | The first answer stands. To change it, start again on the computer.                                         |
| `deviceApproval.none.title`        | You do not belong to any organisation yet                                                                   |
| `deviceApproval.none.body`         | There is nothing for it to work in. Ask the owner of yours to invite you, then start again on the computer. |
| `deviceApproval.none.close`        | Close                                                                                                       |

- `{moment}` is told as a time gone by, "3 minutes ago", in the language of the page: a request lives half an hour, so it needs no date and no time zone.
- `may.records.*` fills `{tables}` in "Read" and in "Change": a key held to records also reaches the records linked to them.
- "Read {tables}" also has a line of its own, after the records, for the tables every organisation shares: a key held to records reads them whole.
- The lines say the most the key will do. Each thing it does is also held to what she may do herself, so "Change" may name records her own role cannot change.
- `{code}` is written in two halves with a dash, and so is the example in the field. The address of the page keeps the code as the program received it.
- "Start any automation you can start" is for a key that may change records and is held to those alone, in an app with an automation to start: the run it starts is held to them too.
- "Read everything you can read" is for a key that only reads, and for one held to automations: neither is held to records.
- "Signed in as {email}." is `organizations.choose.signedInAs`, the sentence of the choosing page.
- `{automations}` is the list of their names, each written as `may.quoted` says: Start “Send the invoices” and “Close the month”. The name of the key is quoted too: the program wrote it, not the app.
- "Nothing else, whatever your role" closes the list of a key that only reads or that is held to records or automations. A key that does all she can do, through one door or both, has no such line.
- No "Sign out" beside the address: the request is hers from the moment she opens it, and another account would find its code dead.

### What may not grow

Nothing of any other page: this one is served on its own address with its own form.

### Implementation References

- **The address the command opens**: `src/infrastructure/auth/better-auth/plugins/device-authorization.ts`
- **What the page reads and sends**: `src/domain/models/api/auth/device/device-approval.ts`
- **The page of a connected app, whose look it shares**: `oauth-server/`
