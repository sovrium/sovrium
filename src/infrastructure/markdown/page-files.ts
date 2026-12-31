/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one way the server reads a file a page names by path: `customHTML.htmlSrc`,
 * `markdown.file`, `source.file` and the articles of a `contentDir`.
 *
 * Each path is written from the project folder and names something in it, judged
 * by `infrastructure/filesystem/project-files`; what is read is the real file that
 * was judged. A file really elsewhere is answered exactly like one that does not
 * exist.
 *
 * It sits beside the Markdown readers because the page renderer may reach this
 * area and no other that touches the filesystem.
 */

import { stat } from 'node:fs/promises'
import { declaredContentDir } from '@/domain/models/process-env/content-dir'
import { readLanding } from '@/infrastructure/config/landing-read'
import { landProjectFiles, projectFileState } from '@/infrastructure/filesystem/project-files'

/** The folder page paths are written from: `SOVRIUM_CONTENT_DIR`, else the working directory. */
export const contentBaseDir = (env: Readonly<Record<string, string | undefined>>): string =>
  declaredContentDir(env) ?? process.cwd()

/**
 * The text at a real path `landProjectFiles` answered, without its byte-order
 * mark; `undefined` when it cannot be read (gone since, a folder, no permission).
 */
export const readLandedPageFile = async (landing: string): Promise<string | undefined> => {
  const text = await readLanding(landing, landing).catch(() => undefined)
  return text?.charCodeAt(0) === 0xfe_ff ? text.slice(1) : text
}

/** The text of the page file `path` names, or `undefined` when there is none to read. */
export const readPageFile = async (
  projectDir: string,
  path: string
): Promise<string | undefined> => {
  const [landing] = await landProjectFiles(projectDir, [path])
  return landing === undefined ? undefined : readLandedPageFile(landing)
}

/**
 * The text of the HTML file a path filled by a value names: {@link readPageFile},
 * for a file that really is named `.html` or `.htm`, once links are followed.
 */
export const readFilledHtmlFile = async (
  projectDir: string,
  path: string
): Promise<string | undefined> => {
  const [landing] = await landProjectFiles(projectDir, [path])
  return landing === undefined || !/\.html?$/i.test(landing)
    ? undefined
    : readLandedPageFile(landing)
}

/** When the page file `path` names was last modified, or `undefined` when there is none. */
export const pageFileModifiedAt = async (
  projectDir: string,
  path: string
): Promise<Date | undefined> => {
  const [landing] = await landProjectFiles(projectDir, [path])
  if (landing === undefined) return undefined
  return stat(landing).then(
    (stats) => stats.mtime,
    () => undefined
  )
}

/** Whether the content directory `path` names is there, in the project. */
export const isPageDirectory = async (projectDir: string, path: string): Promise<boolean> =>
  (await projectFileState(projectDir, path, 'directory')) === 'present'
