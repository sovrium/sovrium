# Verifying a Signing Export

> Check the evidence of a signing request with no server, no database and no network: every file, every event of the chain, the document each signer signed, and the seal and timestamp when there are any.

Anyone holding a signing export can check it on any machine with the binary. The command never contacts the server that produced the export.

```text
Usage: sovrium signature verify <export> [--json]
```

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

An administrator downloads the export from `GET /api/signatures/requests/<id>/export`. It is one JSON document holding `evidence.json` and every file it covers (the frozen document, the signed document, the proof file, each signer's mark), each with its role, SHA-256 and base64 bytes.

## What it checks

Each check answers `pass`, `fail`, `absent` or `untrusted`. The export is valid when none fails.

1. **manifest**: the file is a signing export this binary reads.
2. **files**: every file's bytes match its recorded SHA-256, and an event of the chain recorded that hash. Replacing both bytes and hash still fails.
3. **chain**: events are numbered 1, 2, 3…, each links to the previous event's hash, and each matches its own hash. Changing, removing or swapping an event fails.
4. **document**: the frozen document matches the fingerprint the signers signed. A signature on a record field signs no document and reports `absent`.
5. **signatures**: every signing event names a signer of the request, signed that fingerprint, and its mark is in the export.
6. **seal**: `absent` when the request was not sealed. Otherwise the signed document and the proof file each carry a valid signature made with the certificate the `sealed` event recorded, plus a timestamp at level B-T.
7. **timestamp**: `absent` when the log was not timestamped. Otherwise the `completed` event's token stamps an earlier event's hash, verifies, and comes from a certificate allowed to stamp time.

A failed check prints its reason:

```text
files       fail  signed.pdf does not match its SHA-256
```

`--json` prints `valid`, `requestId`, `events`, `erasures` and `checks`, each check with its `check`, `outcome` and, on failure, a `detail`.

:::details When a seal or timestamp is `untrusted`

The certificate chain verifies but leads to a root this verifier was not given. The report names the root and its SHA-256 fingerprint. Compare it with the one its owner publishes. To trust it, set `SIGNATURE_SEAL_CERT_CHAIN` where the command runs: every certificate in it is trusted.

:::

:::details Exit codes, and how an event hash is computed

| Code | Meaning                                                                                      |
| ---- | -------------------------------------------------------------------------------------------- |
| `0`  | No check failed.                                                                             |
| `1`  | A check failed, the file is not an export or is larger than 1 GiB, or there is no such file. |
| `2`  | The command line is incomplete: no `verify`, or no export path.                              |

An event's hash is the SHA-256 of the canonical JSON (keys sorted, no whitespace) of its `requestId`, `seq`, `type`, `at`, `signer`, `data` and `prevHash`. The first event's `prevHash` is 64 zeros.

:::

## Personal data and erasure

The chain holds no signer's name, address, phone, network address or browser in clear, only salted SHA-256 commitments. Erasing a signer deletes the salts and data and appends an `erased` event. The chain still verifies and the report counts the erasure. The documents and marks are deleted when the flow's `evidence.keep` retention ends.

## What it does not prove

The verifier proves the export is the one the server recorded, unchanged. It does not prove who ran the server: a timestamp from an independent authority anchors the chain outside it. A signing flow produces a simple electronic signature with an evidence file.
