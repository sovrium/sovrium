/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-island-icon-set-import`
 *
 * Keeps Lucide's ~2,000-icon set out of the island (browser) bundle, by banning
 * the two import shapes that pull all of it in.
 *
 * WHY THIS RULE EXISTS — 668 KB in one shared chunk
 * ----------------------------------------------------------------
 * `src/presentation/render/elements/lucide-resolver.ts` resolves an icon by NAME, which it
 * can only do with `import * as LucideIcons from 'lucide-react'` plus a
 * `[name]` index. A namespace import read through a computed key is
 * **unshakeable by construction**: no bundler can prove which key the index
 * reaches, so every icon is retained.
 *
 * Bun hoists the icon set into ONE shared chunk of about 668 KB raw (174 KB
 * gzip), and every island that reaches the module pays for it, transitively too
 * (`admin-sidebar-island` via `MenuIsland`), while passing zero icons.
 * `bun run lint` and `bun run typecheck` cannot object, because a namespace
 * import is legal code.
 *
 * WHAT REPLACES THE BANNED SHAPES
 * -------------------------------
 * The server resolves the icon NAME to its GEOMETRY (`iconNode`, a plain
 * `[tag, attrs][]` array) and serializes it into `data-island-props`; the island
 * renders `LucideGlyph` (`@/presentation/design/lucide-glyph`), which imports
 * only lucide's generic `Icon`. As a single STATIC NAMED import that tree-shakes
 * normally, to about 1 KB.
 *
 * See `docs/infrastructure/ui/lucide-react.md` for the full design, including
 * why a build-time icon allowlist is a CORRECTNESS bug here (the schema types
 * every `icon` field as an open string, and the binary runs configs it has never
 * seen).
 *
 * WHAT IT MATCHES (purely syntactic — no type information, no resolution)
 * ----------------------------------------------------------------------
 * Within the files its config scopes it to (`src/presentation/islands/**`):
 *
 *   1. Any import/re-export/`import()`/`require()` whose specifier reaches the
 *      module `lucide-resolver` — `@/presentation/render/elements/lucide-resolver`,
 *      `../../utils/lucide-resolver`, with or without an extension.
 *   2. Any import of `lucide-react` (or a subpath of it) that is NOT exactly a
 *      named import drawn from {@link ALLOWED_NAMED_IMPORTS}. Namespace,
 *      default, side-effect, `import()` and `require()` forms are all reported,
 *      because none of them can be tree-shaken down to one icon.
 *
 * WHY THE ALLOWED SET IS JUST `Icon`, WHEN A NAMED ICON IMPORT IS ALSO SMALL
 * -------------------------------------------------------------------------
 * `import { Moon } from 'lucide-react'` would tree-shake fine — this is not a
 * size rule pretending a named import is heavy. The restriction exists so island
 * code has exactly ONE icon path. A second one (a handful of directly-imported
 * components beside the geometry pipeline) is how the geometry design gets
 * half-abandoned: the next reader sees a direct import working, copies it, and
 * the step back to the namespace is one "but I need it by name" away.
 *
 * Widening it is a one-line edit to {@link ALLOWED_NAMED_IMPORTS} with a
 * reason — deliberately a decision rather than a per-site `eslint-disable`.
 *
 * WHAT IT CANNOT SEE — read this before treating it as sufficient
 * --------------------------------------------------------------
 * It is syntactic and per-file, so it cannot follow a TRANSITIVE reach: the
 * `admin-sidebar-island` case above has no offending import of its own. Only a
 * measurement of the built artifact catches that, which is `CORPUS_FORBIDDEN` in
 * `scripts/drift/check-performance-budget.ts`. The two guards are complementary and
 * neither replaces the other: this one fails at the line, in a second; that one
 * fails on the bytes, after a build.
 *
 * WHY NOT `no-restricted-imports`
 * -------------------------------
 * Same reason as `sovrium/no-vendor-import`: `no-restricted-imports` is declared
 * many times across `eslint/`, and flat config is last-write-wins per rule key
 * rather than merging. A further declaration scoped to `src/presentation/**`
 * would silently delete whichever block matches the same files later, and
 * `no-restricted-imports` cannot express "this specifier is fine, but only in
 * this import SHAPE" in any case.
 */

import type { Rule } from 'eslint'

/** The only named imports island code may take from `lucide-react`. */
const ALLOWED_NAMED_IMPORTS: ReadonlySet<string> = new Set(['Icon'])

/** The module whose namespace import retains the whole icon set. */
const RESOLVER_MODULE = 'lucide-resolver'

/** The icon package itself. */
const ICON_PACKAGE = 'lucide-react'

/**
 * True when `specifier` names the server-side resolver module, whatever spelling
 * is used to reach it: `@/presentation/render/elements/lucide-resolver`,
 * `../../utils/lucide-resolver`, `./lucide-resolver.ts`.
 *
 * Exported for direct unit testing — the segment-vs-substring distinction is the
 * rule's precision, and a test that could only reach it through `linter.verify`
 * would be testing the wrong thing.
 */
export const reachesLucideResolver = (specifier: string): boolean => {
  const segments = specifier.replaceAll('\\', '/').split('/')
  const last = segments.at(-1)
  if (last === undefined) return false
  return last.replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, '') === RESOLVER_MODULE
}

/**
 * True when `specifier` is the icon package or a subpath of it. A bare package
 * name only — a relative path that happens to end in `lucide-react` is some
 * local module, not the npm package.
 */
export const isIconPackage = (specifier: string): boolean =>
  specifier === ICON_PACKAGE || specifier.startsWith(`${ICON_PACKAGE}/`)

/** Any ESTree node, typed structurally (see `no-vendor-import` for why). */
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
        'Disallow island code from importing the Lucide icon set or its server-side resolver; render `LucideGlyph` from server-resolved geometry instead.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/infrastructure/ui/lucide-react.md',
    },
    schema: [],
    messages: {
      resolverImport:
        'Island code imports `{{specifier}}`. `lucide-resolver` namespace-imports `lucide-react` and indexes it by a computed key, which no bundler can tree-shake: it pulls a chunk of about 670 kB (175 kB gzip) into the island graph. Render `LucideGlyph` from `@/presentation/design/lucide-glyph` instead, fed by geometry the SERVER resolved into `data-island-props` (see the island prop builders in `src/presentation/render/registry/`). Full design: docs/infrastructure/ui/lucide-react.md.',
      iconSetImport:
        "Island code imports `{{specifier}}` in a shape that retains the whole ~2,000-icon set ({{shape}}). The only import allowed here is the named `Icon` from 'lucide-react' — lucide's generic renderer, which takes server-resolved geometry as a prop and measures 1,073 bytes across the whole island corpus. Render `LucideGlyph` from `@/presentation/design/lucide-glyph` rather than importing icons directly. Full design: docs/infrastructure/ui/lucide-react.md.",
    },
  },

  create(context) {
    /** Report a specifier reached in a shape that has no named-import detail. */
    const reportSpecifier = (node: unknown, source: unknown, shape: string): void => {
      const specifier = stringValueOf(source)
      if (specifier === undefined) return
      if (reachesLucideResolver(specifier)) {
        context.report({ node: node as never, messageId: 'resolverImport', data: { specifier } })
        return
      }
      if (isIconPackage(specifier)) {
        context.report({
          node: node as never,
          messageId: 'iconSetImport',
          data: { specifier, shape },
        })
      }
    }

    return {
      ImportDeclaration(node) {
        const specifier = stringValueOf(node.source)
        if (specifier === undefined) return

        if (reachesLucideResolver(specifier)) {
          context.report({ node, messageId: 'resolverImport', data: { specifier } })
          return
        }
        if (!isIconPackage(specifier)) return

        // A side-effect import (`import 'lucide-react'`) binds nothing and can
        // only be there to pull the module in.
        if (node.specifiers.length === 0) {
          context.report({
            node,
            messageId: 'iconSetImport',
            data: { specifier, shape: 'side-effect import' },
          })
          return
        }

        for (const spec of node.specifiers) {
          if (spec.type === 'ImportNamespaceSpecifier') {
            context.report({
              node: spec,
              messageId: 'iconSetImport',
              data: { specifier, shape: 'namespace import' },
            })
            continue
          }
          if (spec.type === 'ImportDefaultSpecifier') {
            context.report({
              node: spec,
              messageId: 'iconSetImport',
              data: { specifier, shape: 'default import' },
            })
            continue
          }
          // Named. `imported` is an Identifier for `{ Icon }` and a Literal for
          // the `{ 'x' as y }` string-key form.
          const imported = (spec as unknown as AnyNode)['imported'] as AnyNode | undefined
          const name =
            imported?.type === 'Identifier'
              ? (imported['name'] as string)
              : (stringValueOf(imported) ?? '')
          if (ALLOWED_NAMED_IMPORTS.has(name)) continue
          context.report({
            node: spec,
            messageId: 'iconSetImport',
            data: { specifier, shape: `named import of \`${name}\`` },
          })
        }
      },

      // A re-export cannot be narrowed to `Icon` reliably (`export * from` names
      // nothing), and island code has no reason to re-export the icon package at
      // all, so every form is reported.
      ExportNamedDeclaration: (node) => reportSpecifier(node, node.source, 're-export'),
      ExportAllDeclaration: (node) => reportSpecifier(node, node.source, 'export-all'),
      ImportExpression: (node) =>
        reportSpecifier(node, (node as unknown as AnyNode)['source'], 'dynamic import'),
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== 'Identifier' || callee['name'] !== 'require') return
        reportSpecifier(node, (node.arguments as readonly unknown[])[0], 'require()')
      },
    }
  },
}

export default rule
