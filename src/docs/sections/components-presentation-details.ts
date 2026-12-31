/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import codeBlockBody from '@/domain/models/app/pages/components/component-types/content/code-block.docs.md' with { type: 'file' }
import iframeEmbedBody from '@/domain/models/app/pages/components/component-types/content/iframe-embed.docs.md' with { type: 'file' }
import inlineSvgBody from '@/domain/models/app/pages/components/component-types/content/inline-svg.docs.md' with { type: 'file' }
import mediaSeekBody from '@/domain/models/app/pages/components/component-types/content/media-seek.docs.md' with { type: 'file' }
import searchInputBody from '@/domain/models/app/pages/components/component-types/content/search-input.docs.md' with { type: 'file' }
import videoAndAudioBody from '@/domain/models/app/pages/components/component-types/content/video-and-audio.docs.md' with { type: 'file' }
import avatarBody from '@/domain/models/app/pages/components/component-types/display/avatar.docs.md' with { type: 'file' }
import descriptionListBody from '@/domain/models/app/pages/components/component-types/display/description-list.docs.md' with { type: 'file' }
import swatchBody from '@/domain/models/app/pages/components/component-types/display/swatch.docs.md' with { type: 'file' }
import tabsBody from '@/domain/models/app/pages/components/component-types/display/tabs.docs.md' with { type: 'file' }
import alertAndBadgeBody from '@/domain/models/app/pages/components/component-types/interactive/alert-and-badge.docs.md' with { type: 'file' }
import buttonAfterActionBody from '@/domain/models/app/pages/components/component-types/interactive/button-after-action.docs.md' with { type: 'file' }
import consentChoiceBody from '@/domain/models/app/pages/components/component-types/interactive/consent-choice.docs.md' with { type: 'file' }
import linkBody from '@/domain/models/app/pages/components/component-types/interactive/link.docs.md' with { type: 'file' }
import commandGroupsBody from '@/domain/models/app/pages/components/component-types/navigation/command-groups.docs.md' with { type: 'file' }
import dropdownMenusBody from '@/domain/models/app/pages/components/component-types/navigation/dropdown-menus.docs.md' with { type: 'file' }
import notificationBellBody from '@/domain/models/app/pages/components/component-types/navigation/notification-bell.docs.md' with { type: 'file' }
import alertDialogBody from '@/domain/models/app/pages/components/component-types/overlays/alert-dialog.docs.md' with { type: 'file' }
import popoversBody from '@/domain/models/app/pages/components/component-types/overlays/popovers.docs.md' with { type: 'file' }
import recordSheetActionsBody from '@/domain/models/app/pages/components/component-types/overlays/record-sheet-actions.docs.md' with { type: 'file' }
import recordSheetRelatedBody from '@/domain/models/app/pages/components/component-types/overlays/record-sheet-related.docs.md' with { type: 'file' }
import recordSheetRepeatBody from '@/domain/models/app/pages/components/component-types/overlays/record-sheet-repeat.docs.md' with { type: 'file' }
import toastBody from '@/domain/models/app/pages/components/component-types/overlays/toast.docs.md' with { type: 'file' }
import commentCountBody from '@/domain/models/app/pages/components/component-types/specialty/comment-count.docs.md' with { type: 'file' }
import commentFormattingBody from '@/domain/models/app/pages/components/component-types/specialty/comment-formatting.docs.md' with { type: 'file' }
import guestCommentsBody from '@/domain/models/app/pages/components/component-types/specialty/guest-comments.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The Presentation Components articles split from the section's overviews,
 * each answering one request about one component or one of its behaviours.
 */
export const presentationDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'code-block-component',
    title: 'Code Blocks',
    description:
      'The `code` component: a highlighted block with a file or terminal frame, a copy button and line numbers, written out or built from an endpoint.',
    keywords: ['sovrium', 'code block', 'syntax highlighting', 'copy button', 'contentFrom'],
    order: 3221,
    sidebarLabel: 'Code Blocks',
    body: codeBlockBody,
    documents: [componentType('code')],
    stories: [
      'US-PAGES-LAYOUT-CODE-CONTENT-FROM',
      'US-PAGES-LAYOUT-CONTENT-BLOCKS-002',
      'US-PAGES-LAYOUT-CONTENT-BLOCKS-008',
    ],
  }),
  defineArticle({
    slug: 'search-box-component',
    title: 'The Search Box',
    description:
      'The `search-input` component: a search box that narrows the data components on its channel, or lists matching pages or records below it.',
    keywords: ['sovrium', 'search box', 'search-input', 'full-text search', 'publishes'],
    order: 3222,
    sidebarLabel: 'Search Box',
    body: searchInputBody,
    documents: [componentType('search-input')],
    stories: [],
  }),
  defineArticle({
    slug: 'inline-svg-images',
    title: "SVG Images in the App's Colours",
    description:
      'An `image` with `inlineSvg` writes an SVG from your public directory into the page, so its colours follow your design in both schemes.',
    keywords: ['sovrium', 'inlineSvg', 'svg', 'currentColor', 'dark mode', 'image'],
    order: 3224.2,
    sidebarLabel: 'Inline SVG',
    body: inlineSvgBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'video-and-audio',
    title: 'Video and Audio Players',
    description:
      'The `video` and `audio` components: a file or a YouTube or Vimeo address, with Sovrium controls, captions and a player you can style.',
    keywords: ['sovrium', 'video', 'audio', 'youtube', 'captions', 'player'],
    order: 3224.4,
    sidebarLabel: 'Video & Audio',
    body: videoAndAudioBody,
    documents: [],
    stories: ['US-PAGES-MEDIA-MEDIA-COMPONENTS-002', 'US-PAGES-MEDIA-MEDIA-COMPONENTS-003'],
  }),
  defineArticle({
    slug: 'play-from-a-moment',
    title: 'Playing a Recording From a Moment',
    description:
      'A `seek` action moves a video or audio player to a moment, so a transcript plays the call from the line the reader clicks.',
    keywords: ['sovrium', 'seek', 'transcript', 'timestamp', 'video', 'audio'],
    order: 3224.6,
    sidebarLabel: 'Play From a Moment',
    body: mediaSeekBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'iframe-embeds',
    title: 'Embedded Pages',
    description:
      'The `iframe` component: another page or site shown inside yours, with its title, sandbox, permissions and shape.',
    keywords: ['sovrium', 'iframe', 'embed', 'sandbox', 'map', 'booking'],
    order: 3224.8,
    sidebarLabel: 'Embedded Pages',
    body: iframeEmbedBody,
    documents: [],
    stories: ['US-PAGES-MEDIA-MEDIA-COMPONENTS-004'],
  }),
  defineArticle({
    slug: 'avatar-component',
    title: 'Avatars',
    description:
      'The `avatar` component: a person or a record as a small round mark, alone or as a stack read from the config or from records.',
    keywords: ['sovrium', 'avatar', 'initials', 'avatar stack', 'profile picture'],
    order: 3228.1,
    sidebarLabel: 'Avatars',
    body: avatarBody,
    documents: [componentType('avatar')],
    stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-AVATAR'],
  }),
  defineArticle({
    slug: 'description-list-component',
    title: 'Term-and-Detail Lists',
    description:
      'The `description-list` component pairs a term with its detail, and `record-field` draws one field of a bound record as its type.',
    keywords: ['sovrium', 'description list', 'record-field', 'details', 'fieldsFrom'],
    order: 3228.2,
    sidebarLabel: 'Term-and-Detail Lists',
    body: descriptionListBody,
    documents: [componentType('description-list'), componentType('record-field')],
    stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-DESCRIPTION-LIST'],
  }),
  defineArticle({
    slug: 'tabs-component',
    title: 'Tabs',
    description:
      'The `tabs` component: panels behind triggers, each tab with its own address, and only the open panel read and sent.',
    keywords: ['sovrium', 'tabs', 'tab panel', 'defaultTab', 'query'],
    order: 3228.3,
    sidebarLabel: 'Tabs',
    body: tabsBody,
    documents: [componentType('tabs')],
    stories: [],
  }),
  defineArticle({
    slug: 'token-swatches',
    title: 'Design Token Swatches',
    description:
      'The `swatch` component: one design token drawn by name, a colour as a chip with its contrast grade, or an easing token as a curve.',
    keywords: ['sovrium', 'swatch', 'design token', 'contrast', 'style guide'],
    order: 3228.4,
    sidebarLabel: 'Token Swatches',
    body: swatchBody,
    documents: [componentType('swatch')],
    stories: [],
  }),
  defineArticle({
    slug: 'dropdown-menus',
    title: 'Dropdown, Context and Bar Menus',
    description:
      'The `dropdown-menu`, `context-menu` and `menubar` components: rows that run actions, sub-menus, switches, radio choices and theme rows.',
    keywords: ['sovrium', 'dropdown menu', 'context menu', 'menubar', 'sub-menu', 'split button'],
    order: 3232.2,
    sidebarLabel: 'Menus',
    body: dropdownMenusBody,
    documents: [
      componentType('dropdown-menu'),
      componentType('context-menu'),
      componentType('menubar'),
    ],
    stories: ['US-PAGES-NAVIGATION-002', 'US-PAGES-NAVIGATION-SPLIT-BUTTON'],
  }),
  defineArticle({
    slug: 'command-box-quick-actions',
    title: 'Command Box Quick Actions',
    description:
      'The `command` component with `groups`: a keyboard-first box of your own quick actions and links, narrowed as the reader types.',
    keywords: ['sovrium', 'command', 'quick actions', 'groups', 'shortcut'],
    order: 3232.3,
    sidebarLabel: 'Command Quick Actions',
    body: commandGroupsBody,
    documents: [componentType('command')],
    stories: ['US-PAGES-NAVIGATION-COMMAND-PALETTE-CONFIG'],
  }),
  defineArticle({
    slug: 'notification-bell-component',
    title: 'The Notification Bell',
    description:
      "The `notification-bell` component: the signed-in reader's unread count and latest notifications, each opening its record.",
    keywords: ['sovrium', 'notification bell', 'unread', 'notifications', 'sourceHrefs'],
    order: 3232.4,
    sidebarLabel: 'Notification Bell',
    body: notificationBellBody,
    documents: [componentType('notification-bell')],
    stories: ['US-PAGES-NAVIGATION-NOTIFICATION-BELL'],
  }),
  defineArticle({
    slug: 'alert-dialog-component',
    title: 'Confirmation Dialogs',
    description:
      'The `alert-dialog` component: a confirmation before a destructive action, with an optional typed check and the run it starts.',
    keywords: ['sovrium', 'alert dialog', 'confirm', 'confirmText', 'destructive'],
    order: 3236.2,
    sidebarLabel: 'Confirmation Dialogs',
    body: alertDialogBody,
    documents: [componentType('alert-dialog')],
    stories: ['US-PAGES-OVERLAYS-001'],
  }),
  defineArticle({
    slug: 'popovers-and-tooltips',
    title: 'Popovers, Tooltips and Hover Cards',
    description:
      'Small panels anchored to what opened them: `popover` on click, `tooltip` on hover, and `hover-card` on hover with richer content.',
    keywords: ['sovrium', 'popover', 'tooltip', 'hover card', 'floatingSide'],
    order: 3236.4,
    sidebarLabel: 'Popovers & Tooltips',
    body: popoversBody,
    documents: [componentType('popover'), componentType('tooltip'), componentType('hover-card')],
    stories: ['US-PAGES-OVERLAYS-003', 'US-PAGES-OVERLAYS-004', 'US-PAGES-OVERLAYS-008'],
  }),
  defineArticle({
    slug: 'toast-component',
    title: 'Toasts',
    description:
      'Short messages in a corner of the screen, raised by an action or placed with a `toast` component, with a tone, a title and a button.',
    keywords: ['sovrium', 'toast', 'notification', 'snackbar', 'sonner', 'retry'],
    order: 3236.6,
    sidebarLabel: 'Toasts',
    body: toastBody,
    documents: [],
    stories: [
      'US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-001',
      'US-PAGES-FEEDBACK-TOAST-NOTIFICATIONS-002',
    ],
  }),
  defineArticle({
    slug: 'record-sheet-actions',
    title: 'Record Sheet Fields and Actions',
    description:
      'Choose how a record sheet draws each field, rename stored values, read a system endpoint, and add footer buttons acting on the record.',
    keywords: ['sovrium', 'sheet', 'recordFields', 'renderAs', 'valueLabels', 'footer actions'],
    order: 3237.2,
    sidebarLabel: 'Sheet Fields & Actions',
    body: recordSheetActionsBody,
    documents: [],
    stories: [
      'US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007',
      'US-PAGES-OVERLAYS-RECORD-DRAWER-VISIBLE-WHEN',
      'US-PAGES-OVERLAYS-RECORD-DRAWER-VALUE-LABELS',
      'US-PAGES-OVERLAYS-RECORD-DRAWER-SYSTEM-CHANNEL',
    ],
  }),
  defineArticle({
    slug: 'record-sheet-related',
    title: 'Related Records and Stepping in a Record Sheet',
    description:
      'List the rows of another table that point at the open record, and step to the previous or next record of the table it came from.',
    keywords: ['sovrium', 'sheet', 'related', 'siblings', 'previous', 'next'],
    order: 3237.4,
    sidebarLabel: 'Sheet Related & Stepping',
    body: recordSheetRelatedBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-005'],
  }),
  defineArticle({
    slug: 'record-sheet-repeat',
    title: 'Repeated Content in a Record Sheet',
    description:
      "Content after a record sheet's fields, and a `container` with `repeat` that draws its children once per element of a list the record carries.",
    keywords: ['sovrium', 'sheet', 'repeat', 'container', 'nested list'],
    order: 3237.6,
    sidebarLabel: 'Sheet Repeated Content',
    body: recordSheetRepeatBody,
    documents: [],
    stories: ['US-PAGES-OVERLAYS-RECORD-DRAWER-REPEAT-FILL'],
  }),
  defineArticle({
    slug: 'links-component',
    title: 'Links and the Current Item',
    description:
      'The `link` component: an anchor to a page or a site, a clickable picture, and `activeWhen` to mark the current item of a set.',
    keywords: ['sovrium', 'link', 'href', 'activeWhen', 'aria-current', 'new tab'],
    order: 3244.2,
    sidebarLabel: 'Links',
    body: linkBody,
    documents: [componentType('link')],
    stories: ['US-PAGES-NAVIGATION-ACTIVE-ITEM-MARKER'],
  }),
  defineArticle({
    slug: 'alerts-and-badges',
    title: 'Alerts and Badges',
    description:
      'The `alert` component, a callout the reader must see, and the `badge`: a status word, a live status dot, or a contrast grade.',
    keywords: ['sovrium', 'alert', 'callout', 'badge', 'status badge', 'contrast'],
    order: 3244.4,
    sidebarLabel: 'Alerts & Badges',
    body: alertAndBadgeBody,
    documents: [componentType('alert'), componentType('badge')],
    stories: ['US-PAGES-DISPLAY-STATUS-INDICATOR', 'US-PAGES-LAYOUT-CONTENT-BLOCKS-003'],
  }),
  defineArticle({
    slug: 'consent-choice-component',
    title: 'Visitor Consent Choice',
    description:
      "The `consent-choice` component: a visitor's own on-or-off choice for one purpose, such as analytics, kept in their browser.",
    keywords: ['sovrium', 'consent', 'opt-out', 'analytics', 'privacy'],
    order: 3244.6,
    sidebarLabel: 'Consent Choice',
    body: consentChoiceBody,
    documents: [componentType('consent-choice')],
    stories: ['US-PAGES-INTERACTIVITY-CONSENT-CHOICE'],
  }),
  defineArticle({
    slug: 'button-after-action',
    title: "After a Button's Action Answers",
    description:
      'What a button does once its action has answered: a toast, closing the dialog around it, going to another page, or showing an error.',
    keywords: ['sovrium', 'onSuccess', 'onError', 'close', 'navigate', 'toast'],
    order: 3245.5,
    sidebarLabel: 'After the Action',
    body: buttonAfterActionBody,
    documents: [],
    stories: [
      'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-FEEDBACK',
      'US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-FETCH-BUTTON',
    ],
  }),
  defineArticle({
    slug: 'comment-formatting',
    title: 'Comment Formatting, Files and Mentions',
    description:
      'What a writer can put in a comment: Markdown with a Formatting toolbar, attached files with thumbnails, and @mentions.',
    keywords: ['sovrium', 'comments', 'markdown', 'attachments', 'mentions'],
    order: 3248.2,
    sidebarLabel: 'Comment Formatting & Files',
    body: commentFormattingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'guest-comments',
    title: 'Guest Comments',
    description:
      'Let visitors who are not signed in comment on a public record, with a name and an email, moderation, replies and spam rules.',
    keywords: ['sovrium', 'guest comments', 'moderation', 'threading', 'spam', 'replies'],
    order: 3248.4,
    sidebarLabel: 'Guest Comments',
    body: guestCommentsBody,
    documents: [],
    stories: [
      'US-PAGES-SOCIAL-PUBLIC-COMMENTS-001',
      'US-PAGES-SOCIAL-PUBLIC-COMMENTS-002',
      'US-PAGES-SOCIAL-PUBLIC-COMMENTS-003',
      'US-PAGES-SOCIAL-PUBLIC-COMMENTS-004',
      'US-PAGES-SOCIAL-PUBLIC-COMMENTS-005',
    ],
  }),
  defineArticle({
    slug: 'comment-counts',
    title: 'Comment Counts',
    description:
      'The `comments` component with `display: count`: one inline total of approved comments, worded in the page language or by your own forms.',
    keywords: ['sovrium', 'comment count', 'plural', 'display count', 'commentCount'],
    order: 3248.6,
    sidebarLabel: 'Comment Counts',
    body: commentCountBody,
    documents: [],
    stories: ['US-PAGES-SOCIAL-COMMENTS-006'],
  }),
]
