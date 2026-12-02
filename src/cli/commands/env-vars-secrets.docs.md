# Environment Variables: Secrets

> The encryption key for stored credentials, the secret that signs sessions, the first administrator, and the OAuth provider credentials.

An app protects itself with two secrets, and provisions both on its own. Where it runs decides whether that is enough.

```bash
sovrium secret generate >> .env
```

| Variable                 | Default                                    | Description                                                                  |
| ------------------------ | ------------------------------------------ | ---------------------------------------------------------------------------- |
| `SOVRIUM_ENCRYPTION_KEY` | Generated into `<data dir>/encryption-key` | Master key for stored credentials, and the root the auth secret derives from |
| `AUTH_SECRET`            | Derived from the encryption key            | Signs session cookies, tokens and signed URLs; 16 characters minimum         |

The key comes from the variable, else the file an earlier start generated, else 256 new bits written with mode `0600`. Every start says which. `sovrium secret generate` prints lines to paste and writes nothing.

:::details When the key is lost or cannot be written

- **A restart that reports "generated" instead of "from"** means the previous key is gone, and everything encrypted under it is unreadable.
- **A data directory that cannot be written** refuses to start, so the app never runs on a key it would forget.

:::

## When to set the key yourself

The generated key sits beside the SQLite database, so on a persistent disk they live and die together. Local development and a single SQLite server need nothing.

Set it yourself when the key and the data do not share a fate: an external database on a host whose disk resets, or any data directory that is not a persistent volume. Otherwise stored connection tokens become unreadable at each restart. Sovrium warns at boot when it recognises this.

To stop supplying the variable on an existing install, run `sovrium secret adopt` first, so the key is kept in the file.

Back the key up with the database: a lost key cannot be recovered, and users must reconnect. Setting or rotating the auth secret signs everyone out.

## Seeding the first administrator

Set both the email and the password, or nothing is seeded.

| Variable              | Default         | Description                                                                                                                                                       |
| --------------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_ADMIN_EMAIL`    | —               | Email address of the seeded administrator. Ignored when the database already holds an account; startup then warns, and `sovrium admin create <email>` creates it. |
| `AUTH_ADMIN_PASSWORD` | —               | Password for that account, 8 characters minimum                                                                                                                   |
| `AUTH_ADMIN_NAME`     | `Administrator` | Display name                                                                                                                                                      |
| `AUTH_ADMIN_ROLE`     | `admin`         | Role assigned to the account                                                                                                                                      |

`sovrium admin create <email>` does the same interactively, without a password in the environment.

## OAuth providers

Each provider in the auth block reads `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`, such as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The list is closed: `google`, `github`, `microsoft`, `slack` and `gitlab`; any other is refused by validation. Callback URLs come from `BASE_URL`, so set it first.
