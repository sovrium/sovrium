# Admin & Maintenance

> Commands you run against a deployment rather than against a config: create the account that can sign in and reset its password, produce and settle the secrets the environment needs, and upgrade the binary in place.

Use when the person asks: "create my admin account", "I forgot the admin password", "make an account for me on the new server", "reset Ines's password".

## Operation

These commands act on a deployment directly, with no running server.

```bash
sovrium admin create me@example.com                             # prompt for the password
printf '%s' "$ADMIN_PASSWORD" | sovrium admin create me@example.com --password-stdin
sovrium admin create me@example.com app.yaml --name 'Ines Moreau'
sovrium admin reset-password admin@localhost.sovrium app.yaml
```

- `Usage: sovrium admin create <email> [config] [options]` and `sovrium admin reset-password <email> [config]`.
- Secrets: **Generating and Adopting Secrets** ([cli-secrets](/en/docs/cli-secrets)). Upgrading the binary: **Updating Sovrium** ([cli-update](/en/docs/cli-update)).

## `admin create`

- The password is prompted for, hidden, unless you pass an option. In scripts prefer `--password-stdin`: a `--password 's3cret-pass'` value shows in the process list.
- Auth comes from the config path after the email, else `APP_SCHEMA`, else a built-in default, so no config file is needed. Migrations run first.
- The display name is `--name`, else `AUTH_ADMIN_NAME`, else `Administrator`. An existing account is left unchanged, name included.
- A breached password with `rejectBreachedPasswords` on is accepted, with a warning on stderr: "This password has appeared in a data breach. Choose another one and run `sovrium admin reset-password`."

## `admin reset-password`

```json
{ "email": "admin@localhost.sovrium", "password": "q3V…" }
```

- The new password is random, at least 24 characters, and printed once as one JSON line. Only its hash is stored, so keep it.
- Every session of that account is signed out.
- An account with no password, such as one using another provider, gets one.

## Constraints

Each refusal exits `1` before anything is created or changed.

- No TTY and no password option: pass `--password-stdin` or `--password`.
- An empty input, or both password options.
- A `--name` that is empty or only spaces, usually an unset shell variable.
- A `--config` flag: pass the config path as a positional argument.
- A config with no `auth` block: add one.
- `reset-password` with an address no account holds creates nothing.

## Prove it live

On the app's sign-in page, the email with the password just set or printed opens a session with the admin role.
