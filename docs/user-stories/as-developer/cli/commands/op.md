# Edit Operations over the CLI and the stdio MCP (`sovrium op`, `{app}_<operation>`)

> **Feature Area**: CLI - Edit operations (and the stdio MCP write surface)
> **Commands**:
>
> - `sovrium op --list`
> - `sovrium op <operation> --json '<arguments>' [--project <dir>]`
> - `MCP_CONFIG_WRITE=1 sovrium mcp --project <dir>` (each operation served as the tool `{app}_<operation>`)
>
> **Contracts**: `src/domain/models/api/config/` (arguments, result, the operation table)
> **E2E Specs**: `specs/cli/commands/op.spec.ts`
> **Decisions**: DEC-1875, DEC-1896 and DEC-1918 in [decisions.md](../../../decisions.md); [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md) D4 and D5
> **Companion Stories**: [config write tools](./mcp-config-write.md) (`US-CLI-COMMANDS-MCP-CONFIG-WRITE`), the guarded writer every operation writes through · the business owner's view of each operation, [`as-business-owner/ai/edit-operations.md`](../../../as-business-owner/ai/edit-operations.md)

---

## US-CLI-COMMANDS-OP: Every AI changes an app through one typed operation per change

**As a** developer of an AI client (the desktop assistant, an external MCP client, a script),
**I want to** change a Sovrium app by calling one operation with a small, closed set of business arguments and get back one short result,
**so that** the weakest model I support can make a correct change in at most three calls, without reading the configuration format, writing YAML or handling a digest.

**Status**: `[x]` Complete

### The contract

- **Business terms in.** Arguments are names as the person says them ("Invoices", "Due date") and
  words from closed lists ("money", "yes-no", "signed-in"). No id, no stored name, no file, no
  digest, no option name of the configuration. The engine resolves names in any letter case,
  singular or plural, by stored name or by label.
- **Closed shapes.** Every argument object refuses a key it does not list, every list is bounded,
  and the argument JSON Schema is generated from the Effect Schema of
  `src/domain/models/api/config/edit-operation-arguments.ts`: the MCP tool list, `sovrium op
--list`, the desktop loop and constrained decoding read the same document.
- **One change, one call.** The operation resolves names, assigns ids, picks the file, writes
  through the guarded writer of `US-CLI-COMMANDS-MCP-CONFIG-WRITE` (jail, decode before write,
  migration pre-flight, snapshot, atomic write), waits for a running app to take the change, and
  answers.
- **One result.** `{ status: 'done' | 'found' | 'needs-consent' | 'refused', summary, … }`
  (`edit-operation-result.ts`). `summary` is for the person: business words, at most 500 bytes, no
  YAML, file path or option name. A refusal carries a `reason` from a closed list and, when a name
  was not found, the nearest names as `suggestions`.
- **Consent is never the model's.** An operation that would lose data answers `needs-consent` with
  the counted losses and a plan digest, and writes nothing (ADR-092 D5). None of the six core
  operations can lose data, so none answers it; the shape exists for the operations that remove or
  retype a detail.
- **Consent travels beside the call, never in it.** No operation takes a consent argument, and the
  argument objects stay closed: a model that sends the plan digest back, or any "I agree" flag, is
  refused as `invalid-arguments` and consents to nothing. Consent is given by whoever saw the
  person decide, for the one plan it names: the desktop app after the person clicks the
  confirmation card; `sovrium op` after the person types yes at a terminal prompt, and never when
  no person is at the terminal; an outside AI tool only through a question its client puts to the
  person directly, never to the model. A plan read from a file that has changed since answers
  `needs-consent` again, with the new plan. The argument that carries it is specified with the
  first operation that can lose data, and tested there.
- **Live says when the person sees it.** A `done` answer that is not live carries `waitsFor`:
  `start` (no app is running), `restart` (the app runs without reloading on save; the answer does
  not wait for a reload that will never come) or `reload` (the app is reloading and had not
  finished within 25 seconds). A change the running app refuses is never `done`: the operation puts
  the previous file back and answers `refused` with `would-break-app`, so a model never has to tell
  a broken change apart from a slow one and correct it. The summary says what the file holds now, and
  never says a change was taken back unless the file holds the previous version again:
  - taken back: "The running app refused this change, so it was taken back. Nothing changed. Try it
    another way."
  - saved by someone else meanwhile, so left alone: "The running app refused this change. The file
    was saved again since, so it was left as saved: check it with the person before another change."
  - could not be taken back (the write failed): "The running app refused this change and it could
    not be taken back: the app's file still holds it. Tell the person; the previous version can be
    restored from the app's history."
    The three answers stay `refused` / `would-break-app`. No E2E run reaches them (the writer's own
    checks refuse first what a running app would), so they are held by the writer's unit tests.
- **The answer is about this change, never about another reload.** A running app can be taking an
  earlier save when an operation writes. Its reload record says which version of the configuration
  files it read (`lastReload.graphHash`). Applied, it makes the change live when it read the files
  as the change left them, or as they were saved again since. Refused, it takes the change back only
  when it read the files as the change left them: a mistake saved after it is not its fault. Any
  other record is waited past, one that read the files as they were before the change included. When
  the app says nothing in time, the change is neither live nor refused: it is `done`, `live: false`,
  `waitsFor: "reload"`, it stays in the file, and the summary says it is written with no need to
  make it again. An app older than the field does not say what it read: a reload it applied gives
  that same answer, and one it refused takes the change back. Only its first record is waited for.
- **Changes made at once never overwrite each other.** A change planned on a file that changed
  before it was written is refused as `file-changed` and writes nothing; calling again plans it on
  the new file.
- **No HTTP.** The operations exist on stdio and the CLI only, behind the same opt-in as the write
  tools (`MCP_CONFIG_WRITE` and an explicitly named project). An instance served over HTTP lists
  none of them (ADR-041, ADR-022 D2).
- **The whole-file write stays an escape hatch.** No operation needs `{app}_config_write_file`, and no shipped skill teaches it by default.

### The operations

| Operation        | Arguments                                                                                                                  | Answers                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `add_entities`   | `entities: [{ name, fields?: [field] }]` (1 to 10)                                                                         | `done`, or refused               |
| `add_field`      | `entity`, then a field: `name, kind, required?, choices?, linksTo?`                                                        | `done`, or refused               |
| `set_access`     | `entity, field?, can: see\|add\|change\|delete, who: anyone\|signed-in\|roles, roles?`                                     | `done`, or refused               |
| `add_page`       | `pattern: list\|board\|calendar\|form, entity, title?, who?, by?`                                                          | `done` with `showMe`, or refused |
| `rename_label`   | `from, to, in?`                                                                                                            | `done`, or refused               |
| `where_is`       | `query`                                                                                                                    | `found`, or refused              |
| `add_automation` | `name, entity, when: added\|changed\|schedule, schedule?, if?: [condition], do: email\|set, to?, subject?, message?, set?` | `done`, or refused               |
| `add_summary`    | `entity, show: count\|total\|average, of?, by?, if?: [condition], title?, page?`                                           | `done` with `showMe`, or refused |

A field `kind` is one of `text, long-text, number, money, percent, date, date-and-time, yes-no,
choice, choices, email, phone, web-address, person, link`. The rest of the planned set joins the
same table (`edit-operations.ts`) with the same result.

### On the CLI

`sovrium op <operation> --json '<arguments>'` prints exactly one result object on stdout and
exits 0 when the status is `done` or `found`, 1 when it is `refused`. `--project` names the
directory holding the app's configuration; without it, the current directory. `sovrium op --list`
prints `[{ name, description, inputSchema }]` for every operation.

### Over the stdio MCP

Each operation is the tool `{app}_<operation>`, listed beside the config tools exactly when the
write tools are. A tool list is read by the model on every turn, so it lists each operation
compactly: the same name and description as `sovrium op --list`, its argument names with a type
only for a number or a yes-no, and which are required. The whole input schema stays one call away,
in `sovrium op --list`, and every call is checked against it. A result, refusals included, is a tool result whose text is the result object; a
refusal also sets `isError: true`, so a client shows it to the model instead of treating it as a
transport failure. `where_is` is annotated read-only; the other five are writes that are not
destructive.

### Acceptance Criteria

| Spec ID           | Criterion                                                                                                                                                                                                                                                                                                                                                                  | Status |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-001        | GIVEN any project, WHEN `sovrium op --list` runs, THEN it prints the operations in order, each with a description and an input schema in which every object refuses keys it does not list                                                                                                                                                                                  | ✅     |
| CLI-OP-002        | GIVEN the write opt-in and a named project, WHEN an MCP client lists the tools, THEN each operation is `{app}_<operation>` with the same description, argument names and required arguments `sovrium op --list` prints, and only `where_is` is read-only                                                                                                                   | ✅     |
| CLI-OP-003        | GIVEN no write opt-in, WHEN an MCP client lists the tools, THEN no operation is listed while the read tools are                                                                                                                                                                                                                                                            | ✅     |
| CLI-OP-004        | GIVEN the operations, WHEN their names, descriptions and input schemas are serialised compactly, THEN together they hold at most 1,024 bytes per operation (11,264 for the eleven)                                                                                                                                                                                         | ✅     |
| CLI-OP-005        | GIVEN a call whose arguments do not fit the operation (a configuration field type in place of a kind, or a key it does not list), WHEN it runs, THEN it is refused as `invalid-arguments` naming the allowed kinds in plain words, and the file is unchanged                                                                                                               | ✅     |
| CLI-OP-006        | GIVEN a change and a refusal, WHEN each answers, THEN stdout is exactly one result object whose summary holds at most 500 bytes and carries no YAML, file name or option name                                                                                                                                                                                              | ✅     |
| CLI-OP-007        | GIVEN the stdio MCP, WHEN an operation is called, THEN a change answers as a tool result carrying the result object, and a refusal answers as a tool result marked as an error, never as a protocol error                                                                                                                                                                  | ✅     |
| CLI-OP-009        | GIVEN a configuration file with the person's comments, WHEN an operation adds to it, THEN every comment and every line it did not need to change keeps its bytes                                                                                                                                                                                                           | ✅     |
| CLI-OP-010        | GIVEN no running app, WHEN a change is made, THEN it answers `live: false` and the summary says the change shows the next time the app starts                                                                                                                                                                                                                              | ✅     |
| CLI-OP-011        | GIVEN an app running with reload on save, WHEN a change is made, THEN the operation answers only once the app has taken it, with `live: true`                                                                                                                                                                                                                              | ✅     |
| CLI-OP-012        | GIVEN an app served over HTTP with the MCP server and the write variable both set, WHEN an admin client lists the tools, THEN no operation is listed                                                                                                                                                                                                                       | ✅     |
| CLI-OP-030        | GIVEN a change that needs no consent, WHEN the call also carries a plan digest or an "I agree" flag as arguments, THEN it is refused as `invalid-arguments` and the file keeps its bytes                                                                                                                                                                                   | ✅     |
| CLI-OP-031        | GIVEN five changes sent at the same moment to one app, WHEN they all answer, THEN every change answered done is in the file, every other one is refused as `file-changed` with nothing of it written, and the app still validates                                                                                                                                          | ✅     |
| CLI-OP-032        | GIVEN no app running, then an app started without reload on save, WHEN a change is made each time, THEN each answers `live: false` with `waitsFor` `start` then `restart`, the second without waiting for a reload, and each summary says when it shows                                                                                                                    | ✅     |
| CLI-OP-066        | GIVEN any project, WHEN `sovrium op --list` runs, THEN after the six it lists `add_automation` and `add_summary`, every input schema closed and carrying no length bound on text, and the listing holds at most 1,024 bytes per operation                                                                                                                                  | ✅     |
| CLI-OP-091        | GIVEN an app running with reload on save, WHEN a change is made through another spelling of its folder (a link to it), THEN it answers `live: true` once the app has taken it, never that it shows the next time the app starts                                                                                                                                            | ✅     |
| CLI-OP-240        | GIVEN an app still reloading for an earlier save, WHEN a change is made meanwhile, THEN it answers `live: true` only once the running app holds this change, never on the reload that began before it                                                                                                                                                                      | ✅     |
| CLI-OP-241        | GIVEN an app still reloading for an earlier save that it then refuses, WHEN a change it can take is made meanwhile, THEN the change stays, answers `done` with `live: true`, and the app runs it                                                                                                                                                                           | ✅     |
| CLI-OP-242        | GIVEN a running app that does not say which version of the files its reload read, WHEN a change is made and that app applies a reload, THEN it answers `done` with `live: false` and `waitsFor: "reload"`, says the change is written with no need to make it again, and the same call sent again writes nothing; WHEN that app refuses one, THEN the change is taken back | ✅     |
| CLI-OP-REGRESSION | The operations stay off every surface but the opted-in stdio one, and each criterion joins this walk as it turns green                                                                                                                                                                                                                                                     | ✅     |

Withdrawn, since the AI editor has no undo ([DEC-2174](../../../decisions.md)): `CLI-OP-008`. The id is not used again.

### What this story does NOT cover

- What each operation does to the app, in the owner's terms: the six stories of
  [`as-business-owner/ai/edit-operations.md`](../../../as-business-owner/ai/edit-operations.md) (`CLI-OP-013` to `CLI-OP-029`).
- The desktop assistant's loop, its retries and its confirmation card: `US-DESKTOP-EDIT-LIVE`.
- The argument that carries a person's consent to an operation that answers `needs-consent`, and
  its spec: with the first such operation. Who may give consent, and that a model never can, is stated above (DEC-1896).

### Inspiration

- Anthropic's guidance on writing tools for agents: fewer, higher-level tools that match a task,
  names and arguments in the user's vocabulary, results that carry meaning rather than ids, and
  errors that say what to do next.
- Airtable's and Notion's AI database builders: the person names "projects" and "clients" and the
  tool infers types and links; Sovrium keeps that, with closed kinds so a small model cannot invent
  one.
- MCP tool annotations (`readOnlyHint`, `destructiveHint`) and `isError` tool results, so a client
  shows a refusal to the model instead of failing the call.

### Implementation References

- **Writer and tools**: the guarded writer `src/cli/commands/mcp-config-write.ts`, the tool definitions
  `src/application/use-cases/config/config-mcp-tools.ts`, the JSON Schema generator
  `src/domain/kernel/config-parsing/json-schema-document.ts`.
- **Contracts**: `src/domain/models/api/config/edit-operations.ts` and its siblings.
