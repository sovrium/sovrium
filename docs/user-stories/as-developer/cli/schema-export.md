# Schema Export

> **Feature Area**: CLI - Schema Export Command
> **Schema**: `src/cli/runtime/dispatch.ts` (`ParsedArgs`, `parseArgs`) + `src/cli/commands/option-parsing.ts` (the shared option/env readers)
> **E2E Specs**: `specs/cli/schema-export.spec.ts`

---

## Overview

Sovrium provides a CLI command `sovrium schema` to export the application's JSON Schema to stdout or to a file. The exported schema follows JSON Schema **draft-2020-12** and includes metadata (`$schema`, `$id`). Post-processing removes Effect Schema artifacts (empty patternProperties keys, constraint titles) to produce clean, standards-compliant output suitable for IDE integration and CI validation.

---

## US-CLI-SCHEMA-EXPORT: Schema Export

**As a** developer,
**I want to** export Sovrium's JSON Schema either to stdout or to a file, with post-processing that removes internal Effect Schema artifacts,
**so that** I can pipe the schema to other tooling, commit it to version control or IDE configuration, and feed clean, standards-compliant output to validators and editors.

### CLI Usage

```bash
# Print JSON Schema to stdout
sovrium schema

# Pipe to jq for pretty-printing
sovrium schema | jq .

# Redirect to file
sovrium schema > app.schema.json

# Write schema to file with --output flag
sovrium schema --output schemas/app.schema.json

# Write to nested path (directories created automatically)
sovrium schema --output config/schemas/v1/app.schema.json
```

### Details

Effect Schema's JSON Schema generation can produce artifacts that confuse standard tooling:

- Empty-string keys in `patternProperties` (e.g., `"": { ... }`)
- Internal constraint titles (e.g., `"title": "minLength"`, `"title": "int"`)

The `sovrium schema` command post-processes the output to strip these artifacts so the result is a clean JSON Schema draft-2020-12 document.

### One Schema File per Top-Level Key (CLI-SCHEMA-008..011)

A `$ref` partial holds one section of a config — `tables.yaml` holds the tables, and
nothing else. The full schema describes the whole file, so pointing a partial at it marks
every table as an unknown top-level key. When `sovrium schema` writes to a file, it also
writes one schema per top-level key beside it:

```text
$ sovrium schema --output schemas/app.json
schemas/app.json            the full schema, unchanged
schemas/app.index.json      entry point: each key is a $ref to its own file
schemas/app/tables.json     the schema of the value under `tables`
schemas/app/pages.json
…
```

```yaml
# yaml-language-server: $schema=./schemas/app/tables.json
- id: 1
  name: contacts
```

- **The names follow the output file.** `--output <dir>/<name>.json` writes
  `<dir>/<name>.index.json` and `<dir>/<name>/<key>.json`. Printing to stdout writes no file.
- **Same checks, same help.** Each per-key file accepts exactly what that key accepts in
  the full schema and carries the same descriptions, and the entry point accepts exactly
  what the full schema accepts.
- **References stay on disk.** Shared definitions are referenced between the files by
  relative path, never copied into each one, so together the files weigh at most 10 %
  more than the full schema. None of them declares an absolute `$id`, which would make an
  editor resolve those references against the network.
- **A partial holding ONE entry** of an array (`tables: [{ $ref: ./tables/contacts.yaml }]`)
  is one table, not the `tables` array, so `app/tables.json` does not describe it.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SCHEMA-001                 | Prints valid JSON Schema to stdout and exits 0                                                                                                           | ✅     |
| CLI-SCHEMA-002                 | Output includes $schema and $id metadata                                                                                                                 | ✅     |
| CLI-SCHEMA-003                 | Output is well-formed JSON parseable by JSON.parse                                                                                                       | ✅     |
| CLI-SCHEMA-004                 | Writes schema to file with --output flag                                                                                                                 | ✅     |
| CLI-SCHEMA-005                 | Creates parent directories for --output path                                                                                                             | ✅     |
| CLI-SCHEMA-006                 | No empty patternProperties keys in output                                                                                                                | ✅     |
| CLI-SCHEMA-007                 | Constraint titles stripped from output                                                                                                                   | ✅     |
| CLI-SCHEMA-EXPORT-REGRESSION   | Complete schema-export workflow passes                                                                                                                   | ✅     |
| CLI-SCHEMA-008                 | `--output <dir>/app.json` also writes `app.index.json` and one `app/<key>.json` per top-level key, and `app.json` stays byte-for-byte what stdout prints | ✅     |
| CLI-SCHEMA-009                 | Each top-level key of `app.index.json` is a relative `$ref` to `app/<key>.json`, and the entry point accepts exactly what `app.json` accepts             | ✅     |
| CLI-SCHEMA-010                 | Each `app/<key>.json` validates its section exactly as that key does in `app.json`, and no split file references the network                             | ✅     |
| CLI-SCHEMA-011                 | Keeps the split files within 10 percent of the full schema size (`app.json`), and writes nothing in stdout mode                                          | ✅     |
| CLI-SCHEMA-EXPORT-REGRESSION-2 | The full schema is joined by an entry point and one equivalent file per top-level key                                                                    | ✅     |

### Implementation References

- **Command**: `src/cli/commands/schema.ts`
- **Document**: `src/domain/models/app/app-json-schema.ts` (`generateAppJsonSchema`, `splitAppJsonSchema`)

---

## Coverage Summary

| User Story           | Title         | Spec Count             | Status   |
| -------------------- | ------------- | ---------------------- | -------- |
| US-CLI-SCHEMA-EXPORT | Schema Export | 11 + 2 regressions     | Complete |
| **Total**            |               | **11 + 2 regressions** |          |
