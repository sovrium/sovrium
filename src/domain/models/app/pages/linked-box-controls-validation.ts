/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * What counts as a control inside a card or an item that leads somewhere, and
 * the warning an untitled one holding controls earns.
 *
 * A clickable card or item holding a control of its own cannot be one link (a
 * link never holds a link or a control): it is linked by its title, and each
 * control keeps its own click, focus and typing. A control is anything a reader
 * works with directly or whose content the server cannot vouch for: buttons,
 * links, every form control, `video` and `audio` (a reader may start them,
 * whatever `controls` says), `iframe` (another page), `customHTML` (its markup
 * may hold links), every component the browser mounts on its own, and any child
 * with a click of its own.
 *
 * The rule is written the other way round, so a new component type counts as a
 * control until it is listed here: only a purely visual child is not one, and a
 * container is not one itself but is looked into.
 */

/** Children that only show something: never a control. */
const VISUAL_TYPES: ReadonlySet<string> = new Set([
  'avatar',
  'badge',
  'description-list',
  'icon',
  'image',
  'kbd',
  'marker',
  'matrix',
  'progress',
  'qr-code',
  'separator',
  'skeleton',
  'spacer',
  'spinner',
  'swatch',
  'text',
])

/** Children that only hold others: a control only through what they hold. */
const CONTAINER_TYPES: ReadonlySet<string> = new Set([
  'aspect-ratio',
  'bubble',
  'card',
  'container',
  'empty',
  'flex',
  'grid',
  'item',
  'li',
  'list',
  'message',
])

/** One key of a config object read loosely: `undefined` when the value holds none. */
const fieldOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

/** Is this child, or anything it holds, something a reader works with directly? */
const isControl = (child: unknown): boolean => {
  if (!isRecord(child)) return false
  if (fieldOf(fieldOf(child, 'interactions'), 'click') !== undefined) return true
  const { type } = child
  if (type === 'alert' && fieldOf(child['props'], 'dismissible') === true) return true
  if (typeof type === 'string' && VISUAL_TYPES.has(type)) return false
  if (typeof type !== 'string' || type === 'alert' || CONTAINER_TYPES.has(type))
    return holdsControls(child)
  return true
}

/**
 * Does a card or an item hold a control of its own anywhere among its children?
 * Then it is linked by its title, never wrapped whole in one link.
 */
export const holdsControls = (component: unknown): boolean => {
  const children = fieldOf(component, 'children')
  return Array.isArray(children) && children.some(isControl)
}

/** Does this card or item lead somewhere when clicked? */
const leadsSomewhere = (component: Readonly<Record<string, unknown>>): boolean => {
  const click = fieldOf(component['interactions'], 'click')
  const address = fieldOf(click, 'navigate') ?? fieldOf(click, 'openUrl')
  if (typeof address === 'string' && address !== '') return true
  return component['type'] === 'item' && fieldOf(component['action'], 'type') === 'navigate'
}

/** One warning: where the card or item sits, and what to write. */
export interface UntitledLinkedBoxWarning {
  readonly path: string
  readonly message: string
}

/** Is this an untitled card or item that leads somewhere and holds controls? */
const isUntitledLinkedBox = (value: Readonly<Record<string, unknown>>): boolean =>
  (value['type'] === 'card' || value['type'] === 'item') &&
  (typeof value['title'] !== 'string' || value['title'].trim() === '') &&
  leadsSomewhere(value) &&
  holdsControls(value)

const warningAt = (path: string, where: string, type: string): UntitledLinkedBoxWarning => ({
  path,
  message: `${path}: the ${type} ${where}leads somewhere and holds controls of its own, so it is linked by its title, and it has none: a click outside its controls opens it, but the keyboard cannot. Give it a title.`,
})

/** Every untitled linked card or item under `value`, which sits at `path`. */
const walk = (value: unknown, path: string, where: string): readonly UntitledLinkedBoxWarning[] => {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => walk(item, `${path}[${String(index)}]`, where))
  }
  if (!isRecord(value)) return []
  const own = isUntitledLinkedBox(value) ? [warningAt(path, where, String(value['type']))] : []
  const nested = Object.entries(value).flatMap(([key, child]) =>
    walk(child, `${path}.${key}`, where)
  )
  return [...own, ...nested]
}

/** Every untitled linked card or item on one page, named by the page. */
const pageWarnings = (page: unknown, index: number): readonly UntitledLinkedBoxWarning[] => {
  const name = fieldOf(page, 'name')
  const where = typeof name === 'string' && name !== '' ? `on page "${name}" ` : ''
  return walk(page, `pages[${String(index)}]`, where)
}

/**
 * Every card or item of a raw config that leads somewhere, holds controls of
 * its own and has no title, on its pages and in its `components` templates.
 *
 * A warning, not a refusal: such a card keeps working for a pointer and its
 * controls stay reachable; only the keyboard cannot open it.
 *
 * @param config - The config as parsed, before it is decoded
 * @returns One warning per such card or item, in declaration order
 */
export const collectUntitledLinkedBoxWarnings = (
  config: unknown
): readonly UntitledLinkedBoxWarning[] => {
  if (!isRecord(config)) return []
  const pages = Array.isArray(config['pages']) ? config['pages'] : []
  return [
    ...pages.flatMap((page, index) => pageWarnings(page, index)),
    ...walk(config['components'], 'components', ''),
  ]
}
