# File Server and SSH Connections

> An SFTP or FTP file server for the transfer steps, or one of your servers for the SSH command step, with its host key pinned and its secrets in the environment.

Use when the person asks: "drop our orders on the carrier's SFTP", "pick up files from an FTP server", "run a command on our server".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: CARRIER_SFTP_KEY }]
connections:
  - name: carrier-sftp
    type: sftp # or ftp, or ssh (same props except baseDirectory)
    props:
      host: sftp.carrier.example
      username: acme-orders
      privateKey: $env.CARRIER_SFTP_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
      baseDirectory: /inbox
```

An `sftp` or `ftp` connection serves the `transfer` steps (**Transfer Actions**); an `ssh` connection serves the `ssh/command` step (**SSH Command Action**).

## Constraints

- `password`, `privateKey` and `passphrase` must be `$env.NAME`. Anything else is refused at validation.
- `sftp` and `ssh` need `hostKeyFingerprint`. Read it with `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -`. Sovrium never trusts an unnamed key and never generates one.
- `ftp` always uses explicit TLS, checked against the system's authorities or the `ca` named. `tls: off` works only for `localhost`, `127.0.0.1` or `::1`.
- The SSH account is the only fence on the host. Give it only what the declared commands need.

## Prove it live

`sovrium validate` accepts the config; a `transfer` step naming `carrier-sftp` lists `/inbox` in its run.
