# Init Command

> **Feature Area**: CLI - Project Initialization
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/init-command.spec.ts`

---

## Overview

Sovrium provides a CLI command `sovrium init` to scaffold a new project with a default `app.yaml` configuration file and a `CLAUDE.md` documentation file. The command supports creating projects in the current directory or a named subdirectory, overwrite protection, template selection from bundled examples, and custom app naming.

---

## US-CLI-INIT-COMMAND: Project Initialization

**As a** developer,
**I want to** scaffold a new Sovrium project with a single command,
**so that** I can start working on a configured app without manually authoring `app.yaml` or `CLAUDE.md` from scratch.

### CLI Usage

```bash
# Initialize in current directory
sovrium init

# Initialize in a new directory
sovrium init my-project

# In your home directory, asks for a project name instead (a script is refused)
sovrium init

# Write into the current directory on purpose, wherever it is
sovrium init .

# Refuses if app.yaml exists
sovrium init

# Force overwrite
sovrium init --force

# Initialize from a template
sovrium init --template website

# Set app name
sovrium init --name my-app

# Fork a single published config document (YAML or JSON) into a new project
sovrium init --from-url https://example.com/starters/crm.yaml my-project

# Open a bundle written by `sovrium bundle` as a new project (ADR-036 A1)
sovrium init --from-bundle https://example.com/starters/crm.tar.gz my-project --with-demo-data

# Also initialise a git repository, when git is available
sovrium init --template crm --git my-project
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-INIT-001                 | Creates `app.yaml` in the current directory when no folder is named. In your home directory it writes nothing: a terminal asks for a project name, a script exits 1 and prints `sovrium init <name>`. `sovrium init .` writes into the current folder, home included                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-INIT-002                 | Creates `CLAUDE.md` in current directory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-003                 | Generated `app.yaml` passes `sovrium validate`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-INIT-004                 | Creates `my-project/` directory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-INIT-005                 | Creates `app.yaml` and `CLAUDE.md` inside new directory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-INIT-006                 | Prints a success message, then the next steps: `cd` into the project, its folder relative to where you ran the command and quoted when the name holds a space, then `sovrium dev`. With no folder named there is no `cd` line, and `--template` gets the same steps                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-INIT-007                 | Exits with error if `app.yaml` already exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-INIT-008                 | `--force` flag overwrites existing `app.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-INIT-009                 | Copies template files from the bundled `src/templates/` directory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-INIT-010                 | Reports error for unknown template name                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-INIT-011                 | Template config passes `sovrium validate`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-INIT-012                 | `--name` flag sets `name` field in generated `app.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-INIT-013                 | Defaults to directory name if `--name` not provided                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-INIT-014                 | Scaffolds a `.env.example` with essential, eco-default vars                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-015                 | Does not clobber an existing `.env.example`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-016                 | The manual a scaffold points at documents the multi-file config convention (`sovrium docs configuration/configuration-refs`: `$ref`, "one purpose per file", collections one file per entity under `config/<collection>/` including `config/automations/` and `config/components/`, singletons at `config/<singleton>.yaml`, one file per member, the first included) and the typed `app.ts` (`sovrium docs configuration/configuration-typescript`: `sovrium types`, `import type { AppConfig } from 'sovrium'`, `satisfies AppConfig`); the brief names the `https://sovrium.com/llms.txt` index and a page's `.md` form for a client without a shell; the `sovrium-app` skill's browser reference names Claude in Chrome for live review | ✅     |
| CLI-INIT-017                 | Scaffolds `public/.gitkeep` and `public/README.md` for web-facing templates (`website`, `crm`, `hello-world`, `projects`, `order-management`, and the default no-template path); the headless template (`backend`) skips; additive, it never clobbers an existing `public/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-018                 | Bare `init` (no `--template`) writes the binary's agent skills into `.claude/skills/` (`sovrium-app/SKILL.md` and the manifest) and the config editor agent file as the only file in `.claude/agents/`, each byte-identical to what `sovrium skills` writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-019                 | `init --typescript` scaffolds a typed `app.ts` and the two files that make it check (`sovrium.d.ts`, `tsconfig.json`), and writes NO `app.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-INIT-020                 | `init --typescript --template <name>` is refused, naming both flags                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-INIT-021                 | Every template slug is registered in all three places: a `src/templates/<slug>/` directory with an `app.yaml`, a key in `src/templates/catalog.json`, and a name `sovrium init --template` accepts (the list its refusal of an unknown name prints). So `--template <slug>` accepts exactly the templates that exist and are advertised                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-INIT-REMOTE-001          | Remote template refs fail with a clear message when `SOVRIUM_DISABLE_NETWORK=1` (no partial scaffold)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-INIT-REMOTE-002          | Path-traversal-shaped template refs (`../../etc`) are rejected before any network access                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-REMOTE-003          | Git refs carrying shell metacharacters (`#$(…)`) are rejected at validation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-REMOTE-004          | Bare unknown names keep resolving against embedded templates only (never a remote fetch)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-REMOTE-005          | `--template <owner>/<repo>` scaffolds from the GitHub tarball with additive copy rules (`.git/` skipped, existing files preserved, CLAUDE.md generated only when absent)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-022                 | `--git` initialises a repository and lands one commit authored `Sovrium <local@sovrium>`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-023                 | `--git` on a host with no `git` on `PATH` still scaffolds, exits 0, writes no `.git/`, and says so on stderr                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| CLI-INIT-024                 | The `sovrium-data-model` skill a scaffold carries states the field-id rule: an omitted `id` is assigned by position, so every field declares one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-INIT-025                 | The scaffolded `.env.example` carries a commented-out speech-to-text block naming every `STT_*` variable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-026                 | A bare `init` writes the same `public/README.md` that `init --template hello-world` writes, byte for byte, and it names no internal reference                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-INIT-027                 | The scaffolded brief names the `sovrium dev app.yaml` loop, and the config-editor agent file `.claude/agents/sovrium-config-editor.md` beside it runs on `model: inherit`, says how to move small edits to Haiku, and says where the app's decisions live (`decisions:`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-INIT-028                 | A bare `init`, `--template crm` and `--template website` each write, directly above `# BASE_URL=`, the note on what the public https address is used for (links in emails, sign-in callbacks, the sitemap) and that a localhost value on a server turns off the CSRF check and drops the Secure cookie flag, with an https example value; the webflow note also names the RSS feed                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-INIT-029                 | The `sovrium-report-issue` skill a scaffold carries names `sovrium report --feature` for an idea, the form's Domain and Kind of bug choices, the Agent brief with its Given / When / Then criteria, that the issue is submitted through the form and never created with `gh issue create` or the API, and the `sig:` search                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-INIT-REMOTE-006          | `--from-url` with a plain `http://` URL is refused, names https, and writes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-INIT-REMOTE-007          | `--from-url` pointing at a `.ts` document is refused before any fetch, naming remote code execution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-INIT-REMOTE-008          | `--from-url` writes the fetched document verbatim, adds the standard scaffold, and records the source URL + sha256 in `.sovrium-template.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-INIT-REMOTE-009          | A fetched document AppSchema rejects is refused and nothing is written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-INIT-REMOTE-010          | A fetched document carrying a remote `$ref` is refused and nothing is written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-INIT-REMOTE-011          | A fetched document over the 1 MB cap is refused and nothing is written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-INIT-REMOTE-012          | The fetch happens exactly once: a later `sovrium validate` in the scaffolded project makes no request                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| CLI-INIT-REMOTE-013          | A redirect chain longer than the hop cap is refused, and nothing is scaffolded                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-INIT-REMOTE-014          | A hop that downgrades to `http://` on a host the operator never chose is refused by the guard, naming the hop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-INIT-REMOTE-015          | One legitimate redirect is followed and the document forks byte for byte, and provenance records the URL the operator gave                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-INIT-REMOTE-016          | A fetched document that fails to decode is refused without echoing its VALUES back to the terminal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-INIT-REMOTE-017          | `--from-url` forks a presigned URL whose path ends in `.yaml` (an S3 SigV4 link served as `binary/octet-stream`): the format comes from the path, the query string reaches the publisher intact, and the fork lands as `app.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-INIT-REMOTE-018          | A query string never decides the format: `/starter.yaml?download=starter.json` forks as `app.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-INIT-REMOTE-019          | A URL whose path has no extension forks by its `Content-Type`: `application/yaml` (or `application/x-yaml`, `text/yaml`) lands as `app.yaml`, `application/json` as `app.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| CLI-INIT-REMOTE-020          | A URL whose path has no extension, served with a `Content-Type` that names no format, is refused after the fetch, naming both ways out (a `.yaml`, `.yml` or `.json` path, or a YAML or JSON `Content-Type`), and nothing is written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-INIT-REGRESSION-5        | A bare scaffold explains its public folder as a template does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | [ ]    |
| CLI-INIT-REGRESSION-4        | A bare scaffold carries the binary's agent skills and the config editor agent file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | [ ]    |
| CLI-INIT-REGRESSION-3        | The scaffolded `.env.example` documents speech-to-text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | [ ]    |
| CLI-INIT-REGRESSION-2        | A scaffold can carry its own repository, and teaches the field-id rule either way                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | [ ]    |
| CLI-INIT-REMOTE-REGRESSION-2 | A published config forks once, behind every refusal in the pipeline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | [ ]    |
| CLI-INIT-REMOTE-REGRESSION-3 | Every hop is re-validated, a legitimate one still forks, and a refusal echoes nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | [ ]    |
| CLI-INIT-REGRESSION          | Complete workflow passes regression test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |

#### The reporting section (CLI-INIT-029)

The reporting section is what a user's assistant reads before it files anything against Sovrium. It says to validate first, to use `sovrium report`, to redact, to search by signature and to send a vulnerability to the private form. It also says how to file a COMPLETE issue, because an issue an assistant creates through `gh issue create` or the API skips the form: it arrives with no type and no labels, and waits in triage until a maintainer redoes them. Four short rules cover it — `--feature <kind>` for an idea, the Domain and Kind of bug to choose, the Agent brief to write, and submission through the form in the browser only — and points at the `sovrium-report-issue` skill for the detail rather than restating it. A template scaffold shares the same tail, so it carries the same lines.

#### The config-editor pointer (CLI-INIT-027)

The scaffold writes a config-editor agent beside the skills. The brief an assistant reads first is `AGENTS.md`, which names the `sovrium dev` loop; the rest lives in the agent file itself, at the path Claude Code reads it from: the model rule (the agent runs on the session's model, `model: inherit`, and a small edit can be moved to Haiku without pinning a model id) and where the app's decision register lives (`decisions:` in the config: read the records before changing what they touch, and propose a new one for any choice a future operator would ask about).

#### The bare `public/README.md` (CLI-INIT-026)

Templates are config only (DEC-903), so no template checks in a `public/README.md`: a bare `init` and `init --template` render the same text from the binary, and it names no internal reference a stranger's project cannot resolve. The criterion compares two scaffolds — a bare `init` and `init --template hello-world` — through the CLI alone.

#### Template registry parity (CLI-INIT-021)

A template slug has to be registered in three unrelated places, and each one grants a different capability: a `src/templates/<slug>/` directory with an `app.yaml` is the tree `init` copies, a key in `src/templates/catalog.json` is what `sovrium templates` **advertises** (the gallery, its `--json` record and the template's `repository` address), and the names `sovrium init --template` accepts are what a user can actually scaffold. `init` derives its list from the embedded `catalog.json` (DEC-904), so the third registry is the second one as the binary embeds it. The criterion reads it from the CLI's own answer — the `Available templates:` line of its refusal of an unknown name — and not from the source, which is what catches an embedded catalogue that drifted from the one on disk, and a catalogue key with no directory behind it.

The invariant exists because the advertising is **catalog-driven**: declaring a slug in `catalog.json` lists it in `sovrium templates` whether or not the CLI can scaffold it, and a template the project advertises must be one `sovrium init --template` accepts. The reverse direction is just as broken: a slug `--template` accepts with no directory behind it makes `--template` promise a scaffold that cannot be produced, and a directory in neither list is a template no user can discover.

#### Remote-template origin seam

Remote templates are fetched from `https://codeload.github.com` (`src/cli/commands/init/remote-template.ts`). `SOVRIUM_TEMPLATE_HOST` overrides that origin so the E2E specs can serve a fixture tarball from a local test server.

It is a **testing seam only**, not an option an operator sets.

#### Forking a single published config (`--from-url`)

`--template <owner>/<repo>` fetches a whole repository tarball. `--from-url <https-url>`
fetches **one config document** — the shape a gallery, a blog post or a colleague can
publish without owning a repository, and the shape the Sovrium desktop app hands to
`sovrium init` when a user pastes a link
([ADR-036 D7](../../../architecture/decisions/036-desktop-app-local-development-environment.md)).

**It is a fork, not a link.** The document is fetched once, at scaffold time, and written
into the project as an ordinary `app.yaml` (or `app.json`) the user then owns and edits.
Nothing re-fetches it — not the next `start`, not the next `validate`, not a reload. A
config that re-read a remote URL on every boot would make someone else's edit change a
running app, which is the opposite of what a config file owned in a folder means.

The pipeline is fixed and every step before the last is a refusal point:

1. **`https` only.** A plain `http://` URL is refused by name. The one relaxation is the
   escape hatch the SSRF guard already has — `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` — which
   is the deliberate "I accept an unguarded, non-public outbound target" switch and is
   what makes a loopback fixture reachable at all in a test.
2. **YAML or JSON only, and a `.ts` is refused by name.** A remote `.ts` config is a
   **program fetched from a URL**, and running one is a different product with a
   different threat model. The refusal says so rather than reporting an unsupported
   extension, because a user who reaches for a `.ts` starter needs to know why the answer
   is no. The format comes from the extension of the URL's **path**, and from the
   response's `Content-Type` when the path has none — see _Where the format comes from_
   below.
3. **The engine's egress guards**: `validateOutboundUrl` (private, loopback and
   link-local targets rejected before any socket opens) and the 15-second deadline the remote schema loader uses, plus a **1 MB cap** — a config document is a few KB, so the read is bounded.
   Those guards apply to **every hop**, not only to the URL the user typed — see
   _Redirects are hops_ below.
4. **Decoded before it is written.** The bytes go through the same
   `decodeAppConfigObject` pipeline `sovrium validate` runs. A document AppSchema rejects
   leaves **no file behind** — a half-scaffolded project whose config does not boot is
   worse than no project, because the user now has to know which of the files to delete.

#### Where the format comes from (CLI-INIT-REMOTE-017..020)

The format decides two things: which parser reads the bytes, and whether the fork lands as
`app.yaml` or `app.json`. The links people share do not all end in a file name: a presigned bucket URL ends in its signature, a download link in its `?download=` name, and an API address in nothing at all.

The rule, in order, the first one that answers wins:

1. **The extension of the URL's path** — `new URL(u).pathname`, never the query string or
   the fragment. A query is the host's business (a signature, a download name, a cache
   buster) and says nothing about the bytes; the query is still sent to the publisher
   untouched, because a presigned URL stripped of its signature is a 403
   (CLI-INIT-REMOTE-017, CLI-INIT-REMOTE-018).
2. **The response's `Content-Type`**, when the path carries no extension:
   `application/yaml` (the registered type, RFC 9512), `application/x-yaml` and
   `text/yaml` mean YAML, `application/json` means JSON, parameters such as `charset`
   and letter case ignored (CLI-INIT-REMOTE-019). A generic type —
   `binary/octet-stream`, `application/octet-stream`, `text/plain` — names no format.
3. **Otherwise the fork is refused**, after the fetch and before the first write, and
   the refusal names both ways out: a path ending in `.yaml`, `.yml` or `.json`, or a
   server that sends a YAML or JSON `Content-Type` (CLI-INIT-REMOTE-020).

The `.ts` refusal comes first, on the path, before any request:
it has to hold whatever the server would have claimed the type was.

The path wins over the `Content-Type` here, where the remote schema loader behind
`APP_SCHEMA` lets a decisive `Content-Type` win
([CLI-START-ENV-010](starting-server.md)). Neither lets a query string decide. A path that says `.yaml` served as
`application/json` is a misconfigured host, and both parse its JSON body, since JSON is
valid YAML.

**No `--format` flag.** The path and the `Content-Type` cover every host a starter is
published from — a bucket keeps the object key in the path, GitHub raw and gists keep the
file name, an API says what it serves — and the one shape left, an extensionless address
answering a generic type, gets a refusal that says how to fix it at the source. A flag
would be one more option to document and to keep in step with `APP_SCHEMA`, which would then want an `APP_SCHEMA_FORMAT` of its own.

#### Importing a whole bundle (`--from-bundle`)

`--from-url` forks ONE document. `--from-bundle <https|file|path> <dir>` forks a whole
archive written by `sovrium bundle` — config, `public/`, `seed/`, declared assets, and the
project's `CLAUDE.md` / `PROMPT.md` — into a new project someone edits
([ADR-036 A1](../../../architecture/decisions/036-desktop-app-local-development-environment.md)).
It shares the redirect guard of _Redirects are hops_ below and, like `--from-url`, is a
fork, not a link. Its pipeline (detection, size caps, integrity, refused entries, the
publisher verdict, the atomic write, `--inspect --json`, `--expect-sha256` and
`--with-demo-data`) is specified with its acceptance criteria in the invocation-contract
story, [commands/init.md](./commands/init.md) (`CLI-COMMANDS-INIT-007` to `-020`). The wrong-flag pointers run both ways: a document given
to `--from-bundle` names `--from-url`, and a bundle given to `--from-url` names
`--from-bundle`.

#### Redirects are hops (CLI-INIT-REMOTE-013..016)

Steps 1 and 3 above apply to every address the fetch goes through, the one the operator typed and each address it redirects to.

Four things follow, and the third is why this is not simply "refuse redirects":

- **Every hop is re-validated** against the same two rules — the scheme and the
  SSRF classification — and a refusal names the HOP, because which host the bytes
  came from is the actionable fact and it was the publisher's choice, not the
  operator's (CLI-INIT-REMOTE-014).
- **The chain is capped**, so an unbounded follow cannot be aimed as a
  redirect-loop amplifier (CLI-INIT-REMOTE-013).
- **A legitimate redirect still forks.** `raw.githubusercontent.com` redirects, so
  refusing every redirect would break every GitHub-hosted template and every
  gallery link while making the two criteria above pass. CLI-INIT-REMOTE-015 is
  the control that pins this, and provenance records the URL the OPERATOR gave —
  the one they can check and re-fetch — rather than the final location.
- **A refusal echoes no value out of the fetched document** (CLI-INIT-REMOTE-016).
  This is where `--from-url` parts company with every other decode in the product.
  Reporting rejected input is justified elsewhere because the input is the
  operator's own file; here it is a document somebody else published, so a
  publisher who controls the bytes would control what lands in the user's terminal
  and CI log. The offending KEY is still named (CLI-INIT-REMOTE-009 requires it) —
  what goes is the value at a free-form position, exactly as on the machine
  channels in [`CLI-VALIDATE-045..047`](config-validation.md).

5. **No remote `$ref`.** A fetched document whose `$ref`s point at http(s) URLs is
   refused: following them would make the fork partial, the project unreproducible, and
   the boot dependent on a host the user never chose.

What lands is the fetched document **verbatim** — comments, key order and formatting
intact, because an AI is about to edit this file and a re-serialised config would lose
every comment explaining it — plus the standard scaffold `init` writes (`CLAUDE.md`, the agent skills under `.claude/skills/`, `.env.example`, `.gitignore`, `public/`), plus one file of its own.

**Provenance goes in `.sovrium-template.json`, not in a header comment.** It records the
source URL (without its signing parameters — see below), the sha256 of the bytes fetched, the config filename written and the fetch
timestamp. A JSON sidecar rather than a YAML comment for two reasons, and both are
decisive on their own: a comment is the first casualty of the AI rewriting the config —
which is the entire point of the desktop loop — and a `.json` config cannot carry a
comment at all, so a header would make the contract silently format-dependent. It is also
what a shell reads to offer "reset to template", so it has to be machine-readable. It is
a committed file, not an ignored one: it is a fact about where the project came from.

#### What a signed link leaves behind

What the sidecar RECORDS is not always what was FETCHED: a signed link is recorded without
its signing parameters, and flagged as signed. That contract — and the matching rule for
what the command prints — is its own story, [`US-CLI-COMMANDS-INIT-FROM-URL-PROVENANCE`](commands/init-from-url-provenance.md).

#### `--git`

`--git` initialises a repository in the scaffolded directory, stages the tree, and lands
one commit. The author is `Sovrium <local@sovrium>`, passed per-invocation (`git -c
user.name=… -c user.email=…`) rather than read from the user's config — a machine that has
never run `git config --global user.email` is exactly the machine this flag exists for,
and inheriting a missing identity would make the commit fail on it.

The `.gitignore` `init` writes covers `.sovrium/` and `.env`, so the first commit
never carries the database or a secret.

**`--git` runs nothing the new project holds**, whatever the person's own git settings say. The
criterion lives in its own story, [`init-git.md`](./init-git.md) (`CLI-INIT-GIT-*`).

**Where `git` is not installed, `--git` still succeeds**: the scaffold is complete, the
exit code is `0`, no `.git/` exists, and stderr says a repository was not created and
why. Going back to an earlier version does not depend on this — snapshot history is
engine-owned and works without git (ADR-036 D7) — so a missing `git` costs the user a
convenience, not a safety net, and
failing the whole scaffold over it would be a refusal out of proportion to the loss.

#### Without the demo (`--no-demo`)

A template declares its demo in `template.yaml` (`demo.seed`, `demo.paths`, `demo.glance`), and `sovrium init <dir> --template <slug> --no-demo` scaffolds it without that demo (DEC-1274). The criteria live in their own story, [`init-no-demo.md`](./init-no-demo.md) (`CLI-INIT-NO-DEMO-*`).

#### Old template names

Each of the twenty template names DEC-1274 retired is an unknown template, never listed, and its successor's `replaces` names it: `--template blog` exits 1 with the list, and `website` lists `blog` under `replaces`. A retired name a template takes again leaves that list: `inventory` is a template's name since DEC-2071. A name a template shipped under before a rename (`baserow`, `baserow-alternative`) still opens it, with a notice. The map and the criteria are in [`init-aliases.md`](./init-aliases.md) (`CLI-INIT-ALIASES-*`).

#### Starting from the tool being left (`--from`)

`sovrium init <dir> --from <tool>:<source>` scaffolds the template whose catalogue entry lists the tool in `importFrom`, without its demo, then fetches and converts the source into it. With `--template <slug>` beside it, the source lands in that template instead. The criteria are in [`init-from-source.md`](./init-from-source.md) (`CLI-INIT-FROM-*`).

### Implementation References

- Command handler: `src/cli/commands/init.ts` (`handleInitCommand`, `InitCommandOptions`)
- Remote repository templates: `src/cli/commands/init/remote-template.ts`
- Scaffolded brief: `src/cli/commands/init/portable-notes.ts` (`generateAgentsMd`, `generateClaudePointer`)
- Egress guards reused by `--from-url`: `src/infrastructure/egress/validate-outbound-url.ts`,
  `src/infrastructure/egress/with-fetch-timeout.ts`, and the 15 s deadline named in
  `src/infrastructure/config/remote-loader.ts`
- Decode-before-write: `src/application/use-cases/config/decode-app-config.ts`
- E2E specs: `specs/cli/init-command.spec.ts`, `specs/cli/commands/init-remote-template.spec.ts`

---

## Coverage Summary

| User Story          | Title                  | Spec Count             | Status  |
| ------------------- | ---------------------- | ---------------------- | ------- |
| US-CLI-INIT-COMMAND | Project Initialization | 49 + 7 regressions     | Partial |
| **Total**           |                        | **49 + 7 regressions** |         |
