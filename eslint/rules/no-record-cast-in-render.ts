/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-record-cast-in-render`
 *
 * A config-driven renderer takes its DECODED config as props, never a bag
 * (`docs/architecture/claude-md/coding-standards.md` § Decoded config props).
 * The schema has already decoded every option by the time a page renders, so
 * the type of each one is known; `x as Record<string, unknown>` throws that
 * type away and reads keys by string, which is how an option renamed in the
 * schema keeps rendering its old key in silence, and how a value the schema
 * would have refused reaches HTML.
 *
 * WHAT IT REPORTS: an `as` (or `<T>x`) assertion to `Record<string, unknown>`
 * or `Readonly<Record<string, unknown>>`, one report per assertion.
 *
 * WHERE: every non-test file under `src/presentation/render/`. The remaining
 * sites are frozen in `eslint-suppressions.json`; each is typed with the
 * decoded schema type (`Schema.Schema.Type<typeof X>`) and the baseline only
 * shrinks.
 *
 * WHAT IT DOES NOT SEE: `as Record<string, any>`, a named alias of the record
 * type, and an annotation (`const x: Record<string, unknown> = …`), which is
 * a declaration rather than a cast.
 */

import type { Rule } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const typeName = (node: AnyNode): string | undefined => {
  if (node.type !== 'TSTypeReference') return undefined
  const name = node['typeName'] as AnyNode
  return name.type === 'Identifier' ? (name['name'] as string) : undefined
}

const typeArguments = (node: AnyNode): readonly AnyNode[] => {
  const args = (node['typeArguments'] ?? node['typeParameters']) as AnyNode | undefined
  return (args?.['params'] as readonly AnyNode[] | undefined) ?? []
}

/** `Record<string, unknown>`, possibly under one `Readonly<…>`. */
export const isRecordBag = (node: AnyNode): boolean => {
  const name = typeName(node)
  const args = typeArguments(node)
  if (name === 'Readonly' && args.length === 1 && args[0] !== undefined) {
    return isRecordBag(args[0])
  }
  return (
    name === 'Record' &&
    args.length === 2 &&
    args[0]?.type === 'TSStringKeyword' &&
    args[1]?.type === 'TSUnknownKeyword'
  )
}

const DOC = 'docs/architecture/claude-md/coding-standards.md § Decoded config props'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A renderer reads its decoded config by type, never through a Record<string, unknown> cast',
    },
    schema: [],
    messages: {
      recordCast:
        '`as Record<string, unknown>` throws away the decoded config type and reads keys by ' +
        'string, so a renamed option renders its old key in silence. Type the value with the ' +
        `decoded schema type (\`Schema.Schema.Type<typeof X>\`) or narrow it with a guard (${DOC}).`,
    },
  },
  create(context) {
    const check = (node: Rule.Node): void => {
      const annotation = (node as unknown as AnyNode)['typeAnnotation'] as AnyNode
      if (isRecordBag(annotation)) context.report({ node, messageId: 'recordCast' })
    }
    return { TSAsExpression: check, TSTypeAssertion: check } as Rule.RuleListener
  },
}

export default rule
