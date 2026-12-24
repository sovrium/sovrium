/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import followSignaturesBody from '@/docs/guides/follow-signatures.md' with { type: 'file' }
import supabaseFrontEndBody from '@/docs/guides/supabase-front-end.md' with { type: 'file' }
import supabaseImportReportBody from '@/docs/guides/supabase-import-report.md' with { type: 'file' }
import templatesAnatomyBody from '@/docs/guides/templates-anatomy.md' with { type: 'file' }
import templatesCatalogueBody from '@/docs/guides/templates-catalogue.md' with { type: 'file' }
import templatesFromAToolBody from '@/docs/guides/templates-from-a-tool.md' with { type: 'file' }
import zapierZapMappingBody from '@/docs/guides/zapier-zap-mapping.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * Guides: build, the articles split out of the longer guides so each answers
 * one request. Spread into `guides-build.ts`; kept apart for the manifest
 * line ceiling.
 */
export const guidesBuildDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'templates-catalogue',
    title: 'Which Template to Start From',
    description:
      'Every template sovrium init scaffolds, grouped by what it replaces, with its demo and the --from source that brings your own data in.',
    keywords: ['sovrium', 'templates', 'sovrium init', 'starter', 'demo', 'alternative'],
    order: 10_012,
    sidebarLabel: 'Which template',
    body: templatesCatalogueBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'templates-from-a-tool',
    title: 'Start a Template From Your Own Tool',
    description:
      'Scaffold the template for the tool you are leaving and import your own data in one command, and find the template that took over a retired name.',
    keywords: ['sovrium', 'sovrium init', '--from', 'import', 'retired templates', 'no-demo'],
    order: 10_014,
    sidebarLabel: 'Template with your data',
    body: templatesFromAToolBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'templates-anatomy',
    title: 'Anatomy of a Template',
    description:
      'The files a scaffolded template holds: the app.yaml entry point and its $ref parts, the demo seed, and the agent skills every scaffold gets.',
    keywords: ['sovrium', 'template', '$ref', 'multi-file', 'AGENTS.md', 'agent skills'],
    order: 10_016,
    sidebarLabel: 'Anatomy of a template',
    body: templatesAnatomyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'follow-signatures',
    title: 'Follow, Seal and Verify Signatures',
    description:
      'React to each event of a signing request, withdraw one, seal and timestamp the result, and keep, erase or verify its evidence.',
    keywords: ['sovrium', 'signature trigger', 'signing request', 'evidence', 'verify', 'erase'],
    order: 10_026,
    sidebarLabel: 'Follow signatures',
    body: followSignaturesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'supabase-import-report',
    title: 'Reading a Supabase Import Report',
    description:
      'What sovrium import makes of a Supabase project: tables and rows, row-level security, users without their passwords, and storage buckets.',
    keywords: ['sovrium', 'supabase', 'import report', 'row-level security', 'users', 'buckets'],
    order: 10_035,
    sidebarLabel: 'Supabase import report',
    body: supabaseImportReportBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'supabase-front-end',
    title: 'Point a Supabase Front-End at Sovrium',
    description:
      'Generate a typed client for your own front-end, replace the Supabase calls with it, and allow the front-end origin on the server.',
    keywords: ['sovrium', 'supabase', 'sovrium client', 'front-end', 'cors', 'typed client'],
    order: 10_036,
    sidebarLabel: 'Supabase front-end',
    body: supabaseFrontEndBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'zapier-zap-mapping',
    title: 'What Each Zapier Step Becomes',
    description:
      'How sovrium import converts each Zapier trigger, step and field mapping, and which connection an app step lands on.',
    keywords: ['sovrium', 'zapier', 'zaps', 'trigger action mapping', 'import', 'connections'],
    order: 10_041,
    sidebarLabel: 'Zapier step mapping',
    body: zapierZapMappingBody,
    documents: [],
    stories: [],
  }),
]
