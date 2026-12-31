/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/island-write-through-runtime`
 *
 * Every record write a page sends goes through the write runtime
 * (`islands/runtime/apply-write.ts`: `beginWrite` then `settle`, or the
 * `updateRecord` / `sendPart` / `undoDelete` built on them), so it carries a
 * mutation id and the page applies its receipt through `applyWrite` only
 * (`.claude/rules/data-loading.md` DL5.3, standing rule L3). A bare write is
 * invisible to it: nothing changes on the page until someone reloads, its own
 * change event reads as someone else's, and a refusal leaves nothing to undo.
 *
 * WHAT IT REPORTS (three paths, one messageId each)
 * -------------------------------------------------
 * - `fetchWrite`: a call of the global `fetch` (bare, `window.`, `globalThis.`,
 *   `self.`) whose method is a write and whose ADDRESS is the records API
 *   (`/api/tables/<t>/records`, `/records/<id>`, the batch and bulk routes, and
 *   every `/records/<id>/<sub>` route but the three that write no record:
 *   `comments`, `read`, `shares`; nor is `/records/import/check` or
 *   `/records/import/columns` one, a read sent as a `POST` because it carries
 *   what it asks about, answered with no receipt, while `/records/import`
 *   itself is), unless its `headers` are PROVABLY a write
 *   handle's: `<handle>.headers`, a spread of one, a required (no default)
 *   parameter the caller must supply, or a `const` built from one of those.
 *   The method is read from an object-literal init (as `no-island-read-fetch`
 *   reads it) or, for a request helper (`jsonInit('PATCH', …)`), from a write
 *   verb literal among the helper's arguments; such an init's headers cannot be
 *   proven, so it is reported.
 * - `clientWrite`: the records RPC client (`….records[…].$post/$patch/$put/
 *   $delete(`) called with no second argument, which is the only place a write's
 *   headers can ride.
 * - `hookWrite`: `.mutate(` / `.mutateAsync(` on a record mutation hook's value
 *   (a `const` bound to `useUpdateRecord(…)` / `useDeleteRecord(…)` in the file,
 *   or a value named `updateRecord` / `deleteRecord`, as `SubmitContext` carries
 *   it) whose argument is not an object literal naming `headers`.
 *
 * The address is evaluated from the call's own text and the file's `const`s:
 * a string or template literal, `+`, a `const` it names, and a call of a
 * function declared in the file whose body is one returned expression
 * (`invokeUrl(…)`). A parameter, an import or anything else is a placeholder.
 *
 * WHAT IT CANNOT SEE: an address built in another module or passed in as a
 * parameter (an author-configured action's url), a write sent through a helper
 * it does not know (any client but the records RPC client, a hook but the two),
 * and whether a provable handle's write is then settled. Those are the
 * runtime's own tests' and the review's.
 *
 * THE ONE PERMANENT EXCEPTION is the unload flush: a `keepalive: true` record
 * write in a file the config names under `unloadFlush`. A page being torn down
 * never sees the answer, so there is nothing to settle and no runtime to load.
 * A `keepalive` write anywhere else is reported like any other.
 *
 * WHERE: every non-test island file but the write runtime's own modules
 * (`runtime/apply-write*.ts`). NOT the whole `runtime/` directory:
 * `record-button-core.tsx` and `ai-proposal-review.ts` live there and are checked.
 */

import { classifyInit, isGlobalFetch } from './no-island-read-fetch'
import type { Rule, Scope } from 'eslint'

/** A node read structurally (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly parent?: AnyNode; readonly [key: string]: unknown }

const DEPTH = 6
const WRITE_VERBS = new Set(['POST', 'PATCH', 'PUT', 'DELETE'])
const CLIENT_WRITES = new Set(['$post', '$patch', '$put', '$delete'])
const HOOKS = new Set(['useUpdateRecord', 'useDeleteRecord'])
const HOOK_VALUES = new Set(['updateRecord', 'deleteRecord'])

/** `/records/<id>/<sub>` routes that write no record: a comment, a read mark, a share link. */
export const NOT_RECORD_WRITES: ReadonlySet<string> = new Set(['comments', 'read', 'shares'])

const RECORDS = /\/api\/tables\/[^/?]+\/records(?:\/([^/?]+)(?:\/([^/?]+))?)?(?:[/?]|$)/

/**
 * What is asked before an import: which field each column of the file is, and
 * what the import WOULD do. Neither writes anything (`isImportCheck`,
 * `src/domain/models/app/tables/import-check-service.ts`). The whole address,
 * so neither `/records/import` nor `/records/<id>/check` passes.
 */
const IMPORT_CHECK = /\/api\/tables\/[^/?]+\/records\/import\/(?:check|columns)\/?(?:\?|$)/

/** Whether an evaluated address is a record write route of the records API. */
export const isRecordWriteAddress = (text: string): boolean => {
  if (IMPORT_CHECK.test(text)) return false
  const match = RECORDS.exec(text)
  if (match === null) return false
  return match[2] === undefined || !NOT_RECORD_WRITES.has(match[2])
}

const nameOf = (node: AnyNode | undefined): string | undefined =>
  node?.type === 'Identifier' ? (node['name'] as string) : undefined

const memberName = (node: AnyNode): string | undefined =>
  node.type === 'MemberExpression' && node['computed'] !== true
    ? nameOf(node['property'] as AnyNode)
    : undefined

const keyName = (property: AnyNode): string | undefined => {
  if (property.type !== 'Property' || property['computed'] === true) return undefined
  const key = property['key'] as AnyNode
  if (key.type === 'Identifier') return key['name'] as string
  return key.type === 'Literal' && typeof key['value'] === 'string' ? key['value'] : undefined
}

const propertyOf = (object: AnyNode, name: string): AnyNode | undefined =>
  (object['properties'] as readonly AnyNode[]).find((property) => keyName(property) === name)

const hasSpread = (object: AnyNode): boolean =>
  (object['properties'] as readonly AnyNode[]).some((property) => property.type === 'SpreadElement')

const unwrap = (node: AnyNode): AnyNode =>
  ['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type)
    ? unwrap(node['expression'] as AnyNode)
    : node

export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'An island sends a record write through the write runtime (beginWrite / settle), never a bare request',
    },
    schema: [
      {
        type: 'object',
        properties: { unloadFlush: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      fetchWrite:
        'A record write sent without a write handle carries no mutation id and its receipt is never ' +
        'applied: the page stays stale and a refusal has nothing to put back. Start it with ' +
        "`beginWrite` (`islands/runtime/apply-write.ts`, loaded with `await import(...)`), send the handle's " +
        '`headers`, and `settle` its answer; for one field, `updateRecord(table, id, values)` (DL5.3).',
      clientWrite:
        'This records-client write sends no options, so it can carry no write headers. Pass the ' +
        "write handle's `headers` from `beginWrite` (`islands/runtime/apply-write.ts`) and settle the answer (DL5.3).",
      hookWrite:
        "This record mutation is sent without the write handle's `headers`, so the page never applies " +
        'its receipt. Start the write with `beginWrite` and pass `headers: write.headers`, as ' +
        '`hooks/use-field-persistence.ts` does (DL5.3).',
    },
  },
  create(context) {
    const options = (context.options[0] ?? {}) as { readonly unloadFlush?: readonly string[] }
    const filename = context.filename.split('\\').join('/')
    const flushAllowed = (options.unloadFlush ?? []).some(
      (path) => filename === path || filename.endsWith(`/${path}`)
    )

    const variableOf = (node: AnyNode): Scope.Variable | undefined => {
      const name = nameOf(node)
      if (name === undefined) return undefined
      // eslint-disable-next-line functional/no-let -- walking the scope chain outward
      let scope: Scope.Scope | null = context.sourceCode.getScope(node as never)
      while (scope !== null) {
        const found = scope.set.get(name)
        if (found !== undefined) return found
        scope = scope.upper
      }
      return undefined
    }

    /** The initialiser of a `const` the identifier names, else undefined. */
    const constInit = (node: AnyNode): AnyNode | undefined => {
      const def = variableOf(node)?.defs[0]
      if (def?.type !== 'Variable') return undefined
      const declaration = def.parent as unknown as AnyNode | undefined
      if (declaration?.['kind'] !== 'const') return undefined
      return (def.node as unknown as AnyNode)['init'] as AnyNode | undefined
    }

    /** The one expression a function declared in this file returns, else undefined. */
    const returnedBy = (callee: AnyNode): AnyNode | undefined => {
      const def = variableOf(callee)?.defs[0]
      const fn =
        def?.type === 'FunctionName'
          ? (def.node as unknown as AnyNode)
          : def?.type === 'Variable'
            ? constInit(callee)
            : undefined
      if (fn === undefined) return undefined
      const body = fn['body'] as AnyNode | undefined
      if (body === undefined) return undefined
      if (body.type !== 'BlockStatement') return body
      const statements = body['body'] as readonly AnyNode[]
      const only = statements.length === 1 ? statements[0] : undefined
      return only?.type === 'ReturnStatement' ? (only['argument'] as AnyNode) : undefined
    }

    const textOf = (raw: AnyNode | undefined, depth: number): string | undefined => {
      if (raw === undefined || depth > DEPTH) return undefined
      const node = unwrap(raw)
      if (node.type === 'Literal')
        return typeof node['value'] === 'string' ? node['value'] : undefined
      if (node.type === 'TemplateLiteral') {
        const quasis = node['quasis'] as readonly AnyNode[]
        const expressions = node['expressions'] as readonly AnyNode[]
        return quasis
          .map((quasi, index) => {
            const cooked = (quasi['value'] as { cooked?: string }).cooked ?? ''
            const expression = expressions[index]
            return expression === undefined
              ? cooked
              : cooked + (textOf(expression, depth + 1) ?? '*')
          })
          .join('')
      }
      if (node.type === 'BinaryExpression' && node['operator'] === '+') {
        const left = textOf(node['left'] as AnyNode, depth + 1)
        const right = textOf(node['right'] as AnyNode, depth + 1)
        return left === undefined && right === undefined
          ? undefined
          : (left ?? '*') + (right ?? '*')
      }
      if (node.type === 'Identifier') return textOf(constInit(node), depth + 1)
      if (node.type === 'CallExpression' && nameOf(node['callee'] as AnyNode) !== undefined) {
        return textOf(returnedBy(node['callee'] as AnyNode), depth + 1)
      }
      return undefined
    }

    const methodOf = (raw: AnyNode | undefined, depth: number): 'read' | 'write' | 'unknown' => {
      if (raw === undefined) return 'read'
      const init = unwrap(raw)
      if (init.type === 'ObjectExpression') return classifyInit(init)
      if (init.type === 'Identifier' && depth < DEPTH) {
        const value = constInit(init)
        return value === undefined ? 'unknown' : methodOf(value, depth + 1)
      }
      if (init.type === 'CallExpression') {
        const verbs = (init['arguments'] as readonly AnyNode[]).filter(
          (argument) =>
            argument.type === 'Literal' &&
            typeof argument['value'] === 'string' &&
            WRITE_VERBS.has(argument['value'].toUpperCase())
        )
        return verbs.length > 0 ? 'write' : 'unknown'
      }
      return 'unknown'
    }

    const requiredParameter = (node: AnyNode): boolean => {
      const def = variableOf(node)?.defs[0]
      if (def?.type !== 'Parameter') return false
      const name = def.name as unknown as AnyNode
      return name['optional'] !== true && name.parent?.type !== 'AssignmentPattern'
    }

    /** Whether a `headers` value is provably a write handle's. */
    const provesHeaders = (raw: AnyNode | undefined, depth: number): boolean => {
      if (raw === undefined || depth > DEPTH) return false
      const node = unwrap(raw)
      if (memberName(node) === 'headers') return true
      if (node.type === 'Identifier') {
        return requiredParameter(node) || provesHeaders(constInit(node), depth + 1)
      }
      if (node.type !== 'ObjectExpression') return false
      return (node['properties'] as readonly AnyNode[]).some(
        (property) =>
          property.type === 'SpreadElement' &&
          provesHeaders(property['argument'] as AnyNode, depth + 1)
      )
    }

    const initObject = (raw: AnyNode | undefined): AnyNode | undefined => {
      if (raw === undefined) return undefined
      const init = unwrap(raw)
      if (init.type === 'ObjectExpression') return init
      return init.type === 'Identifier' ? initObject(constInit(init)) : undefined
    }

    const isUnloadFlush = (init: AnyNode | undefined): boolean => {
      const keepalive = init === undefined ? undefined : propertyOf(init, 'keepalive')
      const value = keepalive?.['value'] as AnyNode | undefined
      return value?.type === 'Literal' && value['value'] === true
    }

    const checkFetch = (node: Rule.Node, call: AnyNode): void => {
      const [address, init] = call['arguments'] as readonly AnyNode[]
      if (methodOf(init, 0) !== 'write') return
      const text = textOf(address, 0)
      if (text === undefined || !isRecordWriteAddress(text)) return
      const object = initObject(init)
      if (
        object !== undefined &&
        provesHeaders(propertyOf(object, 'headers')?.['value'] as AnyNode, 0)
      ) {
        return
      }
      if (flushAllowed && isUnloadFlush(object)) return
      context.report({ node, messageId: 'fetchWrite' })
    }

    const chainNamesRecords = (raw: AnyNode): boolean => {
      // eslint-disable-next-line functional/no-let -- walking the member chain inward
      let node: AnyNode | undefined = raw
      while (node?.type === 'MemberExpression') {
        if (memberName(node) === 'records') return true
        node = node['object'] as AnyNode
      }
      return false
    }

    const isHookValue = (receiver: AnyNode): boolean => {
      const name = memberName(receiver) ?? nameOf(receiver)
      if (name !== undefined && HOOK_VALUES.has(name)) return true
      if (receiver.type !== 'Identifier') return false
      const init = constInit(receiver)
      return init?.type === 'CallExpression' && HOOKS.has(nameOf(init['callee'] as AnyNode) ?? '')
    }

    const carriesHeaders = (argument: AnyNode | undefined): boolean =>
      argument?.type === 'ObjectExpression' &&
      (propertyOf(argument, 'headers') !== undefined || hasSpread(argument))

    return {
      CallExpression(node) {
        const call = node as unknown as AnyNode
        const callee = call['callee'] as AnyNode
        if (isGlobalFetch(callee)) return checkFetch(node, call)
        const member = memberName(callee)
        if (member === undefined) return
        const args = call['arguments'] as readonly AnyNode[]
        if (CLIENT_WRITES.has(member) && chainNamesRecords(callee['object'] as AnyNode)) {
          if (args.length < 2) context.report({ node, messageId: 'clientWrite' })
          return
        }
        if (
          (member === 'mutate' || member === 'mutateAsync') &&
          isHookValue(callee['object'] as AnyNode)
        ) {
          if (!carriesHeaders(args[0])) context.report({ node, messageId: 'hookWrite' })
        }
      },
    }
  },
} satisfies Rule.RuleModule
