# ADR 060: Encrypt Write-Only Long-Text Fields at Rest, With the Key Outside the Database

**Status**: Proposed
**Date**: 2026-11-04
**Decision Makers**: Founder + Architecture Review
**Related**: DEC-1268 (`docs/user-stories/decisions.md`) · DEC-504, DEC-506 (write-only fields) · RED specs `APP-TABLES-WRITE-ONLY-027` onward (`specs/tables/permissions/write-only-fields.spec.ts`) · story `docs/user-stories/as-developer/tables/permissions/write-only-fields.md` · `src/infrastructure/crypto/token-encrypt.ts` · `src/infrastructure/crypto/root-secret.ts` · `src/domain/models/app/tables/write-only-field-service.ts` · `src/domain/models/app/tables/write-only-validation.ts`

---

## Context

`writeOnly: true` is an access rule: no read path returns the value, the admin's included.
Storage protection is a second, separate concern: what a database snapshot, a logical dump or a
database credential gives to whoever holds it. The driving case is a control plane that keeps other
applications' secrets (a
database URL, an authentication secret, a sign-in client secret) in one table.

Sovrium already encrypts one class of data at rest: OAuth connection tokens, with AES-256-GCM
under a subkey derived from the instance's root secret (`token-encrypt.ts`,
`deriveSubkey('sovrium-token-salt')`). The root secret comes from `SOVRIUM_ENCRYPTION_KEY`, or
is generated once and kept in a file under the data directory.

### Constraints

- **The key must not travel with the data.** A key file under the data directory is archived by
  `sovrium backup` with the database. Encryption at rest is then worth nothing against the
  backup it is meant to protect. Production must hold the key in the environment.
- **Rule S3** (parameter binding) and the existing write paths: every road that writes a record
  goes through the mutation builders, the batch builders, or the seed path.
- **The write-only contract already guarantees** that no consumer outside a system run reads the
  value. Decryption therefore has exactly the consumers that read write-only values today.
- **Text columns only.** `single-line-text` is `VARCHAR(255)` on PostgreSQL; the envelope adds
  about a hundred characters to the value. `long-text` has no limit.
- **Oracles.** Anything that compares, orders or indexes the stored value would compare
  ciphertext, which is random per write.

## Options

|       | Option                                                                                                                      | Verdict                                                                                                                                      |
| ----- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** | Per-field opt-in `encrypted` on write-only long-text fields, envelope in the column, AES-256-GCM, subkey of the root secret | **chosen**                                                                                                                                   |
| B     | Database-level encryption (pgcrypto, TDE)                                                                                   | rejected: the key is passed to the database, so a leaked credential or a dump with the key reveals it; no SQLite equivalent                  |
| C     | An external KMS                                                                                                             | rejected for the engine: a network dependency at every read, against sovereignty; an operator may still wrap the root secret outside Sovrium |
| D     | Encrypt every write-only field automatically                                                                                | rejected: no migration window, and existing values would be unreadable or plaintext with no way to tell                                      |
| E     | A separate `secret` field type                                                                                              | rejected for the same reason `writeOnly` is an option: a secret is text                                                                      |

## Decision

### D1 — The option

`encrypted` on a `long-text` field, with two values:

- `migrating`: new writes are encrypted; a legacy plaintext value still reads.
- `true`: a legacy plaintext value is refused.

It requires `writeOnly: true` and explicit `id`s on the table and the field, because the envelope
is bound to them (D2). It is refused, naming the field, together with `default`, `unique`,
`indexed`, a view filter, a `batchUpsert` `matchField`, a system-run filter, `watchFields`, a
trigger condition, an aggregate or a row-level rule naming the field, and on any type other than
`long-text`. The state lives in the configuration rather than in the database, because a marker in
the database can be forged by anyone holding write access to it.

### D2 — The envelope

`sovenc:v1:<keyId>:<iv>:<ciphertext>:<tag>`, base64url parts, AES-256-GCM under
`deriveSubkey('sovrium-field-encryption-v1')`. `keyId` is a fingerprint of this subkey, computed
the way `token-encrypt.ts` computes its own (first 16 hex of the SHA-256 of the subkey): it names a
wrong key without revealing it. The additional authenticated data is the table id and the field
id, so a renamed table or field keeps reading, and an envelope copied into another field, or
another table, fails its tag. The record id is not in the AAD: it is unknown at insert. `''` and
`NULL` are stored as they are, so "set" and "not set" keep their meaning.

### D3 — Where it happens

Encryption happens in the builders that write a row (single create and update, batch update,
batch upsert, the seed path), with the encrypted columns a **required** parameter of each builder,
never an ambient context with an empty default, which would silently store plaintext. Decryption
happens only where a write-only value is read today: the record read programs that serve a system
run, a system run's record step output, and the history comparison. A failed decryption (a wrong
key, a tampered tag, an envelope moved to another field, a legacy value under `true`) fails the
read with a 5xx whose message names the table and the field and never a value, and never answers
an empty value in its place.

### D4 — A value that looks like an envelope

A value a person writes that begins with `sovenc:` is encrypted like any other value, so it
round-trips unchanged. Writing the mask `***` to the field is refused, because a client that read
the mask and saved the record would otherwise replace the secret with it.

### D5 — Migration is a command, never a boot step

`sovrium migrate --encrypt-fields [config]` encrypts, in batches, every non-empty legacy value of
every field declaring `encrypted`. It is idempotent: an envelope with a valid tag is skipped, so a
second run changes nothing; an envelope with an invalid tag stops the run and names the table, field
and record. It never encrypts twice. Removing `encrypted` from a migrated field requires the reverse
pass (`--decrypt-fields`); any well-formed envelope on a write-only field decrypts whatever the flag
says, so a configuration rolled back without the flag never hands ciphertext to a consumer.
_Amended 2026-11-04 (security review)_: that holds for an envelope that OPENS; on a
field without `encrypted`, a well-formed envelope that does not open reads as the stored text.

### D6 — Nothing new leaves

Activity logs, run steps, record webhooks and realtime events already carry no write-only value;
they carry no envelope either. A rewrite of an unchanged value records no change in the history:
the comparison runs on plaintext.

## What the operator holds

Stated in the manual:

- **The key.** A lost key means the values cannot be recovered: keep it with your other recovery
  material. Set `SOVRIUM_ENCRYPTION_KEY` in the environment for any deployment where the backups leave
  the host, since a key file under the data directory is archived with the data. The running process
  holds the key to serve system runs.
- **Who may reveal a value**: a webhook naming it in `revealWriteOnly`, and any
  automation that sends it on.
- **A secret stored before its field was encrypted** is rotated.

## Out of scope

Key rotation and a keyring (one active key, named by `keyId`); a KMS; encrypting unique or
looked-up columns, which needs a keyed index; `single-line-text`.

## Consequences

- **Positive**: a dump, a snapshot or a leaked database credential no longer reveals the values;
  the change is per field and reversible; the reader and the writer ship in one release, with no
  read-only release in between.
- **Negative**: a lost key is a lost value; an encrypted field cannot be filtered, sorted, indexed
  or compared by the database, which the write-only rules already forbid; each read of such a field
  by a system run pays one decryption.
- **Gates**: the RED specs pin every write door, the masks, the failure answer, the migration and
  the absence from every log. A unit-level test pins the envelope (AAD mismatch, wrong key, tampered
  tag, lookalike plaintext).

## Alternatives considered

See Options. B (database-level encryption), C (an external KMS), D (encrypting every write-only
field automatically) and E (a separate `secret` field type) are rejected for the reasons given in
the table.
