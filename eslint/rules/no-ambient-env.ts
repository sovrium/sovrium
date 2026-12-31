/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-ambient-env`
 *
 * Application, domain, route and renderer code never reads the process
 * environment ambiently: a use-case reads `yield* ProcessEnv` (or the decoded
 * `yield* ServerEnv`), a domain function takes the decoded value or the env
 * record as a PARAMETER, and a route or renderer gets the value from the
 * use-case it calls (`docs/architecture/claude-md/how-to-change.md` §8,
 * ADR-072). An ambient read cannot be overridden by a test without mutating
 * the global (which leaks into every test in the process), cannot be scoped
 * to one request, and hides a dependency the function's signature should say.
 *
 * WHAT IT REPORTS
 * ---------------
 * Every REFERENCE to the environment object, whatever is done with it: a read
 * (`process.env.X`, `process.env['X']`), a pass-through argument
 * (`parse(process.env)`), a DEFAULT PARAMETER VALUE
 * (`(env = process.env) => …`, which makes the parameter optional and the
 * read ambient again) and a write. The spellings are those of
 * `no-island-process-env` (`envAccessOf`): `process.env`, `process['env']`,
 * `globalThis.process.env`, `Bun.env`, `import.meta.env`, and destructuring
 * `env` out of `process` / `Bun`.
 *
 * WHAT IT DOES NOT REPORT: a function that RECEIVES the env record as a value
 * and reads it (`parseServerEnv(env)`, every parser under
 * `src/domain/models/process-env/`), a type position (`typeof process.env`
 * is erased; prefer `Readonly<Record<string, string | undefined>>` anyway),
 * and an alias (`const p = process; p.env`).
 *
 * WHERE (`eslint/architecture-shapes.config.ts`): every non-test file under
 * `src/application/`, `src/domain/`, `src/presentation/api/` and
 * `src/presentation/render/`, except the two env services themselves,
 * `application/ports/services/process-env.ts` (its `defaultValue` IS the live
 * environment) and `server-env.ts` (decodes it on each read). The render seam
 * (`render/page/render-env.ts`, bound by `withRenderEnv` in
 * `infrastructure/layers/page-renderer-layer.ts`) reads
 * `ProcessEnv.defaultValue()`, never `process.env`, so it needs no allowance.
 * No suppression may be added. Request code that holds only the Hono context
 * reads `requestEnv(c)` (`presentation/api/runtime/request-env.ts`).
 */

import { envAccessOf } from './no-island-process-env'
import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const DOC = 'docs/architecture/claude-md/how-to-change.md §8'

const HOLDERS: ReadonlySet<string> = new Set(['process', 'Bun'])

/** `process` / `Bun` (bare or under `globalThis`) when the node names one. */
const holderOf = (node: AnyNode | null | undefined): string | undefined => {
  if (node === undefined || node === null) return undefined
  if (node.type === 'Identifier') {
    const name = node['name'] as string
    return HOLDERS.has(name) ? name : undefined
  }
  if (node.type === 'MemberExpression' && node['computed'] !== true) {
    const object = node['object'] as AnyNode | undefined
    const property = node['property'] as AnyNode | undefined
    if (object?.type === 'Identifier' && object['name'] === 'globalThis') {
      const name = property?.['name'] as string | undefined
      return name !== undefined && HOLDERS.has(name) ? name : undefined
    }
  }
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Application, domain, route and renderer code reads the environment through ProcessEnv / ServerEnv or a parameter, never ambiently',
    },
    schema: [],
    messages: {
      ambientEnv:
        '`{{access}}` reads the process environment ambiently. In a use-case, `yield* ProcessEnv` ' +
        "and parse with the area's `parse…EnvConfig`, or `yield* ServerEnv` for the server's " +
        'decoded values; in a domain function, take the decoded value or the env record as a ' +
        'parameter with no `process.env` default; in a route or renderer, get the value from the ' +
        `use-case it calls. A test overrides with \`Effect.provideService(ProcessEnv, …)\` (${DOC}).`,
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const access = envAccessOf(node as unknown as AnyNode)
        if (access !== undefined) {
          context.report({ node, messageId: 'ambientEnv', data: { access } })
        }
      },
      VariableDeclarator(node) {
        const declarator = node as unknown as AnyNode
        const id = declarator['id'] as AnyNode | undefined
        const holder = holderOf(declarator['init'] as AnyNode | null | undefined)
        if (id?.type !== 'ObjectPattern' || holder === undefined) return
        const properties = (id['properties'] as readonly AnyNode[] | undefined) ?? []
        const takesEnv = properties.some((property) => {
          const key = property['key'] as AnyNode | undefined
          return (
            property.type === 'Property' && (key?.['name'] === 'env' || key?.['value'] === 'env')
          )
        })
        if (takesEnv) {
          context.report({ node, messageId: 'ambientEnv', data: { access: `${holder}.env` } })
        }
      },
    }
  },
}

export default rule
