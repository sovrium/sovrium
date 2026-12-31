# YAML Parsing (native `Bun.YAML`)

## Overview

Sovrium parses YAML configuration files using Bun's **native** `Bun.YAML.parse`
API. The `js-yaml` npm package was removed (refactor item D-BUN-2) — Bun 1.3.14+
ships a built-in YAML 1.2 parser, so no third-party dependency is required.

> **History**: This file previously documented the `js-yaml` package. As of the
> May 2026 dependency-reduction pass, `js-yaml` and `@types/js-yaml` were removed
> from `package.json` and all call sites migrated to `Bun.YAML.parse`.

## Installation

None. `Bun.YAML` is part of the Bun runtime (1.3.14+). No `bun add` required.

## Usage

| API              | Purpose                                  |
| ---------------- | ---------------------------------------- |
| `Bun.YAML.parse` | Parse YAML strings to JavaScript objects |

### Schema Content Parsing (Domain Layer)

**Location**: `src/domain/models/app/app-content-parsing.ts`

```typescript
export const parseYamlContent = (content: string): AppEncoded =>
  Bun.YAML.parse(content) as AppEncoded
```

### `$ref` Resolution (Infrastructure Layer)

**Location**: `src/infrastructure/config/ref-resolver.ts`

```typescript
if (format === 'yaml') {
  return Bun.YAML.parse(content) as unknown
}
```

### Progress Pipeline (Scripts)

**Location**: `scripts/progress/check-progress.ts` — parses YAML example blocks extracted
from documentation. `scripts/` runs under Bun, so `Bun.YAML` is available there.

```typescript
parsed = Bun.YAML.parse(block.yaml)
```

## Error Handling

`Bun.YAML.parse` throws a plain **`SyntaxError`** on malformed YAML (js-yaml threw
a typed `YAMLException`). Sovrium's call sites do not inspect the error type — they
either re-throw a generic `Error` (`ref-resolver.ts`), skip silently (`check-progress.ts`),
or fall through a JSON-then-YAML fallback (`content-parsing.ts`) — so the error-shape
change is transparent.

```typescript
try {
  return Bun.YAML.parse(content) as AppEncoded
} catch (error) {
  // error is a SyntaxError
  const message = error instanceof Error ? error.message : String(error)
  throw new Error(`Failed to parse YAML: ${message}`)
}
```

## Format Detection

```typescript
const detectFormat = (filePath: string): 'json' | 'yaml' | 'unsupported' => {
  const lowerPath = filePath.toLowerCase()
  if (lowerPath.endsWith('.json')) return 'json'
  if (lowerPath.endsWith('.yaml') || lowerPath.endsWith('.yml')) return 'yaml'
  return 'unsupported'
}
```

## Project-Specific Constraints

- **Parsing only** — `Bun.YAML` is used to parse YAML → JavaScript objects. YAML
  serialization is not used.
- **CLI / schema / scripts only** — YAML parsing is NOT used in server-side
  validation (Effect Schema), client-side forms, or database operations
  (Drizzle ORM).
- **Single-document configs** — Sovrium config files are single YAML documents.

## YAML Features Supported

`Bun.YAML.parse` implements YAML 1.2: comments, multi-line strings, anchors &
aliases, nested objects, arrays, and boolean/null primitives.

## Common Pitfalls

1. **Tabs vs spaces** — YAML requires spaces for indentation (NOT tabs).
2. **Quote strings with special chars** — Use quotes for `:`, `#`, `[`, `{` in values.
3. **Case sensitivity** — YAML keys are case-sensitive.
4. **Type coercion** — `true`, `false`, `null` are parsed as primitives.

## References

- Bun runtime APIs: https://bun.sh/docs
- YAML 1.2 spec: https://yaml.org/spec/1.2/spec.html
