/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type {
  PrintMargins,
  PrintOrientation,
  PrintPaper,
  PrintSetup,
} from '@/domain/models/api/tables/print'

/**
 * The one stylesheet of a print document (`GET /api/tables/:table/print`),
 * built from its set-up and nothing else: every value written into it comes
 * from a closed list below, so nothing an author or a reader writes reaches
 * it. The one text it carries, the "Page n of N" words of the bottom margin,
 * is written as a CSS string with every character but a letter, a digit and
 * a space hex-escaped, so it can neither close the string nor the element.
 *
 * What the browsers do with it: page margins, the header row repeated on every
 * page, a row or a record kept whole, a record per page and dark ink on white
 * hold in Chromium, Firefox and Safari. Paper size and orientation (`@page
 * size`) hold in Chromium and Firefox; elsewhere the print dialog's own choice
 * wins. The page numbers are a page margin box, which only Chromium draws.
 */

/** `@page size` for each paper, as CSS names it. */
const PAPER_SIZE: Readonly<Record<PrintPaper, string>> = {
  a4: 'A4',
  letter: 'letter',
  legal: 'legal',
  a3: 'A3',
  a5: 'A5',
}

/** Each margin, in inches, as a spreadsheet's page set-up offers them. */
const MARGIN: Readonly<Record<PrintMargins, string>> = {
  normal: '0.75in',
  narrow: '0.25in',
  wide: '1in',
}

/** The text size at 100%, in points on paper and pixels on screen. */
const BASE_SIZE = 10

/** `text` as a CSS string literal: letters, digits and spaces as they are, any other character hex-escaped. */
export const cssStringLiteral = (text: string): string =>
  `"${[...text]
    .map((char) =>
      /^[\p{L}\p{N} ]$/u.test(char) && char !== '\\'
        ? char
        : `\\${(char.codePointAt(0) ?? 0).toString(16)} `
    )
    .join('')}"`

/**
 * The page counter of the bottom margin: the words with `{page}` and `{pages}` read
 * as the page's counters, each other run of the words as an escaped string.
 */
const pageCounterContent = (pageOf: string): string =>
  pageOf
    .split(/(\{page\}|\{pages\})/)
    .filter((part) => part !== '')
    .map((part) =>
      part === '{page}'
        ? 'counter(page)'
        : part === '{pages}'
          ? 'counter(pages)'
          : cssStringLiteral(part)
    )
    .join(' ')

/** The `@page` rule: size, orientation, margins and, when asked, the page counter. */
const pageRule = (setup: PrintSetup, pageOf: string): string => {
  const counter = setup.pageNumbers
    ? `@bottom-center{content:${pageCounterContent(pageOf)};font:9pt system-ui,sans-serif;color:#333}`
    : ''
  return `@page{size:${PAPER_SIZE[setup.paper]} ${setup.orientation};margin:${MARGIN[setup.margins]};${counter}}`
}

/** The paper a page's own `print` button declares, each key optional. */
interface PagePaper {
  readonly paper?: PrintPaper | undefined
  readonly orientation?: PrintOrientation | undefined
  readonly margins?: PrintMargins | undefined
}

/**
 * The `@page` rule a page's own `print` button applies while it prints, from
 * the same closed lists as the print document's, or `undefined` when it
 * declares no paper: a key left out leaves the print dialog's own choice.
 * Built here, on the server, so the client only adopts a string.
 */
export const pagePrintRule = ({ paper, orientation, margins }: PagePaper): string | undefined => {
  const size = [paper === undefined ? undefined : PAPER_SIZE[paper], orientation]
    .filter((part) => part !== undefined)
    .join(' ')
  const declarations = [
    ...(size === '' ? [] : [`size:${size}`]),
    ...(margins === undefined ? [] : [`margin:${MARGIN[margins]}`]),
  ]
  return declarations.length === 0 ? undefined : `@page{${declarations.join(';')}}`
}

/** The rules every document carries: the page, the paper's ink, the screen-only set-up. */
const BASE_RULES = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'html{background:#fff}',
  'body{margin:0;padding:16px;background:#fff;color:#111;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.4;print-color-adjust:economy;-webkit-print-color-adjust:economy}',
  'h1{margin:0 0 4px;font-size:1.6em}',
  'h2{margin:0;font-size:1.1em}',
  'main>p{margin:0 0 12px}',
  '[data-print-setup]{display:flex;flex-wrap:wrap;align-items:flex-end;gap:8px 16px;margin:0 0 24px;padding:12px;border:1px solid #bbb;border-radius:6px;font-size:14px}',
  '[data-print-setup]>p{flex-basis:100%;margin:0;color:#333}',
  '[data-print-setup] label{display:flex;flex-direction:column;gap:2px}',
  '[data-print-setup] label[data-print-check]{flex-direction:row;align-items:center;gap:6px}',
  '[data-print-setup] select,[data-print-setup] button{font:inherit;padding:4px 8px}',
  '[data-print-region]{max-width:100%;overflow-x:auto}',
  '[data-print-table]{border-collapse:collapse;width:100%}',
  '[data-print-table] th,[data-print-table] td{padding:3px 6px;text-align:left;vertical-align:top}',
  '[data-print-table] thead{display:table-header-group}',
  '[data-print-table] tr{break-inside:avoid}',
  '[data-print-record]{margin:0 0 16px;padding:0 0 12px;border-bottom:1px solid #999;break-inside:avoid}',
  '[data-print-record] dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}',
  '[data-print-record] dt{font-weight:600}',
  '[data-print-record] dd{margin:0}',
  '@media print{body{padding:0}[data-print-screen]{display:none}[data-print-region]{overflow:visible}}',
]

/** The table's rules: every cell ruled, or the header row alone underlined. */
const gridRule = (gridlines: boolean): string =>
  gridlines
    ? '[data-print-table] th,[data-print-table] td{border:1px solid #555}'
    : '[data-print-table] thead th{border-bottom:1px solid #555}'

/**
 * The print document's stylesheet for `setup`. Deterministic: one set-up, one
 * stylesheet. `pageOf` is the bottom margin's words (`print.pageOf`), with
 * `{page}` and `{pages}` standing for the counters.
 */
export const printStylesheet = (setup: PrintSetup, pageOf: string): string =>
  [
    pageRule(setup, pageOf),
    ...BASE_RULES,
    `main{font-size:${String((BASE_SIZE * setup.scale) / 100)}pt}`,
    gridRule(setup.gridlines),
    ...(setup.onePerPage ? ['[data-print-record]+[data-print-record]{break-before:page}'] : []),
  ].join('\n')
