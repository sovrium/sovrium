# Verifying a Signing Export

> Check the evidence of a signing request with no server, no database and no network: every file, every event of the chain, the document each signer signed, and the seal and timestamp when there are any.

Use when the person asks: "prove this contract was not changed after signing", "check the signature file the client sent me", "is this signed document genuine?".

## Operation

No operation ships for this: anyone holding a signing export runs, on any machine with the binary. It never contacts the server that produced the export.

```console
$ sovrium signature verify contract-ada.json
manifest    pass
files       pass
chain       pass
document    pass
signatures  pass
seal        absent
timestamp   absent

5 events, 0 erasures
Valid: no check failed (each passed, is absent or is untrusted)
```

`Usage: sovrium signature verify <export> [--json]`. An administrator downloads the export from `GET /api/signatures/requests/<id>/export`: one JSON document holding `evidence.json` and every file it covers (the frozen document, the signed document, the proof file, each signer's mark), each with its role, SHA-256 and base64 bytes.

## What it checks

Each check answers `pass`, `fail`, `absent` or `untrusted`; the export is valid when none fails.

1. **manifest**: a signing export this binary reads.
2. **files**: every file's bytes match its recorded SHA-256, and an event of the chain recorded that hash. Replacing both bytes and hash still fails.
3. **chain**: events are numbered 1, 2, 3…, each links to the previous event's hash and matches its own. Changing, removing or swapping an event fails.
4. **document**: the frozen document matches the fingerprint the signers signed. A signature on a record field signs no document: `absent`.
5. **signatures**: every signing event names a signer of the request, signed that fingerprint, and its mark is in the export.
6. **seal**: `absent` when not sealed. Otherwise the signed document and the proof file each carry a valid signature made with the certificate the `sealed` event recorded, plus a timestamp at level B-T.
7. **timestamp**: `absent` when not timestamped. Otherwise the `completed` event's token stamps an earlier event's hash, verifies, and comes from a certificate allowed to stamp time.

A failure prints its reason (`files       fail  signed.pdf does not match its SHA-256`). `--json` prints `valid`, `requestId`, `events`, `erasures` and `checks`, each with `check`, `outcome` and, on failure, `detail`.

## Constraints

- `untrusted`: the certificate chain verifies but leads to a root this verifier was not given. The report names the root and its SHA-256 fingerprint; compare it with the one its owner publishes. To trust it, set `SIGNATURE_SEAL_CERT_CHAIN` where the command runs: every certificate in it is trusted.
- Exit `0`: no check failed. `1`: a check failed, the file is not an export or is larger than 1 GiB, or there is no such file. `2`: no `verify`, or no export path.
- An event's hash is the SHA-256 of the canonical JSON (keys sorted, no whitespace) of its `requestId`, `seq`, `type`, `at`, `signer`, `data` and `prevHash`. The first `prevHash` is 64 zeros.
- The chain holds no signer's name, address, phone, network address or browser in clear, only salted SHA-256 commitments. Erasing a signer deletes the salts and data and appends an `erased` event; the chain still verifies and the report counts the erasure. Documents and marks are deleted when the flow's `evidence.keep` retention ends.
- It proves the export is the one the server recorded, unchanged, not who ran the server: a timestamp from an independent authority anchors the chain outside it. A signing flow produces a simple electronic signature with an evidence file.

## Prove it live

On an untouched export the last line reads `Valid: no check failed`; change one byte of a file and `files` reports `fail`, exit 1.
