# Transfer Actions

> Move files to and from a partner's SFTP or FTPS server from a workflow: upload, download, list, rename and delete, the server identified before anything is sent.

Use when the person asks: "drop the day's orders on the carrier's SFTP every night", "fetch the supplier's price file", "start when a new file lands on the server", "archive the processed files".

## Operation

No operation ships for this yet: edit the config below.

## Config

An `sftp` or `ftp` connection holds the server, its identity and the credentials (see **Connections**); the step names it.

```yaml
env: [{ key: CARRIER_SFTP_KEY }]
connections:
  - name: carrier-sftp
    type: sftp # or ftp (FTPS)
    props:
      host: sftp.carrier.example
      username: riverside-orders
      privateKey: $env.CARRIER_SFTP_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
      baseDirectory: /inbox
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
automations:
  - name: send-orders
    trigger: { type: cron, expression: 'every day at 22:00' }
    actions:
      - { name: orders, type: record, operator: list, props: { table: orders } }
      - name: ordersCsv
        type: file
        operator: generateCsv
        props: { data: '{{orders.records}}', filename: 'orders.csv' }
      - name: dropOrders
        type: transfer
        operator: upload # or download, list, rename, delete
        props:
          connection: carrier-sftp
          input: { step: ordersCsv }
          path: 'orders-{{date.today}}.csv'
```

<!-- sovrium:options TransferActionSchema -->

## Constraints on operators

- `upload`: `connection`, `input` or `content`, `path`, optional `ifExists`. Writes `<name>.sovrium-<id>.part`, then renames it. With `ifExists: fail` (the default), an existing file is left and the step fails.
- `download`: `connection`, `path`, optional `output`. Reads a server file into the app's storage, as a file later steps read.
- `list`: `connection`, optional `path`, `pattern`, `maxEntries`. Lists one directory, sorted by name: each entry's name, path, kind, size and date. At most `maxEntries` (1,000), then `truncated: true`. `pattern` takes `*` and `?`.
- `rename`: `connection`, `from`, `to`. Fails when anything already has the new name.
- `delete`: `connection`, `path`. Removes one file.
- To start when a file appears, `list` the directory on a `cron` trigger and keep new entries with `state/filterNew` on `path`.

## Constraints on the server and paths

- An `sftp` connection names the host key fingerprint; a server presenting another key fails before any credential is sent.
- An `ftp` connection always requires TLS with a trusted certificate; `tls: off` is only for a server on the same machine.
- Paths are relative to the connection's `baseDirectory`. A path with `..` or `.`, a leading `/`, a backslash or a control character fails before connecting.
- In an automation anyone may start (see **SSH Command Action**), any templated path is refused at validation. Give a webhook a shared secret to fetch a file its sender names.
- A path reached through an action template or a called automation is checked the same way, as part of the automation the run starts in.
- Private addresses need `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`. When `SOVRIUM_EGRESS_ALLOW_HOSTS` is set, it must name the server too, or the step fails as unreachable.

## Constraints on size, time and retries

- A download past `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (100 MiB, 256 MiB at most) fails and keeps nothing; a larger upload is refused before connecting.
- `timeout` (60 seconds) covers the whole step. A dropped connection can leave the `.part` file behind.
- Downloads and listings follow `retry`. Uploads, renames and deletes are not retried once they may have reached the server.
- `onFailure: rollback` never undoes a remote file, and a replay sends files again.

## Prove it live

`sovrium automations test send-orders --input run.json` with `{ "trigger": {} }` runs it now; the `dropOrders` step succeeds and a `list` of the same directory shows `orders-<date>.csv`.
