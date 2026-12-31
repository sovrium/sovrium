# Write-Only Text

> Keep a secret, such as a client secret or an API token, in a text field that anyone allowed can write and nobody reads back.

Use when the person asks: "store the Wi-Fi password", "keep our API token in the app", "save a client secret nobody can read back", "hide the access code once entered".

## Operation

`add_field` with `kind: text` and a name holding password, passcode or mot de passe as whole words is written write-only:

```bash
sovrium op add_field --json '{"entity": "Sites", "name": "Wi-Fi password", "kind": "text"}'
```

Any other name has no operation yet: add `writeOnly: true` in the config below.

## Config

```yaml
- { id: 1, name: sso_client_secret, type: single-line-text, writeOnly: true }
```

A read says only whether a value is stored: `"_writeOnly": { "sso_client_secret": true }` beside the other fields. Through a view, a reader the table refuses gets the flag of the write-only fields the view lists.

## Constraints

- `writeOnly: true` works on `single-line-text` and `long-text`. It hides the value from every role, the admin included.
- Anyone allowed to write the field can set, replace or clear it; `null` or `""` clears it.
- No read returns it: the records API, exports, realtime events, MCP tools, the operator console, the record history and table webhooks. The console shows **Set** or **Not set**; the history names a change without keeping either value.
- Filtering, sorting, grouping, aggregating or searching on it answers `404`, as for a missing field.
- Refused in the config: `unique` or `fullTextSearch` on it; reading it from a formula, lookup, rollup or relationship label; a view grouped or sorted on it; offering it as a form choice.
- Refused: testing its value in a button's, row action's or record button's `visibleWhen` or `disabledWhen`. Test `_writeOnly.<field>` in `visibility.record`, and guard the automation the control starts.
- An automation's record step reads the real value and can pass it on. The run history, a `webhook/response` and a manual run's output show `***`.
- A run a person starts by hand reads as that person: `***` where a value is stored, `""` where none is.
- Each masked field also answers `_writeOnly.<field>`, so a step can test whether a value exists.
- A list step may name the field in `fields`, never in a filter or sort.
- Seed files write the field; the seed command never prints it.

## Constraints on revealing it to a machine

`revealWriteOnly` on a webhook trigger sends the value to a machine that pulls its own secrets. Only what the run's own record steps read is revealed.

```yaml
trigger:
  {
    type: webhook,
    method: GET,
    auth: { type: session, requiredRole: node },
    revealWriteOnly: [apps.sso_client_secret],
  }
```

- Each entry names a write-only `table.field`. A manual trigger can name fields too, for a person holding its `requiredRole`; each such reveal goes to the audit trail.
- Refused: a webhook that does not authenticate a machine. Use `auth.type` `bearer` or `apiKey`, or `session` with a `requiredRole` other than `auth.defaultRole` (`member` unless declared). Refused with `respondImmediately`.
- On a `session` webhook only a caller presenting an API key gets the value; a person signed in with a cookie gets `***`.
- Other write-only fields, a value a called automation returns, and the run history stay masked. The answer carries `Cache-Control: no-store`.
- A step can still send the value elsewhere or write it to another field: name a field only on an automation you trust as written.
- To keep the value out of backups too, see **Encrypted Text**.

## Prove it live

`sovrium validate app.yaml` passes, then `GET /api/tables/apps/records/1` shows `"_writeOnly": { "sso_client_secret": true }` and no value.
