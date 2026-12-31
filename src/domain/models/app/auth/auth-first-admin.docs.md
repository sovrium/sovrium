# First Administrator

> Where the first administrator comes from on a fresh database: environment variables, the CLI, or a one-time bootstrap token.

Use when the person asks: "how do I log in the first time?", "create the admin account", "I have no admin yet", "what is the token in the startup banner?".

## Operation

No operation ships for this yet: set the environment below, or run `sovrium admin create`.

## Config

```bash
AUTH_ADMIN_EMAIL=admin@example.com
AUTH_ADMIN_PASSWORD=<choose a long password>
AUTH_ADMIN_NAME=System Administrator # optional, default "Administrator"
```

The first boot creates the admin with a verified address. Later boots change nothing, so the variables can stay set. Or run `sovrium admin create admin@example.com --name "Ada Lovelace"` on the server; it prompts for the password. Or boot with no admin email and an empty database: the startup banner prints a one-time token once, to claim within the hour:

```bash
curl -X POST http://localhost:3000/api/admin/bootstrap/claim -H 'Content-Type: application/json' \
  -d '{ "token": "<64-hex-token>", "email": "admin@example.com", "password": "<choose a long password>", "name": "Admin" }'
```

`sovrium dev` prints one ready to use. Signing in with a Sovrium Cloud account is on **Sovrium Cloud Sign-in**.

## Constraints on the environment variables

- With no auth block, or once any user exists, nothing is created. If no account holds the address, startup warns; run `sovrium admin create <email>` instead.
- `AUTH_ADMIN_EMAIL` without a password, and without the Sovrium Cloud variables, creates nothing and logs a warning.
- An existing account with that address is never modified, whatever its role.
- The password must meet the minimum length. It is never logged.

## Constraints on the bootstrap claim

- An invalid, expired or already used token answers `401`, and the rest of the body is not read.
- An address nobody can receive mail at, or a password on the breach list, answers `400` saying why. The token stays valid for a corrected claim.
- Once any admin exists, the route answers `404`. A leaked token cannot reopen it.
- Only the token's hash is stored, and it is printed once, never logged.

## Prove it live

Start an empty app with `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` set: signing in with them opens a session whose user has the `admin` role.
