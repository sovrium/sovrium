/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AccessCountriesSchema, FormResultsSchema } from '@/domain/models/app/forms'
import formAccessLimitsBody from '@/domain/models/app/forms/form-access-limits.docs.md' with { type: 'file' }
import formAssignmentsBody from '@/domain/models/app/forms/form-assignments.docs.md' with { type: 'file' }
import formDraftAndTimerBody from '@/domain/models/app/forms/form-draft-and-timer.docs.md' with { type: 'file' }
import formEmailQuestionBody from '@/domain/models/app/forms/form-email-question.docs.md' with { type: 'file' }
import formFileStorageBody from '@/domain/models/app/forms/form-file-storage.docs.md' with { type: 'file' }
import formIdempotencyBody from '@/domain/models/app/forms/form-idempotency.docs.md' with { type: 'file' }
import formResultsBody from '@/domain/models/app/forms/form-results.docs.md' with { type: 'file' }
import formTrackersBody from '@/domain/models/app/forms/form-trackers.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** Articles split from the `form-delivery` section, each answering one request about a form. */
export const formDeliveryExtraArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'form-idempotency',
    title: 'Duplicate Submissions',
    description:
      'A submission sent twice is stored once: the idempotency key a form sends, and how a retry from your own client keeps it.',
    keywords: ['sovrium', 'form', 'Idempotency-Key', 'duplicate', 'retry'],
    order: 4401,
    sidebarLabel: 'Duplicate Submissions',
    body: formIdempotencyBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-results',
    title: 'Form Results Summary',
    description:
      'Publish a summary of chosen questions at `/forms/<name>/results`, to an audience you name, with `results`.',
    keywords: ['sovrium', 'form', 'results', 'poll results', 'summary'],
    order: 4402,
    sidebarLabel: 'Form Results Summary',
    body: formResultsBody,
    documents: [FormResultsSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'form-file-storage',
    title: 'Where Form Files Land',
    description:
      "Which bucket a form's files go to, the metadata each file carries into the table and the automation, and recording audio in the browser.",
    keywords: ['sovrium', 'form', 'bucket', 'file metadata', 'recordAudio', 'voice'],
    order: 4411,
    sidebarLabel: 'Where Form Files Land',
    body: formFileStorageBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-access-limits',
    title: 'Form Access Limits',
    description:
      "Narrow who reaches a form with a shared password, a list of email domains, a country rule, or a date a role's access ends.",
    keywords: [
      'sovrium',
      'form',
      'password',
      'emailDomains',
      'countries',
      'expires',
      'GEOIP_DATABASE',
    ],
    order: 4421,
    sidebarLabel: 'Form Access Limits',
    body: formAccessLimitsBody,
    documents: [AccessCountriesSchema],
    stories: ['US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY'],
  }),
  defineArticle({
    slug: 'form-assignments',
    title: 'Assigning a Form to People',
    description:
      "Assign a form to named people and follow who has answered: one assignment row per person, stamped by an automation, listed on an organiser's page.",
    keywords: ['sovrium', 'form', 'assign', 'who answered', 'follow-up'],
    order: 4422,
    sidebarLabel: 'Assigning a Form to People',
    body: formAssignmentsBody,
    documents: [],
    stories: ['US-FORMS-ASSIGNMENTS'],
  }),
  defineArticle({
    slug: 'form-draft-and-timer',
    title: 'Form Drafts & Time Limits',
    description:
      'Keep a form offline while it is written with `draft`, and give each respondent a set time to answer with `timeLimit`.',
    keywords: ['sovrium', 'form', 'draft', 'preview', 'timeLimit', 'timed test'],
    order: 4431,
    sidebarLabel: 'Form Drafts & Time Limits',
    body: formDraftAndTimerBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-trackers',
    title: 'Form Tracking Pixels',
    description:
      "Count a form's conversions in Google Analytics, Meta or Google Ads with `analytics.trackers`, only after the visitor accepts the purpose.",
    keywords: [
      'sovrium',
      'form',
      'trackers',
      'Google Analytics',
      'Meta pixel',
      'Google Ads',
      'conversion',
    ],
    order: 4441,
    sidebarLabel: 'Form Tracking Pixels',
    body: formTrackersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-email-question',
    title: 'Form Question in an Email',
    description:
      "Draw a form's first question inside a mail, one button per answer, with `emailQuestion` and the `formQuestion` helper.",
    keywords: ['sovrium', 'form', 'emailQuestion', 'formQuestion', 'NPS in email'],
    order: 4461,
    sidebarLabel: 'Form Question in an Email',
    body: formEmailQuestionBody,
    documents: [],
    stories: ['US-FORMS-QUESTION-IN-EMAIL'],
  }),
]
