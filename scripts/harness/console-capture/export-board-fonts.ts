/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write the product's two self-hosted variable faces as woff2 files, and
 * optionally lay a template's boards out FLAT beside them — the scratch copy a
 * template-mode target capture runs against.
 *
 *   bun run scripts/harness/console-capture/export-board-fonts.ts --out <scratch>
 *   bun run scripts/harness/console-capture/export-board-fonts.ts --out <scratch> \
 *     --boards-from docs/user-stories/template-apps/canvas/project/<slug>
 *
 * ## Why the fonts come out of `src/` rather than from anywhere else
 *
 * A parity score is only worth reading when both sides rasterise the SAME
 * outlines. The product serves `Geist Variable` and `Geist Mono Variable`
 * (shadcn's pair) as woff2 files embedded from
 * `src/infrastructure/assets/fonts/` (`web-fonts.ts`), so those bytes — and no
 * Google Fonts static cut — are what a board must load. Copying them from there
 * means the board side can never drift onto a different build of the same
 * family.
 *
 * A board that declares any other face does not find it in the scratch copy, and
 * `--require-board-fonts` fails it loudly: a board drawn in other faces is not a parity target for a product that paints Geist.
 *
 * ## Why FLAT, and why a SCRATCH copy
 *
 * `serveBoards` answers 404 to any path containing a `/` (a board is a flat
 * file among its siblings), so the fonts must sit beside the `*.dc.html`
 * files, and a template's boards live one directory deeper
 * (`canvas/project/<slug>/`). The copy is a scratch folder because fonts are
 * NEVER committed into `docs/**\/canvas/project/`: that tree is a published
 * artifact's source, and 118 KB of font per template is not canvas content.
 * `--require-board-fonts` on the capture then proves both faces loaded.
 *
 * ## The one rewrite a scratch copy makes
 *
 * A board carries `{{name}}` holes its artifact runtime fills from the
 * `data-props` it declares (today one: `{{accent}}`). The runtime is not
 * available offline, so each hole is replaced by its DECLARED default — the
 * same rule the canvas generator's own `measure.mjs` applies. A hole with no
 * declared default is left as written and reported.
 *
 * ## `--console-frames`: the console boards, made template-shaped
 *
 * The console canvas (`parity:console --boards` names its folder) draws ONE screen per board: a 24 px annotation
 * strip, then `.screen`, the app. Template mode compares the `.f` frame of a
 * board, so the scratch copy marks the board's single `.screen` as that frame
 * (its padding box is the app, the strip excluded), and — since those boards
 * declare no `@font-face` and name `Geist` before `Geist Variable` — gives both
 * spellings of both families the product's own bytes, so a machine with Geist
 * installed locally still rasterises the outlines the console serves. The
 * boards it reads from are never touched.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { EMBEDDED_WEB_FONTS } from '@/infrastructure/assets/web-fonts'
import { printJournal, printJournalWarning, printStderr } from '@/infrastructure/logging/cli-output'
import { listDirSync } from '../../lib/drift/walk'

const TAG = 'board-fonts'

/** The embedded file a served face is read from, by its stem (`geist`, `geist-mono`). */
const embeddedFontPath = (name: string): string => {
  const font = EMBEDDED_WEB_FONTS.find((candidate) => candidate.name === name)
  if (font === undefined) throw new Error(`the product embeds no web font named ${name}`)
  return font.path
}

/** The file each face is written to — the names the boards' `@font-face` rules reference. */
export const BOARD_FONT_FILES = {
  'geist-var.woff2': embeddedFontPath('geist'),
  'geist-mono-var.woff2': embeddedFontPath('geist-mono'),
} as const

/** The woff2 signature, `wOF2`. A file that does not start with it is not a font. */
const WOFF2_MAGIC = [0x77, 0x4f, 0x46, 0x32]

/** Read one embedded face, refusing bytes that are not a woff2. */
export const readFontFile = (path: string): Uint8Array => {
  const bytes = Uint8Array.from(readFileSync(path))
  if (!WOFF2_MAGIC.every((byte, i) => bytes[i] === byte))
    throw new Error(`${path} does not start with the woff2 signature \`wOF2\``)
  return bytes
}

/**
 * Replace every `{{name}}` hole with the default its board DECLARES in
 * `data-props`, and name the holes that have none.
 */
export const substituteDeclaredDefaults = (
  html: string
): { readonly html: string; readonly unresolved: readonly string[] } => {
  const declared = new Map<string, string>()
  for (const m of html.matchAll(/"([A-Za-z][\w-]*)":\{"editor":"[^"]*","default":"([^"]*)"/g))
    if (m[1] !== undefined && m[2] !== undefined && !declared.has(m[1])) declared.set(m[1], m[2])
  const unresolved = new Set<string>()
  const out = html.replace(/\{\{([A-Za-z][\w-]*)\}\}/g, (hole, name: string) => {
    const value = declared.get(name)
    if (value === undefined) {
      unresolved.add(name)
      return hole
    }
    return value
  })
  return { html: out, unresolved: [...unresolved].sort() }
}

/** The `@font-face` block a console board gains in the scratch copy. */
export const CONSOLE_BOARD_FONT_FACES = [
  ['Geist Variable', 'geist-var.woff2'],
  ['Geist', 'geist-var.woff2'],
  ['Geist Mono Variable', 'geist-mono-var.woff2'],
  ['Geist Mono', 'geist-mono-var.woff2'],
]
  .map(
    ([family, file]) =>
      `@font-face{font-family:'${family ?? ''}';src:url('${file ?? ''}') format('woff2');` +
      'font-weight:100 900;font-style:normal;font-display:block}'
  )
  .join('')

/**
 * A console board as template mode reads it: its one `.screen` marked as the
 * `.f` frame, and the product's faces declared. Throws on a board that does
 * not draw exactly one screen — a second frame would be silently ignored.
 */
export const asConsoleBoard = (html: string, name: string): string => {
  const screens = html.split('class="screen"').length - 1
  if (screens !== 1)
    throw new Error(`${name} draws ${String(screens)} \`.screen\`, a console board draws one`)
  if (!html.includes('<head>')) throw new Error(`${name} has no <head> to declare its fonts in`)
  return html
    .replace('class="screen"', 'class="screen f"')
    .replace('<head>', `<head>\n<style>${CONSOLE_BOARD_FONT_FACES}</style>`)
}

interface Options {
  readonly out: string
  readonly boardsFrom: string | undefined
  /** `--console-frames`: apply {@link asConsoleBoard} to every copied board. */
  readonly consoleFrames: boolean
}

const HELP = `export-board-fonts — the two self-hosted variable faces as woff2, beside a scratch board copy

  bun run scripts/harness/console-capture/export-board-fonts.ts --out <dir> [--boards-from <dir>]

  --out <dir>           REQUIRED — the scratch folder. Receives geist-var.woff2
                        and geist-mono-var.woff2, flat
  --boards-from <dir>   copy every *.dc.html in this folder FLAT into --out, with
                        each {{hole}} replaced by its declared default. Point it at
                        docs/user-stories/template-apps/canvas/project/<slug>
  --console-frames      the boards are CONSOLE boards: mark each one's .screen as
                        its .f frame and declare the product's faces (Geist and
                        Geist Variable, Geist Mono and Geist Mono Variable)
`

const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const equals = argv.find((a) => a.startsWith(`${name}=`))
  if (equals !== undefined) return equals.slice(name.length + 1)
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

export const parseArgs = (argv: readonly string[]): Options => {
  const out = flagValue(argv, '--out')
  if (out === undefined || out.startsWith('--')) throw new Error('--out <dir> is required')
  return {
    out,
    boardsFrom: flagValue(argv, '--boards-from'),
    consoleFrames: argv.includes('--console-frames'),
  }
}

export const main = (argv: readonly string[]): number => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP)
    return 0
  }
  const options = parseArgs(argv)
  mkdirSync(options.out, { recursive: true })
  for (const [file, path] of Object.entries(BOARD_FONT_FILES)) {
    const bytes = readFontFile(path)
    writeFileSync(join(options.out, file), bytes)
    printJournal(TAG, `Wrote ${join(options.out, file)} (${String(bytes.length)} bytes)`)
  }
  if (options.boardsFrom === undefined) return 0
  const boards = listDirSync({ root: options.boardsFrom }).filter((abs) => abs.endsWith('.dc.html'))
  if (boards.length === 0) throw new Error(`no *.dc.html in ${options.boardsFrom}`)
  for (const abs of boards) {
    const { html, unresolved } = substituteDeclaredDefaults(readFileSync(abs, 'utf8'))
    writeFileSync(
      join(options.out, basename(abs)),
      options.consoleFrames ? asConsoleBoard(html, basename(abs)) : html
    )
    if (unresolved.length > 0)
      printJournalWarning(
        TAG,
        `${basename(abs)} keeps ${unresolved.map((n) => `{{${n}}}`).join(', ')} — no declared default`
      )
  }
  printJournal(TAG, `Copied ${String(boards.length)} board(s) flat into ${options.out}`)
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}
