/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What goes with a detail taken out of the app, and what keeps it there: it
 * leaves the pages, forms and automations that only list or fill it, and stays
 * while something is worked out or decided from it, which is then named.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { valueAt, type Pointer } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { withoutEntries } from '@/domain/kernel/config-parsing/yaml-without-entries'
import { humanize } from './edit-operation-app-words-service'
import { detailUsesIn, type DetailName } from './edit-operation-detail-uses-service'
import { callWords, NOTHING, type Detail } from './edit-operation-detail-words-service'
import { listWords, refuse, type EditPlan } from './edit-operation-plan-service'
import type { AppParts } from './edit-operation-app-parts-service'

/** The steps to a detail's own definition: in `tables`, or in the file that is that kind of thing. */
const definitionIn = (doc: unknown, { table, field }: DetailName): Pointer | undefined => {
  if (!isRecord(doc)) return undefined
  const named = (list: unknown, name: string): number =>
    arrayOf(list).findIndex((item) => isRecord(item) && item['name'] === name)
  const at = named(doc['tables'], table)
  const own = doc['tables'] === undefined && doc['name'] === table ? doc : undefined
  const holder = own ?? arrayOf(doc['tables'])[at]
  const index = isRecord(holder) ? named(holder['fields'], field) : -1
  if (index === -1) return undefined
  return own === undefined ? ['tables', at, 'fields', index] : ['fields', index]
}

/**
 * Take one field out of a table, with every entry that only lists or fills it:
 * its rule among the table's field permissions, the columns, lines and
 * questions showing it, the value an action writes in it.
 */
export const removeField = (text: string, table: string, field: string): string | undefined =>
  withoutEntries(text, (doc) => {
    const own = definitionIn(doc, { table, field })
    return own === undefined ? undefined : [own, ...detailUsesIn(doc, { table, field }).listed]
  })

/** The app as one document, the parts kept in other files included. */
const wholeApp = ({ input }: Detail): Readonly<Record<string, unknown>> => {
  const { text, parts } = input
  const doc = readYaml(text)
  const root = isRecord(doc) ? doc : {}
  const written = arrayOf(root['tables']).filter(isRecord)
  return {
    ...root,
    tables: parts.entities.map((entity) => ({
      ...written.find((table) => table['name'] === entity.name),
      name: entity.name,
      fields: entity.fields.map(({ raw }) => raw),
      permissions: entity.permissions,
    })),
    pages: parts.pages.map(({ raw }) => raw),
    forms: parts.forms.map(({ raw }) => raw),
    automations: parts.automations.map(({ raw }) => raw),
  }
}

/** A part of the app that names the detail, and the call that takes it out first when there is one. */
interface NamingPart {
  readonly words: string
  readonly removal?: Readonly<Record<string, unknown>>
}

/** The app, as its parts and as one document, their lists in the same order. */
interface Naming {
  readonly parts: AppParts
  readonly doc: unknown
}

/** What of a kind of thing names the detail: one of its own details, or a rule or a list of it. */
const partOfEntity = (
  { parts, doc }: Naming,
  [, at, key, index]: Pointer
): NamingPart | undefined => {
  const entity = parts.entities[Number(at)]
  if (entity === undefined) return undefined
  const field = key === 'fields' ? entity.fields[Number(index)] : undefined
  if (field !== undefined)
    return {
      words: `${field.display} of ${entity.display}`,
      removal: { thing: field.display, in: entity.display },
    }
  if (key !== 'views') return { words: `A rule of ${entity.display}` }
  const name = valueAt(doc, ['tables', at ?? 0, 'views', index ?? 0, 'name'])
  const isWorded = typeof name === 'string' && !name.startsWith('$')
  return {
    words: isWorded ? `The list ${name} of ${entity.display}` : `A list of ${entity.display}`,
  }
}

/** The part a place belongs to, in the words of the app. */
const partAt = (naming: Naming, place: Pointer): NamingPart => {
  const { parts } = naming
  const [root, at] = place
  const page = root === 'pages' ? parts.pages[Number(at)] : undefined
  if (page !== undefined)
    return { words: `The page ${page.display}`, removal: { thing: page.path } }
  const form = root === 'forms' ? parts.forms[Number(at)] : undefined
  if (form !== undefined) return { words: `The form ${form.display}` }
  const automation = root === 'automations' ? parts.automations[Number(at)] : undefined
  if (automation !== undefined) {
    const name = humanize(automation.name)
    return { words: `The automation ${name}`, removal: { thing: name } }
  }
  return (
    (root === 'tables' ? partOfEntity(naming, place) : undefined) ?? {
      words: 'Another part of the app',
    }
  )
}

/** The refusal to remove a detail something else needs, naming that; `undefined` when nothing does. */
export const refuseNeeded = (detail: Detail): EditPlan | undefined => {
  const { input, entity, field } = detail
  const doc = wholeApp(detail)
  const { needed } = detailUsesIn(doc, { table: entity.name, field: field.name })
  const [first] = needed
  if (first === undefined) return undefined
  const { words, removal } = partAt({ parts: input.parts, doc }, first)
  const next =
    removal === undefined
      ? `${field.display} stays as long as it does.`
      : `Keep ${field.display}, or remove that first: ${callWords(removal)}, then call again.`
  return refuse(
    'missing-prerequisite',
    `${words} needs ${field.display} of ${entity.display}. ${next} ${NOTHING}`
  )
}

/** ", which also leaves the page Orders and the form Order a print": empty when nothing lists it. */
export const leavingWords = (detail: Detail): string => {
  const { input, entity, field } = detail
  const doc = wholeApp(detail)
  const { listed } = detailUsesIn(doc, { table: entity.name, field: field.name })
  const named = listed.flatMap((place) =>
    place[0] === 'tables'
      ? []
      : [partAt({ parts: input.parts, doc }, place).words.replace(/^The /, 'the ')]
  )
  return named.length === 0 ? '' : ` It also leaves ${listWords([...new Set(named)])}.`
}
