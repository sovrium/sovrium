/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The write runtime stays lazy: `Island Payload Budget`'s fifth assertion.
 *
 * Every write a page makes ends in `applyWrite` (DEC-1667, ADR-068 D4), whose
 * code lives in `src/presentation/islands/runtime/apply-write.ts`, its refresh
 * half `apply-write-refresh.ts`, its row patcher `apply-write-rows.ts` and the
 * application of other people's changes `apply-write-remote.ts` (its own
 * `import()` root, loaded on the first remote change). A page pays for that
 * code only when it writes: the runtime is reached through `import()` from the
 * handful of modules that start a write, and from the reader wrapper
 * `planned-query.ts`, which installs the old write event as an alias of it.
 * `.claude/rules/data-loading.md` §4 makes it a standing rule ("lazy by
 * default"), and the eager closure has almost no headroom.
 *
 * One static value import undoes it, and nothing else notices: lint and the
 * typecheck pass, and the mount ceilings move by the runtime's bytes only on
 * the islands that took the import, inside their headroom. So two halves:
 *
 * - **The build** ({@link checkWriteRuntimeBuild}): each runtime root is built
 *   as an `import()` root of its own (a root that is not found means it was
 *   folded into a static closure); no root is in the eager closure; no OTHER
 *   lazy island has a runtime root in its static mount closure; and no eager
 *   chunk names a runtime root at all, which is how a module that `import()`s
 *   it (`planned-query.ts`, the realtime hook) going eager shows up.
 * - **The source** ({@link checkWriteRuntimeImporters}): outside the runtime's
 *   own files, a module names it only by `import()` (or `import type`), and
 *   only from a file listed in {@link WRITE_RUNTIME_IMPORTERS}. A listed file
 *   that no longer imports it is stale and fails too, which also floors the
 *   walk: an import scan that stopped matching would fail on every row.
 *
 * `apply-write-words.ts` (the catalogue keys and the answer reader, ~1 KB) is
 * deliberately NOT part of the runtime: islands import it statically to word
 * a refusal at the cell, and it pulls nothing in.
 *
 * Not covered: whether the listed importers call it only after a write (a
 * runtime test owns that), and a specifier built at run time.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, posix, relative, sep } from 'node:path'

/** The runtime's `import()` roots, keyed as Island Payload Budget keys a chunk. */
export const WRITE_RUNTIME_ROOTS: readonly string[] = [
  'apply-write',
  'apply-write-refresh',
  'apply-write-remote',
]

/** The runtime's modules, repo-relative without extension: reachable only by `import()`. */
export const WRITE_RUNTIME_MODULES: readonly string[] = [
  'src/presentation/islands/runtime/apply-write',
  // Reached only by `apply-write.ts`; it writes the cache during a write.
  'src/presentation/islands/runtime/apply-write-counts',
  'src/presentation/islands/runtime/apply-write-refresh',
  'src/presentation/islands/runtime/apply-write-rows',
  'src/presentation/islands/runtime/apply-write-remote',
]

/**
 * The modules that may `import()` the write runtime, with why. A new write path
 * joins here in the commit that adds it; a row whose file stopped importing it
 * is stale.
 */
export const WRITE_RUNTIME_IMPORTERS: Readonly<Record<string, string>> = {
  'src/presentation/islands/runtime/planned-query.ts':
    'the reader wrapper installs `sovrium:crud-success` as an alias of applyWrite',
  'src/presentation/islands/hooks/use-field-persistence.ts': 'a field save',
  'src/presentation/islands/data-table/use-add-row-draft.ts': "the grid's new row",
  'src/presentation/islands/data-table/row-actions/row-action-handler.ts': 'a row action',
  'src/presentation/islands/data-table/island/bulk-action-execute.ts': 'a bulk change',
  'src/presentation/islands/calendar/calendar-create-modal.tsx': 'a calendar create',
  'src/presentation/islands/kanban/persist-drop.ts': 'a card dropped in another column',
  'src/presentation/islands/runtime/write-through.ts':
    "a record form's save and delete, a record picker's create",
  'src/presentation/islands/calendar/calendar-handlers.ts':
    'a calendar event dropped on another day',
  'src/presentation/islands/timeline/use-timeline-resize.ts': 'a timeline bar resized',
  'src/presentation/islands/gallery/gallery-card-control.tsx': "a gallery card's own-row toggle",
  'src/presentation/islands/sheet/sheet-client.ts': "a spreadsheet's batch of operations",
  'src/presentation/islands/data-table/paste-preview/paste-records.ts':
    'rows pasted into a grid, and their Undo',
  'src/presentation/islands/data-table/import-csv-dialog/use-import.ts':
    'a CSV import, one write across its chunks',
  'src/presentation/islands/comments/comment-thread-api.ts':
    "a comment thread's post, edit and delete, whose counts read again",
  'src/presentation/islands/navigation/use-work-in.ts':
    'the organisation a person chooses to work in',
  'src/presentation/islands/organization/organization-block.ts':
    'an organisation renamed or closed, its people, its invitations and its keys',
}

const STATIC_RE =
  /(?:^|[\n;])\s*(import|export)\s+(type\s+)?(?:[\w*${}\s,]+?\s+from\s+)?["']([^"']+)["']/g
const DYNAMIC_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g

/** Resolve a relative or `@/` specifier to a repo-relative path without extension. */
export const resolveModule = (importer: string, specifier: string): string | undefined => {
  if (specifier.startsWith('@/')) return `src/${specifier.slice(2)}`.replace(/\.tsx?$/, '')
  if (!specifier.startsWith('.')) return undefined
  return posix.join(posix.dirname(importer), specifier).replace(/\.tsx?$/, '')
}

/** What one source file does with the write runtime. */
export interface RuntimeReach {
  readonly staticValue: readonly string[]
  readonly dynamic: readonly string[]
}

/** The runtime modules a file reaches, split by how. `file` is repo-relative, POSIX. */
export const reachOf = (file: string, source: string): RuntimeReach => {
  const isRuntime = (spec: string): boolean =>
    WRITE_RUNTIME_MODULES.includes(resolveModule(file, spec) ?? '')
  const staticValue = [...source.matchAll(STATIC_RE)]
    .filter((match) => match[2] === undefined && isRuntime(match[3] ?? ''))
    .map((match) => match[3] ?? '')
  const dynamic = [...source.matchAll(DYNAMIC_RE)]
    .filter((match) => isRuntime(match[1] ?? ''))
    .map((match) => match[1] ?? '')
  return { staticValue, dynamic }
}

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })

/** Whether a repo-relative file is one of the runtime's own modules. */
const own = (file: string): boolean => WRITE_RUNTIME_MODULES.includes(file.replace(/\.tsx?$/, ''))

/** The source half: who names the write runtime, and how. `repoRoot` holds `src/`. */
export const checkWriteRuntimeImporters = (repoRoot: string): readonly string[] => {
  const files = sourceFiles(join(repoRoot, 'src', 'presentation')).map((path) =>
    relative(repoRoot, path).split(sep).join('/')
  )
  const reaches = files.map((file) => ({
    file,
    reach: reachOf(file, readFileSync(join(repoRoot, file), 'utf-8')),
  }))
  const statics = reaches
    .filter(({ file, reach }) => !own(file) && reach.staticValue.length > 0)
    .map(
      ({ file, reach }) =>
        `WRITE RUNTIME IMPORTED STATICALLY by ${file} (${reach.staticValue.join(', ')}): every ` +
        `island that reaches this file now downloads applyWrite at mount. Load it with ` +
        `\`await import(...)\` when the write starts.`
    )
  const unlisted = reaches
    .filter(({ file, reach }) => !own(file) && reach.dynamic.length > 0)
    .filter(({ file }) => WRITE_RUNTIME_IMPORTERS[file] === undefined)
    .map(
      ({ file }) =>
        `UNLISTED WRITE RUNTIME IMPORTER ${file}: add it to WRITE_RUNTIME_IMPORTERS in ` +
        `scripts/lib/drift/write-runtime-laziness.ts with the write it starts.`
    )
  const stale = Object.keys(WRITE_RUNTIME_IMPORTERS)
    .filter((file) => !reaches.some((r) => r.file === file && r.reach.dynamic.length > 0))
    .map(
      (file) =>
        `STALE WRITE RUNTIME IMPORTER ${file}: it no longer import()s the write runtime (or is ` +
        `gone). Delete its row in WRITE_RUNTIME_IMPORTERS.`
    )
  return [...statics, ...unlisted, ...stale]
}

/** What the build half reads from Island Payload Budget's walk. */
export interface WriteRuntimeBuild {
  readonly eager: ReadonlySet<string>
  readonly lazyRoots: ReadonlySet<string>
  readonly closureOf: (root: string) => ReadonlySet<string>
  readonly keyOf: (chunkName: string) => string
}

/**
 * A chunk text that IMPORTS a runtime root, dynamically or statically. Bun's
 * modulepreload graph in `island-entry.js` lists every chunk name as a bare
 * string, so a bare name is not an import and is not matched.
 */
const NAMES_ROOT = (key: string): RegExp =>
  new RegExp(`(?:import\\s*\\(\\s*|from\\s*|import\\s*)["']\\./${key}-[a-z0-9]{8}\\.js["']`)

/** The build half: the runtime's roots exist, and no mount and no eager chunk reaches them. */
export const checkWriteRuntimeBuild = (build: WriteRuntimeBuild): readonly string[] => {
  const roots = [...build.lazyRoots].filter((root) =>
    WRITE_RUNTIME_ROOTS.includes(build.keyOf(basename(root)))
  )
  const found = new Set(roots.map((root) => build.keyOf(basename(root))))
  const missing = WRITE_RUNTIME_ROOTS.filter((key) => !found.has(key)).map(
    (key) =>
      `WRITE RUNTIME ROOT \`${key}\` IS NOT AN import() ROOT: no chunk import()s it, so it was ` +
      `folded into a static closure (or renamed: update WRITE_RUNTIME_ROOTS).`
  )
  const eager = roots
    .filter((root) => build.eager.has(root))
    .map((root) => `WRITE RUNTIME \`${basename(root)}\` IS IN THE EAGER CLOSURE.`)
  const mounted = [...build.lazyRoots]
    .filter((root) => !roots.includes(root))
    .flatMap((root) => {
      const closure = build.closureOf(root)
      return roots
        .filter((runtime) => closure.has(runtime))
        .map(
          (runtime) =>
            `WRITE RUNTIME \`${basename(runtime)}\` IS IN THE MOUNT CLOSURE of ` +
            `\`${basename(root)}\`: the island downloads it before anyone writes.`
        )
    })
  const named = [...build.eager]
    .filter((file) => {
      const text = readFileSync(file, 'utf-8')
      return WRITE_RUNTIME_ROOTS.some((key) => NAMES_ROOT(key).test(text))
    })
    .map(
      (file) =>
        `EAGER CHUNK \`${basename(file)}\` NAMES THE WRITE RUNTIME: a module that import()s it ` +
        `(planned-query.ts, the realtime hook) is in the eager closure.`
    )
  return [...missing, ...eager, ...mounted, ...named]
}
