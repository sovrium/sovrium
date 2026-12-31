/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  buildXmlDocument,
  DEFAULT_XML_MAX_BYTES,
  parseXmlDocument,
} from '@/domain/models/app/automations/actions/data/xml-service'
import { authoredActionProps, resolveOwnProp } from './run-context-resolution'
import type { ActionHandler, ActionOutcome } from './shared'

/**
 * `data/parseXml` and `data/buildXml` — XML read into data, and data written
 * as XML (`xml-service.ts` holds the rules and the refusals). A refusal fails
 * the step, naming it and what was refused, and keeps nothing of the document
 * in its output.
 */

/** The step's props as written, each resolved against the run: whole templates keep their type. */
const resolvedProps = (
  action: Readonly<Record<string, unknown>>,
  runContext: Parameters<ActionHandler>[3]
): ((key: string) => unknown) => {
  if (runContext === undefined) {
    const props = (action['props'] ?? {}) as Readonly<Record<string, unknown>>
    return (key) => props[key]
  }
  const props = authoredActionProps(runContext)
  return (key) => resolveOwnProp(runContext, props[key])
}

const failed = (operator: string, action: Readonly<Record<string, unknown>>, reason: string) =>
  ({
    status: 'failure',
    error: `data/${operator} '${String(action['name'] ?? '')}': ${reason}`,
  }) as const satisfies ActionOutcome

export const handleDataParseXml: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.sync((): ActionOutcome => {
    const prop = resolvedProps(action, runContext)
    const xml = prop('xml')
    if (typeof xml !== 'string') return failed('parseXml', action, 'the document is not text')
    const maxBytes = prop('maxBytes')
    const arrayPaths = prop('arrayPaths')
    const read = parseXmlDocument(xml, {
      maxBytes: typeof maxBytes === 'number' ? maxBytes : DEFAULT_XML_MAX_BYTES,
      arrayPaths: Array.isArray(arrayPaths) ? arrayPaths.map(String) : [],
    })
    return read.ok
      ? { status: 'success', output: { result: read.value } }
      : failed('parseXml', action, read.reason)
  }).pipe(Effect.withSpan('automations.handle-data-parse-xml'))

export const handleDataBuildXml: ActionHandler = (action, _app, _automation, runContext) =>
  Effect.sync((): ActionOutcome => {
    const prop = resolvedProps(action, runContext)
    const written = buildXmlDocument(prop('value'), {
      root: String(prop('root') ?? ''),
      declaration: prop('declaration') !== false,
    })
    return written.ok
      ? { status: 'success', output: { result: written.value } }
      : failed('buildXml', action, written.reason)
  }).pipe(Effect.withSpan('automations.handle-data-build-xml'))
