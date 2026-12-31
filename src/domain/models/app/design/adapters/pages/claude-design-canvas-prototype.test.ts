/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  prototypeScriptOf,
  prototypeTargetOf,
  relativeBoardHref,
  type PrototypeCatalog,
} from './claude-design-canvas-prototype'

const CATALOG: PrototypeCatalog = {
  routes: [
    { name: 'fleet', path: '/fleet' },
    { name: 'vessel', path: '/vessels/:id' },
  ],
  boards: [
    { file: 'fleet/Fleet.dc.html', page: 'fleet', state: undefined },
    { file: 'vessel/Vessel.dc.html', page: 'vessel', state: undefined },
    { file: 'vessel/VesselRecord2.dc.html', page: 'vessel', state: 'record=2' },
    { file: 'vessel/VesselTabHistory.dc.html', page: 'vessel', state: 'tab=history' },
  ],
  defaultRecords: { vessel: '1' },
}

describe('prototypeTargetOf', () => {
  test('a page address leads to its default board, a record address to its record board', () => {
    expect(prototypeTargetOf(CATALOG, 'fleet', '/fleet')).toBe('fleet/Fleet.dc.html')
    expect(prototypeTargetOf(CATALOG, 'fleet', '/vessels/2')).toBe('vessel/VesselRecord2.dc.html')
    expect(prototypeTargetOf(CATALOG, 'fleet', '/vessels/1')).toBe('vessel/Vessel.dc.html')
    expect(prototypeTargetOf(CATALOG, 'fleet', '/vessels/9')).toBe('vessel/Vessel.dc.html')
  })

  test('a query leads to the state board drawn for it, an outside address nowhere', () => {
    expect(prototypeTargetOf(CATALOG, 'vessel', '?tab=history')).toBe(
      'vessel/VesselTabHistory.dc.html'
    )
    expect(prototypeTargetOf(CATALOG, 'vessel', '?tab=cargo')).toBeUndefined()
    expect(prototypeTargetOf(CATALOG, 'fleet', 'https://tides.example')).toBeUndefined()
    expect(prototypeTargetOf(CATALOG, 'fleet', '/nowhere')).toBeUndefined()
  })

  test('an address opening with a supported language segment leads to the board of its page', () => {
    const bilingual = { ...CATALOG, languages: ['en', 'fr'] }
    expect(prototypeTargetOf(bilingual, 'fleet', '/fr/fleet')).toBe('fleet/Fleet.dc.html')
    expect(prototypeTargetOf(bilingual, 'fleet', '/en/vessels/2')).toBe(
      'vessel/VesselRecord2.dc.html'
    )
    expect(prototypeTargetOf(CATALOG, 'fleet', '/fr/fleet')).toBeUndefined()
  })
})

describe('relativeBoardHref', () => {
  test('leads from one board to another by a relative address', () => {
    expect(relativeBoardHref('fleet/Fleet.dc.html', 'vessel/Vessel.dc.html')).toBe(
      '../vessel/Vessel.dc.html'
    )
    expect(relativeBoardHref('vessel/Vessel.dc.html', 'vessel/VesselRecord2.dc.html')).toBe(
      'VesselRecord2.dc.html'
    )
  })
})

describe('prototypeScriptOf', () => {
  test('plays the board once mounted, each row address resolved to a board', () => {
    const script = prototypeScriptOf(
      CATALOG,
      { file: 'fleet/Fleet.dc.html', page: 'fleet' },
      {
        tables: [
          {
            id: 'fleet:/components/0',
            columns: ['name'],
            filter: [],
            sortable: [],
            rowPaths: ['/vessels/2', undefined],
            rowMenu: false,
            actions: [],
          },
        ],
        forms: [],
      }
    ).join('\n')
    expect(script).toContain('componentDidMount()')
    expect(script).toContain('"rowHrefs":["../vessel/VesselRecord2.dc.html",null]')
    expect(script.includes('</script')).toBe(false)
  })

  test('a seeded value or a config text cannot end the script or open a template hole', () => {
    const hostile = 'Kes</script><!--<script>`${x}` {{hole}}'
    const script = prototypeScriptOf(
      CATALOG,
      { file: 'fleet/Fleet.dc.html', page: 'fleet' },
      { tables: [], forms: [{ name: 'log-call', success: { message: hostile } }] },
      { spec: { tables: { vessels: [{ id: 1, name: hostile }] } }, runtime: 'null' }
    ).join('\n')
    const call = script.split('\n').find((line) => line.includes('"log-call"')) ?? ''
    expect(call).not.toContain('<')
    expect(call).not.toContain('{{')
    // Each escape reads back as the very text it stands for.
    const json = call.slice(call.indexOf('{"tables"'), call.lastIndexOf(', document'))
    const config = JSON.parse(json) as {
      readonly forms: readonly { readonly success: { readonly message: string } }[]
      readonly store: {
        readonly tables: { readonly vessels: readonly { readonly name: string }[] }
      }
    }
    expect(config.forms[0]?.success.message).toBe(hostile)
    expect(config.store.tables.vessels[0]?.name).toBe(hostile)
  })
})
