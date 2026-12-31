# Encrypted Text

> Encrypt a write-only secret at rest, so backups and direct database access never carry it in plain text.

Use when the person asks: "encrypt our API tokens", "keep secrets out of the backups", "nobody with the database should read the token".

## Operation

No operation ships for this yet: edit the config below, then run the migration.

## Config

On a write-only `long-text` field, `encrypted` stores the value with AES-256-GCM under `SOVRIUM_ENCRYPTION_KEY`:

```yaml
tables:
  - id: 4
    name: integrations
    fields:
      - { id: 8, name: api_token, type: long-text, writeOnly: true, encrypted: migrating }
```

```bash
sovrium migrate --encrypt-fields   # after declaring encrypted: migrating
sovrium migrate --decrypt-fields   # after removing encrypted, before removing writeOnly
```

Declare `encrypted: migrating`, run `--encrypt-fields`, then set `encrypted: true`.

## Constraints

- Without encryption, backups and direct database access carry the value of a **Write-Only Text** field.
- Write the table's and the field's `id` in the config before declaring `encrypted`.
- Under `migrating`, new writes are encrypted and older values still read. Under `true`, a value left in plain text is refused.
- A database dump shows `sovenc:v1:` envelopes.
- Only a record step in an automation run acting as the system reads the plaintext.
- A record trigger's data carries no write-only value: `{{trigger.data.record.<field>}}` prints nothing. Read the field with a record step first.
- A value that cannot be decrypted (another key, an altered envelope, one moved from another field) fails the step that reads it.
- Refused: writing `***`. Saving it unchanged records no change.
- Refused: a `default` or `unique` on the field, and any `unique` entry, view, row rule, record step filter, sort or aggregate, `batchUpsert` `matchField`, trigger condition or `watchFields` naming it.
- It does not protect against someone holding the host or the running server, against a caller allowed to reveal it, or against copies made before encryption. Rotate a secret that was ever stored in plain text.
- A key kept in a file under the data directory is archived with the data. Set `SOVRIUM_ENCRYPTION_KEY` in the environment wherever backups leave the host.
- A lost key cannot be recovered, nor the values it encrypted. Keep it with the recovery material.

## Prove it live

After `sovrium migrate --encrypt-fields`, a database dump shows `sovenc:v1:` in `api_token`, and an automation's record step still reads the token.
