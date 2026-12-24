/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineSection } from './define'
import { operationsDetailAArticles } from './operations-detail-a'
import { operationsDetailBArticles } from './operations-detail-b'
import type { DocSection } from './define'

/**
 * The operations rail groups. A rail group holds at most twenty articles,
 * so the pages split out of the operations articles are filed here; the
 * articles they were split from keep their section and address.
 */
export const operationsPerformancePrivacy: DocSection = defineSection({
  slug: 'operations-performance-privacy',
  title: 'Performance, Metrics & Privacy',
  order: 1610,
  tab: 'operate',
  articles: operationsDetailAArticles,
})

export const operationsSecurityLimits: DocSection = defineSection({
  slug: 'operations-security-limits',
  title: 'Security, Limits & Alerts',
  order: 1620,
  tab: 'operate',
  articles: operationsDetailBArticles,
})
