/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-coloured-stderr-sink`
 *
 * Bans `console.error` / `console.warn` — and Effect's `Console.error` /
 * `Console.warn`, which delegate to them — in the CLI trees and in the logging
 * vocabulary itself. The sanctioned stderr channel is
 * `src/infrastructure/logging/cli-output.ts`, whose `writeStderr` calls
 * `process.stderr.write`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * On Bun `console.error` COLOURS its output when stderr is a TTY, wrapping
 * every string in ANSI escapes.
 * `script -q /dev/null bun -e 'console.error("x")' | od -c` prints:
 *
 *     033 [ 0 m  033 [ 3 1 m  x  033 [ 0 m  \r \n
 *
 * That is red, which T35 #3 of `docs/architecture/patterns/terminal-language.md`
 * bans outright. `process.stderr.write` emits the bytes as given.
 *
 * The sharper problem is that the colouring is CONDITIONAL: the bytes differ
 * between a terminal and a pipe, so the shape an operator reads on screen is
 * not the shape a redirect captures — and T43's whole argument for gating on
 * `isProduction()` rather than `isTTY` is that those two must not diverge.
 *
 * `Console.log` and `console.log` stay allowed: Bun does not colour stdout, and
 * `cli-output.ts` deliberately keeps stdout on `Console.log` (see the "The two
 * streams are written differently, on purpose" note at the head of that file).
 * The rule is therefore about the SEVERITY-CARRYING sinks only.
 *
 * WHY AN ESLint RULE AND NOT THE `CLI Voice Drift` SCAN
 * ----------------------------------------------------
 * `scripts/drift/check-cli-voice.ts` scans string LITERALS, and here no literal
 * contains an escape: the escapes are added by `console.error` itself, so the
 * violation is a SINK CHOICE rather than a string, and the offending call is
 * spelled exactly like a compliant one. A literal scan cannot reach it (§12 of
 * `terminal-language.md`); an AST rule can.
 *
 * E2E cannot see it either: Playwright captures the server through a pipe,
 * which is the branch where Bun emits nothing. Only a pty probe reaches the
 * misbehaving branch, so the mechanical guard has to sit at the call site.
 *
 * WHY NOT `no-console`
 * --------------------
 * `no-console` is already declared twice in `eslint/ecoconception.config.ts`
 * (`error` for `src/**` with `src/cli/**` ignored, then `off` again for the
 * browser-shipped islands), and flat config is last-write-wins for a given rule
 * key rather than merging. A third declaration would either be overridden or
 * would itself silently delete the island exemption. It is also the wrong
 * SHAPE twice over: it cannot see Effect's `Console.error` at all, and it
 * cannot spare `console.log`, which is legitimate here.
 *
 * WHY NOT `no-restricted-syntax`
 * ------------------------------
 * That key is `off` for `scripts/**` and re-declared per-tree elsewhere, and a
 * selector cannot ask where a binding was IMPORTED from — `Console.error` on a
 * local object is a false positive, and a `Console` aliased at the import site
 * is a false negative. Both distinctions need scope analysis.
 *
 * WHAT IT MATCHES
 * ---------------
 * A member expression `<obj>.error` / `<obj>.warn`, non-computed, where `<obj>`
 * is either:
 *
 *   - the GLOBAL `console` (an identifier named `console` that resolves to no
 *     local declaration — a parameter or local named `console` is silent), or
 *   - an identifier BOUND BY AN IMPORT to Effect's `Console` module: either
 *     `import { Console } from 'effect'` (under any local alias) or
 *     `import * as Console from 'effect/Console'`.
 *
 * …in either of two positions: as the callee of a call (`Console.error(x)`,
 * including `yield* Console.error(x)` and `Effect.runSync(Console.error(x))`,
 * both of which are ordinary calls once the wrapper is peeled), or as a call
 * ARGUMENT — the `printJournalEntry(Console.log, …)` shape that `cli-output.ts`
 * itself uses, where the sink is passed as a function and invoked elsewhere.
 *
 * KNOWN LIMITS, stated rather than implied
 * ----------------------------------------
 *   - A computed access (`console['error']`) is not matched.
 *   - A sink laundered through a local first (`const e = console.error`) is
 *     matched at the assignment's right-hand side only if that appears as a
 *     call argument; a plain `const` binding is not. Both would need
 *     value-flow tracking, which no rule in `eslint/rules/` does.
 *   - It says nothing about whether the SENTENCE is right. Voice is
 *     `CLI Voice Drift`'s half, and §12 of `terminal-language.md` keeps the
 *     review-only list for what neither can reach.
 */

import type { Rule, Scope } from 'eslint'

/** The two severity-carrying sinks. `log` is deliberately absent. */
const COLOURED_METHODS: ReadonlySet<string> = new Set(['error', 'warn'])

/** Any ESTree node, typed structurally (see `no-partial-escape` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** Resolve an identifier to its `Variable`, walking the scope chain outward. */
const resolveVariable = (
  name: string,
  scope: Scope.Scope | null | undefined
): Scope.Variable | undefined => {
  // eslint-disable-next-line functional/no-let -- scope-chain walk needs a cursor
  let current = scope
  while (current) {
    const found = current.variables.find((candidate) => candidate.name === name)
    if (found) return found
    current = current.upper
  }
  return undefined
}

/**
 * True when `variable` was bound by an import of Effect's `Console` module.
 *
 * Checks the IMPORT, not the name: `import { Console as C } from 'effect'`
 * makes `C.error` a violation, and a local `const Console = …` makes
 * `Console.error` silent. That asymmetry is the whole reason this is a rule
 * with scope analysis rather than a syntax selector.
 *
 * Exported for direct unit testing.
 */
export const isEffectConsoleBinding = (variable: Scope.Variable | undefined): boolean => {
  if (!variable) return false
  return variable.defs.some((def) => {
    if (def.type !== 'ImportBinding') return false
    const declaration = def.parent as unknown as AnyNode | undefined
    const source = (declaration?.['source'] as AnyNode | undefined)?.['value']
    if (typeof source !== 'string') return false
    const specifier = def.node as unknown as AnyNode

    // `import { Console } from 'effect'` — under any local alias.
    if (specifier.type === 'ImportSpecifier') {
      const imported = specifier['imported'] as AnyNode | undefined
      return source === 'effect' && imported?.['name'] === 'Console'
    }

    // `import * as Console from 'effect/Console'` — the direct module path.
    if (
      specifier.type === 'ImportNamespaceSpecifier' ||
      specifier.type === 'ImportDefaultSpecifier'
    ) {
      return source === 'effect/Console'
    }

    return false
  })
}

/**
 * True when `variable` is the ambient global `console` rather than something
 * local that happens to carry the name.
 *
 * An unresolved identifier (no `Variable` at all) is the global; so is a
 * `Variable` with zero definitions, which is how an environment-declared global
 * surfaces once `languageOptions.globals` names it. Anything with a definition
 * — a parameter, an import, a `const` — is local, and silent.
 */
const isGlobalConsole = (variable: Scope.Variable | undefined): boolean =>
  variable === undefined || variable.defs.length === 0

const MESSAGE =
  'Writes to stderr through `{{sink}}`, which Bun COLOURS on a TTY. Measured on Bun 1.4.1: ' +
  "`console.error('x')` emits `ESC[0m ESC[31m x ESC[0m` under a pty and plain bytes under a pipe " +
  "(`script -q /dev/null bun -e 'console.error(\"x\")' | od -c`). Effect's `Console.error` " +
  'delegates to it and inherits the wrap. Red is banned outright by T35 #3 of ' +
  'docs/architecture/patterns/terminal-language.md, and the conditional part is worse: the shape ' +
  'an operator reads on screen then differs from the shape a redirect captures, which is exactly ' +
  'what T43 exists to prevent. Use the sanctioned stderr channel in ' +
  '`@/infrastructure/logging/cli-output` — `printFailure`, `printProgress`, `printJournalWarning` ' +
  'or `printJournalError`, all of which write through `process.stderr.write` (§9.1). stdout is ' +
  'unaffected: `Console.log` / `console.log` stay allowed, because Bun does not colour it.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        "Disallow `console.error`/`console.warn` and Effect's `Console.error`/`Console.warn` as stderr sinks; write through cli-output.ts, which does not emit ANSI colour.",
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/terminal-language.md',
    },
    schema: [],
    messages: { colouredStderrSink: MESSAGE },
  },

  create(context) {
    const sourceCode = context.sourceCode

    /** The sink name to quote back, or `undefined` when this member is fine. */
    const sinkNameOf = (node: Rule.Node): string | undefined => {
      const member = node as unknown as AnyNode
      if (member['computed'] === true) return undefined

      const property = member['property'] as AnyNode | undefined
      if (property?.type !== 'Identifier') return undefined
      const method = property['name']
      if (typeof method !== 'string' || !COLOURED_METHODS.has(method)) return undefined

      const object = member['object'] as AnyNode | undefined
      if (object?.type !== 'Identifier') return undefined
      const objectName = object['name']
      if (typeof objectName !== 'string') return undefined

      const variable = resolveVariable(objectName, sourceCode.getScope(node))

      if (objectName === 'console' && isGlobalConsole(variable)) return `console.${method}`
      if (isEffectConsoleBinding(variable)) return `${objectName}.${method}`
      return undefined
    }

    /**
     * True when this member expression is used as a sink: called directly, or
     * handed to something else to call. A bare read (`const e = console.error`)
     * is out of scope — see KNOWN LIMITS.
     */
    const isSinkPosition = (node: Rule.Node): boolean => {
      const parent = node.parent as unknown as AnyNode | undefined
      if (parent?.type !== 'CallExpression') return false
      if (parent['callee'] === (node as unknown)) return true
      const args = (parent['arguments'] as readonly unknown[] | undefined) ?? []
      return args.includes(node as unknown)
    }

    return {
      MemberExpression(node) {
        if (!isSinkPosition(node)) return
        const sink = sinkNameOf(node)
        if (sink === undefined) return
        context.report({ node, messageId: 'colouredStderrSink', data: { sink } })
      },
    }
  },
}

export default rule
