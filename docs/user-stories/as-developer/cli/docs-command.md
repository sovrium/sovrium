# `sovrium docs`

> **Feature Area**: CLI — read the platform manual offline, out of the binary
> **Schema**: `src/domain/models/app/` (the annotations the option tables expand from)
> **E2E Specs**: `specs/cli/docs-command.spec.ts`

---

## Overview

The manual for the binary ships **inside** the binary. `sovrium docs` reads it — offline, with no config file, no database and no network — so an agent or a person configuring a Sovrium app learns the rules from the artifact they are running rather than from a web page that may describe a different version.

Every criterion below runs the verb **from source**. That the same verb renders the same prose **out of a compiled binary** is a packaging guarantee, and it is asserted where the other compiled-binary guarantees live: `CLI-PACKAGING-CLI-010`..`012` in [`binary-packaging-tier.md`](../infrastructure/binary-packaging-tier.md). The distinction is not academic — a fragment is reached by a repo-relative path in one runtime and by an embedded path in the other, so a reader that works here can still fail there.

This is the same promise `sovrium types` already makes for the TypeScript surface, extended from types to prose: the declaration emitted by `sovrium types` describes the schema **that** binary accepts, and the manual printed by `sovrium docs` describes **that** binary's behaviour. A version skew between the running engine and the documentation it hands you is not representable.

**Two halves, assembled at read time.** The narrative is authored as markdown fragments co-located with the code they describe (`src/domain/models/app/llms/llms.docs.md` sits beside `llms.ts` and `llms.test.ts`). The option tables are **not authored at all**: a fragment carries a directive naming a schema, and the command expands it from that schema's own annotations when it prints. A table can therefore never fall behind the option it documents, because it does not exist until the moment it is read.

**Markdown is the default, not JSON**, as for `sovrium design-system`: the default consumer is a model reading a context window, and piping the manual into a prompt should need no flag. `--format json` is for tooling — the website renders its documentation zone from it.

### Behaviour blocks come from acceptance criteria, not from prose

Each article names the user stories it documents. The command renders their passing acceptance criteria as a `Behaviour` block, grouped by story. A line in that block is therefore not a claim someone wrote next to a feature; it is the criterion of a test that is authored and not pinned. Criteria whose spec is still `test.fixme()` are omitted, so the manual never describes behaviour that has not been specified.

What this does **not** prove is stated plainly rather than implied: "authored and not pinned" is a build-time signal. Whether the spec passes is what the CI end-to-end run asserts, and a criterion that is wrong ships wrong.

### Three refusals, each a refusal rather than a fallback

- **An unknown `--format`.** Falling back to markdown silently is the worse failure: a build step asking for `yaml` receives markdown, exits 0, writes the wrong file, and nobody looks again. It exits non-zero naming the accepted values.
- **A `--lang` other than `en`.** The in-binary manual is English. The flag exists so that adding a locale later is not a breaking change, and it refuses anything else **by name** instead of quietly serving English to someone who asked for French and will not check.
- **An unknown section, article or option path.** A reader who typed a path that does not exist needs to learn what does, not receive the table of contents and assume their path was empty.

Each refusal spec carries a **positive control** proving the command exists and exits 0 on good input. Without it every assertion is satisfied by a binary with no `docs` command at all, since an unknown subcommand also exits non-zero.

### Determinism

`sovrium docs --full` is a pure function of the binary. Two runs of one binary produce identical bytes, which is what lets the website pin a version, regenerate, and treat any diff as a real change rather than as noise.

### Exporting the manual for a site built outside this repository

A published documentation site is derived from this manual. A site that lives in its own repository has only the released binary, so the binary writes the tree itself: `--export <dir>` is that capability, and the Sovrium website uses it.

**The contract**, kept deliberately small:

- **One file per registered article**, `<dir>/<slug>.md`: a six-key frontmatter block (`title`, `description`, `keywords`, `section`, `order`, `sidebarLabel`) followed by exactly the body `sovrium docs <section>/<slug>` prints. Links a website cannot follow (a relative path, a source file) are flattened to their words. The export writes exactly one file per article the registry in `src/docs/sections/` declares, each carrying that entry's section, order and title, which is what `CLI-DOCS-017` pins; the website regenerates its English docs tree from this export and byte-compares it in its own repository.
- **One manifest**, `<dir>/_nav.json`, carrying what a sidebar needs without re-reading the articles. Its shape:

  ```json
  {
    "format": "sovrium-docs-export",
    "schemaVersion": 1,
    "engine": "0.26.0",
    "lang": "en",
    "tabs": ["learn", "platform", "…"],
    "sections": [
      {
        "slug": "app-schema",
        "title": "App Schema",
        "tab": "platform",
        "order": 9000,
        "articles": [
          {
            "slug": "llms-txt",
            "title": "Publish llms.txt",
            "sidebarLabel": "Publish llms.txt",
            "order": 9060,
            "file": "llms-txt.md"
          }
        ]
      }
    ],
    "files": ["…", "llms-txt.md", "…"]
  }
  ```

  `sections` is in manual reading order and `articles` in section order; `tabs` is first-appearance order; `engine` is `sovrium --version`; `files` is every file the export wrote other than the manifest, sorted. Labels, icons and landing paths are **not** in it — they are the site's copy and design.

- **Deterministic.** Two exports from one binary are byte-identical, manifest included: no timestamp, no absolute path, no map-order dependence.
- **The directory is created, parents included, if it does not exist.** An existing **empty** directory is accepted.
- **A non-empty directory is refused** unless `--force` is passed, naming the directory and the flag. Nothing is written by a refused run.
- **`--force` replaces what the export owns and nothing else.** Ownership is the previous export's own `_nav.json` `files` list: those files are removed, the new set is written, and anything the manifest never listed — the four project articles a site authors itself (licence, trademark, contributing, how Sovrium is built) — is left untouched. A target with no manifest has no owned files, so `--force` then only overwrites the paths it writes. It never clears the directory.
- **`--export` is its own output mode.** It refuses to run without a directory, and refuses to combine with an address, a subcommand, `--full`, `--list-sections`, `--section`, `--output` or `--format`, naming both flags — choosing one silently would leave the caller not knowing which output they got. `--lang` follows its usual rule: `en`, or refused by name.
- **It works from the compiled binary**, reading the embedded payload with no source tree on disk. That is asserted where the other compiled-binary guarantees live: `CLI-PACKAGING-CLI-013`.
- **Exit codes** follow the verb: `0` on success with a one-line notice on stdout naming the count and the directory, `1` with the reason on stderr for every refusal.

A translation is authored on the site, against the exported English; the in-binary manual is English-only.

### The library section

The catalogue `sovrium library` installs from ([`commands/library.md`](commands/library.md)) is documented in the same manual, so the reader who finds an entry also finds how to use it without leaving the terminal.

- **One section, `library`**, whose index lists every entry grouped by kind — blocks, connections, recipes — with its one-line title.
- **One article per entry**, addressed `library/<kind>-<slug>` (`library/connection-qonto`, `library/block-hero-centered`). It states what the entry installs and where, its parameters, the environment variables it reads (names only), what it requires, the provider documentation link and the verification date, the exact `sovrium library add` command, and the manual articles of the platform features it is built on. Its Behaviour block comes from the stories the entry cites, like every other article.
- **One article per provider, not per endpoint.** A provider with hundreds of endpoints gets one article with an operation table grouped by tag; a per-endpoint article would drown the index and the search results alike.
- **Entries are in the search corpus.** `sovrium docs search qonto` returns `library/connection-qonto` alongside the connections article, because the reader searching for a provider name is exactly the reader the entry exists for.
- **There is no `sovrium docs library` sub-command.** `library` is a section slug, and a `docs` sub-command with the same name as a section hides that section's index — the reader typing `sovrium docs library` must get the section, not a different verb. Installing is `sovrium library add`, a verb of its own.

The website does not publish one page per entry. It receives a single generated index page of the catalogue; the entry articles live in the binary.

---

## US-CLI-DOCS-COMMAND: Read the Platform Manual Out of the Binary

**As a** developer or AI agent configuring a Sovrium app,
**I want to** search and read the complete platform documentation from the command line,
**so that** I learn how to configure the binary I am actually running, without a web search and without relying on pretrained knowledge that may be out of date.

### Configuration

```bash
# The table of contents
sovrium docs

# A whole section, or one article
sovrium docs app-schema
sovrium docs app-schema/publish-llms-txt

# Find the article that covers a topic
sovrium docs search llms

# Look one thing up
sovrium docs config llms.full
sovrium docs env DATABASE_URL
sovrium docs cli migrate

# The whole manual, for a context window
sovrium docs --full
sovrium docs --full --format llms --output llms-full.txt

# Regenerate a documentation site's article tree from the binary alone
sovrium docs --export content/docs/en
sovrium docs --export content/docs/en --force   # replace a previous export
```

Point an agent at it from the project's `CLAUDE.md`:

```markdown
The complete manual ships in the `sovrium` binary — do not search the web.
Run `sovrium docs search <topic>`, then `sovrium docs config <path>`.
The docs describe THIS binary: check `sovrium --version`.
```

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                     | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-DOCS-001          | Prints a table of contents naming every registered section                                                                                                                    | ✅     |
| CLI-DOCS-002          | `<section>/<slug>` prints the article with its option table expanded from the schema                                                                                          | ✅     |
| CLI-DOCS-003          | `search <query>` returns the slug of an article whose body matches                                                                                                            | ✅     |
| CLI-DOCS-004          | `config <path>` prints one option's kind, default and description                                                                                                             | ✅     |
| CLI-DOCS-005          | `env <NAME>` prints an environment variable's documentation                                                                                                                   | ✅     |
| CLI-DOCS-006          | `cli <verb>` prints a command's documentation beside its help text                                                                                                            | ✅     |
| CLI-DOCS-007          | `--list-sections` prints the section slugs and exits                                                                                                                          | ✅     |
| CLI-DOCS-008          | `--full` is deterministic: two runs of one binary produce identical bytes                                                                                                     | ✅     |
| CLI-DOCS-009          | `--format json` prints a parseable document carrying sections and articles                                                                                                    | ✅     |
| CLI-DOCS-010          | Refuses an unknown `--format` rather than silently defaulting                                                                                                                 | ✅     |
| CLI-DOCS-011          | Refuses a `--lang` other than `en` rather than serving English to a reader who asked else                                                                                     | ✅     |
| CLI-DOCS-012          | Refuses an unknown section or article by name rather than printing the whole manual                                                                                           | ✅     |
| CLI-DOCS-013          | Runs offline: no config file in the working directory, no database, no network                                                                                                | ✅     |
| CLI-DOCS-014          | An article's Behaviour block lists the passing acceptance criteria of the stories it cites                                                                                    | ✅     |
| CLI-DOCS-015          | `admin <page>` prints the console route matching a page name, its summary and its article                                                                                     | ✅     |
| CLI-DOCS-016          | `--export <dir>` writes one markdown file per registered article and a nav manifest                                                                                           | ✅     |
| CLI-DOCS-017          | Exports exactly one file per registered article, carrying its section, order and title                                                                                        | ✅     |
| CLI-DOCS-018          | The exported `_nav.json` manifest describes the sections, tabs and article order                                                                                              | ✅     |
| CLI-DOCS-019          | `--export` is deterministic: two runs of one binary produce identical bytes                                                                                                   | ✅     |
| CLI-DOCS-020          | Refuses to export into a non-empty directory without `--force`                                                                                                                | ✅     |
| CLI-DOCS-021          | `--force` replaces only the files a previous export owns                                                                                                                      | ✅     |
| CLI-DOCS-022          | Refuses `--export` without a directory or combined with another output mode                                                                                                   | ✅     |
| CLI-DOCS-023          | `sovrium docs library` prints the library section index listing entries by kind                                                                                               | ✅     |
| CLI-DOCS-024          | A library entry article prints its install command, environment variable names and provider link                                                                              | ✅     |
| CLI-DOCS-025          | `search <provider>` returns the provider's library entry article                                                                                                              | ✅     |
| CLI-DOCS-026          | `config <path>` resolves a key that contains a colon, such as `pages[].meta.og:site_name`, and still refuses an unknown one                                                   | ✅     |
| CLI-DOCS-027          | `search <query>` matches an identifier spelled with underscores, such as `SOVRIUM_PREVIEW_TOKEN`, as written in the body                                                      | ✅     |
| CLI-DOCS-028          | `--export` writes no section other than the library above twenty articles; every article keeps its slug and its tab, and an address written as `<section>/<slug>` answers too | ✅     |
| CLI-DOCS-REGRESSION   | An agent can find, read and look up configuration entirely offline                                                                                                            | ✅     |
| CLI-DOCS-REGRESSION-2 | A consumer repository can regenerate its docs tree from the binary alone                                                                                                      | ✅     |
| CLI-DOCS-REGRESSION-3 | An agent can find a library entry in the manual and read how to install it                                                                                                    | ⏳     |

`CLI-DOCS-015` reads the console's own fragments: `admin-dashboard` and `design-system-console` each carry a route inventory, and `src/docs/docs-structure.test.ts` reconciles every row of it against `resolveAdminPresetApp().pages[].path` in both directions. That table is the index the lookup reads, which is why the lookup needs no second source — a route it can find is a route the binary serves, and a route the binary serves is a row it can find.

The contract, in the shape of `config`, `env` and `cli`:

- a reader spells the page as they hold it — `records`, `/records`, `/tables`, `/_admin/records` — so the query matches against the route AND the row's summary, after a leading `/_admin` and `/` are stripped;
- each match prints the full `/_admin…` route, its one-line summary, and the `sovrium docs <address>` that documents it;
- no argument refuses by name, as `sovrium docs cli` does;
- no match refuses and names `sovrium docs admin/admin-dashboard`, rather than printing an empty list that reads as "the console has no such surface";
- `--format json` prints `{ page, routes: [{ route, summary, article }] }`.

### Keys that contain a colon

A few config keys carry a colon in their own name: the Open Graph shorthands under `pages[].meta` (`og:site_name`, `og:title` and their siblings) are written exactly as the HTML meta property they produce. `sovrium docs config` accepts such a key as the config writes it, the way the generated SEO reference prints it, and refuses a colon key the schema does not declare (`CLI-DOCS-026`). In a shell the path is quoted anyway (`'pages[].meta.og:site_name'`), because `[]` is a glob in zsh.

### Identifiers spelled with underscores

An identifier spelled with underscores, such as an environment variable name, is matched as written in the article body, and the excerpt shows it whole. The body is flattened to plain text before matching, and the flattening keeps an underscore between two word characters (`SOVRIUM_PREVIEW_TOKEN`, `site_name`) while it unwraps `_italic_` and `__bold__` (`CLI-DOCS-027`).

### Implementation References

- **Command**: `src/cli/commands/docs.ts`, dispatched from `src/cli/runtime/dispatch.ts`, with a `COMMAND_HELP` entry opening with `Usage:`.
- **Payload**: the fragments are embedded as files and read lazily, so `sovrium start` loads none of them. The manual is the only thing the verb imports, and it imports it inside the handler.
- **Option tables**: expanded from the schema's own annotations — `description`, `defaultNote`, `examples` and the closed-union members — so a table is generated rather than transcribed.
- **Search**: the matcher that backs the platform's content search, which matches article bodies and returns an excerpt around the hit. No index file, no dependency.
- **Mirror `sovrium design-system`'s flag behaviour**: stdout by default, one destination per run, `--output` creating parent directories, notices to stderr so `--format json` stays parseable.

---

## Coverage Summary

| User Story          | Title                                      | Spec Count             | Status |
| ------------------- | ------------------------------------------ | ---------------------- | ------ |
| US-CLI-DOCS-COMMAND | Read the Platform Manual Out of the Binary | 28 + 3 regressions     | ⏳     |
| **Total**           |                                            | **28 + 3 regressions** |        |
