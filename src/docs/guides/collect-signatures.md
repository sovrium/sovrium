# Collect signatures on a document

> Ask the people a record names to sign its PDF from a link of their own, verify them by email code, and keep the evidence file until its retention ends.

Use when the person asks: "send the contract to the employee to sign", "get this PDF signed online", "an e-signature like the big signing services, on my own server", "the client must sign the quote before we start".

## Operation

No operation ships for this yet: edit the config below. A signing flow mails the person a record names a link to sign its PDF, without an account, and keeps an evidence file you can check years later. It produces a simple electronic signature.

## Config

Complete: the table, the page signers land on, the flow, and an automation that sends a request when a contract is created.

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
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
    path: /sign/:token # signers land here; the :token segment is required
    components:
      - { type: text, element: h1, content: $signing.record.title }
      - { type: text, element: p, content: $signing.signer.displayName }
      - { type: signature-pad, field: employee_signature, statement: $signing.statement }
signatures:
  - name: employment_contract
    table: contracts
    document: { field: draft_pdf }
    statement: I have read and accept $record.title.
    expires: 30d
    reminders: { every: 3d, max: 4 }
    verify: { email: true }
    surface: { page: contract_signing, fields: [title] }
    signers:
      - name: employee
        email: $record.employee_email
        displayName: $record.employee_name
        field: employee_signature
        placement: { page: last, at: { x: 320, y: 640 }, width: 180 }
    output: { signedFile: signed_pdf, proofFile: proof_pdf, status: signing_status }
    evidence: { keep: 6y, basis: legal-obligation }
automations:
  - name: send-contract
    trigger: { type: record, table: contracts, events: [create] }
    actions:
      - { name: send, type: signature, operator: send, props: { flow: employment_contract } }
```

## Set the environment

Links go out by email, so the server needs a mail transport and its public address:

```bash
BASE_URL=https://contracts.example.com
SMTP_HOST=smtp.example.com
SMTP_USER=contracts@example.com
SMTP_PASS=<the mailbox password>
SIGNATURE_OTP_SECRET=<openssl rand -hex 32>
```

## Constraints

- `sovrium validate app.yaml` checks every name the flow uses, and that the page path carries a `:token` segment.
- Without `SIGNATURE_OTP_SECRET`, a config with `verify` refuses to start and names the flow.
- While the request is open, a write to `draft_pdf` is refused. `signed_pdf`, `proof_pdf`, `signing_status` and the `signature` field are written by the engine only.
- The `signature/send` step fails with a code when the record has no document, the PDF is refused (encrypted, already signed, too large, carrying scripts), or a signer has no address. **Signing Flows** lists every code.
- A signing flow produces a simple electronic signature. For an advanced or qualified one, use a signature provider through a connection.

## Prove it live

Create a contract with a PDF in `draft_pdf` and an address in `employee_email`. The automation runs and the employee receives a link that opens `contract_signing` without an account. **Follow, Seal and Verify Signatures** covers what she sees and what happens next.
