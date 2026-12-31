/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/use-case-export-naming`
 *
 * An exported function or Effect program in `src/application/` is named in
 * camelCase — a verb: `listFavorites`, `getActivityById`, never `ListFavorites`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * In this codebase PascalCase already MEANS something — a class, a
 * `Context.Service` tag, a schema (`FooSchema`), a type — so `ListFavorites`
 * reads as a tag or a schema at every call site, and `grep` for "the program
 * that lists favourites" has to try two spellings. The convention is written
 * down in `docs/architecture/patterns/use-case-conventions.md`.
 *
 * WHAT IT MATCHES (purely syntactic)
 * ---------------------------------
 * An `export function X` or `export const X = <init>` whose name starts with
 * an upper-case letter, where `<init>` is a function or arrow expression, or a
 * call to `Effect.gen(…)` / `Effect.fn(…)` (with or without a span name — both
 * are programs), or whose binding is annotated `: Effect.Effect<…>` (an Effect
 * VALUE built some other way — `pipe(…)`, `Effect.map(…)` — is a program too).
 * Classes, schemas, tags, plain constants and types are not functions and are
 * never matched, so `export const FooSchema = Schema.Struct(…)` and
 * `export class Foo extends Context.Service…` stay legal.
 *
 * WHY NOT `@typescript-eslint/naming-convention`
 * --------------------------------------------
 * Its `variable` selector can only tell a function-valued `const` from any
 * other through the `types: ['function']` modifier, which needs type
 * information — and an `Effect.gen` program is not a function type at all.
 *
 * STATUS — ENFORCING
 * ------------------------------
 * The rule runs at `error` over `src/application/**` from
 * `eslint/infrastructure.config.ts`.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const PASCAL = /^[A-Z]/

const isEffectProgramCall = (node: AnyNode | undefined): boolean => {
  if (node?.type !== 'CallExpression') return false
  // `Effect.fn('span')(function* …)` is a call whose callee is itself a call.
  const callee = node['callee'] as AnyNode
  const head = callee.type === 'CallExpression' ? (callee['callee'] as AnyNode) : callee
  if (head.type !== 'MemberExpression') return false
  const object = head['object'] as AnyNode
  const property = head['property'] as AnyNode
  return (
    object.type === 'Identifier' &&
    object['name'] === 'Effect' &&
    property.type === 'Identifier' &&
    (property['name'] === 'gen' || property['name'] === 'fn')
  )
}

/** Whether a binding is annotated `Effect.Effect<…>` (or a bare imported `Effect<…>`). */
const isEffectAnnotated = (id: AnyNode): boolean => {
  const annotation = (id['typeAnnotation'] as AnyNode | undefined)?.['typeAnnotation'] as
    AnyNode | undefined
  if (annotation?.type !== 'TSTypeReference') return false
  const typeName = annotation['typeName'] as AnyNode
  if (typeName.type === 'Identifier') return typeName['name'] === 'Effect'
  if (typeName.type !== 'TSQualifiedName') return false
  const left = typeName['left'] as AnyNode
  const right = typeName['right'] as AnyNode
  return left.type === 'Identifier' && left['name'] === 'Effect' && right['name'] === 'Effect'
}

/** Whether an initializer makes the binding a function or a program. Exported for tests. */
export const isCallableInit = (init: AnyNode | undefined): boolean =>
  init?.type === 'ArrowFunctionExpression' ||
  init?.type === 'FunctionExpression' ||
  isEffectProgramCall(init)

const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Exported functions and Effect programs in `src/application/` are camelCase verbs',
    },
    schema: [],
    messages: {
      pascalExport:
        '`{{name}}` is a function or Effect program named like a class, tag or schema. Name it as a camelCase verb (`{{suggestion}}`) — see docs/architecture/patterns/use-case-conventions.md.',
    },
  },
  create(context) {
    const report = (node: Rule.Node, name: string): void => {
      context.report({
        node,
        messageId: 'pascalExport',
        data: { name, suggestion: `${name.charAt(0).toLowerCase()}${name.slice(1)}` },
      })
    }
    return {
      ExportNamedDeclaration(node) {
        const declaration = (node as unknown as AnyNode)['declaration'] as AnyNode | null
        if (declaration === null || declaration === undefined) return
        if (declaration.type === 'FunctionDeclaration') {
          const name = (declaration['id'] as AnyNode | null)?.['name'] as string | undefined
          if (name !== undefined && PASCAL.test(name)) report(node, name)
          return
        }
        if (declaration.type !== 'VariableDeclaration') return
        for (const declarator of (declaration['declarations'] as readonly AnyNode[]) ?? []) {
          const id = declarator['id'] as AnyNode
          if (id.type !== 'Identifier') continue
          const name = id['name'] as string
          if (
            PASCAL.test(name) &&
            (isCallableInit(declarator['init'] as AnyNode | undefined) || isEffectAnnotated(id))
          ) {
            report(node, name)
          }
        }
      },
    }
  },
}

export default rule
