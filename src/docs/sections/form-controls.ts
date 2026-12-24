/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import formControlsAdvancedBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-advanced.docs.md' with { type: 'file' }
import formControlsComboboxBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-combobox.docs.md' with { type: 'file' }
import formControlsEditorsBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-editors.docs.md' with { type: 'file' }
import formControlsRatingSignatureBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-rating-signature.docs.md' with { type: 'file' }
import formControlsRecordPickerBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-record-picker.docs.md' with { type: 'file' }
import formControlsSelectBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-select.docs.md' with { type: 'file' }
import formControlsTogglesBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls-toggles.docs.md' with { type: 'file' }
import formControlsBody from '@/domain/models/app/pages/components/component-types/form-controls/form-controls.docs.md' with { type: 'file' }
import designConsoleComponentsBody from '@/domain/models/app/pages/components/component-types/specialty/design-console-components.docs.md' with { type: 'file' }
import designConsolePreviewsBody from '@/domain/models/app/pages/components/component-types/specialty/design-console-previews.docs.md' with { type: 'file' }
import specialtyComponentsBody from '@/domain/models/app/pages/components/component-types/specialty/specialty-components.docs.md' with { type: 'file' }
import specialtyFileUploadBody from '@/domain/models/app/pages/components/component-types/specialty/specialty-file-upload.docs.md' with { type: 'file' }
import { componentType } from './component-directives'
import { defineArticle, defineSection } from './define'

/**
 * Form Controls — the section manifest.
 *
 * Every `body` is imported `with { type: 'file' }`, so the value is a PATH and
 * the prose is never loaded until something reads it.
 *
 * `documents` is positional: its Nth entry is what the fragment's Nth
 * `sovrium:options` directive expands. Most sections fill it with imported
 * schemas, so deleting one fails `tsc` here. A component type cannot be
 * imported — it is a field bag rather than an exported schema — so its entry is
 * {@link componentType}, which throws on a name the catalogue does not hold.
 * `docs-structure.test.ts` asserts the round trip over all ninety names.
 */
export const section = defineSection({
  slug: 'form-controls',
  title: 'Form Controls',
  order: 3420,
  tab: 'pages',
  articles: [
    defineArticle({
      slug: 'form-controls',
      title: 'Text & Choice Controls',
      description:
        'The text inputs a page form is built from (input, input-otp, input-group, textarea) and the field wrapper that labels any control.',
      keywords: ['sovrium', 'form controls', 'input', 'inputType', 'input-group', 'prefix'],
      order: 3420,
      sidebarLabel: 'Text & Choice Controls',
      body: formControlsBody,
      documents: [
        componentType('input'),
        componentType('input-group'),
        componentType('textarea'),
        componentType('field'),
      ],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-INPUT-GROUP',
        'US-PAGES-AUTH-FORM-NATIVE-STYLING',
        'US-PAGES-DIALOG-WRAPPING-A-FORM',
        'US-PAGES-FORM-CONTROLS-005',
        'US-PAGES-FORM-CONTROLS-008',
        'US-PAGES-FORM-CONTROLS-009',
        'US-PAGES-FORM-CONTROLS-CONTROL-LABEL',
        'US-PAGES-FORM-CONTROLS-FIELD-COMPOSED-FORM-FIELD',
        'US-PAGES-FORM-CONTROLS-ONE-TIME-CODE',
      ],
    }),
    defineArticle({
      slug: 'form-controls-advanced',
      title: 'Date, Range & Record Controls',
      description:
        "A slider, a date picker and a date-range picker with presets, and how any control narrows the page's data with publishes.",
      keywords: [
        'sovrium',
        'slider',
        'date picker',
        'datePickerMode',
        'date range picker',
        'presets',
      ],
      order: 3424,
      sidebarLabel: 'Date & Record Controls',
      body: formControlsAdvancedBody,
      documents: [
        componentType('slider'),
        componentType('date-picker'),
        componentType('date-range-picker'),
      ],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-DATE-RANGE-PICKER',
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-GAPS',
        'US-PAGES-FORM-CONTROLS-007',
        'US-PAGES-FORM-CONTROLS-010',
      ],
    }),
    defineArticle({
      slug: 'specialty-components',
      title: 'Specialty Components',
      description:
        'One-job controls: a reorderable list, a language menu, a number with plus and minus buttons, and a time picker.',
      keywords: [
        'sovrium',
        'reorderable list',
        'language switcher',
        'file upload',
        'number input',
        'time picker',
      ],
      order: 3428,
      sidebarLabel: 'Specialty Components',
      body: specialtyComponentsBody,
      documents: [
        componentType('reorderable-list'),
        componentType('number-input'),
        componentType('time-picker'),
      ],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY',
        'US-PAGES-FORM-CONTROLS-NUMBER-INPUT',
        'US-PAGES-FORM-CONTROLS-TIME-PICKER',
        'US-PAGES-INTERACTIVITY-REORDERABLE-LIST',
      ],
    }),
    defineArticle({
      slug: 'design-console-components',
      title: 'Design-Console Components',
      description:
        'specimen: draw one component beside the config that produced it, so a design-system page always shows what the app renders now.',
      keywords: [
        'sovrium',
        'specimen',
        'field specimen',
        'preview',
        'design system',
        'design console',
      ],
      order: 3430,
      sidebarLabel: 'Design Console',
      body: designConsoleComponentsBody,
      documents: [componentType('specimen')],
      stories: [
        'US-PAGES-DESIGN-CONSOLE-EASING-CURVE',
        'US-PAGES-DESIGN-CONSOLE-PRIMITIVES',
        'US-PAGES-DESIGN-CONSOLE-RECORD-REFS-IN-ROW-TEMPLATES',
        'US-PAGES-DESIGN-CONSOLE-SPECIMEN-SUBJECT',
      ],
    }),
    defineArticle({
      slug: 'form-controls-editors',
      title: 'Rich Text and Code Editors',
      description:
        'A rich-text editor with only the marks you allow, and a code editor highlighted by language; the enclosing form saves both.',
      keywords: ['sovrium', 'rich-text-editor', 'code-editor', 'toolbar', 'language', 'minLines'],
      order: 3420.1,
      sidebarLabel: 'Rich Text & Code',
      body: formControlsEditorsBody,
      documents: [componentType('rich-text-editor'), componentType('code-editor')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CODE-EDITOR',
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RICH-TEXT-EDITOR',
      ],
    }),
    defineArticle({
      slug: 'form-controls-select',
      title: 'Dropdowns and Their Options',
      description:
        "A styled dropdown whose options come from the config, a table, a read endpoint or a choice field, read with the visitor's own permissions.",
      keywords: ['sovrium', 'select', 'options', 'optionsFrom', 'emptyOption', 'dataSource'],
      order: 3420.2,
      sidebarLabel: 'Dropdowns',
      body: formControlsSelectBody,
      documents: [componentType('select')],
      stories: [
        'US-PAGES-FORM-CONTROLS-004',
        'US-PAGES-FORM-CONTROLS-SELECT-EMPTY-OPTION',
        'US-PAGES-FORM-CONTROLS-SELECT-OPTION-SOURCE',
      ],
    }),
    defineArticle({
      slug: 'form-controls-combobox',
      title: 'Type-Ahead and Native Dropdowns',
      description:
        "Find one choice or several by typing, as chips or custom values, or use the browser's own dropdown on a dense screen.",
      keywords: ['sovrium', 'combobox', 'native-select', 'multiple', 'chips', 'allowCustomValue'],
      order: 3420.3,
      sidebarLabel: 'Combobox & Native Select',
      body: formControlsComboboxBody,
      documents: [componentType('combobox'), componentType('native-select')],
      stories: ['US-PAGES-FORM-CONTROLS-006', 'US-PAGES-FORM-CONTROLS-SELECT-NATIVE'],
    }),
    defineArticle({
      slug: 'form-controls-toggles',
      title: 'Checkboxes, Switches and Toggles',
      description:
        'The on-off and one-of-a-few controls: checkbox, radio-group, switch, toggle and toggle-group, and when to use each.',
      keywords: ['sovrium', 'checkbox', 'radio-group', 'switch', 'toggle', 'toggle-group'],
      order: 3420.4,
      sidebarLabel: 'Checkboxes & Toggles',
      body: formControlsTogglesBody,
      documents: [
        componentType('checkbox'),
        componentType('radio-group'),
        componentType('switch'),
        componentType('toggle'),
        componentType('toggle-group'),
      ],
      stories: [
        'US-PAGES-FORM-CONTROLS-001',
        'US-PAGES-FORM-CONTROLS-002',
        'US-PAGES-FORM-CONTROLS-003',
      ],
    }),
    defineArticle({
      slug: 'form-controls-record-picker',
      title: 'Record Picker',
      description:
        'Search another table and link the row found by its name, filtered on the server, several at once, or created when missing.',
      keywords: ['sovrium', 'record-picker', 'displayField', 'allowCreate', 'maxLinked', 'link'],
      order: 3424.1,
      sidebarLabel: 'Record Picker',
      body: formControlsRecordPickerBody,
      documents: [componentType('record-picker')],
      stories: ['US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-RECORD-PICKER'],
    }),
    defineArticle({
      slug: 'form-controls-rating-signature',
      title: 'Rating and Signature Controls',
      description:
        'Stars that read and write a rating field, and a pad where a signer draws or types her name to sign a signature field.',
      keywords: ['sovrium', 'rating', 'signature-pad', 'stars', 'statement', 'allowTyped'],
      order: 3424.2,
      sidebarLabel: 'Rating & Signature',
      body: formControlsRatingSignatureBody,
      documents: [componentType('rating'), componentType('signature-pad')],
      stories: [],
    }),
    defineArticle({
      slug: 'specialty-file-upload',
      title: 'File Upload Control',
      description:
        "Pick files with a drop area or a compact button, send them to a bucket or your own address, and report each file's outcome.",
      keywords: ['sovrium', 'file-upload', 'dropZone', 'compact', 'maxFileSize', 'accept'],
      order: 3428.1,
      sidebarLabel: 'File Upload',
      body: specialtyFileUploadBody,
      documents: [componentType('file-upload')],
      stories: [
        'US-PAGES-FORM-CONTROLS-FILE-UPLOAD-001',
        'US-PAGES-FORM-CONTROLS-FILE-UPLOAD-002',
        'US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003',
      ],
    }),
    defineArticle({
      slug: 'design-console-previews',
      title: 'Field Specimens and Option Previews',
      description:
        'Draw the control a field type gets in your record form, or one option of one component type at the value you name.',
      keywords: ['sovrium', 'field-specimen', 'preview', 'fieldType', 'subject', 'design system'],
      order: 3430.1,
      sidebarLabel: 'Field Specimens & Previews',
      body: designConsolePreviewsBody,
      documents: [componentType('field-specimen'), componentType('preview')],
      stories: [
        'US-DESIGN-SYSTEM-COMPONENT-TYPES-SPECIALTY-PREVIEW',
        'US-PAGES-DESIGN-CONSOLE-FIELD-SPECIMEN',
      ],
    }),
  ],
})
