/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { UntiedNames } from './import-untied'
import type { ImportLinkSummary, ImportOutcomes } from '@/domain/models/api/tables/record-import'

/** The separators a CSV file is read with. */
export type CsvSeparator = ',' | ';' | '\t'

export type CsvPreview = {
  readonly headers: readonly string[]
  /** Every data row of the file, split into cells. */
  readonly rows: readonly (readonly string[])[]
  readonly separator: CsvSeparator
}

/**
 * Where each value of a choice column goes, by column index: a value the field
 * has no option for, mapped to the option chosen for it (`''` stores nothing).
 */
export type ValueMappings = Readonly<Record<number, Readonly<Record<string, string>>>>

export type ImportWizardStep = 'upload' | 'preview' | 'mapping' | 'duplicate-handling'

export type DuplicateStrategy = 'skip' | 'overwrite' | 'create'

export type ColumnMapping = {
  readonly csvColumn: string
  readonly tableField: string | undefined
  /** Its place among the columns put together in that field; file order without one. */
  readonly place?: number | undefined
}

export type ValidImportRecord = { fields: Record<string, string> }

/** One row of the file as it is imported, and the cells it was read from. */
export interface ImportRow {
  readonly record: ValidImportRecord
  readonly cells: readonly string[]
}

/** A line of the report: a row of the file, and why it is there. */
export interface ReportedRow {
  readonly cells: readonly string[]
  readonly reason: string
}

/** What the import did, by the rows of the file. */
export interface ImportResult {
  /** Rows written as records of their own. */
  readonly created: number
  /** Records overwritten by a row. */
  readonly updated: number
  readonly failed: number
  /** Why rows failed, each reason once. */
  readonly reasons: readonly string[]
  /** The names that tied their rows to nothing. */
  readonly untied: readonly UntiedNames[]
  readonly outcomes: ImportOutcomes
  readonly links: readonly ImportLinkSummary[]
  readonly errorReportUrl?: string | undefined
}
