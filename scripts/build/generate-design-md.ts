/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Codegen: write the repository-root `DESIGN.md` and its sidecar
 * `.impeccable/design.json` from the operator console's config.
 *
 * The root `DESIGN.md` is the record design agents (Impeccable's `detect`,
 * `critique`, `audit`) read for this repository, and the console
 * (`src/admin/app.ts`) is the one app it holds. This generator makes every
 * value-bearing line a derivative of the config, through the same renderers
 * `sovrium design-system --format design-md` uses, and the two
 * `Generated Assets Drift` rows in
 * `scripts/drift/check-generated-assets-drift.ts` fail whenever the committed
 * files differ from a fresh run.
 *
 * ## What a person writes, and where
 *
 * Each of the eight sections closes with a narrative block,
 * `<!-- sovrium:narrative:begin section="…" -->` … `<!-- sovrium:narrative:end -->`.
 * What is written inside one is carried from the committed file into the next run,
 * by section id; everything outside is rewritten. A block that is missing,
 * duplicated or left open stops the run rather than dropping the prose.
 *
 * ## What it does not write
 *
 * It never writes surface briefs or a `PRODUCT.md`: the root `PRODUCT.md` is
 * the product owner's record, written by hand.
 *
 * DESIGN.md is formatted through `bun fmt` (`scripts/lib/format.ts`), so the
 * Format gate and this generator agree byte for byte. It is written FIRST, then
 * the sidecar, so the sidecar is never older than the file it extends.
 *
 * Regenerate after a change to the console's `design`, or to the engine's
 * default design:
 *   bun run build:design-md
 *
 * A committed DESIGN.md that this generator did not write is refused; `--force`
 * adopts it, with every narrative block empty.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import adminApp from '@/admin/app'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import {
  carryNarrativeSlots,
  DESIGN_MD_GENERATED_PREFIX,
  designMdInputOf,
  renderDesignMd,
  renderDesignSidecar,
  type DesignMdSidecarInput,
} from '@/domain/models/app/design/adapters/export'
import { defaultLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { formatText } from '../lib/format'
import type { App } from '@/domain/models/app'

const ROOT = resolve(import.meta.dir, '..', '..')

/** The two files this generator writes, repo-relative, in the order it writes them. */
export const DESIGN_MD_FILE = 'DESIGN.md'
export const DESIGN_SIDECAR_FILE = '.impeccable/design.json'

/** A run that would drop text someone wrote, or overwrite a file it did not write. */
export class DesignMdGenerationError extends Error {
  override readonly name = 'DesignMdGenerationError'
}

/** The two texts a run writes. */
export interface DesignRecords {
  readonly designMd: string
  readonly sidecar: string
}

/** Formats a text as the file at a repo-relative path would be formatted. */
export type FormatFile = (text: string, file: string) => string

/** What the renderers read for one app, as `sovrium design-system --format design-md` reads it. */
export const designInputOf = (app: App): DesignMdSidecarInput =>
  designMdInputOf(app, defaultLanguageTranslator(app.languages))

/** The DESIGN.md text before formatting: fresh, or carrying the committed narrative. */
const designMdText = (rendered: string, previous: string | undefined, force: boolean): string => {
  if (previous === undefined) return rendered
  if (!previous.includes(DESIGN_MD_GENERATED_PREFIX)) {
    if (force) return rendered
    throw new DesignMdGenerationError(
      `${DESIGN_MD_FILE} was not written by this generator, so it is left as it is. ` +
        'Pass --force to adopt it with empty narrative blocks, then move its prose into them.'
    )
  }
  const carried = carryNarrativeSlots(previous, rendered)
  if (carried._tag === 'Carried') return carried.text
  throw new DesignMdGenerationError(
    `The narrative block of section "${carried.section}" is ${carried.problem} in ${DESIGN_MD_FILE}, ` +
      'so what is written in it cannot be kept. Restore its sovrium:narrative markers and run again.'
  )
}

/**
 * The DESIGN.md and sidecar of `app`, carrying the narrative of `previous` (the
 * committed DESIGN.md, if any). Pure but for `format`.
 */
export const renderDesignRecords = (
  app: App,
  previous: string | undefined,
  options: { readonly format: FormatFile; readonly force?: boolean }
): DesignRecords => {
  const input = designInputOf(app)
  const text = designMdText(renderDesignMd(input), previous, options.force ?? false)
  return {
    designMd: options.format(text, DESIGN_MD_FILE),
    sidecar: renderDesignSidecar(input),
  }
}

/** The console's config, decoded as `sovrium design-system` decodes it. */
const decodedConsole = (): App => {
  const decoded = decodeAppConfigObject(adminApp)
  if (!decoded.valid) {
    throw new DesignMdGenerationError(
      `src/admin/app.ts does not decode:\n${decoded.errors.map((e) => `  ${e}`).join('\n')}`
    )
  }
  return decoded.app
}

/** Read a repo-relative file, or `undefined` when there is none. */
const readIfPresent = (file: string): string | undefined => {
  try {
    return readFileSync(resolve(ROOT, file), 'utf8')
  } catch {
    return undefined
  }
}

/** Write a repo-relative file, creating its folder. */
const writeRepoFile = (file: string, text: string): void => {
  const path = resolve(ROOT, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

if (import.meta.main) {
  try {
    const records = renderDesignRecords(decodedConsole(), readIfPresent(DESIGN_MD_FILE), {
      format: (text, file) => formatText(text, file),
      force: process.argv.includes('--force'),
    })
    writeRepoFile(DESIGN_MD_FILE, records.designMd)
    writeRepoFile(DESIGN_SIDECAR_FILE, records.sidecar)
    console.log(`Wrote ${DESIGN_MD_FILE} and ${DESIGN_SIDECAR_FILE} from src/admin/app.ts`)
  } catch (error) {
    printStderr(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
