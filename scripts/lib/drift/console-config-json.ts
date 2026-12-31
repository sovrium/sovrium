/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The operator console's hand-written JSON config: its page sidecars
 * (`src/admin/config/pages/**\/*.page.json`) and its JSON templates
 * (`src/admin/config/components/*.template.json`).
 *
 * The console's pages ARE these files, so a gate that walks the console's
 * source for what it authors — island markers, component literals — must read
 * them, and only them: every other `.json` under `src/` is data (payloads,
 * operation sets, fixtures), not config.
 */

import { walkSync } from './walk'

/** A console page sidecar or JSON template, by file name. */
export const isConsoleConfigJson = (file: string): boolean =>
  /\.(?:page|template)\.json$/.test(file)

/**
 * A console config JSON file as a module a TypeScript AST walk can read. A
 * JSON document is an expression, so `export default (<json>)` parses to the
 * same object literal, with its properties as ordinary property assignments.
 * Line numbers are unchanged: the prefix adds no newline. Any other file comes
 * back as it was.
 */
export const asTypeScriptModule = (file: string, source: string): string =>
  isConsoleConfigJson(file) ? `export default (${source})` : source

/**
 * Every non-test, HAND-WRITTEN source file under `root`: `.ts`/`.tsx` and the
 * console's JSON config, which is the ONLY emitter of several islands
 * (`api-key-manager`, `design-system-rail`). `*.generated.ts` is left out:
 * `embedded-admin-preset.generated.ts` serialises the console, so it repeats
 * the shell's `data-island` once per page, and a generated copy proves nothing
 * about a source walker.
 */
export const collectHandWrittenSources = (root: string): readonly string[] =>
  walkSync({ root, extensions: ['.ts', '.tsx', '.json'], excludeTests: true }).filter(
    (file) =>
      !/\.generated\.tsx?$/.test(file) && (!file.endsWith('.json') || isConsoleConfigJson(file))
  )
