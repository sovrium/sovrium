# Seeding a Hosted App

> Fill a hosted app with the `seed/` data its deployment carries, right after a deploy or later, with no file sent from your machine.

Use when the person asks: "put my sample data on the live app", "load the starting records online", "reset the staging data from the seed files".

## Operation

```bash
sovrium deploy --seed            # deploy, then fill the empty tables from seed/
```

```console
$ sovrium seed --app atelier-crm
Seed atelier-crm on https://cloud.sovrium.com (mode if-empty)? [y/N] y
Seed run 7: queued
Seed run 7: running
  ✓ companies: created 12 records
  ✓ contacts: created 48 records
```

- `--seed` fills the empty tables from the bundle's `seed/` folder once the app answers, as `sovrium seed --app <slug> --yes` does in `if-empty` mode. Its report follows `Live at …`. Without `--seed`, a deploy writes no rows.
- `Usage: sovrium seed --app <slug> | --remote [--mode …] [--table <name>] [--today <date>] [--dry-run] [--yes]`
- The host loads the `seed/` folder of the deployment it runs with `sovrium seed` (**Seeding Data**, [cli-seed](/en/docs/cli-seed)). Nothing is read from your machine, and no webhook or automation fires; to change the data, deploy.
- `--remote` seeds the project's linked app. A plain `sovrium seed` always seeds this machine.
- `--dry-run` runs on the host against real data, and needs no confirmation.
- `replace` takes a backup on the host first and prints `Backup taken: …`. A terminal asks you to type the address; a script passes `--yes --confirm atelier-crm`.
- `upsert` follows local rules: a table with no merge key is refused.
- Invitation links stay on the host. Send them with **Resend** in the app's console.

## Constraints

- `--seed` with `--no-wait` is refused before anything is sent.
- No `seed/` folder, or the seed fails, after a deploy: the app stays live; the command exits `1` with `Deployed, but not seeded:` and the reason.
- No `--yes` in a script, or a `--confirm` naming another address.
- `--dir`, `--as`, `--request` or `--report` with `--app` or `--remote`.
- `--remote` with no link for the signed-in cloud.
- An app not on your account, with no live deployment, or whose bundle has no `seed/`: deploy one, or add the folder and deploy.
- A cloud that does not offer seeding: nothing is seeded.
- A busy cloud is waited through: `Seed run <id>: <host> is busy (HTTP 429); still waiting.`

## Prove it live

The report lists `✓ <table>: created <n> records` per table, and the hosted app's tables show those records.
