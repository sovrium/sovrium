/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page run changes in a config, in two: the pages and the design the
 * config has, edited where they are written, and those it gains, each written
 * in the file the layout gives it (`config-parts-write.ts`).
 */

import { isRecord, type Raw } from '@/domain/kernel/config-parsing/plain-object'
import { withColours, type ColourWrite } from './import-pages-tokens'
import type { PagePatch } from './import-pages-write'

/** The pages of a config's root. */
export const pagesOf = (root: unknown): readonly Raw[] => {
  const pages = isRecord(root) ? root['pages'] : undefined
  return Array.isArray(pages) ? (pages as readonly Raw[]) : []
}

const isDeclared =
  (root: unknown) =>
  (patch: PagePatch): boolean =>
    pagesOf(root).some((page) => page['name'] === patch.name)

/** The parsed root with each patched page entry in its place, and each new page after them. */
export const withPatches = (parsed: unknown, patches: readonly PagePatch[]): Raw => {
  const added = patches.filter((patch) => !isDeclared(parsed)(patch)).map((patch) => patch.entry)
  const pages = pagesOf(parsed).map(
    (page) => patches.find((patch) => patch.name === page['name'])?.entry ?? page
  )
  return { ...(parsed as Raw), pages: [...pages, ...added] }
}

/** The pages and colours of one run, those the config has apart from those it gains. */
export interface PartedChange {
  readonly patches: readonly PagePatch[]
  readonly colours: readonly ColourWrite[]
  /** The config with its new pages, and its first design. */
  readonly add: (app: Raw) => Raw
}

/**
 * Tell what a run edits from what it adds.
 *
 * @param parsed - the config as loaded.
 * @param patches - every page entry the run writes.
 * @param colours - the design colours it writes.
 */
export const partedChange = (
  parsed: unknown,
  patches: readonly PagePatch[],
  colours: readonly ColourWrite[]
): PartedChange => {
  const added = patches.filter((patch) => !isDeclared(parsed)(patch))
  const hasDesign = isRecord(parsed) && isRecord(parsed['design'])
  return {
    patches: patches.filter(isDeclared(parsed)),
    colours: hasDesign ? colours : [],
    add: (app) =>
      withColours(added.length === 0 ? app : withPatches(app, added), hasDesign ? [] : colours),
  }
}
