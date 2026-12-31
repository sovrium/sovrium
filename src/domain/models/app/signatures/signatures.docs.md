# Signing Flows

> Ask people to sign the PDF a record holds, each through a link of her own, and keep an evidence file of every step. What a flow produces is a simple electronic signature with an evidence file.

Use when the person asks: "have employees sign their contract", "send the quote for signature", "collect two signatures in order", "remind people who have not signed yet".

## Operation

No operation ships for this yet: edit the config below.

## Config

Declare a signing flow under `signatures`; a `signature/send` step then asks people to sign the PDF a record holds:

```yaml
tables:
  - name: contracts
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
  - {
      name: contract_signing,
      path: /sign/:token,
      components: [{ type: text, element: h1, content: Sign your contract }],
    }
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

## Constraints on the flow

- A flow produces a simple electronic signature with an evidence file. It does not check identity documents or make an advanced or qualified signature; use a signature provider through a connection for those.
- The engine alone writes the flow's fields. A form, the records API or a step writing them is refused, and so is a write to the document field while a request is open.
- `order: sequential` (the default) sends each link once the previous signer has signed; `parallel` sends all at once.
- A request expires `expires` after it was sent, 30 days by default.
- `reminders` mails a signer whose turn has come every `every`, at most `max` times. Each reminder carries a new link, and earlier links then show not found. None goes out once the request has ended.

## Constraints on where each mark goes

- `placement` puts a visible mark on the signed document. `pdfField` fills a signature field the PDF already has. A signer without `placement` appears in the proof file only.
- `page` and `at` place the mark's top-left corner in points from the page's top-left (1/72 inch), `width` points wide (180 by default); `page: last` is the last page.
- The mark shows her drawn signature or typed name, and the day she signed. It is added as a new revision, so the copy everyone signed stays intact at the start of the file.
- When the document cannot show her drawing, the mark holds her name and the day instead. The request still completes, and the evidence keeps the drawing as she gave it.

## Prove it live

Create a contract with a PDF and an automation that runs `signature/send` (**Sending a Signing Request**): the employee receives a link, and after she signs, `signing_status` reads `completed` and `signed_pdf` holds the marked copy.

<!-- sovrium:options SignatureFlowSchema depth=3 -->
