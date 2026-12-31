/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineSection } from './define'
import { upgrade048Articles } from './guides-ops-detail'
import { upgradeEarlierArticles } from './guides-ops-earlier'
import { upgradeFrom051Articles } from './guides-ops-from-0-51'
import { upgradeFrom052Articles } from './guides-ops-from-0-52'
import type { DocSection } from './define'

/**
 * The upgrade notes' rail groups. A rail group holds at most twenty
 * articles, so the notes from 0.52, from 0.51, of 0.48 and of earlier releases, split out
 * of the upgrade guide, are filed here.
 */
export const upgradeFrom052: DocSection = defineSection({
  slug: 'upgrade-from-0-52-notes',
  title: 'Upgrading From 0.52',
  order: 10_604,
  tab: 'guides',
  articles: upgradeFrom052Articles,
})

export const upgradeFrom051: DocSection = defineSection({
  slug: 'upgrade-from-0-51-notes',
  title: 'Upgrading From 0.51',
  order: 10_605,
  tab: 'guides',
  articles: upgradeFrom051Articles,
})

export const upgrade048: DocSection = defineSection({
  slug: 'upgrade-0-48-notes',
  title: 'Upgrading to 0.48',
  order: 10_610,
  tab: 'guides',
  articles: upgrade048Articles,
})

export const upgradeEarlier: DocSection = defineSection({
  slug: 'upgrade-earlier-notes',
  title: 'Upgrading From Releases Before 0.48',
  order: 10_620,
  tab: 'guides',
  articles: upgradeEarlierArticles,
})
