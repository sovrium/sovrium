/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  csvSourceOf,
  isWebAddress,
  uploadSourceOf,
  workbookSourceOf,
} from './actions/file/file-source-service'

/**
 * On a run received mail started, a script asks nothing of another machine.
 *
 * What a script does with a value cannot be followed: a destination, a path, a
 * search or an address it computes may be the message's, however it is written,
 * and a call that reads there carries it as well as a call that writes. So every
 * call a `code` step makes through `context.actions` that speaks to another
 * machine is refused before anything is sent, whatever its destination, even an
 * address written in the script: mail, web requests, webhooks, connection calls,
 * commands on a host, file transfers, pages opened in a browser, calendar feeds,
 * addresses opened on the computer, invitations, signing requests and
 * notifications (whose channels may be text messages); and a file read at an
 * address on the web, or a document that loads its pictures from one. The
 * script's reads and its writes inside the app run, a file the app holds
 * included, and so does an automation it calls, whose run is marked in its turn.
 */

/** The code a refused call rejects with, which the script may catch. */
export const SCRIPT_OUTBOUND_REFUSED = 'message-derived-destination'

type Props = Readonly<Record<string, unknown>>

/** The kinds of action whose every operator speaks to another machine. */
const OUTBOUND_TYPES: ReadonlySet<string> = new Set([
  'email',
  'http',
  'webhook',
  'connection',
  'ssh',
  'transfer',
  'browser',
])

/** The single operators of other kinds that speak to another machine. */
const OUTBOUND_ACTIONS: ReadonlySet<string> = new Set([
  'auth.inviteUser',
  'calendar.importIcs',
  'computer.open',
  'signature.send',
  'notification.sms',
  'notification.create',
])

/** The `file` operators that take an address for their file, each with the text it reads. */
const FILE_SOURCES: Readonly<Record<string, (props: Props) => string | undefined>> = {
  upload: uploadSourceOf,
  parseCsv: csvSourceOf,
  parseXlsx: workbookSourceOf,
}

/** The props that hold the file references of the `document` and `pdf` actions. */
const FILE_REFERENCE_PROPS = ['input', 'inputs', 'file', 'image', 'images'] as const

const isRecord = (value: unknown): value is Props =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a file reference, or one it holds in a list or under `file`, is an address on the web. */
const namesWebAddress = (reference: unknown): boolean => {
  if (Array.isArray(reference)) return reference.some(namesWebAddress)
  if (!isRecord(reference)) return false
  const { url, file } = reference
  return (typeof url === 'string' && isWebAddress(url)) || namesWebAddress(file)
}

/** Whether the props of a call that otherwise stays in the app make it read an address on the web. */
const readsWebAddress = (type: string, operator: string, props: Props): boolean => {
  if (type === 'file') {
    const source = FILE_SOURCES[operator]?.(props)
    return source !== undefined && isWebAddress(source)
  }
  if (type !== 'document' && type !== 'pdf') return false
  return (
    props['allowRemoteAssets'] === true ||
    FILE_REFERENCE_PROPS.some((name) => namesWebAddress(props[name]))
  )
}

/**
 * Whether a call of `type` / `operator` speaks to another machine. `props` are
 * the call's, filled in: without them only the kind of action is judged.
 */
export const isOutboundAction = (
  type: string,
  operator: string | undefined,
  props: Props = {}
): boolean =>
  OUTBOUND_TYPES.has(type) ||
  OUTBOUND_ACTIONS.has(`${type}.${operator ?? ''}`) ||
  readsWebAddress(type, operator ?? '', props)

/** The sentence a refused script call rejects with, naming the call and never a value. */
export const scriptOutboundRefusal = (type: string, operator: string | undefined): string =>
  `${SCRIPT_OUTBOUND_REFUSED}: context.actions.${type}${operator === undefined ? '' : `.${operator}`} sends nothing from a run started by received mail. Declare the call as a step after the script.`
