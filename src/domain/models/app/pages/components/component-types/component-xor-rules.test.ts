/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COMPONENT_ARM_CONFLICT_RULES,
  COMPONENT_LENGTH_RULES,
  COMPONENT_MEMBERSHIP_RULES,
  COMPONENT_ONE_OF_RULES,
  COMPONENT_ORDER_RULES,
  COMPONENT_XOR_RULES,
  validateComponentXorRules,
} from './component-xor-rules'
import { ComponentTypeSchema } from '.'

/** Every `type` value the component union still accepts. */
const acceptedTypes = (): ReadonlySet<string> => {
  const { ast } = ComponentTypeSchema
  const members = ast._tag === 'Union' ? ast.types : []
  return new Set(
    members.flatMap((member) =>
      member._tag === 'Literal' && typeof member.literal === 'string' ? [member.literal] : []
    )
  )
}

const configWith = (component: unknown): unknown => ({
  name: 'probe',
  pages: [{ name: 'home', path: '/', components: [component] }],
})

describe('the rule table itself', () => {
  test('every rule names a type the union still accepts', () => {
    // A rule for a retired type is a rule that can never fire, and nothing in
    // either file would show it.
    const accepted = acceptedTypes()
    expect(COMPONENT_XOR_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
  })

  test('every rule names two DIFFERENT keys', () => {
    expect(COMPONENT_XOR_RULES.filter((rule) => rule.keys[0] === rule.keys[1])).toEqual([])
  })

  test('the table is non-empty, so the assertions above are not vacuous', () => {
    expect(COMPONENT_XOR_RULES.length).toBeGreaterThan(0)
  })
})

describe('timeline: children XOR dataSource', () => {
  test('refuses a timeline declaring both, naming both keys', () => {
    const errors = validateComponentXorRules(
      configWith({ type: 'timeline', dataSource: { table: 'deals' }, children: [] })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`children`')
    expect(errors[0]).toContain('`dataSource`')
  })

  test('locates the offender, so a config with many components is actionable', () => {
    const errors = validateComponentXorRules(
      configWith({ type: 'timeline', dataSource: { table: 'deals' }, children: [] })
    )
    expect(errors[0]).toContain('pages[0].components[0]')
  })

  test('accepts each shape on its own', () => {
    expect(validateComponentXorRules(configWith({ type: 'timeline', children: [] }))).toEqual([])
    expect(
      validateComponentXorRules(configWith({ type: 'timeline', dataSource: { table: 'deals' } }))
    ).toEqual([])
    expect(validateComponentXorRules(configWith({ type: 'timeline' }))).toEqual([])
  })

  test('an EXPLICIT empty children array still counts as declared', () => {
    // Deliberate. An author who wrote `children: []` on a record-bound timeline
    // has said something contradictory, and telling them beats guessing which
    // half they meant.
    const errors = validateComponentXorRules(
      configWith({ type: 'timeline', dataSource: { table: 'x' }, children: [] })
    )
    expect(errors).toHaveLength(1)
  })

  test('an explicit `undefined` does NOT count as declared', () => {
    // The other half of the same decision: a key present-but-undefined is what
    // an optional field looks like after a spread, and refusing it would fail
    // configs that declared nothing.
    expect(
      validateComponentXorRules(
        configWith({ type: 'timeline', dataSource: { table: 'x' }, children: undefined })
      )
    ).toEqual([])
  })

  test('leaves every OTHER type alone, even carrying both keys', () => {
    // The rule is per-type. A container legitimately holds children beside a
    // data source, and a table-wide ban would break the shipped corpus.
    expect(
      validateComponentXorRules(
        configWith({ type: 'container', dataSource: { table: 'deals' }, children: [] })
      )
    ).toEqual([])
  })

  test('finds an offender nested inside another component', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'container',
        children: [{ type: 'timeline', dataSource: { table: 'x' }, children: [] }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('children[0]')
  })

  test('reports every offender, not just the first', () => {
    const errors = validateComponentXorRules({
      name: 'probe',
      pages: [
        {
          name: 'home',
          path: '/',
          components: [
            { type: 'timeline', dataSource: { table: 'a' }, children: [] },
            { type: 'timeline', dataSource: { table: 'b' }, children: [] },
          ],
        },
      ],
    })
    expect(errors).toHaveLength(2)
  })

  test('tolerates a config that is not an object tree at all', () => {
    expect(validateComponentXorRules(undefined)).toEqual([])
    expect(validateComponentXorRules('nonsense')).toEqual([])
    expect(validateComponentXorRules([])).toEqual([])
  })
})

describe('container: repeat XOR dataSource (DEC-148)', () => {
  test('refuses a container declaring both, naming both keys', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'container',
        repeat: { record: 'steps' },
        dataSource: { system: { endpoint: '/api/x', rowsKey: 'steps' } },
        children: [{ type: 'text', content: 'x' }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`repeat`')
    expect(errors[0]).toContain('`dataSource`')
  })

  test('accepts each shape on its own', () => {
    // The positive control. Without it the refusal above would also pass on a
    // build that refused every container, which is the shape this key must not
    // have: `dataSource` on a container is the EXISTING row-template mechanism
    // and stays legal.
    expect(
      validateComponentXorRules(
        configWith({ type: 'container', repeat: { record: 'steps' }, children: [] })
      )
    ).toEqual([])
    expect(
      validateComponentXorRules(
        configWith({
          type: 'container',
          dataSource: { system: { endpoint: '/api/x', rowsKey: 'steps' } },
          children: [],
        })
      )
    ).toEqual([])
  })

  test('accepts a repeat beside a dataSource that reads ONE record of a table', () => {
    // `mode: single` reads one record and clones nothing, so the two keys no
    // longer answer the same question: the repeat iterates that record.
    expect(
      validateComponentXorRules(
        configWith({
          type: 'container',
          repeat: { record: 'legs' },
          dataSource: {
            table: 'trips',
            mode: 'single',
            filter: [{ field: 'slug', operator: 'eq', value: 'milan-weekend' }],
          },
          children: [],
        })
      )
    ).toEqual([])
  })

  test('still refuses a repeat beside a list-mode or system dataSource', () => {
    for (const dataSource of [
      { table: 'trips' },
      { table: 'trips', mode: 'list' },
      { system: { endpoint: '/api/x', recordKey: 'trip' }, mode: 'single' },
    ]) {
      expect(
        validateComponentXorRules(
          configWith({ type: 'container', repeat: { record: 'legs' }, dataSource, children: [] })
        )
      ).toHaveLength(1)
    }
  })

  test('leaves every OTHER type alone, even carrying both keys', () => {
    // `repeat` is declared on `container` and on nothing else, so a sibling
    // container type carrying it is already refused by the schema. This rule
    // must not invent a second refusal for a type it does not govern.
    expect(
      validateComponentXorRules(
        configWith({ type: 'card', repeat: { record: 'steps' }, dataSource: { table: 'runs' } })
      )
    ).toEqual([])
  })
})

describe('table: tableColumns XOR dataSource', () => {
  test('refuses a bound table declaring written columns, naming both keys', () => {
    const errors = validateComponentXorRules(
      configWith({ type: 'table', dataSource: { table: 'expenses' }, tableColumns: [{}] })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`tableColumns`')
    expect(errors[0]).toContain('`dataSource`')
  })

  test('accepts written columns on a written table', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'table',
          tableHeaders: ['Time'],
          tableRows: [['19:30']],
          tableColumns: [{ className: 'font-mono' }],
        })
      )
    ).toEqual([])
  })
})

describe('tabs: panels and children must be the same length', () => {
  test('every length rule names a type the union still accepts', () => {
    const accepted = acceptedTypes()
    expect(COMPONENT_LENGTH_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
  })

  test('the length-rule table is non-empty, so that assertion is not vacuous', () => {
    expect(COMPONENT_LENGTH_RULES.length).toBeGreaterThan(0)
  })

  test('refuses a mismatch, and says which counts it saw', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'tabs',
        panels: [{ label: 'A' }, { label: 'B' }],
        children: [{ type: 'text', content: 'one' }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('2 `panels`')
    expect(errors[0]).toContain('1 `children`')
  })

  test('accepts equal lengths', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'tabs',
          panels: [{ label: 'A' }, { label: 'B' }],
          children: [
            { type: 'text', content: 'one' },
            { type: 'text', content: 'two' },
          ],
        })
      )
    ).toEqual([])
  })

  test('says nothing when only ONE of the two is present', () => {
    // A tab set whose panels all carry a `body` string needs no children, and
    // one with children but no panels renders no strip — both are visible
    // failures the author can see, so neither earns a decode-time refusal.
    expect(
      validateComponentXorRules(configWith({ type: 'tabs', panels: [{ label: 'A', body: 'x' }] }))
    ).toEqual([])
    expect(
      validateComponentXorRules(configWith({ type: 'tabs', children: [{ type: 'text' }] }))
    ).toEqual([])
  })

  test('leaves every other type alone', () => {
    expect(
      validateComponentXorRules(
        configWith({ type: 'container', panels: [{ label: 'A' }], children: [] })
      )
    ).toEqual([])
  })

  test('a non-array on either side is not a mismatch', () => {
    // Shape errors belong to the decoder; this rule is about arity only, and
    // reporting a type error here would say the wrong thing about the config.
    expect(
      validateComponentXorRules(configWith({ type: 'tabs', panels: 'nope', children: [] }))
    ).toEqual([])
  })
})

describe('code-editor: maxLines may not be below minLines', () => {
  test('every order rule names a type the union still accepts', () => {
    const accepted = acceptedTypes()
    expect(COMPONENT_ORDER_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
  })

  test('every order rule names two DIFFERENT keys', () => {
    expect(COMPONENT_ORDER_RULES.filter((rule) => rule.keys[0] === rule.keys[1])).toEqual([])
  })

  test('the order-rule table is non-empty, so the assertions above are not vacuous', () => {
    expect(COMPONENT_ORDER_RULES.length).toBeGreaterThan(0)
  })

  test('refuses an inversion, naming both keys AND both numbers', () => {
    // The numbers are the actionable half: `minLines`/`maxLines` says which
    // pair is wrong, `20`/`3` says which way round it is wrong, and an author
    // with several editors on the page needs both to know what to change.
    const errors = validateComponentXorRules(
      configWith({ type: 'code-editor', minLines: 20, maxLines: 3 })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`minLines: 20`')
    expect(errors[0]).toContain('`maxLines: 3`')
  })

  test('locates the offender, so a config with many editors is actionable', () => {
    const errors = validateComponentXorRules(
      configWith({ type: 'code-editor', minLines: 20, maxLines: 3 })
    )
    expect(errors[0]).toContain('pages[0].components[0]')
  })

  test('accepts the pair the right way round', () => {
    expect(
      validateComponentXorRules(configWith({ type: 'code-editor', minLines: 3, maxLines: 20 }))
    ).toEqual([])
  })

  test('accepts an EQUAL pair, which is how a fixed-height editor is written', () => {
    // Deliberate, and the reason the comparison is strict. `minLines: 8,
    // maxLines: 8` is a box that is exactly eight rows tall — a real thing to
    // want, and refusing it would leave no way to say it.
    expect(
      validateComponentXorRules(configWith({ type: 'code-editor', minLines: 8, maxLines: 8 }))
    ).toEqual([])
  })

  test('says nothing when only ONE of the two is present', () => {
    // A single bound is a complete configuration on its own; there is no second
    // number for it to contradict.
    expect(validateComponentXorRules(configWith({ type: 'code-editor', minLines: 20 }))).toEqual([])
    expect(validateComponentXorRules(configWith({ type: 'code-editor', maxLines: 3 }))).toEqual([])
    expect(validateComponentXorRules(configWith({ type: 'code-editor' }))).toEqual([])
  })

  test('leaves every OTHER type alone, even carrying the same inverted pair', () => {
    // The rule is per-type, exactly like the XOR family. Another component may
    // legitimately give those two names a meaning where the order does not hold.
    expect(
      validateComponentXorRules(configWith({ type: 'container', minLines: 20, maxLines: 3 }))
    ).toEqual([])
  })

  test('a non-numeric value on either side is not an inversion', () => {
    // Shape errors belong to the decoder. `'3' < 20` is a string comparison
    // waiting to happen, and reporting it here would say the wrong thing about
    // a config whose real defect is the quotes.
    expect(
      validateComponentXorRules(configWith({ type: 'code-editor', minLines: 20, maxLines: '3' }))
    ).toEqual([])
    expect(
      validateComponentXorRules(configWith({ type: 'code-editor', minLines: '20', maxLines: 3 }))
    ).toEqual([])
  })

  test('finds an offender nested inside another component', () => {
    // Both families ride the same recursive walk as the XOR rules, so depth
    // costs nothing — but the path prefix has to survive it, or the message
    // names a node the author cannot find.
    const errors = validateComponentXorRules(
      configWith({
        type: 'container',
        children: [
          { type: 'text', content: 'one' },
          { type: 'code-editor', minLines: 20, maxLines: 3 },
        ],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('pages[0].components[0].children[1]')
  })
})

describe('filter-bar: every condition must name a declared field', () => {
  test('every membership rule names a type the union still accepts', () => {
    const accepted = acceptedTypes()
    expect(COMPONENT_MEMBERSHIP_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
  })

  test('the membership-rule table is non-empty, so that assertion is not vacuous', () => {
    expect(COMPONENT_MEMBERSHIP_RULES.length).toBeGreaterThan(0)
  })

  test('refuses an unknown field, naming it AND the names that were available', () => {
    // The available names are what makes the message a repair instruction
    // rather than a complaint: the author reads the offending name beside the
    // menu it was missing from, and usually sees the typo immediately.
    const errors = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        fields: [{ name: 'status' }],
        conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('amount')
    expect(errors[0]).toContain('status')
  })

  test('locates the offender', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        fields: [{ name: 'status' }],
        conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
      })
    )
    expect(errors[0]).toContain('pages[0].components[0]')
  })

  test('reports EVERY unknown name, not just the first', () => {
    // One message per offending name. A single message naming the first would
    // send the author round the loop once per typo.
    const errors = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        fields: [{ name: 'status' }],
        conditions: [
          { field: 'amount', operator: 'gt', value: 100 },
          { field: 'owner', operator: 'is', value: 'me' },
        ],
      })
    )
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('amount')
    expect(errors[1]).toContain('owner')
  })

  test('accepts a condition over a declared field', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'filter-bar',
          fields: [{ name: 'status' }, { name: 'amount' }],
          conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
        })
      )
    ).toEqual([])
  })

  test('says nothing when either array is missing', () => {
    // A bar without `fields` is refused by the one-of rule (it says nothing
    // about membership), and one without `conditions` has nothing to check.
    expect(
      validateComponentXorRules(
        configWith({
          type: 'filter-bar',
          conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
        })
      ).filter((error) => error.includes('conditions[]'))
    ).toEqual([])
    expect(
      validateComponentXorRules(configWith({ type: 'filter-bar', fields: [{ name: 'status' }] }))
    ).toEqual([])
  })

  test('an EMPTY fields array still fires, and says so in words', () => {
    // The other side of the missing-key decision: an author who wrote
    // `fields: []` has declared an empty menu rather than left the key off, so
    // the condition really is unreachable and the message says `none declared`
    // instead of printing an empty parenthesis.
    const errors = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        fields: [],
        conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('none declared')
  })

  test('a member without a usable name is not a declared name', () => {
    // `namesIn` keeps strings only, so a malformed `fields` entry cannot
    // accidentally satisfy a condition. The shape error itself belongs to the
    // decoder.
    const errors = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        fields: [{ label: 'Status' }],
        conditions: [{ field: 'status', operator: 'is', value: 'open' }],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('status')
  })

  test('leaves every OTHER type alone, even carrying the same two arrays', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'container',
          fields: [{ name: 'status' }],
          conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
        })
      )
    ).toEqual([])
  })

  test('finds an offender nested inside another component', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'container',
        children: [
          { type: 'text', content: 'one' },
          {
            type: 'filter-bar',
            fields: [{ name: 'status' }],
            conditions: [{ field: 'amount', operator: 'gt', value: 100 }],
          },
        ],
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('pages[0].components[0].children[1]')
  })
})

describe('kpi: sparkline conflicts with the system arm of dataSource', () => {
  test('a sparkline beside a system binding is refused, naming both halves', () => {
    const errors = validateComponentXorRules(
      configWith({
        type: 'kpi',
        dataSource: { system: { endpoint: '/api/admin/tables/overview', valuePath: 'totals' } },
        sparkline: { field: 'amount', groupBy: 'created_at' },
      })
    )
    expect(errors).toHaveLength(1)
    // Both halves by name: a refusal that says only "invalid" leaves the author
    // guessing which of the two declarations to remove.
    expect(errors[0]).toMatch(/sparkline/i)
    expect(errors[0]).toMatch(/system/i)
  })

  test('the same sparkline over a TABLE binding is untouched', () => {
    // The whole reason this is not an ordinary XOR on the two top-level names:
    // `dataSource` is not the problem, one arm of it is.
    expect(
      validateComponentXorRules(
        configWith({
          type: 'kpi',
          dataSource: { table: 'orders' },
          sparkline: { field: 'amount', groupBy: 'created_at' },
        })
      )
    ).toEqual([])
  })

  test('either half alone is fine', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'kpi',
          dataSource: { system: { endpoint: '/api/admin/tables/overview', valuePath: 'totals' } },
        })
      )
    ).toEqual([])
    expect(
      validateComponentXorRules(
        configWith({ type: 'kpi', sparkline: { field: 'amount', groupBy: 'created_at' } })
      )
    ).toEqual([])
  })

  test('an explicit undefined on either half is not a declaration', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'kpi',
          dataSource: { system: undefined },
          sparkline: { field: 'amount', groupBy: 'created_at' },
        })
      )
    ).toEqual([])
    expect(
      validateComponentXorRules(
        configWith({
          type: 'kpi',
          dataSource: { system: { endpoint: '/x', valuePath: 'a' } },
          sparkline: undefined,
        })
      )
    ).toEqual([])
  })

  test('leaves every OTHER type alone, carrying the same two keys', () => {
    expect(
      validateComponentXorRules(
        configWith({
          type: 'chart',
          dataSource: { system: { endpoint: '/x', valuePath: 'a' } },
          sparkline: { field: 'amount', groupBy: 'created_at' },
        })
      )
    ).toEqual([])
  })

  test('every arm-conflict rule names a type the union still accepts', () => {
    const accepted = acceptedTypes()
    expect(COMPONENT_ARM_CONFLICT_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
    expect(COMPONENT_ARM_CONFLICT_RULES.length).toBeGreaterThan(0)
  })
})

describe('one of two keys: filter-bar fields / fieldsFrom, search-input scope / publishes', () => {
  test('refuses a filter-bar declaring both, and one declaring neither', () => {
    const both = validateComponentXorRules(
      configWith({
        type: 'filter-bar',
        publishes: { bindTo: 'c' },
        fields: [{ name: 'a' }],
        fieldsFrom: { table: 't' },
      })
    )
    expect(both).toHaveLength(1)
    expect(both[0]).toContain('`fieldsFrom`')
    const neither = validateComponentXorRules(
      configWith({ type: 'filter-bar', publishes: { bindTo: 'c' } })
    )
    expect(neither).toHaveLength(1)
    expect(neither[0]).toContain('neither `fields` nor `fieldsFrom`')
  })

  test('accepts a filter-bar holding only an online choice', () => {
    expect(
      validateComponentXorRules(
        configWith({ type: 'filter-bar', publishes: { bindTo: 'c' }, online: {} })
      )
    ).toEqual([])
  })

  test('refuses a search-input with both scope and publishes, or neither', () => {
    expect(
      validateComponentXorRules(
        configWith({ type: 'search-input', scope: 'page', publishes: { bindTo: 'c', param: 'q' } })
      )
    ).toHaveLength(1)
    const neither = validateComponentXorRules(configWith({ type: 'search-input' }))
    expect(neither[0]).toContain('neither `scope: page` nor `publishes`')
  })

  test('accepts a box declaring exactly one', () => {
    expect(validateComponentXorRules(configWith({ type: 'search-input', scope: 'page' }))).toEqual(
      []
    )
    expect(
      validateComponentXorRules(
        configWith({ type: 'search-input', publishes: { bindTo: 'c', param: 'q' } })
      )
    ).toEqual([])
  })

  test('every one-of rule names a type the union still accepts', () => {
    const accepted = acceptedTypes()
    expect(COMPONENT_ONE_OF_RULES.filter((rule) => !accepted.has(rule.type))).toEqual([])
  })
})

describe("dataSource.mine — the reader's own row", () => {
  const mine = { table: 'completions', link: 'lesson', user: 'member', as: 'done' }
  const lessons = { name: 'lessons', fields: [{ name: 'title' }, { name: 'position' }] }
  const appWith = (component: unknown, tables: readonly unknown[] = [lessons]) => ({
    name: 'probe',
    tables,
    pages: [{ name: 'home', path: '/', components: [component] }],
  })

  test('accepts the join on a list, a gallery and a progress bar', () => {
    for (const type of ['list', 'gallery', 'progress'])
      expect(
        validateComponentXorRules(appWith({ type, dataSource: { table: 'lessons', mine } }))
      ).toEqual([])
  })

  test('refuses it on any other component, naming mine and the three that honour it', () => {
    const errors = validateComponentXorRules(
      appWith({ type: 'table', dataSource: { table: 'lessons', mine } })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`dataSource.mine`')
    expect(errors[0]).toContain('a list, a gallery or a progress bar')
  })

  test('refuses an alias spelling a field of the bound table', () => {
    const errors = validateComponentXorRules(
      appWith({ type: 'list', dataSource: { table: 'lessons', mine: { ...mine, as: 'title' } } })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`dataSource.mine.as: title` is also a field of `lessons`')
  })

  test('refuses it on a list whose items come from listDisplay.itemTemplate, naming both keys', () => {
    const errors = validateComponentXorRules(
      appWith({
        type: 'list',
        dataSource: { table: 'lessons', mine },
        listDisplay: { itemTemplate: { title: '$record.title' } },
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('`dataSource.mine`')
    expect(errors[0]).toContain('`listDisplay.itemTemplate`')
  })
})

describe('a progress bar bound to records', () => {
  const bound = { type: 'progress', dataSource: { table: 'lessons' } }

  test('refuses a written progressValue or progressMax beside a dataSource, naming both', () => {
    const value = validateComponentXorRules(configWith({ ...bound, progressValue: 40 }))
    expect(value).toHaveLength(1)
    expect(value[0]).toContain('both `progressValue` and `dataSource`')
    const max = validateComponentXorRules(configWith({ ...bound, progressMax: 100 }))
    expect(max[0]).toContain('both `progressMax` and `dataSource`')
  })

  test('accepts the binding alone, and the written bar alone', () => {
    expect(validateComponentXorRules(configWith(bound))).toEqual([])
    expect(
      validateComponentXorRules(
        configWith({ type: 'progress', progressValue: 40, progressMax: 100 })
      )
    ).toEqual([])
  })
})

describe('an avatar group read from records', () => {
  const bound = { type: 'avatar', dataSource: { table: 'attendances' }, userField: 'attendee' }

  test('refuses two sources of members, naming both', () => {
    expect(
      validateComponentXorRules(configWith({ ...bound, items: [{ label: 'Ada' }] }))[0]
    ).toContain('both `items` and `dataSource`')
    expect(
      validateComponentXorRules(configWith({ ...bound, users: '$record.speakers' }))[0]
    ).toContain('both `users` and `dataSource`')
    expect(
      validateComponentXorRules(
        configWith({ type: 'avatar', items: [{ label: 'Ada' }], users: '$record.speakers' })
      )[0]
    ).toContain('both `items` and `users`')
  })

  test('refuses a dataSource without userField, naming userField', () => {
    const errors = validateComponentXorRules(
      configWith({ type: 'avatar', dataSource: { table: 'attendances' } })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('without `userField`')
  })

  test('accepts each source alone', () => {
    expect(validateComponentXorRules(configWith(bound))).toEqual([])
    expect(
      validateComponentXorRules(configWith({ type: 'avatar', users: '$record.speakers' }))
    ).toEqual([])
  })
})
