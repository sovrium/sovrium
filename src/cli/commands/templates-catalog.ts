/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The template catalogue the binary embeds — `src/templates/catalog.json` — read
 * and decoded in ONE place.
 *
 * `sovrium init` reads it for the names `--template` accepts and for which of
 * them grow a `public/`; `sovrium templates` reads it to print the list. Both
 * go through {@link readEmbeddedTemplateCatalog}, so the list a developer is
 * shown and the names `init` accepts can never disagree.
 *
 * The file's key order is the gallery order, and the decode keeps it: callers
 * iterate `Object.entries` of the result and get the catalogue order back.
 *
 * A catalogue that is missing or does not decode is a BUILD defect — the file
 * is committed and embedded at build time — so the failure carries a message
 * naming what is wrong, and the CLI reports it and exits 1.
 */

import { readFileSync } from 'node:fs'
import { Data, Effect, Schema } from 'effect'
import { ImportSourceToolSchema } from '@/domain/models/import/import-source'
import { embeddedTemplateRootFile } from '@/infrastructure/assets/embedded-static-assets'
import { TEMPLATE_NEEDS } from './templates-needs'
import type { ImportSourceTool } from '@/domain/models/import/import-source'

/**
 * The skeleton a template is generated from. `none` is a template with a tree
 * of its own; the hand-written starter declares no archetype at all.
 */
export const TEMPLATE_ARCHETYPES = ['tables-base', 'automations', 'forms', 'none'] as const

/** What a template does, in one language: a short name and one sentence. */
const TemplateJobTextSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  does: Schema.NonEmptyString,
})

/**
 * What a template does, in words its reader uses: the need it answers (absent
 * when it is not offered by need), and its name and sentence in English and
 * French.
 */
const TemplateJobsSchema = Schema.Struct({
  need: Schema.optionalKey(Schema.Literals(TEMPLATE_NEEDS)),
  en: TemplateJobTextSchema,
  fr: TemplateJobTextSchema,
})

/**
 * One catalogue entry. Required: `name`, `description`, `category`, `topics`,
 * and `jobs` (what the template does, by need; the catalogue is generated and
 * every entry carries it). Optional:
 *
 * - `headless` — an API or MCP template, with no `public/` (see
 *   {@link isHeadlessEntry}).
 * - `archetype` — the skeleton the template is generated from.
 * - `importFrom` — the `sovrium import` tools whose data this template is the
 *   landing place for; `sovrium init <dir> --from <tool>:…` picks the template
 *   whose list holds the tool ({@link templateForImportTool}).
 * - `replaces` — earlier template names this one took over from, listed by
 *   `sovrium templates --json`; `init` never opens a template by one of them.
 * - the former names — every name this template shipped under before a rename;
 *   `init` still opens it by one of them, with a notice, in the release that
 *   brings the job names. All of them stop together at the next minor release,
 *   and move to `replaces`. Never listed.
 * - `ready` — the template passed the ready-to-use bar. Read by the desktop app,
 *   never listed.
 * - `bringIn` — the path of the page where a person brings their own data in.
 *   Read by the desktop app, never listed.
 */
const TemplateCatalogEntrySchema = Schema.Struct({
  name: Schema.NonEmptyString,
  description: Schema.NonEmptyString,
  category: Schema.NonEmptyString,
  topics: Schema.NonEmptyArray(Schema.String),
  headless: Schema.optionalKey(Schema.Boolean),
  archetype: Schema.optionalKey(Schema.Literals(TEMPLATE_ARCHETYPES)),
  importFrom: Schema.optionalKey(Schema.Array(ImportSourceToolSchema)),
  replaces: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  formerly: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  ready: Schema.optionalKey(Schema.Literal(true)),
  bringIn: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^\/\S*$/))),
  jobs: TemplateJobsSchema,
})

/** The catalogue: template slug → entry, in gallery order. */
export const TemplateCatalogSchema = Schema.Record(Schema.String, TemplateCatalogEntrySchema)

export type TemplateCatalogEntry = typeof TemplateCatalogEntrySchema.Type
export type TemplateCatalog = typeof TemplateCatalogSchema.Type

/** The embedded catalogue is missing, unreadable or malformed. */
export class TemplateCatalogError extends Data.TaggedError('TemplateCatalogError')<{
  readonly message: string
}> {}

/** The manifest key the catalogue is embedded under. */
const CATALOG_KEY = 'catalog.json'

/**
 * Whether a template is headless — an API or an MCP server rather than a
 * website, so its scaffold grows no `public/`.
 *
 * The catalogue's own `headless` flag decides. An entry that does not carry
 * the flag falls back to its `headless` topic, which every headless template
 * already lists; the fallback is harmless once every headless entry carries
 * the flag, and keeps an entry written without it from silently turning into
 * a website.
 */
export const isHeadlessEntry = (
  entry: Pick<TemplateCatalogEntry, 'headless'> & { readonly topics: readonly string[] }
): boolean => entry.headless ?? entry.topics.includes('headless')

/**
 * The template an import from `tool` lands in: the first catalogue entry, in
 * gallery order, whose `importFrom` holds the tool. `undefined` when no
 * template declares it, so the caller can say so instead of guessing.
 */
export const templateForImportTool = (
  catalog: TemplateCatalog,
  tool: ImportSourceTool
): string | undefined =>
  Object.entries(catalog).find(([, entry]) => entry.importFrom?.includes(tool) === true)?.[0]

/**
 * Decode catalogue text. Pure: the reader below and the unit tests share it.
 */
export const decodeTemplateCatalog = (
  text: string
): Effect.Effect<TemplateCatalog, TemplateCatalogError> =>
  Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: (cause) =>
      new TemplateCatalogError({ message: `The template catalogue is not JSON: ${String(cause)}` }),
  }).pipe(
    Effect.flatMap((raw) => Schema.decodeUnknownEffect(TemplateCatalogSchema)(raw)),
    Effect.mapError((error) =>
      error instanceof TemplateCatalogError
        ? error
        : new TemplateCatalogError({
            message: `The template catalogue does not decode: ${error.message}`,
          })
    )
  )

/**
 * Read and decode the catalogue the binary embeds.
 *
 * The read is synchronous on purpose: `Bun`'s `node:fs` resolves the
 * `$bunfs/...` path of the compiled binary as it resolves a real path in dev,
 * and `init` consults the catalogue from synchronous validation code.
 */
export const readEmbeddedTemplateCatalog: Effect.Effect<TemplateCatalog, TemplateCatalogError> =
  Effect.suspend(() => {
    const path = embeddedTemplateRootFile(CATALOG_KEY)
    if (path === undefined)
      return Effect.fail(
        new TemplateCatalogError({
          message: `The binary embeds no ${CATALOG_KEY}: this build is incomplete.`,
        })
      )
    return Effect.try({
      try: () => readFileSync(path, 'utf8'),
      catch: (cause) =>
        new TemplateCatalogError({
          message: `The embedded ${CATALOG_KEY} cannot be read: ${String(cause)}`,
        }),
    }).pipe(Effect.flatMap(decodeTemplateCatalog))
  }).pipe(Effect.withSpan('cli.templates.readCatalog'))
