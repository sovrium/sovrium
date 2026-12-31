# Signing Flows: Place marks and produce the proof file

> **Feature Area**: Signatures - Placement and proof
> **Schema**: `src/domain/models/app/signatures/signature.ts`

## US-SIGNATURES-PLACEMENT-AND-PROOF: Place marks and produce the proof file

**As a** developer,
**I want to** draw each signer's mark where the flow places it and write a proof file listing every signer, the statement, the fingerprint and every event,
**so that** the signed document shows who signed where, and the proof can be read without the server.

### Overview

Each signer's `placement` says where her mark goes on the signed document: `{ pdfField }` draws it inside a signature field the PDF already contains, which stays in the file as a plain box rather than a signature field, and `{ page, at, width }` puts its top-left corner `at` points from the top-left corner of a page counted from 1, or of the `last` page, 180 points wide unless `width` says otherwise. A placement the document cannot hold refuses the send. A mark is a stamp naming the signer and the day she signed; it is never a signature field, so the only signature field of the file is the organisation's seal. When the last signer signs, the marks are added to the frozen copy as one new revision, so the signed file begins with the exact bytes every signer signed. When the document cannot show a stored drawing, the mark holds the signer's name and the day instead, as for a typed signature: the request completes, and the drawing and its fingerprint stay in the evidence as she gave them.

The proof file is a PDF printed from the evidence file: each signer, the statement she was shown, when and how she signed and how she was identified, the document fingerprint, every event of the log in order and the hash of its last event. A character its font cannot draw is printed as its code point (`U+674E`). The signed document and the proof file are kept under the request's evidence and are what `output.signedFile` and `output.proofFile` hold. The evidence file stays the authoritative record; the proof file is its readable copy.

A signed document and its proof are read by the people their request is for: whoever reads the record and the field each was written in, and the administrators who read the request's evidence. The rule goes with the file, whatever the bucket declares, public included. A signer reads hers through the link she is mailed. Naming the file in another record is a way to share it, open only to someone who may download it; that record's readers then get its attachment link, as for any file. Only the engine writes in the folder these files are kept in.

```yaml
signers:
  - name: employee
    email: $record.employee_email
    field: employee_signature
    placement: { pdfField: employee_sig }
  - name: manager
    email: $record.manager_email
    field: manager_signature
    placement: { page: last, at: { x: 320, y: 640 }, width: 150 }
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SIGNATURES-PROOF-001 | When every signer has signed, `output.signedFile` holds the document with its pages and `output.proofFile` holds a proof naming each signer and the statement                                                                                                                                                                                                                               | ✅     |
| APP-SIGNATURES-PROOF-002 | The proof file prints the fingerprint of the frozen document, the same one the request status reports                                                                                                                                                                                                                                                                                       | ✅     |
| APP-SIGNATURES-PROOF-003 | `placement: { pdfField }` draws the signer's mark inside that field's box on its page, and the field is no longer a signature field: the file declares one, the seal's                                                                                                                                                                                                                      | ✅     |
| APP-SIGNATURES-PROOF-004 | `placement: { page, at, width }` draws the mark with its top-left corner `at` points from the page's top-left corner, on the page named or the last one, 180 points wide unless `width` says otherwise                                                                                                                                                                                      | ✅     |
| APP-SIGNATURES-PROOF-005 | A placement on a page the document does not have, or into a field it does not contain, refuses the send with `placement-page-missing` or `placement-field-missing`, and starts nothing                                                                                                                                                                                                      | ✅     |
| APP-SIGNATURES-PROOF-006 | Completion adds exactly one revision to the frozen copy, which the signed file begins with byte for byte, holding one stamp per signer that names her and the day she signed, and no new signature field                                                                                                                                                                                    | ✅     |
| APP-SIGNATURES-PROOF-007 | The proof file prints each signer's name, statement, instant, method and identification, the fingerprint, every event before completion in order and the head of the log they end on; the `completed` event that follows links to that head and records the proof's SHA-256; the proof and the signed document are kept under the request's evidence, and the export carries the same proof | ✅     |
| APP-SIGNATURES-PROOF-008 | A character the proof font cannot draw is printed in the proof as its code point, `U+XXXX`, while the mark names the signer exactly                                                                                                                                                                                                                                                         | ✅     |
| APP-SIGNATURES-PROOF-009 | Markup and PDF syntax in a name or a statement is printed as text, and neither the signed document nor the proof file declares a script or an open action                                                                                                                                                                                                                                   | ✅     |
| APP-SIGNATURES-PROOF-010 | The frozen copy is served from the request's evidence: a new file put into the document field after completion changes neither the exported frozen copy nor the signed document                                                                                                                                                                                                             | ✅     |
| APP-SIGNATURES-PROOF-011 | The signed document and the proof file are downloaded by whoever reads the record they were signed on, and by an administrator who reads the request’s evidence; anyone else signed in gets the answer of a file the bucket does not hold                                                                                                                                                   | ✅     |
| APP-SIGNATURES-PROOF-012 | A link to a signing file, asked for alone or in a batch, is made for whoever may download that file; for anyone else the answer is the one of a file that does not exist, whatever `sign` declares                                                                                                                                                                                          | ✅     |
| APP-SIGNATURES-PROOF-013 | A bucket listing names no signing file, and its pages count only the files it lists                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-SIGNATURES-PROOF-014 | A record may name a signing file only when its writer may download that file; otherwise the write is refused as one naming a missing file, and nothing is written                                                                                                                                                                                                                           | ✅     |
| APP-SIGNATURES-PROOF-015 | When the bucket holding a signed document is public, the document and its proof keep to the readers of their contract, while the bucket's other files are served to everyone                                                                                                                                                                                                                | ✅     |
| APP-SIGNATURES-PROOF-016 | A signed document whose field its reader may not read answers her 404, while the proof, whose field she reads, is served                                                                                                                                                                                                                                                                    | ✅     |
| APP-SIGNATURES-PROOF-017 | The folder of signing files is the engine’s alone: an upload or an upload link naming a path in it, in any letter case, is refused with 400, before and after completion, and the signed document is the one the signing produced                                                                                                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/signatures/signature.ts`
- **Schema**: `src/domain/models/app/signatures/signature-signer.ts`
- **Wire contract**: `src/domain/models/api/signatures/evidence.ts`
- **E2E Spec**: `specs/signatures/placement-and-proof.spec.ts`
