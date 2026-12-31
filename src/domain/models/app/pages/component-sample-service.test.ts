/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  componentSampleProps,
  componentSampleVars,
  withSampleVars,
} from './component-sample-service'
import type { App } from '@/domain/models/app'

const KPI = {
  name: 'kpi-card',
  type: 'card',
  props: { className: 'p-4' },
  children: [
    { type: 'text', element: 'span', content: '$label' },
    { type: 'text', element: 'span', content: '$value' },
    { type: 'text', element: 'span', content: '$caption' },
    { type: 'button', content: '$cta' },
    { type: 'text', element: 'span', content: '$t:nav.home' },
    { type: 'text', element: 'span', content: '$record.title' },
  ],
}

const app = {
  components: [KPI],
  pages: [
    {
      name: 'kpis',
      path: '/kpis',
      components: [
        {
          type: 'container',
          children: [{ component: 'kpi-card', vars: { label: 'Projects delivered', value: 61 } }],
        },
      ],
    },
    {
      name: 'revenue',
      path: '/revenue',
      components: [
        { component: 'kpi-card', vars: { label: 'Revenue', value: '€ 184 300', cta: 'Open' } },
      ],
    },
  ],
} as unknown as Pick<App, 'components' | 'pages'>

describe('componentSampleProps', () => {
  test('lists every variable with its node type and the first page sample', () => {
    expect(componentSampleProps(app, 'kpi-card')).toEqual([
      { name: 'label', type: 'text', sample: 'Projects delivered' },
      { name: 'value', type: 'text', sample: '61' },
      { name: 'caption', type: 'text', sample: 'caption' },
      { name: 'cta', type: 'button', sample: 'Open' },
    ])
  })

  test('answers nothing for a template the app does not declare', () => {
    expect(componentSampleProps(app, 'missing')).toEqual([])
  })
})

describe('withSampleVars', () => {
  test('draws the variables and leaves lookups and record tokens alone', () => {
    const drawn = withSampleVars(KPI, componentSampleVars(app, 'kpi-card'))
    expect(JSON.stringify(drawn)).not.toMatch(/\$(label|value|caption|cta)\b/)
    expect(JSON.stringify(drawn)).toContain('$t:nav.home')
    expect(JSON.stringify(drawn)).toContain('$record.title')
    expect(drawn.name).toBe('kpi-card')
  })
})
