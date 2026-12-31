# kitchen-sink — the capture host

A Sovrium app that declares one of everything the operator console can show:
every field type, every component type, every automation trigger, at least one
action of every family, and every top-level key. The behaviour capture boots it
so that each console page (`/_admin/...`) has something to display, in every
state worth photographing.

**It never ships.** It is not a template, `sovrium init` cannot scaffold it and nothing
in the binary reads it. It lives
here, beside the capture harness that boots it.

## Layout

It is shaped like a template, so it boots like one:

| Path                                           | What it holds                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`app.yaml`](./app.yaml)                       | The top-level keys, with a `$ref` to each part below                                       |
| [`config/`](./config/auth.yaml)                | Auth, design, languages, tables, pages, forms, automations, agents, connections, decisions |
| [`seed/`](./seed/users.yaml)                   | One account per role, rows for every table, and four files in `seed/assets/`               |
| [`templates/`](./templates/invoice.html)       | The HTML the document, PDF and email actions render                                        |
| [`content/notes/`](./content/notes/welcome.md) | Markdown served at `/notes/...`, which also turns on `/llms.txt`                           |
| [`public/`](./public/mark.svg)                 | The one static file the image and frame specimens show                                     |

## What it is built to light up

- **Tables.** `specimens` holds one column of every stand-alone field type and
  35 rows, so the console grid paginates. `parents` and `children` carry the
  relationship, count, rollup and formula columns; `audit` the system columns,
  the autonumber and the lookup; `ai_lab` the seven AI types.
- **Accounts.** admin, member, viewer, editor, auditor, opsviewer (the console's
  read-only tier), one pending invitation and one account kept for the ban
  action, all `@ks.local`. No password is written anywhere: the seed reads
  `SOVRIUM_SEED_PASSWORD`.
- **The six Welcome cells.** Two are lit as soon as the app boots: variables
  unset (`KS_REQUIRED_TOKEN` has a blank default, so the app boots while the
  console reports it unset) and invitations pending (from the seed). The
  other four need one action each from the running instance, because none of
  them can be declared:

  | Cell               | What lights it                                                                                                                                                                                                           |
  | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
  | Failed runs        | Create a `specimens` row: its automation posts to `http://127.0.0.1:9/`, which outgoing requests may not reach, so the run fails at once                                                                                 |
  | Tokens expired     | Create one account through the running server (`POST /api/auth/admin/create-user`, or accept the seeded invitation): `expired-mock` gives each NEW account an expired token. Accounts written by `sovrium seed` get none |
  | New submissions    | Submit any form, e.g. `POST /api/forms/contact/submissions`                                                                                                                                                              |
  | Automations paused | `POST /api/admin/automations/minute-tick/pause`: a pause is an operator's act, never a config key (`enabled: false` reads as "disabled", a different count)                                                              |

  The event cells (failed runs, new submissions) count only what happened
  since the instance started, so a restart darkens them again.

## Boot it

Always from a copy: a booted app writes beside its config.

```bash
cp -R scripts/harness/console-capture/behaviour/kitchen-sink "$TMP/ks"
SOVRIUM_SEED_PASSWORD=<pw> SOVRIUM_DATA_DIR="$TMP/ks/.sovrium" \
  bun run src/cli/index.ts seed "$TMP/ks/app.yaml" --today 2026-09-24
SOVRIUM_HOST_ACTIONS=1 PORT=<free port> RATE_LIMIT_WINDOW_SECONDS=1 SOVRIUM_DEV_CLOCK=2026-09-24T10:00:00Z \
  SOVRIUM_SEED_PASSWORD=<pw> AUTH_SECRET=<random> SOVRIUM_DATA_DIR="$TMP/ks/.sovrium" \
  bun run src/cli/index.ts start "$TMP/ks/app.yaml"
```

Then sign in at `/_admin/login` as `admin@ks.local` with the seed password.
`opsviewer@ks.local` holds the console's read-only tier.

`SOVRIUM_HOST_ACTIONS=1` is required: the `instance` step in
`config/automations/action-families.yaml` stops the app from booting without
it. That is also why the app declares no `code` step: with the variable set, a
`code` step stops it from booting instead.

Three things a run must NOT do, or a cell stays dark:

- set `KS_REQUIRED_TOKEN`;
- set `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` or `SOVRIUM_ALLOW_INSECURE` (the refused
  loopback call would then be attempted, and fail differently);
- set `NODE_ENV=production` (the expired-token seeding is a development aid and
  switches itself off there).

Optional variables widen what is shown: `STORAGE_MAX_TOTAL_SIZE` gives the
Files page a usage ratio, `AI_PROVIDER` and friends fill the AI columns and
the agent, `SMTP_HOST` enables the password-recovery pages and invitation mail.
