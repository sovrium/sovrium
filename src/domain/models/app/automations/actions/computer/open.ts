/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { TemplateStringSchema } from '../../template'
import { ActionBaseFields } from '../base'
import { computerFolderProp, computerPathProp } from './folder'

/**
 * `computer/open` — a web page in the person's browser, a new email in her
 * mail app, or a document of a granted folder in the application she reads
 * it with. It takes her focus, so the desktop app does it, after checking the
 * target again itself.
 *
 * A web address is `http:`, `https:` or `mailto:` only. A file opens only if
 * it is a regular file without execute permission and of a document type on
 * the allowlist; an application, a script, a shortcut or a link never opens.
 */

/** The schemes `open` accepts for a web address or an email. */
export const COMPUTER_OPEN_URL_SCHEMES: readonly string[] = ['http:', 'https:', 'mailto:']

/** Whether a written value holds a run-data template, rendered only when the step is reached. */
const holdsTemplate = (value: string): boolean => value.includes('{{')

/** The scheme of a written address, lower-cased, or `undefined` when it names none. */
const schemeOf = (url: string): string | undefined => {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url.trim())
  return match?.[1] === undefined ? undefined : `${match[1].toLowerCase()}:`
}

/** The refusal of a written address whose scheme open does not accept, or `true`. */
const urlSchemeRefusal = (url: string): string | true => {
  if (holdsTemplate(url)) return true
  const scheme = schemeOf(url)
  return scheme !== undefined && COMPUTER_OPEN_URL_SCHEMES.includes(scheme)
    ? true
    : `the url '${url}' is refused: open accepts http:, https: and mailto: addresses only`
}

/** The refusal of an `open` step's props, or `true` when they name exactly one target. */
const openTargetRefusal = (props: {
  readonly url?: string
  readonly folder?: string
  readonly path?: string
}): string | true => {
  const file = props.folder !== undefined || props.path !== undefined
  if (props.url !== undefined) {
    return file
      ? 'an open step takes either url, or folder with path, never both'
      : urlSchemeRefusal(props.url)
  }
  if (!file) return 'an open step needs a target: url, or folder with path'
  return props.folder === undefined || props.path === undefined
    ? 'an open step on a file needs both folder and path'
    : true
}

export const ComputerOpenActionSchema = Schema.Struct({
  ...ActionBaseFields,
  type: Schema.Literal('computer').pipe(
    Schema.annotate({
      description: "Constant value 'computer' for type discrimination in discriminated unions",
    })
  ),
  operator: Schema.Literal('open').pipe(
    Schema.annotate({
      description:
        "Selects the operation within the 'computer' action family; 'open' opens a web page, a new email or a document on the person's computer",
    })
  ),
  props: Schema.Struct({
    url: Schema.optional(
      TemplateStringSchema.pipe(
        Schema.annotate({
          description:
            'The address to open: http: or https: in the browser, mailto: as a new email, unsent. Any other scheme is refused at validation when written, and fails path_refused when rendered from run data. In an automation anyone may start, a template is refused at validation.',
          examples: ['https://portal.example.com/declarations', 'mailto:{{trigger.data.email}}'],
        })
      )
    ),
    folder: Schema.optional(computerFolderProp('The folder the document to open is in.')),
    path: Schema.optional(
      computerPathProp(
        'The document to open: a regular file of a document type (documents, spreadsheets, presentations, PDF, images, audio, video, plain text, CSV, Markdown), without execute permission; anything else fails file_type_refused.'
      )
    ),
  }).pipe(
    Schema.annotate({
      description: 'Exactly one target: url, or folder with path.',
    }),
    Schema.check(Schema.makeFilter(openTargetRefusal))
  ),
}).pipe(
  Schema.annotate({
    identifier: 'ComputerOpenAction',
    title: 'Computer Open Action',
    description:
      "Open a web page in the person's browser, a new email in her mail app, or a document of a granted folder in the application she uses for it; the desktop app does it and checks the target again. Its output is { opened: true }. Without the desktop app it fails computer_unsupported; with computer access off, computer_unavailable.",
  })
)

/** @public */
export type ComputerOpenAction = Schema.Schema.Type<typeof ComputerOpenActionSchema>
