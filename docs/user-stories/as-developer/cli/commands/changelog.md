# `sovrium changelog` — Release Notes Read from the Binary

> **Feature Area**: CLI - Release notes
> **Command**: `sovrium changelog [<version>] [--list] [--since <version>] [--format md|json] [--output <path>]`
> **Source**: `src/cli/commands/changelog.ts`
> **E2E Specs**: `specs/cli/commands/changelog.spec.ts` (binary parity: `CLI-PACKAGING-CLI-014` in `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`)
> **Decision**: DEC-179 in [decisions.md](../../../decisions.md)
> **Companion Stories**: [update.md](./update.md) (`US-CLI-007` — the verb that installs a newer binary) · [version.md](./version.md) (`US-CLI-COMMANDS-VERSION` — the version this verb's default view is keyed on) · [binary-packaging-tier.md](../../infrastructure/binary-packaging-tier.md) (`CLI-PACKAGING-CLI-014`)

---

## US-CLI-COMMANDS-CHANGELOG: `sovrium changelog` Prints the Release Notes the Binary Carries

**As a** person who runs a Sovrium binary (or the AI that edits my config),
**I want to** read what changed in the version I run, in any earlier version, and in everything since the version I upgraded from, without leaving the terminal and without a network,
**so that** I know what an upgrade changed — and above all what it broke — before I go looking in my app for it.

### What the verb reads

Every Sovrium release publishes public release notes: one entry per version, with its date and
up to four sections — **BREAKING CHANGES**, **Features**, **Bug Fixes**, **Performance
Improvements** — each a list of one-line changes, most of them prefixed by the engine area they
touch (`**cli**:`, `**pages**:`). A release with nothing a user can see says _No user-facing
changes in this release._

The binary carries those notes, for **every** release, embedded at build time the same way it
carries its manual. `sovrium changelog` reads that embedded copy and nothing else: no network
request, no file in the working directory, no configuration, no database. A binary therefore
always describes itself, including on an air-gapped server, and the notes it prints are the ones
published with it.

The source is the **public** release notes only — the same text published as the release body.
The internal project changelog is never embedded: a published binary cannot be recalled, so
nothing a stranger may not read goes into it.

### The views

| Invocation                                | Prints                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `sovrium changelog`                       | The entry of the version `sovrium --version` reports, then a footer naming how many earlier releases exist and `--list` |
| `sovrium changelog 0.27.0` (or `v0.27.0`) | That one release                                                                                                        |
| `sovrium changelog --list`                | One line per release, newest first: version, date, what the entry holds, the running one marked `current`               |
| `sovrium changelog --since 0.26.0`        | Every breaking change after `0.26.0` first, then each release after `0.26.0` up to the running one, newest first        |

A `--list` line counts what each entry holds, by section, in the order the notes print them:
`0.27.0  2026-09-23  1 feature, 3 fixes`, `0.25.0  2026-09-22  4 breaking, …`, and
`no user-facing changes` for an entry that has none. It is a table of contents: the numbers say
which entry is worth opening.

An entry renders as markdown: `## 0.27.0 (2026-09-23)` — the published heading without its
comparison link, which a terminal cannot follow — then the published sections and bullets
verbatim. The link is not lost: `--format json` carries it as `compareUrl`.

**Breaking changes first.** Someone upgrading several versions at once reads `--since` for one
reason above the others: what will stop working. So before any release entry, `--since` gathers
every breaking change of every release it covers into one block, each line naming the version
that introduced it. A single-release view needs no such block, because the published entry
already opens with its breaking section.

**`--since` a version at or beyond the running one** answers `Already up to date`, naming the
running version, and exits 0. A binary cannot know a release newer than itself, so `--since`
refuses a version it does not carry only when that version is older than the running one.

### Machine output

`--format json` prints one document, whatever the view:

```json
{
  "format": "sovrium-changelog",
  "schemaVersion": 1,
  "engine": "0.28.0",
  "releases": [
    {
      "version": "0.27.0",
      "date": "2026-09-23",
      "compareUrl": "https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0",
      "current": false,
      "sections": [
        {
          "kind": "features",
          "title": "Features",
          "entries": [
            { "scope": "cli", "text": "add sovrium docs --export for documentation sites" }
          ]
        }
      ]
    }
  ]
}
```

`kind` is one of `breaking`, `features`, `fixes`, `performance` or `other` (a heading the notes
may one day carry that this version does not know — kept, never dropped). `scope` is `null` for
an unscoped line. A release with no user-facing changes has `"sections": []`. The envelope
carries the same releases the markdown view would print, in the same order.

`--output <path>` writes what would have gone to stdout into a file instead, creating missing
parent directories — the same single-destination rule as `sovrium docs --output`.

### Refusals

- A version the binary does not carry (`sovrium changelog 0.5.4`) exits 1: the message names
  the version, suggests the nearest versions it does carry, and names `--list`. A word that is
  not a version at all (`latest`) is refused the same way. Only `--since` treats a version newer
  than the running one as an answer rather than an error, for the reason given above.
- `--list` or `--since` given alongside a version argument exits 1 naming both, rather than
  guessing which one was meant.
- An unknown `--format` exits 1 naming the accepted values, as every other `--format` does.

### A build with no entry of its own

A binary built from source between two releases reports a version whose entry is not published
yet. The default view says so in one line — this build is not a published release — and prints
the latest entry it carries. That path is not an acceptance criterion below: it cannot be reached
from an end-to-end run without a seam that swaps the embedded notes, which this command
deliberately does not have. The renderer's unit test owns it.

### Out of scope for this version

Filters (`--features`, `--fixes`, `--scope <area>`), a search over the notes, an MCP tool,
a "what's new" hint after `sovrium update`, and reading notes newer than the binary from the
network. Each is a later story if the need shows up.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                          | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-CHANGELOG-001        | `sovrium changelog`, run in an empty directory, prints the entry of the version `sovrium --version` reports, under a `## <version> (<date>)` heading, and exits 0                                                                                  | ✅     |
| CLI-COMMANDS-CHANGELOG-002        | The default view ends with a footer naming how many earlier releases the binary carries and `sovrium changelog --list`, and that count is one less than the lines `--list` prints                                                                  | ✅     |
| CLI-COMMANDS-CHANGELOG-003        | `sovrium changelog 0.27.0` prints that release's heading, date, sections and every one of its lines, nothing from another release, and `v0.27.0` prints the same bytes                                                                             | ✅     |
| CLI-COMMANDS-CHANGELOG-004        | `sovrium changelog --since 0.23.0` prints every breaking change of the releases it covers, each naming its version, before the first release entry                                                                                                 | ✅     |
| CLI-COMMANDS-CHANGELOG-005        | A release whose lines carry no area prefix and a Performance Improvements section (`0.22.2`) prints those lines verbatim, with no invented prefix, under their own section                                                                         | ✅     |
| CLI-COMMANDS-CHANGELOG-006        | A release with no user-facing changes (`0.6.2`) prints its heading and says it has no user-facing changes, and exits 0                                                                                                                             | ✅     |
| CLI-COMMANDS-CHANGELOG-007        | A version the binary does not carry, and a word that is not a version, exit 1 with nothing on stdout; the message names what was asked, suggests the nearest carried versions and names `--list`                                                   | ✅     |
| CLI-COMMANDS-CHANGELOG-008        | `--list` prints one line per release, newest first, each with its version, its date and what it holds; the first line is the running version and is marked as such, and the last is `0.0.2`                                                        | ✅     |
| CLI-COMMANDS-CHANGELOG-009        | `--since 0.26.0` prints the entry of every release after `0.26.0` up to the running one, newest first, and not `0.26.0` itself; `--since` beside a version argument exits 1 naming both                                                            | ✅     |
| CLI-COMMANDS-CHANGELOG-010        | `--since` the running version, or a version newer than it, prints `Already up to date` naming the running version, and exits 0                                                                                                                     | ✅     |
| CLI-COMMANDS-CHANGELOG-011        | `--format json` prints one `sovrium-changelog` document at `schemaVersion` 1 whose `engine` is the running version and whose releases carry version, date, link, sections and scoped entries; an unknown `--format` exits 1 naming `md` and `json` | ✅     |
| CLI-COMMANDS-CHANGELOG-012        | `--output <path>` writes exactly the bytes the same view prints to stdout, creating missing parent directories, and prints none of the notes to stdout                                                                                             | ✅     |
| CLI-COMMANDS-CHANGELOG-013        | `sovrium changelog --help` prints its usage naming `--list`, `--since`, `--format` and `--output` and exits 0, and `sovrium --help` lists `changelog`                                                                                              | ✅     |
| CLI-COMMANDS-CHANGELOG-REGRESSION | Reading one release, the running one, the list, a range and the JSON document, and refusing what the binary does not carry                                                                                                                         | ✅     |

The criteria assert against **published** releases — `0.27.0`, `0.25.0`, `0.24.0`, `0.22.2`,
`0.6.2`, `0.0.2` — because a published entry never changes. The running version is read from
`package.json`, never written into a spec, so the suite keeps passing across releases.

### Implementation References

- **Command handler**: `src/cli/commands/changelog.ts`, registered in `src/cli/index.ts` and `src/cli/runtime/command-help.ts`
- **Flags**: `src/cli/runtime/dispatch.ts`
- **The one grammar for the published notes**: `src/domain/kernel/markdown/release-notes.ts`
- **Embedded payload**: `src/infrastructure/assets/embedded-changelog.generated.json` (`bun run build:changelog`)
- **Manual fragment**: `src/cli/commands/changelog.docs.md`
- **E2E spec**: `specs/cli/commands/changelog.spec.ts`
