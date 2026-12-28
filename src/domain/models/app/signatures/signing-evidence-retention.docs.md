# Keeping and Erasing Signing Evidence

> How long a signing request's evidence is kept, what survives a deleted record or account, and how an administrator erases one signer early.

Use when the person asks: "how long do we keep signed contracts?", "delete a signer's personal data", "the employee asked to be forgotten", "what happens to signatures when I delete the record?".

## Operation

No operation ships for this yet: edit the config below, and call the erasure route.

## Config

`evidence.keep` is how long a request's evidence is kept, from when the request ends; `evidence.basis` records why:

```yaml
tables:
  - name: contracts
    fields:
      - { id: 1, name: employee_email, type: email }
      - { id: 2, name: draft_pdf, type: single-attachment }
      - { id: 3, name: employee_signature, type: signature }
      - { id: 4, name: signed_pdf, type: single-attachment }
      - { id: 5, name: proof_pdf, type: single-attachment }
      - { id: 6, name: signing_status, type: single-line-text }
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
    output: { signedFile: signed_pdf, proofFile: proof_pdf, status: signing_status }
    evidence: { keep: 6y, basis: legal-obligation } # required on every flow; 6y is six 365-day years
```

An administrator erases one signer early:

```bash
curl -X POST -H "x-api-key: $SOVRIUM_API_KEY" -H 'Content-Type: application/json' \
  -d '{"signer": "employee"}' http://localhost:3000/api/signatures/requests/<request id>/erasures
```

## Constraints on keeping

- Within the hour after `keep` ends, the evidence is deleted; the record stays.
- Until then the frozen and signed documents, the proof file and the event log survive deleting the record, the account or bucket files. No `file` step can delete or move them.
- A `signature-pad` signing a table field outside any flow has no retention of its own: deleting the record or the signer's account removes it.

## Constraints on erasing

- In an app serving several customer organisations (**Organizations**), an administrator working in one, or her key naming it, erases a signer of that one's requests and reads their evidence and export; another's answer `404`. Staff working in none do so for any request.
- An erasure deletes her contact details, decline reason, codes and the values tying her to the log, and the log still verifies.
- The automation run her signature or refusal started is emptied: its steps and timings stay, her decline reason and every other value go. The other signers' runs stay.
- Pages open on the record's table read it again and are sent nothing naming her or the record.
- The signed document and the proof file still carry the name she drew or typed until `keep` ends.
- A signer whose address an account holds is linked to it at send. The account's data export lists each signature, with what was signed, how, and the contact details kept. Deleting the account erases her from every request.
- A non-administrator, an unknown request and an unknown signer name all get the same not-found answer. Erasing twice changes nothing.
- A cancel `reason` is kept in clear until `keep` ends, even after the signer is erased.

## Prove it live

Erase `employee` from a completed request, then run `sovrium signature verify` on a fresh export: it still verifies, and the export no longer holds her address.
