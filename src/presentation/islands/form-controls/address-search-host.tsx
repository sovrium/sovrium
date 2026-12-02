/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, type ReactElement } from 'react'
import type { AddressSearchIslandProps } from './address-search-island'

/** The `form-field` island's props for an address question's search box. */
export type AddressSearchHostProps = { readonly kind: 'address-search' } & AddressSearchIslandProps

/**
 * An address question's search box, mounted by the `form-field` island host:
 * its code is a chunk of its own, fetched only on a page that draws one (a form
 * asking suggestions, on a server whose operator named a geocoder), so no other
 * page and no other form field pays for it.
 */
const AddressSearch = lazy(() => import('./address-search-island'))

export function AddressSearchHost(props: AddressSearchHostProps): ReactElement {
  return (
    <Suspense fallback={null}>
      <AddressSearch {...props} />
    </Suspense>
  )
}
