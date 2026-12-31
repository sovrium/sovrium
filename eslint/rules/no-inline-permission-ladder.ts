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
 * Ban hand-rolling Sovrium's permission ladder.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * The ladder — `'all'` / `'authenticated'` / role array, plus the `'admin'`
 * override — has ONE evaluator, which also answers the question the ladder does
 * not itself answer: *what does an UNDECLARED permission mean?* A private copy is
 * a lint error, not a code-review catch. Call `evaluatePermission` from
 * `src/domain/models/app/auth/permission-evaluation.ts` and declare, by name,
 * which undeclared-permission default the site wants.
 *
 * WHY A CUSTOM RULE AND NOT `no-restricted-syntax`
 * ------------------------------------------------
 * Two reasons. First the mechanical one, identical to
 * `no-error-classification-by-prose`: `no-restricted-syntax` is a single rule
 * key and flat config is LAST-WRITE-WINS per file for a given key, so a sixth
 * block would silently drop the array-mutation guards several configs already
 * set. Second, and decisive here: the literals `'all'`, `'authenticated'` and
 * `'admin'` are ordinary English words that this codebase also uses for
 * `fieldExposure: 'all'`, an approval `mode: 'all'`, a component's
 * `visibility.when: 'authenticated'`, and a secret scope. A selector cannot
 * tell those apart from a permission gate; a rule that inspects the OTHER
 * operand can.
 *
 * WHAT IT CANNOT SEE
 * ------------------
 * Name-based, syntactic, no type information. It catches a comparison whose
 * other side READS as a permission or a role. It does NOT catch a ladder that
 * launders the value through a neutrally-named local first:
 *
 *   const p = table.permissions?.read
 *   const wanted = 'all'
 *   if (p === wanted) …            // invisible to this rule
 *
 * Nor does it catch a ladder expressed with `switch`, `.includes('admin')`, or
 * a lookup table. Do not read a green lint as "no hand-rolled ladder remains" —
 * the evaluator module, not this rule, is the primary artifact.
 *
 * KNOWN OVER-REACH, ACCEPTED
 * --------------------------
 * `role === 'admin'` also appears where the value is NOT a Sovrium RBAC role —
 * the Better Auth ORGANIZATION member role, and the MCP caller-role enum. Those
 * are reported too, and the fix there is the same one-liner (`isAdminRole`),
 * which is why the over-reach is accepted rather than carved out.
 */

/** The two permission-ladder rungs that are string literals. */
const LADDER_RUNGS = new Set(['all', 'authenticated'])

/** The built-in superuser role name, whose comparison IS the admin override. */
const ADMIN_ROLE = 'admin'

/**
 * Names whose value is a PERMISSION.
 *
 * Exact matches are the permission-carrying property names in `AppSchema`
 * (`permissions.read`, `access.require`, `bucket.permissions.signUpload`, …).
 * Measured against `src/`, this set reports every real ladder and none of the
 * unrelated `'all'` / `'authenticated'` literals in the tree.
 */
const PERMISSION_NAMES = new Set([
  'access',
  'comment',
  'create',
  'delete',
  'download',
  'grant',
  'perm',
  'perms',
  'permission',
  'permissions',
  'read',
  'require',
  'sign',
  'signupload',
  'trigger',
  'update',
  'upload',
  'write',
])

/** `readPermission`, `fieldPerm`, `viewReadPermission`, `tablePerm`, … */
const PERMISSION_DERIVED = /perm/i

/** `role`, `userRole`, `callerRole`, `actor.role`, `effectiveRole`, … */
const ROLE_DERIVED = /role/i

/**
 * The name a comparison operand READS as.
 *
 * Peels the wrappers that carry no naming information — optional chaining,
 * non-null assertions, parentheses, `as` casts — so that
 * `table.permissions?.read as string` still reports as `read`.
 */
const tailName = (node: Node | null | undefined): string | undefined => {
  if (!node) return undefined
  const anyNode = node as unknown as { type: string; [key: string]: unknown }

  if (anyNode.type === 'ChainExpression' || anyNode.type === 'TSNonNullExpression') {
    return tailName(anyNode['expression'] as Node)
  }
  if (anyNode.type === 'TSAsExpression' || anyNode.type === 'TSSatisfiesExpression') {
    return tailName(anyNode['expression'] as Node)
  }
  if (anyNode.type === 'Identifier') return anyNode['name'] as string
  if (anyNode.type === 'MemberExpression') {
    const property = anyNode['property'] as { type: string; name?: string; value?: unknown }
    if (property.type === 'Identifier') return property.name
    if (property.type === 'Literal' && typeof property.value === 'string') return property.value
    return undefined
  }
  return undefined
}

const isPermissionOperand = (node: Node | null | undefined): boolean => {
  const name = tailName(node)
  if (name === undefined) return false
  return PERMISSION_NAMES.has(name.toLowerCase()) || PERMISSION_DERIVED.test(name)
}

const isRoleOperand = (node: Node | null | undefined): boolean => {
  const name = tailName(node)
  return name !== undefined && ROLE_DERIVED.test(name)
}

/** The string value of a literal operand, if it is one. */
const literalString = (node: Node): string | undefined => {
  const anyNode = node as unknown as { type: string; value?: unknown }
  if (anyNode.type !== 'Literal') return undefined
  return typeof anyNode.value === 'string' ? anyNode.value : undefined
}

const LADDER_MESSAGE =
  "Do not hand-roll the permission ladder. Comparing against the '{{literal}}' rung here is the seventeen-copies problem that let five incompatible undeclared-permission defaults drift apart — three of them live authorization bugs. Call `evaluatePermission(permission, caller, { whenUndeclared, adminOverride })` from '@/domain/models/app/auth/permission-evaluation' and NAME the default this site wants. For the narrow one-rung questions use `isOpenToEveryone` / `requiresOnlyASession` / `classifyPermissionRung` from the same module."

const ADMIN_MESSAGE =
  "Do not write the admin override as a literal. `role === 'admin'` spells out a privilege decision the compiler cannot check and a rename silently breaks. Call `isAdminRole(role)` from '@/domain/models/app/auth/permission-evaluation' — it accepts `undefined`, so no guard is needed — or, if this is an override INSIDE a permission check, pass `adminOverride` to `evaluatePermission` instead."

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "Disallow inline permission-ladder comparisons ('all' / 'authenticated') and bare `role === 'admin'` admin-override literals outside the canonical evaluator.",
    },
    schema: [],
    messages: {
      inlineLadder: LADDER_MESSAGE,
      inlineAdminOverride: ADMIN_MESSAGE,
    },
  },
  create(context) {
    return {
      BinaryExpression(node): void {
        if (node.operator !== '===' && node.operator !== '!==') return

        const left = node.left as Node
        const right = node.right as Node
        const literal = literalString(left) ?? literalString(right)
        if (literal === undefined) return

        // The operand that is NOT the literal is the one whose name is read.
        const subject = literalString(left) === undefined ? left : right

        if (LADDER_RUNGS.has(literal) && isPermissionOperand(subject)) {
          context.report({
            node: node as never,
            messageId: 'inlineLadder',
            data: { literal },
          })
          return
        }

        if (literal === ADMIN_ROLE && isRoleOperand(subject)) {
          context.report({ node: node as never, messageId: 'inlineAdminOverride' })
        }
      },
    }
  },
}

export default rule
