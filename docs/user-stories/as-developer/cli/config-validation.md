# Config Validation

> **Feature Area**: CLI - Configuration Validation
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/config-validation.spec.ts`

---

## Overview

Sovrium provides a CLI command `sovrium validate` to check configuration files against the AppSchema without starting a server. The command supports JSON, YAML, and YML formats, reports clear error messages for validation failures, parse errors, file-not-found, and unsupported formats, and uses appropriate exit codes (0 for success, 1 for failure) for CI integration.

How many mistakes one run reports — all of them, grouped by file, by `validate`, `start` and `build` alike — is its own story: [Config Validation Report](config-validation-report.md) (`US-CLI-CONFIG-VALIDATION-REPORT`).

---

## US-CLI-CONFIG-VALIDATION: Validate Configuration Files via CLI

**As a** developer,
**I want to** validate my configuration files before deployment and see clear error messages for file, format, and schema problems,
**so that** I can catch issues early without starting a server and quickly fix them.

### CLI Usage

```bash
# Validate JSON config
sovrium validate app.json

# Validate YAML config
sovrium validate app.yaml

# Validate .yml config
sovrium validate config.yml

# Machine-readable findings for a program — an editor, a CI step, or the AI
# that just wrote the file. Exit codes are unchanged (0 valid, 1 invalid).
sovrium validate app.yaml --json
```

### Example Error Outputs

```bash
$ sovrium validate invalid-app.json
Validation failed:
  - name: Required field missing

$ sovrium validate broken.json
Error: Failed to parse JSON

$ sovrium validate nonexistent.json
File not found: nonexistent.json

$ sovrium validate config.txt
Unsupported file format: .txt
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                           | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-VALIDATE-001                    | Validates a valid JSON config and exits 0                                                                                                                                                           | ✅     |
| CLI-VALIDATE-002                    | Validates a valid YAML config and exits 0                                                                                                                                                           | ✅     |
| CLI-VALIDATE-003                    | Validates a valid .yml config and exits 0                                                                                                                                                           | ✅     |
| CLI-VALIDATE-004                    | Reports validation error for missing required field and exits 1                                                                                                                                     | ✅     |
| CLI-VALIDATE-005                    | Reports validation error for invalid field value and exits 1                                                                                                                                        | ✅     |
| CLI-VALIDATE-006                    | Reports parse error for malformed JSON and exits 1                                                                                                                                                  | ✅     |
| CLI-VALIDATE-007                    | Reports parse error for malformed YAML and exits 1                                                                                                                                                  | ✅     |
| CLI-VALIDATE-008                    | Reports file not found error and exits 1                                                                                                                                                            | ✅     |
| CLI-VALIDATE-009                    | Reports unsupported file format error and exits 1                                                                                                                                                   | ✅     |
| CLI-VALIDATE-010                    | A config declaring a `deleted-by` field validates and exits 0: the post-decode sweep must not reject a field type the schema's own union accepts                                                    | ✅     |
| CLI-VALIDATE-011                    | An `onRowClick` action variant the row-click handler ignores is rejected, and the report names `onRowClick` plus the union type and the path                                                        | ✅     |
| CLI-VALIDATE-012                    | Both `onRowClick` variants the handler implements (`navigate`, `openSheet`) validate and exit 0, so the narrowing does not over-reject                                                              | ✅     |
| CLI-VALIDATE-013                    | Names the unrecognised property and its config path, without the decoder's union-tree noise                                                                                                         | ✅     |
| CLI-VALIDATE-014                    | Suggests the accepted property a near-miss was meant to be, and lists the accepted properties for that node                                                                                         | ✅     |
| CLI-VALIDATE-015                    | Attributes an unrecognised property to the `$ref` file the partial came from                                                                                                                        | ✅     |
| CLI-VALIDATE-016                    | Accepts an unrecognised key inside `props`, and rejects the same key outside `props`                                                                                                                | ✅     |
| CLI-VALIDATE-017                    | Reports an unrecognised trigger property in the same named, located, readable format                                                                                                                | ✅     |
| CLI-VALIDATE-020                    | Rejects a `form.fields[].field` naming an undeclared column, reporting the array index and the available fields                                                                                     | ✅     |
| CLI-VALIDATE-021                    | Refuses the retired `data-form` spelling by name and sends the author to `form`, suppressing the accepted-values list                                                                               | ✅     |
| CLI-VALIDATE-022                    | Rejects a `kanban.card.footer[].field` naming an undeclared column                                                                                                                                  | ✅     |
| CLI-VALIDATE-023                    | Rejects a `sheet.recordFields[].name` naming an undeclared column when the sheet is table-bound                                                                                                     | ✅     |
| CLI-VALIDATE-024                    | Accepts a system-source-bound `sheet` whose `recordFields` name endpoint-envelope keys rather than table columns                                                                                    | ✅     |
| CLI-VALIDATE-025                    | Rejects the aggregate bindings: `chart.series[].field`, `chart.chartAggregate.field` / `.groupBy`, `kpi.kpiAggregate.field`                                                                         | ✅     |
| CLI-VALIDATE-026                    | Checks bare-string field arrays too: `dataSource.fields[]`                                                                                                                                          | ✅     |
| CLI-VALIDATE-027                    | Accepts an endpoint-bound `form` whose `fields[].field` name JSON request-body keys rather than table columns                                                                                       | ✅     |
| CLI-VALIDATE-028                    | Resolves system columns in array positions (`id`, `created_at`, `createdAt`) exactly as in scalar ones                                                                                              | ✅     |
| CLI-VALIDATE-029                    | Checks `dataSource.filter[].field` / `sort[].field` on every data-bound component, not only on `table`                                                                                              | ✅     |
| CLI-VALIDATE-030                    | A rejected union-typed property names the accepted variants (`Navigate Action`, `Open Sheet Action`), not only the internal union type name                                                         | ✅     |
| CLI-VALIDATE-031                    | An unknown component `type` is reported at its path with the legal `type` values enumerated in full: no truncation, no decoder noise                                                                | ✅     |
| CLI-VALIDATE-032                    | A `timeline` declaring both `children` and `dataSource` is refused at its path naming both keys, and each shape alone is accepted                                                                   | ✅     |
| CLI-VALIDATE-033                    | Rejects a `kpi` whose `dataSource.table` names an undeclared table, naming the component and the available tables                                                                                   | ✅     |
| CLI-VALIDATE-034                    | Checks `dataSource.table` on every component spreading the shared schema (`chart`, `kanban`, `calendar`, `gallery`, `list`, `timeline`, `container`, `form`, `record-field`), each named in one run | ✅     |
| CLI-VALIDATE-035                    | Rejects an undeclared table in the source schemas shaped after the shared one, `record-picker` and `sheet`                                                                                          | ✅     |
| CLI-VALIDATE-036                    | Checks the page-level surfaces the component walk cannot see: `pages[].dataSource.table`, `pages[].collection.table`, `layout.sidebar[].dataSource.table`                                           | ✅     |
| CLI-VALIDATE-037                    | Rejects a `crud` action's `action.table` naming an undeclared table, the binding a button carries rather than a component                                                                           | ✅     |
| CLI-VALIDATE-038                    | Accepts every one of those surfaces bound to a DECLARED table, and keeps accepting a `$param.<name>` route reference                                                                                | ✅     |
| CLI-VALIDATE-039                    | `--json` on a VALID config writes exactly one JSON document to stdout and nothing else, carrying `valid: true` and an empty `findings`, exit 0                                                      | ✅     |
| CLI-VALIDATE-040                    | A `--json` finding carries `path`, `message`, `severity: "error"` and the REAL `accepted` values read off the schema; the exit code stays 1                                                         | ✅     |
| CLI-VALIDATE-041                    | A `--json` finding raised inside a `$ref` partial names that partial in `sourceFile`, and `files` lists every file of the config graph                                                              | ✅     |
| CLI-VALIDATE-042                    | A superseded-key notice reaches `notices` with `valid: true`, the run exits 0, and it never leaks onto stdout as prose                                                                              | ✅     |
| CLI-VALIDATE-043                    | A table whose fields omit `id` validates (exit 0) and earns a `field-id-implicit` notice on stderr naming the table and a field without one                                                         | ✅     |
| CLI-VALIDATE-044                    | The same table with an explicit `id` on every field earns no such notice: it tracks the omission, not the presence of tables                                                                        | ✅     |
| CLI-VALIDATE-045                    | A `--json` finding names the EXPECTED type and the offending key but not the rejected value, while the prose report still echoes it                                                                 | ✅     |
| CLI-VALIDATE-046                    | A rejected union value is not echoed on the `--json` channel either, while `Expected RowClickAction` and both accepted variants survive                                                             | ✅     |
| CLI-VALIDATE-047                    | A rejected component TYPE is still named, alongside the closed set of accepted values it was checked against                                                                                        | ✅     |
| CLI-VALIDATE-048                    | Rejects a record trigger naming a table when the config declares no tables at all                                                                                                                   | ✅     |
| CLI-VALIDATE-049                    | Rejects a record action naming a table when the config declares no tables at all                                                                                                                    | ✅     |
| CLI-VALIDATE-050                    | Rejects a comment trigger naming an undeclared table                                                                                                                                                | ✅     |
| CLI-CONFIG-VALIDATION-REGRESSION    | Complete config validation workflow passes regression test                                                                                                                                          | ✅     |
| CLI-CONFIG-VALIDATION-REGRESSION-2  | Unrecognised properties are reported usably across component, `$ref`, `props` and trigger nodes                                                                                                     | ⏳     |
| CLI-CONFIG-VALIDATION-REGRESSION-4  | Array-valued field references are checked wherever they appear, and the two non-table bindings stay accepted                                                                                        | ⏳     |
| CLI-CONFIG-VALIDATION-REGRESSION-6  | The `--json` channel reports a valid config, an error finding, a `$ref`-attributed finding and a notice in one machine-readable shape                                                               | [ ]    |
| CLI-CONFIG-VALIDATION-REGRESSION-7  | An omitted field id earns a notice, an explicit one earns silence                                                                                                                                   | [ ]    |
| CLI-CONFIG-VALIDATION-REGRESSION-8  | The `--json` channel publishes the shape and the position, never the value — and still names the everyday typo                                                                                      | [ ]    |
| CLI-CONFIG-VALIDATION-REGRESSION-9  | Every automation surface naming a table is checked, with or without declared tables                                                                                                                 | [ ]    |
| CLI-VALIDATE-051                    | A `--json` finding raised by a length or range check carries its JSON path in `path` (`pages[0].meta.title`), and the location is never split into a second, path-less finding                      | ✅     |
| CLI-CONFIG-VALIDATION-REGRESSION-10 | Every `--json` finding can be located by its `path` alone                                                                                                                                           | ✅     |

### Handler-Backed Action Variants

An action property is typed to the variants its handler actually implements, not to the full `Action` union. `table.onRowClick` accepts only `navigate` and `openDrawer`, because those are the two the row-click handler dispatches on; the other six (`auth`, `crud`, `automation`, `filter`, `toast`, `fetch`) are refused here, so a click that would do nothing is an authoring error the author can act on. Richer behaviour on a row click belongs on the referenced drawer
component's footer `actions`, where the full `Action` union is honoured.

### Unrecognised Properties Are Reported, Not Ignored

Sovrium never ignores what you wrote. Every property in a config is either understood and honoured, or reported as an error. There is no third outcome: Sovrium does not silently drop a setting and start anyway. `validate`, `start` and `build` all decode with `onExcessProperty: 'error'` and produce the same report (DEC-075).

The report is built around the four things the author needs:

```
Validation failed:

  Unknown property 'tag' on component type 'text'
    at pages[0].components[0]  (home.json)
    Did you mean 'element'?
    Accepted here: type, children, props, content, interactions, responsive, visibility, i18n, session, element, required
```

| Element             | Contract                                                                                                                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Offending key       | Named verbatim, quoted, with the node kind it appeared on                                                                   |
| Path                | Dotted/indexed path from the config root (`pages[0].components[0]`)                                                         |
| Source file         | Basename of the `$ref` partial the node came from, when it came from one, from the `refSources` map collected at parse time |
| Accepted properties | The keys the schema accepts at that node, derived from the schema AST                                                       |
| Suggestion          | Present only when an accepted key is a near-miss for what was written                                                       |

**Suggestions are edit-distance only.** A key close to nothing in the accepted list gets no suggestion, and the accepted-key list is enough to fix it. A curated alias map would be another hand-maintained list drifting against the schema. A suggester that always produces something is worse than one that stays quiet, because a confident wrong suggestion sends the author to the wrong property.

**`props` is the one deliberate exception.** It is an open passthrough for HTML and ARIA attributes: Sovrium forwards those to the browser without interpreting them, so a typo _inside_ `props` is not caught. Everything outside `props` is. CLI-VALIDATE-016 pins both halves: the key inside `props` is accepted, and the same key one level up is rejected.

**Triggers are held by the same reporter.** An unknown trigger property is reported by name and by path (CLI-VALIDATE-017), from accepted keys read off the AST.

### There Is No Warning Class

Every finding `validate` reports is fatal. A spelling the schema does not declare is refused like any other unrecognised input, with the same named-property, located error the section above describes: the canonical spellings (`auth.strategies: [{ type: 'emailAndPassword' }]`, `navigation-menu`'s `navItems`, `props.className: 'btn-icon'`) are what a config writes.

### The Machine-Readable Channel — `--json` (CLI-VALIDATE-039..042)

The prose report above is written for a person reading a terminal. `--json`
emits the SAME verdict for a program: an editor underlining a line, a CI step,
the desktop shell, or the AI that just wrote the file and has to find out
whether its edit worked. [ADR-036 D5](../../../architecture/decisions/036-desktop-app-local-development-environment.md)
states the reason in one line: _an AI that edits a config and cannot tell whether the edit worked will confidently
report success._

One JSON document on **stdout**, and nothing else on stdout:

```jsonc
{
  "valid": false,
  "files": ["/abs/app.json", "/abs/config/home.json"],
  "findings": [
    {
      "path": "pages[0].components[0]",
      "message": "Unknown component type 'headline'",
      "accepted": ["container", "text", "markdown", "…"],
      "sourceFile": "home.json",
      "severity": "error",
    },
  ],
  "notices": [],
}
```

Five constraints on that shape:

- **`findings` is the structured form of the prose report.**
  The walk that produces it is `collectDecodeFindings`
  (`src/domain/models/app/app-excess-property-report.ts`) and it is the same
  walk `formatDecodeReport` renders into the indented block a human reads. Two
  walks would be two verdicts, free to disagree about the same file.
- **`accepted` comes from the AST, never from a list.** It is read off the
  `Objects` node the decoder was checking against, so it cannot drift from the
  schema — the property that makes the prose report trustworthy is the property
  that makes the JSON one usable, and a hand-maintained allow-list would end
  both at once. The list is printed IN FULL, as [CLI-VALIDATE-031](#acceptance-criteria) requires: a truncated list
  reads as an exhaustive one and sends an author, or an AI, away from a legal
  value with confidence.
- **`sourceFile` is the partial the author has to open**, resolved by
  `attributeSourceFile` against the `$ref` source map. In a split config the
  path alone (`pages[0].components[0]`) names a position in the RESOLVED
  document, which exists in no file.
- **`severity` is present and is `"error"` on every finding.** It is not a warning class: every finding `validate` reports is fatal, and the exit code says so. The field
  exists so that a reader is never required to infer fatality from the exit code
  of the whole run, which is a single bit describing a list.
- **`notices` is the non-fatal channel, the same one the prose mode prints.** A
  superseded key (`design.typeScale.families.*.lineHeight`) produces a notice,
  `valid` stays `true`, and the exit code stays `0`. A deploy gate must never
  fail on a working config. In the prose mode that notice prints on **stderr**
  precisely so stdout stays one clean line; in `--json` mode the same rule is
  what keeps stdout parseable, and CLI-VALIDATE-042 asserts it.

`files` is the config graph as read — the root plus every `$ref` partial and
every imported module — which is what lets a caller watch the right set without
re-deriving it, and what makes "which files did this verdict cover?" answerable
at all.

**Exit codes are the same.** `--json` changes the shape of the report, never
the verdict: `0` for a valid config, `1` for an invalid one, including when the
failure is a missing file or an unsupported extension. A flag that altered the exit code would break every script that wraps this command.

### A Finding Carries the Shape, Not the Value (CLI-VALIDATE-045..047)

The decode reports rejected input, which is why a type failure reads
`Expected array | undefined, got {…}` rather than just `Expected array` — the
value is the part an author acts on. The same finding also leaves the
terminal on four channels whose
reader is not the operator holding the keyboard: the status file a running
instance publishes, the unauthenticated dev-reload stream, this flag's output,
and the `_config_validate` MCP tool. An `env:` block
is where the credentials are, so
those channels carry the shape of a finding and not its value.

**The rule, and it is one rule for all four channels.** A finding may name a
rejected value only where that value was checked against a **closed set of
writable literals which the same finding publishes in full under `accepted`**.
Everywhere else the value is dropped and the finding keeps the path, the
complaint and the expected shape. The prose report echoes everything.

| Finding                                          | Value | Why                                                                                                  |
| ------------------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------- |
| `Unknown component type 'txt'`                   | KEPT  | `accepted` lists every legal `type`, so the value is a failed member name (CLI-VALIDATE-047)         |
| `Expected RowClickAction, got {…}`               | GONE  | `accepted` lists human TITLES, not writable values; what fits neither shape is arbitrary data (-046) |
| `Expected array \| undefined, got {…}`           | GONE  | the decoder's own text, at any position, over any value (-045)                                       |
| `Unknown property 'defalt' on field type 'date'` | KEPT  | a KEY, not a value — structural, and the thing the author has to delete                              |

**Why that line rather than a simpler one.** "Strip every value" is simpler and
costs too much: the browser error overlay is built around naming the rejected
component type (CLI-START-WATCH-DEV-015), and a reader told only "unknown
component type" has to go back to the file to find out which one. The line drawn
here is not a judgement about whether a string looks like a secret — it is the
finding's own `accepted` field, and the discriminant reader is all-or-nothing by
construction, so a value on the KEPT side was provably compared against an
enumerated list of names the finding also carries. CLI-VALIDATE-047 is the control on the KEPT side.

**Why stripping rather than redacting.** Redaction needs a classifier, and the
only one in the codebase is path-based over a DECODED config. A finding exists
because the decode FAILED, so there is no decoded config to walk and no declared
path that applies to an arbitrary rejected value. Value-matching cannot stand in
either: in the `env:`-as-mapping case the credential is in no env lookup at all,
because the malformed block never became a list of declarations.

A value pasted over a component `type` is echoed as typed, because naming it is
the diagnosis: that position expects one of about ninety enum names.

### Field-Type Recognition

After the structural AppSchema decode succeeds, `validate` runs a second,
heuristic sweep that flags field types likely to be typos. That sweep is a
convenience, not an authority: it must never reject a config the schema itself
accepts. Its recognition rules are, in order:

1. The type matches a known field type exactly (`deleted-by`).
2. Its hyphenated form matches a known field type (`deleted_by` → `deleted-by`).

Any other type is reported — a single word included — together with the list
of the types that do exist, so the fix is on the screen (APP-TABLES-FIELD-TYPES-DECIMAL-006):

```bash
$ sovrium validate app.json
Validation failed:
  Unknown field type "foobar" in field "sku". Known field types: ai-categorize, …, number, …, single-line-text, …
```

`number` is not an exception to that rule: it is a catalogued field type, an
alias of `decimal` with the same options, the same storage and the same
behaviour.

Because the sweep keeps its own list of known types, that list must stay total
with respect to the schema's field union. A field type present in the union but
missing from the list makes `validate` reject a valid config — and, since the
progress pipeline calls the same `validateAppConfig`, also fails
`bun run progress` for any app declaring it. The list is guarded by a
compile-time totality check.

### Field References Are Checked Wherever They Appear, Including Inside Arrays

A config key whose value is a table-field NAME is cross-checked against the bound table. A typo there is the quietest class of authoring error: the component decodes, boots, renders, and binds to nothing. An empty form input is indistinguishable from one whose record happens to be blank, so nothing in the running app tells the author, or the end user, that a field was misspelled.

The rule holds for a key whose value is a single string (`kanbanGroupBy.field`, `dateField`, `colorField`, `rowColorField`, a table's `columns[].field`) and for the references inside an array (`form.fields[].field`, `form.fieldGroups[].fields[]`, `kanban.card.footer[].field`, `sheet.recordFields[].name`, `chart.series[].field`). `dataSource` is one shared schema, spread by every data-bound component, so its `fields[]`, `filter[].field` and `sort[].field` are checked under every component that binds one, not only under a `table` (CLI-VALIDATE-029).

The report names the offending value, the array INDEX, and the fields that were available, because a form carrying twenty inputs is not searchable by field name alone:

```bash
$ sovrium validate app.json
Validation failed:
  form.fields[1].field: field 'emial' not found in table 'contacts'. Available: full_name, email, stage, amount
```

**Three carve-outs, each because the value is not a table-field name at all.** A checker that reported them would reject correct configs:

1. **A system-source binding.** `{ dataSource: { system: { endpoint } } }` means the component's field names describe the ENDPOINT envelope, not a declared table. A record-bound `sheet` bound to `/api/admin/automations/runs/:runId` legitimately names `automationName` and `durationMs`, which are fields of no table (CLI-VALIDATE-024).
2. **An endpoint-bound form.** When `form.endpoint` is set the form is not table-bound, and `fields[].field` names a JSON request-body key (CLI-VALIDATE-027).
3. **`$record.*` template tokens**: `kanban.card.coverImage`, `gallery.galleryCard.coverImage`, `list.listDisplay.itemTemplate.*`. Their value is a template expression, so checking it against `fields[]` would reject every correct config.

All three fall out of one precondition: the check runs only where a `dataSource.table` resolves to a declared table.

**`fields[].field` resolves the way its RENDERER does.** A form's `fields[].field` accepts either naming convention: `crud-form-field-resolver.ts` folds `firstName` onto a `first_name` column. The checker and the renderer fold through one shared definition (`src/domain/models/app/tables/field-name-matching.ts`), so the two cannot reach opposite verdicts on the same config. A name matching no column under either convention is reported.

This carve-out is deliberately ONE key wide, and the rule behind it is "match the renderer", not "be lenient". Every other field reference is resolved by exact name: a table's `groupBy`, a kanban or calendar `colorField`, a sheet's `recordFields` entry, `dataSource.sort`, and `fieldGroups[].fields[]` on the very same form component. Folding the checker on any of those would make it ACCEPT a name the renderer then silently drops.

**The system namespace is shared, never re-listed.** `id`, `created_at`, `updated_at`, `deleted_at`, the authorship columns and their camelCase promotions exist without appearing in `fields[]`, so a checker that consults `fields[]` alone would reject them. The check resolves through the namespace derived from the DDL generator (CLI-VALIDATE-028).

**`app.forms[].fields[].column` is checked by its own rule**, `validateTableFieldColumns`, at decode time. It reports `forms[0] 'contact-us' fields[1]: column 'emial' does not exist on table 'contacts'`. It deliberately does **not** exempt the system namespace: a submitter cannot fill in `created_at`, so a submission form naming it is an authoring error even though a grid column naming it is not.

### The Table NAME Is Checked Wherever It Appears, Not Only on a `table` (CLI-VALIDATE-033..038)

A misspelled FIELD still binds to a real table, so the component draws a blank cell. A misspelled TABLE binds to nothing at all: a `kpi` whose `dataSource.table` names no declared table would render a tile reading `0`, and zero is a number a dashboard is supposed to show.

**An unknown table name is a validation ERROR at config load**, on every surface that names a table: `dataSource.table` on every component that binds one, a `crud` action's `action.table`, `pages[].dataSource.table`, `pages[].collection.table` and `layout.sidebar[].dataSource.table`. It is reported at the path where it was written, naming both the component and the available tables:

```bash
$ sovrium validate app.json
Validation failed:
  pages[0].components[2]: 'kpi' dataSource.table 'ordrs' not found. Available: customers, orders
```

`app.forms[].submitTo.table`, automation record triggers and actions, and agent `knowledge` / `tools.tables` each reject an unknown name through their own rule.

**One deliberate non-check.** A `$param.<name>` route reference (`table: $param.table`) names a table the REQUEST supplies, so there is nothing offline to check it against: a page definition that serves every declared table depends on it. The offline question that IS decidable (does the page's `path` declare that segment?) is asked by `collectPageBindingViolations`. CLI-VALIDATE-038 pins this alongside the over-rejection control.

### Automations Name Tables Too (CLI-VALIDATE-048..050)

An automation names a table in three places: a `record` trigger, a `comment` trigger, and the `table` of each `record` action. Each is refused when that table is not declared, whether or not the config declares any table, naming the automation (and the action, for an action), the table, and exiting 1 before anything starts. A correctly named table keeps validating (the over-rejection control each spec carries).

### Mutually Exclusive Keys Are Refused, Not Resolved (CLI-VALIDATE-032)

Some component types cover two mechanisms and let a key's PRESENCE select one. `timeline` is the one whose two mechanisms have incompatible content: with a
`dataSource` it is the record-bound Gantt, without one it is a structural rail
of authored `children`.

Declaring both is refused. That is a deliberate exception to the default, which is that a key belonging to the other variant is INERT rather than rejected (`format` on a comments thread, `maxResults` on a search box that publishes). The difference is what an author BELIEVES:

- An ignored `format` costs nothing. The count was not being drawn.
- Ignored `children` means an author wrote components, laid them out, and will
  find none of them on the page. The binding wins and the subtree is dropped.
  There is no visible symptom that points at the cause, and the config looks
  correct.

So the refusal names BOTH keys and states the remedy in BOTH directions, because
the config alone cannot say which shape was meant:

```
pages[0].components[0]: a `timeline` declares both `children` and `dataSource`,
which are mutually exclusive. … Remove whichever one you did not mean: drop
`dataSource` to keep the authored rail, or drop `children` to keep the record
binding.
```

**It is a validator pass, not a schema rule, and that is forced rather than
chosen.** `buildComponentUnion` composes every branch from a fields record and
injects `children` per consumer, so it has no per-branch refinement hook: a rule
relating an INJECTED key to a DECLARED one cannot be attached to the branch,
because the branch does not exist as a value anywhere the rule could hang off.
The table therefore lives in `component-xor-rules.ts` and is checked at the one decode boundary every seam rides (`decodeAppConfigObject` →
`runSemanticChecks`), which reaches boot, `sovrium validate`, the `design-system`
command and the `--watch` reload loop. It walks the RAW config rather than the
decoded one, so a rule can name a key the decoder has already discarded.

A key counts as declared when it is present and not `undefined`, so an explicit
`children: []` on a record-bound timeline is still refused — an author who wrote
an empty array has said something contradictory and is better told than guessed
at.

### Implementation References

- **Strict decode**: `src/cli/commands/validate.ts` runs the shared decode (`src/application/use-cases/config/decode-app-config.ts`) with `onExcessProperty: 'error'`; `src/domain/models/app/app-excess-property-report.ts` renders the report
- **`$ref` source map**: `src/infrastructure/config/ref-resolver.ts` — `collectRefSources` keys top-level `$ref`s by property name and array-element `$ref`s as `key[index]` (`pages[0]`), threaded into the post-decode checks

- **Sweep**: `src/cli/commands/validate.ts` — `detectUnknownFieldTypes` plus its
  private `isRecognizedFieldType` recognition rules
- **Known-type list**: `src/domain/models/app/tables/fields/field-types/advanced/unknown-field.ts`
  — `KNOWN_FIELD_TYPES`, kept total against the schema's field union
- **Field-reference registry**: `src/domain/models/app/pages/components/component-field-references.ts`
  — `COMPONENT_FIELD_REFERENCE_PATHS` maps a component type to its field-naming
  keys, and `validateComponentFieldReferences` resolves them; a segment ending in `[]` is iterated. There is a single `form` entry covering both the static and the table-bound mode
- **Retired component types**: `src/domain/models/app/pages/components/component-types/retired-types.ts`
  — the table mapping a retired `type` literal to its destination and the message
  the author reads. Riding the one shared decode boundary is what makes it reach
  boot, `sovrium validate`, `design-system` and the `--watch` reload loop alike.
  CLI-VALIDATE-021 is its only end-to-end coverage: it asserts that `data-form`
  is refused by name, that the message names `form`, that the accepted-values
  list is SUPPRESSED (with a same-shape typo as the positive control proving the
  suppression is keyed on the name), and that the prescribed rename actually
  validates
- **Data-table's own validator**: `.../component-types/data/table/schema.ts`
  — `validateDataTableColumns` covers `columns[]`, `groupBy`, `summary`,
  `dataSource.sort` and `dataSource.filter`; `table` is deliberately absent
  from the registry above so errors are not reported twice. `dataSource.fields[]`
  (CLI-VALIDATE-026) is the one table path neither covers
- **System namespace**: `src/domain/models/app/tables/system-fields.ts` —
  `isSystemFieldName`, derived from the DDL generator that emits the columns and
  pinned by `intrinsic-column-parity.test.ts`, which builds a real `CREATE TABLE`
  for a field-less table. The array check consumes this; it does not restate it
- **Standalone-form precedent**: `src/domain/models/app/forms/forms-validation.ts` —
  `validateTableFieldColumns` cross-checks `app.forms[].fields[].column` against `submitTo.table` at decode time, with the same `fields[<index>]` message convention as CLI-VALIDATE-020
- **Mutually exclusive keys**: `src/domain/models/app/pages/components/component-types/component-xor-rules.ts`
  — `XOR_RULES` is the closed table (`timeline` × `children` / `dataSource`), `validateComponentXorRules` walks the RAW config depth-first and
  returns one finished message per offending node, and `COMPONENT_XOR_RULES` is
  exported for the test that keeps each rule's two keys real. CLI-VALIDATE-032
  is its coverage
- **Retired type migrations**: `src/domain/models/app/pages/components/component-types/retired-types.ts`
  — `migrationHintForRetiredComponentType` turns a retired `type` literal into a
  message naming the DESTINATION type, rather than letting it fall through to
  CLI-VALIDATE-031's ninety-name list. `record-drawer` → `drawer` and `data-timeline` → `timeline` are two such entries

---

### The `field-id-implicit` notice

A field `id` is optional in config, and `autoGenerateFieldIds`
(`src/domain/models/app/tables/fields/field.ts`) fills in every missing one at decode
time with `maxId + 1` **in array order**. For a table that declares no ids at all, the id
therefore _is_ the array index — and the migration engine diffs by id
(`src/infrastructure/database/schema-migration/rename-detection.ts`). Inserting a field
anywhere but the end shifts every id after it and manufactures a cascade of renames
between fields nobody renamed: `email` becomes `phone`, `phone` becomes `status`, and the
DDL that follows is a column rename per shifted field.

Nobody writes that by hand, and an AI asked to "add a field before status" writes it every
time. The loop closes silently because the stored snapshot holds the DECODED config, so
the generated ids are exactly what the next boot diffs against — the author never sees an
id and never learns that one existed.

So `sovrium validate` says so, as a **notice** rather than an error, on the `notices` channel that carries superseded-key guidance:

- **The config is valid and it ships.** Exit code stays `0`, stdout stays the single
  `Valid configuration: <name>` line, and the notice goes to **stderr** — a deploy gate piping stdout reads one clean line. Refusing would break every config written without ids, in exchange for no rendering or migration change on the configs that never insert a field.
- **It fires when ANY field in a table omits `id`**, not only when the whole table does.
  A partially-numbered table is positional for exactly the fields that omit one, which is
  the same hazard in a shape that is harder to spot. One rule, one code path.
- **It names the table and a field**, because "some field somewhere has no id" is not
  actionable in a config split across a dozen `$ref` files.
- **It reads the RAW parsed config, never the decoded one.** By the time `AppSchema` has
  decoded, `FieldsSchema`'s `decodeTo` has already assigned every missing id — a check
  against the decoded app would find an `id` on every field and could never fire. This is
  the one implementation detail that decides whether the notice works at all.

The token `field-id-implicit` appears in the message so it is greppable and so a shipped
config can be checked for it mechanically — which is what `CLI-CLAUDE-BUNDLE-010` does to
every template.

---

## Coverage Summary

| User Story               | Title                                | Spec Count | Status  |
| ------------------------ | ------------------------------------ | ---------- | ------- |
| US-CLI-CONFIG-VALIDATION | Validate Configuration Files via CLI | 49         | Partial |
| **Total**                |                                      | **49**     |         |
