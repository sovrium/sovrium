/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-declarations-in-barrel`
 *
 * An `index.ts` re-exports and does nothing else.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A declaration inside a file named `index.ts` cannot be found by name. Every
 * other file in this repository is named after what it holds, so
 * `rg 'export const fooSchema'` finds it in one hop; a schema declared in a
 * barrel is findable only by someone who already guessed which directory it
 * belongs to.
 *
 * A barrel that declares cannot be moved. A directory rename has to re-point
 * every importer of a name nobody can locate, so the directory stops being
 * movable.
 *
 * WHAT IT MATCHES
 * ---------------
 * Every top-level statement of the Program that is not an `import`, not an
 * `export … from` re-export (named or `*`), and not a comment. The predicate
 * is {@link isBarrelPassThrough} in `eslint/layout-policy.ts`, which is the
 * SAME function `Layout Drift`'s `barrel-declares` row calls — the two gates
 * adapt their own parsers to one shape rather than each carrying a list.
 *
 * Consequences worth stating, because each looks like a false positive the
 * first time:
 *
 *   - `export { x }` with no `from` is refused. It reads like a re-export and
 *     is not one: the binding must be imported or declared first, so either the
 *     declaration is in the file (the violation) or the import is (in which
 *     case `export { x } from './x'` is shorter AND findable).
 *   - `export default …` is refused. A default export of an expression is a
 *     declaration with no name at all.
 *   - A bare expression statement is refused. Side effects in a barrel run on
 *     every importer of anything in the directory.
 *   - A type-only re-export (`export type { X } from './x'`) is ALLOWED: it
 *     carries a source, so it is a pass-through like any other.
 *
 * WHAT IT DOES NOT DO
 * -------------------
 * It says nothing about how LONG a barrel is — that is `max-lines` at 60 from
 * `CEILINGS` — and nothing about WHICH files a manifest re-exports, which is
 * `Layout Drift`'s `manifest-reexports-logic` row for
 * `src/domain/models/app/**`. Three rules, three questions; a barrel can fail
 * one and pass the others.
 *
 * WHY NOT `no-restricted-syntax`
 * ------------------------------
 * That rule is `'off'` for `scripts/**` (`eslint/scripts.config.ts`) and for
 * `specs/**` (`eslint/testing.config.ts`), and flat config is last-write-wins
 * per rule key rather than merging — so a selector declared for barrels would
 * be silently inert over one of the two trees this rule governs, and adding it
 * to an existing block would delete whatever that block already restricts. A
 * distinct rule key composes instead of racing.
 *
 * THE BASELINE
 * ------------
 * The existing violations are frozen in `eslint-suppressions.json`, so a NEW
 * declaration in a barrel fails on the commit that introduces it while the
 * backlog only shrinks. A frozen entry that goes clean is pruned by
 * `bun run lint:prune-suppressions`.
 */

import { PINNED, isBarrelPassThrough } from '../layout-policy'
import type { Rule } from 'eslint'

/**
 * The composition roots that are SPELLED `index.ts` and are not barrels.
 *
 * `src/index.ts` is the Live composition root and `src/cli/index.ts` is the
 * argv entry point; the module system chose those names, not this law. Derived
 * from `PINNED` rather than typed out, so a pin added or moved in
 * `eslint/layout-policy.ts` cannot leave this list behind — which is exactly
 * how a hand-copied exemption comes to exempt a file that no longer exists
 * while missing the one that replaced it.
 */
export const EXEMPT_BARRELS: readonly string[] = PINNED.map((pin) => pin.path).filter((path) =>
  /(?:^|\/)index\.tsx?$/.test(path)
)

/** Whether a linted filename is one of the pinned composition roots. */
export const isExemptBarrel = (filename: string): boolean => {
  const normalized = filename.replaceAll('\\', '/')
  return EXEMPT_BARRELS.some((path) => normalized === path || normalized.endsWith(`/${path}`))
}

/** Any ESTree node, typed structurally (see `no-partial-escape` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/**
 * A short name for what a statement IS, for the message.
 *
 * "declares a `const`" is actionable where "is not a re-export" is not: the
 * reader has to find the offending line either way, and the kind narrows it to
 * one.
 */
export const describeStatement = (statement: AnyNode): string => {
  switch (statement.type) {
    case 'VariableDeclaration':
      return `declares \`${String(statement['kind'] ?? 'const')}\``
    case 'FunctionDeclaration':
      return 'declares a function'
    case 'ClassDeclaration':
      return 'declares a class'
    case 'TSInterfaceDeclaration':
      return 'declares an interface'
    case 'TSTypeAliasDeclaration':
      return 'declares a type alias'
    case 'TSEnumDeclaration':
      return 'declares an enum'
    case 'TSModuleDeclaration':
      return 'declares a namespace'
    case 'ExportDefaultDeclaration':
      return 'has a default export'
    case 'ExpressionStatement':
      return 'runs a statement at module scope'
    case 'ExportNamedDeclaration': {
      // `export const Schema = …` is the commonest offender by a wide margin,
      // and "declares and exports in one statement" describes the syntax rather
      // than the thing. Recurse into the declaration so the message says what
      // was declared — which is the half that tells the reader which line.
      const declaration = statement['declaration'] as AnyNode | null | undefined
      return declaration === null || declaration === undefined
        ? 're-exports local bindings without a `from`'
        : describeStatement(declaration)
    }
    default:
      return `holds a top-level \`${statement.type}\``
  }
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow anything but imports and `export … from` re-exports in an `index.ts` barrel.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/.claude/rules/layout.md',
    },
    schema: [],
    messages: {
      declaresInBarrel:
        "This `index` file {{what}}. A barrel re-exports and does nothing else: a declaration here cannot be found by name, which is how 184 `index.ts` files came to hold 15,969 lines and the five largest came to define schemas with zero re-exports. Move it to a file named after what it holds — `<thing>.ts` beside this one — and re-export it: `export * from './<thing>'`. `src/index.ts` and `src/cli/index.ts` are exempt by path (they are composition roots that happen to be spelled `index`); full law in `.claude/rules/layout.md` § Barrels and manifests.",
    },
  },

  create(context) {
    if (isExemptBarrel(context.filename)) return {}

    return {
      Program(node) {
        for (const statement of (node.body ?? []) as readonly AnyNode[]) {
          if (isBarrelPassThrough(statement)) continue
          context.report({
            node: statement as never,
            messageId: 'declaresInBarrel',
            data: { what: describeStatement(statement) },
          })
        }
      },
    }
  },
}

export default rule
