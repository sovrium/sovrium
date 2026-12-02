/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `sovrium init --template <slug> --no-demo` leaves out: the demo a
 * template declares in the `demo` block of its `template.yaml`.
 *
 * The demo is declared, never inferred. `demo.seed` marks the whole `seed/`
 * folder as demo data, and each `demo.paths` entry names one more file, or a
 * folder with everything under it. Nothing else is ever left out, so the
 * template's author decides what is demo by writing it down.
 */

import type { TemplateManifest } from './template-manifest'

/** The folder of seed files a template ships, as a template-relative prefix. */
const SEED_DIR = 'seed'

/** Whether `relPath` is `entry` itself or a file under it (a trailing `/` is optional). */
const isUnder = (relPath: string, entry: string): boolean => {
  const dir = entry.replace(/\/+$/, '')
  return relPath === dir || relPath.startsWith(`${dir}/`)
}

/**
 * Whether a template file (a path relative to the template root) belongs to the
 * demo the manifest declares. A template with no manifest, or no `demo` block,
 * declares no demo, so none of its files is one.
 */
export const isDemoFile = (manifest: TemplateManifest | undefined, relPath: string): boolean => {
  const demo = manifest?.demo
  if (demo === undefined) return false
  if (demo.seed && isUnder(relPath, SEED_DIR)) return true
  return (demo.paths ?? []).some((entry) => isUnder(relPath, entry))
}

/** Whether the manifest declares a demo `--no-demo` could leave out. */
export const declaresDemo = (manifest: TemplateManifest | undefined): boolean =>
  manifest?.demo !== undefined

/** The notice printed when `--no-demo` meets a template that declares no demo. */
export const demoNotice = (slug: string): string =>
  `The ${slug} template has no demo to leave out, so --no-demo changed nothing.`
