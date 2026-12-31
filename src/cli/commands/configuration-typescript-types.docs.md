# TypeScript Config Types and Imports

> Split a TypeScript config across modules with one type per section, and know which checks the editor makes and which only `sovrium validate` makes.

Use when the person asks: "split my app.ts into several files", "generate tables from a list", "read a value from the environment in my config", "should I use TypeScript or YAML?".

## Operation

No operation ships for this yet: edit the config below. Imports do for TypeScript what `$ref` does for YAML; the config is a real module, so it can read the environment or generate tables from a list.

## Config

```typescript
// config/tables.ts
import type { TableConfig } from 'sovrium'

export const companies: TableConfig = {
  name: 'Companies',
  fields: [
    { name: 'name', type: 'single-line-text', required: true },
    { name: 'website', type: 'url' },
  ],
}

// app.ts
import type { AppConfig } from 'sovrium'
import { companies } from './config/tables'

export default { name: 'crm-workspace', tables: [companies] } satisfies AppConfig
```

`TableConfig`, `PageConfig`, `AuthConfig`, `ThemeConfig`, `AutomationConfig` and the other section types come from the same declaration that `sovrium types` writes.

## Constraints

The declaration follows what `sovrium validate` accepts and `sovrium schema` prints:

- A key with a default may be left out. A step that calls an action template with `$ref` needs no `type: 'ref'`, inside a `loop` or `path` too.
- `trigger` and `triggers` are both accepted. Declaring both on one automation is refused by `sovrium validate`, not by the editor.
- Automation steps are checked wherever you write them: `type` and `operator` are closed lists under `AppConfig` and `AutomationConfig` alike, so `{ name: 'welcome', type: 'email', operator: 'send', props: { to, subject, body } }` checks the same in either.
- `sovrium docs config 'automations[].trigger'` looks an option up by the path the config uses.

## Constraints on choosing

Both describe the same object, so one can be transcribed to the other by hand.

- TypeScript: the config is large enough that typos cost debugging time; sections repeat and are better generated than copied; values come from the environment or another source; errors are wanted in the editor rather than at validate time.
- YAML: the config is small and read more often than edited; non-developers need to read or amend it; the file should obviously be data, not code; nobody editing it runs a TypeScript-aware editor.

## Prove it live

```bash
sovrium validate app.ts         # Valid configuration: crm-workspace
sovrium docs config tables      # what the Companies entry may hold
```
