# Collect signatures on a document

> Ask the people a record names to sign its PDF from a link of their own, verify them by email code, and keep the evidence file until its retention ends.

A signing flow mails the person a record names a link to sign its PDF, without an account, and keeps an evidence file you can check years later. It produces a simple electronic signature.

## 1. Declare the flow

This config is complete: the table, the page signers land on, the flow, and an automation that sends a request when a contract is created.

```yaml
name: contracts-app
auth:
  strategies:
    - type: emailAndPassword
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
        content: $signing.record.title
      - type: text
        element: p
        content: $signing.signer.displayName
      - type: signature-pad
        field: employee_signature
        statement: $signing.statement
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
      - name: send
        type: signature
        operator: send
        props: { flow: employment_contract }
```

Run `sovrium validate app.yaml`. It checks every name the flow uses, and that the page path carries a `:token` segment.

:::details When you need an advanced or qualified signature

A signing flow produces a simple electronic signature. For an advanced or qualified one, use a signature provider through a connection.

:::

## 2. Set the environment

```bash
BASE_URL=https://contracts.example.com
SMTP_HOST=smtp.example.com
SMTP_USER=contracts@example.com
SMTP_PASS=<the mailbox password>
SIGNATURE_OTP_SECRET=<openssl rand -hex 32>
```

Links go out by email, so the server needs a mail transport and its public address. Without `SIGNATURE_OTP_SECRET`, a config with `verify` refuses to start and names the flow.

## 3. Send a request

Create a contract with a PDF in `draft_pdf` and an address in `employee_email`. The automation runs and the employee receives a link.

:::details When a request is open, or `signature/send` fails

- **While the request is open, a write to `draft_pdf` is refused.** `signed_pdf`, `proof_pdf`, `signing_status` and the `signature` field are written by the engine only.
- **The step fails with a code** when the record has no document, the PDF is refused (encrypted, already signed, too large, carrying scripts), or a signer has no address. [Signing Flows](/en/docs/signing-flows) lists every code.

:::

## What the signer sees

The link opens `contract_signing` without an account. The page shows the frozen statement and a link to the document, asks for the code mailed to her, then lets her draw or type her signature. She can also decline, with a reason.

An unknown, expired, used or withdrawn link shows one neutral page that names nothing of the request.

## 4. Follow the request

A `signature` trigger runs on each event: `sent`, `signed`, `declined`, `cancelled`, `completed`, `sealed` or `expired`. To tell the team when a contract is fully signed:

```yaml
automations:
  - name: contract-signed
    trigger: { type: signature, flow: employment_contract, event: completed }
    actions:
      - name: notify
        type: email
        operator: send
        props:
          to: hr@example.com
          subject: A contract was signed
          template: { inline: '<p>Request {{requestId}} is complete.</p>' }
          data: { requestId: '{{trigger.signature.requestId}}' }
```

A `signature/cancel` step withdraws a record's open request. Its optional reason goes in the evidence; the signer never sees it.

## 5. Seal and timestamp the result

On completion, the engine writes the signed PDF, each mark at its `placement`, and the proof file. To prove both left your server unchanged, set the organisation's seal. To anchor the evidence in time, set a timestamp authority. Both are environment variables, described in [Signing Keys](/en/docs/signing-keys).

## Keep, erase and verify

The evidence is kept for `evidence.keep` after the request ends (six years here), then deleted within the hour. An administrator downloads a request's export from `GET /api/signatures/requests/<request id>/export`, and anyone holding it checks it offline:

```bash
sovrium signature verify contract-export.json
```

See [Verifying a Signing Export](/en/docs/signature-verify) for what each check proves.

:::details Erasing a signer before `keep` ends

- Her contact details and the values that tie her to the log go. The log still verifies.
- The signed document and the proof file keep the name she signed with until `keep` ends.
- An administrator erases the signer of any request, including one whose record is deleted.
- An operator who is not an administrator erases only on a request whose page she may open. Any other request answers as not found, and nothing is erased.
- The evidence (`…/evidence`) and the export answer a console reader only when the request's page opens for her.

:::
