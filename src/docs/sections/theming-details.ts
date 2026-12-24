/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ColorRoleSchema } from '@/domain/models/app/design/color-roles'
import designBrandBody from '@/domain/models/app/design/design-brand.docs.md' with { type: 'file' }
import designCodeColorsBody from '@/domain/models/app/design/design-code-colors.docs.md' with { type: 'file' }
import designComponentPartsBody from '@/domain/models/app/design/design-component-parts.docs.md' with { type: 'file' }
import designComponentStatesBody from '@/domain/models/app/design/design-component-states.docs.md' with { type: 'file' }
import designDensityScaledBody from '@/domain/models/app/design/design-density-scaled.docs.md' with { type: 'file' }
import designPagesCanvasRulesBody from '@/domain/models/app/design/design-pages-canvas-rules.docs.md' with { type: 'file' }
import designPagesImportEditsBody from '@/domain/models/app/design/design-pages-import-edits.docs.md' with { type: 'file' }
import designPagesImportWritingBody from '@/domain/models/app/design/design-pages-import-writing.docs.md' with { type: 'file' }
import designPagesScreensBody from '@/domain/models/app/design/design-pages-screens.docs.md' with { type: 'file' }
import designPagesToolsBody from '@/domain/models/app/design/design-pages-tools.docs.md' with { type: 'file' }
import designRampsBody from '@/domain/models/app/design/design-ramps.docs.md' with { type: 'file' }
import designSystemExportBody from '@/domain/models/app/design/design-system-export.docs.md' with { type: 'file' }
import designTokensMappingBody from '@/domain/models/app/design/design-tokens-mapping.docs.md' with { type: 'file' }
import { LogoSchema } from '@/domain/models/app/design/logo'
import { RampSchema } from '@/domain/models/app/design/ramps'
import { VoiceSchema } from '@/domain/models/app/design/voice'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Theming articles split from longer pages, each answering one request about the design. */
export const detailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'design-brand',
    title: 'Logo & Voice',
    description:
      'Declare the logo with its dark-mode file and misuse rules, and how the app speaks: pronoun, words to prefer and avoid, tone per moment.',
    keywords: ['sovrium', 'logo', 'brand voice', 'tone', 'pronoun', 'srcDark', 'misuse'],
    order: 3598.3,
    sidebarLabel: 'Logo & Voice',
    body: designBrandBody,
    documents: [LogoSchema, VoiceSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'design-system-export',
    title: 'Exporting the Design System',
    description:
      'Hand the design system over with `sovrium design-system`: an agent brief, DTCG tokens for both modes, a DESIGN.md or a folder bundle.',
    keywords: ['sovrium', 'design-system', 'export', 'DTCG', 'design tokens', 'agent brief'],
    order: 3598.6,
    sidebarLabel: 'Exporting the Design System',
    body: designSystemExportBody,
    documents: [],
    stories: ['US-ADMIN-DESIGN-SYSTEM-EXPORT'],
  }),
  defineArticle({
    slug: 'design-component-parts',
    title: 'Component Parts',
    description:
      'The inner parts of each component type that `design.components` can style, and `elements` for every text drawn as a given element.',
    keywords: [
      'sovrium',
      'component parts',
      'design components',
      'elements',
      'root',
      'prose parts',
    ],
    order: 3599.2,
    sidebarLabel: 'Component Parts',
    body: designComponentPartsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-component-states',
    title: 'Component Variants & States',
    description:
      'Style a component type per variant and per state (hover, disabled, current, invalid), and the keyboard focus ring no style can remove.',
    keywords: ['sovrium', 'variants', 'states', 'hover', 'focus ring', 'current', 'invalid'],
    order: 3599.4,
    sidebarLabel: 'Variants & States',
    body: designComponentStatesBody,
    documents: [],
    stories: ['US-DESIGN-KEYBOARD-FOCUS', 'US-THEMING-THEME-AWARE-COMPONENTS-001'],
  }),
  defineArticle({
    slug: 'design-ramps',
    title: 'Colour Ramps & Roles',
    description:
      '`design.ramps` declares lightness ladders and `design.colorRoles` points a named colour into them, with a dark value and its usage.',
    keywords: ['sovrium', 'ramps', 'colorRoles', 'oklch', 'palette', 'dark value'],
    order: 3599.6,
    sidebarLabel: 'Ramps & Roles',
    body: designRampsBody,
    documents: [RampSchema, ColorRoleSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'design-density-scaled',
    title: 'Scaled Controls',
    description:
      '`design.density.controls: scaled` sizes every button, field, select, menu, tab and sidebar entry from the density step.',
    keywords: ['sovrium', 'density', 'scaled controls', 'controlH', 'buttonH', 'touch target'],
    order: 3602.2,
    sidebarLabel: 'Scaled Controls',
    body: designDensityScaledBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-tokens-mapping',
    title: 'Design Token Mapping',
    description:
      'Where an imported token lands in the `design` key, in which unit, and which tokens the import lists as unmapped.',
    keywords: ['sovrium', 'design-system import', 'design tokens', 'mapping', 'unmapped', 'DTCG'],
    order: 3602.6,
    sidebarLabel: 'Token Mapping',
    body: designTokensMappingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-pages-screens',
    title: 'Drawing Real Screens',
    description:
      'Export pages drawn from seed data, as one account sees them, in chosen states, and as a clickable Claude Design prototype.',
    keywords: ['sovrium', 'design-system', 'pages', 'seed', 'prototype', '--as', '--state'],
    order: 3602.85,
    sidebarLabel: 'Drawing Real Screens',
    body: designPagesScreensBody,
    documents: [],
    stories: ['US-CLI-DESIGN-SYSTEM-PAGES-EXPORT'],
  }),
  defineArticle({
    slug: 'design-pages-tools',
    title: 'Pages in Figma, Penpot and Claude Design',
    description:
      'What each design tool receives from a page export: Figma boards and variables, one Penpot file, and a Claude Design canvas.',
    keywords: ['sovrium', 'design-system', 'pages', 'Figma', 'Penpot', 'Claude Design', 'canvas'],
    order: 3602.9,
    sidebarLabel: 'Figma, Penpot, Claude Design',
    body: designPagesToolsBody,
    documents: [],
    stories: ['US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS'],
  }),
  defineArticle({
    slug: 'design-pages-import-edits',
    title: 'What a Page Import Writes',
    description:
      'Which edits of a reworked page the import writes back to the config, and which it reports and keeps as they are.',
    keywords: ['sovrium', 'design-system import', 'pages', 'tokens', 'bindings', 'translation'],
    order: 3603.2,
    sidebarLabel: 'What an Import Writes',
    body: designPagesImportEditsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-pages-import-writing',
    title: 'Writing an Imported Page',
    description:
      'How the page import writes a YAML, JSON or TypeScript config, or one split with `$ref`, and when it refuses the write.',
    keywords: ['sovrium', 'design-system import', 'pages', '--write', '--sidecar', 'TypeScript'],
    order: 3603.4,
    sidebarLabel: 'Writing an Import',
    body: designPagesImportWritingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'design-pages-canvas-rules',
    title: 'Claude Design Canvas Rules',
    description:
      'The rules a Claude Design board carries as attributes, written back on import, and how a board becomes a new page.',
    keywords: [
      'sovrium',
      'Claude Design',
      'canvas',
      'data-sovrium-bind',
      '--new-pages',
      '--tokens',
    ],
    order: 3603.6,
    sidebarLabel: 'Canvas Rules',
    body: designPagesCanvasRulesBody,
    documents: [],
    stories: ['US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP'],
  }),
  defineArticle({
    slug: 'design-code-colors',
    title: 'Code Block Colours',
    description:
      '`design.code.tokens` colours code blocks from the design palette, per syntax role, in both colour schemes.',
    keywords: ['sovrium', 'code block', 'syntax highlighting', 'design.code', 'tokens'],
    order: 3608.5,
    sidebarLabel: 'Code Block Colours',
    body: designCodeColorsBody,
    documents: [],
    stories: [],
  }),
]
