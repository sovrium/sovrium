/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { withoutLinesTo } from './edit-operation-page-links-service'

const APP = `name: atelier
components:
  - name: frame
    type: container
    children:
      - type: sidebar
        groups:
          - label: Work
            items:
              - { label: $t:home, href: /home } # the first page
              - { label: $t:calls, href: '/calls?view=mine' }
      - { type: container, children: $children }
  - name: recent
    type: container
    children:
      - { type: button, action: { type: navigate, path: /calls } }
pages:
  - { name: home, path: /home, components: [{ component: frame, children: [{ component: recent }] }] }
  - name: deals
    path: /deals
    access: { require: [admin], redirectTo: /calls }
    components: [{ component: frame }]
  - { name: new-call, path: /calls/new, components: [{ component: frame }] }
  - { name: call, path: '/calls/:id', components: [{ component: frame }] }
forms:
  - { name: ask, title: Ask, endings: [{ url: '/calls?saved=$record.id' }] }
languages:
  default: en
  translations:
    en: { home: Home, calls: Calls }
    fr: { home: Accueil, calls: Appels }
`

const CALLS = `  - { name: calls, path: /calls, components: [{ component: frame }] }
`

const removing = (name: string, gone: string, left: string) => {
  const parts = readAppParts(Bun.YAML.parse(gone))
  const page = parts.pages.find((each) => each.name === name)
  return withoutLinesTo(left, page === undefined ? [] : [page], parts)
}

describe('withoutLinesTo', () => {
  const whole = APP.replace('forms:\n', `${CALLS}forms:\n`)

  test('takes the menu line and its words out, and touches no other line', () => {
    const left = removing('calls', whole, APP)
    expect(left?.text).toBe(
      APP.replace("              - { label: $t:calls, href: '/calls?view=mine' }\n", '')
        .replace(', calls: Calls', '')
        .replace(', calls: Appels', '')
    )
  })

  test('names the page wearing the button, and the form leading there when it is sent', () => {
    // A page that sends a visitor there, and the pages at /calls/new and /calls/:id, hold no link.
    expect(removing('calls', whole, APP)?.words).toBe(
      ' A button or a link on Home and Ask still leads there, and opens nothing now.'
    )
  })

  test('says nothing, and changes nothing, when nothing led to the page', () => {
    const app = APP.replace(
      "  - { name: call, path: '/calls/:id', components: [{ component: frame }] }\n",
      ''
    )
    expect(removing('call', APP, app)).toEqual({ text: app, words: '' })
  })
})
