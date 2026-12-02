# Signing Flows

> Ask people to sign the PDF a record holds, each through a link of her own, and keep an evidence file of every step. What a flow produces is a simple electronic signature with an evidence file.

Declare a signing flow under `signatures`, and a `signature/send` step asks people to sign the PDF a record holds, each through her own link. The engine keeps an evidence file of every step.

```yaml
name: hr-app
tables:
  - id: 1
    name: contracts
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: employee_name, type: single-line-text }
      - { id: 3, name: employee_email, type: email }
      - { id: 4, name: draft_pdf, type: single-attachment }
      - { id: 5, name: employee_signature, type: signature }
      - { id: 6, name: signed_pdf, type: single-attachment }
      - { id: 7, name: proof_pdf, type: single-attachment }
      - { id: 8, name: signing_status, type: single-line-text }
pages:
  - name: contract_signing
    path: /sign/:token
    components:
      - type: text
        element: h1
        content: Sign your contract
signatures:
  - name: employment_contract
    table: contracts
    document: { field: draft_pdf }
    statement: I have read and accept $record.title.
    expires: 30d
    surface: { page: contract_signing, fields: [title] }
    signers:
      - name: employee
        email: $record.employee_email
        displayName: $record.employee_name
        field: employee_signature
        placement: { page: last, at: { x: 320, y: 640 }, width: 180 }
    output: { signedFile: signed_pdf, proofFile: proof_pdf, status: signing_status }
    evidence: { keep: 6y, basis: legal-obligation }
```

What a flow produces is a simple electronic signature with an evidence file. It does not check identity documents or make an advanced or qualified signature; use a signature provider through a connection for those.

<!-- sovrium:options SignatureFlowSchema depth=3 -->

## Starting and cancelling a request

```yaml
automations:
  - name: send-contract
    trigger: { type: record, table: contracts, events: [create] }
    actions:
      - name: send
        type: signature
        operator: send
        props: { flow: employment_contract } # recordId defaults to the run's record
```

When the request is sent, the document, each signer's statement (in her language) and her contact details are copied and frozen, so editing the record never redirects a link. `signature/send` outputs `{ requestId, status }`, never a link or an address.

`signature/cancel` stops a record's open request: unused links stop working, and signatures already given stay in the evidence. It outputs `{ cancelled: true, requestId, status }`, or `{ cancelled: false }` with no open request. A signer can also decline from the signing page.

:::details When `signature/send` fails

It fails with `error.code`, readable by a later step after `continueOnError`:

- `request-open`: the record already has an open request for this flow.
- `document-missing`, `document-too-large` (over 25 MiB), `document-too-many-pages` (over 500), `document-malformed`, `document-encrypted`, `document-signed`, `document-active-content` (scripts) or `document-hidden-content` (switchable layers).
- `signer-contact-missing`.
- A `placement` on a page past the end, or a `pdfField` the PDF lacks, refuses the send before anything is mailed.

The engine alone writes the flow's fields. A form, the records API or a step writing them is refused, and so is a write to the document field while a request is open.

:::

:::details What a cancel reason keeps

The optional `reason` is recorded in the evidence and passed to `signature` triggers. It is kept in clear until `evidence.keep` ends, even after the signer is erased, so keep personal details out of it. A signer opening a cancelled link sees the not-found page, with no reason.

:::

A `signature` trigger names a `flow` and an `event`: `sent`, `signed`, `declined`, `cancelled`, `completed`, `sealed` or `expired`. Its run reads `$trigger.signature.requestId`, `event`, `status`, the `signer` and `reason` where they apply, and `$trigger.record`. `GET /api/signatures/requests/:requestId` answers where a request stands to whoever may read its record.

## The signing page

`surface.page` names your page with a `:token` segment, such as `/sign/:token`. A link needs no account: it opens a signing session of at most thirty minutes and replaces the token in the address. The link works again until its signer signs or declines, or the request ends.

| Reference                        | What it prints                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------- |
| `$signing.signer.displayName`    | The signer's name, as the request was sent to her                                 |
| `$signing.signer.status`         | `waiting`, `sent`, `signed` or `declined`                                         |
| `$signing.statement`             | The statement as frozen for her at send, in her language                          |
| `$signing.request.status`        | The request status: `sent`, `in-progress`, `sealing`, `completed` and so on       |
| `$signing.request.expiresAt`     | When unused links stop working                                                    |
| `$signing.document.url`          | The address of the frozen document, valid in this signing session only            |
| `$signing.document.hash`         | The fingerprint of the frozen document                                            |
| `$signing.document.pages`        | Its number of pages                                                               |
| `$signing.verification.required` | The channels the flow verifies                                                    |
| `$signing.verification.verified` | The channels already verified in this session                                     |
| `$signing.record.<field>`        | A field of the record, read as it stands now, only when `surface.fields` lists it |

A `signature-pad` or a form field bound to the flow signs as the session's signer. The session opens nothing else, not even the records API.

:::details When the signing page shows not found

- An unknown, expired, used or withdrawn link, or the page reached without a session, by an administrator or at its plain path. The page names nothing of the request.
- Twenty dead links from one network address within an hour: every link from that address shows not found until the hour passes.
- A code request, signature or decline posted from another site answers `403`, on a local server too.
- A `$signing.record.<field>` not listed in `surface.fields` prints nothing.

:::

## Verifying the signer

Without `verify`, holding the link is the only check. `verify.email` sends a one-time code to the frozen address; `verify.sms` texts one through the named connection. Every declared channel is required, and `SIGNATURE_OTP_SECRET` must be set.

The page asks for a code with `POST /api/signatures/challenge` and `{ "channel": "email" }`. The answer shows the address masked (`a•••@example.com`), the challenge id and its timing. The signature then carries the challenge id and the six-digit code. With both channels, the email code comes first.

| Limit                        | Value                                         | Refused with             |
| ---------------------------- | --------------------------------------------- | ------------------------ |
| A code is valid              | 10 minutes                                    | `CODE_EXPIRED`           |
| Between two codes            | 60 seconds                                    | `RESEND_TOO_SOON`        |
| Codes per signer and request | 3                                             | `TOO_MANY_CODES_SENT`    |
| Codes per network address    | 10 an hour, across every request              | `TOO_MANY_CODES_SENT`    |
| Codes tried per signer       | 5 per request, across every code she received | `TOO_MANY_CODE_ATTEMPTS` |

:::details When a code or a signature is refused

- No code: `VERIFICATION_REQUIRED`. A wrong, reused or other request's code: `CODE_INVALID`, without saying how many tries remain.
- The fifth wrong code locks her verification for the request. Send the request again.
- With `verify.sms`, every signer needs a phone in international format at send, or the send is refused. Texts have their own budgets, with the same numbers.
- `SMS_UNAVAILABLE` (`503`): the provider cannot take the message. Nothing is recorded, and she may ask again after a minute.
- Counts survive a restart. Only a keyed digest of each code is stored, never the code.

:::

## Order, expiry and reminders

`order: sequential` (the default) sends each link once the previous signer has signed; `parallel` sends all at once. A request expires `expires` after it was sent, 30 days by default.

`reminders` mails a signer whose turn has come every `every`, at most `max` times. Each reminder carries a new link, and earlier links then show not found. None goes out once the request has ended.

## Where each mark goes

`placement` puts a visible mark on the signed document. `pdfField` fills a signature field the PDF already has. `page` and `at` place the mark's top-left corner in points from the page's top-left (1/72 inch), `width` points wide (180 by default); `page: last` is the last page. A signer without `placement` appears in the proof file only.

The mark shows her drawn signature or typed name, and the day she signed. It is added as a new revision, so the copy everyone signed stays intact at the start of the file.

**Signing Evidence** covers the signed document, the proof file, the seal, and how long evidence is kept.
