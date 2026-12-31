/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-direct-record-repository-write`
 *
 * The second half of the single write road (DEC-396). `sovrium/no-raw-record-write-import`
 * keeps the raw write PROGRAMS behind the record orchestrations; this rule
 * keeps the layer BELOW them shut. A use-case that takes the `TableRepository`
 * or `BatchRepository` service and calls one of its write methods skips the
 * programs (permission checks, field validation, the change announcement) AND
 * the orchestrations (webhooks, record automations) in one line.
 *
 * WHAT IT REPORTS (syntactic — no type information)
 * ------------------------------------------------
 * A write method — `createRecord`, `updateRecord`, `deleteRecord`,
 * `permanentlyDeleteRecord`, `restoreRecord` on `TableRepository`;
 * `batchCreate`, `batchUpdate`, `batchDelete`, `batchRestore`, `upsert` on
 * `BatchRepository` — reached through a value the file obtained from the
 * service tag:
 *
 * - `const repo = yield* TableRepository` … `repo.createRecord(...)`
 * - `(yield* BatchRepository).batchCreate(...)`
 * - `const { createRecord } = yield* TableRepository`
 * - a parameter typed `TableRepository['Service']` / `BatchRepository['Service']`
 *   … `repo.updateRecord(...)`
 *
 * Read methods (`listRecords`, `getRecord`, …) are never reported, and a
 * write-named method on anything else (`ctx.updateRecord.mutateAsync` in an
 * island, an automation's `record.upsert` action label) is never tracked, so
 * it is silent.
 *
 * Exempt: the three modules that define the raw write programs (they ARE the
 * layer above the repository), and the repository implementations under
 * `src/infrastructure/database/repositories/`. Scope (`files`) lives in
 * `eslint/record-writes.config.ts`.
 *
 * KNOWN GAPS
 * ----------
 * - Tracking is by NAME within a file, not by scope: a binding that shadows a
 *   tracked name with an unrelated object would be reported (none exists), and
 *   a service passed through an untyped or differently-typed parameter is not
 *   followed.
 * - `TableRepository.use((r) => r.createRecord(...))`, `Effect.flatMap(TableRepository, …)`
 *   and a service obtained through a Layer or a custom accessor are not
 *   followed. None exist; a type-aware rule would close them at the cost of
 *   the type-checked lint pass this config does not run.
 */

import type { Rule } from 'eslint'

/** Service tag → its write methods. */
export const WRITE_METHODS: Readonly<Record<string, ReadonlySet<string>>> = {
  TableRepository: new Set([
    'createRecord',
    'updateRecord',
    'deleteRecord',
    'permanentlyDeleteRecord',
    'restoreRecord',
  ]),
  BatchRepository: new Set(['batchCreate', 'batchUpdate', 'batchDelete', 'batchRestore', 'upsert']),
}

/** The modules exempt from the rule: the raw programs' homes and the implementations. */
export const isExemptFile = (filename: string): boolean => {
  const path = filename.replaceAll('\\', '/')
  return (
    /(?:^|\/)src\/application\/use-cases\/tables\/(?:write-record-programs|record-lifecycle-programs|batch-operations)\.ts$/.test(
      path
    ) || /(?:^|\/)src\/infrastructure\/database\/repositories\//.test(path)
  )
}

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The tag name when `node` is `yield* TableRepository` / `yield* BatchRepository`. */
const tagOfYield = (node: AnyNode | null | undefined): string | undefined => {
  if (node?.type !== 'YieldExpression' || node['delegate'] !== true) return undefined
  const argument = node['argument'] as AnyNode | null | undefined
  if (argument?.type !== 'Identifier') return undefined
  const name = argument['name'] as string
  return name in WRITE_METHODS ? name : undefined
}

/** The tag name when a type annotation is `TableRepository['Service']`. */
const tagOfAnnotation = (annotation: AnyNode | null | undefined): string | undefined => {
  const type = (
    annotation?.type === 'TSTypeAnnotation' ? annotation['typeAnnotation'] : annotation
  ) as AnyNode | undefined
  if (type?.type !== 'TSIndexedAccessType') return undefined
  const object = type['objectType'] as AnyNode
  const index = type['indexType'] as AnyNode
  if (object.type !== 'TSTypeReference') return undefined
  const typeName = object['typeName'] as AnyNode
  if (typeName.type !== 'Identifier') return undefined
  const literal = index.type === 'TSLiteralType' ? (index['literal'] as AnyNode) : undefined
  if (literal?.['value'] !== 'Service') return undefined
  const name = typeName['name'] as string
  return name in WRITE_METHODS ? name : undefined
}

const propertyName = (member: AnyNode): string | undefined => {
  const property = member['property'] as AnyNode
  if (member['computed'] !== true && property.type === 'Identifier') {
    return property['name'] as string
  }
  return property.type === 'Literal' && typeof property['value'] === 'string'
    ? property['value']
    : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow calling the table and batch repository write methods outside the raw write programs, so every write goes through the record orchestrations.',
      recommended: true,
    },
    schema: [],
    messages: {
      directWrite:
        "Calls `{{tag}}.{{method}}` directly. Write through the record orchestrations (`record-*-orchestration.ts`, or the `*WithSideEffects` roads in `record-write-roads.ts`) so webhooks and record automations fire. A repository write persists the row and nothing else: it skips the write program's permission and field checks, sends no webhook and starts no automation, and nothing says so.",
    },
  },

  create(context) {
    if (isExemptFile(context.filename)) return {}
    /** Local name → the service tag it holds. */
    const bound = new Map<string, string>()

    const report = (node: unknown, tag: string, method: string): void => {
      context.report({ node: node as never, messageId: 'directWrite', data: { tag, method } })
    }

    const bindParams = (fn: AnyNode): void => {
      for (const param of fn['params'] as readonly AnyNode[]) {
        const target = param.type === 'AssignmentPattern' ? (param['left'] as AnyNode) : param
        if (target.type !== 'Identifier') continue
        const tag = tagOfAnnotation(target['typeAnnotation'] as AnyNode | undefined)
        if (tag !== undefined) bound.set(target['name'] as string, tag)
      }
    }

    return {
      FunctionDeclaration: (node) => bindParams(node as unknown as AnyNode),
      FunctionExpression: (node) => bindParams(node as unknown as AnyNode),
      ArrowFunctionExpression: (node) => bindParams(node as unknown as AnyNode),

      VariableDeclarator(node) {
        const tag = tagOfYield(node.init as unknown as AnyNode)
        const id = node.id as unknown as AnyNode
        const annotated =
          id.type === 'Identifier'
            ? tagOfAnnotation(id['typeAnnotation'] as AnyNode | undefined)
            : undefined
        if (id.type === 'Identifier' && (tag ?? annotated) !== undefined) {
          bound.set(id['name'] as string, (tag ?? annotated) as string)
          return
        }
        if (tag === undefined || id.type !== 'ObjectPattern') return
        for (const property of id['properties'] as readonly AnyNode[]) {
          if (property.type !== 'Property') continue
          const key = property['key'] as AnyNode
          const name =
            key.type === 'Identifier' && property['computed'] !== true
              ? (key['name'] as string)
              : typeof key['value'] === 'string'
                ? key['value']
                : undefined
          if (name !== undefined && WRITE_METHODS[tag]?.has(name) === true) {
            report(property, tag, name)
          }
        }
      },

      MemberExpression(node) {
        const member = node as unknown as AnyNode
        const object = member['object'] as AnyNode
        const tag =
          object.type === 'Identifier' ? bound.get(object['name'] as string) : tagOfYield(object)
        if (tag === undefined) return
        const method = propertyName(member)
        if (method !== undefined && WRITE_METHODS[tag]?.has(method) === true) {
          report(node, tag, method)
        }
      },
    }
  },
}

export default rule
