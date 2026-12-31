/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlAttribute, escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { sanitizeRecordRichText } from '@/domain/kernel/sanitize/html-sanitization'
import {
  PRINT_MARGINS,
  PRINT_ORIENTATIONS,
  PRINT_PAPERS,
  PRINT_SCALES,
  type PrintSetup,
} from '@/domain/models/api/tables/print'
import { printStylesheet } from './print-stylesheet'

/**
 * The print document of a view (`GET /api/tables/:table/print`): a standalone
 * HTML page holding the reader's rows laid out for paper, with a page set-up
 * form above them. It loads nothing (no app stylesheet, no island, no font,
 * no image): one nonced `<style>`, built from the set-up alone
 * (`print-stylesheet.ts`), and one nonced `<script>` that opens the browser's
 * print dialog. The set-up form works without it.
 *
 * Every text it draws is escaped here: the rows' values, the labels, the
 * title, the words. The one markup it draws is a rich-text value, which only
 * {@link printableRichText} produces: the record sanitizer's output with its
 * images removed. The set-up's values are written from the closed lists of
 * `print.ts`, never from what the address asked for.
 */

declare const PRINTABLE: unique symbol

/** Markup the record sanitizer kept, images removed: the only HTML a print document draws as HTML. */
export type PrintableHtml = string & { readonly [PRINTABLE]: true }

/** A rich-text value as the print document draws it: sanitized, with no image left in it. */
export const printableRichText = (raw: string): PrintableHtml =>
  sanitizeRecordRichText(raw).replace(/<img\b[^>]*>/gi, '') as PrintableHtml

/** One printed value: text, or the markup {@link printableRichText} made. */
export type PrintCell = { readonly text: string } | { readonly html: PrintableHtml }

/** What one print document holds, its values already read as a page reads them. */
export interface PrintRows {
  /** The page's language, the `<html lang>`. */
  readonly lang: string
  /** The locale numbers are written in (`2,000`, `2 000`). */
  readonly locale: string
  readonly title: string
  /** The date of printing, already written in the page's language. */
  readonly printedOn: string
  /** The heading of each column, in the view's order. */
  readonly columns: readonly string[]
  /** Each record's values, one per column. */
  readonly rows: readonly (readonly PrintCell[])[]
  /** How many rows the view admits the reader. */
  readonly matched: number
  /** More rows matched than were printed. */
  readonly truncated: boolean
}

/** Every word a print document draws, in the page's language. */
export const PRINT_WORD_KEYS = [
  'print.setup',
  'print.setupHint',
  'print.paper',
  'print.paper.a4',
  'print.paper.letter',
  'print.paper.legal',
  'print.paper.a3',
  'print.paper.a5',
  'print.orientation',
  'print.orientation.portrait',
  'print.orientation.landscape',
  'print.margins',
  'print.margins.normal',
  'print.margins.narrow',
  'print.margins.wide',
  'print.scale',
  'print.gridlines',
  'print.pageNumbers',
  'print.onePerPage',
  'print.apply',
  'print.print',
  'print.printedOn',
  'print.pageOf',
  'print.truncated',
  'print.empty',
  'print.cellCut',
] as const

export type PrintWordKey = (typeof PRINT_WORD_KEYS)[number]
export type PrintWords = Readonly<Record<PrintWordKey, string>>

/** `words` with each `{name}` replaced by its value. */
const filled = (words: string, values: Readonly<Record<string, string>>): string =>
  words.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole)

const cellHtml = (cell: PrintCell): string =>
  'html' in cell ? cell.html : escapeHtmlText(cell.text)

/** One select of the set-up: its label, and the closed list it offers. */
const selectControl = (
  name: string,
  label: string,
  options: readonly { readonly value: string; readonly label: string }[],
  chosen: string
): string =>
  `<label>${escapeHtmlText(label)}<select name="${name}">${options
    .map(
      (option) =>
        `<option value="${option.value}"${option.value === chosen ? ' selected' : ''}>${escapeHtmlText(option.label)}</option>`
    )
    .join('')}</select></label>`

/**
 * One checkbox of the set-up. A hidden `false` comes first under the same
 * name, so an unticked box is sent as `false` (the route reads the last
 * value), never left out and read as its default.
 */
const checkControl = (name: string, label: string, checked: boolean): string =>
  `<label data-print-check><input type="hidden" name="${name}" value="false"><input type="checkbox" name="${name}" value="true"${checked ? ' checked' : ''}>${escapeHtmlText(label)}</label>`

/** The hidden keys the set-up form carries back: what the reader does not change there. */
const carriedKeys = (setup: PrintSetup): string =>
  [
    ['layout', setup.layout],
    ['view', setup.view],
    ['title', setup.title],
    ['lang', setup.lang],
  ]
    .filter((pair): pair is [string, string] => pair[1] !== undefined)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${escapeHtmlAttribute(value)}">`
    )
    .join('')

/** A percentage in the page's locale (`85%`, `85 %`). */
const percent = (value: string, locale: string): string => {
  try {
    return new Intl.NumberFormat(locale, { style: 'percent' }).format(Number(value) / 100)
  } catch {
    return `${value}%`
  }
}

/** The page set-up form: one labelled control per key, Apply, and Print. Screen only. */
const setupForm = (setup: PrintSetup, words: PrintWords, locale: string): string => {
  const word = (key: string): string => words[key as PrintWordKey]
  const listed = (prefix: string, values: readonly string[]) =>
    values.map((value) => ({ value, label: word(`${prefix}.${value}`) }))
  return [
    '<form method="get" data-print-setup data-print-screen aria-labelledby="print-setup-title">',
    `<h2 id="print-setup-title">${escapeHtmlText(words['print.setup'])}</h2>`,
    `<p>${escapeHtmlText(words['print.setupHint'])}</p>`,
    carriedKeys(setup),
    selectControl('paper', words['print.paper'], listed('print.paper', PRINT_PAPERS), setup.paper),
    selectControl(
      'orientation',
      words['print.orientation'],
      listed('print.orientation', PRINT_ORIENTATIONS),
      setup.orientation
    ),
    selectControl(
      'margins',
      words['print.margins'],
      listed('print.margins', PRINT_MARGINS),
      setup.margins
    ),
    selectControl(
      'scale',
      words['print.scale'],
      PRINT_SCALES.map((value) => ({ value, label: percent(value, locale) })),
      String(setup.scale)
    ),
    setup.layout === 'table'
      ? checkControl('gridlines', words['print.gridlines'], setup.gridlines)
      : '',
    checkControl('pageNumbers', words['print.pageNumbers'], setup.pageNumbers),
    setup.layout === 'records'
      ? checkControl('onePerPage', words['print.onePerPage'], setup.onePerPage)
      : '',
    `<button type="submit">${escapeHtmlText(words['print.apply'])}</button>`,
    `<button type="button" data-print-button>${escapeHtmlText(words['print.print'])}</button>`,
    '</form>',
  ].join('')
}

/** The rows as one table: a header row of the columns, then a row per record. */
const tableLayout = (rows: PrintRows): string =>
  `<div data-print-region role="region" aria-label="${escapeHtmlAttribute(rows.title)}" tabindex="0"><table data-print-table><thead><tr>${rows.columns
    .map((column) => `<th scope="col">${escapeHtmlText(column)}</th>`)
    .join('')}</tr></thead><tbody>${rows.rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cellHtml(cell)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`

/** The rows as one block per record: each column a label and its value. */
const recordsLayout = (rows: PrintRows): string =>
  `<div data-print-records>${rows.rows
    .map(
      (row) =>
        `<article data-print-record><dl>${row
          .map(
            (cell, index) =>
              `<dt>${escapeHtmlText(rows.columns[index] ?? '')}</dt><dd>${cellHtml(cell)}</dd>`
          )
          .join('')}</dl></article>`
    )
    .join('')}</div>`

/** The notice a cut print carries, on screen and on paper. */
const truncationNotice = (rows: PrintRows, words: PrintWords): string => {
  if (!rows.truncated) return ''
  const number = (value: number): string => new Intl.NumberFormat(rows.locale).format(value)
  const notice = filled(words['print.truncated'], {
    shown: number(rows.rows.length),
    matched: number(rows.matched),
  })
  return `<p data-print-truncated>${escapeHtmlText(notice)}</p>`
}

/** The rows in the layout the set-up names, or the words saying there are none. */
const rowsHtml = (rows: PrintRows, setup: PrintSetup, words: PrintWords): string => {
  if (rows.rows.length === 0) return `<p>${escapeHtmlText(words['print.empty'])}</p>`
  return setup.layout === 'records' ? recordsLayout(rows) : tableLayout(rows)
}

/** The Print button's one script: it opens the browser's print dialog. */
const PRINT_SCRIPT =
  "document.querySelector('[data-print-button]').addEventListener('click',function(){window.print()})"

/**
 * The whole print document. Deterministic: the same rows, set-up, words and
 * nonce give the same bytes. `nonce` admits its one style and one script
 * under the answer's policy; it is written only into their `nonce` attribute.
 */
export const printDocument = (
  rows: PrintRows,
  setup: PrintSetup,
  words: PrintWords,
  nonce: string
): string => {
  const safeNonce = escapeHtmlAttribute(nonce)
  const printedOn = filled(words['print.printedOn'], { date: rows.printedOn })
  return [
    `<!doctype html><html lang="${escapeHtmlAttribute(rows.lang)}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">',
    `<title>${escapeHtmlText(rows.title)}</title>`,
    `<style nonce="${safeNonce}">${printStylesheet(setup, words['print.pageOf'])}</style></head><body>`,
    setupForm(setup, words, rows.locale),
    `<main><h1>${escapeHtmlText(rows.title)}</h1><p>${escapeHtmlText(printedOn)}</p>`,
    truncationNotice(rows, words),
    rowsHtml(rows, setup, words),
    `</main><script nonce="${safeNonce}">${PRINT_SCRIPT}</script></body></html>`,
  ].join('')
}
