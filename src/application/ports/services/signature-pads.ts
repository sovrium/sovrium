/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SignaturePads` — the statements a page draws for one reader above the
 * signature pads of one record, read through the page's own renderer: the same
 * data sources, conditions, field grants and written values as the page she
 * opens. The signing route asks it before it stores a signature.
 */

import { Context, Data } from 'effect'
import type { PageRenderer } from './page-renderer'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { Effect } from 'effect'

/** What the page's renderer is told of the request, as for the page itself. */
type PageRequest = NonNullable<Parameters<PageRenderer['Service']['renderPage']>[2]>

/** Who a page is read for, and the readers of her request. */
export type PadReader = Pick<
  PageRequest,
  | 'session'
  | 'cookies'
  | 'detectedLanguage'
  | 'requestOrigin'
  | 'reach'
  | 'fetchSystemPage'
  | 'fetchSystemRows'
  | 'fetchSystemRecord'
  | 'readTableAsCaller'
  | 'readOutsideRows'
  | 'readRecordLabels'
  | 'loadRowRuleContext'
  | 'readReaderRows'
  | 'readQueryMasks'
  | 'unlockedReadPasswords'
>

/** The signature a page is read for: the record, its field, and the statement its signer read. */
export interface PadsAsked {
  readonly app: App
  /** The page she names, its templates placed. */
  readonly page: Page
  readonly signed: {
    readonly table: string
    readonly recordId: string
    readonly field: string
    readonly statementDigest: string
  }
  readonly reader: PadReader
}

/** The page could not be read. */
export class SignaturePadsReadError extends Data.TaggedError('SignaturePadsReadError')<{
  readonly cause: unknown
}> {}

export class SignaturePads extends Context.Service<
  SignaturePads,
  {
    /**
     * The statements the page draws for the record, as its reader reads them:
     * none when it draws the field no pad for that record. Reading stops at the
     * one she read.
     */
    readonly statementsDrawn: (
      asked: PadsAsked
    ) => Effect.Effect<readonly string[], SignaturePadsReadError>
  }
>()('SignaturePads') {}
