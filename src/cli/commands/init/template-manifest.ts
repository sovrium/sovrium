/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `template.yaml` — the one file of hand-written prose a template directory
 * keeps beside its config.
 *
 * `sovrium init --template <slug>` and the release's mirror publisher both
 * render a template's wrapper files (`CLAUDE.md`, `.env.example`, and on the
 * mirror `README.md` and `LICENSE`) from this manifest, the facts of the
 * template's own config and the engine's constants. Neither exit copies the
 * manifest itself into what it produces.
 *
 * Fields, in the order a template writes them: `title`, `tagline`, `intro`,
 * `audience` (one or two sentences saying who the template is for, in plain
 * present tense), `glance[]` (markdown bullets), `glanceClose` (the sentence closing "This app
 * at a glance"), optional `sections[]` (`CLAUDE.md` sections between the glance
 * and "Working on this app with an AI assistant"), `assistant`, `whatsInside`,
 * optional `readmeSections[]` (README sections after "What's inside"),
 * optional `whatToTry`, `env[]`: the variables the template reads that the
 * generated `.env.example` does not already describe, or describes
 * differently, then two optional blocks a tool-named template carries:
 *
 * - `demo` — what the template's demo adds on top of the app itself, which
 *   `sovrium init` leaves out when asked to scaffold without the demo: `seed` (the template ships demo
 *   records), optional `glance` (one markdown bullet describing the demo,
 *   printed with "This app at a glance" only when the demo is kept) and
 *   optional `paths[]` (template-relative files or directories that exist
 *   only for the demo, `config/pages/demo-tour.yaml` or `public/demo/`).
 * - `migrate` — how to bring the tool's own data in, rendered as the
 *   "Coming from <tool>" section: `tool` (the tool's display name), optional
 *   `fetch` (the `sovrium import fetch` source, `airtable:<base-id>`),
 *   optional `tokenEnv` (the variable holding the tool's API token, an
 *   environment-variable name), `steps[]` (the commands or actions, in order)
 *   and optional `notes` (what the import reports instead of converting).
 *
 * Index data (`name`, `description`, `category`, `topics`, and for a
 * tool-named template `archetype`, `importFrom` and `replaces`) stays in
 * `catalog.json`.
 */

import { Data, Result, Schema } from 'effect'

const TemplateSectionSchema = Schema.Struct({
  heading: Schema.String,
  body: Schema.String,
})

/**
 * One line of text. A section title and an example value are printed on a
 * single commented line of `.env.example`; a newline inside either would end
 * the comment and write an active `NAME=value` line into the user's file.
 */
const SingleLineString = Schema.String.check(Schema.isPattern(/^[^\r\n]*$/))

/** An environment-variable name: upper case, digits and underscores, opening with a letter. */
const EnvNameString = Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9_]*$/))

const TemplateEnvEntrySchema = Schema.Struct({
  name: EnvNameString,
  section: SingleLineString,
  description: Schema.String,
  example: Schema.optionalKey(SingleLineString),
})

const TemplateDemoSchema = Schema.Struct({
  seed: Schema.Boolean,
  glance: Schema.optionalKey(Schema.String),
  paths: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
})

const TemplateMigrateSchema = Schema.Struct({
  tool: Schema.NonEmptyString,
  fetch: Schema.optionalKey(Schema.NonEmptyString),
  tokenEnv: Schema.optionalKey(EnvNameString),
  steps: Schema.Array(Schema.String),
  notes: Schema.optionalKey(Schema.String),
})

export const TemplateManifestSchema = Schema.Struct({
  title: Schema.String,
  tagline: Schema.String,
  intro: Schema.String,
  audience: Schema.String,
  glance: Schema.Array(Schema.String),
  glanceClose: Schema.String,
  sections: Schema.optionalKey(Schema.Array(TemplateSectionSchema)),
  assistant: Schema.String,
  whatsInside: Schema.String,
  readmeSections: Schema.optionalKey(Schema.Array(TemplateSectionSchema)),
  whatToTry: Schema.optionalKey(Schema.String),
  env: Schema.Array(TemplateEnvEntrySchema),
  demo: Schema.optionalKey(TemplateDemoSchema),
  migrate: Schema.optionalKey(TemplateMigrateSchema),
})

export type TemplateManifest = typeof TemplateManifestSchema.Type
export type TemplateSection = typeof TemplateSectionSchema.Type
export type TemplateEnvEntry = typeof TemplateEnvEntrySchema.Type
export type TemplateMigrate = typeof TemplateMigrateSchema.Type

/** The file name of the manifest inside `src/templates/<slug>/`. */
export const TEMPLATE_MANIFEST_FILE = 'template.yaml'

/** A `template.yaml` that is not YAML, or not the manifest shape. */
export class TemplateManifestError extends Data.TaggedError('TemplateManifestError')<{
  readonly message: string
}> {}

const decodeManifest = Schema.decodeUnknownResult(TemplateManifestSchema)

const parseYaml = (text: string): Result.Result<unknown, TemplateManifestError> => {
  try {
    return Result.succeed(Bun.YAML.parse(text) as unknown)
  } catch (error) {
    return Result.fail(
      new TemplateManifestError({
        message: `template.yaml is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
      })
    )
  }
}

/** Parse and decode a `template.yaml`, failing with a {@link TemplateManifestError}. */
export const decodeTemplateManifest = (
  text: string
): Result.Result<TemplateManifest, TemplateManifestError> =>
  Result.flatMap(parseYaml(text), (parsed) =>
    Result.mapError(
      decodeManifest(parsed),
      (issue) =>
        new TemplateManifestError({
          message: `template.yaml does not match the manifest shape: ${String(issue)}`,
        })
    )
  )
