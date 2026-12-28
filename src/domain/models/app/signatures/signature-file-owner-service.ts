/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which record and which field a file of the signing folder was written for:
 * who may read it is whoever reads that field of that record.
 *
 * Three files belong to a field: the signed document and the proof file of a
 * request, in the output fields its flow declares, and the mark of a signature
 * captured on a record, in the signature field it was given in. Every other
 * file of the folder (the frozen document, the evidence file, the mark given
 * from a signing link) was written for no field.
 *
 * Pure: the caller reads the request.
 */

import { engineKeyForm, SIGNATURE_EVIDENCE_KEY_PREFIX } from '@/domain/kernel/identity/storage-key'
import {
  isRecordCaptureFlowName,
  RECORD_CAPTURE_FLOW_PREFIX,
  SIGNATURE_REQUEST_EVIDENCE_PREFIX,
} from './signature-capture-service'

/** The name of the signed document in the evidence of its request. */
export const SIGNED_DOCUMENT_NAME = 'signed.pdf'

/** The name of the proof file in the evidence of its request. */
export const PROOF_FILE_NAME = 'proof.pdf'

/** What a file of the signing folder is to its request. */
export type SignatureFileKind = 'signed-document' | 'proof-file' | 'record-mark'

/** A file of the signing folder: its request, and what it is to it. */
export interface SignatureFile {
  readonly requestId: string
  /** `undefined` for a file written for no field. */
  readonly kind: SignatureFileKind | undefined
}

const kindOfRequestFile = (name: string): SignatureFileKind | undefined => {
  if (name === SIGNED_DOCUMENT_NAME) return 'signed-document'
  return name === PROOF_FILE_NAME ? 'proof-file' : undefined
}

/**
 * The request the file at `key` belongs to and what it is to it, in any
 * spelling of the key, or `undefined` for a key naming no request. A mark
 * captured on a record is kept under the id of its own request.
 */
export const signatureFileOf = (key: string): SignatureFile | undefined => {
  const form = engineKeyForm(key)
  if (form.startsWith(SIGNATURE_REQUEST_EVIDENCE_PREFIX)) {
    const [requestId = '', name = '', ...deeper] = form
      .slice(SIGNATURE_REQUEST_EVIDENCE_PREFIX.length)
      .split('/')
    if (requestId === '' || name === '') return undefined
    return { requestId, kind: deeper.length === 0 ? kindOfRequestFile(name) : undefined }
  }
  if (!form.startsWith(SIGNATURE_EVIDENCE_KEY_PREFIX)) return undefined
  const mark = /^([^/]+)\.png$/.exec(form.slice(SIGNATURE_EVIDENCE_KEY_PREFIX.length))?.[1]
  return mark === undefined ? undefined : { requestId: mark, kind: 'record-mark' }
}

/** What a declared flow says about where it writes its files. */
interface DeclaredFlow {
  readonly name: string
  readonly table: string
  readonly output: { readonly signedFile: string; readonly proofFile: string }
}

/**
 * The field of the request's record a file of `kind` was written in:
 * `undefined` when the request's flow is no longer declared on its table, and
 * for a kind such a request never writes.
 */
export const signatureFileField = (
  flows: readonly DeclaredFlow[] | undefined,
  request: { readonly flowName: string; readonly tableName: string },
  kind: SignatureFileKind
): string | undefined => {
  const { flowName, tableName } = request
  if (kind === 'record-mark') {
    return isRecordCaptureFlowName(flowName)
      ? flowName.slice(RECORD_CAPTURE_FLOW_PREFIX.length)
      : undefined
  }
  const flow = flows?.find(({ name, table }) => name === flowName && table === tableName)
  return kind === 'signed-document' ? flow?.output.signedFile : flow?.output.proofFile
}
