/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateComputerPlaceTemplates } from './computer-trigger-path-validation'

const step = (operator: string, props: Record<string, unknown>) => ({
  name: 'saveQuote',
  type: 'computer',
  operator,
  props,
})

const publicWebhook = (actions: readonly object[]) => ({
  automations: [{ name: 'save-quote', trigger: { type: 'webhook', method: 'POST' }, actions }],
})

const onScans = (
  actions: readonly object[],
  triggers: readonly object[] = [{ type: 'folder', folder: 'scans' }]
) => ({ automations: [{ name: 'file-scan', triggers, actions }] })

const byAdminHand = (actions: readonly object[]) => ({
  automations: [
    { name: 'save-quote', trigger: { type: 'manual', requiredRole: 'admin' }, actions },
  ],
})

describe('validateComputerPlaceTemplates', () => {
  test('a place read from the caller of a public webhook is refused, naming the step and the prop', () => {
    for (const [prop, props, operator] of [
      ['path', { folder: 'quotes', path: '{{trigger.data.file}}', content: 'q' }, 'write'],
      ['to', { folder: 'quotes', path: 'q.pdf', to: '{{trigger.data.file}}' }, 'copy'],
      ['key', { bucket: 'quotes', key: '{{trigger.data.key}}', folder: 'q', path: 'q' }, 'export'],
      ['url', { url: '{{trigger.data.link}}' }, 'open'],
    ] as const) {
      const refusals = validateComputerPlaceTemplates(publicWebhook([step(operator, props)]))
      expect(refusals).toHaveLength(1)
      expect(refusals[0]).toContain('save-quote')
      expect(refusals[0]).toContain('saveQuote')
      expect(refusals[0]).toContain(` ${prop} holds a template`)
    }
  })

  test('content read from the caller is accepted: it is text written, not a place reached', () => {
    const app = publicWebhook([
      step('write', {
        folder: 'quotes',
        path: 'inbox/latest.txt',
        content: '{{trigger.data.message}}',
      }),
    ])
    expect(validateComputerPlaceTemplates(app)).toEqual([])
  })

  test('an automation only the team starts may read its places from run data', () => {
    const app = byAdminHand([
      step('write', { folder: 'reports', path: '{{trigger.data.year}}/n.csv', content: 'x' }),
    ])
    expect(validateComputerPlaceTemplates(app)).toEqual([])
  })

  test('a step inside a loop of a public automation is judged too', () => {
    const app = publicWebhook([
      {
        name: 'each',
        type: 'loop',
        operator: 'each',
        props: {
          items: '{{trigger.data.files}}',
          actions: [step('read', { folder: 'quotes', path: '{{loop.item}}' })],
        },
      },
    ])
    expect(validateComputerPlaceTemplates(app)).toHaveLength(1)
  })

  describe('the file that arrived in a folder-triggered automation', () => {
    const arriving = '{{trigger.data.file.path}}'

    test('names the arriving file in its own folder, and places it under its own name', () => {
      for (const accepted of [
        step('copy', {
          folder: 'scans',
          path: arriving,
          to: 'processed/2026/{{trigger.data.file.name}}',
        }),
        step('move', { folder: 'scans', path: arriving, to: '{{ trigger.data.file.name }}' }),
        step('read', { folder: 'scans', path: arriving }),
        step('import', {
          folder: 'scans',
          path: arriving,
          bucket: 'quotes',
          key: 'scans/{{trigger.data.file.name}}',
        }),
      ]) {
        expect(validateComputerPlaceTemplates(onScans([accepted]))).toEqual([])
      }
    })

    test('refuses the arriving file anywhere else in a place', () => {
      for (const [refused, prop] of [
        [step('read', { folder: 'bank', path: arriving }), 'path'],
        [
          step('copy', {
            folder: 'scans',
            path: arriving,
            to: '{{trigger.data.file.name}}/copy.pdf',
          }),
          'to',
        ],
        [step('read', { folder: 'scans', path: 'sizes/{{trigger.data.file.size}}.pdf' }), 'path'],
        [step('write', { folder: 'scans', path: arriving, content: 'x' }), 'path'],
        [step('open', { folder: 'scans', path: arriving }), 'path'],
      ] as const) {
        const refusals = validateComputerPlaceTemplates(onScans([refused]))
        expect(refusals.length, prop).toBeGreaterThan(0)
        expect(refusals[0]).toContain(` ${prop} holds a template`)
      }
    })

    test('refuses replace: true on a step placing the arriving file, naming the automation and the step', () => {
      const refusals = validateComputerPlaceTemplates(
        onScans([
          step('move', {
            folder: 'scans',
            path: arriving,
            to: 'p/{{trigger.data.file.name}}',
            replace: true,
          }),
        ])
      )
      expect(refusals).toHaveLength(1)
      expect(refusals[0]).toContain('file-scan')
      expect(refusals[0]).toContain('saveQuote')
      expect(refusals[0]).toContain('replace')
    })

    test('holds no exception when another trigger could hand the run a file', () => {
      const refusals = validateComputerPlaceTemplates(
        onScans(
          [step('read', { folder: 'scans', path: arriving })],
          [
            { type: 'folder', folder: 'scans' },
            { type: 'webhook', method: 'POST' },
          ]
        )
      )
      expect(refusals).toHaveLength(1)
    })
  })
})
