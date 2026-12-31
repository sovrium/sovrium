# ADR 057: Native simple electronic signature with an evidence file

**Status**: Proposed
**Date**: 2026-11-02
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-020 — free self-host, paid hosting](./020-monetization-free-selfhost-paid-hosting.md) · [ADR-022 — read-only operational console](./022-admin-dashboard-operational-data-console.md) · [ADR-035 — documentation co-located with code](./035-documentation-co-located-with-code.md) · [ADR-039 — config stability on 0.x](./039-config-stability-on-0x.md) · [ADR-048 — issue taxonomy](./048-github-issue-taxonomy.md) · `src/domain/models/app/automations/actions/pdf/placement.ts` (`PagePointSchema`) · `src/infrastructure/egress/with-fetch-timeout.ts`

---

## Context

A signature captured in a form is a drawing in a record. A signature that proves something needs
more: a document that does not change, a named signer, a time the server vouches for, and a proof
that outlives the record. For advanced and qualified signatures an operator uses a
provider through the existing Yousign connection, which is heavy for the common case: one document, a
few named signers, a proof of who signed what and when.

The programme builds that common case natively: a frozen document, a per-signer link, a one-time
code, signing order, reminders, a proof file, a tamper-evident log, an organisation seal and an
RFC 3161 timestamp. The target level is a **simple electronic signature with strong evidence**.
Advanced and qualified signatures stay with a provider.

Three facts shaped the decisions below:

- **No existing primitive holds a signing flow.** A recipe installs no tables; an automation has no
  external wake and no loop-until; a form token is per row, not per signer.
- **Evidence must outlive the business record.** Record purge, account purge, the bucket file
  delete route, `file/*` actions and attach all delete objects by design, so evidence is kept apart
  from what they reach.
- **The PDF design is proven.** A spike (2026-11-02) produced, from
  source and from a compiled binary: a one-time rewrite with two `/Sig` fields (H0), one incremental
  update with marks and a CAdES-detached seal over P-256 and RSA-2048 keys, and an RFC 3161
  timestamp from a local `openssl ts` authority. H0 is a literal byte prefix of the final file.

## Decision

### D1 — A `signatures` root key

Signing flows are declared under a new `AppSchema` root key, `signatures`: an array of named flows,
each binding a table, a document field, a statement, an order, an expiry, reminders, verification,
a signing surface, its signers, its outputs and its evidence policy. It is neither a recipe nor an
automation. Two actions (`signature/send`, `signature/cancel`) and one trigger
(`{ type: signature, flow, event }`) connect it to automations. `signatures` becomes the
twenty-third feature slug of the layout law and a `domain:` value of the issue taxonomy.

### D2 — Evidence is stored apart from the business record

Signing state and evidence live in five system tables (requests, signers, challenges, evidence,
subjects) and under a system storage key namespace, never in the record's own fields or buckets.
The record cell carries a versioned value with an evidence id and no plaintext contact or network
data.

- Evidence objects (signer images, the frozen document, the sealed document, the proof file) are
  deleted **only** by the `evidence.keep` sweep. Every other delete road skips them.
- The evidence tables refuse UPDATE. DELETE is allowed on chain rows and evidence objects only once
  `keep_until` has passed, and on subjects for the erasure path (D3) and the keep sweep.
- `evidence: { keep, basis }` is required, with no default. `basis` is a closed list.
- Evidence tables never enter console CRUD; the console surface is read-only (ADR-022).

### D3 — Erasure is honoured fully

An erasure request before `evidence.keep` deletes that person's subject rows (plaintext and salts)
and redacts the record cell. The chain writes an erasure event and still verifies; it no longer
identifies the signer. The sealed document and the proof file are immutable and carry the drawn
name: by default they stay on the declared `basis` until `keep`, and only the `evidence.keep`
sweep deletes them (founder ruling, 2026-11-03). No external review step sits between the erasure
request and that default.

### D4 — One server signing path

One server function is the only writer of a signature value, reached from three doors: the sign
endpoint for token signers, form submission bound to a signer or field, and an inline route for
session signing that requires the field's write permission and answers 404 otherwise. The client
sends consent, a challenge id and code, a typed name and the image as PNG **bytes** — never a
bucket key, a timestamp or an identity. The server stores the image create-only under an evidence
key and authors everything else. Direct client writes to a `signature` field are refused on every
write road (founder ruling, 2026-11-01): a breaking change, announced with an upgrade-guide entry.

### D5 — The organisation's seal, optional, from environment

The seal is the organisation's; the signer exists in the evidence. Its material is held in
environment variables, never in config:

| Variable                    | Holds                                                                         |
| --------------------------- | ----------------------------------------------------------------------------- |
| `SIGNATURE_SEAL_KEY`        | PEM private key: RSA of at least 2048 bits (PKCS#1 v1.5) or ECDSA P-256/P-384 |
| `SIGNATURE_SEAL_CERT_CHAIN` | PEM certificate chain for that key                                            |
| `SIGNATURE_TSA_URL`         | RFC 3161 timestamp authority; no default                                      |
| `SIGNATURE_OTP_SECRET`      | HMAC secret for one-time codes                                                |

- **Sealing is optional.** With no key configured a flow completes unsealed and says so.
- **Levels B-B, or B-T with a TSA.** Long-term validation (B-LT) is out of scope.
- **CMS is built with `@peculiar/asn1-*`** (`schema`, `cms`, `x509`, `rsa`, `ecc`, `ess`, `tsp`),
  exact-pinned and dynamically imported. Never `pkijs` (size) and never `@peculiar/x509` (its
  `reflect-metadata`/`tsyringe` dependency). A PKCS#12 holder converts with `openssl`: Bun has no
  public PKCS#12 parser.
- **The TSA is reached through `withFetchTimeout` with `redirect: 'error'`**, not `guardedFetch`,
  which rewrites a POST into a GET on redirect.
- A self-signed certificate shows as untrusted in PDF readers; the docs say so.

### D6 — The signing surface is a declared page, referenced by name

A flow names an app page as its signing surface; the engine serves no signing route of its own
(founder ruling, 2026-11-02). The page carries the token in its path and is admitted anonymously
only when a flow binds it. The engine exchanges the token for a short signing cookie and redirects
to a token-less URL, sends `Referrer-Policy: no-referrer`, and gives the page's components a
`$signing` context. Record reads on that page are limited to the fields the flow exposes; the
frozen document is served from its evidence key, never from the live record. Unknown, expired, used
and revoked tokens render one neutral page with a uniform 404.

### D7 — The duration grammar gains `y`

The shared duration grammar `(ms, s, m, h, d)` becomes `(ms, s, m, h, d, y)`, so `evidence.keep: 6y`
is valid (founder ruling, 2026-11-02). Every duration annotation and docs fragment moves in the same
commit.

### D8 — The feature is held until the programme is complete

The feature reaches `main` once it is complete and every gate is green (founder rulings, 2026-11-02
and 2026-11-03).
Direct client writes to a `signature` field are refused.

### D9 — No compliance claim, anywhere

Public prose (annotations, fragments, skills, templates, changelog lines, README) calls the feature
a **"simple electronic signature with an evidence file"**. It never claims compliance with any
regulation, never compares itself with a competitor or a provider. Like every
feature of the engine, it is free (ADR-020). Nothing in this programme establishes legal compliance.

## Consequences

- **Positive**: a signed document carries proof that survives the record, erasure and an operator's
  routine deletes; third parties can verify a chain offline (`sovrium signature verify`); the common
  signing case needs no provider and no outbound call beyond an optional TSA.
- **Negative**: a breaking change to the `signature` field; five new system tables on both engines
  with triggers; a new anonymous-admission path for a declared page; seven new exact pins.
- **Risk**: the page-by-name surface (D6) is the largest new engine capability. A timestamp from a
  TSA is what anchors a chain against the operator himself, and the docs say so. Erasure (D3)
  weakens the evidence for an erased signer by design.

## Alternatives considered

- **A recipe over existing primitives.** Recipes install no tables and automations cannot wait on an
  external signer or loop until all have signed.
- **Evidence in the record's own attachment fields.** Every delete road would need an exception
  keyed on field type, and retention would follow the record rather than the legal basis.
- **An engine-served signing route.** Simpler to admit, but it puts a page outside the app's own
  design, language and copy; a declared page keeps the app in charge of what the signer sees.
- **`pkijs` or `@peculiar/x509` for CMS.** Rejected for size and for a dependency trap.
- **Signing in the browser.** The browser cannot be trusted with the timestamp, the identity or
  the document hash; one server path authors all three.
