/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  contentDirDeclarations,
  markdownFileDeclarations,
  missingContentDirWarning,
  missingMarkdownFileWarning,
  outsideContentDirWarning,
  outsideMarkdownFileWarning,
} from '@/domain/models/app/pages/markdown-source-file-service'
import {
  heldPageFileWarning,
  pageFileDeclarations,
} from '@/domain/models/app/pages/page-file-declarations-service'
import { heldWithin, projectFileState } from '@/infrastructure/filesystem/project-files'
import type { App } from '@/domain/models/app'

type Env = Readonly<Record<string, string | undefined>>

/**
 * The warnings for every path a page reads that is not there, that leads outside
 * the app, or that is no content of it: below a name starting with a dot, or in
 * the data directory, the one the app's own environment names. Resolved from
 * `projectDir`, as the server resolves it.
 */
export const pageFileWarnings = async (
  app: App,
  projectDir: string,
  processEnv: Env = process.env
): Promise<readonly string[]> => {
  const declarations = pageFileDeclarations(app)
  if (declarations.length === 0) return []
  const { appDatabaseEnv } = await import('./app-prelude-record-counts')
  const env = await appDatabaseEnv(projectDir, processEnv)
  const held = await Promise.all(
    declarations.map(async (declaration) => {
      const location = await heldWithin(projectDir, declaration.path, env)
      return location === undefined ? [] : [heldPageFileWarning(declaration, location)]
    })
  )
  return [...held.flat(), ...(await missingMarkdownFileWarnings(app.pages, projectDir, env))]
}

/**
 * The warnings for every page whose `markdown.file` names a file that is not
 * there, or that leads outside the app, resolved from `projectDir` as the
 * server resolves it.
 *
 * A warning and never a refusal: the server serves such a page without its
 * body rather than failing, so the config still validates and still bundles.
 * A `contentDir` is checked by {@link missingContentDirWarnings}.
 */
const missingMarkdownFileWarnings = async (
  pages: Parameters<typeof markdownFileDeclarations>[0] &
    Parameters<typeof contentDirDeclarations>[0],
  projectDir: string,
  env: Env
): Promise<readonly string[]> => {
  const warnings = await Promise.all(
    markdownFileDeclarations(pages).map(async (declaration) => {
      const state = await projectFileState(projectDir, declaration.file, 'file', env)
      if (state === 'present' || (await heldWithin(projectDir, declaration.file, env))) return []
      return state === 'outside'
        ? [outsideMarkdownFileWarning(declaration)]
        : [missingMarkdownFileWarning(declaration)]
    })
  )
  return [...warnings.flat(), ...(await missingContentDirWarnings(pages, projectDir, env))]
}

/**
 * The warnings for every `contentDir` whose directory is not there, or leads
 * outside the app. The server answers every address of such a page with its
 * 404, so the config is not wrong (a translation may not be written yet) but the
 * gap is worth one line. A directory that exists with nothing in it is not
 * warned about.
 */
const missingContentDirWarnings = async (
  pages: Parameters<typeof contentDirDeclarations>[0],
  projectDir: string,
  env: Env
): Promise<readonly string[]> => {
  const warnings = await Promise.all(
    contentDirDeclarations(pages).map(async (declaration) => {
      const state = await projectFileState(projectDir, declaration.directory, 'directory', env)
      if (state === 'present' || (await heldWithin(projectDir, declaration.directory, env)))
        return []
      return state === 'outside'
        ? [outsideContentDirWarning(declaration)]
        : [missingContentDirWarning(declaration)]
    })
  )
  return warnings.flat()
}
