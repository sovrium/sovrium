# Generating and Adopting Secrets

> Print the secrets a deployment's environment needs with `sovrium secret generate`, and settle an encryption key given by environment into the data directory with `sovrium secret adopt`.

Use when the person asks: "generate the secrets for my .env", "the server refuses to start without SIGNATURE_OTP_SECRET", "stop passing the encryption key as a variable", "make a new auth secret".

## Operation

```bash
sovrium secret generate                      # AUTH_SECRET, SOVRIUM_ENCRYPTION_KEY, SIGNATURE_OTP_SECRET
sovrium secret generate auth >> .env         # append just AUTH_SECRET
sovrium secret generate encryption           # the encryption key only
sovrium secret generate signatures >> .env   # the signing-code secret only
```

- `Usage: sovrium secret generate [scope]`; `scope` is `auth`, `encryption`, `signatures` or `all` (the default).
- Each secret is 256 bits as 64 hex characters, printed as a `.env` line on stdout; notes go to stderr. Nothing is written to disk.
- You need not set the first two: the encryption key is generated in the data directory on first start, and `AUTH_SECRET` is derived from it.
- `SIGNATURE_OTP_SECRET` is needed once a signing flow declares `verify`; without it the server refuses to start and names this command.

## Adopting a key given by environment

```bash
export SOVRIUM_ENCRYPTION_KEY=<the key currently in use>
sovrium secret adopt
```

It prints `Encryption key adopted — written to /srv/app/.sovrium/encryption-key (mode 0600)`.

- This writes the key from `SOVRIUM_ENCRYPTION_KEY` into `<data dir>/encryption-key`. Run it before you stop supplying the variable, or the next start generates a new key and orphans every stored credential.
- Running it again with the same key exits `0`, so a deploy script can run it on every release.
- Back up the file: it is then the only copy of the key. Losing it makes stored connection tokens unreadable, and users must reconnect.

## Constraints

- `adopt` with no key in the environment: it names the variable. Nothing is written.
- `adopt` when a different key is already stored: the file is untouched. To keep the stored key, unset the variable. If the environment holds the key your data was encrypted with, delete the file first.

## Prove it live

`sovrium secret generate auth` prints one `AUTH_SECRET=` line of 64 hex characters; after `adopt`, `<data dir>/encryption-key` exists with mode `0600` and a start without the variable still decrypts stored credentials.
