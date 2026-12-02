# The Library of Ready-Made Pieces

> `sovrium library` ships blocks, connections and automation recipes inside the binary, and copies the one you pick into your config as a file you own.

The library is a catalogue of well-written pieces, checked against the binary it ships in and readable offline. Pick one, and it becomes a file in your config.

```text
Usage: sovrium library list [--kind <kind>] [--category <c>] [--format md|json]
       sovrium library search <query> [--limit <n>]
       sovrium library show <id>
       sovrium library add <id> [--set key=value]... [--as <name>] [--into <config>] [--dry-run] [--no-wire] [--update]
       sovrium library add <provider>/<operation> [--dry-run]
       sovrium library add <provider> --tag <group> | --all [--yes] [--dry-run]
```

| Kind         | Installs into | Example                |
| ------------ | ------------- | ---------------------- |
| `block`      | `components`  | `block/hero-centered`  |
| `connection` | `connections` | `connection/qonto`     |
| `recipe`     | `automations` | `recipe/form-to-brevo` |

Every entry has an article: `sovrium docs library` lists them, and `sovrium docs search <provider>` finds one.

## Finding an entry

```bash
sovrium library search brevo
sovrium library show recipe/form-to-brevo
```

`list` prints every entry (`--kind` narrows it). `search` ranks entries by provider, tag or title word. `show` prints one entry in full: what it installs, its parameters and defaults, the variables it reads, what it requires, the provider's docs link and when it was last checked. `--format json` makes any of the three parseable.

A block mirroring a shadcn/ui block also answers to shadcn's id: `sovrium library add login-03` installs `block/login-03`.

## Installing an entry

```bash
sovrium library add block/hero-centered --set headline="Handmade bindings that last"
```

The command finds your config as `sovrium start` does, or uses `--into`, which must sit inside the working directory. Then it:

1. **Writes the fragment** to `library/<kind>/<name>.yaml`, starting with `# sovrium-library: <id>@<version>` and, when it has parameters, a `# sovrium-library-params:` line. The file is yours to edit.
2. **Wires it** with one line, `- $ref: ./library/<kind>/<name>.yaml`, at the end of `components`, `connections` or `automations`. Nothing else in your config moves.
3. **Lists the secrets it reads** in `.env.example`, names only. `.env` is never touched.

`--set key=value` fills a parameter, and `--as <name>` installs under another name. `--dry-run` writes nothing. `--no-wire` writes the fragment and prints the line for you to place.

- **A recipe needing a connection** installs it too, unless your config already has one of that name.
- **An entry requiring another** (the password-reset block installs the screen its email links to) passes on each matching `--set` value and says where each value came from.
- **A block that adds records** installs its form in `library/form/<name>.yaml`, wired under `forms` with the next free `id`. Add `submitTo.storeSubmission: true` to keep submissions in the inbox.
- **An entry reading data** binds to an existing table. `library show` lists the table and fields it expects; `--set table=<yours>` rebinds it. The library never creates a table.
- **A link to the sign-in page** follows `auth.loginPage` when set.

A connection installed under another name is a second account, and reads its own variables: `sovrium library add connection/stripe --as stripe-2` reads `STRIPE_2_SECRET_KEY`, and `--as billing` reads `STRIPE_BILLING_SECRET_KEY`. An OAuth connection's client ID and secret stay shared, since they identify your registered application.

:::details When `add` refuses or leaves your config alone

- **Undeclared environment variables.** Declare them under `env` first; `add` prints the lines to add:

  ```yaml
  env:
    - key: STRIPE_SECRET_KEY
  ```

- **A config that does not validate**, before or after the change. Nothing is written; fix the reported problem first.
- **A name your config already uses.** Use `--as`.
- **A missing table or field** for an entry that reads data.
- **A fragment you edited.** Never overwritten; the refusal prints the `--update` command. A fragment only reformatted by Prettier at default options still counts as unedited.
- **Two entries mirroring the same shadcn block.** Nothing is written; use the full catalogue id.
- **A key a single line cannot extend** (a non-empty inline list, a `$ref` to another file, an anchor). The fragment is written, your config is left alone, and the line to add is printed. `components: []` is turned into a block list.
- **A TypeScript config** is never edited. The fragment is written as `.ts` and the `import` to paste is printed.

An entry already installed and wired changes nothing. Installing it again with other parameters rewrites an unedited fragment and names each changed parameter.

:::

## Updating an installed entry

```bash
sovrium library add block/hero-centered --update
```

`--update` replaces the fragment with what this version writes, even if you edited it, reusing its recorded parameters (a `--set` overrides one). It reports what it replaced, such as `Replaced library/block/hero-centered.yaml — block/hero-centered@0.26.0, edited since it was installed, with block/hero-centered@<version>`. Your edit is gone, so commit first. With `--dry-run` it prints `Would replace …`.

## Installing API operations one by one

Several connections carry their provider's API endpoints, generated from the vendor's API description. `sovrium library search campaign` lists matching operations (twenty unless `--limit` says otherwise), and `sovrium library show lemlist/get-campaigns` prints one. `sovrium docs library/connection-<provider>` lists them all.

```bash
sovrium library add lemlist/get-campaigns
sovrium library add lemlist --tag campaigns
```

This declares the operation under `operations` in `library/connection/lemlist.yaml`, installing the connection first if needed. `--tag <group>` declares a group, and `--all` every operation, asking for `--yes` past fifty. A hand-written connection such as `trello` takes single operations, like `trello/create-card`.

:::details When adding an operation refuses

- **An unknown group** is refused with the real ones listed.
- **An operation the connection does not declare** is refused with its article's address. `--tag` and `--all` apply to generated operations only.
- **An edited connection fragment** is left as it is; the operations are printed for you to paste.

:::

The library runs nothing at install time, never reaches the network, and is not loaded when your app starts.
