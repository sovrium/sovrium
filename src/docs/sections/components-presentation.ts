/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import actionAllowOriginsBody from '@/domain/models/app/pages/components/action-allow-origins.docs.md' with { type: 'file' }
import contentComponentsBody from '@/domain/models/app/pages/components/component-types/content/content-components.docs.md' with { type: 'file' }
import mediaComponentsBody from '@/domain/models/app/pages/components/component-types/content/media-components.docs.md' with { type: 'file' }
import qrCodeAndFilePreviewBody from '@/domain/models/app/pages/components/component-types/content/qr-code-and-file-preview.docs.md' with { type: 'file' }
import displayComponentsBody from '@/domain/models/app/pages/components/component-types/display/display.docs.md' with { type: 'file' }
import stepperComponentBody from '@/domain/models/app/pages/components/component-types/display/stepper.docs.md' with { type: 'file' }
import timelineComponentBody from '@/domain/models/app/pages/components/component-types/display/timeline.docs.md' with { type: 'file' }
import feedbackComponentsBody from '@/domain/models/app/pages/components/component-types/feedback/feedback.docs.md' with { type: 'file' }
import buttonOutcomesBody from '@/domain/models/app/pages/components/component-types/interactive/button-outcomes.docs.md' with { type: 'file' }
import interactiveComponentsBody from '@/domain/models/app/pages/components/component-types/interactive/interactive.docs.md' with { type: 'file' }
import backlinksComponentBody from '@/domain/models/app/pages/components/component-types/navigation/backlinks.docs.md' with { type: 'file' }
import breadcrumbComponentBody from '@/domain/models/app/pages/components/component-types/navigation/breadcrumb.docs.md' with { type: 'file' }
import navigationComponentsBody from '@/domain/models/app/pages/components/component-types/navigation/navigation.docs.md' with { type: 'file' }
import overlayComponentsBody from '@/domain/models/app/pages/components/component-types/overlays/overlays.docs.md' with { type: 'file' }
import recordSheetBody from '@/domain/models/app/pages/components/component-types/overlays/record-sheet.docs.md' with { type: 'file' }
import organizationApiKeysBody from '@/domain/models/app/pages/components/component-types/specialty/organization-api-keys.docs.md' with { type: 'file' }
import organizationPeopleBody from '@/domain/models/app/pages/components/component-types/specialty/organization-people.docs.md' with { type: 'file' }
import organizationSettingsBody from '@/domain/models/app/pages/components/component-types/specialty/organization-settings.docs.md' with { type: 'file' }
import organizationSwitcherBody from '@/domain/models/app/pages/components/component-types/specialty/organization-switcher.docs.md' with { type: 'file' }
import socialComponentsBody from '@/domain/models/app/pages/components/component-types/specialty/social-components.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { presentationDetailArticles } from './components-presentation-details'
import { defineArticle, defineSection } from './define'

/**
 * The Presentation Components section: the types that write, show, navigate,
 * overlay and respond (content, media, display, stepper, navigation, overlays,
 * feedback, interactive and social). Its own rail group so the Components
 * groups stay short enough to scan; article slugs are unchanged. The articles
 * split from these, each answering one request, are in
 * `components-presentation-details.ts`.
 */
export const componentsPresentation = defineSection({
  slug: 'components-presentation',
  title: 'Presentation Components',
  order: 3201,
  tab: 'pages',
  articles: [
    defineArticle({
      slug: 'content-components',
      title: 'Content Components',
      description:
        'Text and prose blocks: headings, paragraphs and Markdown with `text`, keycaps with `kbd`, and a table of contents with `toc`.',
      keywords: ['sovrium', 'content', 'text', 'markdown', 'keycap', 'table of contents'],
      order: 3220,
      sidebarLabel: 'Content Components',
      body: contentComponentsBody,
      documents: [componentType('text'), componentType('kbd')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT',
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-KBD',
        'US-PAGES-LAYOUT-CONTENT-BLOCKS-001',
        'US-PAGES-LAYOUT-CONTENT-BLOCKS-005',
        'US-PAGES-LAYOUT-CONTENT-BLOCKS-006',
        'US-PAGES-LAYOUT-CONTENT-BLOCKS-007',
        // The pages search requirement (search-term highlighting) moved to the
        // `search-components` article: highlighting is a `listDisplay` and
        // in-component-search behaviour, not a property of the search box.
      ],
    }),
    defineArticle({
      slug: 'media-components',
      title: 'Media Components',
      description:
        'Pictures and icons: the `image` component with responsive sizing, lazy loading and a dark copy, and Lucide icons with `icon`.',
      keywords: ['sovrium', 'image', 'icon', 'lucide', 'picture', 'dark mode'],
      order: 3224,
      sidebarLabel: 'Media Components',
      body: mediaComponentsBody,
      documents: [componentType('image')],
      stories: ['US-PAGES-LAYOUT-ICONS', 'US-PAGES-MEDIA-MEDIA-COMPONENTS-001'],
    }),
    defineArticle({
      slug: 'qr-codes-and-file-previews',
      title: 'QR Codes & File Previews',
      description:
        '`qr-code` draws a scannable symbol for a short link or any text, and `file-preview` shows a stored file inline, with its viewer and a download.',
      keywords: ['sovrium', 'qr code', 'short link', 'file preview', 'pdf viewer', 'download'],
      order: 3225,
      sidebarLabel: 'QR Codes & File Previews',
      body: qrCodeAndFilePreviewBody,
      documents: [componentType('qr-code'), componentType('file-preview')],
      stories: ['US-PAGES-MEDIA-MEDIA-COMPONENTS-005'],
    }),
    defineArticle({
      slug: 'display-components',
      title: 'Display Components',
      description:
        'Content you mostly write yourself: empty states, scroll areas, accordions, scrolling marquees and list items.',
      keywords: ['sovrium', 'empty state', 'scroll area', 'accordion', 'marquee', 'list item'],
      order: 3228,
      sidebarLabel: 'Display Components',
      body: displayComponentsBody,
      documents: [
        componentType('empty'),
        componentType('scroll-area'),
        componentType('marquee'),
        componentType('accordion'),
      ],
      stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY', 'US-PAGES-LAYOUT-CONTENT-BLOCKS-004'],
    }),
    defineArticle({
      slug: 'timeline-component',
      title: 'The Timeline Component',
      description:
        'The `timeline` as a rail of authored events, or a Gantt of records with resizing, dependencies, milestones, critical path and totals.',
      keywords: ['sovrium', 'timeline', 'gantt', 'critical path', 'milestones', 'utilization'],
      order: 3228.5,
      sidebarLabel: 'Timeline',
      body: timelineComponentBody,
      documents: [componentType('timeline')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW',
        'US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-SYSTEM-READ-ENDPOINT-DATA-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'stepper-component',
      title: 'The Stepper Component',
      description:
        "The `stepper` component: one task split into ordered steps, each step's body any component.",
      keywords: ['sovrium', 'stepper', 'wizard', 'steps', 'multi-step'],
      order: 3229,
      sidebarLabel: 'Stepper',
      body: stepperComponentBody,
      documents: [componentType('stepper')],
      stories: [],
    }),
    defineArticle({
      slug: 'navigation-components',
      title: 'Navigation Components',
      description:
        'A site menu with panels of links, a phone tab bar fixed to the bottom of the screen, and page numbers for a list or table.',
      keywords: ['sovrium', 'navigation menu', 'bottom bar', 'tab bar', 'pagination', 'menu'],
      order: 3232,
      sidebarLabel: 'Navigation Components',
      body: navigationComponentsBody,
      documents: [componentType('navigation-menu'), componentType('pagination')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-NAVIGATION-GAPS',
        'US-PAGES-LAYOUT-NAVIGATION',
        'US-PAGES-NAVIGATION-003',
      ],
    }),
    defineArticle({
      slug: 'breadcrumb-component',
      title: 'Breadcrumbs',
      description:
        'The `breadcrumb` component: a trail of links to the pages above this one, written out or derived from the page path.',
      keywords: ['sovrium', 'breadcrumb', 'trail', 'derive path', 'navigation'],
      order: 3232.5,
      sidebarLabel: 'Breadcrumbs',
      body: breadcrumbComponentBody,
      documents: [componentType('breadcrumb')],
      stories: ['US-PAGES-NAVIGATION-001', 'US-PAGES-NAVIGATION-BREADCRUMB-DERIVED'],
    }),
    defineArticle({
      slug: 'backlinks-component',
      title: 'The Backlinks Component',
      description:
        'The `backlinks` component: the pages that link to this one, under « Linked from », each a link to that page.',
      keywords: ['sovrium', 'backlinks', 'linked from', 'links', 'wiki'],
      order: 3233,
      sidebarLabel: 'Backlinks',
      body: backlinksComponentBody,
      documents: [],
      stories: ['US-PAGES-NAVIGATION-BACKLINKS'],
    }),
    defineArticle({
      slug: 'overlay-components',
      title: 'Overlay Components',
      description:
        'Dialogs and side panels that float above the page: `dialog`, with a form or any content, and `sheet`, a panel that slides in from an edge.',
      keywords: ['sovrium', 'dialog', 'modal', 'drawer', 'sheet', 'popup'],
      order: 3236,
      sidebarLabel: 'Overlay Components',
      body: overlayComponentsBody,
      documents: [componentType('dialog')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-OVERLAYS-GAPS',
        'US-PAGES-OVERLAYS-002',
        'US-PAGES-OVERLAYS-007',
      ],
    }),
    defineArticle({
      slug: 'record-sheet',
      title: 'The Record Sheet',
      description:
        'A `sheet` bound to a record: a panel opened from a table row that shows and edits its fields, creates a record, and keeps its address shareable.',
      keywords: ['sovrium', 'sheet', 'record drawer', 'record detail', 'recordFields', 'edit'],
      order: 3237,
      sidebarLabel: 'Record Sheet',
      body: recordSheetBody,
      documents: [componentType('sheet')],
      stories: [
        'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-001',
        'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-002',
        'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-003',
        'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-006',
        'US-PAGES-OVERLAYS-009',
        'US-PAGES-OVERLAYS-010',
        'US-PAGES-OVERLAYS-RECORD-DRAWER-LINKS',
      ],
    }),
    defineArticle({
      slug: 'feedback-components',
      title: 'Feedback Components',
      description:
        'Status and loading feedback: a determinate progress bar, circle or step rail, an indeterminate spinner, and shaped skeleton placeholders.',
      keywords: ['sovrium', 'progress', 'progress bar', 'progress circle', 'spinner', 'skeleton'],
      order: 3240,
      sidebarLabel: 'Feedback Components',
      body: feedbackComponentsBody,
      documents: [componentType('progress'), componentType('skeleton')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FEEDBACK',
        'US-PAGES-FEEDBACK-PROGRESS',
        'US-PAGES-FEEDBACK-PROGRESS-CIRCLE',
        'US-PAGES-FEEDBACK-PROGRESS-STEPS',
        'US-PAGES-FEEDBACK-SKELETON',
        'US-PAGES-OVERLAYS-005',
        'US-PAGES-OVERLAYS-006',
      ],
    }),
    defineArticle({
      slug: 'interactive-components',
      title: 'Interactive Components',
      description:
        'Buttons a reader clicks: `button` with its variants, sizes, icon and confirmation, `button-group` for joined controls, and `theme-toggle`.',
      keywords: ['sovrium', 'button', 'button group', 'confirm', 'theme toggle', 'dark mode'],
      order: 3244,
      sidebarLabel: 'Interactive Components',
      body: interactiveComponentsBody,
      documents: [componentType('button'), componentType('theme-toggle')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-INTERACTIVE',
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT',
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-INTERACTIVE-UI-LIFECYCLE',
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-IDENTITY',
        'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT',
        'US-PAGES-NAVIGATION-006',
      ],
    }),
    defineArticle({
      slug: 'button-outcomes',
      title: 'Button Conditions & Outcomes',
      description:
        'Disable a button on some records, hide or disable it while a data component reads, and open a pre-filled picker on a record.',
      keywords: ['sovrium', 'disabledWhen', 'disabledReason', 'hiddenWhenRead', 'editSelect'],
      order: 3245,
      sidebarLabel: 'Button Conditions & Outcomes',
      body: buttonOutcomesBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'action-allow-origins',
      title: 'Sending a member to another site',
      description:
        '`onSuccess.allowOrigins`: the sites one action may send the reader to, when the address is one its run returned.',
      keywords: [
        'sovrium',
        'allowOrigins',
        'onSuccess',
        'navigate',
        '$response',
        'checkout',
        'redirect',
        'origin',
      ],
      order: 3246,
      sidebarLabel: 'Sending to another site',
      body: actionAllowOriginsBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'social-components',
      title: 'Social Components',
      description:
        "The `comments` component: a record's comment thread, with its order, heading and live replies, and how sharing is composed from types that already exist.",
      keywords: ['sovrium', 'comments', 'thread', 'discussion', 'sharing', 'live replies'],
      order: 3248,
      sidebarLabel: 'Social Components',
      body: socialComponentsBody,
      documents: [componentType('comments')],
      stories: [
        'US-PAGES-SOCIAL-COMMENTS-001',
        'US-PAGES-SOCIAL-COMMENTS-002',
        'US-PAGES-SOCIAL-COMMENTS-003',
        'US-PAGES-SOCIAL-COMMENTS-004',
        'US-PAGES-SOCIAL-COMMENTS-005',
        'US-PAGES-SOCIAL-COMMENTS-RECORD-BINDING',
      ],
    }),
    defineArticle({
      slug: 'organization-switcher-component',
      title: 'Organization Switcher',
      description:
        'The `organization-switcher` component: the customer organisation the reader works in, by name and role, and a menu to work in another of hers.',
      keywords: [
        'sovrium',
        'organization switcher',
        'change organization',
        'switch customer',
        'workspace menu',
        'multi-tenant',
      ],
      order: 3232.45,
      sidebarLabel: 'Organization Switcher',
      body: organizationSwitcherBody,
      documents: [],
      stories: ['US-PAGES-ORGANIZATIONS-SWITCHER'],
    }),
    defineArticle({
      slug: 'organization-people-component',
      title: 'Organization People',
      description:
        'The `organization-people` component: who belongs to a customer organisation, where its owner invites, changes roles and removes, and a member may leave.',
      keywords: [
        'sovrium',
        'organization people',
        'team page',
        'invite colleagues',
        'multi-tenant',
      ],
      order: 3232.46,
      sidebarLabel: 'Organization People',
      body: organizationPeopleBody,
      documents: [],
      stories: ['US-PAGES-ORGANIZATIONS-PEOPLE'],
    }),
    defineArticle({
      slug: 'organization-settings-component',
      title: 'Organization Settings',
      description:
        'The `organization-settings` component: where the owner of a customer organisation renames it, downloads everything it holds, and closes it.',
      keywords: [
        'sovrium',
        'organization settings',
        'rename organization',
        'close organization',
        'multi-tenant',
      ],
      order: 3232.47,
      sidebarLabel: 'Organization Settings',
      body: organizationSettingsBody,
      documents: [],
      stories: ['US-PAGES-ORGANIZATIONS-SETTINGS'],
    }),
    defineArticle({
      slug: 'organization-api-keys-component',
      title: 'Organization API Keys',
      description:
        'The `organization-api-keys` component: the API keys that work in a customer organisation, where its people make their own and its owner revokes any.',
      keywords: [
        'sovrium',
        'organization api keys',
        'customer api key',
        'revoke key',
        'multi-tenant',
      ],
      order: 3232.48,
      sidebarLabel: 'Organization API Keys',
      body: organizationApiKeysBody,
      documents: [],
      stories: ['US-PAGES-ORGANIZATIONS-API-KEYS'],
    }),
    ...presentationDetailArticles,
  ],
})
