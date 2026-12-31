/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ContentDirSchema } from '@/domain/models/app/pages/content-dir'
import { MarkdownSchema } from '@/domain/models/app/pages/markdown'
import pagesCollectionsBody from '@/domain/models/app/pages/pages-collections.docs.md' with { type: 'file' }
import pagesContentDirBody from '@/domain/models/app/pages/pages-content-dir.docs.md' with { type: 'file' }
import pagesMarkdownBody from '@/domain/models/app/pages/pages-markdown.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Pages articles on pages made from records and markdown: collections, markdown and content directories. */
export const contentArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'pages-collections',
    title: 'Collection Pages',
    description:
      'One route per table record with `collection`: neighbours, staying inside a parent, resuming where a reader stopped, and a slug per language.',
    keywords: [
      'sovrium',
      'collection pages',
      'slugField',
      'record pages',
      'scope',
      'resume',
      'RSS',
    ],
    order: 3012,
    sidebarLabel: 'Collection Pages',
    body: pagesCollectionsBody,
    documents: [],
    stories: ['US-PAGES-COLLECTION-PAGES', 'US-I18N-RECORD-CONTENT-012'],
  }),
  defineArticle({
    slug: 'pages-markdown',
    title: 'Markdown & Content Directories',
    description:
      'Render a page body from a markdown file or inline text with `markdown`: frontmatter, reading layouts, the docs frame, callouts and folded details.',
    keywords: ['sovrium', 'markdown', 'frontmatter', 'toc', 'callout', 'details'],
    order: 3014,
    sidebarLabel: 'Markdown & Content',
    body: pagesMarkdownBody,
    documents: [MarkdownSchema],
    stories: [
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-001',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-002',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-003',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-004',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-005',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-006',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-007',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-008',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-009',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-010',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-011',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-012',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-013',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-014',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-015',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-016',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-017',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-018',
      'US-PAGES-LAYOUT-MARKDOWN-PAGES-019',
    ],
  }),
  defineArticle({
    slug: 'pages-content-dir',
    title: 'Content Directories',
    description:
      'Give every markdown file of a directory its own route, with a sidebar, previous and next links, tabs, search and per-article access, with `contentDir`.',
    keywords: [
      'sovrium',
      'contentDir',
      'content directory',
      'sidebar',
      'docs site',
      'tabs',
      'handbook',
    ],
    order: 3014.5,
    sidebarLabel: 'Content Directories',
    body: pagesContentDirBody,
    documents: [ContentDirSchema],
    stories: [],
  }),
]
