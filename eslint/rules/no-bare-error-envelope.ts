/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-bare-error-envelope`
 *
 * Pins standing rule **E5**: every route error reaches the client through the
 * canonical envelope, via `runEffect` or `toErrorResponse`. Never a bare
 * `c.json({ error })`.
 *
 * WHY THIS RULE EXISTS — one API, one error language
 * -----------------------------------------------------
 * The canonical Sovrium error envelope is `{ success, message, code, errors[] }`
 * — the shape `effectValidator` answers 400 with, and therefore the shape every
 * generated client and every spec already knows. A client cannot branch on a
 * snake_case slug in one route (`{ error: 'validation_failed' }`) and an English
 * sentence in another (`{ error: 'form not yet open' }`).
 *
 * The `message` key is the discriminator this rule uses, and it does real work rather
 * than being a proxy: `{ error: 'parent_missing', message }` and
 * `{ error: 'validation_failed', message, fieldErrors }` pass while
 * `{ error: 'invalid request' }` and `{ error: 'form not yet open' }` report. A slug
 * with a human-readable `message` beside it is a usable envelope; a slug alone forces
 * the client to string-match, which is what `sovrium/no-error-classification-by-prose`
 * exists to stop on the other side of the wire.
 *
 * The rule does NOT require `sanitizeError`, and could not: sanitisation is a
 * property of the value, not of the literal. What it requires is that the
 * literal is not the whole story — which is enough to route the site through
 * `toErrorResponse`, where sanitisation lives.
 *
 * WHAT IT MATCHES (purely syntactic — no type information)
 * -------------------------------------------------------
 * `<anything>.json({ … })` whose object literal has an `error` key and no
 * `message` key. Matching on the METHOD rather than on the receiver name is
 * deliberate: `c` is the convention but not a guarantee, and `.json({ error: …})`
 * has no other meaning in this tree.
 *
 * An object containing a SPREAD is NOT reported. `{ ...base, error }` may well
 * carry `message` through `base`, and a rule that guessed would report a correct
 * site with no fix available except a disable comment.
 *
 * EXEMPTIONS are per FILE, in config, never per call site — the two exempt files
 * are exempt wholesale and for spec reasons, so a line-level escape hatch would
 * only invite a third. They are pre-populated with:
 *
 *   - `connections/error-envelopes.ts` — the legacy connection-route envelope,
 *     pinned by regex at `specs/…/oauth2-flow.spec.ts:140`. Migrating the wire
 *     format is a spec change.
 *   - `ai/chat-error-handling.ts` — the AI-specific 502/503/504 shapes. The file
 *     produces no finding, so the entry is PRE-EMPTIVE: it documents a decision,
 *     and suppresses nothing.
 *
 * BASELINE: the existing sites are frozen in `eslint-suppressions.json` and
 * only shrink; a NEW bare envelope fails on the commit that introduces it.
 */

import type { Rule } from 'eslint'

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** Files exempt unless the config says otherwise. See the docblock. */
export const DEFAULT_EXEMPT_FILES: readonly string[] = [
  'src/presentation/api/connections/error-envelopes.ts',
  'src/presentation/api/agents/chat-error-handling.ts',
]

/** The static key of a property, or `undefined` when it is computed. */
export const staticKeyName = (property: AnyNode): string | undefined => {
  if (property.type !== 'Property') return undefined
  if (property['computed'] === true) return undefined
  const key = property['key'] as AnyNode | undefined
  if (!key) return undefined
  if (key.type === 'Identifier') return key['name'] as string | undefined
  if (key.type === 'Literal' && typeof key['value'] === 'string') return key['value']
  return undefined
}

/**
 * `bare` when the literal is an error envelope missing `message`, `ok` when it
 * is not an envelope or already carries one, and `unknown` when a spread makes
 * the question undecidable. Exported because the three-way answer — rather than
 * a boolean — is the rule's whole precision.
 */
export const classifyEnvelope = (object: AnyNode | undefined): 'bare' | 'ok' | 'unknown' => {
  if (!object || object.type !== 'ObjectExpression') return 'ok'
  const properties = (object['properties'] as readonly AnyNode[] | undefined) ?? []
  if (properties.some((p) => p.type === 'SpreadElement')) return 'unknown'
  const names = properties.map(staticKeyName)
  if (!names.includes('error')) return 'ok'
  return names.includes('message') ? 'ok' : 'bare'
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Pins invariant I10 and standing rule E5: a route error reaches the client through the canonical `{ success, message, code, errors[] }` envelope (`runEffect` / `toErrorResponse`), never a bare `c.json({ error })`.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/effect-conventions.md',
    },
    schema: [
      {
        type: 'object',
        properties: {
          exemptFiles: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Path suffixes exempt wholesale. Replaces the default list rather than adding to it, so the exemption set is readable in one place.',
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      bareEnvelope:
        'Bare error envelope: `{{keys}}` carries no `message`, so the client has a slug and ' +
        "nothing to show a human — and nothing to branch on but the slug's spelling. The " +
        'canonical Sovrium envelope is `{ success, message, code, errors[] }`, which is what ' +
        '`effectValidator` already answers 400 with; reach it through `toErrorResponse` ' +
        '(`@/presentation/api/runtime/run-effect`), which is also where `sanitizeError` runs. ' +
        'Standing rule E5, see docs/architecture/patterns/effect-conventions.md.',
    },
  },

  create(context) {
    const options = (context.options[0] ?? {}) as { readonly exemptFiles?: readonly string[] }
    const exemptFiles = options.exemptFiles ?? DEFAULT_EXEMPT_FILES
    const filename = context.filename.replaceAll('\\', '/')
    if (exemptFiles.some((suffix) => filename.endsWith(suffix))) return {}

    return {
      CallExpression(node) {
        const n = node as unknown as AnyNode
        const callee = n['callee'] as AnyNode | undefined
        if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return
        const property = callee['property'] as AnyNode | undefined
        if (property?.['name'] !== 'json') return

        const args = (n['arguments'] as readonly AnyNode[] | undefined) ?? []
        const first = args[0]
        if (classifyEnvelope(first) !== 'bare') return

        const keys = ((first?.['properties'] as readonly AnyNode[] | undefined) ?? [])
          .map(staticKeyName)
          .filter((k): k is string => k !== undefined)
          .join(', ')
        context.report({ node, messageId: 'bareEnvelope', data: { keys: `{ ${keys} }` } })
      },
    }
  },
}

export default rule
