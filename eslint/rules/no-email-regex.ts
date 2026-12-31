/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-email-regex`
 *
 * An email address is checked or found through the kernel, never through a
 * regex of one's own (DEC-1740, `docs/architecture/patterns/kernel-parsers.md`
 * § Email). The kernel has one validator (`isValidEmail`, length-capped before
 * its pattern runs, which is what neutralises the pattern's backtracking),
 * one bare-mailbox check (`isBareMailbox`) and one bounded finder
 * (`findEmailAddresses` / `firstEmailAddress` in `email-redaction.ts`). Every
 * private copy measured before this rule was either unbounded on untrusted
 * input (a polynomial ReDoS: CodeQL `js/polynomial-redos`) or disagreed with
 * the kernel about what an address is.
 *
 * WHAT IT REPORTS
 * ---------------
 * A regex literal, or `new RegExp('…')` / `RegExp('…')` with a static string
 * literal, whose pattern has an `@` (outside a character class) preceded by a
 * repeated unit (`+`, `*` or `{n,}`) and followed by one, AND which is either
 *
 *   - a VALIDATOR: anchored on both ends (`^…$`), or
 *   - a FINDER: an escaped dot (`\.` or `[.]`) somewhere after that `@`,
 *     which is what makes it read a domain.
 *
 * So `/^[^\s@]+@[^\s@]+\.[^\s@]+$/` and `/\S+@\S+\.\S+/g` are reported, while
 * an autolink detector (`<[^\s<>@]+@[^\s<>@]+>`: no anchor, no domain dot), an
 * address SUFFIX test (`/@[^@]*\.invalid$/`: nothing repeated before the `@`),
 * a URL's credentials (`[^@/\s]*@` with nothing after), a scoped package
 * (`/^@[^/]+\//`) and a character class holding `@` (`[\w.+@-]+`) are not.
 *
 * WHERE: every non-test file under `src/`; the allowances are by FILE, each
 * with its reason, in `eslint/architecture-shapes.config.ts`.
 *
 * WHAT IT DOES NOT SEE: a pattern built from a template literal or a
 * concatenation (`no-dynamic-regexp` reads those), and a pattern string that
 * is not passed to `RegExp` where it is written (a generated browser script
 * carrying the kernel's `EMAIL_PATTERN_SOURCE`, which is the sanctioned way
 * to ship the kernel's pattern to the browser).
 */

import type { Rule } from 'eslint'

/** A `RegExp` call or construction, read structurally (no `estree` dependency). */
interface RegExpCall {
  readonly callee: { readonly type: string; readonly name?: string }
  readonly arguments: readonly { readonly type: string; readonly value?: unknown }[]
}

/** The pattern text with every character class replaced by a placeholder. */
const withoutClasses = (pattern: string): string => {
  const out: string[] = []
  let inClass = false
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index] ?? ''
    if (char === '\\') {
      out.push(inClass ? '' : pattern.slice(index, index + 2))
      index += 1
      continue
    }
    if (inClass) {
      if (char === ']') {
        inClass = false
        out.push('C')
      }
      continue
    }
    if (char === '[') {
      inClass = true
      continue
    }
    out.push(char)
  }
  return out.join('')
}

/** A repeated unit ends just before the `@`. */
const REPEATED_BEFORE = /(?:[+*]|\{\d+,\d*\})\??\)*$/

/** A unit that can repeat starts just after the `@`: a class, an escape, a group or a word char. */
const UNIT_AFTER = /^(?:C|\\[a-zA-Z]|\(|\w)/

/** A literal dot after the `@` (a one-character class `[.]` was respelled as the escape). */
const DOMAIN_DOT = /\\\./

/**
 * Whether a regex pattern describes an email address, by the shape the header
 * states. Exported for the rule's test and for the canary the docs cite.
 */
export const isEmailShapedPattern = (pattern: string): boolean => {
  // `[.]` is a literal dot: spell it as the escape before classes are folded away.
  const flat = withoutClasses(pattern.replaceAll('[.]', '\\.'))
  const anchored = flat.startsWith('^') && /(?<!\\)\$\)?$/.test(flat)
  for (let at = flat.indexOf('@'); at !== -1; at = flat.indexOf('@', at + 1)) {
    if (at > 0 && flat[at - 1] === '\\') continue
    const before = flat.slice(0, at)
    const after = flat.slice(at + 1)
    if (!REPEATED_BEFORE.test(before) || !UNIT_AFTER.test(after)) continue
    if (anchored || DOMAIN_DOT.test(after)) return true
  }
  return false
}

const DOC = 'docs/architecture/patterns/kernel-parsers.md § Email'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'An email address is validated or found through the kernel (isValidEmail, isBareMailbox, findEmailAddresses), never a private regex',
    },
    schema: [],
    messages: {
      emailRegex:
        'This regex reads an email address. Use the kernel instead: `isValidEmail` / `isBareMailbox` ' +
        '(`@/domain/kernel/sanitize/email-validation`) to check one, `findEmailAddresses` / ' +
        '`firstEmailAddress` (`@/domain/kernel/sanitize/email-redaction`) to find one in text. ' +
        `A private copy is unbounded on untrusted input (ReDoS) or disagrees with the kernel (DEC-1740; ${DOC}).`,
    },
  },
  create(context) {
    const checkString = (node: Rule.Node, pattern: unknown): void => {
      if (typeof pattern === 'string' && isEmailShapedPattern(pattern)) {
        context.report({ node, messageId: 'emailRegex' })
      }
    }
    const checkConstructor = (node: Rule.Node): void => {
      const call = node as unknown as RegExpCall
      if (call.callee.type !== 'Identifier' || call.callee.name !== 'RegExp') return
      const first = call.arguments[0]
      if (first?.type === 'Literal') checkString(node, first.value)
    }
    return {
      Literal(node) {
        if ('regex' in node && node.regex !== undefined) checkString(node, node.regex.pattern)
      },
      NewExpression: checkConstructor,
      CallExpression: checkConstructor,
    }
  },
}

export default rule
