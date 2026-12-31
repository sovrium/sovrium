# Library Installs and Refusals

> What `sovrium library add` installs beside an entry, when it refuses or leaves your config alone, and how `--update` replaces an installed entry.

Use when the person asks: "the library refused to add the block", "add a second Stripe account", "update the block I installed", "it says the variable is not declared".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```bash
sovrium library add connection/stripe --as stripe-2   # a second account
sovrium library add block/hero-centered --update      # take this version's fragment
```

Declare the variables an entry reads under `env` first; `add` prints the lines to add:

```yaml
env:
  - key: STRIPE_SECRET_KEY
```

## What it installs beside the entry

- A recipe needing a connection installs it too, unless your config already has one of that name.
- An entry requiring another (the password-reset block installs the screen its email links to) passes on each matching `--set` value and says where each value came from.
- A block that adds records installs its form in `library/form/<name>.yaml`, wired under `forms` with the next free `id`. Add `submitTo.storeSubmission: true` to keep submissions in the inbox.
- An entry reading data binds to an existing table. `library show` lists the table and fields it expects; `--set table=<yours>` rebinds it. The library never creates a table.
- A link to the sign-in page follows `auth.loginPage` when set.
- A connection installed under another name is a second account, and reads its own variables: `--as stripe-2` reads `STRIPE_2_SECRET_KEY`, and `--as billing` reads `STRIPE_BILLING_SECRET_KEY`. An OAuth connection's client ID and secret stay shared, since they identify your registered application.

## Constraints

- Undeclared environment variables: refused. Declare them under `env` first.
- A config that does not validate, before or after the change: nothing is written; fix the reported problem first.
- A name your config already uses: refused. Use `--as`.
- A missing table or field for an entry that reads data: refused.
- A fragment you edited: never overwritten; the refusal prints the `--update` command. A fragment only reformatted by Prettier at default options still counts as unedited.
- Two entries mirroring the same shadcn block: nothing is written; use the full catalogue id.
- A key a single line cannot extend (a non-empty inline list, a `$ref` to another file, an anchor): the fragment is written, your config is left alone, and the line to add is printed. `components: []` is turned into a block list.
- A TypeScript config is never edited. The fragment is written as `.ts` and the `import` to paste is printed.
- An entry already installed and wired changes nothing. Installing it again with other parameters rewrites an unedited fragment and names each changed parameter.

## Constraints on `--update`

- It replaces the fragment with what this version writes, even if you edited it, reusing its recorded parameters (a `--set` overrides one).
- It reports what it replaced, such as `Replaced library/block/hero-centered.yaml — block/hero-centered@0.26.0, edited since it was installed, with block/hero-centered@<version>`. Your edit is gone, so commit first.
- With `--dry-run` it prints `Would replace …`.

## Prove it live

With `block/hero-centered` installed and its fragment edited, `sovrium library add block/hero-centered --update --dry-run` prints `Would replace …` and writes nothing.
