# Environment Variables: First Administrator and OAuth

> Seed the first administrator account at start, and give each sign-in provider its client credentials.

Use when the person asks: "create my admin account on the server", "let people sign in with Google", "add GitHub sign-in".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start. `sovrium admin create <email>` seeds the administrator interactively, without a password in the environment.

## Config

```bash
AUTH_ADMIN_EMAIL=owner@riverside.example
AUTH_ADMIN_PASSWORD=<at least 8 characters>
GOOGLE_CLIENT_ID=<from the Google console>
GOOGLE_CLIENT_SECRET=<from the Google console>
```

## The first administrator

- `AUTH_ADMIN_EMAIL`: email address of the seeded administrator.
- `AUTH_ADMIN_PASSWORD` (8 characters minimum): password for that account.
- `AUTH_ADMIN_NAME` (`Administrator`): display name.
- `AUTH_ADMIN_ROLE` (`admin`): role assigned to the account.

## OAuth providers

Each provider in the auth block reads `<PROVIDER>_CLIENT_ID` and `<PROVIDER>_CLIENT_SECRET`, such as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## Constraints

- Set both the email and the password, or nothing is seeded.
- `AUTH_ADMIN_EMAIL` is ignored when the database already holds an account; startup then warns, and `sovrium admin create <email>` creates it.
- The provider list is closed: `google`, `github`, `microsoft`, `slack` and `gitlab`; any other is refused by validation.
- Callback URLs come from `BASE_URL`, so set it first.

## Prove it live

On a fresh database, the start creates the account and `/_admin` accepts `AUTH_ADMIN_EMAIL` with its password. With a provider's credentials set, the sign-in page shows its button.
