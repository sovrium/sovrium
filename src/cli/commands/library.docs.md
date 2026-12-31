# The Library of Ready-Made Pieces

> `sovrium library` ships blocks, connections and automation recipes inside the binary, and copies the one you pick into your config as a file you own.

Use when the person asks: "add a nice hero section", "connect my app to Stripe", "send form answers to Brevo", "is there something ready-made for a login screen?".

The library is a catalogue of well-written pieces, checked against the binary it ships in and readable offline. Pick one, and it becomes a file in your config.

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium library search brevo                       # find an entry
sovrium library show recipe/form-to-brevo          # what it installs, its parameters
sovrium library add block/hero-centered --set headline="Handmade bindings that last"
```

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

## Finding an entry

- `list` prints every entry (`--kind` narrows it). `search` ranks entries by provider, tag or title word.
- `show` prints one entry in full: what it installs, its parameters and defaults, the variables it reads, what it requires, the provider's docs link and when it was last checked.
- `--format json` makes any of the three parseable.
- Every entry has an article: `sovrium docs library` lists them, and `sovrium docs search <provider>` finds one.
- A block mirroring a shadcn/ui block also answers to shadcn's id: `sovrium library add login-03` installs `block/login-03`.

## What `add` does

The command finds your config as `sovrium start` does, or uses `--into`, which must sit inside the working directory. Then it:

1. Writes the fragment to `library/<kind>/<name>.yaml`, starting with `# sovrium-library: <id>@<version>` and, when it has parameters, a `# sovrium-library-params:` line. The file is yours to edit.
2. Wires it with one line, `- $ref: ./library/<kind>/<name>.yaml`, at the end of `components`, `connections` or `automations`. Nothing else in your config moves.
3. Lists the secrets it reads in `.env.example`, names only. `.env` is never touched.

`--set key=value` fills a parameter, and `--as <name>` installs under another name. `--dry-run` writes nothing. `--no-wire` writes the fragment and prints the line for you to place. What it installs beside the entry, its refusals and `--update` are in **Library Installs and Refusals**; single API operations are in **Library API Operations**.

## Constraints

- The library runs nothing at install time, never reaches the network, and is not loaded when your app starts.

## Prove it live

`sovrium library add block/hero-centered --dry-run` prints the fragment path and the `$ref` line it would add, and writes nothing; without `--dry-run`, `sovrium validate app.yaml` then passes.
