# Environment Variables: Development Mode and Seeding

> Show a development-mode panel with the demo account on every page, and give seeded accounts a password and seeded dates a fixed today.

Use when the person asks: "show the demo login on the page", "mark this instance as a test server", "seed the accounts without writing passwords in the files", "seed the data as of a given day".

## Operation

`sovrium dev` sets the development-mode variables itself (see **The Dev Session**); a value already set wins. `sovrium seed` reads the seeding variables. Otherwise set them in a `.env` beside the config, or in the host's environment.

## Config

```bash
SOVRIUM_DEV_MODE=on
SOVRIUM_DEV_NAME=Riverside Studio demo
SOVRIUM_DEV_EMAIL=demo@riverside.example
SOVRIUM_DEV_PASSWORD=<demo password>
SOVRIUM_SEED_PASSWORD=<password for seeded accounts>
SOVRIUM_SEED_TODAY=2026-09-24
```

## Constraints on development mode

- A panel on every page says the instance is in development mode, its data is disposable, and which account to use. Off unless turned on.
- `SOVRIUM_DEV_MODE`: the master switch; `on`, `true`, `1` or `yes` turns it on, anything else leaves it off.
- `SOVRIUM_DEV_NAME`: the name in the panel title. `SOVRIUM_DEV_URL`: the target of the panel's "Learn more" link.
- `SOVRIUM_DEV_EMAIL` and `SOVRIUM_DEV_PASSWORD`: the sign-in shown, display-only, never sourced from the admin seed.
- Behind a public origin, the banner warns that every visitor sees the email. The old `SOVRIUM_DEMO_*` names are no longer read. Dev mode lets wallet sign-in work locally without `BASE_URL`.

## Constraints on seeding

- Read by `sovrium seed` only.
- The password in `SOVRIUM_SEED_PASSWORD` goes to every `seed/users.yaml` account that does not give its own, so a template ships its accounts without their passwords.
- `SOVRIUM_SEED_TODAY`: the day `{{today…}}` resolves against, as `YYYY-MM-DD`; the `--today` flag wins over it.

## Prove it live

With `SOVRIUM_DEV_MODE=on`, every page shows the panel with `SOVRIUM_DEV_EMAIL`; `sovrium seed` then signs in as a seeded account with `SOVRIUM_SEED_PASSWORD`.
