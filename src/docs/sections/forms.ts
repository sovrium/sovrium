/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  AppointmentFieldSchema,
  CalculationFieldSchema,
  FormAccessSchema,
  FormClassesSchema,
  FormDesignSchema,
  FormFieldGroupSchema,
  FormMetaSchema,
  FormSchema,
  InlinePrefillSchema,
  QuestionRefFieldStruct,
  RepeatFieldSchema,
  SectionFieldSchema,
  SignatureFieldSchema,
  StandaloneFieldSchema,
  SubmitToSchema,
  TableBoundFieldSchema,
} from '@/domain/models/app/forms'
import { AppointmentBusyTimesSchema } from '@/domain/models/app/forms/fields/appointment-busy-times'
import {
  FormAddressSchema,
  FormMatrixSchema,
  FormOtherChoiceSchema,
  FormRatingSchema,
  FormScaleSchema,
} from '@/domain/models/app/forms/fields/standalone'
import formAppointmentsBody from '@/domain/models/app/forms/form-appointments.docs.md' with { type: 'file' }
import formFieldGroupsBody from '@/domain/models/app/forms/form-field-groups.docs.md' with { type: 'file' }
import formFieldsBody from '@/domain/models/app/forms/form-fields.docs.md' with { type: 'file' }
import formPrefillBody from '@/domain/models/app/forms/form-prefill.docs.md' with { type: 'file' }
import formQuestionTypesBody from '@/domain/models/app/forms/form-question-types.docs.md' with { type: 'file' }
import formStylingBody from '@/domain/models/app/forms/form-styling.docs.md' with { type: 'file' }
import formsOverviewBody from '@/domain/models/app/forms/forms-overview.docs.md' with { type: 'file' }
import { defineArticle, defineSection } from './define'

/**
 * Forms — the `forms` and `form-fields` section manifests. The behaviour
 * sections (`form-logic`, `form-delivery`) live in `./forms-behaviour`.
 */

export const forms = defineSection({
  slug: 'forms',
  title: 'Forms',
  order: 4000,
  tab: 'forms',
  articles: [
    defineArticle({
      slug: 'forms-overview',
      title: 'Forms Overview',
      description:
        'Define standalone forms in the top-level app.forms array — metadata, submit targets, public routes, and access control.',
      keywords: [
        'sovrium',
        'forms',
        'form builder',
        'submitTo',
        'form_submissions',
        'public routes',
        'access control',
        'formRef',
      ],
      order: 4000,
      sidebarLabel: 'Forms Overview',
      body: formsOverviewBody,
      documents: [FormSchema, SubmitToSchema, FormMetaSchema, FormAccessSchema],
      stories: [
        'US-FORMS-CLASSIFICATION',
        'US-FORMS-EMBEDDED-IN-PAGES',
        'US-FORMS-PUBLIC-ROUTES',
        'US-FORMS-STANDALONE-FORMS',
      ],
    }),
    defineArticle({
      slug: 'form-fields',
      title: 'Form Fields',
      description:
        'Standalone and table-bound form fields — field kinds, common properties, prefill, and inline relationship create.',
      keywords: [
        'sovrium',
        'form fields',
        'table-field',
        'standalone',
        'calculation',
        'signature',
        'question-ref',
        'prefill',
        '$query',
        '$user',
        '$parent',
        'inline relationship',
        'placeholder',
        'dropdown empty option',
      ],
      order: 4010,
      sidebarLabel: 'Form Fields',
      body: formFieldsBody,
      documents: [
        TableBoundFieldSchema,
        StandaloneFieldSchema,
        CalculationFieldSchema,
        SectionFieldSchema,
        SignatureFieldSchema,
        QuestionRefFieldStruct,
        InlinePrefillSchema,
      ],
      stories: [
        'US-FORMS-FIELDS',
        'US-FORMS-FIELDS-OPTION-SUBSET',
        'US-FORMS-INLINE-RELATIONSHIP-CREATE',
        'US-FORMS-PREFILL',
        'US-FORMS-QUESTION-REFERENCES',
        'US-FORMS-SIGNATURE-FIELDS',
      ],
    }),
  ],
})

export const formFields = defineSection({
  slug: 'form-fields',
  title: 'Form Fields',
  order: 4100,
  tab: 'forms',
  articles: [
    defineArticle({
      slug: 'form-field-groups',
      title: 'Form Field Groups',
      description:
        'Break a long single-page form into labeled sections with fieldGroups, and hide a whole section behind a condition.',
      keywords: [
        'sovrium',
        'form field groups',
        'fieldGroups',
        'section divider',
        'form sections',
        'visibleWhen',
        'conditional section',
      ],
      order: 4100,
      sidebarLabel: 'Field Groups',
      body: formFieldGroupsBody,
      documents: [FormFieldGroupSchema],
      stories: ['US-FORMS-FIELD-GROUPS'],
    }),
    defineArticle({
      slug: 'form-prefill',
      title: 'Form Prefill',
      description:
        'Seed form fields at render time from the URL query string, the signed-in user, or a literal default — declared once in a prefill map.',
      keywords: [
        'sovrium',
        'form prefill',
        'prefill map',
        '$query',
        '$user',
        'utm tracking',
        'hidden field',
        'default value',
        'campaign attribution',
      ],
      order: 4110,
      sidebarLabel: 'Prefill',
      body: formPrefillBody,
      documents: [],
      stories: [],
    }),
    defineArticle({
      slug: 'form-question-types',
      title: 'Scales, Matrices and Rankings',
      description:
        'Survey questions shaped beyond a single input: a numbered scale with worded ends, the Net Promoter Score preset, a matrix of statements, and a ranking.',
      keywords: [
        'sovrium',
        'forms',
        'scale',
        'nps',
        'net promoter score',
        'survey',
        'likert',
        'matrix',
        'grid question',
        'ranking',
      ],
      order: 4120,
      sidebarLabel: 'Scales, Matrices and Rankings',
      body: formQuestionTypesBody,
      documents: [
        FormScaleSchema,
        FormMatrixSchema,
        FormOtherChoiceSchema,
        FormRatingSchema,
        RepeatFieldSchema,
        FormAddressSchema,
      ],
      stories: [
        'US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS',
        'US-FORMS-QUESTION-TYPES',
        'US-FORMS-REPEATING-GROUPS',
        'US-FORMS-RICH-TEXT-COLOUR-AND-PASSWORD-QUESTIONS',
      ],
    }),
    defineArticle({
      slug: 'form-appointments',
      title: 'Appointments',
      description:
        'Book a time from the host’s weekly hours with an appointment question: slots in her time zone, one visitor per place, and a private link to cancel or move it.',
      keywords: [
        'sovrium',
        'appointment',
        'booking',
        'scheduling',
        'time slots',
        'availability',
        'calendar',
      ],
      order: 4125,
      sidebarLabel: 'Appointments',
      body: formAppointmentsBody,
      documents: [AppointmentFieldSchema, AppointmentBusyTimesSchema],
      stories: ['US-FORMS-APPOINTMENT-QUESTIONS', 'US-FORMS-APPOINTMENT-BUSY-TIMES'],
    }),
    defineArticle({
      slug: 'form-styling',
      title: 'Styling One Form',
      description:
        'Put classes on every part of one form, per state, and give it colours and corners of its own that stay inside it.',
      keywords: [
        'sovrium',
        'forms',
        'custom css',
        'classes',
        'className',
        'form design',
        'brand colours',
        'tailwind',
      ],
      order: 4130,
      sidebarLabel: 'Styling One Form',
      body: formStylingBody,
      documents: [FormClassesSchema, FormDesignSchema],
      stories: ['US-FORMS-FORM-STYLING'],
    }),
  ],
})
