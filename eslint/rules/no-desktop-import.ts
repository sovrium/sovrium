/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-desktop-import`
 *
 * `src/` never imports from `desktop/`
 * ([ADR-092](../../docs/architecture/decisions/092-desktop-ai-chat-editor.md) A2).
 *
 * The desktop shell is a separate program: its own `package.json`, lockfile,
 * compiler options and release cadence. It compiles an allow-listed set of
 * engine modules, so the dependency has one direction. An import the other way
 * would put a Tauri front end in the server binary, resolve its packages from
 * `desktop/node_modules` (absent from CI's engine jobs and from the container),
 * and escape this linter, which does not read `desktop/**`.
 *
 * The other direction, what the shell may take from `src/`, is held over the
 * whole build closure by `desktop/vite-plugin-engine-source.ts`.
 *
 * WHAT IT MATCHES
 * ---------------
 * A static or type-only import, a re-export, a dynamic `import()`, a
 * `typeof import()` type and a `require()` whose specifier RESOLVES into the
 * root `desktop/` folder: relative to the importing file, through a path alias,
 * from the repository root, or as an absolute path; and the shell's own package
 * name.
 *
 * It resolves rather than looking for a `desktop` segment, because the engine
 * has modules of that name (`@/domain/models/process-env/desktop`).
 *
 * NOT COVERED: a file READ by path (`readFileSync`). The engine's tests read
 * `desktop/src-tauri/computer-channel-vectors.json`, the contract both programs
 * replay, and that is not a dependency on the shell's code.
 *
 * WHY NOT `no-restricted-imports`: `no-vendor-import.ts` says it. That key is
 * already declared per layer, flat config keeps only the last declaration, and
 * a glob over specifiers could not tell the two `desktop` apart.
 */

import { isAbsolute, posix } from 'node:path'
import { toRepoPath } from './no-local-html-escaper'
import type { Rule } from 'eslint'

/**
 * `tsconfig.json`'s path aliases as prefix → folder, the most specific first.
 * `no-desktop-import.test.ts` holds this equal to the file, so an alias added
 * there cannot open a way in that this rule does not follow.
 */
export const PATH_ALIASES: readonly (readonly [string, string])[] = [
  ['@/specs/', 'specs/'],
  ['@/', 'src/'],
]

/** The shell's package name (`desktop/package.json`). */
export const DESKTOP_PACKAGE = 'sovrium-desktop'

const isWithin = (path: string, root: string): boolean =>
  path === root || path.startsWith(`${root}/`)

/** The repo-relative path a specifier names; a bare package name comes back as it is. */
const resolveSpecifier = (specifier: string, importer: string, cwd: string): string => {
  const normal = specifier.replaceAll('\\', '/')
  if (/^\.\.?(?:\/|$)/.test(normal)) return posix.join(posix.dirname(importer), normal)
  if (isAbsolute(specifier) || normal.startsWith('/'))
    return toRepoPath(posix.normalize(normal), cwd)
  const alias = PATH_ALIASES.find(([prefix]) => normal.startsWith(prefix))
  return posix.normalize(alias === undefined ? normal : alias[1] + normal.slice(alias[0].length))
}

/** Whether `specifier`, written in the repo-relative file `importer`, reaches the shell. */
export const reachesDesktop = (specifier: string, importer: string, cwd: string): boolean => {
  const target = resolveSpecifier(specifier, importer, cwd)
  return isWithin(target, 'desktop') || isWithin(target, DESKTOP_PACKAGE)
}

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The text of a string literal, or of a template literal with nothing interpolated. */
const textOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | null | undefined
  if (candidate?.type === 'Literal') {
    return typeof candidate['value'] === 'string' ? candidate['value'] : undefined
  }
  // `typeof import('x')` holds its specifier in a literal TYPE under some parser versions.
  if (candidate?.type === 'TSLiteralType') return textOf(candidate['literal'])
  if (candidate?.type !== 'TemplateLiteral') return undefined
  const quasis = candidate['quasis'] as readonly { readonly value: { readonly cooked?: string } }[]
  return quasis.length === 1 ? quasis[0]?.value.cooked : undefined
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow importing the desktop shell (`desktop/`) from the engine.',
      recommended: true,
      url: 'https://github.com/sovrium/sovrium/blob/main/docs/architecture/decisions/092-desktop-ai-chat-editor.md',
    },
    schema: [],
    messages: {
      desktopImport:
        '`{{specifier}}` is in `desktop/`, a separate program the engine never imports (ADR-092 A2). Move the shared code into `src/` and let the shell compile it from there: its allow-list is in `desktop/vite-plugin-engine-source.ts`.',
    },
  },

  create(context) {
    const importer = toRepoPath(context.filename, context.cwd)
    const report = (node: unknown, source: unknown): void => {
      const specifier = textOf(source)
      if (specifier === undefined || !reachesDesktop(specifier, importer, context.cwd)) return
      context.report({ node: node as never, messageId: 'desktopImport', data: { specifier } })
    }

    return {
      ImportDeclaration: (node) => report(node, node.source),
      ImportExpression: (node) => report(node, node.source),
      ExportNamedDeclaration: (node) => report(node, node.source),
      ExportAllDeclaration: (node) => report(node, node.source),
      TSImportType: (node: AnyNode) => report(node, node['source'] ?? node['argument']),
      TSExternalModuleReference: (node: AnyNode) => report(node, node['expression']),
      CallExpression(node) {
        const callee = node.callee as unknown as AnyNode
        if (callee.type !== 'Identifier' || callee['name'] !== 'require') return
        report(node, node.arguments[0])
      },
    }
  },
}

export default rule
