# TypeScript Configs

> The same configuration object as a TypeScript module, checked in your editor as you type, with no npm, no `package.json` and no install step.

The CLI takes `app.ts` everywhere it takes `app.yaml`. Your editor checks every property, field type and component type as you write. The types ship inside the binary.

```bash
sovrium types
```

## Setting it up

Run `sovrium types` beside your config. It writes two files, and both are needed:

| File            | What it does                                                | On re-run         |
| --------------- | ----------------------------------------------------------- | ----------------- |
| `sovrium.d.ts`  | Declares the bare `sovrium` module your config imports from | Always rewritten  |
| `tsconfig.json` | Puts that declaration into the TypeScript program           | Written if absent |

```typescript
import type { AppConfig } from 'sovrium'

export default {
  name: 'my-app',
  version: '1.0.0',
  description: 'A simple todo list',
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'done', type: 'checkbox', default: false },
      ],
    },
  ],
} satisfies AppConfig
```

`sovrium init --typescript` writes the config, the declaration and `tsconfig.json` together. Use `import type` and `satisfies`: the declaration exports types only, and `satisfies` keeps excess-property checks that `: AppConfig` would lose.

:::details When the config does not type-check or boot

- **`Cannot find module 'sovrium'`**: `tsconfig.json` is missing, or an `include` or `files` entry leaves `sovrium.d.ts` out. Run `sovrium types` or widen the glob.
- **A value imported from `sovrium`** fails in the editor: the declaration has no values. Import types only.
- **`app.yaml` shadows `app.ts`.** Discovery tries the YAML name first. Keep one config per project, or pass the path.
- **A property set to `undefined`** counts as absent, as after a YAML round trip. An unknown property is refused only when it holds a value.

:::

## The types describe the config as you write it

The declaration follows what `sovrium validate` accepts and `sovrium schema` prints:

- **A key with a default may be left out.** A step that calls an action template with `$ref` needs no `type: 'ref'`, inside a `loop` or `path` too.
- **`trigger` and `triggers` are both accepted.** Declaring both on one automation is refused by `sovrium validate`, not by the editor.
- **Automation steps are checked wherever you write them.** `type` and `operator` are closed lists under `AppConfig` and `AutomationConfig` alike.

```typescript
import type { AutomationConfig } from 'sovrium'

export const notifyWaitlist = {
  name: 'notify-waitlist',
  trigger: { type: 'form', form: 'waitlist' },
  actions: [
    {
      name: 'welcome',
      type: 'email',
      operator: 'send',
      props: {
        to: 'team@example.com',
        subject: 'New sign-up',
        body: 'Someone joined the waitlist.',
      },
    },
  ],
} satisfies AutomationConfig
```

`sovrium docs config 'automations[].trigger'` looks an option up by the path the config uses.

## Composing with imports

Imports do for TypeScript what `$ref` does for YAML. The declaration exports a type per section:

```typescript
import type { TableConfig } from 'sovrium'

export const companies: TableConfig = {
  id: 1,
  name: 'Companies',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    { id: 2, name: 'website', type: 'url' },
  ],
}
```

```typescript
import type { AppConfig } from 'sovrium'
import { companies } from './config/tables'

export default {
  name: 'crm-workspace',
  tables: [companies],
} satisfies AppConfig
```

`TableConfig`, `PageConfig`, `AuthConfig`, `ThemeConfig` and the other section types come from the same declaration. The config is a real module, so it can read the environment or generate tables from a list.

## After upgrading the binary

Re-run `sovrium types`. It rewrites `sovrium.d.ts` to match the new engine and leaves your `tsconfig.json` alone.

## Choosing between the two

| Choose TypeScript when                                     | Choose YAML when                                 |
| ---------------------------------------------------------- | ------------------------------------------------ |
| The config is large enough that typos cost debugging time  | It is small, and read more often than edited     |
| Sections repeat and you would rather generate than copy    | Non-developers need to read or amend it          |
| Values come from the environment or another source         | The file should obviously be data, not code      |
| You want errors in the editor rather than at validate time | Nobody editing it runs a TypeScript-aware editor |

Both describe the same object, so you can transcribe one to the other by hand.
