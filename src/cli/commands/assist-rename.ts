/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The person renames their app by hand: the window sends `rename`,
 * and the builder writes the name as the app's display name through the
 * `set_brand` operation, in turn with the other changes. How the app was is
 * kept first, so History lists the rename and can go back on it; it answers
 * `renamed`, and on success says the new name in a new `ready`.
 *
 * The name is judged by the display name's own rule; a name it refuses is
 * answered in one sentence and the file is not touched.
 */

import { Option, Schema } from 'effect'
import { DISPLAY_NAME_MAX_LENGTH, DisplayNameSchema } from '@/domain/models/app/display-name'
import { pathsToPutBack } from './assist-history-files'
import { sendReadyAgain, type Core } from './assist-session-core'
import type { History } from './assist-history'
import type { AppPoint } from './assist-history-app'
import type { BuilderLocale } from './assist-provider'
import type { BuilderInboundFrame } from '@/domain/models/api/config/builder-channel'

const decodeDisplayName = Schema.decodeUnknownOption(DisplayNameSchema)

const WORDS = {
  en: {
    blank: 'A name cannot be empty. Type the name people should read.',
    lines: 'A name fits on one line. Remove the line break and try again.',
    long: `A name can be at most ${String(DISPLAY_NAME_MAX_LENGTH)} characters long.`,
    other: 'This name cannot be used. Choose another one.',
    notWritten: 'The name could not be saved. Nothing was changed; try again.',
    change: (name: string) => `The app is now called ${name}`,
  },
  fr: {
    blank: 'Un nom ne peut pas être vide. Tape le nom que les gens doivent lire.',
    lines: 'Un nom tient sur une seule ligne. Retire le retour à la ligne et réessaie.',
    long: `Un nom fait au plus ${String(DISPLAY_NAME_MAX_LENGTH)} caractères.`,
    other: 'Ce nom ne peut pas être utilisé. Choisis-en un autre.',
    notWritten: 'Le nom n’a pas pu être enregistré. Rien n’a changé ; réessaie.',
    change: (name: string) => `L’app s’appelle maintenant ${name}`,
  },
} as const satisfies Record<BuilderLocale, unknown>

/** Why the display name's rule refuses `name`, in the person's words, or nothing. */
const refusalOf = (name: string, locale: BuilderLocale): string | undefined => {
  if (Option.isSome(decodeDisplayName(name))) return undefined
  const words = WORDS[locale]
  if (name === '') return words.blank
  if (/[\r\n]/.test(name)) return words.lines
  if (name.length > DISPLAY_NAME_MAX_LENGTH) return words.long
  return words.other
}

/** List the rename in History, unless it left every file as it was. */
const listRename = async (
  history: History,
  id: string,
  text: string,
  before: AppPoint | undefined
): Promise<void> => {
  const after = await history.now()
  if (after === undefined || pathsToPutBack(before?.files ?? {}, after.files).length > 0)
    await history.change(id, text, before)
  else await history.notMade(id)
}

/** Write the name the person typed, then answer and announce it. */
export const onRename = async (
  core: Core,
  frame: Extract<BuilderInboundFrame, { type: 'rename' }>
): Promise<void> => {
  const { context } = core
  const words = WORDS[core.locale]
  const name = frame.name.trim()
  const refusal = refusalOf(name, core.locale)
  if (refusal !== undefined) {
    context.send({ type: 'renamed', id: frame.id, ok: false, code: 'invalid-name', text: refusal })
    return
  }
  if (name !== core.identity.name) {
    const before = await context.history.point()
    const id = crypto.randomUUID()
    const result = await context.setBrand({ name }, async (taken) =>
      context.history.starting(id, before, taken)
    )
    if (result.status !== 'done') {
      await context.history.notMade(id)
      const invalidName = result.status === 'refused' && result.reason === 'invalid-arguments'
      context.send({
        type: 'renamed',
        id: frame.id,
        ok: false,
        code: invalidName ? 'invalid-name' : 'not-written',
        text: invalidName ? words.other : words.notWritten,
      })
      return
    }
    await listRename(context.history, id, words.change(name), before)
  }
  context.send({ type: 'renamed', id: frame.id, ok: true })
  await sendReadyAgain(core)
}
