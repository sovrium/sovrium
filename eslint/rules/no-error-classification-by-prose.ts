/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Rule } from 'eslint'

/**
 * AST node view.
 *
 * Aliased off `Rule.Node` rather than importing `Node` from `estree` directly:
 * `estree` is only present transitively (it is not in `package.json`), and Knip
 * fails the quality gate on the unlisted dependency. `eslint` is a declared
 * devDependency and re-exports the same node union.
 */
type Node = Rule.Node

/**
 * Ban classifying an error by the PROSE it carries.
 *
 * An HTTP status is a contract; `error.message` is a human-readable string that
 * no test pins and any refactor may reword. Deriving one from the other is the
 * defect this rule exists to prevent — see
 * `docs/architecture/patterns/total-dispatch-and-error-classification.md`.
 *
 * WHY A CUSTOM RULE AND NOT `no-restricted-syntax`
 * ------------------------------------------------
 * `no-restricted-syntax` is a single rule key, and ESLint flat config is
 * LAST-WRITE-WINS per file for a given key. Four configs already set it
 * (typescript, react, infrastructure, ui-components), and `ui-components.config.ts`
 * already hand-copies the seven array-mutation guards for exactly that reason —
 * see its note at the top of the palette-token block. Adding a fifth block for
 * `src/presentation/**` would silently drop those guards there, or force a THIRD
 * copy of them. A distinct rule key composes additively and clobbers nothing.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * This is a SYNTACTIC rule with no type information and no dataflow. It catches
 * the direct shapes (`error.message.includes(…)`, `String(error).includes(…)`,
 * `err.name === 'Foo'`). It does NOT catch prose matching that launders the text
 * through a local or a helper first, e.g.
 *
 *   const { message } = extractErrorDetails(error)   // rule sees a plain string
 *   if (AUTH_KEYWORDS.some((k) => message.includes(k))) …
 *
 * Two real call sites in this repo do exactly that (`isAuthorizationError` via
 * `extractErrorDetails`, and `isNotFoundError` via a `.toLowerCase()` local).
 * That blind spot is the reason the pattern doc — not this rule — is the primary
 * artifact. Do not read a green lint as "no prose classification remains".
 */

/** Property names on an error whose value is prose, never a discriminant. */
const PROSE_PROPERTIES = new Set(['message', 'name'])

/** String-search methods that turn prose into a branch. */
const SEARCH_METHODS = new Set([
  'includes',
  'startsWith',
  'endsWith',
  'indexOf',
  'lastIndexOf',
  'search',
  'match',
  'matchAll',
])

/**
 * Identifiers whose value is an error, or text derived from one.
 *
 * Deliberately name-based: without type information this is the only available
 * signal. Bare `message` is EXCLUDED — chat messages, form messages and commit
 * messages are all legitimately searched as prose, and including it produced
 * more noise than signal when measured against `src/presentation`.
 */
const ERROR_IDENTIFIER = /^(e|err|error|cause|thrown|reason|failure|exception)$/i
const ERROR_DERIVED = /(error|cause|thrown|exception)/i

const isErrorish = (node: Node | null | undefined): boolean => {
  if (!node) return false
  if (node.type === 'Identifier') {
    return ERROR_IDENTIFIER.test(node.name) || ERROR_DERIVED.test(node.name)
  }
  // `this.cause`, `result.error`, `programResult.left` -> check the property.
  if (node.type === 'MemberExpression' && node.property.type === 'Identifier') {
    return ERROR_IDENTIFIER.test(node.property.name) || ERROR_DERIVED.test(node.property.name)
  }
  return false
}

/** `String(error)` / `error.toString()` — a stringified error is still prose. */
const isErrorStringification = (node: Node): boolean => {
  if (node.type !== 'CallExpression') return false
  const { callee } = node
  if (callee.type === 'Identifier' && callee.name === 'String') {
    return isErrorish(node.arguments[0] as Node | undefined)
  }
  if (
    callee.type === 'MemberExpression' &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'toString'
  ) {
    return isErrorish(callee.object as Node)
  }
  return false
}

/** `error.message` / `error.name` — prose read straight off an error. */
const isErrorProseAccess = (node: Node): boolean =>
  node.type === 'MemberExpression' &&
  node.property.type === 'Identifier' &&
  PROSE_PROPERTIES.has(node.property.name) &&
  isErrorish(node.object as Node)

/**
 * A local holding error text: `errorMessage`, `errorString`, `causeMessage`.
 *
 * Recovers the one-hop laundering that destructuring introduces — the shape
 * `const errorMessage = error instanceof Error ? error.message : ''` is the
 * house idiom, and without this the rule would miss the very branches that
 * caused the failure. Requires BOTH an error-ish stem and a text-ish suffix so
 * that plain `message` (chat, form, commit) is not swept in.
 */
const ERROR_TEXT_LOCAL = /^(?=.*(error|cause|exception|thrown))(?=.*(message|string|text|msg)).*$/i

const isErrorTextLocal = (node: Node): boolean =>
  node.type === 'Identifier' && ERROR_TEXT_LOCAL.test(node.name)

/** Any expression whose value is prose that came from an error. */
const isErrorProse = (node: Node | null | undefined): boolean =>
  !!node && (isErrorProseAccess(node) || isErrorStringification(node) || isErrorTextLocal(node))

const MESSAGE =
  'Do not classify an error by its prose. `message`/`name`/`String(error)` are human-readable text that no test pins and any reword silently changes — deriving an HTTP status from them is how infrastructure faults came to answer 404. Branch on a discriminant instead: a `_tag`, a typed class, or a driver result code (see `classifyDriverFailure` in src/domain/errors/driver-failure.ts). Pattern: docs/architecture/patterns/total-dispatch-and-error-classification.md'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow deriving control flow (especially HTTP status) from an error message, name, or stringification.',
    },
    schema: [],
    messages: { proseClassification: MESSAGE },
  },
  create(context) {
    const report = (node: Node): void => {
      context.report({ node: node as never, messageId: 'proseClassification' })
    }

    return {
      // `error.message.includes('not found')`, `String(error).indexOf(…)`
      CallExpression(node): void {
        const callee = node.callee
        if (callee.type !== 'MemberExpression') return
        if (callee.property.type !== 'Identifier') return

        // `<errorProse>.includes(…)`
        if (SEARCH_METHODS.has(callee.property.name) && isErrorProse(callee.object as Node)) {
          report(node as Node)
          return
        }

        // `/re/.test(<errorProse>)` and `/re/.exec(<errorProse>)`
        if (
          (callee.property.name === 'test' || callee.property.name === 'exec') &&
          (callee.object.type === 'Literal' || callee.object.type === 'NewExpression') &&
          isErrorProse(node.arguments[0] as Node | undefined)
        ) {
          report(node as Node)
        }
      },

      // `error.name === 'ForbiddenError'` — a class name is still prose: it is
      // not checked by the compiler and survives a rename as a silent no-op.
      BinaryExpression(node): void {
        if (node.operator !== '===' && node.operator !== '!==') return
        const compared = [node.left, node.right] as Node[]
        const touchesProse = compared.some((side) => isErrorProse(side))
        const againstLiteral = compared.some(
          (side) => side.type === 'Literal' && typeof side.value === 'string'
        )
        if (touchesProse && againstLiteral) report(node as Node)
      },

      // `switch (error.name) { case 'ForbiddenError': … }`
      SwitchStatement(node): void {
        if (isErrorProse(node.discriminant as Node)) report(node.discriminant as Node)
      },
    }
  },
}

export default rule
