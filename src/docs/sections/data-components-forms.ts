/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import endpointFormBody from '@/domain/models/app/pages/components/component-types/data/form/form-endpoint.docs.md' with { type: 'file' }
import formLayoutBody from '@/domain/models/app/pages/components/component-types/data/form/form-layout.docs.md' with { type: 'file' }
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
      'form — the form that works on data already inside the app: edit a record, post to your own endpoint, sign in or up, or place a forms[] entry with formRef.',
    keywords: ['sovrium', 'form', 'dataSource', 'fields', 'formRef', 'endpoint'],
    order: 3416,
    sidebarLabel: 'Form Component',
    body: dataFormBody,
    documents: [componentType('form')],
    stories: [
      'US-PAGES-AUTH-COMPONENTS',
      'US-PAGES-AUTH-COMPONENTS-SIGN-UP-DESTINATION',
      'US-PAGES-CRUD-COMPONENTS-002',
      'US-PAGES-CRUD-COMPONENTS-003',
      'US-PAGES-CRUD-COMPONENTS-005',
      'US-PAGES-CRUD-FORM-NATIVE-LABELS',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-001',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-002',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-005',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-006',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-007',
      'US-PAGES-DATA-COMPONENTS-DATA-FORM-FORMREF',
    ],
  }),
  defineArticle({
    slug: 'data-components-form-layout',
    title: 'Laying Out a Form',
    description:
      'Sections, labels beside their controls, a save bar that stays in view, a main column with an aside, styling by part, and a composer under a conversation.',
    keywords: ['sovrium', 'form', 'sections', 'main-aside', 'stickyActions', 'composer'],
    order: 3416.5,
    sidebarLabel: 'Form Layout',
    body: formLayoutBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-FORM-004', 'US-PAGES-DATA-COMPONENTS-DATA-FORM-ASIDE'],
  }),
  defineArticle({
    slug: 'data-components-endpoint-forms',
    title: 'Endpoint Forms',
    description:
      "A form that posts its fields to a URL you name: submit, switch, star and help-text controls, required and length rules, and prefill from the caller's session.",
    keywords: ['sovrium', 'form', 'endpoint', 'required', 'minLength', 'defaultValue'],
    order: 3418,
    sidebarLabel: 'Endpoint Forms',
    body: endpointFormBody,
    documents: [],
    stories: ['US-PAGES-DATA-COMPONENTS-DATA-FORM-CUSTOM-ENDPOINT-SUBMIT'],
  }),
]
