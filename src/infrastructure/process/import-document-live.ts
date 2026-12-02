/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Layer } from 'effect'
import { AiServiceLive } from '@/infrastructure/ai/ai-service-live'
import { OfficeConverterLive } from '@/infrastructure/export/office-converter-live'
import { PdfDocumentReaderLive } from '@/infrastructure/export/pdf-document-reader-live'
import { ProcessEnvLayer } from '@/infrastructure/layers/process-env-layer'

/**
 * What `sovrium import` reads a document into a form with, for the command's
 * one process: the AI service (routed by the local-first resolver, from this
 * process's environment), the office engine and the PDF reader.
 *
 * Built when the command runs and released when the read ends. Nothing here
 * starts a server or stays behind: the AI layer probes Ollama only on its
 * first call, and the office engine is reached only when a Word file is read.
 */
export const ImportDocumentLive = Layer.mergeAll(
  AiServiceLive.pipe(Layer.provide(ProcessEnvLayer)),
  OfficeConverterLive,
  PdfDocumentReaderLive
)
