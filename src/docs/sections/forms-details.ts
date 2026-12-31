/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  CalculationFieldSchema,
  FormDisplaySchema,
  FormEndingSchema,
  FormMetaSchema,
  FormOnErrorSchema,
  InlinePrefillSchema,
  QuestionRefFieldStruct,
  RepeatFieldSchema,
  SectionFieldSchema,
  SignatureFieldSchema,
} from '@/domain/models/app/forms'
import { AppointmentBusyTimesSchema } from '@/domain/models/app/forms/fields/appointment-busy-times'
import {
  FormAddressSchema,
  FormOtherChoiceSchema,
  FormRatingSchema,
} from '@/domain/models/app/forms/fields/standalone'
import formAppointmentBusyTimesBody from '@/domain/models/app/forms/form-appointment-busy-times.docs.md' with { type: 'file' }
import formCalculationsBody from '@/domain/models/app/forms/form-calculations.docs.md' with { type: 'file' }
import formChildRecordBody from '@/domain/models/app/forms/form-child-record.docs.md' with { type: 'file' }
import formChoiceQuestionsBody from '@/domain/models/app/forms/form-choice-questions.docs.md' with { type: 'file' }
import formChoicesSourceBody from '@/domain/models/app/forms/form-choices-source.docs.md' with { type: 'file' }
import formDatesLookupsBody from '@/domain/models/app/forms/form-dates-lookups.docs.md' with { type: 'file' }
import formDisplayBody from '@/domain/models/app/forms/form-display.docs.md' with { type: 'file' }
import formEndingsBody from '@/domain/models/app/forms/form-endings.docs.md' with { type: 'file' }
import formErrorMessagesBody from '@/domain/models/app/forms/form-error-messages.docs.md' with { type: 'file' }
import formLanguagesBody from '@/domain/models/app/forms/form-languages.docs.md' with { type: 'file' }
import formPipingBody from '@/domain/models/app/forms/form-piping.docs.md' with { type: 'file' }
import formPrefetchBody from '@/domain/models/app/forms/form-prefetch.docs.md' with { type: 'file' }
import formPrefillRecordsBody from '@/domain/models/app/forms/form-prefill-records.docs.md' with { type: 'file' }
import formQuizResultsBody from '@/domain/models/app/forms/form-quiz-results.docs.md' with { type: 'file' }
import formRepeatBody from '@/domain/models/app/forms/form-repeat.docs.md' with { type: 'file' }
import formReviewBody from '@/domain/models/app/forms/form-review.docs.md' with { type: 'file' }
import formSharingBody from '@/domain/models/app/forms/form-sharing.docs.md' with { type: 'file' }
import formSignatureRefsBody from '@/domain/models/app/forms/form-signature-refs.docs.md' with { type: 'file' }
import formSpecialAnswersBody from '@/domain/models/app/forms/form-special-answers.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** Articles split from the `forms` section, each answering one request about a form. */
export const formsExtraArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'form-sharing',
    title: 'Sharing a Form',
    description: "A form's QR code and the card its shared link shows, with `meta`.",
    keywords: ['sovrium', 'form', 'QR code', 'share link', 'meta', 'social card'],
    order: 4001,
    sidebarLabel: 'Sharing a Form',
    body: formSharingBody,
    documents: [FormMetaSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'form-languages',
    title: 'Form Words in Other Languages',
    description:
      "A form's buttons, progress line, refusals and mails ship in forty-two languages, picked by the page's language, and any of them can be reworded.",
    keywords: [
      'sovrium',
      'form',
      'form languages',
      'translation',
      'right to left',
      'requiredLegend',
    ],
    order: 4002,
    sidebarLabel: 'Form Words in Other Languages',
    body: formLanguagesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-choices-source',
    title: 'Form Choices from a Table',
    description:
      "Offer a form question's choices from a table's rows with `optionsSource`, so a row added there is offered on the next load.",
    keywords: ['sovrium', 'form', 'optionsSource', 'choices from a table', 'dropdown from table'],
    order: 4011,
    sidebarLabel: 'Form Choices from a Table',
    body: formChoicesSourceBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-calculations',
    title: 'Calculated Form Fields',
    description:
      'A read-only `calculation` field that shows a value computed from other answers, such as a total, recomputed as they change.',
    keywords: ['sovrium', 'form', 'calculation', 'formula', 'total', 'cases'],
    order: 4012,
    sidebarLabel: 'Calculated Form Fields',
    body: formCalculationsBody,
    documents: [CalculationFieldSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'form-signature-refs',
    title: 'Signatures, Sections and Reused Questions',
    description:
      'Add a signing well, a heading that divides the form, or a question declared in another form, with the `signature`, `section` and `question-ref` field kinds.',
    keywords: ['sovrium', 'form', 'signature', 'section', 'question-ref', 'reuse a question'],
    order: 4013,
    sidebarLabel: 'Signatures, Sections and Reused Questions',
    body: formSignatureRefsBody,
    documents: [SectionFieldSchema, SignatureFieldSchema, QuestionRefFieldStruct],
    stories: ['US-FORMS-QUESTION-REFERENCES', 'US-FORMS-SIGNATURE-FIELDS'],
  }),
  defineArticle({
    slug: 'form-child-record',
    title: "Adding a Child Record from Its Parent's Page",
    description:
      "Place a form on a parent's page that ties each new record to that parent with `inlinePrefill`, such as a ticket on a project's page.",
    keywords: ['sovrium', 'form', 'inlinePrefill', '$parent', 'child record', 'lockPrefill'],
    order: 4014,
    sidebarLabel: "Adding a Child Record from Its Parent's Page",
    body: formChildRecordBody,
    documents: [InlinePrefillSchema],
    stories: ['US-FORMS-INLINE-RELATIONSHIP-CREATE'],
  }),
]

/** Articles split from the `form-fields` section, each answering one request about a form. */
export const formFieldsExtraArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'form-prefill-records',
    title: 'Prefill from a Record or a Mailed Link',
    description:
      "Fill a form from the record a page shows with `inlinePrefill`, or tie a stranger's answer to a record through a key mailed to her.",
    keywords: ['sovrium', 'form', 'inlinePrefill', 'record page', 'mailed link', 'token'],
    order: 4111,
    sidebarLabel: 'Prefill from a Record or a Mailed Link',
    body: formPrefillRecordsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-dates-lookups',
    title: 'Form Dates, Lookups & Autofill',
    description:
      "How a form reads and stores dates and times, starting a relationship field on a named record, and the browser's autofill hints.",
    keywords: ['sovrium', 'form', 'datetime', 'time zone', 'lookup', 'autocomplete'],
    order: 4112,
    sidebarLabel: 'Form Dates, Lookups & Autofill',
    body: formDatesLookupsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-prefetch',
    title: "Prefetching a Respondent's Data",
    description:
      "Fill a signed-in respondent's form from her own row with `prefetch.record`, or from one of her earlier submissions with `prefetch.earlierSubmission`.",
    keywords: ['sovrium', 'form', 'prefetch', 'earlier submission', 'own row'],
    order: 4113,
    sidebarLabel: "Prefetching a Respondent's Data",
    body: formPrefetchBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-choice-questions',
    title: 'Choice Questions',
    description:
      'Picture cards, a Something else choice with a text box, star ratings, and options with a limited number of places.',
    keywords: ['sovrium', 'form', 'picture choice', 'other', 'rating', 'limit', 'sold out'],
    order: 4121,
    sidebarLabel: 'Choice Questions',
    body: formChoiceQuestionsBody,
    documents: [FormOtherChoiceSchema, FormRatingSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'form-special-answers',
    title: 'Dates, Addresses & Other Answers',
    description:
      'Questions that store a time, a duration, a date range, a postal address, a location, a colour, formatted text or a hashed password.',
    keywords: [
      'sovrium',
      'form',
      'date range',
      'duration',
      'address',
      'location',
      'colour',
      'password',
    ],
    order: 4122,
    sidebarLabel: 'Dates, Addresses & Other Answers',
    body: formSpecialAnswersBody,
    documents: [FormAddressSchema],
    stories: [
      'US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS',
      'US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS',
    ],
  }),
  defineArticle({
    slug: 'form-repeat',
    title: 'Repeating Groups',
    description:
      'Ask the same questions once per row, such as one per attendee, and write each row as a linked record with a `repeat` field.',
    keywords: ['sovrium', 'form', 'repeat', 'repeating group', 'attendees', 'child table'],
    order: 4123,
    sidebarLabel: 'Repeating Groups',
    body: formRepeatBody,
    documents: [RepeatFieldSchema],
    stories: ['US-FORMS-REPEATING-GROUPS'],
  }),
  defineArticle({
    slug: 'form-appointment-busy-times',
    title: 'Appointment Busy Times',
    description:
      'Hide the times you are busy in up to five of your own calendars from an appointment question, with `busyTimes`.',
    keywords: ['sovrium', 'form', 'busyTimes', 'iCal', 'Google Calendar', 'Outlook'],
    order: 4126,
    sidebarLabel: 'Appointment Busy Times',
    body: formAppointmentBusyTimesBody,
    documents: [AppointmentBusyTimesSchema],
    stories: ['US-FORMS-APPOINTMENT-BUSY-TIMES'],
  }),
]

/** Articles split from the `form-logic` section, each answering one request about a form. */
export const formLogicExtraArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'form-piping',
    title: 'Quoting Answers & Input Masks',
    description:
      "Print an earlier answer in a later question's text with `{{name}}`, and give a text or phone answer a fixed format with `mask`.",
    keywords: ['sovrium', 'form', 'recall', '{{name}}', 'mask', 'input format'],
    order: 4201,
    sidebarLabel: 'Quoting Answers & Input Masks',
    body: formPipingBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-display',
    title: 'Form Display',
    description:
      'Change how a form looks, never what it stores, with `display`: button labels, cover and logo, welcome screen, progress, shuffling and media on questions.',
    keywords: [
      'sovrium',
      'form',
      'display',
      'cover',
      'logo',
      'welcome',
      'progress',
      'question numbers',
    ],
    order: 4211,
    sidebarLabel: 'Form Display',
    body: formDisplayBody,
    documents: [FormDisplaySchema],
    stories: ['US-FORMS-DISPLAY', 'US-FORMS-PROGRESS-AND-NUMBERING'],
  }),
  defineArticle({
    slug: 'form-review',
    title: 'Review Before Sending',
    description:
      'End a multi-step form on a page listing every answer, each with a Change button, with `review`.',
    keywords: ['sovrium', 'form', 'review', 'summary page', 'check answers'],
    order: 4212,
    sidebarLabel: 'Review Before Sending',
    body: formReviewBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'form-endings',
    title: 'Form Endings',
    description:
      'Choose the success a respondent sees from her answers with `endings`, and offer her a copy of her answers by email with `answerCopy`.',
    keywords: ['sovrium', 'form', 'endings', 'answerCopy', 'email copy'],
    order: 4231,
    sidebarLabel: 'Form Endings',
    body: formEndingsBody,
    documents: [FormEndingSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'form-error-messages',
    title: 'Form Error Messages',
    description:
      'What a respondent reads when a submission fails, with `onError`, and rewording any built-in refusal per language with `sovrium.form.<key>`.',
    keywords: ['sovrium', 'form', 'onError', 'error messages', 'form translation keys', 'reword'],
    order: 4232,
    sidebarLabel: 'Form Error Messages',
    body: formErrorMessagesBody,
    documents: [FormOnErrorSchema],
    stories: ['US-FORMS-REFUSED-WRITES'],
  }),
  defineArticle({
    slug: 'form-quiz-results',
    title: 'Quiz Results & Practice',
    description:
      'Show each respondent her own graded result, explain the right answers, offer a practice mode, or lock a quiz to the full screen.',
    keywords: ['sovrium', 'form', 'release', 'explanations', 'practice', 'lockdown'],
    order: 4241,
    sidebarLabel: 'Quiz Results & Practice',
    body: formQuizResultsBody,
    documents: [],
    stories: [],
  }),
]
