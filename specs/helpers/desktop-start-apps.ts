/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TEMPLATE_NEEDS } from '@/cli/commands/templates-needs'
import { templatesDir } from '@/specs/fixtures/templates'

/**
 * The apps Welcome lists, as the native side answers them
 * (`start_ready_list`, `start_catalogue_list`), built from the shipped
 * catalogue (`src/templates/catalog.json`): a template added there is covered
 * by the desktop specs with no edit here. The native side builds the same
 * answer from the same file (`desktop/src-tauri/src/start_doors.rs`, proved by
 * its own `cargo test`): every entry whose `jobs` names a need, grouped in the
 * order of the needs, in the interface's language.
 */

export type StartLocale = 'en' | 'fr'

/** One app of a list: its slug, its job's name and one sentence on what it does. */
export interface StartApp {
  readonly id: string
  readonly name: string
  readonly does: string
}

/** One need and its apps. */
export interface StartGroup {
  readonly need: string
  readonly apps: readonly StartApp[]
}

interface JobText {
  readonly name: string
  readonly does: string
}

interface CatalogueEntry {
  readonly jobs: { readonly need?: string; readonly en: JobText; readonly fr: JobText }
}

const catalogue = (): Readonly<Record<string, CatalogueEntry>> =>
  JSON.parse(readFileSync(join(templatesDir(), 'catalog.json'), 'utf-8')) as Readonly<
    Record<string, CatalogueEntry>
  >

/** The apps of the catalogue offered by need, grouped, in `locale`; only the `slugs` when given. */
export function startAppsByNeed(
  locale: StartLocale = 'en',
  slugs?: readonly string[]
): readonly StartGroup[] {
  const offered = Object.entries(catalogue()).filter(([, entry]) => entry.jobs.need !== undefined)
  // The floor: a catalogue that did not parse, or lost its needs, must not read as an empty list.
  if (offered.length < 5) throw new Error('The template catalogue offers almost no app by need.')
  const unknown = (slugs ?? []).filter((slug) => !offered.some(([each]) => each === slug))
  if (unknown.length > 0) throw new Error(`Not offered by need: ${unknown.join(', ')}`)
  return TEMPLATE_NEEDS.map((need) => ({
    need,
    apps: offered
      .filter(([slug, entry]) => entry.jobs.need === need && (slugs?.includes(slug) ?? true))
      .map(([id, entry]) => ({ id, name: entry.jobs[locale].name, does: entry.jobs[locale].does })),
  })).filter((group) => group.apps.length > 0)
}

/** Every app of `groups`, in the order they are listed. */
export const appsOf = (groups: readonly StartGroup[]): readonly StartApp[] =>
  groups.flatMap((group) => group.apps)

/** The app a catalogue slug names. */
export function startApp(slug: string, locale: StartLocale = 'en'): StartApp {
  const [app] = appsOf(startAppsByNeed(locale, [slug]))
  if (app === undefined) throw new Error(`Not offered by need: ${slug}`)
  return app
}
