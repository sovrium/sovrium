---
name: framework-docs
description: Fetch the official llms.txt reference for Bun, Effect, Hono, Better Auth, Drizzle, React, TanStack, Base UI or Prettier when implementing or debugging against one of those frameworks; use it for API questions, not for every task.
---

# Framework LLM documentation URLs

When implementing features that use infrastructure technologies, fetch the official LLM-optimized documentation for the latest API reference. Use these **when you need to understand a framework's API, resolve usage questions, or implement features involving these technologies** — not for every task.

| Technology | llms.txt URL | When to Fetch |
|-----------|-------------|---------------|
| **Bun** | https://bun.sh/llms.txt | Bun APIs, runtime features, package manager |
| **Effect** | https://effect.website/llms.txt | Effect.gen, Schema, Layer, Context patterns |
| **Hono** | https://hono.dev/llms.txt | Route handlers, middleware, SSR patterns |
| **Better Auth** | https://better-auth.com/llms.txt | Auth flows, plugins, session management |
| **Drizzle** | https://orm.drizzle.team/llms.txt | Schema definitions, queries, migrations |
| **React** | https://react.dev/llms.txt | Components, hooks, React 19 features |
| **TanStack** | https://tanstack.com/llms.txt | TanStack Query, TanStack Table |
| **Base UI** | https://base-ui.com/llms.txt | Dialog, Menu, Select, Popover, Tooltip components |
| **Prettier** | https://prettier.io/llms.txt | The runtime library the binary formats `sovrium build` HTML with, and the options `.prettierrc.json` names. The repository formatter is `bun fmt` (Bun's llms.txt, `bun.com/docs/format`) |

**Usage**: `WebFetch(url: "https://hono.dev/llms.txt", prompt: "How to use zValidator middleware")`
