/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-raw-record-write-import`
 *
 * One road writes a record (DEC-396, `docs/user-stories/decisions.md`). The
 * raw write programs — `createRecordProgram`, `updateRecordProgram`,
 * `deleteRecordProgram`, `permanentlyDeleteRecordProgram`,
 * `restoreRecordProgram`, `batchCreateProgram`, `batchUpdateProgram`,
 * `batchDeleteProgram`, `batchRestoreProgram`, `upsertProgram` — persist a row
 * and nothing else. The record orchestrations
 * (`src/application/use-cases/tables/record-*-orchestration.ts`) wrap them with
 * every side effect a write carries: the webhook outbox, the record
 * automations, the change announcement. A door that imports a raw program
 * writes a record QUIETLY — no webhook leaves, no automation starts — and
 * nothing at runtime says so. That is how the six divergent write roads of the
 * L7 audit came to exist, each one correct about the row and wrong about
 * everything around it.
 *
 * WHAT IT REPORTS
 * ---------------
 * Any module-level reach into the three DEFINING modules
 * (`write-record-programs.ts`, `record-lifecycle-programs.ts`,
 * `batch-operations.ts` under `src/application/use-cases/tables/`), resolved
 * from a relative (`./`, `../`) or `@/` alias specifier, from a file that is
 * not on the allowlist below:
 *
 * - a static import of a value binding;
 * - a namespace import (`import * as P`) — its names cannot be checked;
 * - a re-export (`export { x } from`, `export * from`) — anywhere, the
 *   allowlisted files included, because a re-export from an orchestration
 *   would hand the raw program to every importer of that orchestration;
 * - a dynamic `import()`.
 *
 * Inside an allowlisted file it also reports the cheap laundering shapes: a
 * local `export { createRecordProgram }` of an imported raw binding, and
 * `export const x = createRecordProgram`. An allowlisted file importing a
 * program it is NOT allowlisted for is reported too: the allowlist is per
 * NAME, not per file.
 *
 * Type-only imports are silent — `typeof createRecordProgram` writes nothing.
 *
 * THE ALLOWLIST
 * -------------
 * Each orchestration imports exactly the programs it wraps. `src/cli/commands/seed/write.ts`
 * is the one NAMED silent exception: seeding and backup restore load data an
 * operator already holds, and firing a webhook per seeded row would replay the
 * whole dataset at every subscriber. The defining modules are exempt from the
 * rule entirely.
 *
 * WHAT IT DOES NOT SEE
 * --------------------
 * - A specifier it cannot resolve to a repo path (a bare package name, a
 *   `require`). None of these exist for an application module.
 * - Laundering through a local alias that is not exported in the same
 *   declaration (`const w = createRecordProgram; export { w }`) — the
 *   orchestrations are small and reviewed; the direct shapes are covered.
 * - The repository write methods themselves — a use-case that does
 *   `(yield* TableRepository).createRecord(...)` skips the programs AND the
 *   orchestrations. That half is `sovrium/no-direct-record-repository-write`.
 *
 * WHY NOT `no-restricted-imports`
 * -------------------------------
 * `no-restricted-imports` is declared eight times across `eslint/` and flat
 * config is last-write-wins per rule key: a ninth block over `src/**` would
 * delete the layer-purity restrictions of whichever block it overlaps, and a
 * per-file allow entry is a separate config object that would REPLACE (not
 * extend) the patterns for that file. It also matches specifier STRINGS, so
 * `./write-record-programs` and `@/application/use-cases/tables/write-record-programs`
 * would need separate, path-relative patterns. A distinct rule key resolves
 * the specifier once and composes with all eight.
 */

import { isAbsolute, posix, relative, resolve } from 'node:path'
import type { Rule } from 'eslint'

/** Repo-relative module path (no extension) → the raw write programs it defines. */
export const DEFINING_MODULES: Readonly<Record<string, readonly string[]>> = {
  'src/application/use-cases/tables/write-record-programs': [
    'createRecordProgram',
    'updateRecordProgram',
  ],
  'src/application/use-cases/tables/record-lifecycle-programs': [
    'deleteRecordProgram',
    'permanentlyDeleteRecordProgram',
    'restoreRecordProgram',
  ],
  'src/application/use-cases/tables/batch-operations': [
    'batchCreateProgram',
    'batchUpdateProgram',
    'batchDeleteProgram',
    'batchRestoreProgram',
    'upsertProgram',
  ],
}

/** Repo-relative file path → the raw programs that file may import. */
export const ALLOWLIST: Readonly<Record<string, readonly string[]>> = {
  'src/application/use-cases/tables/record-create-orchestration.ts': ['createRecordProgram'],
  'src/application/use-cases/tables/record-update-orchestration.ts': ['updateRecordProgram'],
  'src/application/use-cases/tables/record-delete-orchestration.ts': [
    'deleteRecordProgram',
    'permanentlyDeleteRecordProgram',
  ],
  'src/application/use-cases/tables/record-restore-orchestration.ts': ['restoreRecordProgram'],
  'src/application/use-cases/tables/record-batch-orchestration.ts': [
    'batchCreateProgram',
    'batchUpdateProgram',
    'batchDeleteProgram',
    'batchRestoreProgram',
    'upsertProgram',
  ],
  // The named silent exception: seed and backup restore stay silent.
  'src/cli/commands/seed/write.ts': ['createRecordProgram', 'updateRecordProgram', 'upsertProgram'],
}

const CODE_EXTENSION = /\.(?:ts|tsx|js|mjs|cjs)$/

/** The linted file as a repo-relative POSIX path. */
export const repoPathOf = (filename: string, cwd: string): string => {
  const absolute = isAbsolute(filename) ? filename : resolve(cwd, filename)
  return relative(cwd, absolute).replaceAll('\\', '/')
}

/**
 * The repo-relative module a specifier names, extension and `/index` stripped,
 * or `undefined` when it is not a path this rule can resolve (a bare package).
 * Exported for direct testing: resolution is the rule's whole precision.
 */
export const resolveSpecifier = (specifier: string, fromRepoPath: string): string | undefined => {
  const normalized = specifier.replaceAll('\\', '/')
  const joined = normalized.startsWith('@/')
    ? posix.join('src', normalized.slice(2))
    : normalized.startsWith('./') || normalized.startsWith('../')
      ? posix.join(posix.dirname(fromRepoPath), normalized)
      : undefined
  if (joined === undefined) return undefined
  return joined.replace(CODE_EXTENSION, '').replace(/\/index$/, '')
}

/** The defining module's repo path when the specifier reaches one. */
const definingModuleOf = (specifier: string, fromRepoPath: string): string | undefined => {
  const target = resolveSpecifier(specifier, fromRepoPath)
  return target !== undefined && target in DEFINING_MODULES ? target : undefined
}

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

const stringValueOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | null | undefined
  if (!candidate || candidate.type !== 'Literal') return undefined
  const value = candidate['value']
  return typeof value === 'string' ? value : undefined
}

const nameOf = (node: unknown): string | undefined => {
  const candidate = node as AnyNode | undefined
  if (candidate === undefined) return undefined
  if (candidate.type === 'Identifier') return candidate['name'] as string
  return stringValueOf(candidate)
}

const MESSAGE_TAIL =
  'Write through the record orchestrations (`record-*-orchestration.ts`, or the `*WithSideEffects` roads in `record-write-roads.ts`) so webhooks and record automations fire. A raw write program persists the row and nothing else: no webhook leaves, no automation starts, and nothing says so. Only the orchestrations and the seed writer (a named silent exception) may import it.'

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow importing the raw record write programs outside the record orchestrations, so every write fires its webhooks and record automations.',
      recommended: true,
    },
    schema: [],
    messages: {
      rawImport: `Imports the raw record write program \`{{name}}\` from \`{{specifier}}\`. ${MESSAGE_TAIL}`,
      opaqueImport: `Reaches into the raw record write module \`{{specifier}}\` through a namespace import, \`export *\` or a dynamic \`import()\`, so the names it takes cannot be checked. ${MESSAGE_TAIL}`,
      reExport: `Re-exports the raw record write program \`{{name}}\`, handing it to every importer of this module. ${MESSAGE_TAIL}`,
    },
  },

  create(context) {
    const self = repoPathOf(context.filename, context.cwd)
    if (self.replace(CODE_EXTENSION, '') in DEFINING_MODULES) return {}
    const allowed = new Set(ALLOWLIST[self] ?? [])
    /** Local names bound to an imported raw program in this file. */
    const rawLocals = new Set<string>()

    const isTypeOnly = (node: AnyNode): boolean =>
      node['importKind'] === 'type' || node['exportKind'] === 'type'

    return {
      ImportDeclaration(node) {
        const specifier = stringValueOf(node.source)
        if (specifier === undefined) return
        const target = definingModuleOf(specifier, self)
        if (target === undefined || isTypeOnly(node as unknown as AnyNode)) return
        for (const spec of node.specifiers) {
          const s = spec as unknown as AnyNode
          if (isTypeOnly(s)) continue
          if (spec.type !== 'ImportSpecifier') {
            context.report({ node: spec, messageId: 'opaqueImport', data: { specifier } })
            continue
          }
          const name = nameOf(spec.imported) ?? '?'
          rawLocals.add(spec.local.name)
          if (!allowed.has(name)) {
            context.report({ node: spec, messageId: 'rawImport', data: { name, specifier } })
          }
        }
      },
      ImportExpression(node) {
        const specifier = stringValueOf((node as unknown as AnyNode)['source'])
        if (specifier === undefined || definingModuleOf(specifier, self) === undefined) return
        context.report({ node, messageId: 'opaqueImport', data: { specifier } })
      },
      ExportAllDeclaration(node) {
        const specifier = stringValueOf(node.source)
        if (specifier === undefined || definingModuleOf(specifier, self) === undefined) return
        if (isTypeOnly(node as unknown as AnyNode)) return
        context.report({ node, messageId: 'opaqueImport', data: { specifier } })
      },
      ExportNamedDeclaration(node) {
        if (isTypeOnly(node as unknown as AnyNode)) return
        const specifier = stringValueOf(node.source)
        if (specifier !== undefined) {
          if (definingModuleOf(specifier, self) === undefined) return
          for (const spec of node.specifiers) {
            if (isTypeOnly(spec as unknown as AnyNode)) continue
            const name = nameOf(spec.local) ?? '?'
            context.report({ node: spec, messageId: 'reExport', data: { name } })
          }
          return
        }
        // Local re-export of an imported raw binding: `export { createRecordProgram }`.
        for (const spec of node.specifiers) {
          const local = nameOf(spec.local)
          if (local !== undefined && rawLocals.has(local)) {
            context.report({ node: spec, messageId: 'reExport', data: { name: local } })
          }
        }
        // `export const x = createRecordProgram`.
        const declaration = node.declaration as AnyNode | null | undefined
        if (declaration?.type !== 'VariableDeclaration') return
        for (const declarator of declaration['declarations'] as readonly AnyNode[]) {
          const init = declarator['init'] as AnyNode | null | undefined
          const local = init?.type === 'Identifier' ? (init['name'] as string) : undefined
          if (local !== undefined && rawLocals.has(local)) {
            context.report({
              node: declarator as never,
              messageId: 'reExport',
              data: { name: local },
            })
          }
        }
      },
    }
  },
}

export default rule
