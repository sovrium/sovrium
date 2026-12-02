/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Field-type → read-only cell renderer dispatch map.
 *
 * Separate from `./cell-renderers.tsx` so that the React component module
 * exports only components (satisfies the fast-refresh `only-export-components`
 * rule). The 4 user-field aliases (`user`, `created-by`, `updated-by`,
 * `deleted-by`) all dispatch to `UserPillCell` since they share the same
 * visual identity.
 */

import {
  ArrayChipsCell,
  CodeInlineCell,
  JsonPreviewCell,
  LinkedRecordPillCell,
  SheetNamesCell,
  StatusPillCell,
  UserPillCell,
  type CellRenderer,
} from './cell-renderers'
import {
  AiCategoryCell,
  AiExtractCell,
  AiSentimentCell,
  AiTagsCell,
  AiTextCell,
  LongTextCell,
  SignatureCell,
  TextCell,
  UnknownValueCell,
} from './cells/text-and-ai-cells'
import {
  CurrencyCell,
  EmailLinkCell,
  PercentCell,
  PhoneLinkCell,
  StoredValueCell,
} from './cells/typed-value-cells'
import { DateCell, DateTimeCell, DurationCell } from './date-cells'
import { FormulaReadonlyCell } from './formula-cell'
import { GeolocationCell } from './geolocation-cell'
import {
  AttachmentLinkCell,
  AttachmentListCell,
  BarcodeCell,
  CheckboxCell,
  ColorSwatchCell,
  ProgressCell,
  RatingCell,
  RichTextPreviewCell,
  UrlLinkCell,
} from './scalar-cell-renderers'

/**
 * Field-types that this module owns the read-only chrome for. The mapping is
 * stable: each schema field-type literal maps to exactly one renderer.
 */
export const FIELD_TYPE_TO_CELL_RENDERER: Readonly<Record<string, CellRenderer>> = {
  // User-field aliases (4 schemas, 1 visual)
  user: UserPillCell,
  'created-by': UserPillCell,
  'updated-by': UserPillCell,
  'deleted-by': UserPillCell,
  // Relational field-types (2 schemas, 1 visual). A `rollup` is not one: it is
  // drawn as what it computes — money, a number, a list, text — through the
  // type the server resolves for it (`presentedFieldType`); one whose result is
  // unknown reads as its text or JSON preview.
  relationship: LinkedRecordPillCell,
  lookup: LinkedRecordPillCell,
  // Selection (3 schemas, 2 visuals — one chip for a single chosen value, a
  // chip wrap for many). `single-select` and `multi-select` had NO entry here
  // at all and fell through to TanStack's `String(value)` default, so a
  // multi-select cell rendered `a,b` as raw text while `status` — the same
  // grammar — rendered a pill.
  status: StatusPillCell,
  'single-select': StatusPillCell,
  'multi-select': ArrayChipsCell,
  // A sheet reads as its sheets' names, one badge each.
  sheet: SheetNamesCell,
  // Advanced field-types (5 distinct visuals)
  formula: FormulaReadonlyCell,
  geolocation: GeolocationCell,
  // A count is a number of records, read as stored like any integer.
  count: StoredValueCell,
  json: JsonPreviewCell,
  array: ArrayChipsCell,
  code: CodeInlineCell,
  // Scalar field-types (8 schemas, 8 visuals — `./scalar-cell-renderers.tsx`).
  // Every one of these had NO entry here either, so a rating rendered `3`, a
  // progress field `72`, a color field the literal text `#3B82F6`, a checkbox
  // the word `false`, and an attachment `[object Object]`.
  rating: RatingCell,
  progress: ProgressCell,
  color: ColorSwatchCell,
  barcode: BarcodeCell,
  duration: DurationCell,
  checkbox: CheckboxCell,
  'single-attachment': AttachmentLinkCell,
  'multiple-attachments': AttachmentListCell,
  // Temporal and prose field-types that also had no entry: a `datetime` cell
  // showed the raw ISO instant the API sends, and a `rich-text` cell showed its
  // own markup spelled out, because React escapes the stored body.
  datetime: DateTimeCell,
  date: DateCell,
  'rich-text': RichTextPreviewCell,
  // A `url` value is a link that opens in a new tab — or, when it is not a web
  // address, the text it is.
  url: UrlLinkCell,
  // The types the registry still had no entry for, so each printed TanStack's
  // passthrough: the system timestamps as raw ISO instants, an amount without
  // its currency, a percentage as a bare number. Their formats come from the
  // table the page text reads too (`field-type-presentation-service.ts`).
  'created-at': DateTimeCell,
  'updated-at': DateTimeCell,
  'deleted-at': DateTimeCell,
  currency: CurrencyCell,
  percentage: PercentCell,
  number: StoredValueCell,
  integer: StoredValueCell,
  decimal: StoredValueCell,
  autonumber: StoredValueCell,
  time: StoredValueCell,
  email: EmailLinkCell,
  'phone-number': PhoneLinkCell,
  // The text types and a signature: each printed TanStack's passthrough, a
  // signature as `[object Object]`.
  'single-line-text': TextCell,
  'long-text': LongTextCell,
  signature: SignatureCell,
  // An AI field reads as the value it outputs, marked as a model's.
  'ai-summary': AiTextCell,
  'ai-generate': AiTextCell,
  'ai-translate': AiTextCell,
  'ai-categorize': AiCategoryCell,
  'ai-tag': AiTagsCell,
  'ai-sentiment': AiSentimentCell,
  'ai-extract': AiExtractCell,
}

/**
 * The read-only cell for a field type: its registered renderer, else — for a
 * type the schema accepts but does not name (`UnknownFieldSchema`) — its text
 * or JSON preview. `button` has none: it is an action, drawn elsewhere.
 */
export function cellRendererOf(type: string): CellRenderer | undefined {
  if (type === 'button') return undefined
  return FIELD_TYPE_TO_CELL_RENDERER[type] ?? UnknownValueCell
}
