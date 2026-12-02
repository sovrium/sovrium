/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import animationsBody from '@/domain/models/app/design/animations.docs.md' with { type: 'file' }
import { ColorRoleSchema } from '@/domain/models/app/design/color-roles'
import { ComponentStyleSchema } from '@/domain/models/app/design/components'
import { DensitySchema, DensityStepSchema } from '@/domain/models/app/design/density'
import { DesignSchema } from '@/domain/models/app/design/design'
import designComponentsBody from '@/domain/models/app/design/design-components.docs.md' with { type: 'file' }
import designDensityBody from '@/domain/models/app/design/design-density.docs.md' with { type: 'file' }
import designMdBody from '@/domain/models/app/design/design-md.docs.md' with { type: 'file' }
import designPagesExportBody from '@/domain/models/app/design/design-pages-export.docs.md' with { type: 'file' }
import designPagesImportBody from '@/domain/models/app/design/design-pages-import.docs.md' with { type: 'file' }
import designTokensImportBody from '@/domain/models/app/design/design-tokens-import.docs.md' with { type: 'file' }
import designTypeScaleBody from '@/domain/models/app/design/design-type-scale.docs.md' with { type: 'file' }
import designBody from '@/domain/models/app/design/design.docs.md' with { type: 'file' }
import { FontConfigItemSchema } from '@/domain/models/app/design/fonts'
import { ImagerySchema } from '@/domain/models/app/design/imagery'
import { LogoSchema } from '@/domain/models/app/design/logo'
import { AnimationConfigObjectSchema, DesignMotionSchema } from '@/domain/models/app/design/motion'
import { RampSchema } from '@/domain/models/app/design/ramps'
import responsiveDesignBody from '@/domain/models/app/design/responsive-design.docs.md' with { type: 'file' }
import themeDarkModeBody from '@/domain/models/app/design/theme-dark-mode.docs.md' with { type: 'file' }
import themeSpacingBody from '@/domain/models/app/design/theme-spacing.docs.md' with { type: 'file' }
import themeTypographyBody from '@/domain/models/app/design/theme-typography.docs.md' with { type: 'file' }
import themeBody from '@/domain/models/app/design/theme.docs.md' with { type: 'file' }
import { TypeScaleStepSchema } from '@/domain/models/app/design/type-scale'
import { VoiceSchema } from '@/domain/models/app/design/voice'
import { DesignZoneSchema } from '@/domain/models/app/design/zones'
import { defineArticle, defineSection } from './define'

/**
 * Theming — the section manifest.
 *
 * Why so many articles carry no directive, and which two left:
 * `[internal ref]`, § `theming`.
 * Shape, ordering and the gates that hold a manifest: the same page,
 * "The conventions every manifest follows".
 */
export const section = defineSection({
  slug: 'theming',
  title: 'Theming',
  order: 3598,
  tab: 'design',
  articles: [
    defineArticle({
      slug: 'design',
      title: 'Design System',
      description:
        'The `design` key in full — the token categories, the charter that tokens cannot carry, the zone map, and the DTCG and agent-brief exports.',
      keywords: [
        'sovrium',
        'design system',
        'design tokens',
        'brand voice',
        'tone',
        'colour roles',
        'logo',
        'imagery',
        'zones',
        'DTCG',
      ],
      order: 3598,
      sidebarLabel: 'Design System',
      body: designBody,
      documents: [DesignSchema, LogoSchema, VoiceSchema, ImagerySchema, DesignZoneSchema],
      stories: ['US-ADMIN-DESIGN-SYSTEM-EXPORT', 'US-THEMING-DESIGN-TOKENS-002'],
    }),
    defineArticle({
      slug: 'design-components',
      title: 'Component Styles',
      description:
        '`design.components` restyles every instance of a component type, its parts, variants and states, under a focus-ring floor no class or recipe can lower.',
      keywords: [
        'sovrium',
        'component styles',
        'design components',
        'parts',
        'variants',
        'states',
        'replace',
        'focus ring',
        'ramps',
        'colorRoles',
        'oklch',
      ],
      order: 3599,
      sidebarLabel: 'Component Styles',
      body: designComponentsBody,
      documents: [ComponentStyleSchema, RampSchema, ColorRoleSchema],
      stories: [
        'US-DESIGN-CLASS-OVERRIDE',
        'US-DESIGN-DESIGN-COMPONENTS',
        'US-DESIGN-SYSTEM-UI-KIT',
        'US-DESIGN-SYSTEM-SCENES-DATA',
        'US-DESIGN-SYSTEM-SCENES-FORMS',
        'US-DESIGN-SYSTEM-SCENES-LAYOUTS',
        'US-DESIGN-SYSTEM-SCENES-NAVIGATION',
        'US-THEMING-THEME-AWARE-COMPONENTS-001',
        'US-THEMING-THEME-AWARE-COMPONENTS-002',
        'US-THEMING-THEME-AWARE-COMPONENTS-003',
      ],
    }),
    defineArticle({
      slug: 'theme',
      title: 'Theme Overview & Colors',
      description:
        'Named colour tokens, the CSS custom property and utilities each one mints, and the two rules a palette is decoded against.',
      keywords: [
        'sovrium',
        'design tokens',
        'colors',
        'CSS custom properties',
        'tailwind utilities',
        'hex',
        'rgb',
        'hsl',
      ],
      order: 3600,
      sidebarLabel: 'Theme & Colors',
      body: themeBody,
      documents: [],
      stories: ['US-THEMING-THEME-AWARE-COMPONENTS-004', 'US-THEMING-THEME-TOKEN-CONTRAST'],
    }),
    defineArticle({
      slug: 'design-type-scale',
      title: 'Type Scale',
      description:
        '`design.typeScale.steps` is the type ladder: twelve named rungs, each a size, leading, weight and tracking, and the one design key emitting a utility per step.',
      keywords: [
        'sovrium',
        'type scale',
        'typography',
        'font size',
        'line height',
        'letter spacing',
        'font weight',
        'text utility',
        'DTCG typography',
      ],
      order: 3601,
      sidebarLabel: 'Type Scale',
      body: designTypeScaleBody,
      documents: [TypeScaleStepSchema],
      stories: [
        'US-ADMIN-DESIGN-SYSTEM-SCHEMA-OPTIONS',
        'US-THEMING-DESIGN-TOKENS-003',
        'US-THEMING-DESIGN-TOKENS-004',
      ],
    }),
    defineArticle({
      slug: 'design-density',
      title: 'Density',
      description:
        'One ladder of three steps, compact, cozy and roomy, each fixing the row padding, field height, small-button height, gutter and dense-text size.',
      keywords: [
        'sovrium',
        'design density',
        'compact',
        'cozy',
        'roomy',
        'row height',
        'control height',
        'sv-density',
        'byZone',
        'floors',
      ],
      order: 3602,
      sidebarLabel: 'Density',
      body: designDensityBody,
      documents: [DensitySchema, DensityStepSchema],
      stories: ['US-THEMING-ISLANDS-DATA-TABLE-PANELS', 'US-THEMING-ISLANDS-DATA-TABLE-SURFACE'],
    }),
    defineArticle({
      slug: 'design-tokens-import',
      title: 'Importing Design Tokens',
      description:
        'Bring tokens from Figma, Penpot, Tokens Studio, Claude Design, DTCG, CSS or a DESIGN.md back into the `design` key, and how the config is written.',
      keywords: [
        'sovrium',
        'design-system import',
        'design tokens',
        'Figma Variables',
        'Tokens Studio',
        'Penpot',
        'DTCG',
        'Style Dictionary',
      ],
      order: 3602.5,
      sidebarLabel: 'Importing Design Tokens',
      body: designTokensImportBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'design-pages-export',
      title: 'Exporting Pages to Design Tools',
      description:
        'Hand a designer your pages, drawn as the app draws them, for Claude Design, Figma or Penpot: the flags, the files, and what each tool receives.',
      keywords: ['sovrium', 'design-system', 'pages', 'export', 'Figma', 'Penpot', 'Claude Design'],
      order: 3602.8,
      sidebarLabel: 'Exporting Pages',
      body: designPagesExportBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'design-pages-import',
      title: 'Importing Designed Pages',
      description:
        'Bring a page reworked in Claude Design, Figma or Penpot back into the config: what the import writes, what it keeps, and how it writes YAML, JSON or TypeScript.',
      keywords: [
        'sovrium',
        'design-system import',
        'pages',
        'round trip',
        'Figma',
        'Penpot',
        'Claude Design',
        'design tokens',
      ],
      order: 3603,
      sidebarLabel: 'Importing Designed Pages',
      body: designPagesImportBody,
      documents: [],
      stories: [
        'US-CLI-DESIGN-SYSTEM-PAGES-EXPORT',
        'US-CLI-DESIGN-SYSTEM-PAGES-IMPORT',
        'US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS',
        'US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP',
      ],
    }),
    defineArticle({
      slug: 'theme-typography',
      title: 'Typography',
      description:
        '`design.typeScale.families` maps a role to a typeface — family, fallback stack, tracking and web-font loading — and names the three fields that reach nothing.',
      keywords: [
        'sovrium',
        'typography',
        'fonts',
        'font family',
        'fallback',
        'google fonts',
        'web fonts',
        'superseded',
      ],
      order: 3604,
      sidebarLabel: 'Typography',
      body: themeTypographyBody,
      documents: [FontConfigItemSchema],
      stories: ['US-THEMING-ISLANDS-DISPLAY-WIDGETS'],
    }),
    defineArticle({
      slug: 'design-md',
      title: 'DESIGN.md for Design Agents',
      description:
        'Export the design system as the DESIGN.md design agents read: token front matter, eight fixed sections, a sidecar, surface briefs and a PRODUCT.md.',
      keywords: [
        'sovrium',
        'DESIGN.md',
        'PRODUCT.md',
        'design agent',
        'design tokens',
        'design-system',
        'surface brief',
        'front matter',
      ],
      order: 3605,
      sidebarLabel: 'DESIGN.md for Design Agents',
      body: designMdBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'theme-spacing',
      title: 'Spacing, Radius & Elevation',
      description:
        'Three ladders that decide how much room things take and how far they sit off the page, plus how code blocks take their colours from the design.',
      keywords: [
        'sovrium',
        'spacing',
        'radius',
        'border radius',
        'elevation',
        'box-shadow',
        'design tokens',
        'code block',
        'syntax highlighting',
      ],
      order: 3608,
      sidebarLabel: 'Spacing & Surfaces',
      body: themeSpacingBody,
      documents: [],
      stories: [
        'US-THEMING-DEFAULT-THEME-ALIAS-UTILITIES',
        'US-THEMING-DESIGN-TOKENS-001',
        'US-THEMING-DESIGN-TOKENS-005',
        'US-THEMING-DESIGN-TOKENS-006',
      ],
    }),
    defineArticle({
      slug: 'theme-dark-mode',
      title: 'Baseline & Dark Mode',
      description:
        'What the app looks like before you style anything, and what it looks like at night — `baseline`, `darkColors` and `colorScheme`.',
      keywords: [
        'sovrium',
        'dark mode',
        'darkColors',
        'colorScheme',
        'baseline',
        'extend',
        'replace',
        'theme-toggle',
        'prefers-color-scheme',
      ],
      order: 3612,
      sidebarLabel: 'Baseline & Dark Mode',
      body: themeDarkModeBody,
      documents: [],
      stories: [
        'US-DESIGN-SYSTEM-FOUNDATIONS',
        'US-THEMING-DARK-COLOR-OVERRIDES',
        'US-THEMING-THEME-TOGGLE',
      ],
    }),
    defineArticle({
      slug: 'responsive-design',
      title: 'Responsive Design',
      description:
        '`design.breakpoints` names the widths at which the layout changes its mind, and every name becomes a mobile-first utility prefix.',
      keywords: [
        'sovrium',
        'responsive design',
        'breakpoints',
        'mobile-first',
        'media queries',
        'per-breakpoint overrides',
      ],
      order: 3616,
      sidebarLabel: 'Responsive Design',
      body: responsiveDesignBody,
      documents: [],
      stories: ['US-THEMING-RESPONSIVE-DESIGN'],
    }),
    defineArticle({
      slug: 'animations',
      title: 'Animations',
      description:
        '`design.motion` holds the duration ladder, the easing set, the named keyframe blocks, and the animations composed out of them.',
      keywords: [
        'sovrium',
        'animations',
        'motion',
        'keyframes',
        'durations',
        'easings',
        'transitions',
        'design tokens',
      ],
      order: 3620,
      sidebarLabel: 'Animations',
      body: animationsBody,
      documents: [DesignMotionSchema, AnimationConfigObjectSchema],
      stories: [
        'US-DESIGN-DESIGN-KEY',
        'US-THEMING-ANIMATIONS',
        'US-THEMING-ISLANDS-DATA-VIEWS',
        'US-THEMING-ISLANDS-FORM-CONTROLS',
        'US-THEMING-ISLANDS-FORMS-CHAT',
        'US-THEMING-ISLANDS-NAVIGATION',
        'US-THEMING-ISLANDS-OVERLAYS',
        'US-THEMING-ISLANDS-SPECIALTY-COMMENT-COUNT',
        'US-THEMING-ISLANDS-SPECIALTY-COMMENTS',
        'US-THEMING-ISLANDS-SPECIALTY-PRESENCE-INDICATOR',
      ],
    }),
  ],
})
