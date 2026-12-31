/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Rule } from 'eslint'

/**
 * AST node view. Aliased off `Rule.Node` rather than importing from `estree`,
 * which is only a transitive dependency and fails Knip. Same reason as
 * `no-error-classification-by-prose.ts`.
 */
type Node = Rule.Node

/**
 * Ban reading the DATABASE DRIVER'S OWN VOCABULARY outside the one module that
 * owns it.
 *
 * THE LADDER IT REFUSES
 * ---------------------
 * A catch that walks `error.detail`, `error.constraint`, `error.cause?.detail`
 * and runs its own regexes over them to name the violated column, without the
 * total, dialect-aware `classifyDriverFailure`. A ladder recognising foreign keys
 * and nothing else turns a CHECK violation into a generic `DatabaseError` naming
 * only the table, and the caller is told "a submitted value is not allowed" with
 * no way to learn which value.
 *
 * Nothing structural stops the next write path from writing such a ladder.
 *
 * WHAT THIS RULE ACTUALLY FORBIDS — AND WHY IT IS NOT "MUST CALL THE CLASSIFIER"
 * -----------------------------------------------------------------------------
 * The tempting formulation is "a catch block constructing `DatabaseError`
 * without calling `classifyDriverFailure`". It fails on both counts:
 *
 *   - It has a trivial defeat. Call the classifier once, ignore the result, and
 *     resume the hand-rolled ladder underneath — the exact hybrid this codebase
 *     already contains (see `seed-write-failure.ts`, allowlisted deliberately).
 *   - It is noisy in the wrong direction. `new DatabaseError(msg, error)` as a
 *     plain wrap is CORRECT and common: `wrapDatabaseError` exists precisely to
 *     do it, and read paths have no business classifying anything.
 *
 * So the rule inverts the test. It does not ask whether the classifier was
 * called; it asks whether the file SPEAKS THE DRIVER'S LANGUAGE. Two vocabularies
 * are unmistakably the driver's own and have no other use in this codebase:
 *
 *   1. properties only a database driver sets — `constraint`, `errno`, `sqlstate`
 *   2. literals only a database driver produces — `PostgresError`, `SQLiteError`,
 *      `SQLITE_CONSTRAINT_*`, and five-character SQLSTATEs like `23505` / `42P01`
 *
 * A hand-rolled ladder cannot be written without at least one of them, because
 * they ARE the raw material — which makes the class loud rather than merely
 * discouraged. Correct code reaches the same facts through the classifier's
 * typed `DriverFailure`, and so never names them.
 *
 * DELIBERATE OMISSIONS — measured, not overlooked
 * ----------------------------------------------
 * `detail`, `code` and `message` are NOT in the property set even though the
 * classifier reads all three, and even though the original ladder read `detail`.
 * Each is overwhelmingly used for something else here: `CustomEvent.detail` in
 * the islands, `failure.detail` in CLI output, `<entity>.detail.queried` in the
 * audit-log action catalogue, and `code` for HTTP/currency/country codes
 * throughout. Including them cost dozens of false positives and bought nothing —
 * the original ladder read `constraint` too, so it is caught either way. A rule
 * that must be silenced with per-file disables teaches people to silence it.
 *
 * SQLSTATE literals are additionally gated on the compared operand looking like
 * a result code (`errno`, `code`, `sqlstate`, or an error-ish name). A bare
 * `/^\d{2}[\dA-Z]{3}$/` also matches a French postcode, and `zip === '75001'`
 * is not a driver classification.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * Syntactic, no type information, no dataflow — same class of blind spot as its
 * sibling rule. A vocabulary laundered through an indirection first
 * (`const DRIVER_NAME = 'SQLiteError'` in another module, or a property name
 * assembled at runtime) is invisible to it. Green lint is therefore evidence
 * that no OBVIOUS ladder was reintroduced, not proof that none exists. The
 * classifier's own totality — `satisfies Record<DatabaseDialect, …>` — remains
 * the primary artifact; this rule only keeps callers pointed at it.
 *
 * Pattern: docs/architecture/patterns/total-dispatch-and-error-classification.md
 */

/**
 * Properties that ONLY a database driver populates.
 *
 * Kept deliberately small — see the omissions note above. `constraint` is the
 * PostgreSQL constraint name, `errno` is where `bun:sql` puts the SQLSTATE (and
 * `bun:sqlite` its result code), `sqlstate` is the spelling other drivers use.
 */
const DRIVER_ONLY_PROPERTIES = new Set(['constraint', 'errno', 'sqlstate'])

/** Driver error class names, compared as strings rather than with `instanceof`. */
const DRIVER_ERROR_CLASS_NAMES = new Set(['PostgresError', 'SQLiteError'])

/** SQLite extended result codes: `SQLITE_CONSTRAINT_UNIQUE`, `SQLITE_MISMATCH`. */
const SQLITE_RESULT_CODE = /^SQLITE_[A-Z_]*$/

/** A SQLSTATE is five characters: two digits then three alphanumerics. */
const SQLSTATE = /^\d{2}[\dA-Z]{3}$/

/**
 * Operand names that make a five-character literal a RESULT CODE rather than a
 * postcode.
 *
 * Split into exact and substring halves for a measured reason: a plain
 * `/code/i` substring test also matches `zipCode`, `postCode`, `countryCode`
 * and `statusCode`, so `payload.zipCode === '75001'` was reported as a driver
 * classification. `code` is therefore matched EXACTLY, while `errno` and
 * `sqlstate` — which have no innocent homonyms — stay substring so the real
 * `pgErrno` local in `drizzle-store.ts` is still caught. Same exact/substring
 * split, and for the same reason, as `no-error-classification-by-prose.ts`.
 */
const RESULT_CODE_EXACT = new Set([
  'code',
  'errno',
  'sqlstate',
  'e',
  'err',
  'error',
  'cause',
  'failure',
  'exception',
])
const RESULT_CODE_DERIVED = /(errno|sqlstate|error|cause|exception|failure)/i

const isResultCodeName = (name: string): boolean =>
  RESULT_CODE_EXACT.has(name) || RESULT_CODE_DERIVED.test(name)

/** A string literal's value, or `undefined` if the node is not one. */
const stringValueOf = (node: Node | null | undefined): string | undefined =>
  node?.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined

/** Driver vocabulary that is unmistakable on its own, in any position. */
const isUnmistakableDriverLiteral = (node: Node | null | undefined): boolean => {
  const value = stringValueOf(node)
  return (
    value !== undefined && (DRIVER_ERROR_CLASS_NAMES.has(value) || SQLITE_RESULT_CODE.test(value))
  )
}

/** `errno`, `pgErrno`, `error.code` — something that could hold a result code. */
const isResultCodeOperand = (node: Node | null | undefined): boolean => {
  if (!node) return false
  if (node.type === 'Identifier') return isResultCodeName(node.name)
  if (node.type === 'MemberExpression' && node.property.type === 'Identifier') {
    return isResultCodeName(node.property.name) || isResultCodeOperand(node.object as Node)
  }
  if (node.type === 'ChainExpression') return isResultCodeOperand(node.expression as Node)
  if (node.type === 'TSNonNullExpression' || node.type === 'TSAsExpression') {
    return isResultCodeOperand((node as unknown as { expression: Node }).expression)
  }
  return false
}

/** The name a member expression reads, whether dotted or a string subscript. */
const readPropertyName = (node: {
  readonly computed: boolean
  readonly property: Node
}): string | undefined =>
  node.computed
    ? stringValueOf(node.property)
    : node.property.type === 'Identifier'
      ? node.property.name
      : undefined

const MESSAGE =
  "Do not read the database driver's own vocabulary here. `{{token}}` is raw driver detail, and hand-rolling a ladder over it is how a CHECK violation came to surface as a generic `DatabaseError` naming only the table: the ladder recognised foreign keys and silently dropped every other constraint class, on both dialects. Classify through the single total, dialect-aware seam instead — `classifyDriverFailure` / `findConstraintViolation` / `findConstraintFieldName` in src/domain/errors/driver-failure.ts, or the `wrapWriteStatementError` catch factory — and branch on the typed `DriverFailure` it returns. Pattern: docs/architecture/patterns/total-dispatch-and-error-classification.md"

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow hand-rolled database-driver error classification: reading driver-only error properties or matching driver result codes outside the shared classifier.',
    },
    schema: [],
    messages: { handRolledDriverClassification: MESSAGE },
  },
  create(context) {
    const report = (node: Node, token: string): void => {
      context.report({
        node: node as never,
        messageId: 'handRolledDriverClassification',
        data: { token },
      })
    }

    /** Flag a literal that is driver vocabulary, given its comparison partner. */
    const checkLiteralAgainst = (literal: Node, partner: Node | null | undefined): void => {
      if (isUnmistakableDriverLiteral(literal)) {
        report(literal, String(stringValueOf(literal)))
        return
      }
      const value = stringValueOf(literal)
      if (value !== undefined && SQLSTATE.test(value) && isResultCodeOperand(partner)) {
        report(literal, value)
      }
    }

    return {
      // `error.constraint`, `node?.errno`, `err['sqlstate']`
      MemberExpression(node): void {
        const name = readPropertyName(node as never)
        if (name !== undefined && DRIVER_ONLY_PROPERTIES.has(name)) report(node as Node, name)
      },

      // `const { constraint, errno } = error`
      ObjectPattern(node): void {
        for (const property of node.properties) {
          if (property.type !== 'Property') continue
          const name =
            property.key.type === 'Identifier'
              ? property.key.name
              : stringValueOf(property.key as Node)
          if (name !== undefined && DRIVER_ONLY_PROPERTIES.has(name)) {
            report(property as Node, name)
          }
        }
      },

      // `err.name === 'PostgresError'`, `pgErrno === '42P01'`,
      // and `error instanceof SQLiteError`.
      BinaryExpression(node): void {
        if (node.operator === 'instanceof') {
          const { right } = node
          if (right.type === 'Identifier' && DRIVER_ERROR_CLASS_NAMES.has(right.name)) {
            report(node as Node, right.name)
          }
          return
        }
        if (node.operator !== '===' && node.operator !== '!==') return
        checkLiteralAgainst(node.left as Node, node.right as Node)
        checkLiteralAgainst(node.right as Node, node.left as Node)
      },

      // `code.startsWith('SQLITE_')`, `message.includes('SQLITE_CONSTRAINT')`
      CallExpression(node): void {
        const { callee } = node
        if (callee.type !== 'MemberExpression') return
        if (callee.property.type !== 'Identifier') return
        if (!['startsWith', 'includes', 'endsWith'].includes(callee.property.name)) return
        const [argument] = node.arguments
        if (argument) checkLiteralAgainst(argument as Node, callee.object as Node)
      },

      // `switch (err.code) { case 'SQLITE_CONSTRAINT_UNIQUE': … }`
      SwitchCase(node): void {
        if (node.test) checkLiteralAgainst(node.test as Node, node.parent?.discriminant as Node)
      },
    }
  },
}

export default rule
