/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unguarded-navigation`
 *
 * Requires every client-side navigation sink — `location.assign`,
 * `location.replace`, `location.href = …`, and `window.open(url, …)` (a new
 * tab is still a navigation to a URL the page chose) — to receive a value that provably
 * went through one of the THREE canonical checks in `src/domain/kernel/url/`
 * (CLAUDE.md standing rule S4), or whose origin is pinned by its own text:
 *
 *   - `toSafeRedirectPath` (`redirect-safety.ts`) — for an app-internal
 *     redirect target, which must stay same-origin;
 *   - `toSafeAssetUrl` (`asset-url-safety.ts`) — where an EXTERNAL `http(s)`
 *     destination is legitimate (a config navigate action opening
 *     `https://docs.google.com/…`). It admits a same-origin absolute path, via
 *     `toSafeRedirectPath`, or an absolute `http:`/`https:` URL without
 *     credentials, and refuses every other scheme — `javascript:`, `data:`,
 *     `vbscript:`, `blob:`, `file:` — plus `//host` and `/\host`;
 *   - `toSafeContactAddress` (`contact-address-safety.ts`) — for a mail or a
 *     phone address handed to the reader's own program. It admits exactly
 *     `mailto:` and `tel:`, written in lower case at the very start and
 *     followed by address characters only, and nothing a web address is: it
 *     shares no value with the two checks above. Its one caller is
 *     `islands/runtime/follow-contact.ts`, and the guarantee it serves is the
 *     navigation rule's (`record-destination.ts`): a link built from a record
 *     value leads where its author wrote. The check says WHAT the address is;
 *     WHO may write one of those two schemes (the config, never a record) is
 *     decided there, before the address reaches this sink.
 *
 * The rule's intent is "provably through a canonical check". The choice
 * between the two is the caller's and is visible at the call site: reaching
 * for `toSafeAssetUrl` is a statement that leaving the origin is the feature,
 * not an accident.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * The header of `src/domain/kernel/url/redirect-safety.ts` says: "This is the
 * single canonical redirect-target check — never add a second one, and never
 * re-inline a bare `startsWith('/')` at a navigation sink." This rule is that
 * sentence made mechanical.
 *
 * WHY `startsWith('/')` IS NOT ENOUGH — the thing the guard actually does
 * ----------------------------------------------------------------------
 * Several `/`-leading forms resolve to a DIFFERENT origin:
 *
 *   //evil.com       protocol-relative; inherits the current scheme
 *   /\evil.com       backslashes normalise to `/` for special schemes
 *   /<TAB>/evil.com  tab, LF and CR are stripped from a URL ANYWHERE
 *
 * `isSafeRedirectPath` does not enumerate those. It resolves the candidate
 * against a fixed synthetic base with the same WHATWG parser the browser uses
 * and requires the origin to be unchanged — closed by construction, including
 * against forms not yet invented. That is why re-inlining a cheaper test is
 * specifically forbidden rather than merely discouraged.
 *
 * WHAT COUNTS AS PROVEN
 * ---------------------
 *   1. A string literal, or a template literal with no interpolation.
 *   2. A template literal whose first quasi starts with `/` and whose next
 *      character is neither `/` nor `\`. Such a value is same-origin no matter
 *      what the interpolations hold, because the origin is decided by the
 *      prefix — this keeps `/api/tables/${slug}/export` silent while still
 *      reporting `${endpoint}${separator}format=csv`, whose origin is decided
 *      by a variable.
 *   3. A `toSafeRedirectPath(...)`, `toSafeAssetUrl(...)` or
 *      `toSafeContactAddress(...)` call inline, or
 *      an identifier whose same-file `const` initializer is one — the shape
 *      every corrected sink uses:
 *      `const target = toSafeRedirectPath(x); if (target !== undefined) …`.
 *   4. A value inside an enclosing `if (isSafeRedirectPath(x))` on the same
 *      identifier — the predicate form, still used at the server `c.redirect`
 *      sites. There is deliberately NO predicate form for the asset check
 *      or the contact check:
 *      neither file exports one, and the projection is the proof
 *      CodeQL can see (the `href` argument below). Do not add an `isSafe*`
 *      name here without adding the helper, and re-verifying the coupling.
 *
 * WHAT THIS RULE READS
 * -------------------------------------------------------------------
 * Source code only. A script a page carries as a string is text to any parser,
 * so its sinks are held by the checklist
 * (`docs/architecture/patterns/pre-launch-security-checklist.md` §3) rather than
 * by this rule or its baseline.
 *
 * THE COUPLING WITH THE THREE CHECKS — re-verify both sides together
 * ------------------------------------------------------------------
 * This rule accepts `toSafeRedirectPath(x)`, `toSafeAssetUrl(x)` and
 * `toSafeContactAddress(x)` as proof, and the proof is only worth something
 * because CodeQL agrees: `toSafeRedirectPath` returns text sliced off
 * `new URL(value, base).href`, `toSafeAssetUrl` returns either that same
 * projection or `new URL(value).href`, and `toSafeContactAddress` returns
 * `new URL(value).href` — each the parser's serialisation, never the caller's
 * input. CodeQL's taint model propagates through `new URL(x, base)` into
 * `url.search`, `url.hash` and `url.searchParams` ONLY — `href`, `pathname`
 * and `origin` come out clean. A helper that reassembled
 * `pathname + search + hash` would keep this rule silent while CodeQL alerts.
 * Whoever changes the helper's return expression, or the set of names this
 * rule trusts, must re-verify the other side; the invariant tests in
 * `redirect-safety.test.ts` are the local proxy, since the CodeQL CLI cannot
 * be run here, together with `asset-url-safety.test.ts` for the asset check
 * and `contact-address-safety.test.ts` for the contact check. The same
 * coupling binds `sovrium/no-unguarded-url-attribute`, which trusts
 * `toSafeAssetUrl` for URL-valued attributes. That rule does NOT trust the
 * contact check: no attribute is written from it, and admitting it there would
 * be an exemption over nothing.
 *
 * WHY A CUSTOM RULE
 * -----------------
 * Six of the sinks are in `.tsx` files, and `eslint/react.config.ts` re-declares
 * `no-restricted-syntax` for `**` `/*.tsx` — flat config is last-write-wins, so a
 * selector would be dead in exactly those files. The guard-scope walk and the
 * template-prefix analysis are not expressible as a selector in any case.
 */

import type { Rule, Scope } from 'eslint'

/** Navigation methods on `location`. */
const NAVIGATION_METHODS = new Set(['assign', 'replace'])

/** Global objects that carry a `location`. */
const LOCATION_HOSTS = new Set(['window', 'globalThis', 'document', 'self'])

/**
 * Global objects whose `.open(url, …)` navigates a new browsing context. Not
 * `document`: `document.open()` opens the document for writing and takes no URL.
 */
const WINDOW_HOSTS = new Set(['window', 'globalThis', 'self'])

/** The canonical projection: returns a safe path, or `undefined`. */
const SAFE_PATH_PROJECTION = 'toSafeRedirectPath'

/**
 * The canonical asset/external-URL projection: a same-origin path or an
 * `http(s)` URL without credentials, serialised by the parser, or `undefined`.
 */
const SAFE_ASSET_PROJECTION = 'toSafeAssetUrl'

/**
 * The canonical contact projection: a `mailto:` or `tel:` address written with
 * address characters only, serialised by the parser, or `undefined`.
 */
const SAFE_CONTACT_PROJECTION = 'toSafeContactAddress'

/** Every projection whose result counts as proof at a navigation sink. */
const SAFE_PROJECTIONS: readonly string[] = [
  SAFE_PATH_PROJECTION,
  SAFE_ASSET_PROJECTION,
  SAFE_CONTACT_PROJECTION,
]

/** The canonical predicate: a type guard used as an `if` test. */
const SAFE_PATH_PREDICATE = 'isSafeRedirectPath'

/**
 * Any ESTree node, typed structurally. Deliberately NOT `estree.Node`:
 * `@types/estree` is only a transitive dependency of `eslint`, so importing it
 * directly trips the Knip unlisted-dependency check.
 */
export type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** True for `window.open` / `globalThis.open` / `self.open`. */
export const isWindowOpen = (node: AnyNode | undefined): boolean => {
  if (!node || node.type !== 'MemberExpression' || node['computed'] === true) return false
  const property = node['property'] as AnyNode | undefined
  if (property?.type !== 'Identifier' || property['name'] !== 'open') return false
  const object = node['object'] as AnyNode | undefined
  return object?.type === 'Identifier' && WINDOW_HOSTS.has(object['name'] as string)
}

/** True for `location`, `window.location`, `globalThis.location`, … */
export const isLocationExpression = (node: AnyNode | undefined): boolean => {
  if (!node) return false
  if (node.type === 'Identifier') return node['name'] === 'location'
  if (node.type !== 'MemberExpression' || node['computed'] === true) return false
  const property = node['property'] as AnyNode | undefined
  if (property?.type !== 'Identifier' || property['name'] !== 'location') return false
  const object = node['object'] as AnyNode | undefined
  return object?.type === 'Identifier' && LOCATION_HOSTS.has(object['name'] as string)
}

/**
 * True when a template literal's fixed prefix pins the origin.
 *
 * A value beginning `/` followed by anything other than `/` or `\` is an
 * absolute path on the current origin, whatever the interpolations expand to —
 * the WHATWG parser has already committed to the origin by then. An empty first
 * quasi (`${endpoint}/...`) proves nothing, which is the distinction that
 * matters between the two export-control sinks.
 *
 * Exported for direct unit testing.
 */
export const hasSameOriginPrefix = (quasi: string): boolean => {
  if (!quasi.startsWith('/')) return false
  const second = quasi.charAt(1)
  // `//host` is protocol-relative and `/\host` normalises to it.
  return second !== '' && second !== '/' && second !== '\\'
}

/** Resolve an identifier to the variable it names, walking the scope chain. */
export const findVariable = (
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

/** Resolve an identifier to its single `const` initializer in the same file. */
export const resolveInitializer = (
  name: string,
  scope: Scope.Scope | null | undefined
): AnyNode | undefined => {
  const variable = findVariable(name, scope)

  // Exactly one definition, so a rebound name is never mistaken for a constant.
  if (!variable || variable.defs.length !== 1) return undefined
  const [def] = variable.defs
  if (!def || def.type !== 'Variable') return undefined
  const parent = def.parent as unknown as AnyNode | undefined
  if (parent?.['kind'] !== 'const') return undefined
  const declarator = def.node as unknown as AnyNode
  // A destructuring pattern binds a PART of the initializer — `const [c] =
  // toSafeAssetUrl(x)` is one character of the checked string, not the string
  // the check returned — so only a plain `const name = …` carries the proof.
  if ((declarator['id'] as AnyNode | undefined)?.type !== 'Identifier') return undefined
  return declarator['init'] as AnyNode | undefined
}

/** True for a call to `<name>(...)`. */
export const isCallTo = (node: AnyNode | undefined, name: string): boolean => {
  if (!node || node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  return callee?.type === 'Identifier' && callee['name'] === name
}

/** True for a call to one of the canonical projections. */
const isProjection = (node: AnyNode | undefined): boolean =>
  SAFE_PROJECTIONS.some((name) => isCallTo(node, name))

/** Every identifier name that an enclosing `isSafeRedirectPath(x)` test proves. */
const namesProvenByEnclosingGuard = (ancestors: readonly AnyNode[]): ReadonlySet<string> => {
  const names = ancestors
    .filter((node) => node.type === 'IfStatement' || node.type === 'ConditionalExpression')
    .map((node) => node['test'] as AnyNode | undefined)
    .filter((test): test is AnyNode => isCallTo(test, SAFE_PATH_PREDICATE))
    .map((test) => ((test['arguments'] as readonly AnyNode[] | undefined) ?? [])[0])
    .filter((argument): argument is AnyNode => argument?.type === 'Identifier')
    .map((argument) => argument['name'] as string)
  return new Set(names)
}

const MESSAGE =
  'Navigation sink reached by a value that did not provably go through a canonical URL check ' +
  '(CodeQL `js/xss-through-dom`). `location.assign` / `location.href` accept forms that a ' +
  'leading-slash test lets through — `//evil.com` is protocol-relative, `/\\evil.com` normalises ' +
  'to it, and tab/CR are stripped from a URL anywhere in the string — so the target must go ' +
  'through one of the three canonical checks in `@/domain/kernel/url/`, then navigate only when ' +
  'the result is not `undefined`: `const target = toSafeRedirectPath(value)` ' +
  '(`redirect-safety`) for an app-internal redirect target, which must stay same-origin; or ' +
  '`const target = toSafeAssetUrl(value)` (`asset-url-safety`) where an external `http(s)` ' +
  'destination is legitimate — it also refuses `javascript:`, `data:` and credentials; or ' +
  '`const target = toSafeContactAddress(value)` (`contact-address-safety`) for a `mailto:` or ' +
  "`tel:` address handed to the reader's own program, the only two schemes it admits. All " +
  "three return the WHATWG parser's own `href`, never the caller's text, so they are closed by " +
  'construction rather than by enumeration; never re-inline a fourth check. A hard-coded ' +
  'literal destination, or a template whose fixed prefix pins the origin (`/api/...`), is exempt.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require navigation targets to go through a canonical check (toSafeRedirectPath, toSafeAssetUrl or toSafeContactAddress).',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/pre-launch-security-checklist.md',
    },
    schema: [],
    messages: { unguardedNavigation: MESSAGE },
  },

  create(context) {
    const sourceCode = context.sourceCode

    const isProvenTarget = (target: AnyNode | undefined, node: Rule.Node): boolean => {
      if (!target) return false

      if (target.type === 'Literal') return typeof target['value'] === 'string'

      if (target.type === 'TemplateLiteral') {
        const quasis = (target['quasis'] as readonly AnyNode[] | undefined) ?? []
        const expressions = (target['expressions'] as readonly unknown[] | undefined) ?? []
        if (expressions.length === 0) return true
        const first = quasis[0]?.['value'] as { readonly raw?: string } | undefined
        return hasSameOriginPrefix(first?.raw ?? '')
      }

      // A canonical projection called inline.
      if (isProjection(target)) return true

      if (target.type === 'Identifier') {
        const name = target['name'] as string
        const scope = sourceCode.getScope(node)
        if (isProjection(resolveInitializer(name, scope))) return true
        const ancestors = sourceCode.getAncestors(node) as unknown as readonly AnyNode[]
        return namesProvenByEnclosingGuard(ancestors).has(name)
      }

      return false
    }

    return {
      // `location.assign(x)` / `location.replace(x)` / `window.open(x, …)`
      CallExpression(node) {
        const candidate = node as unknown as AnyNode
        const callee = candidate['callee'] as AnyNode | undefined
        if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return
        const property = callee['property'] as AnyNode | undefined
        if (property?.type !== 'Identifier') return
        const navigatesLocation =
          NAVIGATION_METHODS.has(property['name'] as string) &&
          isLocationExpression(callee['object'] as AnyNode | undefined)
        if (!navigatesLocation && !isWindowOpen(callee)) return

        const [target] = (candidate['arguments'] as readonly AnyNode[] | undefined) ?? []
        if (isProvenTarget(target, node)) return
        context.report({ node, messageId: 'unguardedNavigation' })
      },

      // `location.href = x` and `window.location = x`
      AssignmentExpression(node) {
        const candidate = node as unknown as AnyNode
        const left = candidate['left'] as AnyNode | undefined
        if (!left || left.type !== 'MemberExpression' || left['computed'] === true) return
        const property = left['property'] as AnyNode | undefined
        if (property?.type !== 'Identifier') return

        const assignsHref =
          property['name'] === 'href' && isLocationExpression(left['object'] as AnyNode | undefined)
        // `window.location = x` replaces the whole location object.
        const assignsLocation = isLocationExpression(left)
        if (!assignsHref && !assignsLocation) return

        if (isProvenTarget(candidate['right'] as AnyNode | undefined, node)) return
        context.report({ node, messageId: 'unguardedNavigation' })
      },
    }
  },
}

export default rule
