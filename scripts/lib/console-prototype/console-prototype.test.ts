/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildBoard, pageOfBoard, type BoardContext } from './board'
import { contextsOf, holds, visible } from './gates'
import {
  decode,
  esc,
  find,
  getAttr,
  ownBox,
  parse,
  serialize,
  setAttr,
  unstampedClone,
  type El,
} from './html'
import { logic } from './logic'
import { matchRoute } from './routes'
import { emptyRecordOf, sampleValue } from './samples'
import { roundTrips, unresolvedHoles } from './smoke'
import { fillPlaceholders, pageHeaderOf } from './states'

/** A minimal non-shell board, shaped the way the page export writes one. */
const BOARD = [
  '<!doctype html><html><head><link rel="stylesheet" href="../pages.css"></head><body>',
  '<x-dc><div data-sovrium-page="dashboard-login" data-sovrium-export="{}">',
  '<div data-sovrium-id="dashboard-login:/components/0" data-kit="container" style="padding:1rem">',
  '<a href="#" data-sovrium-href="/forgot-password" data-sovrium-page="dashboard-forgot-password">Forgot your password?</a>',
  '<p data-kit="text" data-sovrium-id="dashboard-login:/components/0/children/1">Session ended</p>',
  '<p data-kit="text" data-sovrium-id="dashboard-login:/components/0/children/2">[label]</p>',
  '</div></div></x-dc>',
  `<script type="text/x-dc" data-dc-script data-props='{"$preview":{"w":1}}'></script>`,
  '</body></html>',
].join('')

const context = (): BoardContext => ({
  boardOfPage: new Map([
    ['dashboard-login', 'dashboard-login/DashboardLogin.dc.html'],
    ['dashboard-forgot-password', 'dashboard-forgot-password/DashboardForgotPassword.dc.html'],
  ]),
  strings: {},

  command: { props: null },
  nodeMap: new Map([
    [
      'dashboard-login',
      [
        {
          id: 'dashboard-login:/components/0/children/1',
          visibility: { query: { name: 'next', eq: 'set' } },
        },
      ],
    ],
  ]),
  queries: new Map([['dashboard-login', { next: 'none' }]]),
})

describe('the HTML tree', () => {
  test('re-emits machine-written markup byte for byte', () => {
    expect(roundTrips(BOARD)).toBe(true)
    expect(roundTrips('<p a="1" b=\'x"y\'>t<br><img src="x"/></p><!-- c -->')).toBe(true)
  })

  test('re-emits only the open tag it changed', () => {
    const root = parse('<div class="a"><span data-x="1">t</span></div>')
    setAttr(find(root, (e) => e.tag === 'span') as El, 'data-y', '2')
    expect(serialize(root)).toBe('<div class="a"><span data-x="1" data-y="2">t</span></div>')
  })

  test('an unstamped clone drops every page stamp and keeps the rest', () => {
    const el = parse('<div data-kit="card" data-sovrium-id="p:/c/0" id="x" class="k">t</div>')
      .children[0] as El
    expect(serialize(unstampedClone(el))).toBe('<div class="k">t</div>')
  })

  test('a state attribute on a bare element goes on a display: contents box around it', () => {
    // Marked in place, an attribute-less element would carry nothing but
    // `data-proto-*`, and the import would read it as prototype markup: removed.
    const root = parse('<div class="a"><span>t</span><p class="k">u</p></div>')
    setAttr(ownBox(find(root, (e) => e.tag === 'span') as El), 'data-proto-show', '{{vis.g0}}')
    setAttr(ownBox(find(root, (e) => e.tag === 'p') as El), 'data-proto-show', '{{vis.g1}}')
    expect(serialize(root)).toBe(
      '<div class="a"><span data-proto-box data-proto-show="{{vis.g0}}"><span>t</span></span><p class="k" data-proto-show="{{vis.g1}}">u</p></div>'
    )
  })

  test('decode and esc are inverses over the attribute alphabet', () => {
    expect(decode(esc('a & "b" <c>'))).toBe('a & "b" <c>')
  })
})

describe('routes', () => {
  test('match exact paths, parameters and a trailing rest segment', () => {
    expect(matchRoute('/')).toBe('dashboard-overview')
    expect(matchRoute('/users/a@b.c?tab=1')).toBe('dashboard-data-user-account')
    expect(matchRoute('/templates/crm/pages/home')).toBe('dashboard-data-template-preview')
    expect(matchRoute('/nowhere/at/all')).toBeUndefined()
  })
})

describe('a built board', () => {
  test('keeps every stamped node, links to sibling boards and ships logic every hole resolves', () => {
    const built = buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', BOARD)
    const root = parse(built.html)
    const stamped = find(
      root,
      (e) => getAttr(e, 'data-sovrium-id') === 'dashboard-login:/components/0'
    )
    expect(stamped && getAttr(stamped, 'style')).toBe('padding:1rem')
    expect(built.html).toContain(
      'href="../dashboard-forgot-password/DashboardForgotPassword.dc.html"'
    )
    expect(built.html).toContain('href="../proto.css"')
    expect(built.notes).toEqual([])
    expect(unresolvedHoles(built.html)).toEqual([])
  })

  test('a gated node shows only in the states its rule holds in', () => {
    const built = buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', BOARD)
    expect(built.cfg.gates).toEqual([{ id: 'g0', show: [] }])
    expect(built.html).toContain('data-proto-show="{{vis.g0}}"')
  })

  test('a bound placeholder is filled where the import never reads it back', () => {
    const built = buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', BOARD)
    expect(built.html).not.toContain('>[label]<')
    expect(built.html).toContain('>Session ended<')
  })

  test('the smoke check reports a hole the logic does not answer', () => {
    const built = buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', BOARD)
    const broken = built.html.replace('<x-dc>', '<x-dc><span>{{nope.missing}}</span>')
    expect(unresolvedHoles(broken)).toContain('Loaded/admin: nope.missing')
    expect(unresolvedHoles('<p>no logic</p>')).toEqual(['the board ships no data-dc-script logic'])
  })

  test('a board whose first component is not drawn is built around the first one that is', () => {
    // A query-gated page exports only the variant its default query shows.
    const board = BOARD.replaceAll('dashboard-login:/components/0', 'dashboard-login:/components/1')
    const built = buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', board)
    expect(unresolvedHoles(built.html)).toEqual([])
    expect(() =>
      buildBoard(
        context(),
        'dashboard-login/DashboardLogin.dc.html',
        board.replaceAll('data-sovrium-id=', 'data-other-id=')
      )
    ).toThrow('no top-level component is drawn')
  })

  test('the board path names its page', () => {
    expect(pageOfBoard('dashboard-login/DashboardLogin.dc.html')).toBe('dashboard-login')
  })

  test('the emitted logic is one classic-JS class over its config', () => {
    const source = logic(buildBoard(context(), 'dashboard-login/DashboardLogin.dc.html', BOARD).cfg)
    expect(source).toContain('class Component extends DCLogic')
    expect(source).not.toMatch(/^\s*import /m)
  })
})

describe('visibility rules', () => {
  test('the condition vocabulary', () => {
    expect(holds(3, { gt: 0 })).toBe(true)
    expect(holds([], { isEmpty: true })).toBe(true)
    expect(holds('a.docx', { contains: '.docx' })).toBe(true)
    expect(holds('html', { in: ['html', 'svg'] })).toBe(true)
    expect(holds('db', { eq: 'config' })).toBe(false)
  })

  test('a rule is judged per state and role', () => {
    const contexts = contextsOf('dashboard-overview', {})
    const rule = { record: { field: 'attentionItems', eq: 0 } }
    expect(visible(rule, contexts.get('loaded|admin') as never)).toBe(false)
    expect(visible(rule, contexts.get('empty|admin') as never)).toBe(true)
    const write = { capability: 'edit-operations' }
    expect(visible(write, contexts.get('loaded|admin') as never)).toBe(true)
    expect(visible(write, contexts.get('loaded|readonly') as never)).toBe(false)
    const off = { unlessDeclares: 'analytics' }
    expect(visible(off, contexts.get('undeclared|admin') as never)).toBe(true)
  })
})

describe('sample data', () => {
  test('is deterministic and typed by field name', () => {
    expect(sampleValue('email', 1)).toBe(sampleValue('email', 1))
    expect(sampleValue('email')).toContain('@acme.example')
    expect(sampleValue('status')).toBe('succeeded')
    expect(sampleValue('automationLabel', 0, 'dashboard-data-automation-run')).toBe(
      'Nightly invoice sync'
    )
  })

  test('an empty record zeroes counts and lists', () => {
    expect(emptyRecordOf({ n: 3, l: [1], s: 'x' })).toEqual({ n: 0, l: [], s: 'x' })
  })

  test('placeholders fill, a fallback chain keeps its first value, an env name stays', () => {
    expect(fillPlaceholders('[title]|[slug]', 'dashboard-data-link-detail')).toBe('Spring sale')
    expect(
      fillPlaceholders('sovrium render [record].path', 'dashboard-data-template-preview')
    ).toBe('sovrium render emails/welcome.html')
    expect(fillPlaceholders('[SOVRIUM_SESSION]', 'x')).toBe('[SOVRIUM_SESSION]')
  })

  test('the page header is the header holding the h1', () => {
    const content = parse('<div><header><h1>T</h1><p>d</p></header><div>data</div></div>')
      .children[0] as El
    expect(pageHeaderOf(content)?.tag).toBe('header')
  })
})
