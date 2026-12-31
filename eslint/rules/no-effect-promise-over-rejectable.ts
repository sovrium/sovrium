/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-effect-promise-over-rejectable`
 *
 * Pins standing rule **E2**: anything that can reject goes through
 * `Effect.tryPromise` with a typed `catch`. `Effect.promise` is for provably
 * total thunks, and says so at the call site.
 *
 * WHY THIS RULE EXISTS — a `never` that is not true
 * ------------------------------------------------
 * `Effect.promise(() => f())` declares the error channel `never`. When `f` can
 * reject, that declaration is false and the rejection becomes a **defect**: it
 * bypasses every `catchTag` the caller wrote, is invisible to the type checker,
 * and surfaces as an unhandled fiber failure rather than as the domain error
 * someone designed.
 *
 * For example, a wrapped call that throws `BetterAuthUsersTableRequired`
 * (`ensureAuthPrerequisites` in
 * `src/infrastructure/database/schema/schema-migration-steps.ts`), a domain error
 * a caller can handle, becomes a defect while the signature keeps promising
 * `never`. `tsc` cannot see this: it is not a cast, it is a combinator choice.
 *
 * The rule does not try to tell a total thunk from a rejectable one — no
 * syntactic rule can. It requires the AUTHOR to say which, once, at the site.
 *
 * WHAT MAKES A SITE LEGITIMATE (either is enough)
 * ----------------------------------------------
 *   1. The thunk's callee is declared IN THE SAME FILE with a `@total` JSDoc
 *      tag. This is the durable form: the claim lives on the function, so every
 *      call site inherits it and a later edit that makes the function rejectable
 *      has one obvious place to remove it from.
 *
 *          /** @total — reads an in-memory map; cannot reject. *\/
 *          const currentEpoch = async (): Promise<number> => epoch
 *          ...
 *          Effect.promise(() => currentEpoch())
 *
 *   2. A `// effect-promise: total -- <reason>` line directly above the call (or
 *      above the statement that contains it). This is the form for a callee that
 *      is imported, anonymous, or a platform API. The reason is REQUIRED: a bare
 *      marker is reported under its own message, because "someone typed the
 *      magic words" is not evidence and an unexplained exemption is the thing
 *      this rule exists to stop accumulating.
 *
 * Everything else is reported, including shapes that happen to be total but say
 * nothing — `Effect.promise(() => Promise.resolve(x))` included. That is
 * deliberate: the rule's product is the written claim, not the absence of a
 * rejection. Adding a built-in allowlist of "known total" APIs would make the
 * common case silent again and move the judgement back out of the diff.
 *
 * PURELY SYNTACTIC — no type information, by design. A type-aware version could
 * ask whether the returned promise's rejection is reachable, and TypeScript
 * cannot answer that: rejection is not in the type. `@effect/tsgo` has no rule
 * for it either.
 *
 * BASELINE. Every existing site is frozen in `eslint-suppressions.json`, so the
 * backlog only shrinks while a NEW `Effect.promise` fails on the commit that
 * introduces it. Prune with `bun run lint:prune-suppressions`.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The marker that exempts a single call site. */
const MARKER = 'effect-promise:'

/**
 * Parse an exemption comment.
 *
 * Returns `undefined` when the comment is not a marker at all, `'no-reason'`
 * when it is a marker with nothing after `--`, and `'ok'` when it carries a
 * reason. Exported for direct unit testing: the reason requirement is the part
 * of this rule most likely to be quietly dropped, and asserting it through
 * `linter.verify` alone would not pin the parsing.
 */
export const classifyExemptionComment = (text: string): 'ok' | 'no-reason' | undefined => {
  const trimmed = text.trim()
  if (!trimmed.startsWith(MARKER)) return undefined
  const rest = trimmed.slice(MARKER.length).trim()
  if (!rest.startsWith('total')) return undefined
  const afterTotal = rest.slice('total'.length).trim()
  if (!afterTotal.startsWith('--')) return 'no-reason'
  return afterTotal.slice(2).trim().length > 0 ? 'ok' : 'no-reason'
}

/** True when a JSDoc block claims the function it documents is total. */
export const declaresTotal = (commentValue: string): boolean =>
  /(^|\s)@total(\s|$)/.test(commentValue)

/** `Effect.promise` — the member expression this rule is about. */
const isEffectPromiseCallee = (callee: AnyNode | undefined): boolean => {
  if (!callee || callee.type !== 'MemberExpression') return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  if (!object || !property) return false
  if (callee['computed'] === true) return false
  return object['name'] === 'Effect' && property['name'] === 'promise'
}

/**
 * The NAME the thunk ultimately calls, when there is exactly one obvious
 * candidate: `() => f(x)`, `async () => await f(x)`, `() => { return f(x) }`,
 * `() => o.m(x)` (the property name), and the bare `Effect.promise(f)` form.
 *
 * Returns `undefined` for anything more complicated, which then has to use the
 * comment form. Guessing through a multi-statement body would let a `@total` tag
 * on one call silently vouch for a rejectable neighbour.
 */
export const calleeNameOfThunk = (arg: AnyNode | undefined): string | undefined => {
  if (!arg) return undefined
  if (arg.type === 'Identifier') return arg['name'] as string | undefined
  if (arg.type !== 'ArrowFunctionExpression' && arg.type !== 'FunctionExpression') {
    return undefined
  }
  const body = arg['body'] as AnyNode | undefined
  if (!body) return undefined

  const unwrap = (node: AnyNode | undefined): AnyNode | undefined => {
    if (!node) return undefined
    if (node.type === 'AwaitExpression') return unwrap(node['argument'] as AnyNode | undefined)
    if (node.type === 'TSNonNullExpression' || node.type === 'TSAsExpression') {
      return unwrap(node['expression'] as AnyNode | undefined)
    }
    return node
  }

  const expression =
    body.type === 'BlockStatement'
      ? (() => {
          const statements = (body['body'] as readonly AnyNode[] | undefined) ?? []
          const returns = statements.filter((s) => s.type === 'ReturnStatement')
          // Exactly one return, and nothing else that could reject beside it.
          if (statements.length !== 1 || returns.length !== 1) return undefined
          return unwrap(returns[0]?.['argument'] as AnyNode | undefined)
        })()
      : unwrap(body)

  if (!expression || expression.type !== 'CallExpression') return undefined
  const callee = expression['callee'] as AnyNode | undefined
  if (!callee) return undefined
  if (callee.type === 'Identifier') return callee['name'] as string | undefined
  if (callee.type === 'MemberExpression' && callee['computed'] !== true) {
    const property = callee['property'] as AnyNode | undefined
    return property?.['name'] as string | undefined
  }
  return undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pins invariant I7 and standing rule E2: `Effect.promise` is only for a thunk declared total — by a `@total` JSDoc tag on its callee or by an `// effect-promise: total -- <reason>` line. Anything that can reject goes through `Effect.tryPromise` with a typed `catch`.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/effect-conventions.md',
    },
    schema: [],
    messages: {
      unprovenTotal:
        '`Effect.promise` declares the error channel `never`. If the thunk can reject, that ' +
        'declaration is false and the rejection becomes a DEFECT: it bypasses every `catchTag` ' +
        'the caller wrote and never appears in a signature (the schema auth-prerequisites step, ' +
        'now `ensureAuthPrerequisites`, once turned a re-exported, handleable ' +
        '`BetterAuthUsersTableRequired` into one). Either convert to ' +
        '`Effect.tryPromise({ try, catch })` with a typed error, or declare the thunk total — ' +
        "put `@total` in the callee's JSDoc, or write " +
        '`// effect-promise: total -- <reason>` directly above this call. See ' +
        'docs/architecture/patterns/effect-conventions.md (E2).',
      markerWithoutReason:
        'An `effect-promise: total` marker with no reason exempts this call while explaining ' +
        'nothing. Write `// effect-promise: total -- <why this thunk cannot reject>`; the ' +
        'reason is the whole product of the exemption, and one that nobody can review is how ' +
        'the 17 false `never` channels accumulated in the first place.',
    },
  },

  create(context) {
    const sourceCode = context.sourceCode

    /** Names declared in this file whose JSDoc carries `@total`. */
    const totalNames = new Set<string>()

    const recordIfTotal = (node: AnyNode, name: unknown): void => {
      if (typeof name !== 'string') return
      const comments = sourceCode.getCommentsBefore(node as never)
      if (comments.some((c) => c.type === 'Block' && declaresTotal(c.value))) {
        totalNames.add(name)
      }
    }

    /**
     * Marker verdicts indexed by the line the comment ENDS on. Built from the
     * comment list rather than from `getCommentsBefore`, because token
     * attachment does not do what a reader expects here: for
     * `const p = Effect.promise(...)` the comment attaches to the
     * `VariableDeclaration`, and asking the `CallExpression` for its preceding
     * comments finds the `=` token and nothing else. A line index is what the
     * author is actually looking at.
     */
    const markerByEndLine = new Map<number, 'ok' | 'no-reason'>()
    for (const comment of sourceCode.getAllComments()) {
      const verdict = classifyExemptionComment(comment.value)
      const line = comment.loc?.end.line
      if (verdict === undefined || line === undefined) continue
      // `ok` wins over `no-reason` if two markers somehow share a line.
      if (verdict === 'ok' || !markerByEndLine.has(line)) markerByEndLine.set(line, verdict)
    }

    /**
     * A node whose start line an author would write a comment above: the call
     * itself, or the statement containing it. Deliberately the INNERMOST such
     * ancestor and no further — a marker above an enclosing function would
     * otherwise exempt every `Effect.promise` in its body.
     */
    const isStatementLike = (node: AnyNode): boolean =>
      node.type.endsWith('Statement') ||
      node.type === 'VariableDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportDefaultDeclaration' ||
      node.type === 'PropertyDefinition' ||
      node.type === 'Property'

    /** True when an exemption comment sits directly above `node`. */
    const exemptionAbove = (
      node: AnyNode,
      ancestors: readonly AnyNode[]
    ): 'ok' | 'no-reason' | undefined => {
      const statement = [...ancestors].reverse().find(isStatementLike)
      const anchors = [node, ...(statement ? [statement] : [])]
        .map(
          (n) => (n['loc'] as { readonly start: { readonly line: number } } | undefined)?.start.line
        )
        .filter((l): l is number => typeof l === 'number')
      const verdicts = anchors
        .map((line) => markerByEndLine.get(line - 1))
        .filter((v): v is 'ok' | 'no-reason' => v !== undefined)
      if (verdicts.includes('ok')) return 'ok'
      return verdicts.includes('no-reason') ? 'no-reason' : undefined
    }

    return {
      // Collect `@total` declarations wherever they appear. A helper may be
      // declared BELOW its call site (hoisted function declarations, and const
      // arrows in a module whose exports are ordered for readability), so the
      // decision cannot be made during descent — the report is deferred to
      // `Program:exit`.
      FunctionDeclaration(node) {
        const n = node as unknown as AnyNode
        recordIfTotal(n, (n['id'] as AnyNode | undefined)?.['name'])
      },
      VariableDeclarator(node) {
        const n = node as unknown as AnyNode
        const name = (n['id'] as AnyNode | undefined)?.['name']
        // JSDoc on a `const` sits above the DECLARATION, not the declarator.
        const parent = (n['parent'] as AnyNode | undefined) ?? n
        recordIfTotal(parent, name)
        recordIfTotal(n, name)
      },
      'Property, MethodDefinition, PropertyDefinition, TSDeclareFunction'(node) {
        const n = node as unknown as AnyNode
        recordIfTotal(n, (n['key'] as AnyNode | undefined)?.['name'])
      },

      'Program:exit'(program) {
        const pending: { node: AnyNode; ancestors: readonly AnyNode[] }[] = []

        const walk = (node: AnyNode, ancestors: readonly AnyNode[]): void => {
          if (node.type === 'CallExpression' && isEffectPromiseCallee(node['callee'] as AnyNode)) {
            pending.push({ node, ancestors })
          }
          const keys = sourceCode.visitorKeys[node.type] ?? []
          for (const key of keys) {
            const value = node[key]
            const children = Array.isArray(value) ? value : [value]
            for (const child of children) {
              if (child && typeof (child as AnyNode).type === 'string') {
                walk(child as AnyNode, [...ancestors, node])
              }
            }
          }
        }
        walk(program as unknown as AnyNode, [])

        for (const { node, ancestors } of pending) {
          const verdict = exemptionAbove(node, ancestors)
          if (verdict === 'ok') continue
          if (verdict === 'no-reason') {
            context.report({ node: node as never, messageId: 'markerWithoutReason' })
            continue
          }
          const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
          const name = calleeNameOfThunk(args[0])
          if (name !== undefined && totalNames.has(name)) continue
          context.report({ node: node as never, messageId: 'unprovenTotal' })
        }
      },
    }
  },
}

export default rule
