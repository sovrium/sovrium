/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-unguarded-url-attribute`
 *
 * Requires every URL-valued attribute written from island code —
 * `el.setAttribute('src' | 'href' | 'action' | …, v)`, `el.src = v`,
 * `el.href = v`, `el.action = v` — to receive a value that went through one of
 * the two canonical URL checks, or that is provably fixed.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * CodeQL's `js/xss-through-dom` treats DOM text as a source — `getAttribute`
 * on a `data-*`, `aria-*`, `name`, `value`, `title` or `alt` attribute, and the
 * `textContent`, `innerText`, `value` properties — and a URL-valued attribute
 * write as a sink: a `javascript:` address in an `<img src>` or `<a href>` is
 * script. The alert that produced this rule was a session avatar whose picture
 * address came out of a `data-session-avatar` JSON attribute and went straight
 * into `img.setAttribute('src', …)`. `sovrium/no-unguarded-navigation` already
 * covered `location.*`; nothing covered the attribute half of the same class.
 *
 * WHAT COUNTS AS PROVEN
 * ---------------------
 *   1. A string literal, or a template literal with no interpolation.
 *   2. A template whose first quasi pins the origin (`/api/${x}` — see
 *      `hasSameOriginPrefix`).
 *   3. A `toSafeAssetUrl(...)` or `toSafeRedirectPath(...)` call, inline or as
 *      the same-file `const` initializer of the identifier passed.
 *   4. An identifier whose `const` initializer is `URL.createObjectURL(...)` —
 *      a `blob:` URL minted by the page itself, never text from the DOM.
 *   5. A PARAMETER of a same-file, non-exported function whose every call site
 *      passes a proven argument. This is the one interprocedural step, and it
 *      exists because the canonical fix commonly checks at the caller and
 *      hands the checked value to a small builder (`avatarImage(binding, src,
 *      alt)`). CodeQL follows that call too. A parameter of an exported
 *      function is never proven: its callers are not in this file.
 *
 * NOT accepted, deliberately: a call to any other function, whatever its name.
 * CodeQL recognises only a closed set of barriers — `encodeURI*`, a `.length`
 * read, a global `.replace` that always removes `<`/`'`/`"`, a known sanitizer
 * library — and `startsWith('/')`, an origin comparison, a type guard or a
 * bare `new URL()` validation are not among them. A home-made helper this rule
 * trusted would keep lint green while the alert stayed open, so the only names
 * trusted are the two helpers whose OUTPUT is untainted in CodeQL's model: both
 * return text read off `URL.href`, and `new URL(x, base)` propagates taint only
 * into `search`, `hash` and `searchParams`. Change either helper's return
 * expression and this rule's trust in it must be re-verified — the invariant
 * tests in `redirect-safety.test.ts` and `asset-url-safety.test.ts` are the
 * local proxy, since the CodeQL CLI cannot be run on this repository.
 *
 * SCOPE
 * -----
 * `src/presentation/islands/**` only, because that is where CodeQL's DOM
 * sources live. JSX attributes are NOT sinks here: React islands lose the flow
 * across the lazy mount, the render tree is server-side, and flagging every
 * `<a href={…}>` would drown the rule. `location.href = …` is left to
 * `sovrium/no-unguarded-navigation`, so a navigation sink is never reported
 * twice.
 */

import {
  findVariable,
  hasSameOriginPrefix,
  isCallTo,
  isLocationExpression,
  resolveInitializer,
  type AnyNode,
} from './no-unguarded-navigation'
import type { Rule, Scope } from 'eslint'

/** Attribute names whose value the browser treats as a URL. */
const URL_ATTRIBUTES = new Set([
  'src',
  'href',
  'action',
  'formaction',
  'srcdoc',
  'xlink:href',
  'data',
])

/** Properties whose assignment writes a URL-valued attribute. */
const URL_PROPERTIES = new Set(['src', 'href', 'action'])

/** The two canonical checks whose output CodeQL treats as untainted. */
const CANONICAL_CHECKS = ['toSafeAssetUrl', 'toSafeRedirectPath'] as const

const isCanonicalCall = (node: AnyNode | undefined): boolean =>
  CANONICAL_CHECKS.some((name) => isCallTo(node, name))

/** True for `URL.createObjectURL(...)`. */
const isObjectUrlCall = (node: AnyNode | undefined): boolean => {
  if (!node || node.type !== 'CallExpression') return false
  const callee = node['callee'] as AnyNode | undefined
  if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return false
  const object = callee['object'] as AnyNode | undefined
  const property = callee['property'] as AnyNode | undefined
  return (
    object?.type === 'Identifier' &&
    object['name'] === 'URL' &&
    property?.type === 'Identifier' &&
    property['name'] === 'createObjectURL'
  )
}

/** A sink awaiting judgement, with the scope its value was read in. */
interface PendingSink {
  readonly node: Rule.Node
  readonly value: AnyNode | undefined
}

/** A call site, kept so a parameter can be proven from its callers. */
interface CallSite {
  readonly node: Rule.Node
  readonly calleeName: string
  readonly arguments: readonly AnyNode[]
}

/** The same-file function declaring `variable` as a plain positional parameter. */
const declaringFunction = (
  variable: Scope.Variable
): { readonly name: string; readonly index: number; readonly exported: boolean } | undefined => {
  if (variable.defs.length !== 1) return undefined
  const [def] = variable.defs
  if (!def || def.type !== 'Parameter') return undefined
  const fn = def.node as unknown as AnyNode
  const params = (fn['params'] as readonly AnyNode[] | undefined) ?? []
  const index = params.findIndex(
    (param) => param.type === 'Identifier' && param['name'] === variable.name
  )
  if (index < 0) return undefined

  // A named function declaration, or a `const name = (…) => …` binding.
  const parent = (fn as { readonly parent?: AnyNode })['parent']
  const id =
    fn.type === 'FunctionDeclaration'
      ? (fn['id'] as AnyNode | undefined)
      : parent?.type === 'VariableDeclarator'
        ? (parent['id'] as AnyNode | undefined)
        : undefined
  if (id?.type !== 'Identifier') return undefined

  const holder = fn.type === 'FunctionDeclaration' ? fn : (parent as AnyNode)
  const holderParent = (holder as { readonly parent?: AnyNode })['parent']
  const declarationParent =
    holderParent?.type === 'VariableDeclaration'
      ? (holderParent as { readonly parent?: AnyNode })['parent']
      : holderParent
  const exported =
    declarationParent?.type === 'ExportNamedDeclaration' ||
    declarationParent?.type === 'ExportDefaultDeclaration'
  return { name: id['name'] as string, index, exported }
}

const MESSAGE =
  'URL-valued attribute (`src`, `href`, `action`, …) written from a value that is not provably ' +
  'safe (CodeQL `js/xss-through-dom`). CodeQL treats DOM text — `getAttribute` on a `data-*` ' +
  'attribute, `textContent` — as a source that survives JSON.parse, string methods and helper ' +
  'calls, and accepts neither `startsWith("/")` nor an origin comparison as a barrier; it does ' +
  'treat `URL.href` as clean, which is what the canonical check returns. Route the value through ' +
  '`toSafeAssetUrl` from `@/domain/kernel/url/asset-url-safety` (or `toSafeRedirectPath` for a ' +
  'same-origin path) and write the attribute only when the result is not `undefined`. A literal, ' +
  'a template whose prefix pins the origin, and a `URL.createObjectURL(...)` value are exempt.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Require URL-valued attributes written from island code to pass the canonical asset-URL check.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/patterns/pre-launch-security-checklist.md',
    },
    schema: [],
    messages: { unguardedUrlAttribute: MESSAGE },
  },

  create(context) {
    const sourceCode = context.sourceCode
    const sinks: PendingSink[] = []
    const calls: CallSite[] = []
    // Names re-exported through `export { name }`, which the declaration walk cannot see.
    const exportedNames = new Set<string>()

    const isProven = (
      value: AnyNode | undefined,
      at: Rule.Node,
      visiting: ReadonlySet<string>
    ): boolean => {
      if (!value) return false
      if (value.type === 'Literal') return typeof value['value'] === 'string'
      if (value.type === 'TemplateLiteral') {
        const quasis = (value['quasis'] as readonly AnyNode[] | undefined) ?? []
        const expressions = (value['expressions'] as readonly unknown[] | undefined) ?? []
        if (expressions.length === 0) return true
        const first = quasis[0]?.['value'] as { readonly raw?: string } | undefined
        return hasSameOriginPrefix(first?.raw ?? '')
      }
      if (isCanonicalCall(value)) return true
      if (value.type !== 'Identifier') return false

      const name = value['name'] as string
      const scope = sourceCode.getScope(at)
      const init = resolveInitializer(name, scope)
      if (isCanonicalCall(init) || isObjectUrlCall(init)) return true

      // Rung 5: a parameter proven by every same-file call site.
      const variable = findVariable(name, scope)
      if (!variable || variable.references.some((reference) => reference.isWrite())) return false
      const fn = declaringFunction(variable)
      if (!fn || fn.exported || exportedNames.has(fn.name)) return false
      const key = `${fn.name}#${String(fn.index)}`
      if (visiting.has(key)) return false
      const sites = calls.filter((call) => call.calleeName === fn.name)
      if (sites.length === 0) return false
      const next = new Set([...visiting, key])
      return sites.every((call) => isProven(call.arguments[fn.index], call.node, next))
    }

    return {
      CallExpression(node) {
        const candidate = node as unknown as AnyNode
        const callee = candidate['callee'] as AnyNode | undefined
        const args = (candidate['arguments'] as readonly AnyNode[] | undefined) ?? []

        if (callee?.type === 'Identifier') {
          calls.push({ node, calleeName: callee['name'] as string, arguments: args })
          return
        }

        // `x.setAttribute('src', v)`
        if (!callee || callee.type !== 'MemberExpression' || callee['computed'] === true) return
        const property = callee['property'] as AnyNode | undefined
        if (property?.type !== 'Identifier' || property['name'] !== 'setAttribute') return
        const [attribute, value] = args
        if (attribute?.type !== 'Literal' || typeof attribute['value'] !== 'string') return
        if (!URL_ATTRIBUTES.has(attribute['value'].toLowerCase())) return
        sinks.push({ node, value })
      },

      ExportSpecifier(node) {
        const local = (node as unknown as AnyNode)['local'] as AnyNode | undefined
        if (local?.type === 'Identifier') exportedNames.add(local['name'] as string)
      },

      // `x.src = v`, `x.href = v`, `x.action = v`
      AssignmentExpression(node) {
        const candidate = node as unknown as AnyNode
        if (candidate['operator'] !== '=') return
        const left = candidate['left'] as AnyNode | undefined
        if (!left || left.type !== 'MemberExpression' || left['computed'] === true) return
        const property = left['property'] as AnyNode | undefined
        if (property?.type !== 'Identifier') return
        if (!URL_PROPERTIES.has(property['name'] as string)) return
        // `location.href = …` belongs to `sovrium/no-unguarded-navigation`.
        if (isLocationExpression(left['object'] as AnyNode | undefined)) return
        sinks.push({ node, value: candidate['right'] as AnyNode | undefined })
      },

      // Judged at the end, so a call site below its callee still counts.
      'Program:exit'() {
        sinks
          .filter((sink) => !isProven(sink.value, sink.node, new Set()))
          .forEach((sink) =>
            context.report({ node: sink.node, messageId: 'unguardedUrlAttribute' })
          )
      },
    }
  },
}

export default rule
