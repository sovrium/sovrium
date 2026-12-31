/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The apps one `sovrium mcp --apps <file>` reaches, as an AI is told about them
 * (`sovrium_apps`), and how the `app` argument of an operation chooses one.
 *
 * An app is named by its business name, in any letter case, or by its `id`.
 * Nothing else is read as a name: a value that looks like a path is matched as
 * a name, matches none, and is refused. The refusals reuse the edit
 * operations' closed reasons, so the "which app?" turn is the same shape as the
 * "which field?" turn a model already handles, and no refusal repeats the value
 * it was given (an unlisted app's name never comes back to the model).
 */

import { Schema } from 'effect'
import { SUGGESTIONS_MAX, SUMMARY_MAX_BYTES, type RefusalReason } from './edit-operation-result'

/** One listed app, as `sovrium_apps` answers it: never a path. */
export const ListedAppSchema = Schema.Struct({
  id: Schema.String.annotate({ description: "The app's id: names it even when two share a name." }),
  name: Schema.String.annotate({
    description: 'The business name the person reads: its display name, else its name.',
  }),
  folder: Schema.String.annotate({
    description: "The last part of the app's folder, to tell two apps of one name apart.",
  }),
  reachable: Schema.Boolean.annotate({
    description:
      'false when its folder was moved or deleted: opening it in Sovrium finds it again.',
  }),
})

export type ListedApp = Schema.Schema.Type<typeof ListedAppSchema>

/** What `sovrium_apps` answers. */
/** @public */
export const SovriumAppsAnswerSchema = Schema.Struct({
  apps: Schema.Array(ListedAppSchema),
  summary: Schema.optionalKey(
    Schema.String.annotate({ description: 'Present when the list of apps could not be read.' })
  ),
})

export type SovriumAppsAnswer = Schema.Schema.Type<typeof SovriumAppsAnswerSchema>

/** How a call's `app` argument resolved: one app, or a refusal the model reads. */
export type AppChoice =
  | { readonly kind: 'chosen'; readonly app: ListedApp }
  | {
      readonly kind: 'refused'
      readonly reason: Extract<
        RefusalReason,
        'ambiguous-name' | 'unknown-name' | 'missing-prerequisite'
      >
      readonly summary: string
      readonly suggestions?: ReadonlyArray<string>
    }

const comparable = (name: string): string => name.normalize('NFC').trim().toLowerCase()

const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length

/**
 * `names` joined for a summary, cut with "and N more" so the whole summary
 * stays within its byte budget whatever the number of apps.
 */
const joinWithin = (names: ReadonlyArray<string>, room: number): string => {
  const joined = (count: number): string => {
    const rest = names.length - count
    if (rest === 0) return names.join(', ')
    if (count === 0) return `${String(rest)} apps`
    return `${names.slice(0, count).join(', ')}, and ${String(rest)} more`
  }
  const count =
    names.map((_, index) => names.length - index).find((n) => utf8Bytes(joined(n)) <= room) ?? 0
  return joined(count)
}

/** A summary built from `head`, the names, and `tail`, within the summary's budget. */
const summaryNaming = (head: string, names: ReadonlyArray<string>, tail: string): string =>
  `${head}${joinWithin(names, SUMMARY_MAX_BYTES - utf8Bytes(head) - utf8Bytes(tail))}${tail}`

/**
 * What a model may name each app by in a suggestion: its business name, or its
 * id when another listed app shares that name.
 */
const suggestionsFor = (apps: ReadonlyArray<ListedApp>): ReadonlyArray<string> =>
  apps
    .map((app) =>
      apps.filter((other) => comparable(other.name) === comparable(app.name)).length > 1
        ? app.id
        : app.name
    )
    .slice(0, SUGGESTIONS_MAX)

const refuse = (
  reason: Extract<RefusalReason, 'ambiguous-name' | 'unknown-name' | 'missing-prerequisite'>,
  summary: string,
  suggestions?: ReadonlyArray<string>
): AppChoice => ({
  kind: 'refused',
  reason,
  summary,
  ...(suggestions === undefined || suggestions.length === 0 ? {} : { suggestions }),
})

const NO_APP =
  'No app can be reached: the list of your apps is empty or could not be read, so nothing was changed. Open Sovrium, then ask again.'

/** One app, chosen; refused as moved or deleted when its folder is gone. */
const reach = (app: ListedApp): AppChoice =>
  app.reachable
    ? { kind: 'chosen', app }
    : refuse(
        'missing-prerequisite',
        `${app.name} was moved or deleted: its folder is no longer where Sovrium last saw it, so nothing was changed. Opening the app in Sovrium finds it again.`
      )

/** Several apps share the name asked for: the ids tell them apart, by folder. */
const ambiguousName = (sharing: ReadonlyArray<ListedApp>): AppChoice =>
  refuse(
    'ambiguous-name',
    summaryNaming(
      `${sharing[0]?.name ?? 'That name'} is the name of ${String(sharing.length)} apps: `,
      sharing.map((app) => `${app.id} (folder ${app.folder})`),
      '. Name the one you mean by its id; nothing was changed.'
    ),
    sharing.map((app) => app.id).slice(0, SUGGESTIONS_MAX)
  )

/** No app named: the only one, or the question naming every app. */
const noneNamed = (apps: ReadonlyArray<ListedApp>): AppChoice => {
  const [only] = apps
  if (apps.length === 1 && only !== undefined) return reach(only)
  return refuse(
    'ambiguous-name',
    summaryNaming(
      'Which app? Several are in your apps: ',
      apps.map((app) => app.name),
      '. Name one of them; nothing was changed.'
    ),
    suggestionsFor(apps)
  )
}

/**
 * An app the list does not hold. With one app listed the answer names it and
 * says the next call leaves `app` out: never guessed, since the person may have
 * removed the app they named, and the change must not land in another.
 */
const notListed = (apps: ReadonlyArray<ListedApp>): AppChoice => {
  const [only] = apps
  if (apps.length === 1 && only !== undefined)
    return refuse(
      'unknown-name',
      summaryNaming(
        'That app is not in your apps, so nothing was changed. The one app here is ',
        [only.name],
        ': to change it, call again without app.'
      ),
      suggestionsFor(apps)
    )
  return refuse(
    'unknown-name',
    summaryNaming(
      'That app is not in your apps, so nothing was changed. Your apps: ',
      apps.map((app) => app.name),
      '. Name one of them, or open the app in Sovrium first.'
    ),
    suggestionsFor(apps)
  )
}

/**
 * Choose the app a call names, among the listed ones.
 *
 * - none named (nothing, `null` or blank text): the only app, or
 *   `ambiguous-name` naming every app;
 * - an `id`, exactly: that app;
 * - a business name in any letter case: that app, or `ambiguous-name` with the
 *   ids when two apps share it;
 * - anything else, a path included: `unknown-name`, suggesting listed apps only.
 *
 * A chosen app whose folder is gone is refused as `missing-prerequisite`.
 */
export const chooseApp = (
  apps: ReadonlyArray<ListedApp>,
  requested: string | null | undefined
): AppChoice => {
  if (apps.length === 0) return refuse('missing-prerequisite', NO_APP)
  const asked = requested?.trim() ?? ''
  if (asked === '') return noneNamed(apps)
  const byId = apps.find((app) => app.id === asked)
  if (byId !== undefined) return reach(byId)
  const byName = apps.filter((app) => comparable(app.name) === comparable(asked))
  const [named] = byName
  if (byName.length === 1 && named !== undefined) return reach(named)
  if (byName.length > 1) return ambiguousName(byName)
  return notListed(apps)
}

/**
 * The app one window is for, by its `id` alone: a window reaches that app and
 * no other, so nothing a call says chooses another. An `id` the list no longer
 * holds, or an app whose folder is gone, is refused as `missing-prerequisite`.
 */
export const chooseWindowApp = (apps: ReadonlyArray<ListedApp>, id: string): AppChoice => {
  if (apps.length === 0) return refuse('missing-prerequisite', NO_APP)
  const app = apps.find((candidate) => candidate.id === id)
  if (app === undefined)
    return refuse(
      'missing-prerequisite',
      'The app this window is for is no longer in your apps, so nothing was changed. Open it again in Sovrium, then ask again.'
    )
  return reach(app)
}
