/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerHost } from '@/application/ports/services/computer-host'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import { folderProp, propsOf, textProp, whereOf } from './computer-props'
import type { ActionHandler } from '../shared'

/**
 * `computer/search`: the files of a granted folder and its subfolders whose
 * name holds every word of the rendered query, newest first ([internal ref] D3).
 *
 * The engine walks the folder itself, through `ComputerHost.files`: confined
 * to it, links never followed, hidden entries skipped, names only. The output
 * is a window of the matches with their true total, and says whether one of
 * the engine's bounds stopped the walk early, and which.
 */

/** The extensions a step keeps, as written: text values only. */
const fileTypesOf = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value)
    ? value.filter((type): type is string => typeof type === 'string')
    : undefined

export const handleComputerSearch: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const found = host.files.search({
      folder: folderProp(props, 'folder'),
      query: textProp(props, 'query'),
      fileTypes: fileTypesOf(props['fileTypes']),
    })
    return yield* computerOutcome(
      Effect.map(found, (answer) => ({ ...answer })),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-search', { attributes: actionAttributes(action) })
  )
