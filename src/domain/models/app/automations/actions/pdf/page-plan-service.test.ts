/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addRotation,
  deletePlan,
  pageNumberTexts,
  pagesOrRefusal,
  partName,
  reorderPlan,
  splitGroups,
} from './page-plan-service'

describe('pagesOrRefusal', () => {
  test('every page when no pages are named', () => {
    expect(pagesOrRefusal(undefined, 3)).toEqual({ ok: true, value: [0, 1, 2] })
  })

  test('a range past the end is refused with the range and the page count', () => {
    const plan = pagesOrRefusal('6-7', 5)
    expect(plan.ok).toBe(false)
    if (!plan.ok)
      expect(plan.reason).toBe('pages "6-7" go past the last page; the file has 5 pages')
  })

  test('a single-page file is counted in the singular', () => {
    const plan = pagesOrRefusal('2', 1)
    if (!plan.ok) expect(plan.reason).toContain('has 1 page')
  })
})

describe('splitGroups', () => {
  test('ranges make one group per range', () => {
    expect(splitGroups({ ranges: ['1-2', '3-4', '5'] }, 5)).toEqual({
      ok: true,
      value: [[0, 1], [2, 3], [4]],
    })
  })

  test('every N pages, the last group holding what is left', () => {
    expect(splitGroups({ every: 2 }, 5)).toEqual({ ok: true, value: [[0, 1], [2, 3], [4]] })
  })

  test('neither makes one group per page', () => {
    expect(splitGroups({}, 3)).toEqual({ ok: true, value: [[0], [1], [2]] })
  })

  test('a range past the end refuses the whole split', () => {
    expect(splitGroups({ ranges: ['1-4', '6-7'] }, 5).ok).toBe(false)
  })
})

describe('reorderPlan', () => {
  test('a full order is kept', () => {
    expect(reorderPlan('3-4,2,1', 4)).toEqual({ ok: true, value: [2, 3, 1, 0] })
  })

  test('a page left out is named', () => {
    const plan = reorderPlan('3-4,1', 4)
    if (!plan.ok) expect(plan.reason).toContain('leaves out page 2')
    expect(plan.ok).toBe(false)
  })

  test('a repeated page is named', () => {
    const plan = reorderPlan('3,3-4,2,1', 4)
    if (!plan.ok) expect(plan.reason).toContain('page 3 more than once')
    expect(plan.ok).toBe(false)
  })
})

describe('deletePlan', () => {
  test('keeps the other pages in order', () => {
    expect(deletePlan('2', 4)).toEqual({ ok: true, value: [0, 2, 3] })
  })

  test('refuses to delete every page', () => {
    const plan = deletePlan('1-', 4)
    if (!plan.ok) expect(plan.reason).toContain('every page')
    expect(plan.ok).toBe(false)
  })
})

describe('addRotation', () => {
  test('adds clockwise and wraps at 360', () => {
    expect(addRotation(90, 270)).toBe(0)
    expect(addRotation(0, 270)).toBe(270)
    expect(addRotation(-90, 0)).toBe(270)
  })
})

describe('pageNumberTexts', () => {
  test('n over total, numbering from each page position by default', () => {
    expect(pageNumberTexts([0, 1, 2], { format: '{n}/{total}' })).toEqual(['1/3', '2/3', '3/3'])
  })

  test('startAt numbers the first listed page, total is the last number', () => {
    expect(pageNumberTexts([1, 2], { format: 'Page {n} of {total}', startAt: 1 })).toEqual([
      'Page 1 of 2',
      'Page 2 of 2',
    ])
  })

  test('without startAt the first numbered page carries its own position', () => {
    expect(pageNumberTexts([1, 2], {})).toEqual(['2', '3'])
  })
})

describe('partName', () => {
  test('fills {n}', () => {
    expect(partName('scan-page-{n}.pdf', 2)).toBe('scan-page-2.pdf')
  })

  test('puts -n before the extension when there is no {n}', () => {
    expect(partName('statements/statement.pdf', 3)).toBe('statements/statement-3.pdf')
    expect(partName('archive.v2/notes', 1)).toBe('archive.v2/notes-1')
  })
})
