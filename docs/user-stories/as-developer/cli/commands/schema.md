# `sovrium schema` — Export JSON Schema

> **Feature Area**: CLI - Schema Introspection
> **Command**: `sovrium schema [--output <path>]`
> **Source**: `src/cli/commands/schema.ts`
> **E2E Specs**: `specs/cli/schema-export.spec.ts`
> **Canonical Story**: [Schema Export](../schema-export.md) (`US-CLI-SCHEMA-EXPORT`)

---

## US-CLI-COMMANDS-SCHEMA: `sovrium schema` Command Surface

**As a** developer configuring a Sovrium app,
**I want to** run `sovrium schema` to print or write the canonical JSON Schema for `AppSchema`,
**so that** I can wire up IDE autocomplete, JSON Schema validators, and external tooling against the same source of truth Sovrium uses internally.

### Behavior

#### Default (no flag)

```bash
sovrium schema
```

Prints the JSON Schema document to stdout. The output is well-formed JSON parseable by `JSON.parse`, includes `$schema` and `$id` metadata, and is suitable for redirection: `sovrium schema > app.schema.json`.

#### With `--output`

```bash
sovrium schema --output schemas/app.schema.json
```

Writes the schema to the given path. Parent directories are created automatically if they do not exist.

#### Output guarantees

- `$schema` and `$id` metadata fields are populated
- Empty `patternProperties` keys are stripped
- Constraint-only titles (used by Effect Schema for refinement diagnostics) are stripped — the output is consumer-facing, not internal

### Example Invocations

```bash
# Print to stdout
$ sovrium schema | head -5
{
  "$id": "https://sovrium.com/schema/app.json",
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "type": "object",
  "properties": {
  ...

# Redirect to file
$ sovrium schema > app.schema.json

# Write to file (creates parent dirs)
$ sovrium schema --output schemas/v1/app.schema.json
Wrote schemas/v1/app.schema.json (45.2 KB)

# Validate the output is well-formed JSON
$ sovrium schema | jq . > /dev/null && echo OK
OK
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for `sovrium schema` (stream choice, `--output` flag, parent-dir creation, error handling). Behavioral coverage of the JSON Schema _contents_ (`$schema` metadata, well-formed structure, stripped constraint-only titles) lives under `US-CLI-SCHEMA-EXPORT` in [schema-export.md](../schema-export.md) (`CLI-SCHEMA-001..007`).

| Spec ID                        | Criterion                                                                          | Status |
| ------------------------------ | ---------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-SCHEMA-001        | `sovrium schema` (no flag) exits 0 and writes JSON to stdout                       | ✅     |
| CLI-COMMANDS-SCHEMA-002        | `sovrium schema` stdout is well-formed JSON parseable by `JSON.parse`              | ✅     |
| CLI-COMMANDS-SCHEMA-003        | `sovrium schema --output <path>` writes to the file and exits 0                    | ✅     |
| CLI-COMMANDS-SCHEMA-004        | `sovrium schema --output <missing/dirs/file>` creates parent directories           | ✅     |
| CLI-COMMANDS-SCHEMA-005        | `sovrium schema --output <path-without-perms>` exits non-zero with a clear error   | ✅     |
| CLI-COMMANDS-SCHEMA-006        | `sovrium schema` stdout contains no log noise (clean enough for shell redirection) | ✅     |
| CLI-COMMANDS-SCHEMA-REGRESSION | Full `sovrium schema` invocation-contract workflow                                 | ✅     |

### Implementation References

- Command handler: `src/cli/commands/schema.ts`
- Argument parser: `src/cli/runtime/dispatch.ts` (`parsed.outputPath`)
- Schema generation: `src/domain/models/app/app-json-schema.ts` (`generateAppJsonSchema`)
- Source schema: `src/domain/models/app/index.ts` (Effect Schema)
- E2E spec: `specs/cli/commands/schema.spec.ts`
