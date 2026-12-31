# `sovrium mcp` — Read-Only Config MCP Server over stdio

> **Feature Area**: CLI - MCP (stdio transport)
> **Command**: `sovrium mcp [--project <dir>]`
> **Source**: `src/cli/commands/mcp.ts`
> **E2E Specs**: `specs/cli/commands/mcp.spec.ts`
> **Companion Story**: [Config MCP Read Tools](../../ai/mcp/server-config-tools.md) (`US-AI-MCP-SERVER-CONFIG-TOOLS`) — the same four tools over HTTP
> **Several apps from one process**: [`mcp-several-apps.md`](./mcp-several-apps.md) (`US-CLI-COMMANDS-MCP-SEVERAL-APPS`, `--apps <list>`)
> **Authorisation**: [ADR-022 amendment A8](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md), surface 9 · **Product decision**: [ADR-036](../../../../architecture/decisions/036-desktop-app-local-development-environment.md)

---

## US-CLI-COMMANDS-MCP: `sovrium mcp` Serves the Config Read Tools over stdio

**As a** person running Sovrium on my own machine who wants my own AI client to understand my config,
**I want to** point Claude Desktop, Claude Code or Cursor at `sovrium mcp --project <dir>` and have it read my configuration, its validation findings, its JSON Schema and my instance's run state,
**so that** the AI editing my `app.yaml` can see what the file means and whether its last edit was taken — without me standing up an HTTP server, configuring `app.auth`, or minting an API key.

### What this verb is, and what it is not

`sovrium mcp` is a **short-lived, read-only** process. It boots no server, opens no database
connection, writes no lock file, and binds no port. It reads a config file, answers JSON-RPC on
stdin, and exits when stdin closes. That is the whole of it.

It is **not** `MCP_TRANSPORT=stdio`. That env value does not read stdin: it only suppresses the
HTTP `/mcp` mount (see [server-transport.md](../../ai/mcp/server-transport.md),
`APP-AI-MCP-TRANSPORT-008`). The stdio entry point is this verb, and it is reached by running the
binary, not by setting a variable.

It exposes **only the four config read tools** — the table, automation, action and internals tools
of the HTTP server are not compiled here, because they need a database this process deliberately
does not open. Write tools are ADR-022 A8 surface 10 and are **out of scope for this story**.

### The wire contract

**Framing: newline-delimited JSON, one message per line.** The MCP specification's stdio binding
defines each message as a single JSON-RPC request, notification or response, states that
_"messages are delimited by newlines, and MUST NOT contain embedded newlines"_, and requires UTF-8
([stdio binding, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio);
identical wording in [2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports)).
LSP-style `Content-Length` header framing is **not** part of MCP on any revision and must not be
emitted.

**stdout carries JSON and nothing else.** The same binding: _"The server MUST NOT write anything to
its stdout that is not a valid MCP message"_, and _"The server MAY write UTF-8 strings to stderr for
any logging purposes including informational, debug, and error messages."_ As of `2026-07-28` the
Logging feature is deprecated in favour of exactly this, so stderr is the blessed channel rather
than a fallback. Every banner, progress line, auto-discovery notice, warning and error therefore
goes to **stderr**.

> **Do not rely on client forgiveness here.** The reference SDK's `ReadBuffer`
> (`@modelcontextprotocol/core`, `shared/stdio.ts`) silently **skips** a stdout line that fails to
> parse as JSON, with a comment naming hot-reload tools as the reason. That leniency is a
> client-side accident, not a licence: the MUST NOT is ours, a lenient client is not the only
> client, and a stray line that happens to BE valid JSON is not skipped — it is dispatched as a
> message. `CLI-COMMANDS-MCP-003` therefore asserts purity against a config the CLI would ordinarily
> announce, and proves the assertion is not vacuous by finding that same announcement on stderr.

**The server is dual-era**, and that is the decision this story owns.

The HTTP `/mcp` mount runs the modern `2026-07-28` era with `legacy: 'reject'`
([ADR-029](../../../../architecture/decisions/029-better-auth-mcp-and-sdk-v2.md)): no `initialize`,
capabilities in a per-request `_meta` envelope, identity in the response `_meta`. That is a decision
about a **networked resource server**, where a session model and OAuth make demanding the newer era
worth its cost.

A pipe is not that. This verb exists to be spawned by the clients ADR-036 names (Claude Code, Claude Desktop, Cursor), and it is worth nothing if they cannot open it. A stdio client may open with a legacy `initialize` or with the modern era, and a modern-only server fails against the first kind.

The spec anticipates exactly this and authorises the answer
([Versioning — backward compatibility](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)):
_"A dual-era server selects its behavior from how the client opens… A dual-era server MAY serve both
eras concurrently on the same endpoint or process."_ Its own compatibility matrix marks
**legacy client × modern server = Fails** and **dual-era × anything = Works**.

So `sovrium mcp` serves both, and the **opening message** selects the era:

| Opening message                                      | Era served                                          |
| ---------------------------------------------------- | --------------------------------------------------- |
| `initialize` with no modern `_meta` claim            | **legacy**, for the lifetime of the process         |
| any request carrying a valid modern `_meta` envelope | **modern**, statelessly, per `2026-07-28`           |
| `server/discover`                                    | **modern** — the spec's own stdio back-compat probe |

**Legacy opening.** `initialize` is answered with the client's own `protocolVersion` when it is one
this server supports, otherwise with a counter-offer of the server's latest — _"If the server
supports the requested protocol version, it MUST respond with the same version. Otherwise, the
server MUST respond with another protocol version it supports"_. Erroring on a legacy `initialize`
is modern-era behaviour and is the exact defect the spec warns against, because legacy clients have
no fall-forward. The result carries `capabilities: { tools: {} }` — the bare object is what the spec
examples and the SDK model, and `listChanged` is an optional sub-capability whose omission and whose
`false` mean the same thing — plus `serverInfo { name: 'sovrium', version }`.
`notifications/initialized` is accepted and produces **no response**, as JSON-RPC requires of a
notification. `ping` answers `{}` (a legacy-era method; `2026-07-28` removed it).

**Modern opening.** `server/discover` advertises `supportedVersions: ['2026-07-28']`,
`capabilities.tools`, and identity in the result's `_meta['io.modelcontextprotocol/serverInfo']` —
there is no `serverInfo` body field in this era. A modern envelope naming an unsupported revision is
answered `-32022`.

Anything else is answered with JSON-RPC error `-32601` (Method not found) rather than by closing the
pipe.

> `serveStdio` from `@modelcontextprotocol/server/stdio` implements this era selection with `legacy: 'serve'`. The acceptance criteria below are written against observable wire behaviour.

### Config discovery

Resolution order, most specific first:

1. `--project <dir>` — the directory to read the config from.
2. `SOVRIUM_PROJECT_DIR` — the same thing from the environment.
3. `process.cwd()`.

Inside the resolved directory the config file is found exactly as `sovrium start` finds it:
`SOVRIUM_CONFIG_FILE` when set, else the first of `app.yaml`, `app.yml`, `app.ts`
(`DEFAULT_CONFIG_FILENAMES`). The auto-discovery notice the other commands print is **not** printed
on stdout here; it goes to stderr like every other diagnostic.

A directory holding no config is not a crash: the handshake and `tools/list` still answer, and each
tool call returns the missing-config finding rather than a protocol error. An AI pointed at the
wrong folder should be told so in the tool result it is already reading.

### Authentication

There is none, and that is the decision. A8 Part 1 states it: _"the process was spawned by the user,
runs as the user, and reads a directory the user named, so the operating system's process boundary
is the whole of the authentication. Adding a token to a pipe between two processes of the same user
would be ceremony rather than security."_

Two concrete consequences, both asserted below:

- A config with **no `auth:` block** works. The verb never constructs a Better Auth instance.
- `MCP_ENABLED` is irrelevant here. `MCP_ENABLED=true` without `app.auth` makes `sovrium start`
  refuse to boot; it does not affect this verb at all.

### The four tools

Named `{app.name}_config_read`, `{app.name}_config_validate`, `{app.name}_config_schema`,
`{app.name}_config_status`, matching the `{appName}_…` convention every compiled tool follows.

| Tool               | Arguments        | Result                                                                                                  |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------------------------- |
| `_config_read`     | none             | `{ config, files, configHash }` — the **redacted** config as booted, the `$ref` graph's files, the hash |
| `_config_validate` | none             | `{ valid, findings, notices }` — the config **on disk**, in `sovrium validate --json`'s vocabulary      |
| `_config_schema`   | `path?` (dotted) | The Draft 2020-12 JSON Schema document, or the sub-schema at `path`                                     |
| `_config_status`   | none             | The `status.json` document, or `{ "state": "not-running" }` when there is none                          |

**`_config_read` redaction reuses A1's redactor.** `redactAppConfigForReflection` is what makes
`GET /api/admin/config/schema` safe; A8 makes reusing it a _condition_ of the authorisation, because
a second serialiser is a second place to leak and the first one's contract would not be guarding it.
A `$env.X` token **survives** — a variable name is not a credential and is exactly what tells the
operator which variable feeds the field. A hardcoded literal at a redacted path does not.

**`_config_validate` reads the disk, not the booted object.** That is the whole point: an AI that
has just rewritten `config/tables/contacts.yaml` needs the verdict on what it wrote, before any
watcher gets to it. `valid: false` is a normal result, not a tool error.

**`notices` are the warnings `sovrium validate` prints (CLI-COMMANDS-MCP-027).** Every warning the
command prints on stderr for the same config, about something it still accepts (a deprecated key, a
default that names no date, a filter value that matches nothing), is one entry of `notices`, once.
The write tool returns the same list after an accepted write.

**`_config_validate` findings carry the shape, never the config's own values
(CLI-COMMANDS-MCP-013).** A tool result is the assistant's transcript, so a rejected value never enters it: a decode error is reported by its shape alone.

So a finding here keeps the path, the complaint and the expected shape, and drops the
value. The offending KEY still survives — `Unknown property 'defalt' on field type
'date'` is structural and is the thing the AI has to delete, which
`CLI-COMMANDS-MCP-006` requires. The full rule, and the one position where a value IS
still named, live with [`CLI-VALIDATE-045..047`](../config-validation.md): one rule
across all four channels, because the whole point of `ConfigFinding` is that a caller
which ASKED and a caller which was TOLD read the same vocabulary.

**`_config_schema` takes a dotted CONFIG path, not a JSON pointer.** `tables.fields` rather than
`/properties/tables/items/properties/fields`. The dotted form is the vocabulary the config author
already writes and the one `ConfigFinding.path` speaks; a JSON pointer would make the caller learn
the schema document's own internal shape in order to ask a question about their config. An
unresolvable path is refused with a message naming the keys that ARE available at the last segment
that resolved — the same "say what may be written here instead" contract `ConfigFinding.accepted`
carries.

**`_config_status` is a file read.** `<lockDir>/status.json`, written by a running instance
(`src/infrastructure/server/status-file.ts`). Absent file → `{ "state": "not-running" }`, which is
the one reading the status channel must never produce by accident — so it is produced deliberately
here and nowhere else.

### The skills, as prompts

A client with no shell cannot run `sovrium skills`, and Claude Desktop reads no project skill
directory. So the same process that serves the config tools also declares the MCP **prompts**
capability and projects the binary's agent skills through it (DEC-166, and
[`US-CLI-COMMANDS-SKILLS`](./skills.md) for the verb that writes them to disk):

- `capabilities.prompts` is declared with `listChanged: false` — the set is fixed by the binary.
- `prompts/list` returns one prompt per skill, named after the skill, with its frontmatter
  `description` and no arguments. The binary ships eleven: `sovrium-app`, `sovrium-data-model`,
  `sovrium-pages`, `sovrium-design`, `sovrium-automations`, `sovrium-security`,
  `sovrium-performance`, `sovrium-seo-geo`, `sovrium-agents`, `sovrium-report-issue` and
  `sovrium-translate`.
- `prompts/get` returns one `user` message whose text is that skill's `SKILL.md` body with the
  frontmatter removed — byte-equal to the body `sovrium skills` writes to disk. Its `references/`
  are not served; a prompt body must stand on its own.
- An unknown prompt name is answered `-32602` (invalid params).
- The prompts read no configuration and write nothing, so they answer in a directory with no
  config and with write mode off.
- The config editor agent file `sovrium skills` writes beside the skills
  (`.claude/agents/sovrium-config-editor.md`) is a Claude Code subagent, not a skill: it is never
  listed as a prompt, and asking for it by name is an unknown prompt (`CLI-COMMANDS-MCP-020`).

Prompts, not resources, and deliberately so: `resources/list` is the refused method
`CLI-COMMANDS-MCP-009` uses to prove the pipe survives a refusal, and it is refused. The HTTP
`/mcp` mount does **not** gain prompts: ADR-022 A8 serves the projection over stdio only.

### The project's own brief, as a prompt

A starter app carries its own instructions at the project root: a `PROMPT.md` written for the AI
that will build it, a `CLAUDE.md` written for whoever edits it next, or both. A client with a
shell reads them itself; Claude Desktop reads no project file. So the same prompts capability
also serves the project's own brief, beside the skills (DEC-980):

- When the project root holds a `PROMPT.md`, a `CLAUDE.md`, or both, `prompts/list` adds one
  prompt named `project-brief`, with no arguments and a description naming the file(s) it
  carries. When it holds neither, the prompt is simply absent — never an error — and the list is
  exactly the skills.
- `prompts/get` for `project-brief` returns one `user` message. With one file, its text is that
  file, byte for byte. With both, `PROMPT.md` comes first: each file is introduced by a heading
  line naming it (`# PROMPT.md`, then `# CLAUDE.md`) followed by a blank line and the file's
  content verbatim.
- Both the list and the get read the disk on every call, so an edit, a new file or a deleted file
  shows on the next request without restarting the client. `listChanged` stays `false`: the
  server sends no notification, and a client sees the change the next time it asks.
- Asking for `project-brief` when neither file exists is answered `-32602`, like any unknown
  prompt.
- Each file is capped at 256 KiB and must be valid UTF-8. A file over the cap, or one that does
  not decode, is left out of the brief, and one line on stderr names the file and the reason; if
  it was the only file, the prompt is absent.
- A scaffold's brief lives in `AGENTS.md` (DEC-1876), and its `CLAUDE.md` is a pointer whose
  first line is `@AGENTS.md`. When the root holds an `AGENTS.md`, the brief carries it in place of
  `CLAUDE.md` (`# PROMPT.md`, then `# AGENTS.md`), so a pointer line is never served as a brief; a
  project with no `AGENTS.md` keeps the `CLAUDE.md` behaviour above (`CLI-COMMANDS-MCP-029`).
- Only those names, only at the project root (the directory `--project`,
  `SOVRIUM_PROJECT_DIR` or the cwd resolved). Nothing is written, and no config is needed.
- Stdio only. The HTTP `/mcp` mount declares no prompts capability (`CLI-COMMANDS-MCP-019`).

A prompt rather than a resource, for the reason the skills are prompts: `resources/list` stays
the refused method, every client this verb targets surfaces MCP prompts (a slash command in
Claude Code, the attach menu in Claude Desktop, the prompt picker in Cursor), and a brief is
something the person loads at the start of a session rather than something the AI should fetch
on its own.

### Every answer fits a small model

One answer to `tools/call` holds at most **4,096 bytes** (UTF-8, compact JSON), on every tool this
verb serves, the write tools and the operations included (DEC-1900). That is one retrieval result
in the context budget of the weakest supported model; every answer ordinary editing needs fits, and the ones that do not (the whole schema, a large resolved config) are no use to a
small model whole. No setting raises it.

- **Never cut silently.** An answer that is not whole carries `partial`: `total` (how many items in
  all, or a file's bytes), `next` (the complete arguments for the following part, while there is
  one) and `how` (one sentence on getting the rest or asking for less). A whole answer has none.
- **A list or a file is a window** (`_config_validate`'s findings, `_config_status`'s last-reload
  findings, `_config_list_files`, `_config_read_file`): following `next` to the end gives every
  item once, in order.
- **A tree is an index** (`_config_schema`, `_config_read`): the node asked for, whole when it
  fits; else its type, its description and its children as config paths, with `partial` naming
  the `path` and `search` arguments. `_config_schema` with no path answers the index of the
  top-level keys, never the document; a list of things told apart by their `type` takes that type
  as one more segment (`tables.fields.currency`); `search` takes a word and answers the config
  paths that hold it. No answer carries a `$ref`. `_config_read` takes the same `path`, an entry
  of a list addressed by its `name` (`tables.invoices`).
- **A tool this server does not serve** (a typo, another app's prefix) is answered as a tool
  result marked `isError`, never a protocol error: `{ status: "refused", reason: "unknown-name",
summary, suggestions }`, the suggestions the served tools nearest to the name asked for. An
  unknown JSON-RPC method keeps `-32601`.

### Example Invocations

```bash
# Probe the legacy opening by hand
$ printf '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}\n' \
  | sovrium mcp --project .
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-11-25","capabilities":{"tools":{}},"serverInfo":{"name":"sovrium","version":"0.24.0"}}}

# What a client's config file looks like
{
  "mcpServers": {
    "sovrium": { "command": "sovrium", "args": ["mcp", "--project", "/Users/me/my-app"] }
  }
}
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                       | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-MCP-001          | A legacy `initialize` is answered with the client's protocolVersion, `capabilities.tools` and `serverInfo`                                                                                                                      | ✅     |
| CLI-COMMANDS-MCP-002          | A modern `server/discover` is answered with supportedVersions and serverInfo in the result `_meta`                                                                                                                              | ✅     |
| CLI-COMMANDS-MCP-003          | stdout carries JSON only: the auto-discovery notice goes to stderr, never to stdout                                                                                                                                             | ✅     |
| CLI-COMMANDS-MCP-004          | `tools/list` returns exactly the four `{app}_config_*` tools and no table or internals tool                                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-005          | `_config_read` returns the redacted config, its `files` and its `configHash`                                                                                                                                                    | ✅     |
| CLI-COMMANDS-MCP-006          | `_config_validate` reports the on-disk config's findings in `validate --json`'s vocabulary                                                                                                                                      | ✅     |
| CLI-COMMANDS-MCP-007          | `_config_schema` with no path answers the index of the top-level keys, never the whole document, and the sub-schema when given a dotted path                                                                                    | ✅     |
| CLI-COMMANDS-MCP-008          | `_config_status` returns the `status.json` document, or `not-running` when no instance wrote one                                                                                                                                | ✅     |
| CLI-COMMANDS-MCP-009          | An unknown JSON-RPC method is answered with error `-32601` rather than by closing the pipe                                                                                                                                      | ✅     |
| CLI-COMMANDS-MCP-010          | Closing stdin exits 0, and the run left no lock file, no status file and no database behind                                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-011          | `--project <dir>` reads that directory's config, overriding `SOVRIUM_PROJECT_DIR` and the cwd                                                                                                                                   | ✅     |
| CLI-COMMANDS-MCP-012          | A config with no `auth:` block is served, even with `MCP_ENABLED=true` set                                                                                                                                                      | ✅     |
| CLI-COMMANDS-MCP-013          | `_config_validate` names the offending key and the expected type but never the rejected VALUE                                                                                                                                   | ✅     |
| CLI-COMMANDS-MCP-014          | `initialize` declares `capabilities.prompts` with `listChanged: false` beside the tools                                                                                                                                         | ✅     |
| CLI-COMMANDS-MCP-015          | `prompts/list` returns one prompt per embedded skill, with its description and no arguments                                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-016          | `prompts/get` returns one `user` message: the `SKILL.md` body without frontmatter, as `sovrium skills` writes it                                                                                                                | ✅     |
| CLI-COMMANDS-MCP-017          | `prompts/get` with an unknown name is answered with error `-32602`                                                                                                                                                              | ✅     |
| CLI-COMMANDS-MCP-018          | The prompts answer in a directory with no config and with config writing switched off                                                                                                                                           | ✅     |
| CLI-COMMANDS-MCP-019          | The HTTP `/mcp` mount declares no prompts capability, and `resources/list` stays refused over stdio                                                                                                                             | ✅     |
| CLI-COMMANDS-MCP-020          | `prompts/list` names exactly the shipped skills and never `sovrium-config-editor`, and `prompts/get` for that name is answered `-32602`                                                                                         | ✅     |
| CLI-COMMANDS-MCP-021          | A root `PROMPT.md` adds a `project-brief` prompt naming it, and `prompts/get` returns that file byte for byte                                                                                                                   | ✅     |
| CLI-COMMANDS-MCP-022          | With both files, `project-brief` holds `PROMPT.md` then `CLAUDE.md`, each under a heading naming it                                                                                                                             | ✅     |
| CLI-COMMANDS-MCP-023          | With neither file, `project-brief` is absent from `prompts/list` and `prompts/get` for it is answered `-32602`                                                                                                                  | ✅     |
| CLI-COMMANDS-MCP-024          | An edit, a new file or a deleted file shows on the next `prompts/list` and `prompts/get`, without a restart                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-025          | A file over 256 KiB is left out of the brief and named on stderr, and the brief is absent when it was the only file                                                                                                             | ✅     |
| CLI-COMMANDS-MCP-026          | A file that is not valid UTF-8 is left out of the brief and named on stderr                                                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-027          | `_config_validate` lists in `notices` every warning `sovrium validate` prints for the same config, once each                                                                                                                    | ✅     |
| CLI-COMMANDS-MCP-028          | An app named like a scoped npm package (`@acme/field-notes`) serves its config tools under names Claude accepts (`acme_field-notes_config_read` and its siblings, 64 letters, digits, `_` or `-` at most), and each one answers | ✅     |
| CLI-COMMANDS-MCP-029          | With `PROMPT.md`, an `AGENTS.md` and a `CLAUDE.md` that only imports it, `project-brief` holds `PROMPT.md` then `AGENTS.md`, each under a heading naming it, and never the `@AGENTS.md` line                                    | ✅     |
| CLI-COMMANDS-MCP-030          | `_config_schema` with no path answers, within 4,096 bytes, an index naming every top-level key of the config, marked partial with how to ask for one and naming `sovrium schema` for the whole document                         | ✅     |
| CLI-COMMANDS-MCP-031          | `_config_schema` for `tables.fields` names every field type within 4,096 bytes, `tables.fields.currency` answers the options of a currency field, and no schema answer carries a `$ref`                                         | ✅     |
| CLI-COMMANDS-MCP-032          | `_config_schema` with `search` answers, within 4,096 bytes, the config paths holding the word, with how many matched in all                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-033          | `_config_read` of a config too large for one answer answers an index of its keys, marked partial; `path` `tables` names every table, and `tables.<name>` answers that table whole                                               | ✅     |
| CLI-COMMANDS-MCP-034          | `_config_validate` with more findings than fit answers them in parts of at most 4,096 bytes, each saying how many in all and how to ask for the next; together they hold every finding `sovrium validate --json` reports, once  | ✅     |
| CLI-COMMANDS-MCP-035          | `_config_status` whose last reload carries more findings than fit answers within 4,096 bytes, saying how many in all, and following its next parts gives every finding once                                                     | ✅     |
| CLI-COMMANDS-MCP-036          | A call to a tool the server does not serve (a typo, another app's prefix) is answered as a tool error `unknown-name` naming the nearest served tools, and the session goes on                                                   | ✅     |
| CLI-COMMANDS-MCP-REGRESSION   | Full `sovrium mcp` stdio session: handshake, list, call all four tools, unknown method, EOF                                                                                                                                     | ✅     |
| CLI-COMMANDS-MCP-REGRESSION-2 | `_config_validate` hands back the shape and the position, never the value                                                                                                                                                       | [ ]    |
| CLI-COMMANDS-MCP-REGRESSION-3 | The modern handshake answers, and `--project` outranks the env var and the cwd                                                                                                                                                  | [ ]    |
| CLI-COMMANDS-MCP-REGRESSION-4 | The binary's agent skills are listed and read as prompts over stdio, and never over HTTP                                                                                                                                        | [ ]    |

### Implementation References

- Command handler: `src/cli/commands/mcp.ts`
- Argument parser: `src/cli/runtime/dispatch.ts` — `--project` is in **both** `KNOWN_VALUE_FLAGS` and `FLAG_VALUE_OPTIONS`
- Command dispatch: `src/cli/index.ts` `exitCommands` — `mcp` exits when stdin closes, so it belongs
  with the exit commands rather than the persistent ones
- Help text: `src/cli/index.ts` `HELP_TEXT` and `src/cli/runtime/command-help.ts`
- Transport-agnostic tool definitions + dispatcher:
  `src/application/use-cases/config/config-mcp-tools.ts`, a layer both a Hono route and a CLI verb may import. No I/O lives there
  (a use-case may reach neither the `$ref` loader nor the status file), so the three reads are
  injected per transport, which is also what lets the stdio half read the DISK while the HTTP
  half reflects the BOOTED instance
- Prompts (the skills, and the project's own brief): `src/cli/commands/mcp-prompts.ts`
- stdio era selection: `serveStdio` from `@modelcontextprotocol/server/stdio` (`legacy: 'serve'`)
- HTTP adapter for the same tools: `src/presentation/api/mcp/config-tools.ts` (the admin gate, the booted-instance provider, and the refusal-to-`ProtocolError` conversion)
- Redaction: `src/application/use-cases/admin/config/redact-app-config.ts`
  (`redactAppConfigForReflection`)
- Findings: `src/domain/models/app/app-excess-property-report.ts` (`ConfigFinding`,
  `toConfigFindings`)
- JSON Schema: `src/domain/models/app/app-json-schema.ts` (`generateAppJsonSchema`)
- Status file: `src/infrastructure/server/status-file.ts` (`getStatusFilePath`)
- Config discovery: `src/infrastructure/config/config-discovery.ts`,
  `src/domain/kernel/config-parsing/default-config-files.ts`
- E2E spec: `specs/cli/commands/mcp.spec.ts`
- Binary parity: `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`
  (`CLI-PACKAGING-CLI-009`)
