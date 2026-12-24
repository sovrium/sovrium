/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every file or folder of the project the pages of an app name by path:
 * `markdown.file`, a `.md` `source.file`, `contentDir.directory` and
 * `customHTML.htmlSrc`, with the words `sovrium validate` warns in when one is
 * no content of the project (`infrastructure/filesystem/project-files`).
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import {
  contentDirDeclarations,
  isMarkdownSourceFile,
  markdownFileDeclarations,
} from './markdown-source-file-service'
import { isWrittenInFull } from './page-file-path'

/** A path a page, or a component template, reads. */
export interface PageFileDeclaration {
  /** What reads it, as a sentence starts: `The page "visit"`. */
  readonly reader: string
  readonly key: 'markdown.file' | 'source.file' | 'contentDir.directory' | 'htmlSrc'
  readonly path: string
}

/** The slice of an app {@link pageFileDeclarations} reads. */
interface PageFilesApp {
  readonly pages?: ReadonlyArray<{
    readonly name: string
    readonly markdown?: { readonly content?: string; readonly file?: string }
    readonly source?: { readonly file?: string }
    readonly contentDir?: { readonly directory: string }
    readonly components?: unknown
    readonly layout?: unknown
  }>
  readonly components?: ReadonlyArray<{ readonly name: string }>
}

/** Every `htmlSrc` written in full under a subtree; one filled when the page opens names no file yet. */
const htmlSourcesIn = (value: unknown): readonly string[] =>
  objectNodes(value).flatMap(({ type, htmlSrc }) =>
    type === 'customHTML' && typeof htmlSrc === 'string' && isWrittenInFull(htmlSrc)
      ? [htmlSrc]
      : []
  )

const htmlDeclarations = (reader: string, value: unknown): readonly PageFileDeclaration[] =>
  [...new Set(htmlSourcesIn(value))].map((path) => ({ reader, key: 'htmlSrc' as const, path }))

/** Every path the pages and the component templates of an app read, as written in the config. */
export const pageFileDeclarations = (app: PageFilesApp): readonly PageFileDeclaration[] => [
  ...(app.pages ?? []).flatMap((page): readonly PageFileDeclaration[] => {
    const reader = `The page "${page.name}"`
    const source = page.source?.file
    return [
      ...markdownFileDeclarations([page]).map(({ file }) => ({
        reader,
        key: 'markdown.file' as const,
        path: file,
      })),
      ...(source !== undefined && isMarkdownSourceFile(source)
        ? [{ reader, key: 'source.file' as const, path: source }]
        : []),
      ...contentDirDeclarations([page]).map(({ directory }) => ({
        reader,
        key: 'contentDir.directory' as const,
        path: directory,
      })),
      ...htmlDeclarations(reader, [page.components, page.layout]),
    ]
  }),
  ...(app.components ?? []).flatMap((template) =>
    htmlDeclarations(`The component template "${template.name}"`, template)
  ),
]

/**
 * The warning for a path that leads below a name starting with a dot, or into
 * the data directory: `location` is that name, or that directory.
 */
export const heldPageFileWarning = (
  { reader, key, path }: PageFileDeclaration,
  location: string
): string =>
  `${reader} reads ${path} (${key}), which is inside ${location}. No page shows what a name starting with a dot or the data directory holds: it is served as if ${path} did not exist. Move it to an ordinary folder of the app and point the page there.`
