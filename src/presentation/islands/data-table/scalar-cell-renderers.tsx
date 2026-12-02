/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read-only data-table cell renderers for the eight field types that had **no
 * entry** in `FIELD_TYPE_TO_CELL_RENDERER` and therefore fell through to
 * TanStack's `String(value)` default:
 *
 *   rating · progress · color · barcode · duration · checkbox ·
 *   single-attachment · multiple-attachments
 *
 * Sibling of `./cell-renderers.tsx`, which owns the reference / selection /
 * advanced field types. Split by subject rather than merged so neither file
 * carries a grab-bag of unrelated chrome.
 *
 * ## [internal ref] A7 — which of these may carry colour
 *
 * The operational test is who chose the vocabulary. Three of the eight sit on
 * that line and they do not fall the same way:
 *
 *  - **`color` — DATA, always.** The stored value IS a colour the author's own
 *    record declares. Refusing to paint it would make the field type meaningless.
 *  - **`progress` — DATA when the field declares `color`, CHROME when it does
 *    not.** An undeclared hue would be Sovrium deciding what colour "progress"
 *    is. Opt-in, not repaint (A7 ruling 5).
 *  - **`rating` — CHROME, always.** `RatingFieldSchema` carries `max` and
 *    `style` and no `color`; `style: 'stars'` selects a GLYPH, not a hue. Gold
 *    stars would be the platform inventing a vocabulary and attributing it to
 *    the author — the same mistake as a coloured Admin status pill.
 *
 * ## Ecoconception R1
 *
 * An attachment renders its filename as a link to the already-signed URL and
 * **no `<img>` at all**. `generateThumbnail` / `generateThumbnails` do NOT exist
 * in AppSchema — they are declared on no attachment schema, and a config
 * carrying them FAILS `sovrium validate`. (An earlier revision of this comment
 * asserted they were "declared and dead"; that claim was false and was cited as
 * evidence by two later audits. A comment stating a schema fact is checked by
 * nothing — verify against the schema, not against prose.) There is no
 * thumbnail pipeline either, so rendering one would render a subsystem that
 * does not exist. If images ever land here, R1 governs: AVIF,
 * `loading="lazy"`, never inline base64.
 */

import { isHexColor } from '@/domain/kernel/color/option-chip-color'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import {
  computeArrayChipClasses,
  computeAttachmentLinkClasses,
  computeAttachmentListClasses,
  computeBarcodeClasses,
  computeCheckboxGlyphClasses,
  computeColorCellClasses,
  computeColorCodeClasses,
  computeColorSwatchClasses,
  computeProgressFillClasses,
  computeProgressTrackClasses,
  computeRatingGlyphClasses,
  computeRatingRowClasses,
  DEFAULT_RATING_MAX,
} from '../../design/cell-affordances-default-classes'
import { RatingGlyph } from '../../design/rating-glyph'
import {
  toAttachmentArray,
  toAttachmentEntry,
  type AttachmentEntry,
} from '../parts/attachment-entries'
import { AttachmentLink } from '../parts/attachment-links'
import { readsAsTrue } from '../runtime/cell-value-semantics'
import { richTextPreview } from '../runtime/rich-text-preview'
import { EMPTY_VALUE, isMissing } from './cell-empty'
import { ChipLine } from './chip-line'
import { useGridString } from './island/grid-strings'
import type { CellFieldOptions } from './cell-renderers'

// ──────────────────────────────────────────────────────────────────────────────
// RATING — one glyph per declared max, filled to the stored value
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a rating as a row of glyphs carrying its own text equivalent — a
 * screen reader must not have to count shapes to learn the score.
 */
export function RatingCell({
  value,
  fieldOptions,
}: {
  value: unknown
  fieldOptions?: CellFieldOptions
}): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const score = Number(value)
  if (Number.isNaN(score)) return EMPTY_VALUE

  const max = fieldOptions?.display?.max ?? DEFAULT_RATING_MAX
  const style = fieldOptions?.display?.style

  return (
    <span
      role="img"
      aria-label={`${String(score)} of ${String(max)}`}
      className={computeRatingRowClasses()}
    >
      {Array.from({ length: max }, (_, index) => {
        const filled = index < score
        return (
          <span
            key={`glyph-${String(index)}`}
            aria-hidden="true"
            data-rating-glyph=""
            data-filled={String(filled)}
            className={`inline-flex ${computeRatingGlyphClasses({ filled })}`}
          >
            <RatingGlyph style={style} />
          </span>
        )
      })}
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// PROGRESS — a real progressbar whose fill width tracks the stored percentage
// ──────────────────────────────────────────────────────────────────────────────

const clampPercent = (n: number): number => Math.min(100, Math.max(0, n))

/**
 * The fill's inline style: its WIDTH is the datum, and so is the author's
 * declared `color` when present. Built outside the component so the object is
 * not constructed in JSX scope on every render pass.
 */
const progressFillStyle = (percent: number, declared: string | undefined): React.CSSProperties => ({
  width: `${String(percent)}%`,
  ...(declared && isHexColor(declared) ? { backgroundColor: declared } : {}),
})

/** The swatch's inline paint — the stored hex, verbatim. */
const swatchStyle = (hex: string): React.CSSProperties => ({ backgroundColor: hex })

/**
 * Render a progress value as a bar. The fill paints the hex the FIELD declared
 * and otherwise takes a neutral token — the platform never invents a hue for an
 * author who declared none.
 */
export function ProgressCell({
  value,
  fieldOptions,
}: {
  value: unknown
  fieldOptions?: CellFieldOptions
}): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const raw = Number(value)
  if (Number.isNaN(raw)) return EMPTY_VALUE
  const percent = clampPercent(raw)

  const fillStyle = progressFillStyle(percent, fieldOptions?.display?.color)

  return (
    <span
      role="progressbar"
      data-component-type="progress"
      aria-label={fieldOptions?.columnLabel}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${String(percent)}%`}
      className={computeProgressTrackClasses()}
    >
      <span
        data-progress-fill=""
        className={computeProgressFillClasses()}
        style={fillStyle}
      />
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// COLOR — paint the stored hex, keep the code readable beside it
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a color value as a bordered swatch plus its code. The value is the
 * datum, so painting it must not cost the ability to read or copy it.
 */
export function ColorSwatchCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const code = String(value)
  if (!isHexColor(code)) return <span className={computeColorCodeClasses()}>{code}</span>

  return (
    <span className={computeColorCellClasses()}>
      <span
        data-color-swatch=""
        aria-hidden="true"
        className={computeColorSwatchClasses()}
        style={swatchStyle(code)}
      />
      <span className={computeColorCodeClasses()}>{code}</span>
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// BARCODE — fixed-advance digits, symbology exposed
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a barcode value in a fixed-advance face so a column of codes aligns
 * digit for digit, and surface the declared symbology so a reader can tell an
 * EAN-13 from a UPC-A without opening the config.
 */
export function BarcodeCell({
  value,
  fieldOptions,
}: {
  value: unknown
  fieldOptions?: CellFieldOptions
}): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const format = fieldOptions?.display?.format
  return (
    <span
      data-barcode=""
      {...(format ? { 'data-barcode-format': format } : {})}
      className={computeBarcodeClasses()}
    >
      {String(value)}
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// CHECKBOX — a boolean affordance from the field type alone
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a checkbox value as a check or a cross carrying its own accessible
 * name. Both arms are neutral: a green tick and a red cross would let colour
 * alone carry the meaning, and would be a vocabulary the `checkbox` schema
 * never declares.
 */
export function CheckboxCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  return <CheckboxGlyph checked={readsAsTrue(value)} />
}

/** The tick or the cross, named in the page language (`checkbox.yes` / `checkbox.no`). */
function CheckboxGlyph({ checked }: { readonly checked: boolean }): React.ReactNode {
  const yes = useGridString('checkbox.yes', 'Yes')
  const no = useGridString('checkbox.no', 'No')
  return (
    <span
      role="img"
      aria-label={checked ? yes : no}
      className={computeCheckboxGlyphClasses({ checked })}
    >
      {checked ? '✓' : '✗'}
    </span>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// ATTACHMENTS — named links, never a stringified blob and never a thumbnail
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a single attachment as a link named after the file. The records API
 * has already replaced the bare key with `{ key, signedUrl }`, so the URL this
 * needs is in hand — no new fetch, no new endpoint.
 */
export function AttachmentLinkCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const entry = toAttachmentEntry(value)
  if (!entry) return EMPTY_VALUE
  return <AttachmentLink entry={entry} />
}

/**
 * Render every attached file as its own named link, in stored order, on one
 * line: the files past the column's edge leave it for a « +N » chip naming
 * them (`ChipLine`).
 */
export function AttachmentListCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const items = toAttachmentArray(value)
  if (!items) return <AttachmentLinkCell value={value} />

  const entries = items
    .map(toAttachmentEntry)
    .filter((entry): entry is AttachmentEntry => entry !== undefined)
  if (entries.length === 0) return EMPTY_VALUE

  return (
    <ChipLine
      names={entries.map((entry) => entry.name)}
      chips={entries.map((entry, index) => (
        <AttachmentLink
          key={`attachment-${String(index)}`}
          entry={entry}
        />
      ))}
      moreClassName={computeArrayChipClasses()}
      wrapClassName={computeAttachmentListClasses()}
      gap="gap-1.5"
    />
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// URL — a link that opens in a new tab, or the value as text
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a `url` field as a link a reader can follow.
 *
 * The value is stored data, and `url` compiles to a bare text column, so an
 * imported row can hold anything — `javascript:…` included. The href therefore
 * goes through the canonical safe-address check, and a value that fails it is
 * shown as the text it is, with no anchor at all. A link opens in a new tab
 * with `noopener noreferrer`, so the destination gets no handle on the app.
 */
export function UrlLinkCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const text = String(value)
  const href = toSafeAssetUrl(text)
  if (href === undefined) return text
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-describedby="sovrium-new-tab-notice"
      className={computeAttachmentLinkClasses()}
    >
      {text}
    </a>
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// RICH TEXT — a plain-text preview, markup stripped
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Render a rich-text value as a plain-text preview.
 *
 * The stored body reached the cell verbatim and React escaped it, so a reader
 * saw `<p>` and `<strong>` spelled out as text. The fix is NOT to render that
 * HTML: a grid row is a dense single-line surface, block elements would break
 * row geometry, and the sibling ruling that keeps the rich-text EDITOR out of
 * the cell applies to the display side for the same reason.
 *
 * Stripping rather than injecting also keeps this cell off the
 * `dangerouslySetInnerHTML` path entirely. The records API ships the stored body
 * as authored, script tags and all, so a "just render the HTML" fix would turn a
 * display gap into stored XSS — and the canonical sanitiser is a server-side
 * concern that a grid cell has no business reaching for when it wants text.
 */
export function RichTextPreviewCell({ value }: { value: unknown }): React.ReactNode {
  if (isMissing(value)) return EMPTY_VALUE
  const text = richTextPreview(String(value))
  return text === '' ? EMPTY_VALUE : text
}
