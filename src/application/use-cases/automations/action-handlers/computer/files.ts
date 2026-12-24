/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { ComputerFailure, ComputerHost } from '@/application/ports/services/computer-host'
import { computerFailureMessage } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import { actionAttributes } from '../shared'
import { computerOutcome } from './computer-outcome'
import {
  destinationOf,
  folderProp,
  propsOf,
  replaceOf,
  sourceOf,
  textProp,
  transferCap,
  whereOf,
} from './computer-props'
import type { ActionHandler } from '../shared'

/**
 * `computer/list`, `read`, `write`, `move` and `copy`: the engine's own work
 * on a person's folders ([internal ref] D2a, D3), through `ComputerHost.files`. Each
 * output names its file by folder and path with its size and SHA-256; the
 * text a read gives is masked in run history (`run/secret-props.ts`), so the
 * history keeps metadata only (D6).
 */

/** Text that is not UTF-8 is refused: a binary file enters the app through a bucket. */
const decodeText = (
  bytes: Uint8Array,
  place: { readonly folder: string; readonly path: string }
): Effect.Effect<string, ComputerFailure> =>
  Effect.try({
    try: () => new TextDecoder('utf-8', { fatal: true }).decode(bytes),
    catch: () =>
      new ComputerFailure({
        code: 'file_type_refused',
        message: computerFailureMessage(
          'file_type_refused',
          `"${place.path}" in the folder "${place.folder}" is not UTF-8 text: use computer/import to copy it into a bucket instead.`
        ),
      }),
  })

export const handleComputerList: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const path = textProp(props, 'path')
    const listing = host.files.list({
      folder: folderProp(props, 'folder'),
      ...(path === '' ? {} : { path }),
    })
    return yield* computerOutcome(
      Effect.map(listing, (found) => ({ ...found })),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-list', { attributes: actionAttributes(action) })
  )

export const handleComputerRead: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const place = sourceOf(propsOf(action))
    const maxBytes = yield* transferCap
    const read = Effect.gen(function* () {
      const file = yield* host.files.read(place, maxBytes)
      const text = yield* decodeText(file.bytes, place)
      return {
        path: place.path,
        size: file.size,
        modifiedAt: file.modifiedAt,
        sha256: file.sha256,
        text,
      }
    })
    return yield* computerOutcome(read, whereOf(action, automation))
  }).pipe(
    Effect.withSpan('automations.handle-computer-read', { attributes: actionAttributes(action) })
  )

export const handleComputerWrite: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const place = sourceOf(props)
    const maxBytes = yield* transferCap
    const bytes = new TextEncoder().encode(textProp(props, 'content'))
    const written = host.files.write(place, bytes, { replace: replaceOf(props), maxBytes })
    return yield* computerOutcome(
      Effect.map(written, (file) => ({ path: place.path, size: file.size, sha256: file.sha256 })),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-write', { attributes: actionAttributes(action) })
  )

export const handleComputerMove: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const from = sourceOf(props)
    const to = destinationOf(props)
    const moved = host.files.move(from, to, { replace: replaceOf(props) })
    const toFolder = folderProp(props, 'toFolder')
    return yield* computerOutcome(
      Effect.as(moved, { path: from.path, ...(toFolder === '' ? {} : { toFolder }), to: to.path }),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-move', { attributes: actionAttributes(action) })
  )

export const handleComputerCopy: ActionHandler = (action, _app, automation) =>
  Effect.gen(function* () {
    const host = yield* ComputerHost
    const props = propsOf(action)
    const from = sourceOf(props)
    const to = destinationOf(props)
    const maxBytes = yield* transferCap
    const copied = host.files.copy(from, to, { replace: replaceOf(props), maxBytes })
    return yield* computerOutcome(
      Effect.map(copied, (file) => ({
        path: from.path,
        toFolder: to.folder,
        to: to.path,
        size: file.size,
        sha256: file.sha256,
      })),
      whereOf(action, automation)
    )
  }).pipe(
    Effect.withSpan('automations.handle-computer-copy', { attributes: actionAttributes(action) })
  )
