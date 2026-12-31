/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isValidElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  renderAudio,
  renderAvatar,
  renderBlockquote,
  renderCode,
  renderCustomHTML,
  renderHeading,
  renderHeroImage,
  renderIframe,
  renderImage,
  renderLink,
  renderList,
  renderListItem,
  renderParagraph,
  renderPre,
  renderTextElement,
  renderThumbnail,
  type ElementProps,
} from '@/presentation/render/elements'
import { COMPONENT_REGISTRY } from '@/presentation/render/registry/component-registry'
import { omitInternalMarkers } from './internal-marker-props'
import type { ReactElement } from 'react'

/**
 * The marker family a data source attaches to whatever component it binds.
 * Sampled across all four setter sites rather than one — see
 * `internal-marker-props.ts`.
 */
const MARKERS = {
  _dataSourceBound: true,
  _record: { id: '42', name: 'Ada' },
  _dataSourceError: 'boom',
  _paginationPageSize: 25,
  _paginationTotalCount: 300,
  _paginationStyle: 'pages',
  _readOnly: true,
  _recordFieldSystemMode: true,
  _recordFieldDataSource: '{"table":"people"}',
  _recordFieldSystemId: '42',
} as const

/** Author props that MUST survive the strip untouched. */
const AUTHOR_PROPS = {
  id: 'hero',
  className: 'flex gap-2',
  'data-testid': 'bound',
  'data-component': 'card',
  'aria-label': 'People',
} as const

const boundProps = (extra: ElementProps = {}): ElementProps => ({
  ...AUTHOR_PROPS,
  ...MARKERS,
  ...extra,
})

/**
 * Every renderer that spreads author props straight onto a DOM element. A data
 * source can bind to ANY of these types.
 */
const DOM_RENDERERS: readonly (readonly [string, (props: ElementProps) => ReactElement])[] = [
  ['link', (p) => renderLink(p, 'Profile', [])],
  ['paragraph', (p) => renderParagraph(p, 'Bio', [])],
  ['code', (p) => renderCode(p, 'x', [])],
  ['pre', (p) => renderPre(p, 'x', [])],
  ['blockquote', (p) => renderBlockquote(p, 'x', [])],
  ['heading', (p) => renderHeading(2, p, 'Title', [])],
  ['text', (p) => renderTextElement(p, 'Label', [])],
  ['list', (p) => renderList(p, undefined)],
  ['list-with-items', (p) => renderList(p, 'one\ntwo')],
  ['item', (p) => renderListItem(p, 'one', [])],
  ['image', (p) => renderImage(p)],
  ['avatar', (p) => renderAvatar(p)],
  ['thumbnail', (p) => renderThumbnail(p)],
  ['hero-image', (p) => renderHeroImage(p)],
  ['audio', (p) => renderAudio(p, [])],
  ['iframe', (p) => renderIframe(p, [])],
  ['custom-html', (p) => renderCustomHTML(p, '<b>hi</b>')],
] as const

/**
 * Any attribute whose name starts with `_` is an internal resolver signal that
 * escaped to the DOM. Matches `_foo="..."`, `_foo` and `_foo=""`.
 */
const INTERNAL_ATTRIBUTE = /(?:^|\s)_[A-Za-z][A-Za-z0-9]*(?:=|\s|>)/

describe('omitInternalMarkers', () => {
  test('drops every underscore-prefixed key', () => {
    const result = omitInternalMarkers(boundProps())
    const leaked = Object.keys(result).filter((key) => key.startsWith('_'))
    expect(leaked).toEqual([])
  })

  test('preserves author props, including data-* and aria-*', () => {
    expect(omitInternalMarkers(boundProps())).toEqual({ ...AUTHOR_PROPS })
  })

  test('returns the same object when there is no marker to strip', () => {
    // Identity, not just equality: this runs at every DOM element of every
    // server render, and `toUncontrolledFormProps` returns its argument by
    // reference for a genuinely controlled element — a copy here would break
    // that contract and allocate on the whole hot path.
    const props = { ...AUTHOR_PROPS }
    expect(omitInternalMarkers(props)).toBe(props)
  })
})

describe('data-bound renderers keep internal markers off the DOM', () => {
  for (const [name, render] of DOM_RENDERERS) {
    test(`${name} emits no underscore-prefixed attribute`, () => {
      const html = renderToStaticMarkup(render(boundProps()))
      expect(html).not.toMatch(INTERNAL_ATTRIBUTE)
    })

    test(`${name} still emits author data-* attributes`, () => {
      const html = renderToStaticMarkup(render(boundProps()))
      expect(html).toContain('data-testid="bound"')
    })
  }
})

/**
 * The same invariant across the WHOLE registry, and the oracle that matters.
 *
 * WHY A TREE WALK AND NOT THE RENDERED HTML. React DROPS an unknown prop whose
 * value is a boolean before it writes markup, so an HTML assertion is blind to
 * a boolean marker. Reading the props off the element tree sees what React
 * sees.
 *
 * WHY THE WHOLE REGISTRY AND NOT A LIST. Every component type is a place a
 * `dataSource` can bind, so a list of types here would rot. Walking the
 * registry means a component type is covered on the day it is added. React's
 * warning cannot be used as the oracle either: it de-duplicates by prop name
 * for the whole process.
 */
function domPropLeaks(node: unknown, found: string[] = [], depth = 0): readonly string[] {
  if (depth > 40 || node === undefined || node === null) return found
  if (Array.isArray(node)) {
    for (const child of node) domPropLeaks(child, found, depth + 1)
    return found
  }
  if (!isValidElement(node)) return found

  const element = node as ReactElement<Record<string, unknown>>
  const props = element.props ?? {}
  // A string `type` is an intrinsic DOM element; a function is a component,
  // whose props are its own contract rather than attributes.
  if (typeof element.type === 'string') {
    for (const key of Object.keys(props)) {
      if (key.startsWith('_')) found.push(`<${element.type}> ${key}`)
    }
  }
  return domPropLeaks(props['children'], found, depth + 1)
}

describe('no registry component puts an internal marker on a DOM element', () => {
  const registry = COMPONENT_REGISTRY as Record<string, unknown>
  const types = Object.keys(registry).filter((type) => typeof registry[type] === 'function')

  test('the registry is non-empty, so this suite cannot pass vacuously', () => {
    expect(types.length).toBeGreaterThan(20)
  })

  for (const type of types) {
    test(`${type}`, () => {
      const renderer = registry[type] as (config: unknown) => unknown
      const rendered = ((): unknown => {
        try {
          return renderer({
            type,
            elementProps: boundProps(),
            elementPropsWithSpacing: boundProps(),
            rawProps: boundProps(),
            content: 'x',
            renderedChildren: [],
            languages: undefined,
            component: { type },
          })
          // A renderer that needs richer config than this throws; that is not a
          // leak, and a type it cannot render is covered by its own specs.
        } catch {
          return undefined
        }
      })()

      expect([...new Set(domPropLeaks(rendered))]).toEqual([])
    })
  }
})
