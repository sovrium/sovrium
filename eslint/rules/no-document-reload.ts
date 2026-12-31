/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-document-reload`
 *
 * A write shows on the page without loading the document again (DEC-1667,
 * ADR-068 D4 to D7, `.claude/rules/data-loading.md` §5): `applyWrite` patches
 * and re-reads what the write concerned, `reload: true` swaps the regions in
 * place, and moving on after a write is an in-app navigation. A document load
 * after a write throws away the scroll, the focus, what someone was typing and
 * every cache, and costs the whole page again; `perf:check` counts them and the
 * target is zero.
 *
 * WHAT IT REPORTS (in islands)
 * ----------------------------
 * - `reload`: `location.reload()`, through `location`, `window.location`,
 *   `globalThis.location`, `self.location` or `document.location`.
 * - `documentNavigation`: `location.assign(...)`, `location.replace(...)`, and an
 *   assignment to `location.href` or to `location` itself. Static analysis
 *   cannot tell "after a write" from "on a click", so every document
 *   navigation is reported: the one door is `followAddress`
 *   (`islands/runtime/follow-address.ts`), which moves in-app when the address
 *   is a page of the app and loads the document only when it is not. After a
 *   write that door is required (DEC-1667 §9); elsewhere it is where engine
 *   navigation (ADR-068) is headed.
 *
 * The sites left are frozen in `eslint-suppressions.json` and only shrink.
 *
 * THE PERMANENT EXCEPTIONS ({@link DOCUMENT_LOAD_EXCEPTIONS}) are the places a
 * document load is the right answer, each with its reason, plus the one place
 * `location.assign` loads no document at all (`follow-contact.ts`: a
 * `mailto:` or `tel:` address opens the reader's mail or phone program and
 * the page keeps its scroll, its focus and its caches). They are named
 * here rather than suppressed, because a suppression reads as debt.
 *
 * WHAT IT DOES NOT SEE: `location` reached through an alias
 * (`const l = window.location; l.reload()`), `window.open`, a form's native
 * submit, and the client scripts outside islands (`render/scripts/client/`,
 * the language switcher among them).
 */

import { isAbsolute, relative, resolve } from 'node:path'
import type { Rule } from 'eslint'

/** Repo-relative file → why a document load is right there. */
export const DOCUMENT_LOAD_EXCEPTIONS: Readonly<Record<string, string>> = {
  'src/presentation/islands/runtime/follow-address.ts':
    'the one door: an address outside the app can only be reached by loading it',
  'src/presentation/islands/runtime/follow-contact.ts':
    "a mail or phone address goes to the reader's own program: no document loads, the page stays",
  'src/presentation/islands/runtime/stale-chunk-reload.ts':
    'a chunk of a previous deploy is gone; only a document load fetches the new ones',
  'src/presentation/islands/navigation/spa-nav-interceptor.ts':
    "in-app navigation's own fallback when a partial cannot be had",
  'src/presentation/islands/navigation/spa-nav-leave.ts':
    "in-app navigation's own fallback for an address it does not handle",
  'src/presentation/islands/navigation/spa-nav-recovery.ts':
    "in-app navigation's recovery after a failed swap",
  'src/presentation/islands/data-table/island/selection-export.tsx':
    'a file download (the export endpoint answers an attachment), not a page',
}

const HOSTS = new Set(['window', 'globalThis', 'self', 'document'])

/** A node read structurally, as the other custom rules do (no `estree` dependency). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const identifierName = (node: unknown): string | undefined => {
  const n = node as AnyNode | undefined
  return n?.type === 'Identifier' ? (n['name'] as string) : undefined
}

/** The property name of a non-computed member expression, or undefined. */
const propertyName = (node: unknown): string | undefined => {
  const n = node as AnyNode
  return n.type === 'MemberExpression' && n['computed'] !== true
    ? identifierName(n['property'])
    : undefined
}

/** `location`, or `window.location` (and its siblings). */
const isLocation = (node: unknown): boolean => {
  if (identifierName(node) === 'location') return true
  const object = identifierName((node as AnyNode)['object'])
  return propertyName(node) === 'location' && object !== undefined && HOSTS.has(object)
}

const repoPathOf = (filename: string, cwd: string): string =>
  relative(cwd, isAbsolute(filename) ? filename : resolve(cwd, filename)).replaceAll('\\', '/')

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'No document reload or document navigation in islands' },
    schema: [],
    messages: {
      reload:
        '`location.reload()` loads the whole document again. After a write, `applyWrite` refreshes ' +
        'what it concerned and `reload: true` swaps the regions in place (DEC-1667).',
      documentNavigation:
        'A document navigation drops the scroll, the focus and every cache. Move on with ' +
        '`followAddress` (`islands/runtime/follow-address.ts`), in-app when the address is a page ' +
        'of the app (DEC-1667 §9).',
    },
  },
  create(context) {
    if (DOCUMENT_LOAD_EXCEPTIONS[repoPathOf(context.filename, context.cwd)] !== undefined) return {}
    return {
      CallExpression(node) {
        const { callee } = node
        if (callee.type !== 'MemberExpression' || !isLocation(callee.object)) return
        const name = propertyName(callee)
        if (name === 'reload') context.report({ node, messageId: 'reload' })
        if (name === 'assign' || name === 'replace') {
          context.report({ node, messageId: 'documentNavigation' })
        }
      },
      AssignmentExpression(node) {
        const target = node.left
        const navigates =
          isLocation(target) ||
          (target.type === 'MemberExpression' &&
            isLocation(target.object) &&
            propertyName(target) === 'href')
        if (navigates) context.report({ node, messageId: 'documentNavigation' })
      },
    }
  },
}

export default rule
