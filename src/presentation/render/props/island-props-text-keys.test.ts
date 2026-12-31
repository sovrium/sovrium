/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AST_TAG,
  astOf,
  isTag,
  objectFields,
  type SchemaNode,
} from '@/domain/kernel/config-parsing/schema-ast'
import { ComponentSchema } from '@/domain/models/app/pages/components'
import { componentForServedFields } from './component-for-served-fields'
import { COMPARED_VALUE_KEYS, STRUCTURAL_KEYS } from './island-props-reader-keys'
import { AUTHOR_TEXT_KEYS, AUTHOR_TEXT_MAP_KEYS } from './island-props-text-keys'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

/**
 * The keys of a component whose free text is no sentence, title or label of the
 * author's, read one by one: `key`, or `key.*` for the entries of a map.
 */
const HOLDS_NO_WORDS: ReadonlySet<string> = new Set([
  // A field of the table, or of a row of what it reads.
  'allDayField',
  'altField',
  'authorField',
  'colorField',
  'countField',
  'dateField',
  'dayField',
  'displayField',
  'edgesKey',
  'endDateField',
  'field',
  'fields',
  'flagField',
  'fromField',
  'groupBy',
  'groupField',
  'iconField',
  'idField',
  'idKey',
  'kindField',
  'labelField',
  'labelKey',
  'locationField',
  'nameKey',
  'nodesKey',
  'opsField',
  'parentField',
  'preserveFields',
  'recordKey',
  'redirectKey',
  'rowColorField',
  'rowsKey',
  'searchFields',
  'secondaryField',
  'sortBy',
  'stateField',
  'toField',
  'totalKey',
  'user',
  'userField',
  'users',
  'valueField',
  'valueKey',
  'valuePath',
  'valueTemplate',
  // How a part looks, or how big it is.
  '2xl',
  'asideWidth',
  'aspectRatio',
  'background',
  'backgroundColor',
  'borderColor',
  'className',
  'color',
  'contrastAgainst',
  'dark',
  'delay',
  'duration',
  'easing',
  'foreground',
  'height',
  'lg',
  'light',
  'marqueeGap',
  'md',
  'mobile',
  'ratio',
  'scrollAreaHeight',
  'shadow',
  'skeletonHeight',
  'skeletonWidth',
  'sm',
  'stagger',
  'token',
  'transform',
  'triggerClassName',
  'xl',
  // Where something is, or what kind of file.
  'accept',
  'actionUrl',
  'allowOrigins',
  'bucket',
  'callbackPath',
  'coverImage',
  'endpoint',
  'filename',
  'fullPage',
  'href',
  'hrefTemplate',
  'htmlSrc',
  'image',
  'imageBucket',
  'inlineSvg',
  'language',
  'link',
  'navigate',
  'openUrl',
  'path',
  'redirect',
  'rel',
  'scrollTo',
  'section',
  'src',
  'url',
  // A date, a time or a format.
  'after',
  'before',
  'currency',
  'dateFormat',
  'dates',
  'defaultValue',
  'maxDate',
  'maxTime',
  'minDate',
  'minTime',
  'time',
  'timestamp',
  // A value compared, chosen or stored.
  'equals',
  'gt',
  'gte',
  'lt',
  'lte',
  'option',
  'options',
  'record',
  'recordId',
  'state',
  'value',
  // Maps of classes, parameters, props or colours.
  'active.*',
  'activeProps.*',
  'checked.*',
  'childrenProps.*',
  'columnWidths.*',
  'current.*',
  'disabled.*',
  'focus.*',
  'focusVisible.*',
  'headers.*',
  'hover.*',
  'invalid.*',
  'itemProps.*',
  'open.*',
  'options.*',
  'params.*',
  'parts.*',
  'prefill.*',
  'props.*',
  'query.*',
  'selected.*',
  'sourceHrefs.*',
  'stateMap.*',
  'variants.*.*',
  'vars.*',
  // The name or the id of something the app declares.
  '$ref',
  'actions',
  'agent',
  'appendTo',
  'autocomplete',
  'connection',
  'defaultOpen',
  'defaultTab',
  'draftParam',
  'emptyIcon',
  'fieldType',
  'for',
  'form',
  'formRef',
  'from',
  'group',
  'key',
  'keys',
  'kinds',
  'mine',
  'modal',
  'name',
  'param',
  'params',
  'part',
  'provider',
  'purpose',
  'radioGroup',
  'readModel',
  'roles',
  'stack',
  'submitForm',
  'systemSource',
  'tableSlug',
  'tables',
  'template',
  'to',
  'toggleElement',
  'unlinked',
  'uploadAction',
  'view',
])

/** The keys the engine writes an author's words under, which no component declares. */
const ENGINE_TEXT_KEYS = ['publishes']

/** A node of the schema, and the key its value sits under. */
type Held = readonly [key: string, node: SchemaNode]

const heldBy = ([key, node]: Held): readonly Held[] => {
  const { indexSignatures = [] } = node as {
    readonly indexSignatures?: readonly { readonly type: SchemaNode }[]
  }
  const deferred = isTag(node, AST_TAG.suspend) ? [node.thunk?.() as SchemaNode] : []
  return [
    ...objectFields(node).map(({ name, type }) => [String(name), type] as const),
    ...indexSignatures.map(({ type }) => [`${key}.*`, type] as const),
    ...[...(node.types ?? []), ...(node.elements ?? []), ...(node.rest ?? []), ...deferred].map(
      (within) => [key, within] as const
    ),
  ]
}

/** Every key a component of any type holds free text under, at any depth. */
const freeTextKeys = (): ReadonlySet<string> => {
  const seen = new Map<SchemaNode, Set<string>>()
  const isNew = ([key, node]: Held): boolean => {
    const under = seen.get(node) ?? new Set()
    if (under.has(key)) return false
    seen.set(node, under.add(key))
    return true
  }
  const reach = (level: readonly Held[], found: readonly string[]): readonly string[] => {
    const fresh = level.filter(isNew)
    if (fresh.length === 0) return found
    const texts = fresh.flatMap(([key, node]) =>
      isTag(node, AST_TAG.string) || node._tag === 'TemplateLiteral' ? [key] : []
    )
    return reach(fresh.flatMap(heldBy), [...found, ...texts])
  }
  return new Set(reach([['', astOf(ComponentSchema)!]], []))
}

const holdsWords = (key: string): boolean =>
  key.endsWith('.*') ? AUTHOR_TEXT_MAP_KEYS.has(key.slice(0, -2)) : AUTHOR_TEXT_KEYS.has(key)

const isKnown = (key: string): boolean =>
  holdsWords(key) ||
  STRUCTURAL_KEYS.has(key) ||
  COMPARED_VALUE_KEYS.has(key) ||
  HOLDS_NO_WORDS.has(key)

const staff = {
  id: 1,
  name: 'staff',
  fields: [
    { id: 1, name: 'full_name', type: 'single-line-text' },
    { id: 2, name: 'birthday', type: 'date' },
  ],
} as unknown as Tables[number]

/** A part of a card read through a view that leaves `birthday` out, as its reader is served it. */
const partServed = (part: object): unknown => {
  const card = { type: 'gallery', galleryCard: { children: [part] } }
  const component = { ...card, dataSource: { table: 'staff', view: 'names' } }
  const built = componentForServedFields(component as unknown as Component, staff, ['full_name'])
  const { galleryCard } = built as unknown as typeof card
  return galleryCard.children[0]
}

describe('the keys an author writes words under', () => {
  const declared = freeTextKeys()

  test('every key a component holds free text under is one of them, or read here as none', () => {
    expect(declared.size).toBeGreaterThan(250)
    // A key listed below holds free text nobody read yet: add it to `AUTHOR_TEXT_KEYS`
    // when it is a sentence, a title or a label, to `HOLDS_NO_WORDS` otherwise.
    expect([...declared].filter((key) => !isKnown(key))).toEqual([])
  })

  test('no key is listed twice, and none that no component declares', () => {
    expect([...HOLDS_NO_WORDS].filter((key) => holdsWords(key) || !declared.has(key))).toEqual([])
    const listed = [...AUTHOR_TEXT_KEYS, ...[...AUTHOR_TEXT_MAP_KEYS].map((key) => `${key}.*`)]
    expect(listed.filter((key) => !declared.has(key))).toEqual(ENGINE_TEXT_KEYS)
  })

  test('a word spelled like a field the view leaves out stays under each of them', () => {
    const cut = [...declared].filter(holdsWords).filter((key) => {
      const [name = '', isMap] = key.split('.')
      const part = { type: 'button', [name]: isMap === undefined ? 'birthday' : { a: 'birthday' } }
      return JSON.stringify(partServed(part)) !== JSON.stringify(part)
    })
    expect(cut).toEqual([])
    const counted = { type: 'tabs', countLabel: { one: 'birthday', other: 'birthday' } }
    expect(partServed(counted)).toEqual(counted)
    const answers = { onSuccess: { message: 'birthday', toast: { message: 'birthday' } } }
    const press = { type: 'button', action: { type: 'crud', operation: 'delete', ...answers } }
    expect(partServed(press)).toEqual(press)
  })
})
