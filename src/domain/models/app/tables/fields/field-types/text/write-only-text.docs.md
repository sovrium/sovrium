# Write-Only Text

> Keep a secret, such as a client secret or an API token, in a text field that anyone allowed can write and nobody reads back.

`writeOnly: true` on a `single-line-text` or `long-text` field keeps its value out of every read, for every role, the admin included.

```yaml
- { id: 7, name: sso_client_secret, type: single-line-text, writeOnly: true }
```

Anyone allowed to write the field can set, replace or clear it. A read only says whether a value is stored:

```json
{
  "id": "1",
  "fields": { "sso_client_id": "client-7f3a" },
  "_writeOnly": { "sso_client_secret": true }
}
```

:::details Where the value never appears

- No read returns it: the records API, exports, realtime events, MCP tools, the operator console, the record history and table webhooks.
- `null` or `""` clears it. The console shows **Set** or **Not set**, and the history names a change without keeping either value.

:::

:::details What you cannot do with a write-only field

- Filter, sort, group, aggregate or search on it: the API answers `404`, as for a missing field.
- Make it `unique` or `fullTextSearch`, read it from a formula, lookup, rollup or relationship label, group or sort a view on it, or offer it as a form choice. The config is refused.
- Test its value in a button's, row action's or record button's `visibleWhen` or `disabledWhen`. This is deprecated now and refused from 0.50.0. Test `_writeOnly.<field>` in `visibility.record` instead, and guard the automation the control starts.

:::

## In automations

A record step reads the real value and can pass it on. The run history stores `***` instead.

:::details What automations see

- Any answer to whoever started the run (a `webhook/response`, a manual run's output) also shows `***`.
- A run a person starts by hand reads as that person: `***` where a value is stored, `""` where none is.
- Each masked field also answers `_writeOnly.<field>`, so a step can test whether a value exists.
- A list step may name the field in `fields`, but not filter or sort on it.
- Seed files write the field; the seed command never prints it.

:::

## Revealing it to a machine

`revealWriteOnly` on a webhook trigger sends the value to a machine that pulls its own secrets.

```yaml
trigger:
  type: webhook
  method: GET
  auth: { type: session, requiredRole: node }
  revealWriteOnly: [apps.sso_client_secret]
```

Each entry names a write-only `table.field`. Only what the run's own record steps read is revealed.

:::details When `revealWriteOnly` is refused or still masked

- A manual trigger can name fields too, for a person holding its `requiredRole`. Each such reveal goes to the audit trail.
- The webhook must authenticate a machine: `auth.type` `bearer` or `apiKey`, or `session` with a `requiredRole` other than `auth.defaultRole` (`member` unless declared). It may not be `respondImmediately`.
- On a `session` webhook, only a caller presenting an API key gets the value. A person signed in with a cookie still gets `***`.
- Other write-only fields, a value a called automation returns, and the run history stay masked.
- The answer is sent with `Cache-Control: no-store`.
- A step can still send the value elsewhere or write it to another field. Name a field only on an automation you trust as written.

:::

## Encrypting it at rest

Without encryption, backups and direct database access carry the value. On a `long-text` field, `encrypted` stores it with AES-256-GCM under `SOVRIUM_ENCRYPTION_KEY`.

```yaml
- { id: 8, name: api_token, type: long-text, writeOnly: true, encrypted: migrating }
```

```bash
sovrium migrate --encrypt-fields   # after declaring encrypted: migrating
sovrium migrate --decrypt-fields   # after removing encrypted, before removing writeOnly
```

Declare `encrypted: migrating`, run the migration, then set `encrypted: true`.

:::details Encrypted fields: limits and errors

- Write the table's and the field's `id` in the config before declaring `encrypted`.
- Under `migrating`, new writes are encrypted and older values still read. Under `true`, a value left in plain text is refused.
- A dump shows `sovenc:v1:` envelopes.
- Only a record step in an automation run acting as the system reads the plaintext. A record trigger's data carries no write-only value, so `{{trigger.data.record.<field>}}` prints nothing: read the field with a record step first.
- A value that cannot be decrypted (another key, an altered envelope, one moved from another field) fails the step that reads it.
- Writing `***` is refused. Saving it unchanged records no change.
- No `default` or `unique`, and no `unique` entry, view, row rule, record step filter, sort or aggregate, `batchUpsert` `matchField`, trigger condition or `watchFields` may name it.
- It does not protect against someone holding the host or the running server, against a caller allowed to reveal it, or against copies made before encryption. Rotate a secret that was ever stored in plain text.
- A key kept in a file under the data directory is archived with the data. Set `SOVRIUM_ENCRYPTION_KEY` in the environment wherever backups leave the host.
- A lost key cannot be recovered, nor the values it encrypted. Keep it with your recovery material.

:::
