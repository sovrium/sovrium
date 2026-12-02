# Signing Evidence

> What a completed signing request leaves behind: the signed document, the proof file, the seal and timestamp, each signer's copy, and how long the evidence is kept.

When every signer has signed, the engine writes the signed PDF, the proof file and the status into the fields `output` names. Each signature lands in its signer's `signature` field.

```yaml
output: { signedFile: signed_pdf, proofFile: proof_pdf, status: signing_status }
evidence: { keep: 6y, basis: legal-obligation } # required on every flow
```

An administrator downloads a request's export and anyone checks it offline:

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" -o contract-ada.json \
  http://localhost:3000/api/signatures/requests/<request id>/export
sovrium signature verify contract-ada.json   # checks every file against the event log
```

:::details What the proof file holds

The proof file lists the request, both document fingerprints, each signer with her statement, instant and method, and every event in order. Its attached `evidence.json` is the authoritative record; the pages are a readable copy. A character the built-in font lacks prints as its code point, such as `U+674E`.

:::

## The seal and the timestamp

The seal shows the signed document left your server unchanged; a timestamp authority dates the event log from outside it. Set them in the environment:

```bash
SIGNATURE_SEAL_KEY="$(cat seal-key.pem)"
SIGNATURE_SEAL_CERT_CHAIN="$(cat seal-chain.pem)"
SIGNATURE_TSA_URL=https://timestamp.example.com
```

The signed document and proof file then carry a PAdES seal, and the status answers `sealed: true` and `timestamped: true`. **Signing Keys** lists the accepted keys.

:::details When a request is unsealed or stays `sealing`

- Without a seal key, a flow completes unsealed: `sealed: false`, and the proof file says so.
- A key the seal cannot use stops the server at start, with the reason.
- A self-signed certificate shows as untrusted in PDF readers. Use one from an authority they trust.
- An authority that does not answer, redirects or returns a token for another request leaves the request `sealing`. It is retried every minute and never completes without its timestamp. Signers are not held up.

:::

## Each signer's copy

When a request completes, each signer is mailed her own link to the signed document and the proof file. It works for 7 days and opens nothing else.

:::details When `sovrium signature verify` reports `untrusted`

A certificate chain that verifies but leads to a root the verifier was not given is reported `untrusted`, not failed. Set `SIGNATURE_SEAL_CERT_CHAIN` where it runs to trust your chain.

:::

## Keeping and erasing the evidence

`evidence.keep` is how long a request's evidence is kept, such as `6y` (365-day years), from when the request ends. `evidence.basis` records why. Within the hour after that, the evidence is deleted; the record stays.

:::details What survives until `keep` ends

The frozen and signed documents, the proof file and the event log survive deleting the record, the account or bucket files. No `file` step can delete or move them.

:::

An administrator erases one signer early:

```bash
curl -X POST -H "x-api-key: $SOVRIUM_API_KEY" -H 'Content-Type: application/json' \
  -d '{"signer": "employee"}' http://localhost:3000/api/signatures/requests/<request id>/erasures
```

:::details What an erasure removes

Her contact details, decline reason, codes and the values tying her to the log are deleted, and the log still verifies. Pages open on the record's table read it again and are sent nothing naming her or the record. The signed document and the proof file still carry the name she drew or typed until `keep` ends.

:::

:::details Accounts, exports and pads outside a flow

- A signer whose address an account holds is linked to it at send. The account's data export lists each signature, with what was signed, how, and the contact details kept. Deleting the account erases her from every request.
- A non-administrator, an unknown request and an unknown signer name all get the same not-found answer. Erasing twice changes nothing.
- A `signature-pad` signing a table field outside any flow has no retention of its own: deleting the record or the signer's account removes it.

:::
