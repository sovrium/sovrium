/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-vendor-import`
 *
 * Bans importing anything from `vendor/` — the upstream sources (Effect, Better
 * Auth, Drizzle, Hono, Bun) that `bun run vendor:fetch` brings, per
 * [ADR-031](../../docs/architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md).
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * `vendor/` is READ-ONLY REFERENCE MATERIAL for coding agents. It is a
 * snapshot of upstream source at the installed tag, kept so an agent can read
 * the real implementation, its tests and its internal comments instead of the
 * flattened `dist/` in `node_modules`. It is not a dependency, and nothing
 * builds it.
 *
 * Importing from it is not "the same code by another path" — it is a silent
 * fork:
 *
 *   - The folder is gitignored and optional: CI and a fresh clone have none, so
 *     the import resolves only on a machine that fetched it, at whatever version
 *     it last fetched.
 *   - `vendor/` is excluded from `tsconfig.json`, `eslint/base.config.ts`,
 *     Prettier and Knip. An imported file is therefore unchecked by every gate
 *     in the repo — but a RELATIVE import still pulls it into the tsc program,
 *     because relative resolution bypasses `exclude`.
 *   - `.dockerignore` and the release build ship none of it, so an import that
 *     typechecks locally fails at runtime in the binary and the container.
 *
 * Use the npm package: `import { Hono } from 'hono'`, not
 * `import { Hono } from '../../vendor/hono/src'`.
 *
 * WHAT IT MATCHES (purely syntactic — no type information, no resolution)
 * ----------------------------------------------------------------------
 * A static import, a re-export (`export … from`), a dynamic `import()` or a
 * `require()` whose specifier is a PATH — relative (`./`, `../`), absolute
 * (`/`), or root-relative (`vendor/…`) — with a path SEGMENT equal to
 * `vendor`.
 *
 * Segment equality, not substring: `./vendor-utils`, `@/domain/vendors` and
 * `../vendored-copy` are all silent. That distinction is the rule's whole
 * precision, so it is exported and tested directly.
 *
 * A BARE specifier is never matched. An npm package may legitimately expose a
 * `vendor` subpath (`some-pkg/vendor/x`), and a bare specifier resolves through
 * `node_modules`, which is exactly the thing this rule is steering people
 * toward.
 *
 * WHY NOT `no-restricted-imports`
 * -------------------------------
 * `no-restricted-imports` is declared eight times across `eslint/` — Blocks
 * A/A2/B/C1/C2 in `infrastructure.config.ts`, twice in `testing.config.ts`,
 * once in `typescript.config.ts` — and flat config is last-write-wins for a
 * given rule key rather than merging. A ninth declaration would either be
 * overridden by whichever block matches the same file later, or would itself
 * silently delete the layer-purity restrictions of the block it overlaps.
 * There is also NO block covering `src/presentation/**` or `scripts/**`, so a
 * pattern added to the existing blocks would leave two whole roots unguarded.
 * A distinct rule key composes with all nine instead of racing them.
 */

import type { Rule } from 'eslint'

/** True when `specifier` is a PATH (not a bare package name). */
const isPathSpecifier = (specifier: string): boolean =>
  specifier.startsWith('./') ||
  specifier.startsWith('../') ||
  specifier.startsWith('/') ||
  specifier === '.' ||
  specifier === '..' ||
  specifier.startsWith('vendor/')

/**
 * True when a path specifier reaches into the `vendor/` root.
 *
 * Exported for direct unit testing: the segment-vs-substring distinction is
 * what keeps `./vendor-utils` out of the report, and a test that could only
 * reach it through `linter.verify` would be testing the wrong thing.
 */
export const reachesVendorTree = (specifier: string): boolean => {
  const normalized = specifier.replaceAll('\\', '/')
  if (!isPathSpecifier(normalized)) return false
  return normalized.split('/').includes('vendor')
}

/** Any ESTree node, typed structurally (see `no-partial-escape` for why). */
type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The string value of a node when it is a plain string literal. */
const stringValueOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | undefined
  if (!candidate || candidate.type !== 'Literal') return undefined
  if (candidate['regex'] !== undefined) return undefined
  const value = candidate['value']
  return typeof value === 'string' ? value : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow importing from the upstream sources under `vendor/`; import the npm package instead.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md',
    },
    schema: [],
    messages: {
      vendorImport:
        "Imports `{{specifier}}` from the upstream source tree. `vendor/` is READ-ONLY REFERENCE for coding agents (ADR-031) — a gitignored copy `bun run vendor:fetch` brings, absent from CI and from a fresh clone, and excluded from tsconfig, ESLint, Prettier and Knip. Importing it forks the dependency: the code skips every quality gate, and fails on every checkout that never fetched it. Import the npm package instead — `import { x } from 'hono'`, not `'../../vendor/hono/src'`. To READ the upstream implementation, open the file directly (`@vendor/hono/src/...`); that is what it is there for.",
    },
  },

  create(context) {
    const report = (node: unknown, source: unknown): void => {
      const specifier = stringValueOf(source)
      if (specifier === undefined || !reachesVendorTree(specifier)) return
      context.report({ node: node as never, messageId: 'vendorImport', data: { specifier } })
    }

    return {
      ImportDeclaration: (node) => report(node, node.source),
      ImportExpression: (node) => report(node, (node as unknown as AnyNode)['source']),
      ExportNamedDeclaration: (node) => report(node, node.source),
      ExportAllDeclaration: (node) => report(node, node.source),
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== 'Identifier' || callee['name'] !== 'require') return
        report(node, (node.arguments as readonly unknown[])[0])
      },
    }
  },
}

export default rule
