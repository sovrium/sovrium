# Upgrade from 0.52: templates and commands

> The new name of each template, and what `sovrium init`, `update` and `reload` answer differently in Sovrium 0.53, for a person or a script.

Use when the person asks: "the template I used is not in the list", "my install script fails since the update", "how do I stop the server asking for new versions?", "why does my new project have fewer records?".

## Operation

No operation ships for this: change the names and the flags in your scripts.

```bash
sovrium templates                        # the names of today
sovrium init my-shop --template inventory
```

## Upgrading from 0.52: the names of the templates

A template is named for the job it does. A name of 0.51 or 0.52, with or without `-alternative`, opens the template below with a notice, and **stops at the next minor release**. Projects already made are not changed.

| 0.52                    | Now                |
| ----------------------- | ------------------ |
| `airtable`              | `crm`              |
| `baserow`               | `inventory`        |
| `google-sheets`         | `expenses`         |
| `zite`                  | `equipment-loans`  |
| `typeform`              | `survey`           |
| `google-forms`, `tally` | `registrations`    |
| `jotform`               | `client-intake`    |
| `fillout`               | `hiring`           |
| `microsoft-forms`       | `staff-requests`   |
| `zapier`, `make`, `n8n` | `automations`      |
| `notion`                | `projects`         |
| `webflow`               | `website`          |
| `supabase`              | `backend`          |
| `retool`                | `order-management` |

## Upgrading from 0.52: new projects

- **A template starts with a few records in each list**, where some had dozens. A test that counts them needs its new number.
- **A new project keeps its sign-in, its languages and each table in files of their own under `config/`**, named by `app.yaml`.
- **`--flag=value` is read on every command**, as `--flag value` is: `--template=inventory` used to write a blank app. An empty `--template=`, `--from=`, `--from-url=`, `--from-bundle=` or `--expect-sha256=`, often a variable nobody set, stops `sovrium init` with exit 1.

## Upgrading from 0.52: sovrium update

- **What it does not read is refused with exit 1 before anything runs**: `--yes`, `--force`, a misspelt flag. Remove it: `sovrium update` asks nothing.
- **`--check` installs nothing, however it is spelled**, `--check=false` included. It exits 0 when up to date, 1 when an update exists, 2 when it fixes a security problem, 3 when it cannot tell. `--check --json` prints the status for a program: **Checking for Updates**.
- **A server looks for a new release after it starts, then once a day**, and says so in its log and in the console. `SOVRIUM_UPDATE_CHECK=off` stops it.

## Upgrading from 0.52: sovrium reload

- **`sovrium reload` answers for the files as they are when it is run**, not for an earlier reload still under way.
- A server started by 0.52 or older does not say which files a reload read, so the answer can be about one begun a moment before: `sovrium restart` once after the update.

## Prove it live

`sovrium --version` prints 0.53, and `sovrium update --check; echo $?` prints a number from 0 to 3 without installing anything.
