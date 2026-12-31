/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractParamNames } from '@/domain/kernel/matching/route-matcher'
import { recordReferenceViolations } from './record-reference-validation'

/**
 * Every violation for one page, under the label the dispatcher passes.
 *
 * `declared` is derived from the page's own `path` exactly as
 * `collectPageBindingViolations` derives it, so a test page carrying `:id`
 * reaches the rule with the same set the real caller would hand it.
 */
const check = (page: Record<string, unknown>): readonly string[] =>
  recordReferenceViolations(
    page,
    new Set(extractParamNames(typeof page['path'] === 'string' ? page['path'] : '')),
    `Page "${String(page['name'] ?? 'page')}"`
  )

/** The first violation, or `''`. */
const violate = (page: Record<string, unknown>): string => check(page)[0] ?? ''

describe('$record references require a record-binding ancestor', () => {
  test('accepts a reference under a rows template over a system endpoint', () => {
    expect(
      check({
        name: 'kit',
        path: '/kit',
        components: [
          {
            type: 'list',
            dataSource: { system: { endpoint: '/api/admin/schema/component-types' } },
            children: [{ type: 'specimen', subject: { type: '$record.type' } }],
          },
        ],
      })
    ).toEqual([])
  })

  test('refuses one in a TYPED field, which no substitution pass reaches', () => {
    // The whole reason the rule reads string leaves rather than a key list:
    // `subject.type` is neither `props` nor `content` nor `children`, so a
    // reference there is invisible to `substituteRecordInComponent` and reaches
    // the browser as literal text.
    const violation = violate({
      name: 'kit',
      path: '/kit',
      components: [{ type: 'specimen', subject: { type: '$record.type' } }],
    })
    expect(violation).toContain('$record.type')
    expect(violation).toContain('no record-binding ancestor')
  })

  test('names the FIELD, so the author knows what went looking for a binding', () => {
    const violation = violate({
      name: 'swatches',
      path: '/swatches',
      components: [{ type: 'swatch', token: '$record.token' }],
    })
    expect(violation).toContain('$record.token')
    expect(violation).toContain('"swatch" component')
  })

  test('reads props and content as well as typed fields', () => {
    expect(
      violate({
        name: 'kit',
        path: '/kit',
        components: [{ type: 'text', content: 'Role: $record.name' }],
      })
    ).toContain('$record.name')
    expect(
      violate({
        name: 'kit',
        path: '/kit',
        components: [{ type: 'text', props: { 'data-testid': 'card-$record.name' } }],
      })
    ).toContain('$record.name')
  })

  test('reads the string elements of an array field', () => {
    expect(
      violate({
        name: 'kit',
        path: '/kit',
        components: [{ type: 'container', children: ['Role: $record.name'] }],
      })
    ).toContain('$record.name')
  })

  test('a page-level collection binds every component on the page', () => {
    // The over-reach this rule avoids: every slug-routed detail page is a
    // `collection` page, and its components are substituted against the routed
    // record. Reading only `page.dataSource` would refuse all of them.
    expect(
      check({
        name: 'post',
        path: '/blog/:slug',
        collection: { table: 'posts' },
        components: [{ type: 'text', content: '$record.title' }],
      })
    ).toEqual([])
  })

  test.each(['dataSource', 'contentDir'])(
    'a page-level %s binds every component on the page',
    (key) => {
      expect(
        check({
          name: 'post',
          path: '/blog/:slug',
          [key]: { table: 'posts', mode: 'single' },
          components: [{ type: 'text', content: '$record.title' }],
        })
      ).toEqual([])
    }
  )

  test('a component binds its OWN references, unlike visibility.record', () => {
    // The difference is real, not an inconsistency: `visibility.record` is
    // decided before a component's source resolves, while a `$record.` value is
    // substituted after. A data-table's per-row action URL is exactly this
    // shape and is interpolated by the island from the component's own binding.
    expect(
      check({
        name: 'kit',
        path: '/kit',
        components: [
          {
            type: 'specimen',
            dataSource: { system: { endpoint: '/api/admin/roles' } },
            subject: { type: '$record.name' },
          },
        ],
      })
    ).toEqual([])
  })

  test('a code block binds its own contentFrom template, which the schema requires to carry a $record reference', () => {
    // `contentFrom` is the second spelling of a rows binding a node declares on
    // itself: the fold substitutes `template` once per row on the
    // render path. It is bound MORE strictly than a `dataSource` template,
    // because `CodeContentFromSchema` separately refuses a template with no
    // `$record.` reference — so refusing it here would refuse every legal fold.
    expect(
      check({
        name: 'docs',
        path: '/docs',
        components: [
          {
            type: 'code',
            props: { language: 'http' },
            contentFrom: {
              endpoint: '/api/admin/instance',
              rowsKey: 'tables',
              template: 'GET /api/tables/$record.name/records',
            },
          },
        ],
      })
    ).toEqual([])
  })

  test('still refuses a $record reference on a code block with NO contentFrom', () => {
    // The positive control for the case above: it is the BINDING that admits
    // the reference, not the `code` type. Without one the literal reaches the
    // browser, which is the whole failure this family exists to refuse.
    expect(
      check({
        name: 'docs',
        path: '/docs',
        components: [{ type: 'code', props: { language: 'http' }, content: 'GET $record.name' }],
      })
    ).toHaveLength(1)
  })

  test('says nothing about a page that references no record at all', () => {
    expect(
      check({
        name: 'kit',
        path: '/kit',
        components: [{ type: 'specimen', subject: { type: 'button' } }],
      })
    ).toEqual([])
  })
})

/**
 * The fourth binding: `renderAutomationButton` resolves an automation action's
 * `inputData` against `{ ...routeParams, ..._record }`, so a route segment IS a
 * record source there and nowhere else. Each test below pins one edge of that
 * "nowhere else" — the exemption is only correct while it stays this narrow.
 */
/** The shipped shape: an Escalate button on a `/tickets/:id` detail route. */
const escalateButton = (inputData: Record<string, unknown>) => ({
  type: 'button',
  content: 'Escalate',
  action: { type: 'automation', name: 'escalate-ticket', inputData },
})

describe('a route param binds an automation button’s inputData', () => {
  test('accepts $record.id in inputData when the path declares :id', () => {
    expect(
      check({
        name: 'ticket-detail',
        path: '/tickets/:id',
        components: [escalateButton({ ticketId: '$record.id' })],
      })
    ).toEqual([])
  })

  test('refuses the same button when the path declares no matching segment', () => {
    // The positive control for the case above: it is the declared SEGMENT that
    // admits the reference, not the automation action. `routeParams` carries
    // only what the path declares, so on `/tickets` there is nothing to
    // substitute and the automation receives the empty string.
    const violation = violate({
      name: 'ticket-list',
      path: '/tickets',
      components: [escalateButton({ ticketId: '$record.id' })],
    })
    expect(violation).toContain('$record.id')
    expect(violation).toContain('no record-binding ancestor')
  })

  test('refuses a field the path does not declare, on a route that declares another', () => {
    // `/tickets/:id` hands the button `{ id }` and nothing else, so
    // `$record.subject` resolves to '' — a silent wrong value rather than a
    // literal, but still the failure this family refuses. Only `id` is exempt.
    const violations = check({
      name: 'ticket-detail',
      path: '/tickets/:id',
      components: [escalateButton({ ticketId: '$record.id', label: '$record.subject' })],
    })
    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('$record.subject')
    expect(violations[0]).not.toContain('$record.id')
  })

  test('does not extend the exemption to the button’s own content or props', () => {
    // Route params reach `inputData` and nothing else on the button — the
    // spelling that works in `content` is `$param.id`, which family 1 checks.
    expect(
      violate({
        name: 'ticket-detail',
        path: '/tickets/:id',
        components: [{ type: 'button', content: 'Escalate $record.id' }],
      })
    ).toContain('$record.id')
    expect(
      violate({
        name: 'ticket-detail',
        path: '/tickets/:id',
        components: [{ type: 'button', props: { 'data-testid': 'esc-$record.id' } }],
      })
    ).toContain('$record.id')
  })

  test('does not extend the exemption to a fetch action', () => {
    // A standalone fetch button is serialized whole and dispatched by
    // `client.ts` through `executeFetchAction` with NO record option, so its
    // `$record.` stays literal on a routed page.
    expect(
      violate({
        name: 'ticket-detail',
        path: '/tickets/:id',
        components: [
          {
            type: 'button',
            content: 'Archive',
            action: { type: 'fetch', url: '/api/tickets/$record.id', method: 'POST' },
          },
        ],
      })
    ).toContain('$record.id')
  })

  test('does not extend the exemption to a NESTED value inside inputData', () => {
    // `substituteRecordInInputData` substitutes when `typeof value === 'string'`
    // over `Object.entries` — one level. A nested object passes through
    // untouched, so the literal text really does reach the automation.
    expect(
      violate({
        name: 'ticket-detail',
        path: '/tickets/:id',
        components: [escalateButton({ at: { ticketId: '$record.id' } })],
      })
    ).toContain('$record.id')
  })
})
