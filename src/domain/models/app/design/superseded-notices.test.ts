/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectSupersededDesignNotices } from './superseded-notices'

describe('collectSupersededDesignNotices', () => {
  test('a config declaring no design earns no notice', () => {
    expect(collectSupersededDesignNotices({})).toEqual([])
    expect(collectSupersededDesignNotices({ design: {} })).toEqual([])
    expect(collectSupersededDesignNotices({ design: { typeScale: {} } })).toEqual([])
  })

  /**
   * The control that makes every assertion below non-vacuous: a face IS
   * declared, and the one field a renderer actually reads earns no complaint.
   */
  test('a face that only names its family is silent', () => {
    expect(
      collectSupersededDesignNotices({
        design: { typeScale: { families: { body: { family: 'Inter' } } } },
      })
    ).toEqual([])
  })

  test('a declared size is named by its full config path', () => {
    const notices = collectSupersededDesignNotices({
      design: { typeScale: { families: { body: { family: 'Inter', size: '1rem' } } } },
    })

    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('design.typeScale.families.body.size')
    expect(notices[0]).not.toContain('families.body.family')
  })

  test('every superseded field of every declared face is listed', () => {
    const notices = collectSupersededDesignNotices({
      design: {
        typeScale: {
          families: {
            body: { family: 'Inter', size: '1rem', lineHeight: '1.5' },
            heading: { family: 'Fraunces', weights: [400, 700] },
          },
        },
      },
    })

    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('design.typeScale.families.body.size')
    expect(notices[0]).toContain('design.typeScale.families.body.lineHeight')
    expect(notices[0]).toContain('design.typeScale.families.heading.weights')
  })

  /** A notice that names a dead field and not its replacement is a complaint, not guidance. */
  test('the notice names where the value now takes effect', () => {
    const notices = collectSupersededDesignNotices({
      design: { typeScale: { families: { body: { family: 'Inter', weights: [400] } } } },
    })

    expect(notices[0]).toContain('design.typeScale.steps')
    expect(notices[0]).toContain('no renderer reads any of them')
    // "Superseded", never "deprecated": these fields render nothing, so telling
    // the author their app will render differently later is false both ways.
    expect(notices[0]).toContain('Superseded:')
    expect(notices[0]).not.toContain('deprecat')
  })
})
