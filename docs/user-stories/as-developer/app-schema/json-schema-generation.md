# JSON Schema Generation

> **Feature Area**: App Schema - JSON Schema Export
> **Schema**: `src/domain/models/app/`
> **E2E Specs**: `specs/app/json-schema/`

---

## Overview

Sovrium generates a JSON Schema representation of the AppSchema, enabling external tooling (IDE autocompletion, YAML/JSON linters, CI validation) to understand and validate Sovrium configuration files. The generated schema follows the JSON Schema **draft-2020-12** specification and accurately reflects all top-level AppSchema properties, their types, and constraints.

The root schema is **inlined** — the root IS the App object rather than a `$ref` indirection, so `$defs.App` does not exist. `$defs` is still emitted for shared definitions, and every named `#/$defs/<name>` deep-link resolves; that resolution is what editors follow to render hovers and completions. Constraints may be emitted inside an `allOf` branch rather than flat on the property. See [ADR-026](../../../architecture/decisions/026-effect-4-migration.md).

---

## US-APP-SCHEMA-JSON-SCHEMA-GENERATION: JSON Schema Structure

**As a** developer,
**I want to** have Sovrium generate a JSON Schema that accurately represents the AppSchema structure,
**so that** I can use standard JSON Schema tooling (VS Code IntelliSense, linters) to validate my configuration files.

### Expected Output

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://sovrium.com/schema/app.json",
  "type": "object",
  "required": ["name"],
  "properties": {
    "name": {
      "type": "string",
      "allOf": [{ "minLength": 1 }, { "maxLength": 214 }]
    },
    "version": { "anyOf": [{ "type": "string" }, { "type": "null" }] },
    "theme": { "anyOf": [{ "$ref": "#/$defs/Theme" }, { "type": "null" }] },
    "tables": { "anyOf": [{ "$ref": "#/$defs/DataTables" }, { "type": "null" }] }
  },
  "$defs": {
    "Theme": {},
    "DataTables": {}
  }
}
```

Note the shape: the root is inlined (no `$defs.App`), optional properties render as an
`anyOf` with `{"type": "null"}`, and string constraints sit inside `allOf` branches.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                          | Status |
| -------------------------- | ---------------------------------------------------------------------------------- | ------ |
| APP-JSONSCHEMA-001         | Root schema is inlined with all top-level AppSchema properties                     | ✅     |
| APP-JSONSCHEMA-002         | Name property defined as string with length constraints                            | ✅     |
| APP-JSONSCHEMA-003         | Version defined as optional string                                                 | ✅     |
| APP-JSONSCHEMA-004         | Design defined as optional; no removed token key is published                      | ✅     |
| APP-JSONSCHEMA-005         | Tables defined as optional array                                                   | ✅     |
| APP-JSONSCHEMA-006         | Uses JSON Schema draft-2020-12 dialect with every named $defs deep-link resolvable | ✅     |
| APP-JSON-SCHEMA-REGRESSION | Complete workflow passes regression test                                           | ✅     |

### Implementation References

- **Schema Source**: `src/domain/models/app/` (Effect Schema definitions)

---

## Coverage Summary

| User Story            | Title                 | Spec Count | Status |
| --------------------- | --------------------- | ---------- | ------ |
| US-APP-JSONSCHEMA-001 | JSON Schema Structure | 6          | Done   |
| **Total**             |                       | **6**      |        |
