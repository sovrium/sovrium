/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  EmailFieldSchema,
  LongTextFieldSchema,
  PhoneNumberFieldSchema,
  RichTextFieldSchema,
  SingleLineTextFieldSchema,
  UrlFieldSchema,
} from '@/domain/models/app/tables/fields/field-types/text'
import encryptedTextBody from '@/domain/models/app/tables/fields/field-types/text/encrypted-text.docs.md' with { type: 'file' }
import textFieldsBody from '@/domain/models/app/tables/fields/field-types/text/text.docs.md' with { type: 'file' }
import translatableTextDataBody from '@/domain/models/app/tables/fields/field-types/text/translatable-text-data.docs.md' with { type: 'file' }
import translatableTextBody from '@/domain/models/app/tables/fields/field-types/text/translatable-text.docs.md' with { type: 'file' }
import writeOnlyTextBody from '@/domain/models/app/tables/fields/field-types/text/write-only-text.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Fields articles on text: the six text types, write-only text and translatable text. */
export const textFieldArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'text-fields',
    title: 'Text Fields',
    description:
      'The six text field types: single-line text, long text, rich text, email, URL and phone number.',
    keywords: [
      'sovrium',
      'text fields',
      'single-line-text',
      'long-text',
      'rich-text',
      'email',
      'url',
      'phone-number',
      'full-text search',
    ],
    order: 2210,
    sidebarLabel: 'Text Fields',
    body: textFieldsBody,
    documents: [
      SingleLineTextFieldSchema,
      LongTextFieldSchema,
      RichTextFieldSchema,
      EmailFieldSchema,
      UrlFieldSchema,
      PhoneNumberFieldSchema,
    ],
    stories: [
      'US-DESIGN-SYSTEM-FIELD-TYPES-TEXT',
      'US-PAGES-CRUD-COMPONENTS-RICH-TEXT-WYSIWYG-FORM-FIELD',
      'US-TABLES-FIELD-TYPES-SPECIAL-EMAIL',
      'US-TABLES-FIELD-TYPES-SPECIAL-PHONE-NUMBER',
      'US-TABLES-FIELD-TYPES-SPECIAL-URL',
      'US-TABLES-FIELD-TYPES-TEXT-LONG-TEXT',
      'US-TABLES-FIELD-TYPES-TEXT-RICH-TEXT',
      'US-TABLES-FIELD-TYPES-TEXT-SINGLE-LINE-TEXT',
    ],
  }),
  defineArticle({
    slug: 'write-only-text',
    title: 'Write-Only Text',
    description:
      'Keep a secret, such as a client secret or an API token, in a text field that anyone allowed can write and nobody reads back.',
    keywords: ['sovrium', 'writeOnly', 'secret', 'password', 'revealWriteOnly'],
    order: 2212,
    sidebarLabel: 'Write-Only Text',
    body: writeOnlyTextBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'encrypted-text',
    title: 'Encrypted Text',
    description:
      'Encrypt a write-only secret at rest, so backups and direct database access never carry it in plain text.',
    keywords: ['sovrium', 'encrypted', 'encryption', 'SOVRIUM_ENCRYPTION_KEY', 'encrypt-fields'],
    order: 2213,
    sidebarLabel: 'Encrypted Text',
    body: encryptedTextBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'translatable-text',
    title: 'Translatable Text',
    description:
      "Keep one value per language in a text field, such as a product name in English and French, read in each reader's language.",
    keywords: ['sovrium', 'translatable', 'languages', 'i18n', 'lang', 'Accept-Language'],
    order: 2214,
    sidebarLabel: 'Translatable Text',
    body: translatableTextBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'translatable-text-data',
    title: 'Translated Values in Search, Exports and Changes',
    description:
      'How a translatable text field behaves when it is unique, searched, exported, or turned on or off on a table that holds records.',
    keywords: ['sovrium', 'translatable', 'unique', 'export', 'allowDestructive', 'languages'],
    order: 2215,
    sidebarLabel: 'Translated Values',
    body: translatableTextDataBody,
    documents: [],
    stories: [],
  }),
]
