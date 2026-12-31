# Upgrade from 0.51: what can stop the start

> What Sovrium 0.52.0 refuses at start with a config 0.51 accepted, how to see it before you restart, and which page says the rest.

Use when the person asks: "after updating to 0.52 my app won't start", "what changes between 0.51 and 0.52?", "after the update the server does not start on my database", "why is {{loop.item}} refused in my code?".

## Operation

No operation ships for this yet: check the config and the database with the new version, while the old server still serves.

```bash
sovrium update
sovrium validate app.yaml          # names each step to correct
sovrium migrate app.yaml --check   # says when PostgreSQL is older than 15
```

## Upgrading from 0.51: configs refused at start

- **The code of a step in a loop or a branch that holds `{{…}}`**, a named code action used there included. The comment lines at the top of the code, before its first other line, are not read; the rest is, comments included. In any other step, braces in code stay plain text.
  - You see: `Step 'writeLabel' of automation 'print-crates' names {{loop.item}} in its code. Pass it in inputData, and read context.inputData in the code.`
  - Write `inputData: { crate: '{{loop.item}}' }` in the step's `props`, and `context.inputData.crate` in the code.
- **An ssh command that reads a variable filled from the run or from `$env`.**
  - You see: `Step 'archive' of automation 'archive-invoice' fills the variable 'region' of the action 'store-by-region' from the run, and its command reads $region. An ssh command is fixed in the config: pass the value in args or stdin.`
  - Take `$region` out of `command` and write `args: ['--', '$region']`. A word the config itself writes may stay in `command`.
  - Filled from `$env`, `$region` is refused in `args` and `stdin` too: write the word in the config, or keep the value on the host, where the command reads it.

## Upgrading from 0.51: PostgreSQL 15

An app on SQLite skips this.

- **Sovrium needs PostgreSQL 15 or later.** On PostgreSQL 14 it does not start: upgrade the database first. The start names the version it found, writes nothing in the database and exits 1, so the previous Sovrium still runs on it.
- **Do not restore a backup into PostgreSQL 14 with this version.** One made by 0.51 or earlier is restored whole, `--force` replacing the data there, then the start is refused. If you did, restore the same archive into a server 15 or later, or reinstall the version that made it.

## Upgrading from 0.51: a long run history on SQLite

After the first start, the server reads the whole automation run history once, in the background, and every request waits during short pauses. With several hundred thousand runs, restart at a quiet hour: on the two disks measured, with 1,000,000 runs, the longest pause was about 1 s and the reading took up to 10 minutes. Another disk can give other figures.

## Read next, for what you use

- Automations, scripts, ssh, browser runs: **Upgrade from 0.51: automations and scripts**.
- The run history, replays, runs that open an account: **Upgrade from 0.51: what a run shows**.
- AI agents and their approvals: **Upgrade from 0.51: agents**. Models: **Upgrade from 0.51: AI models**.
- Your own programs that call sign-in, keys, links or shares: **Upgrade from 0.51: requests that give an access**.
- Files, forms, large requests: **Upgrade from 0.51: files, forms and request sizes**, then once **Upgrade from 0.51: form answers to look at**.
- Backups: **Upgrade from 0.51: backup and restore**. New projects and bundles: **Upgrade from 0.51: init and bundle**.
- Accounts: **Upgrade from 0.51: accounts and erasure**, **Upgrade from 0.51: passkeys**.
- Going to 0.53 or later: **Upgrade from 0.52: start here**.
- What a later version refuses: **Upgrade from 0.51: warnings refused from 0.54.0**.

From 0.50 or earlier, read the five **Upgrade to 0.51** pages as well, **Upgrade to 0.51: refused configs** first.

## Prove it live

`sovrium validate app.yaml` run with 0.52.0 prints `Valid configuration: <app name>`, and after the restart the app's pages and records answer as before.
