/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-dynamic-regexp`
 *
 * Bans compiling a `RegExp` from a value the rule cannot prove is either a
 * literal or escaped.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * A pattern is a program with an unbounded backtracking budget, so it is
 * written in the source or built from escaped parts. A `try`/`catch` around
 * the constructor catches only a SYNTAX error, so it does not replace the
 * escape.
 *
 * WHAT IT MATCHES
 * ---------------
 * `new RegExp(arg)` and `RegExp(arg)` where `arg` is not provably inert. A
 * value is inert when it is:
 *
 *   - a `Literal` or a `TemplateLiteral` or a tagged template (`String.raw`);
 *   - a `+` concatenation of inert operands;
 *   - a `.source` member access (a compiled RegExp's own source is by
 *     construction a valid pattern);
 *   - an identifier that resolves, in the same file, to any of the above or to
 *     an ESCAPED expression.
 *
 * TEMPLATE LITERALS ARE DELIBERATELY INERT: the formula engine and the drift
 * checks build their patterns from the config's own names that way, and a rule
 * that reported each of them would be disabled repo-wide.
 *
 * ESCAPED means one of: a call to a function named `escapeReg*` (the canonical
 * `escapeRegExp` from `@/domain/kernel/sanitize/escape-regexp`, plus the
 * `scripts/**` copies that have not been collapsed into it yet), or a
 * `.replace(...)` whose replacement is the string `\$&` — the "backslash every
 * matched character" idiom. Recognising the SHAPE and not only the name is what
 * keeps the check honest across those remaining copies, and it is also what
 * keeps `analyze-criterion-drift.ts`'s glob compiler silent: it escapes first
 * and only then introduces its own `.*`, which is deliberate and correct.
 *
 * WHY NO NEW DEPENDENCY, AND WHY NOT A SELECTOR
 * ---------------------------------------------
 * `eslint-plugin-security`'s `detect-non-literal-regexp` was rejected: it flags
 * every non-literal `RegExp`, measured at ~70 sites here. `eslint-plugin-sonarjs`
 * is already installed and was checked rule by rule — it has nothing for
 * user-input-into-RegExp; `slow-regex`, `super-linear-regex` and
 * `regex-complexity` all analyse LITERAL patterns for backtracking shape, which
 * is a different question. And a `no-restricted-syntax` selector would be dead
 * on arrival, because `eslint/scripts.config.ts` sets that rule to `'off'` for
 * `scripts/**` — which is exactly where the alert was.
 *
 * THE DELIBERATE EXCEPTIONS
 * -------------------------
 * Three sites compile an OPERATOR-SUPPLIED pattern on purpose: the `regex` and
 * `matchAll` Handlebars helpers, and the `matchesRegex` automation condition.
 * Those are a documented product surface, and each carries an
 * `eslint-disable-next-line` with a written reason.
 */

import type { Rule, Scope } from 'eslint'

/** `String.prototype` members that perform a search-and-replace. */
const REPLACE_METHODS = new Set(['replace', 'replaceAll'])

/**
 * The replacement string of the canonical "escape every matched character"
 * idiom: `.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')`. `$&` is the whole match, so
 * a backslash before it escapes whatever was matched.
 */
const ESCAPE_ALL_REPLACEMENT = '\\$&'

/**
 * Any ESTree node, typed structurally. Deliberately NOT `estree.Node`:
 * `@types/estree` is only a transitive dependency of `eslint`, so importing it
 * directly trips the Knip unlisted-dependency check.
 */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/**
 * True when `node` is an expression that ESCAPES its input for regex use —
 * either a call to an `escapeReg*`-named function, or the
 * `.replace(<class>, '\$&')` idiom, or a chain built on top of one.
 *
 * The chain walk matters: `analyze-criterion-drift.ts` escapes first and only
 * then appends its own glob translation, so the escaping link is not the
 * outermost one and a single-level check would report it.
 *
 * Exported for direct unit testing.
 */
export const isEscapingExpression = (node: AnyNode | undefined): boolean => {
  if (!node || node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee) return false

  // `escapeRegExp(value)` / `escapeRegex(value)` — the canonical helper and the
  // `scripts/**` copies not yet collapsed into it.
  if (callee.type === 'Identifier' && /^escapereg/i.test(callee['name'] as string)) return true

  if (callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const property = callee['property'] as AnyNode | undefined
  if (property?.type === 'Identifier' && REPLACE_METHODS.has(property['name'] as string)) {
    const args = (node['arguments'] as readonly AnyNode[] | undefined) ?? []
    const replacement = args[1]
    if (
      replacement?.type === 'Literal' &&
      replacement['regex'] === undefined &&
      replacement['value'] === ESCAPE_ALL_REPLACEMENT
    ) {
      return true
    }
  }

  // Not the escaping link — keep walking left through the chain.
  return isEscapingExpression(callee['object'] as AnyNode | undefined)
}

/** Resolve an identifier to its single `const` initializer in the same file. */
const resolveInitializer = (
  name: string,
  scope: Scope.Scope | null | undefined
): AnyNode | undefined => {
  const variable = (() => {
    // eslint-disable-next-line functional/no-let -- scope-chain walk needs a cursor
    let current = scope
    while (current) {
      const found = current.variables.find((candidate) => candidate.name === name)
      if (found) return found
      current = current.upper
    }
    return undefined
  })()

  // Exactly one definition, so a rebound name is never mistaken for a constant.
  if (!variable || variable.defs.length !== 1) return undefined
  const [def] = variable.defs
  if (!def || def.type !== 'Variable') return undefined
  const parent = def.parent as unknown as AnyNode | undefined
  if (parent?.['kind'] !== 'const') return undefined
  return (def.node as unknown as AnyNode)['init'] as AnyNode | undefined
}

/**
 * True when the pattern argument is provably inert — a literal, a template, a
 * concatenation of those, a `.source`, an escaped expression, or an identifier
 * resolving to one.
 *
 * `depth` bounds the identifier-resolution walk so a pathological alias chain
 * cannot spin; two hops covers every real shape in this repo.
 */
const isInertPattern = (
  node: AnyNode | undefined,
  scope: Scope.Scope | null | undefined,
  depth = 2
): boolean => {
  if (!node) return false

  switch (node.type) {
    case 'Literal':
    case 'TemplateLiteral':
    case 'TaggedTemplateExpression':
      return true
    case 'BinaryExpression':
      return (
        node['operator'] === '+' &&
        isInertPattern(node['left'] as AnyNode, scope, depth) &&
        isInertPattern(node['right'] as AnyNode, scope, depth)
      )
    case 'MemberExpression': {
      // `SOME_PATTERN.source` — a compiled RegExp's own source text.
      const property = node['property'] as AnyNode | undefined
      return (
        node['computed'] !== true &&
        property?.type === 'Identifier' &&
        property['name'] === 'source'
      )
    }
    case 'CallExpression':
      return isEscapingExpression(node)
    case 'Identifier': {
      if (depth <= 0) return false
      const init = resolveInitializer(node['name'] as string, scope)
      return isInertPattern(init, scope, depth - 1)
    }
    default:
      return false
  }
}

/** True for `new RegExp(...)` / `RegExp(...)`. */
const isRegExpConstruction = (node: AnyNode): boolean => {
  const callee = node['callee'] as AnyNode | undefined
  return callee?.type === 'Identifier' && callee['name'] === 'RegExp'
}

const MESSAGE =
  'RegExp compiled from a value that is not provably a literal or escaped. An unescaped ' +
  'external string is a regex-injection sink and an unbounded backtracking budget (CodeQL ' +
  '`js/regex-injection`, CWE-400/730) — the same defect fixed in `scripts/analyze-specs.ts` ' +
  'and then repeated in `scripts/build/ensure-binary.ts`. Pass a literal or a template, ' +
  'or escape first with the canonical `escapeRegExp` from `@/domain/kernel/sanitize/escape-regexp`. ' +
  'Note that a try/catch around the constructor is NOT a mitigation: it catches a syntax error, ' +
  'never a pattern that parses fine and then backtracks forever. If this site deliberately ' +
  'compiles an operator-supplied pattern (a Handlebars regex helper, a `matchesRegex` condition), ' +
  'silence it with `eslint-disable-next-line` and WRITE THE REASON.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow constructing a RegExp from a value that is not a literal, a template, or escaped.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/pre-launch-security-checklist.md',
    },
    schema: [],
    messages: { dynamicRegExp: MESSAGE },
  },

  create(context) {
    const check = (node: Rule.Node): void => {
      const candidate = node as unknown as AnyNode
      if (!isRegExpConstruction(candidate)) return
      const args = (candidate['arguments'] as readonly AnyNode[] | undefined) ?? []
      const [pattern] = args
      // `new RegExp()` with no argument is the empty pattern — nothing to inject.
      if (!pattern) return
      if (isInertPattern(pattern, context.sourceCode.getScope(node))) return

      context.report({ node, messageId: 'dynamicRegExp' })
    }

    return {
      NewExpression: check,
      CallExpression: check,
    }
  },
}

export default rule
