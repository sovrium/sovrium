/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-island-process-env`
 *
 * Standing rule S4: client-bundle code never reads the server's environment.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Everything under `src/presentation/islands/` is bundled for the BROWSER.
 * A `process.env.X` there is either inlined at build time — publishing the
 * value to every visitor — or `undefined` at runtime, which turns a config
 * read into a silent default. Neither is ever the intent, and the first one
 * is how a server secret reaches a public JavaScript chunk. Whatever an
 * island needs from the server arrives through `data-island-props`, which
 * the server builds deliberately.
 *
 * WHY A RULE AND NOT A `no-restricted-syntax` SELECTOR
 * ----------------------------------------------------
 * `no-restricted-syntax` is re-declared at `warn` for every `.tsx` by the
 * React configs and flat config is last-write-wins per key, so a selector
 * would be dead in exactly the files this rule exists for (most islands are
 * `.tsx`). See `eslint/security.config.ts`.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * - `process.env`, `process['env']`, `globalThis.process.env`
 * - `Bun.env`, `Bun['env']`
 * - `import.meta.env`
 * - destructuring the environment out: `const { env } = process` / `Bun`
 *
 * It does not see an alias (`const p = process; p.env`). There is no baseline.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** Objects whose `env` member is the server environment. */
const ENV_HOLDERS: ReadonlySet<string> = new Set(['process', 'Bun'])

/** The static name of a member access's property, computed string keys included. */
const propertyName = (member: AnyNode): string | undefined => {
  const property = member['property'] as AnyNode | undefined
  if (property === undefined) return undefined
  if (member['computed'] !== true && property.type === 'Identifier') {
    return property['name'] as string
  }
  if (property.type === 'Literal' && typeof property['value'] === 'string') {
    return property['value']
  }
  return undefined
}

/** `process`, `Bun`, or `globalThis.process` / `globalThis.Bun`. */
const holderName = (object: AnyNode | null | undefined): string | undefined => {
  // `null`: a declarator with no initializer (`declare const x: T`) reaches here.
  if (object === undefined || object === null) return undefined
  if (object.type === 'Identifier') {
    const name = object['name'] as string
    return ENV_HOLDERS.has(name) ? name : undefined
  }
  if (object.type === 'MemberExpression') {
    const inner = object['object'] as AnyNode | undefined
    const name = propertyName(object)
    if (inner?.type === 'Identifier' && inner['name'] === 'globalThis' && name !== undefined) {
      return ENV_HOLDERS.has(name) ? name : undefined
    }
  }
  return undefined
}

/** The env access a member expression spells, e.g. `process.env`, or `undefined`. */
export const envAccessOf = (member: AnyNode): string | undefined => {
  if (propertyName(member) !== 'env') return undefined
  const object = member['object'] as AnyNode | undefined
  if (object?.type === 'MetaProperty') return 'import.meta.env'
  const holder = holderName(object)
  return holder === undefined ? undefined : `${holder}.env`
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Island (browser) code never reads the server environment (S4)',
    },
    schema: [],
    messages: {
      envInIsland:
        '`{{access}}` in island code either publishes a server value to every visitor or reads `undefined` in the browser. Pass what the island needs through `data-island-props` from the server (S4).',
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        const access = envAccessOf(node as unknown as AnyNode)
        if (access !== undefined)
          context.report({ node, messageId: 'envInIsland', data: { access } })
      },
      VariableDeclarator(node) {
        const declarator = node as unknown as AnyNode
        const id = declarator['id'] as AnyNode | undefined
        const holder = holderName(declarator['init'] as AnyNode | null | undefined)
        if (id?.type !== 'ObjectPattern' || holder === undefined) return
        const properties = (id['properties'] as readonly AnyNode[] | undefined) ?? []
        const takesEnv = properties.some(
          (property) =>
            property.type === 'Property' &&
            ((property['key'] as AnyNode | undefined)?.['name'] === 'env' ||
              (property['key'] as AnyNode | undefined)?.['value'] === 'env')
        )
        if (takesEnv) {
          context.report({ node, messageId: 'envInIsland', data: { access: `${holder}.env` } })
        }
      },
    }
  },
}

export default rule
