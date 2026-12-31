/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CustomElementSchema,
  FaviconItemSchema,
  FaviconsConfigSchema,
  ItemListSourceSchema,
  MetaSchema,
  OpenGraphSchema,
  StructuredDataSchema,
  TwitterCardSchema,
} from '@/domain/models/app/pages/meta'
import seoCrawlersBody from '@/domain/models/app/pages/seo-crawlers.docs.md' with { type: 'file' }
import seoFaviconsBody from '@/domain/models/app/pages/seo-favicons.docs.md' with { type: 'file' }
import seoFeedsBody from '@/domain/models/app/pages/seo-feeds.docs.md' with { type: 'file' }
import seoMetaBody from '@/domain/models/app/pages/seo-meta.docs.md' with { type: 'file' }
import seoSharingCardsBody from '@/domain/models/app/pages/seo-sharing-cards.docs.md' with { type: 'file' }
import seoStructuredDataBody from '@/domain/models/app/pages/seo-structured-data.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

/**
 * Page SEO — the section manifest.
 *
 * Why `pages[].meta` is a section of its own and why its directives overlap:
 * `docs/architecture/patterns/docs-section-manifests.md`, § `pages-seo`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'pages-seo',
  title: 'SEO & Metadata',
  order: 3020,
  tab: 'build',
  articles: [
    defineArticle({
      slug: 'seo-meta',
      title: 'SEO & Metadata',
      description:
        'The page `meta` block: title, description, canonical URL, translations and `noindex`, so each page and each record reads right in search results.',
      keywords: [
        'sovrium',
        'SEO',
        'meta tags',
        'title',
        'description',
        'canonical',
        'robots',
        'noindex',
        'i18n metadata',
      ],
      order: 3020,
      sidebarLabel: 'SEO & Metadata',
      body: seoMetaBody,
      documents: [MetaSchema],
      stories: [
        'US-PAGES-META-BASIC-META',
        'US-PAGES-META-PERFORMANCE-HINTS-ANALYTICS-INTEGRATION',
      ],
    }),
    defineArticle({
      slug: 'seo-sharing-cards',
      title: 'Social Sharing Cards',
      description:
        'The card a shared link shows on LinkedIn, X, Slack or iMessage, with `meta.openGraph` and `meta.twitter`.',
      keywords: [
        'sovrium',
        'Open Graph',
        'og:image',
        'twitter card',
        'social cards',
        'link preview',
      ],
      order: 3022,
      sidebarLabel: 'Sharing Cards',
      body: seoSharingCardsBody,
      documents: [OpenGraphSchema, TwitterCardSchema],
      stories: [
        'US-PAGES-META-OPEN-GRAPH',
        'US-PAGES-META-TWITTER-CARDS-001',
        'US-PAGES-META-TWITTER-CARDS-002',
      ],
    }),
    defineArticle({
      slug: 'seo-structured-data',
      title: 'Structured Data & Favicons',
      description:
        "Describe a page to search engines with Schema.org JSON-LD: written by hand, keyed by type, built from a table's rows, or per article of a content directory.",
      keywords: [
        'sovrium',
        'structured data',
        'JSON-LD',
        'schema.org',
        'TechArticle',
        'breadcrumbs',
      ],
      order: 3024,
      sidebarLabel: 'Structured Data & Icons',
      body: seoStructuredDataBody,
      documents: [StructuredDataSchema, ItemListSourceSchema],
      stories: [
        'US-PAGES-META-STRUCTURED-DATA-001',
        'US-PAGES-META-STRUCTURED-DATA-002',
        'US-PAGES-META-STRUCTURED-DATA-003',
        'US-PAGES-META-STRUCTURED-DATA-004',
        'US-PAGES-META-STRUCTURED-DATA-005',
        'US-PAGES-META-STRUCTURED-DATA-006',
        'US-PAGES-META-STRUCTURED-DATA-007',
      ],
    }),
    defineArticle({
      slug: 'seo-favicons',
      title: 'Favicons and Head Tags',
      description:
        'Declare the browser and phone icons with `meta.favicons`, add any other head tag with `customElements`, and see which resource hints the engine writes itself.',
      keywords: [
        'sovrium',
        'favicons',
        'apple touch icon',
        'resource hints',
        'preconnect',
        'customElements',
        'theme-color',
      ],
      order: 3026,
      sidebarLabel: 'Favicons & Head Tags',
      body: seoFaviconsBody,
      documents: [FaviconsConfigSchema, FaviconItemSchema, CustomElementSchema],
      stories: ['US-PAGES-META-FAVICONS', 'US-PAGES-META-PERFORMANCE-HINTS-RESOURCE-HINTS'],
    }),
    defineArticle({
      slug: 'seo-crawlers',
      title: 'Crawlers, Sitemaps & Feeds',
      description:
        'The files every app serves to crawlers (`/sitemap.xml`, `/robots.txt`, Markdown twins), what fills them, and what `sovrium build` writes.',
      keywords: [
        'sovrium',
        'sitemap',
        'robots.txt',
        'hreflang',
        'BASE_URL',
        'markdown',
        'AI crawlers',
        'GPTBot',
        'static build',
      ],
      order: 3028,
      sidebarLabel: 'Crawlers & Sitemaps',
      body: seoCrawlersBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'seo-feeds',
      title: 'RSS Feeds',
      description:
        "Publish a collection's newest records, or a changelog page's sections, as an RSS 2.0 feed with `rss`.",
      keywords: ['sovrium', 'RSS', 'feed.xml', 'feed reader', 'changelog feed'],
      order: 3029,
      sidebarLabel: 'RSS Feeds',
      body: seoFeedsBody,
      documents: [],
      stories: [],
    }),
  ],
})
