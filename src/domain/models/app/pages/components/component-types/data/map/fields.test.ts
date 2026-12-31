/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { MapTypeLiteral, mapFields } from './fields'

const decode = Schema.decodeUnknownSync(Schema.Struct(mapFields))

describe('map', () => {
  test('MapTypeLiteral decodes "map" and refuses another type', () => {
    expect(Schema.decodeSync(MapTypeLiteral)('map')).toBe('map')
    expect(() => Schema.decodeUnknownSync(MapTypeLiteral)('maps')).toThrow()
  })

  test('decodes a table-bound map with pins, colours, clustering and a drawer click', () => {
    const decoded = decode({
      dataSource: { table: 'sites', view: 'active' },
      locationField: 'location',
      labelField: 'name',
      colorField: 'status',
      onPinClick: { action: 'openSheet', component: 'site-drawer' },
      cluster: true,
      height: 480,
    })
    expect(decoded.dataSource?.view).toBe('active')
    expect(decoded.onPinClick).toEqual({ action: 'openSheet', component: 'site-drawer' })
  })

  test('accepts a fitted view and a fixed centre-and-zoom view', () => {
    const base = { locationField: 'location', labelField: 'name' }
    expect(decode(base).center).toBeUndefined()
    const fixed = decode({ ...base, center: { lat: 48.85, lng: 2.35 }, zoom: 12 })
    expect(fixed.center).toEqual({ lat: 48.85, lng: 2.35 })
    expect(fixed.zoom).toBe(12)
  })

  test('refuses a latitude out of range, a fractional zoom and a non-positive height', () => {
    const base = { locationField: 'location', labelField: 'name' }
    expect(() => decode({ ...base, center: { lat: 95, lng: 0 } })).toThrow('at ["center"]["lat"]')
    expect(() => decode({ ...base, zoom: 3.5 })).toThrow('at ["zoom"]')
    expect(() => decode({ ...base, height: 0 })).toThrow('at ["height"]')
  })

  test('requires a location field and a label field', () => {
    expect(() => decode({ labelField: 'name' })).toThrow('locationField')
    expect(() => decode({ locationField: 'location' })).toThrow('labelField')
  })

  test('refuses a pin click that is neither navigate nor openSheet', () => {
    expect(() =>
      decode({
        locationField: 'location',
        labelField: 'name',
        onPinClick: { type: 'crud', operation: 'delete', table: 'sites' },
      })
    ).toThrow('at ["onPinClick"]')
  })
})

describe('mapFields.publishes — the selection publisher tree and graph carry', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(mapFields))

  test('publishes the selected record on a channel, as a param or as a condition', () => {
    expect(
      decode({
        locationField: 'site',
        labelField: 'name',
        publishes: { bindTo: 'project', param: 'project' },
      }).publishes
    ).toEqual({
      bindTo: 'project',
      param: 'project',
    })
    expect(
      decode({
        locationField: 'site',
        labelField: 'name',
        publishes: { bindTo: 'project', field: 'project', operator: 'eq' },
      }).publishes
    ).toEqual({ bindTo: 'project', field: 'project', operator: 'eq' })
  })
})
