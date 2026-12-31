# Transfer Operators: Files over SFTP and FTPS

> **Feature Area**: Automations - Transfer Action
> **Schema**: `src/domain/models/app/automations/actions/transfer/` (the five operators), `src/domain/models/app/connections/file-transfer.ts` (the `sftp` and `ftp` connections)
> **E2E Specs**: `specs/automations/actions/transfer.spec.ts`

## US-AUTOMATIONS-ACTIONS-TRANSFER: Move Files to and from a Partner's Server

**As a** developer whose app exchanges files with a bank, a carrier, an accountant or a supplier that only offers an SFTP or FTPS server,
**I want to** upload, download, list, rename and delete files on that server from an automation,
**so that** "every night, drop the day's orders as a CSV on the carrier's server, and import the delivery reports it leaves for us" is configuration, without a script on a cron job beside the app.

### Overview

Zapier's SFTP by Zapier uploads and downloads files and starts a Zap when a file is added or changed in a folder. Make and n8n have SFTP and FTP modules of the same kind. In Sovrium, storage steps (`file/*`) work on the app's own buckets, HTTP steps on web APIs, and the `transfer` family on a file server (DEC-1480).

- **Two connection types** hold where the server is and how to sign in: `sftp` (SSH File Transfer) and `ftp` (FTP over TLS). The credentials are environment variables; the config names them, never holds them.
- **Five operators of the `transfer` family**, each naming its connection: `upload` (a file the run holds, or text, written to the server), `download` (a server file read into the app's storage), `list` (one directory), `rename` (move a file) and `delete` (remove a file).
- **A new-file trigger is three steps**: a `cron` trigger, `transfer/list`, and `state/filterNew` keyed on the entry `path`, the pattern `http/readFeed` uses (DEC-1449). There is no polling trigger kind.

**What the engine guarantees on every transfer**:

- **The server is identified before anything is sent.** An `sftp` connection must give the server's host key fingerprint (`SHA256:…`, what `ssh-keygen -lf` prints); a server presenting another key fails the step before the username or a credential leaves the instance. There is no trust-on-first-use. An `ftp` connection always runs TLS (explicit, `AUTH TLS` then `PROT P` for every transfer); its certificate is checked against the system's trusted authorities, or against the authority the connection's `ca` names.
- **No clear text off this machine.** `tls: off` on an `ftp` connection is accepted only for a host written as `localhost`, `127.0.0.1` or `::1`, and only when the address it reaches is this machine.
- **The outbound guard judges the address.** The host is resolved once and the connection made to the address the guard judged, by the network it reaches: private, loopback, link-local and cloud metadata addresses are refused unless the operator lists the host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` (or lifts the guard). A host `SOVRIUM_EGRESS_ALLOW_HOSTS` does not name is refused before it is resolved (`-027`, DEC-2254). The host comes from the config or the environment, never from run data. A host that does not resolve, an address the guard refuses and a server that refuses the connection fail with one message.
- **One deadline** (`timeout`, 60 seconds by default) covers resolving, connecting, the handshake, signing in and the transfer. A server that stops answering, or that accepts the connection and never speaks, fails the step at the deadline and the step closes its connection; a connection that closes without an answer fails it at once (DEC-1485).
- **Sizes are bounded as bytes arrive.** A download is read into memory, then stored, and fails once it passes `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (100 MiB by default, 256 MiB at most); nothing is kept of it. An upload larger than that bound is refused before connecting. A listing answers at most `maxEntries` entries and says when it was cut.
- **Paths stay under the connection's base directory.** Every path a step gives is relative to `baseDirectory`; a path with a `..` segment, a leading `/`, a backslash or a control character fails the step before it connects. An automation a stranger may start, directly or through a call from such an automation (who may start an automation is judged as for the command step, DEC-1538 Amendment A3), names its paths literally: a path holding any template is refused at validate, whether it reads the trigger, an earlier step's output or `this`. A step reached through an action template (its `$vars` substituted) or through a call to another automation is judged by who may start the automation the run begins in (DEC-1686).
- **An upload never leaves a half-written file under its name.** It is written under a temporary name in the same directory, then renamed. If the connection dies on the way, the temporary file may stay on the server; the name the step was given holds the old file or nothing.
- **What cannot be undone is not retried.** A download, a listing and any failure before the file was opened on the server (resolve, connect, handshake, sign-in) follow the step's `retry`. An upload, a rename or a delete that may have reached the server is never retried; a replay of the run sends it again, which the manual says.
- **A rename never replaces a file.** It asks the server whether the new name is taken and fails without renaming when it is, whatever the server would do on a rename over an existing file (DEC-1485).
- **Credentials are never written anywhere**: not in run rows, logs, spans, errors or the audit trail. A confidential automation's runs keep no file name and no content either.

### Configuration

```yaml
connections:
  - name: carrier-sftp
    type: sftp
    props:
      host: sftp.carrier.example
      username: acme-orders
      privateKey: $env.CARRIER_SFTP_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
      baseDirectory: /inbox
  - name: accountant-ftps
    type: ftp
    props:
      host: ftp.cabinet-morel.example
      username: acme
      password: $env.ACCOUNTANT_FTP_PASSWORD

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
        props: { data: '{{orders.records}}', filename: 'orders-{{date.today}}.csv' }
      - name: dropOrders
        type: transfer
        operator: upload
        props:
          connection: carrier-sftp
          input: { step: ordersCsv }
          path: 'orders-{{date.today}}.csv'
  - name: read-delivery-reports
    trigger: { type: cron, expression: 'every 15 minutes' }
    actions:
      - name: reports
        type: transfer
        operator: list
        props: { connection: carrier-sftp, path: reports, pattern: '*.csv' }
      - name: newReports
        type: state
        operator: filterNew
        props: { input: '{{reports.entries}}', key: path, namespace: carrier-reports }
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-TRANSFER-001        | An upload over SFTP writes the file a previous step made under the connection's base directory, byte for byte, by a temporary name renamed to the final one, and its output names the remote path and the size                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-002        | A download over SFTP stores the server's file in the app's storage as a file a later step reads, and a CSV downloaded that way becomes records                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-003        | A listing answers one directory's entries with their name, path, kind, size and date, sorted by name, filtered by a pattern, cut at maxEntries with truncated true                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-004        | A rename moves a processed file into an archive directory and a delete removes a file, each one request to the server                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-005        | An SFTP connection signs in with a private key read from the environment, and with a password read from the environment                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-006        | An SFTP connection without a host key fingerprint, or a credential written as a literal in place of an environment variable, is refused at validate naming the connection and the property                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-007        | A server presenting a host key other than the fingerprint fails the step before any sign-in attempt reaches it, and the run says the host key did not match                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-008        | An upload over FTP runs TLS on the control and data connections, the certificate checked against the authority the connection names, and a certificate no named or system authority signed fails the step before the password is sent                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-009        | An FTP connection with TLS off is refused at validate for a host other than localhost, 127.0.0.1 or ::1, and a connection requiring TLS fails against a server that offers none without sending the password                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-010        | With the private-network lift off, a step whose server is on a private address fails with the one unreachable message and the server sees no connection, and listing the host and port lets the same step through                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-011        | A server that stops answering fails the step at its timeout, the deadline covering connection, sign-in and transfer together                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-012        | A connection dropped in the middle of an upload fails the step once, without a retry, and the name the step was given never holds a partial file                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-013        | A connection dropped in the middle of a download is retried as the step's retry says, the second attempt succeeds, and no partial file is kept                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-014        | A download larger than SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES fails as its bytes arrive and nothing of it is stored, and a value of that variable outside its range refuses the boot naming it                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-015        | A path holding a .. segment, a leading slash or a control character fails the step before any connection, and a name with spaces and accents is written under the base directory as given                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-016        | An upload to a name that already exists fails and leaves the server's file untouched, and ifExists replace overwrites it                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-017        | A transfer path read from the data of a public webhook is refused at validate, whether the webhook is the automation's trigger or one entry of its triggers                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-018        | No run row, step output, error or server log holds a connection's password or key, and a confidential automation's run rows hold no remote file name and no content                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-019        | With transfer.upload listed in SOVRIUM_AUTOMATION_DISABLED_ACTIONS, an app declaring an upload step refuses to start naming the variable, the automation and the step, and an app holding only a listing starts                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-020        | An SFTP server that never sends its banner, and an FTP server that never sends its greeting, each fail the step at its timeout, and the step closes the connection it opened                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-021        | A rename onto a name that already holds a file fails without a rename request reaching the server, and both files keep their content, over SFTP and over FTP                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-022        | A SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES above 268435456 refuses the boot naming the variable                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-023        | The failed upload of a confidential automation leaves no remote directory or file name in its run's error                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-024        | A transfer step of an automation a stranger may start, directly or through a call from such an automation, is refused at validate when a path holds any template, even one read from an earlier step, and accepted with a literal path or a path from a caller holding the team's token                                                 | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-025        | A transfer path reached through an action template, its variables substituted, or through a call to an automation only the team may start is judged by who may start the automation the run begins in, so run data from an open webhook is refused at validate either way, and the same roads from a caller holding the team token pass | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-026        | In a run started by received mail, a script lists, downloads, uploads, renames and deletes nothing on a partner's server, each call refused with `message-derived-destination`, while a transfer step of the automation runs, and the same script started by a webhook does all five                                                    | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-027        | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, a step whose SFTP or FTP server is on a host the list does not name fails with the one unreachable message and the server sees no session, and listing the host lets the same steps through                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-TRANSFER-REGRESSION | A developer drops an export on a partner's server, lists its replies, imports the new one and archives it                                                                                                                                                                                                                               | ✅     |

### Unit contracts (E2E cannot reach them)

- **A dead SFTP connection is a failure.** ssh2's SFTP client never calls back a transfer whose connection died; it only emits `close`. The adapter fails the pending operation on `close` (and on `end` and `error`), under the one deadline that started before resolving the host.
- **No key is generated by the engine.** ssh2's own ed25519 generator emits a malformed key about one time in 128; the engine never calls it. A private key the operator gives that does not parse fails the step naming the connection and the variable, never the key.
- **basic-ftp is called one file at a time.** `downloadToDir()` and `uploadFromDir()` are never called (ADR-061 D4).
- **The confinement is a pure function**: given the base directory and a step path, it answers the remote path or a refusal; `..`, `.` segments, a leading `/`, `\`, NUL and every character under U+0020 are refused, and a path over 1024 characters is refused.
- **The temporary upload name** is `<name>.sovrium-<16 hex>.part` in the target directory.
- **The retry predicate**: a failure is retryable for `upload`, `rename` and `delete` only when it happened before the remote file or request was sent (resolve, guard, connect, handshake, host key, sign-in); for `download` and `list` every transport failure is retryable; a size-cap refusal, a path refusal, a host key mismatch and a sign-in refusal are never retryable.
- **Registration**: `transfer.upload`, `transfer.download`, `transfer.list`, `transfer.rename` and `transfer.delete` are in the handler registry, the step-read service, the disabled-action list, the agent `tools.actions` scan and the outbound-request census.
- **Environment**: `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` is an integer from 1024 to 268435456 (DEC-1485), 104857600 when unset; checked at boot (`src/domain/models/process-env/`), listed in the environment manual and `.env.example`.

### Unit contracts: deadline, memory and names (DEC-1485)

- **The opening is interruptible.** The session opens inside the step's deadline, not in an uninterruptible acquire: the SSH client's `readyTimeout` and the FTP client's own timeout are set to the time the deadline has left (never switched off), and the session's finalizer closes a client that connected but never signed in. A test drives the adapter against a socket that accepts and never writes, and sees the step fail and the socket closed within the deadline plus one second.
- **One copy of a download.** A download's chunks are kept as they arrive and joined once; no array of chunks is copied per chunk (SFTP) and no chunk list rebuilt per write (FTP). At its bound a download holds about twice its size at its peak, while it is joined.
- **The listing pattern** (`*` and `?`) is matched in time linear in the name's length (no backtracking): a 1,024-character name against a pattern of 50 `*` answers in under 10 ms.
- **An SFTP listing** skips an entry whose name is longer than 1,024 characters and stops reading a directory past 8 MiB of names, as FTP does, saying `truncated: true`.
- **A failed write** of an upload, on a connection still open, removes its `.part` file before the step fails.
- **A confidential step's error** says what failed (opened, written, renamed, removed) and never the remote directory or file name.
- **A rename's check** is a `stat` (SFTP) or `SIZE`/`MLST` (FTP) of the new name, answered "no such file" before the rename is sent; any other answer fails the step without renaming.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/transfer/` (`upload`, `download`, `list`, `rename`, `delete`), `src/domain/models/app/connections/file-transfer.ts`
- **Adapters**: `src/infrastructure/` (an SFTP adapter on `ssh2`'s `Client`, an FTP adapter on `basic-ftp`'s `Client`), behind one port the handler calls
- **Handlers**: `src/application/use-cases/automations/action-handlers/` (registered in `registry.ts`)
- **Test doubles**: `specs/fixtures/sftp-double.ts`, `specs/fixtures/ftp-double.ts`
- **Dependencies**: `ssh2` and `basic-ftp` (ADR-061 D1, D3, D4)
- **Decision**: DEC-1480

### What the manual says

- An `sftp` connection must name the server's host key fingerprint, the line `ssh-keygen -lf` prints for the server's public key, or the `SHA256:` value the server's administrator gives. Sovrium never trusts a key it has not been told.
- An `ftp` connection always encrypts. `tls: off` exists only for a server on the same machine.
- An upload writes `<name>.sovrium-<id>.part` first and renames it. If the connection drops, that temporary file can remain on the server.
- Uploads, renames and deletes are not retried once they may have reached the server, and `onFailure: rollback` never undoes a remote file. Replaying a run sends its files again.
- The transfer steps act with the connection's credential, for the app, whoever started the run.
- A server that accepts the connection and never answers fails the step at its `timeout`, like any server that stops answering.
- A rename fails when a file already has the new name: the step asks the server first. The question and the rename are two requests, so a file that appears under that name between them can still be replaced.
- A download is held in memory while it is stored: about twice its size at its peak. `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` accepts at most 256 MiB.
- A path taken from an earlier step's output stays under `baseDirectory`. An automation anyone may start (a webhook without a secret, a public endpoint, a form) names its paths literally; to fetch a file a sender names, give its webhook a secret you share with that sender.
- A symbolic link on the server can lead outside `baseDirectory`: the account's permissions on the server are the boundary there.
- The fingerprint is the one of the host key type the server negotiates (most servers offer ed25519): read it with `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -`.
