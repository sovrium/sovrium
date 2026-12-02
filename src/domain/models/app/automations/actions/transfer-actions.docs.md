# Transfer Actions

> Move files to and from a partner's SFTP or FTPS server from a workflow: upload, download, list, rename and delete, the server identified before anything is sent.

`transfer` steps move files to and from a partner's SFTP or FTPS server through an `sftp` or `ftp` connection, which holds the server, its identity and the credentials.

```yaml
automations:
  - name: send-orders
    trigger: { type: cron, expression: 'every day at 22:00' }
    actions:
      - name: orders
        type: record
        operator: list
        props: { table: orders }
      - name: ordersCsv
        type: file
        operator: generateCsv
        props: { data: '{{orders.records}}', filename: 'orders.csv' }
      - name: dropOrders
        type: transfer
        operator: upload
        props:
          connection: carrier-sftp
          input: { step: ordersCsv }
          path: 'orders-{{date.today}}.csv'
```

| Operator   | Props                                                   | Does                                                                              |
| ---------- | ------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `upload`   | `connection`, `input` or `content`, `path`, `ifExists?` | Writes a file the run holds, or text, under a temporary name, then renames it     |
| `download` | `connection`, `path`, `output?`                         | Reads a server file into the app's storage, as a file later steps read            |
| `list`     | `connection`, `path?`, `pattern?`, `maxEntries?`        | Lists one directory: each entry's name, path, kind, size and date, sorted by name |
| `rename`   | `connection`, `from`, `to`                              | Moves one file; fails when a file already has the new name                        |
| `delete`   | `connection`, `path`                                    | Removes one file                                                                  |

<!-- sovrium:options TransferActionSchema -->

To start a workflow when a file appears, `list` the directory on a `cron` trigger and keep new entries with `state/filterNew` on `path`.

## The server is identified first

An `sftp` connection names the host key fingerprint, and a server presenting another key fails before any credential is sent. An `ftp` connection always requires TLS with a trusted certificate; `tls: off` is only for a server on the same machine.

## Where a file goes

Paths are relative to the connection's `baseDirectory`. An upload writes `<name>.sovrium-<id>.part`, then renames it; with `ifExists: fail` (the default), an existing file is left and the step fails.

:::details When a path or transfer is refused

- A path with `..` or `.`, a leading `/`, a backslash or a control character fails before connecting.
- In an automation anyone may start (see **SSH Command Action**), any templated path is refused at validation. Give a webhook a shared secret to fetch a file its sender names.
- A path reached through an action template or a called automation is checked the same way, as part of the automation the run starts in.
- A dropped connection can leave the `.part` file behind.
- A rename fails when anything already has the new name.
- A download past `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (100 MiB, 256 MiB at most) fails and keeps nothing; a larger upload is refused before connecting.
- `list` reads one directory, at most `maxEntries` (1,000), and sets `truncated: true`. `pattern` takes `*` and `?`.
- `timeout` (60 seconds) covers the whole step.
- Private addresses need `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

:::

:::details Retries and undo

- Downloads and listings follow `retry`. Uploads, renames and deletes are not retried once they may have reached the server.
- `onFailure: rollback` never undoes a remote file, and a replay sends files again.

:::
