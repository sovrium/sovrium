/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-local-html-escaper`
 *
 * One HTML escaper, in `src/domain/kernel/sanitize/`. A function anywhere else
 * that maps `&` and `<` to their entities is a private copy of it.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * Escaping is right only when every template escapes the same characters, so
 * there is one helper and a reader never has to ask which copy a template uses.
 * This is the HTML twin of `sovrium/no-partial-escape`.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ---------------------------------
 * A function (declaration, expression or arrow) — or, outside any function, a
 * variable declaration such as an escape-map object — whose own text holds BOTH
 * the string literal `'&amp;'` and the string literal `'&lt;'` (template
 * literals without interpolation count). Those two are the minimal escaper. A
 * literal is attributed to its INNERMOST function, so a module with an escaper
 * inside a renderer reports the escaper, not the renderer.
 *
 * Not matched: an UNESCAPER (`'&amp;'` as a pattern turned back into `&`) is
 * the same two literals, and is reported too — a decoder that disagrees with
 * the encoder is the same class of drift.
 *
 * ALLOWANCES — by file AND name, each with its reason
 * ---------------------------------------------------
 * Some local entity mappers are deliberate: an XML escaper (`&apos;`, a
 * different grammar), React's attribute codec (`&#x27;`, which must match React
 * byte for byte), and the DECODERS, which have no canonical twin in
 * `kernel/sanitize/`. Each is listed in the rule's `allow` option as
 * `{ file, name, reason }` — the repo-relative file, the reported function or
 * variable name, and why it stays. An allowance names ONE owner, so a second
 * escaper added to an allowed file still reports. An allowance whose file holds
 * no escaper of that name reports as stale, so the list cannot outlive its
 * code. The canonical module (`src/domain/kernel/sanitize/**`) is out of scope
 * by path, in the config block.
 *
 * An escaper inside a generated browser-script STRING (the Claude Design canvas
 * app) is ordinary text to the parser and is not matched at all.
 *
 * ENFORCING in `eslint/security.config.ts`, with no baseline. The canonical
 * helpers are `escapeHtmlText`, `escapeHtmlDoubleQuotedAttribute` and
 * `escapeHtmlAttribute` in `domain/kernel/sanitize/html-escaping.ts`.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-partial-escape`). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The two entity literals every escaper carries. */
export const ESCAPER_ENTITIES: readonly string[] = ['&amp;', '&lt;']

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
])

/** One deliberate local escaper: the file, the reported owner's name, and why it stays. */
export interface EscaperAllowance {
  readonly file: string
  readonly name: string
  readonly reason: string
}

/** The name an owner is known by: its function id, or the variable it initialises. */
const nameOf = (owner: AnyNode, parent: AnyNode | undefined): string | undefined => {
  const id = owner['id'] as AnyNode | null | undefined
  if (id?.type === 'Identifier') return id['name'] as string
  if (owner.type === 'VariableDeclaration') {
    const first = (owner['declarations'] as readonly AnyNode[] | undefined)?.[0]
    const declared = first?.['id'] as AnyNode | undefined
    return declared?.type === 'Identifier' ? (declared['name'] as string) : undefined
  }
  const declared = parent?.type === 'VariableDeclarator' ? (parent['id'] as AnyNode) : undefined
  return declared?.type === 'Identifier' ? (declared['name'] as string) : undefined
}

export const toRepoPath = (filename: string, cwd: string): string => {
  const normal = filename.replaceAll('\\', '/')
  const root = `${cwd.replaceAll('\\', '/').replace(/\/$/, '')}/`
  return normal.startsWith(root) ? normal.slice(root.length) : normal
}

const entityOf = (node: AnyNode): string | undefined => {
  if (node.type === 'Literal' && typeof node['value'] === 'string') {
    return ESCAPER_ENTITIES.find((entity) => entity === node['value'])
  }
  if (node.type === 'TemplateLiteral') {
    const quasis = (node['quasis'] as readonly AnyNode[] | undefined) ?? []
    const expressions = (node['expressions'] as readonly unknown[] | undefined) ?? []
    const cooked = (quasis[0]?.['value'] as { readonly cooked?: string } | undefined)?.cooked
    return expressions.length === 0
      ? ESCAPER_ENTITIES.find((entity) => entity === cooked)
      : undefined
  }
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'One HTML escaper, in `src/domain/kernel/sanitize/`; a local `&`/`<` entity mapper is a private copy that drifts',
    },
    schema: [
      {
        type: 'object',
        properties: {
          allow: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                file: { type: 'string', minLength: 1 },
                name: { type: 'string', minLength: 1 },
                reason: { type: 'string', minLength: 20 },
              },
              required: ['file', 'name', 'reason'],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      localEscaper:
        'This maps `&` and `<` to HTML entities — a private copy of the canonical escaper, and the copies disagree on which characters they escape. Import the escaper from `@/domain/kernel/sanitize/` instead.',
      staleAllowance:
        'The `allow` entry for `{{name}}` in this file matches no local escaper — the code it excused is gone, so delete the entry from `eslint/security.config.ts`.',
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { readonly allow?: readonly EscaperAllowance[] }
    const file = toRepoPath(context.filename, context.cwd)
    const allowed = new Set(
      (options.allow ?? []).filter((entry) => entry.file === file).map((entry) => entry.name)
    )
    const found = new Map<AnyNode, Set<string>>()
    const names = new Map<AnyNode, string | undefined>()
    const ownerOf = (node: Rule.Node): AnyNode | undefined => {
      const ancestors = context.sourceCode.getAncestors(node) as unknown as readonly AnyNode[]
      const fnIndex = ancestors.findLastIndex((ancestor) => FUNCTION_TYPES.has(ancestor.type))
      const index =
        fnIndex !== -1
          ? fnIndex
          : ancestors.findLastIndex((ancestor) => ancestor.type === 'VariableDeclaration')
      if (index === -1) return undefined
      const owner = ancestors[index] as AnyNode
      if (!names.has(owner)) names.set(owner, nameOf(owner, ancestors[index - 1]))
      return owner
    }
    const record = (node: Rule.Node): void => {
      const entity = entityOf(node as unknown as AnyNode)
      if (entity === undefined) return
      const owner = ownerOf(node)
      if (owner === undefined) return
      found.set(owner, new Set([...(found.get(owner) ?? []), entity]))
    }
    return {
      Literal: record,
      TemplateLiteral: record,
      'Program:exit'(program) {
        const excused = new Set<string>()
        for (const [owner, entities] of found) {
          if (!ESCAPER_ENTITIES.every((entity) => entities.has(entity))) continue
          const name = names.get(owner)
          if (name !== undefined && allowed.has(name)) {
            excused.add(name)
            continue
          }
          context.report({ node: owner as unknown as Rule.Node, messageId: 'localEscaper' })
        }
        for (const name of allowed) {
          if (!excused.has(name)) {
            context.report({ node: program, messageId: 'staleAllowance', data: { name } })
          }
        }
      },
    }
  },
}

export default rule
