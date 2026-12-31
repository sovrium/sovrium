/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext, useContext, type ReactElement, type ReactNode } from 'react'

/** Whether what is drawn here is a row of a list (`<ul>`), and so must be a list item. */
const InList = createContext(false)

/**
 * The rows of a list, which know they are rows. `inList: false` ends it, for a
 * list item already drawn around them (a data-bound list wraps each record in
 * one).
 */
export function ListRows({
  children,
  inList = true,
}: {
  readonly children: ReactNode
  readonly inList?: boolean
}): ReactElement {
  return <InList.Provider value={inList}>{children}</InList.Provider>
}

/**
 * An item that is one link: inside a list, a list item holding the link (a
 * list holds only list items), elsewhere the link alone.
 */
export function LinkedItemRow({ link }: { readonly link: ReactElement }): ReactElement {
  return useContext(InList) ? <li>{link}</li> : link
}

/**
 * An item leading nowhere: inside a list, the list item itself; elsewhere a
 * `<div>`, since a list item outside a list is not valid markup.
 */
export function PlacedItemRow({
  listItem,
  standalone,
}: {
  readonly listItem: ReactElement
  readonly standalone: ReactElement
}): ReactElement {
  return useContext(InList) ? listItem : standalone
}
