/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-raw-argv-read`
 *
 * A CLI command reads its flags through `defineFlags` / `parseFlags`
 * (`src/cli/runtime/flag-schema.ts`), never by searching the raw argument
 * vector.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Each verb has one flag schema. A raw read (`argv.includes('--force')`,
 * `argv[argv.indexOf('--out') + 1]`) is invisible to everything that schema
 * feeds: the help text, the unknown-flag refusal, the `--flag=value` spelling,
 * and the rule that a value flag never swallows the next flag. The schema is
 * the single place a flag exists; this rule keeps the count at zero.
 *
 * WHY A RULE AND NOT A `no-restricted-syntax` SELECTOR
 * ----------------------------------------------------
 * `no-restricted-syntax` is one key, last-write-wins across flat-config
 * objects, and several configs already declare it for overlapping globs. A
 * selector added for `src/cli/**` would silently replace, or be replaced by,
 * the others on the files where both apply.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * A call to `includes`, `indexOf`, `lastIndexOf` or `findIndex` on `argv`,
 * `args`, `rawArgs`, `process.argv` or `Bun.argv`. It does not see an alias
 * (`const a = argv; a.includes(…)`), and it does not object to indexing,
 * slicing or iterating the vector: positional arguments are not flags.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The argument-vector names a CLI file reaches for. */
const VECTOR_NAMES: ReadonlySet<string> = new Set(['argv', 'args', 'rawArgs'])

/** The searches that turn a vector into a flag read. */
const SEARCHES: ReadonlySet<string> = new Set(['includes', 'indexOf', 'lastIndexOf', 'findIndex'])

const identifierName = (node: AnyNode | undefined): string | undefined =>
  node?.type === 'Identifier' ? (node['name'] as string) : undefined

/** `argv`, `process.argv`, `Bun.argv` — the vector's spelling, or `undefined`. */
export const vectorSpelling = (object: AnyNode | undefined): string | undefined => {
  const name = identifierName(object)
  if (name !== undefined) return VECTOR_NAMES.has(name) ? name : undefined
  if (object?.type !== 'MemberExpression' || object['computed'] === true) return undefined
  const holder = identifierName(object['object'] as AnyNode | undefined)
  const property = identifierName(object['property'] as AnyNode | undefined)
  return (holder === 'process' || holder === 'Bun') && property === 'argv'
    ? `${holder}.argv`
    : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'CLI commands read flags through the flag schema, never the raw argv',
    },
    schema: [],
    messages: {
      rawArgvRead:
        "`{{vector}}.{{method}}(…)` reads a flag behind the flag schema's back. Declare it with `defineFlags` and read it with `parseFlags` (src/cli/runtime/flag-schema.ts), so help, the unknown-flag refusal and `--flag=value` all see it.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = (node as unknown as AnyNode)['callee'] as AnyNode | undefined
        if (callee?.type !== 'MemberExpression' || callee['computed'] === true) return
        const method = identifierName(callee['property'] as AnyNode | undefined)
        if (method === undefined || !SEARCHES.has(method)) return
        const vector = vectorSpelling(callee['object'] as AnyNode | undefined)
        if (vector !== undefined) {
          context.report({ node, messageId: 'rawArgvRead', data: { vector, method } })
        }
      },
    }
  },
}

export default rule
