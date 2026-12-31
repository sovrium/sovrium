/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findLookupCycle, validateNoLookupCycle } from './lookup-cycle-validation'

const projects = (
  computed: readonly {
    readonly name: string
    readonly type: string
    readonly relationshipField: string
  }[]
) => ({ name: 'projects', fields: [{ name: 'title', type: 'single-line-text' }, ...computed] })

const notes = {
  name: 'notes',
  fields: [
    { name: 'title', type: 'single-line-text' },
    { name: 'project', type: 'relationship', relatedTable: 'projects' },
    { name: 'project_title', type: 'lookup', relationshipField: 'project' },
  ],
}

/** Table `t<i>` links to, and looks up through, each of the next `fanOut` tables. */
const lattice = (count: number, fanOut: number) =>
  Array.from({ length: count }, (_, index) => ({
    name: `t${index}`,
    fields: Array.from({ length: Math.min(fanOut, count - 1 - index) }, (_, link) => [
      { name: `link${link}`, type: 'relationship', relatedTable: `t${index + 1 + link}` },
      { name: `copy${link}`, type: 'lookup', relationshipField: `link${link}` },
    ]).flat(),
  }))

describe('validateNoLookupCycle', () => {
  test('names two tables that look each other up through one link', () => {
    const tables = [
      projects([{ name: 'note_titles', type: 'lookup', relationshipField: 'project' }]),
      notes,
    ]
    expect(validateNoLookupCycle(tables)).toBe(
      '`projects.note_titles` and `notes.project_title` look each other up through `notes.project`; a lookup cannot read a lookup that reads it back'
    )
  })

  test('accepts a lookup in one direction only', () => {
    expect(validateNoLookupCycle([projects([]), notes])).toBe(true)
  })

  test('accepts a lookup through a link to the table itself', () => {
    const people = {
      name: 'people',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'manager', type: 'relationship', relatedTable: 'people' },
        { name: 'manager_name', type: 'lookup', relationshipField: 'manager' },
      ],
    }
    expect(validateNoLookupCycle([people])).toBe(true)
  })

  test('two tables whose computed fields read only stored columns of each other are no cycle', () => {
    const companies = {
      name: 'companies',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'deals', type: 'relationship', relatedTable: 'deals' },
        { name: 'pipeline', type: 'rollup', relationshipField: 'deals', relatedField: 'amount' },
      ],
    }
    const deals = {
      name: 'deals',
      fields: [
        { name: 'amount', type: 'decimal' },
        { name: 'company', type: 'relationship', relatedTable: 'companies' },
        {
          name: 'company_name',
          type: 'lookup',
          relationshipField: 'company',
          relatedField: 'name',
        },
      ],
    }
    expect(validateNoLookupCycle([companies, deals])).toBe(true)
    // Reading the other side's rollup back closes the cycle again.
    const reading = {
      ...deals,
      fields: [
        ...deals.fields,
        {
          name: 'pipeline',
          type: 'lookup',
          relationshipField: 'company',
          relatedField: 'pipeline',
        },
      ],
    }
    const summing = {
      ...companies,
      fields: [
        ...companies.fields,
        { name: 'names', type: 'lookup', relationshipField: 'deals', relatedField: 'company_name' },
      ],
    }
    expect(validateNoLookupCycle([summing, reading])).not.toBe(true)
  })

  test('finds a cycle through three tables, and a rollup or a filtered count counts as a read', () => {
    const a = {
      name: 'a',
      fields: [
        { name: 'b', type: 'relationship', relatedTable: 'b' },
        { name: 'b_total', type: 'rollup', relationshipField: 'b' },
      ],
    }
    const b = {
      name: 'b',
      fields: [
        { name: 'c', type: 'relationship', relatedTable: 'c' },
        {
          name: 'c_count',
          type: 'count',
          relationshipField: 'c',
          filters: { field: 'a_label', operator: 'isNotEmpty' },
        },
      ],
    }
    const c = {
      name: 'c',
      fields: [
        { name: 'a', type: 'relationship', relatedTable: 'a' },
        { name: 'a_label', type: 'lookup', relationshipField: 'a' },
      ],
    }
    expect(findLookupCycle([a, b, c])?.map((edge) => edge.table)).toEqual(['a', 'b', 'c'])
    expect(validateNoLookupCycle([a, b, c])).toBe(
      '`a.b_total`, `b.c_count` and `c.a_label` look each other up through `a.b`, `b.c` and `c.a`; a lookup cannot read a lookup that reads it back'
    )
  })

  test('ignores a related table with no computed field, which has no view to read back', () => {
    const plainNotes = {
      name: 'notes',
      fields: [{ name: 'project', type: 'relationship', relatedTable: 'projects' }],
    }
    const tables = [
      projects([{ name: 'note_titles', type: 'lookup', relationshipField: 'project' }]),
      plainNotes,
    ]
    expect(validateNoLookupCycle(tables)).toBe(true)
  })

  test('answers at once on 50 tables that each look up the next two', () => {
    const started = performance.now()
    expect(validateNoLookupCycle(lattice(50, 2))).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('finds the cycle a chain of 50 tables closes back to its first', () => {
    const [first, ...rest] = lattice(50, 1)
    const last = rest.at(-1)!
    const closed = [
      first!,
      ...rest.slice(0, -1),
      {
        ...last,
        fields: [
          { name: 'back', type: 'relationship', relatedTable: 't0' },
          { name: 'first_copy', type: 'lookup', relationshipField: 'back' },
        ],
      },
    ]
    expect(findLookupCycle(closed)).toHaveLength(50)
  })
})
