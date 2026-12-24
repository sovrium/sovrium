# Environment Variables: Encryption Key and Session Secret

> The encryption key for stored credentials and the secret that signs sessions. The app provisions both on its own; where it runs decides whether that is enough.

Use when the person asks: "my connections break after every restart", "everyone was signed out", "where is the encryption key?", "make the secrets for my server".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start. `sovrium secret generate` prints the lines to paste and writes nothing.

## Config

```bash
sovrium secret generate >> .env
```

## Variables

- `SOVRIUM_ENCRYPTION_KEY` (generated into `<data dir>/encryption-key`): master key for stored credentials, and the root the auth secret derives from.
- `AUTH_SECRET` (derived from the encryption key): signs session cookies, tokens and signed URLs; at least 32 characters. Leave it unset to derive a strong one.

The key comes from the variable, else the file an earlier start generated, else 256 new bits written with mode `0600`. Every start says which.

## When to set the key yourself

The generated key sits beside the SQLite database, so on a persistent disk they live and die together. Local development and a single SQLite server need nothing.

Set it yourself when the key and the data do not share a fate: an external database on a host whose disk resets, or any data directory that is not a persistent volume. Otherwise stored connection tokens become unreadable at each restart. Sovrium warns at boot when it recognises this.

## Constraints

- An `AUTH_SECRET` under 32 characters starts with a warning; from 0.52.0 it is refused.
- A restart that reports "generated" instead of "from" means the previous key is gone, and everything encrypted under it is unreadable.
- A data directory that cannot be written refuses to start, so the app never runs on a key it would forget.
- To stop supplying the variable on an existing install, run `sovrium secret adopt` first, so the key is kept in the file.
- Back the key up with the database: a lost key cannot be recovered, and users must reconnect.
- Setting or rotating the auth secret signs everyone out.
- Keys the app declares under `env:`: **Env Vars: App Keys**. The first administrator and OAuth providers: **Env Vars: Admin and OAuth**.

## Prove it live

Restart twice: each start reports the key as read "from" the variable or the file, never "generated", and a connected integration still works.
