# Secrets, Backups and Updates

> What rotating a secret breaks, why a backup archive or a heap snapshot is a master credential, how updates are checked, and where to report a vulnerability.

Use when the person asks: "rotate the encryption key", "sign everyone out", "where should I keep the backups?", "how do I report a security problem?".

## Operation

No operation ships for this: the person's AI runs the commands below, and sets secrets in the host's environment. **Environment Variables: Encryption Key and Session Secret** covers the variables.

## Config

```bash
sovrium secret generate auth   # prints an AUTH_SECRET line to paste
sovrium update                 # the latest release, checksum checked
```

## Constraints on secrets

- `SOVRIUM_ENCRYPTION_KEY` (or the `encryption-key` file Sovrium writes in the data directory) protects stored connection credentials. The session-signing secret is derived from it unless you set `AUTH_SECRET`.
- A new encryption key makes stored connection tokens unreadable, so those users reconnect. Without `AUTH_SECRET`, it also signs everyone out.
- A new `AUTH_SECRET` signs everyone out and invalidates signed links and tokens. Stored credentials are unaffected.
- Setting `AUTH_SECRET` separates the two, at the price of a second secret to keep and back up.

## Constraints on backups and snapshots

- The database files and the data directory are readable by the service account only.
- A `sovrium backup` archive holds every row and usually the `encryption-key` file: whoever has it can decrypt stored credentials and, without a separate `AUTH_SECRET`, sign in as anyone. Encrypt archives before they leave the machine, restrict who reads them, and test a restore. See **Back Up and Restore**.
- `sovrium heap-snapshot` and `SIGUSR2` write a copy of the server's memory into `heap-snapshots/` in the data directory, mode `0600`. It holds records, sessions and secrets. Nothing opens a debug port or serves a snapshot over HTTP. Keep the data directory private, and delete each snapshot after analysis. See **Heap Snapshots**.

## Constraints on updates and reporting

- Only the latest release gets security fixes.
- `sovrium update` installs it and refuses when the checksum is wrong or cannot be read. `--insecure-skip-checksum` skips the check and prints `Checksum not verified`.
- Report a vulnerability by email to **security@sovrium.com**, never in a public issue. The project's `SECURITY.md` gives response times.

## Prove it live

After a new `AUTH_SECRET` and a restart, every open session lands on the sign-in page.
