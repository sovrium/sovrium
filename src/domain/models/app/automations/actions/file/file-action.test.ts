/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FileCompressActionSchema } from './compress'
import { FileCopyActionSchema } from './copy'
import { FileDeleteActionSchema } from './delete'
import { FileDownloadActionSchema } from './download'
import { FileExtractAudioActionSchema } from './extract-audio'
import { FileExtractTextActionSchema } from './extract-text'
import { FileActionSchema } from './file-action'
import { FileGenerateCsvActionSchema } from './generate-csv'
import { FileGetMetadataActionSchema } from './get-metadata'
import { FileListActionSchema } from './list'
import { FileMoveActionSchema } from './move'
import { FileParseCsvActionSchema } from './parse-csv'
import { FileParseXlsxActionSchema } from './parse-xlsx'
import { FileSignUrlActionSchema } from './sign-url'
import { FileTransformImageActionSchema } from './transform-image'
import { FileUploadActionSchema } from './upload'

describe('FileActionSchema', () => {
  test('should union exactly the declared file operators, in order', () => {
    // GIVEN: the union arms, which are the whole content of this module
    const { types: arms } = FileActionSchema.ast

    // WHEN / THEN: each arm is the operator schema it was composed from —
    // a dropped, added or reordered operator changes what the engine decodes
    // and what the published JSON Schema advertises
    expect(arms).toHaveLength(15)
    expect(arms[0]).toBe(FileUploadActionSchema.ast)
    expect(arms[1]).toBe(FileDownloadActionSchema.ast)
    expect(arms[2]).toBe(FileDeleteActionSchema.ast)
    expect(arms[3]).toBe(FileCopyActionSchema.ast)
    expect(arms[4]).toBe(FileMoveActionSchema.ast)
    expect(arms[5]).toBe(FileListActionSchema.ast)
    expect(arms[6]).toBe(FileGetMetadataActionSchema.ast)
    expect(arms[7]).toBe(FileSignUrlActionSchema.ast)
    expect(arms[8]).toBe(FileGenerateCsvActionSchema.ast)
    expect(arms[9]).toBe(FileParseCsvActionSchema.ast)
    expect(arms[10]).toBe(FileExtractTextActionSchema.ast)
    expect(arms[11]).toBe(FileTransformImageActionSchema.ast)
    expect(arms[12]).toBe(FileCompressActionSchema.ast)
    expect(arms[13]).toBe(FileParseXlsxActionSchema.ast)
    expect(arms[14]).toBe(FileExtractAudioActionSchema.ast)
  })
})
