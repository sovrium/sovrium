# Start a Project in TypeScript or From a Template

> Begin from a bundled template or a typed `app.ts` instead of the blank `app.yaml`, and move a project from `sovrium dev` to `sovrium start`.

Use when the person asks: "start from a ready-made app", "give me something like a database I can adapt", "I want autocompletion in my editor", "put my app in production".

## Operation

The person's AI runs `sovrium init` with an option. Templates first:

```bash
sovrium templates
sovrium init my-tables --template airtable-alternative
sovrium init my-app --typescript
```

`sovrium templates` lists the bundled templates; each is a complete app to adapt, such as a database, a survey or a website.

## Config

`--typescript` writes `app.ts` instead of `app.yaml`, with `sovrium.d.ts` and `tsconfig.json` beside it, so the editor completes every property and flags a wrong value:

```typescript
import type { AppConfig } from 'sovrium'

export default {
  name: 'my-app',
  description: 'A Sovrium application',
} satisfies AppConfig
```

`sovrium dev` runs it the same way as `app.yaml`. See **TypeScript Configs**.

## Constraints

- Every option of `init` is in **Project Commands**. Starting from your data in another tool (`--from`) is in **Starting From a Tool You Use**; `--git` is in **Versioning and Upgrading a Project**.
- `sovrium start` runs the app on its real data, kept in `.sovrium/` between runs. Use it on a server, behind a supervisor or in a container.
- The first `sovrium start` prints a one-time token for the first administrator; `sovrium admin create` makes one too.
- Managed hosts and Docker are in **Installation**; everything `sovrium dev` does is in **The Dev Session**.

## Prove it live

`sovrium init my-tables --template airtable-alternative` then `sovrium dev` in `my-tables/` opens the template's app; `sovrium start` on the same folder prints the first-administrator token once.
