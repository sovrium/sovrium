/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import automationWebReadingBody from '@/domain/models/app/automations/actions/web-reading-actions.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The web-reading actions (search, readPage, readFeed), as articles of the
 * Integrations section. Their own module because `automation-integrations.ts`
 * is at its line ceiling; the section spreads them after HTTP & Webhooks.
 */
export const webReadingArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-web-reading',
    title: 'Web Search & Reading',
    description:
      "Search the web through the operator's search service, read a page as plain text, and read an RSS or Atom feed, under the same outbound guard as every request.",
    keywords: ['sovrium', 'web search', 'read web page', 'rss', 'atom', 'readFeed', 'readPage'],
    order: 5401,
    sidebarLabel: 'Web Search & Reading',
    body: automationWebReadingBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-ACTIONS-HTTP-READ-FEED',
      'US-AUTOMATIONS-ACTIONS-HTTP-READ-PAGE',
      'US-AUTOMATIONS-ACTIONS-HTTP-SEARCH',
    ],
  }),
]
