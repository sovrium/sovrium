# Sending a Signing Request

> Start a signing request from an automation, cancel it, and run steps when someone signs, declines or the request completes.

Use when the person asks: "send the contract for signature when it is created", "cancel the signature request", "notify me when the contract is signed", "why did the signature request fail?".

## Operation

No operation ships for this yet: edit the config below.

## Config

A `signature/send` step names the flow; the record is the run's own:

```yaml
tables:
  - name: contracts
    fields:
      - { id: 1, name: employee_email, type: email }
      - { id: 2, name: draft_pdf, type: single-attachment }
      - { id: 3, name: employee_signature, type: signature }
      - { id: 4, name: signed_pdf, type: single-attachment }
      - { id: 5, name: proof_pdf, type: single-attachment }
pages:
  - {
      name: contract_signing,
      path: /sign/:token,
      components: [{ type: text, content: $signing.statement }],
    }
signatures:
  - name: employment_contract
    table: contracts
    document: { field: draft_pdf }
    statement: I accept this contract.
    surface: { page: contract_signing }
    signers: [{ name: employee, email: $record.employee_email, field: employee_signature }]
    output: { signedFile: signed_pdf, proofFile: proof_pdf }
    evidence: { keep: 6y, basis: legal-obligation }
automations:
  - name: send-contract
    trigger: { type: record, table: contracts, events: [create] }
    actions:
      - { name: send, type: signature, operator: send, props: { flow: employment_contract } } # recordId defaults to the run's record
```

`signature/send` outputs `{ requestId, status }`, never a link or an address. `signature/cancel` outputs `{ cancelled: true, requestId, status }`, or `{ cancelled: false }` with no open request.

## Constraints on sending and cancelling

- When the request is sent, the document, each signer's statement (in her language) and her contact details are copied and frozen, so editing the record never redirects a link.
- `signature/send` fails with `error.code`, readable by a later step after `continueOnError`: `request-open` (the record already has an open request for this flow), `document-missing`, `document-too-large` (over 25 MiB), `document-too-many-pages` (over 500), `document-malformed`, `document-encrypted`, `document-signed`, `document-active-content` (scripts), `document-hidden-content` (switchable layers), or `signer-contact-missing`.
- A `placement` on a page past the end, or a `pdfField` the PDF lacks, refuses the send before anything is mailed.
- `signature/cancel` stops a record's open request: unused links stop working, and signatures already given stay in the evidence. A signer can also decline from the signing page.
- A cancel's optional `reason` is recorded in the evidence and passed to `signature` triggers. It is kept in clear until `evidence.keep` ends, even after the signer is erased, so keep personal details out of it. A signer opening a cancelled link sees the not-found page, with no reason.

## Constraints on reacting to a request

- A `signature` trigger names a `flow` and an `event`: `sent`, `signed`, `declined`, `cancelled`, `completed`, `sealed` or `expired`.
- Its run reads `$trigger.signature.requestId`, `event`, `status`, the `signer` and `reason` where they apply, and `$trigger.record`.
- `GET /api/signatures/requests/:requestId` answers where a request stands to whoever may read its record.

## Prove it live

Create a contract: the run's `send` step outputs a `requestId`, and `GET /api/signatures/requests/<request id>` answers `status: sent`.
