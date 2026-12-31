/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` — XML, OpenDocument and Excel 97 files, read as
 * one table each, typed by inference through the grid CSV and XLSX share.
 *
 * - XML: refused over 100 MiB before parsing (the parser holds the tree), and
 *   read with the engine's XML rules: a DOCTYPE or an entity declaration
 *   refuses the file, entities are never expanded, depth 100. The root's
 *   children are the rows (`xml-rows-service.ts`).
 * - OpenDocument: read natively, a zip of XML. Before anything is inflated
 *   the directory is held to {@link MAX_ODS_ENTRIES} entries, `content.xml`
 *   to 256 MiB and the whole to {@link MAX_ODS_TOTAL_BYTES}, an entry that
 *   claims to inflate more than {@link MAX_ODS_RATIO} times its size is
 *   refused, and every entry is inflated no further than it declared. The
 *   sheet's cells are bounded by `ods-sheet-service.ts`.
 * - Excel 97: converted to xlsx by LibreOffice (`OFFICE_PROVIDER=soffice`),
 *   in a scratch directory removed afterwards, then read as an xlsx. Gotenberg
 *   converts to PDF only, so with it or no engine the file is refused naming
 *   the setting it needs. LibreOffice runs with macros disabled and no
 *   recalculation on load, and an interrupted import (`SIGINT`, `SIGTERM`)
 *   stops its process group and removes the scratch directory before the
 *   command exits.
 *
 * Every refusal names the file and the limit; none quotes the file's content.
 */

import { readXlsxForImport } from '@/application/use-cases/automations/action-handlers/file/xlsx-cell-formats'
import {
  readZipDirectory,
  readZipEntries,
} from '@/application/use-cases/automations/action-handlers/file/zip-read'
import { refuse } from '@/cli/commands/app-prelude'
import { stopCommand } from '@/cli/runtime/run-command'
import { parseXmlDocument } from '@/domain/models/app/automations/actions/data/xml-service'
import { readOdsSheet } from '@/domain/models/import/ods-sheet-service'
import { adaptTabularGrid } from '@/domain/models/import/tabular-adapter-service'
import { xmlRowsGrid } from '@/domain/models/import/xml-rows-service'
import { parseOfficeEnv } from '@/domain/models/process-env/office'
import {
  findSoffice,
  runSofficeConversion,
  type SofficeOutcome,
} from '@/infrastructure/process/soffice-convert'
import { firstRaw, type ImportInput } from './input'
import { SIGNAL_EXIT, withInterruptSignals } from './interrupt-signals'
import type { SourceRead } from './sources'
import type { ImportSourceTool } from '@/domain/models/import/import-source'

const MIB = 1024 * 1024

/** The largest XML file read: the parser holds the whole tree. */
const MAX_XML_BYTES = 100 * MIB

/** The most elements and attributes one XML file may hold. */
const MAX_XML_NODES = 10_000_000

/** The largest `content.xml` an OpenDocument spreadsheet may unzip to. */
const MAX_ODS_CONTENT_BYTES = 256 * MIB

/** The most entries, and the most bytes all of them together, an OpenDocument file may unzip to. */
const MAX_ODS_ENTRIES = 1000
const MAX_ODS_TOTAL_BYTES = 512 * MIB

/** The most an entry over 1 MiB may claim to inflate per byte stored. */
const MAX_ODS_RATIO = 1000

/** The largest xlsx LibreOffice's conversion of an Excel 97 workbook may give. */
const MAX_CONVERTED_BYTES = 512 * MIB

const bytesOf = (input: ImportInput): Uint8Array => {
  const raw = firstRaw(input)
  return raw === undefined ? refuse(`Error: "${input.display}" holds no file to read.`) : raw.bytes
}

const refuseAs = (input: ImportInput, kind: string, why: string): never =>
  refuse(`Error: "${input.display}" cannot be read as ${kind}: ${why}.`)

const readXml = (input: ImportInput): SourceRead => {
  const bytes = bytesOf(input)
  if (bytes.byteLength > MAX_XML_BYTES) {
    return refuseAs(input, 'XML', `it is larger than ${String(MAX_XML_BYTES / MIB)} MiB`)
  }
  const parsed = parseXmlDocument(new TextDecoder().decode(bytes), {
    maxBytes: MAX_XML_BYTES,
    arrayPaths: [],
    arrayDepth: 2,
    maxNodes: MAX_XML_NODES,
  })
  if (!parsed.ok) return refuseAs(input, 'XML', parsed.reason)
  const rows = xmlRowsGrid(parsed.value)
  if (!rows.ok) return refuseAs(input, 'XML', rows.refusal)
  const tables = adaptTabularGrid('csv', input.stem, rows.grid)
  return {
    tables: {
      ...tables,
      notes: rows.nested.map((column) => ({
        domain: 'tables' as const,
        source: `${input.stem}.${column}`,
        kind: 'other' as const,
        reason: `The element ${column} holds elements of its own: it was kept as its text.`,
        fallback: 'text',
      })),
    },
  }
}

/** Why an OpenDocument file's directory is refused before anything is inflated. */
const odsDirectoryRefusal = (bytes: Uint8Array): string | undefined => {
  const directory = readZipDirectory(bytes)
  if (directory === undefined) return 'it is not a readable OpenDocument (zip) file'
  if (directory.length > MAX_ODS_ENTRIES) {
    return `it holds more than ${String(MAX_ODS_ENTRIES)} entries`
  }
  const content = directory.find((entry) => entry.name === 'content.xml')
  if (content === undefined) return 'it holds no content.xml'
  if (content.uncompressedSize > MAX_ODS_CONTENT_BYTES) {
    return `its content.xml unzips to more than ${String(MAX_ODS_CONTENT_BYTES / MIB)} MiB`
  }
  const total = directory.reduce((sum, entry) => sum + entry.uncompressedSize, 0)
  if (total > MAX_ODS_TOTAL_BYTES) {
    return `it unzips to more than ${String(MAX_ODS_TOTAL_BYTES / MIB)} MiB`
  }
  const inflated = directory.find(
    (entry) =>
      entry.uncompressedSize > MIB &&
      entry.uncompressedSize > MAX_ODS_RATIO * Math.max(1, entry.compressedSize)
  )
  return inflated === undefined
    ? undefined
    : `its entry ${inflated.name} claims to unzip to more than ${String(MAX_ODS_RATIO)} times its size`
}

const readOds = (input: ImportInput): SourceRead => {
  const bytes = bytesOf(input)
  const refusal = odsDirectoryRefusal(bytes)
  if (refusal !== undefined) return refuseAs(input, 'OpenDocument', refusal)
  // Each entry inflated no further than its directory declared, which was just bounded.
  const content = readZipEntries(bytes, { boundByDeclaredSize: true })?.find(
    (entry) => entry.name === 'content.xml'
  )
  if (content === undefined) {
    return refuseAs(input, 'OpenDocument', 'its content.xml does not unzip to what it declares')
  }
  const sheet = readOdsSheet(new TextDecoder().decode(content.bytes))
  if (!sheet.ok) return refuseAs(input, 'OpenDocument', sheet.refusal)
  const { grid, declared, otherSheets } = sheet
  return { tables: adaptTabularGrid('xlsx', input.stem, grid, { declared, otherSheets }) }
}

const readConvertedXls = (input: ImportInput): SourceRead => {
  const read = readXlsxForImport(bytesOf(input))
  if (!read.ok) return refuseAs(input, 'an Excel 97 workbook', read.message)
  return { tables: adaptTabularGrid('xlsx', input.stem, read.grid, read.layout) }
}

/** The tables of an XML, OpenDocument or (converted) Excel 97 file; `undefined` for any other tool. */
export const readOfficeSource = (
  input: ImportInput,
  tool: ImportSourceTool
): SourceRead | undefined => {
  if (tool === 'xml') return readXml(input)
  if (tool === 'ods') return readOds(input)
  return tool === 'xls' ? readConvertedXls(input) : undefined
}

const needsSoffice = (input: ImportInput, why: string): never =>
  refuse(
    `Error: "${input.display}" is an Excel 97 workbook, read through LibreOffice: ${why}.\n\n` +
      '  Set OFFICE_PROVIDER=soffice (and OFFICE_SOFFICE_PATH when soffice is not on the PATH), or save the workbook as .xlsx.'
  )

/**
 * Run one conversion with the command's interrupts routed to it: a `SIGINT`
 * or `SIGTERM` kills LibreOffice's process group, the scratch directory is
 * removed, and only then does the command stop with the signal's exit code.
 */
const convertInterruptibly = async (
  run: (signal: AbortSignal) => Promise<SofficeOutcome>
): Promise<SofficeOutcome> => {
  const { value, received } = await withInterruptSignals(run)
  return received === undefined
    ? value
    : stopCommand(SIGNAL_EXIT[received], 'Interrupted: the import was stopped.')
}

/**
 * The input as its reader reads it: an Excel 97 workbook converted to xlsx by
 * LibreOffice, every other input unchanged.
 */
export const prepareOfficeInput = async (
  input: ImportInput,
  tool: ImportSourceTool
): Promise<ImportInput> => {
  if (tool !== 'xls') return input
  const office = parseOfficeEnv(process.env)
  if (!office.ok) return needsSoffice(input, office.error)
  if (office.config.provider !== 'soffice') {
    return needsSoffice(
      input,
      office.config.provider === undefined
        ? 'no office engine is configured'
        : `OFFICE_PROVIDER=${office.config.provider} does not convert workbooks`
    )
  }
  const soffice = await findSoffice(office.config.sofficePath)
  if (soffice === undefined) return needsSoffice(input, 'no LibreOffice soffice was found')
  const converted = await convertInterruptibly((signal) =>
    runSofficeConversion({
      soffice,
      bytes: bytesOf(input),
      inputName: 'input.xls',
      format: 'xlsx',
      outputName: 'input.xlsx',
      timeoutMs: office.config.timeoutMs,
      maxOutputBytes: MAX_CONVERTED_BYTES,
      signal,
    })
  )
  if (converted.kind !== 'ok') {
    const why =
      converted.kind === 'timeout'
        ? `the conversion took longer than OFFICE_TIMEOUT_MS (${String(office.config.timeoutMs)} ms)`
        : converted.kind === 'too-large'
          ? `the converted workbook is larger than ${String(MAX_CONVERTED_BYTES / MIB)} MiB`
          : 'LibreOffice could not convert it'
    return refuseAs(input, 'an Excel 97 workbook', why)
  }
  return { ...input, raw: new Map([[`raw/${input.stem}.xlsx`, converted.bytes]]) }
}
