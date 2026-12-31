/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { ClientRuntimeScript } from '@/presentation/render/page/client-script-paths'
import { IslandEntryScript } from '@/presentation/render/page/island-entry-script'
import { hasInteractiveFeatures, runtimeFeaturesOf } from './page-interactivity'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'

/**
 * The scripts closing a page's `<body>`: the client runtime loader asking for
 * the features the page loads (`core` when interactive, `navigation` when it
 * takes part in in-page navigation), and the island entry (or the inert
 * template naming it).
 */
export function PageRuntimeScripts({
  page,
  components,
  islandEntryFile,
  navigation,
}: {
  readonly page: Page
  readonly components?: Components
  readonly islandEntryFile?: string
  readonly navigation: boolean
}): ReactElement {
  const features = runtimeFeaturesOf(hasInteractiveFeatures(page, components), navigation)
  return (
    <>
      {features.length > 0 && <ClientRuntimeScript features={features} />}
      <IslandEntryScript
        page={page}
        components={components}
        islandEntryFile={islandEntryFile}
        navigation={navigation}
      />
    </>
  )
}
