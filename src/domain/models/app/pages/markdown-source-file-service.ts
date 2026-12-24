/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `true` when a page-level `source.file` is read as markdown: its path ends in
 * `.md`, compared case-insensitively (`about.md`, `Legal.MD`). Any other
 * extension (an `.html` for an `htmlSrc` integration, a `.json`) is read by no
 * renderer. One rule for its two readers: the page renderer, which wraps the
 * file in a markdown article, and `sovrium bundle`, which carries the file.
 */
export const isMarkdownSourceFile = (path: string): boolean => path.toLowerCase().endsWith('.md')

/** A page that reads its body from the file its `markdown.file` names. */
export interface MarkdownFileDeclaration {
  readonly page: string
  readonly file: string
}

/** The slice of a page {@link markdownFileDeclarations} reads. */
interface MarkdownFilePage {
  readonly name: string
  readonly markdown?: { readonly content?: string; readonly file?: string }
}

/**
 * Every page whose body is read from its `markdown.file`. A page that also
 * sets `markdown.content` is left out: inline content wins, so its file is
 * never read and its absence changes nothing.
 */
export const markdownFileDeclarations = (
  pages: ReadonlyArray<MarkdownFilePage> | undefined
): readonly MarkdownFileDeclaration[] =>
  (pages ?? []).flatMap((page) =>
    typeof page.markdown?.file === 'string' && typeof page.markdown.content !== 'string'
      ? [{ page: page.name, file: page.markdown.file }]
      : []
  )

/**
 * The warning for a `markdown.file` that names no file: one line naming the
 * page and the path, said the same way by `sovrium validate` and `sovrium bundle`.
 */
export const missingMarkdownFileWarning = (declaration: MarkdownFileDeclaration): string =>
  `The page "${declaration.page}" reads its markdown from ${declaration.file}, which does not exist — the page is served without its body.`

/**
 * The warning for a `markdown.file` whose links lead outside the app, which the
 * server treats as one that does not exist.
 */
export const outsideMarkdownFileWarning = (declaration: MarkdownFileDeclaration): string =>
  `The page "${declaration.page}" reads its markdown from ${declaration.file}, which leads outside the app — the page is served without its body until the file is copied into the app.`

/** A page that reads its articles from the directory its `contentDir` names. */
export interface ContentDirDeclaration {
  /** The page's position in `pages`, the way a config path names it. */
  readonly index: number
  readonly page: string
  readonly directory: string
}

/** The slice of a page {@link contentDirDeclarations} reads. */
interface ContentDirPage {
  readonly name: string
  readonly contentDir?: { readonly directory: string }
}

/** Every page whose articles are read from a `contentDir` directory, with its position. */
export const contentDirDeclarations = (
  pages: ReadonlyArray<ContentDirPage> | undefined
): readonly ContentDirDeclaration[] =>
  (pages ?? []).flatMap((page, index) =>
    typeof page.contentDir?.directory === 'string'
      ? [{ index, page: page.name, directory: page.contentDir.directory }]
      : []
  )

/**
 * The warning for a `contentDir` whose directory does not exist: one line naming
 * the page by its position and the directory, said the same way by
 * `sovrium validate` and `sovrium bundle`.
 */
export const missingContentDirWarning = (declaration: ContentDirDeclaration): string =>
  `pages[${declaration.index}].contentDir.directory ${declaration.directory} does not exist: every address of the page "${declaration.page}" answers 404 until it is created.`

/**
 * The warning for a `contentDir` whose directory's links lead outside the app,
 * which the server treats as one that does not exist.
 */
export const outsideContentDirWarning = (declaration: ContentDirDeclaration): string =>
  `pages[${declaration.index}].contentDir.directory ${declaration.directory} leads outside the app: every address of the page "${declaration.page}" answers 404 until the folder is copied into the app.`
