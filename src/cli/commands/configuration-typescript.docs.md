# TypeScript Configs

> The same configuration object as a TypeScript module, checked in your editor as you type, with no npm, no `package.json` and no install step.

Use when the person asks: "write my app in TypeScript", "I want autocomplete in my editor", "it says cannot find module 'sovrium'", "I upgraded and the types are out of date".

## Operation

Run `sovrium types` beside the config. The types ship inside the binary; the CLI takes `app.ts` everywhere it takes `app.yaml`:

```bash
sovrium types
```

It writes two files, and both are needed:

- `sovrium.d.ts` declares the bare `sovrium` module the config imports from. Always rewritten.
- `tsconfig.json` puts that declaration into the TypeScript program. Written only if absent.

`sovrium init --typescript` writes the config, the declaration and `tsconfig.json` together.

## Config

```typescript
import type { AppConfig } from 'sovrium'

export default {
  name: 'todo-list',
  tables: [
    {
      name: 'tasks',
      fields: [
        { name: 'title', type: 'single-line-text', required: true },
        { name: 'done', type: 'checkbox', default: false },
      ],
    },
  ],
} satisfies AppConfig
```

Use `import type` and `satisfies`: the declaration exports types only, and `satisfies` keeps the excess-property checks that `: AppConfig` would lose. Splitting it across modules and the section types: **TypeScript Config Types and Imports**.

## Constraints

- `Cannot find module 'sovrium'`: `tsconfig.json` is missing, or an `include` or `files` entry leaves `sovrium.d.ts` out. Run `sovrium types` or widen the glob.
- A value imported from `sovrium` fails in the editor: the declaration has no values. Import types only.
- `app.yaml` shadows `app.ts`: discovery tries the YAML name first. Keep one config per project, or pass the path.
- A property set to `undefined` counts as absent, as after a YAML round trip. An unknown property is refused only when it holds a value.
- After upgrading the binary, re-run `sovrium types`: it rewrites `sovrium.d.ts` to match the new engine and leaves your `tsconfig.json` alone.
- A TypeScript config needs no JSON Schema mapping in the editor.

## Prove it live

`sovrium validate app.ts` prints `Valid configuration: todo-list`; a misspelled key is underlined in the editor before you run it.
