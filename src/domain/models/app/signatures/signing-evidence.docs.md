# Signing Evidence

> What a completed signing request leaves behind: the signed document, the proof file, the seal and timestamp, and each signer's copy.

Use when the person asks: "where is the signed contract?", "download the proof of signature", "seal the signed PDF", "check a signing export offline".

## Operation

No operation ships for this yet: edit the config below, and set the environment for the seal.

## Config

When every signer has signed, the engine writes the signed PDF, the proof file and the status into the fields `output` names; each signature lands in its signer's `signature` field:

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
    evidence: { keep: 6y, basis: legal-obligation } # required on every flow
```

The seal shows the signed document left your server unchanged; a timestamp authority dates the event log from outside it:

```bash
SIGNATURE_SEAL_KEY="$(cat seal-key.pem)"
SIGNATURE_SEAL_CERT_CHAIN="$(cat seal-chain.pem)"
SIGNATURE_TSA_URL=https://timestamp.example.com
```

The signed document and proof file then carry a PAdES seal, and the status answers `sealed: true` and `timestamped: true`. **Signing Keys** lists the accepted keys.

## Constraints on the proof file and copies

- The proof file lists the request, both document fingerprints, each signer with her statement, instant and method, and every event in order. Its attached `evidence.json` is the authoritative record; the pages are a readable copy.
- A character the built-in font lacks prints as its code point, such as `U+674E`.
- When a request completes, each signer is mailed her own link to the signed document and the proof file. It works for 7 days and opens nothing else.
- The signed document and the proof file open for whoever reads the record and the field each is in, and for administrators. Anyone else gets `404`, even from a public bucket. A bucket listing leaves them out.

## Constraints on the seal

- Without a seal key, a flow completes unsealed: `sealed: false`, and the proof file says so.
- A key the seal cannot use stops the server at start, with the reason.
- A self-signed certificate shows as untrusted in PDF readers. Use one from an authority they trust.
- An authority that does not answer, redirects or returns a token for another request leaves the request `sealing`. It is retried every minute and never completes without its timestamp. Signers are not held up.
- A certificate chain that verifies but leads to a root the verifier was not given is reported `untrusted` by `sovrium signature verify`, not failed. Set `SIGNATURE_SEAL_CERT_CHAIN` where it runs to trust your chain.

## Prove it live

An administrator downloads a request's export, then anyone checks it offline:

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" -o contract-ada.json \
  http://localhost:3000/api/signatures/requests/<request id>/export
sovrium signature verify contract-ada.json   # checks every file against the event log
```
