/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import formActionsBody from '@/domain/models/app/pages/components/component-types/data/form/form-actions.docs.md' with { type: 'file' }
import formComposerBody from '@/domain/models/app/pages/components/component-types/data/form/form-composer.docs.md' with { type: 'file' }
import formEmbedBody from '@/domain/models/app/pages/components/component-types/data/form/form-embed.docs.md' with { type: 'file' }
import endpointFormFieldsBody from '@/domain/models/app/pages/components/component-types/data/form/form-endpoint-fields.docs.md' with { type: 'file' }
import endpointFormPrefillBody from '@/domain/models/app/pages/components/component-types/data/form/form-endpoint-prefill.docs.md' with { type: 'file' }
import endpointFormBody from '@/domain/models/app/pages/components/component-types/data/form/form-endpoint.docs.md' with { type: 'file' }
import formLayoutBody from '@/domain/models/app/pages/components/component-types/data/form/form-layout.docs.md' with { type: 'file' }
import formPartsBody from '@/domain/models/app/pages/components/component-types/data/form/form-parts.docs.md' with { type: 'file' }
import dataFormBody from '@/domain/models/app/pages/components/component-types/data/form/form.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The form articles of the Data Components section.
 *
 * They live in their own module rather than in `data-components.ts` because
 * that file is at its line ceiling. They stay part of Data Components, in
 * their published order, and the section assembles them by spread.
 */
export const formArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'data-components-forms',
    title: 'The Form Component',
    description:
      'form on a page: edit the record the page shows, the control each field gets, what a reader may not change, and clearing values.',
    keywords: ['sovrium', 'form', 'dataSource', 'fields', 'control', 'edit record'],
    order: 3416,
    sidebarLabel: 'Form Component',
    body: dataFormBody,
    documents: [componentType('form')],
    stories: [
      'US-PAGES-AUTH-COMPONENTS',
      'US-PAGES-AUTH-COMPONENTS-SIGN-UP-DESTINATION',
      'US-PAGES-CRUD-COMPONENTS-002',
      'US-PAGES-CRUD-COMPONENTS-005',
      'US-PAGES-CRUD-FORM-NATIVE-LABELS',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-001',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-002',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-005',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-006',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-007',
    ],
  }),
  defineArticle({
    slug: 'data-components-form-embed',
    title: 'Placing a Declared Form on a Page',
    description:
      'Place a forms[] entry on any page with formRef, so the page adds a record, prefilled and locked to the record the page shows.',
    keywords: ['sovrium', 'form', 'formRef', 'inlinePrefill', 'lockPrefill', 'headingLevel'],
    order: 3416.1,
    sidebarLabel: 'Placing a Declared Form',
    body: formEmbedBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF'],
  }),
  defineArticle({
    slug: 'data-components-form-actions',
    title: 'Deleting a Record or Running an Automation from a Form',
    description:
      'A form that sends its fields to an automation, where a delete returns the reader with Undo, and what a form does before its script runs.',
    keywords: ['sovrium', 'form', 'automation', 'delete', 'undo', 'no javascript'],
    order: 3416.2,
    sidebarLabel: 'Form Delete & Automation',
    body: formActionsBody,
    documents: [],
    stories: ['US-PAGES-CRUD-COMPONENTS-003'],
  }),
  defineArticle({
    slug: 'data-components-form-layout',
    title: 'Laying Out a Form',
    description:
      'Titled sections, labels beside their controls, a save bar that stays in view, and a main column with an aside, for a long edit form.',
    keywords: ['sovrium', 'form', 'sections', 'main-aside', 'stickyActions', 'labelPlacement'],
    order: 3416.5,
    sidebarLabel: 'Form Layout',
    body: formLayoutBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-FORM-004', 'US-PAGES-DATA-COMPONENTS-DATA-FORM-ASIDE'],
  }),
  defineArticle({
    slug: 'data-components-form-parts',
    title: 'Styling a Form by Part',
    description:
      "Style a form's title, body, labels, inputs, submit, errors and summary with classes.parts, and know where props.className lands.",
    keywords: ['sovrium', 'form', 'classes', 'parts', 'className', 'grid'],
    order: 3416.6,
    sidebarLabel: 'Form Parts',
    body: formPartsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-form-composer',
    title: 'A Message Composer Form',
    description:
      'Draw a declared form as a chat message box under a conversation: Enter sends, the message shows at once, and a GIF search is optional.',
    keywords: ['sovrium', 'form', 'composer', 'appendTo', 'gif', 'chat'],
    order: 3416.7,
    sidebarLabel: 'Message Composer',
    body: formComposerBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-endpoint-forms',
    title: 'Endpoint Forms',
    description:
      'A form that posts its fields as JSON to a URL you name: its submit button, sending on change, the toasts after, and closing its dialog.',
    keywords: ['sovrium', 'form', 'endpoint', 'submitOn', 'onSuccess', 'responseEnvelope'],
    order: 3418,
    sidebarLabel: 'Endpoint Forms',
    body: endpointFormBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT'],
  }),
  defineArticle({
    slug: 'data-components-endpoint-form-fields',
    title: 'Endpoint Form Fields',
    description:
      'The controls and rules an endpoint form field states for itself: switch, star rating, help text, required, length bounds and the password rule.',
    keywords: ['sovrium', 'form', 'required', 'minLength', 'maxLength', 'rating'],
    order: 3418.1,
    sidebarLabel: 'Endpoint Form Fields',
    body: endpointFormFieldsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'data-components-endpoint-form-prefill',
    title: 'Prefilled, Hidden and Read-Only Fields',
    description:
      "Open a form field on a value or on the signed-in person's own details, send a value without drawing it, or draw one nobody can change.",
    keywords: ['sovrium', 'form', 'defaultValue', '$session', 'hidden', 'readOnly'],
    order: 3418.2,
    sidebarLabel: 'Prefilled & Hidden Fields',
    body: endpointFormPrefillBody,
    documents: [],
    stories: [],
  }),
]
