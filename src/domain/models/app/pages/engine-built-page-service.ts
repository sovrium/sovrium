/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pages the engine adds to an app it runs: a sign-in page where the app
 * declares none, and the pages of an app serving customer organisations.
 *
 * Each carries a mark naming what it is for. A symbol rather than a reserved
 * name, so a page an author happens to call `sovrium-sign-in` is still theirs,
 * and so the mark never reaches a serialization of the configuration.
 */

/** What a page the engine added is for. */
export type EngineBuiltPageKind = 'sign-in' | 'choose-organization' | 'open-organization'

const ENGINE_BUILT_PAGE: unique symbol = Symbol('sovrium.engineBuiltPage')

/** `page` carrying the mark of a page the engine added for `kind`. */
export const asEngineBuiltPage = <P extends object>(page: P, kind: EngineBuiltPageKind): P => ({
  ...page,
  [ENGINE_BUILT_PAGE]: kind,
})

/** What `page` is for when the engine added it, `undefined` when the app declares it. */
export const engineBuiltPageKind = (page: object): EngineBuiltPageKind | undefined =>
  (page as { readonly [ENGINE_BUILT_PAGE]?: EngineBuiltPageKind })[ENGINE_BUILT_PAGE]

/**
 * Whether `page` is the engine's page to choose or to open an organisation: it
 * is drawn for one reader at one moment, no list of pages names it, and it
 * loads nothing of the app around it.
 */
export const isEngineOrganizationPage = (page: object): boolean => {
  const kind = engineBuiltPageKind(page)
  return kind === 'choose-organization' || kind === 'open-organization'
}

/** Whether `page` is one the engine added, not one the app declares. */
export const isEngineBuiltPage = (page: object): boolean => engineBuiltPageKind(page) !== undefined

/**
 * `app` as its author declared it: without the pages the engine added to run
 * it. Every view of the configuration (its counts, its serialization, its
 * version, the history of what it ran) reads this, so an operator never meets
 * a page they did not write. The same object when the engine added none.
 */
export const declaredApp = <A extends { readonly pages?: readonly object[] | undefined }>(
  app: A
): A => {
  const pages = app.pages ?? []
  return pages.some(isEngineBuiltPage)
    ? { ...app, pages: pages.filter((page) => !isEngineBuiltPage(page)) }
    : app
}
