/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import consentBannerBody from '@/domain/models/app/consent/consent-banner.docs.md' with { type: 'file' }
import engineTextComponentsBody from '@/domain/models/app/languages/engine-text-components.docs.md' with { type: 'file' }
import engineTextFormsBody from '@/domain/models/app/languages/engine-text-forms.docs.md' with { type: 'file' }
import engineTextGridsAuthBody from '@/domain/models/app/languages/engine-text-grids-auth.docs.md' with { type: 'file' }
import languageChoiceBody from '@/domain/models/app/languages/language-choice.docs.md' with { type: 'file' }
import linkClicksAndQrBody from '@/domain/models/app/links/link-clicks-and-qr.docs.md' with { type: 'file' }
import notificationRemindersBody from '@/domain/models/app/notifications/notification-reminders.docs.md' with { type: 'file' }
import redirectPatternsBody from '@/domain/models/app/redirects/redirect-patterns.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Pages article split from Visitor Consent: the banner's look, words and where it is drawn. */
export const consentArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'consent-banner',
    title: 'Consent Banner Look and Words',
    description:
      'Restyle the consent banner, rename its buttons in each language, and know which pages draw it.',
    keywords: ['sovrium', 'consent banner', 'cookie banner', 'style', 'translate', 'acceptAll'],
    order: 3632.5,
    sidebarLabel: 'Consent Banner',
    body: consentBannerBody,
    documents: [],
    stories: [],
  }),
]

/** The App Schema articles split from Redirects, Notifications and Short Links, one request each. */
export const appSchemaSiteArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'redirect-patterns',
    title: 'Redirecting a Family of URLs',
    description:
      'Retire many old addresses with one rule: a `:name` segment in `from` captures a path segment that `to` writes back.',
    keywords: ['sovrium', 'redirects', 'pattern', 'capture', 'url migration', 'wildcard'],
    order: 9030.5,
    sidebarLabel: 'Redirect Patterns',
    body: redirectPatternsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'notification-reminders',
    title: 'Personal Reminders',
    description:
      'Let each person set a reminder on a record for herself: a reminders table, a form on the page, and a scheduled automation.',
    keywords: ['sovrium', 'reminders', 'remind me', 'notifications', 'cron', 'due date'],
    order: 9035.5,
    sidebarLabel: 'Personal Reminders',
    body: notificationRemindersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'link-clicks-and-qr',
    title: 'Link Clicks, QR Codes and A/B Splits',
    description:
      "Print a short link's QR code, split its visitors between destinations, read its clicks, and make links at runtime.",
    keywords: ['sovrium', 'short links', 'qr code', 'a/b test', 'click analytics', 'targets'],
    order: 9040.5,
    sidebarLabel: 'Link Clicks & QR Codes',
    body: linkClicksAndQrBody,
    documents: [],
    stories: ['US-LINKS-ADVANCED-ROUTING', 'US-LINKS-CLICK-EVENTS', 'US-LINKS-QR-CODES'],
  }),
]

/** The App Schema articles split from Languages and Engine Interface Text: the reader's language, and the engine's keys by surface. */
export const languageArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'language-choice',
    title: "Choosing a Reader's Language",
    description:
      "How a page's language is picked, how a reader's choice is remembered on her browser or account, and what an unprefixed address answers.",
    keywords: [
      'sovrium',
      'languages',
      'language switcher',
      'Accept-Language',
      'cookie',
      'detectBrowser',
    ],
    order: 9020.2,
    sidebarLabel: 'Choosing the language',
    body: languageChoiceBody,
    documents: [],
    stories: ['US-I18N-MULTI-LANGUAGE-APPS-004'],
  }),
  defineArticle({
    slug: 'engine-text-forms',
    title: 'Engine Text Keys for Forms',
    description:
      'The `sovrium.form.*` keys that rename the words a form draws itself: buttons, error messages, steps, questions and timers.',
    keywords: ['sovrium', 'translations', 'form words', 'form translation keys', 'error messages'],
    order: 9020.6,
    sidebarLabel: 'Engine keys: forms',
    body: engineTextFormsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'engine-text-grids-auth',
    title: 'Engine Text Keys for Grids and Sign-in',
    description:
      'The `sovrium.` keys that rename the words a grid, a filter bar and the sign-in and account screens draw themselves.',
    keywords: ['sovrium', 'translations', 'datatable', 'filterBar', 'auth', 'sign-in words'],
    order: 9020.7,
    sidebarLabel: 'Engine keys: grids & sign-in',
    body: engineTextGridsAuthBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'engine-text-components',
    title: 'Engine Text Keys for Components and Controls',
    description:
      'The `sovrium.` keys for the loading, empty and failure words of components, and the labels of dialogs, pickers, search, players and print.',
    keywords: [
      'sovrium',
      'translations',
      'empty state',
      'loading',
      'search placeholder',
      'controls',
    ],
    order: 9020.8,
    sidebarLabel: 'Engine keys: components',
    body: engineTextComponentsBody,
    documents: [],
    stories: [],
  }),
]
