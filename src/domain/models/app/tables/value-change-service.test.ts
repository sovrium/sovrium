/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hasEffect,
  lossesToCount,
  sameChoice,
  takenValueOf,
  valueChangeOf,
  valueFamilyOf,
  type FieldShape,
} from './value-change-service'

const select = (options: readonly unknown[], more: FieldShape = {}): FieldShape => ({
  type: 'single-select',
  options,
  ...more,
})
const tags = (options: readonly unknown[], more: FieldShape = {}): FieldShape => ({
  type: 'multi-select',
  options,
  ...more,
})
const typed = (type: string, more: FieldShape = {}): FieldShape => ({ type, ...more })

const outcome = (before: FieldShape, after: FieldShape, held: string) =>
  valueChangeOf(before, after)?.outcomeOf(held)

const kept = (becomes: string) => ({ becomes, lost: false, blocked: false })
/** Lost in part: the nearest value stays. */
const cut = (becomes: string) => ({ becomes, lost: true, inPart: true as const, blocked: false })
const cleared = { becomes: undefined, lost: true, blocked: false }

describe('a list of choices', () => {
  test('a choice still offered is kept, one that is gone leaves nothing', () => {
    const before = select(['Email', 'Call'])
    const after = select(['Email'])
    expect(outcome(before, after, 'Email')).toEqual(kept('Email'))
    expect(outcome(before, after, 'Call')).toEqual(cleared)
  })

  test('a detail that must be filled takes its default, or blocks the change without one', () => {
    const before = select(['New', 'Won'], { required: true, default: 'New' })
    expect(outcome(before, select(['New'], { required: true, default: 'New' }), 'Won')).toEqual({
      becomes: 'New',
      lost: true,
      blocked: false,
    })
    expect(outcome(before, select(['New'], { required: true }), 'Won')).toEqual({
      becomes: undefined,
      lost: true,
      blocked: true,
    })
  })

  test('other capitals or accents name the same choice', () => {
    const change = [select(['Call', 'Réglé']), select(['CALL', 'regle'])] as const
    expect(outcome(...change, 'Call')).toEqual(kept('CALL'))
    expect(outcome(...change, 'Réglé')).toEqual(kept('regle'))
  })

  test('another punctuation is another choice', () => {
    expect(sameChoice(['C++'], 'c')).toBeUndefined()
    expect(sameChoice(['by hand', 'By hand'], 'By hand')).toBe('By hand')
  })

  test('an entry that is gone leaves a list, which keeps the others', () => {
    const before = tags(['Red', 'Blue'])
    const after = tags(['Blue'])
    expect(outcome(before, after, '["Red","Blue"]')).toEqual({ ...kept('["Blue"]'), lost: true })
    expect(outcome(before, after, '["Blue"]')).toEqual(kept('["Blue"]'))
    expect(outcome(before, after, '["Red"]')).toEqual(cleared)
    expect(outcome(before, after, '[]')).toEqual(kept('[]'))
  })

  test('a list of choices written as objects is read by its values', () => {
    const before = select([{ value: 'Open', color: '#fff' }, 'Done'])
    expect(outcome(before, select([{ value: 'Open' }]), 'Done')).toEqual(cleared)
  })

  test('choices added, reordered or relabelled change no value', () => {
    expect(valueChangeOf(select(['A', 'B']), select(['B', 'C', 'A']))).toBeUndefined()
    expect(valueChangeOf(select(['A']), typed('status', { options: ['A'] }))).toBeUndefined()
  })
})

describe('another kind of value', () => {
  test('a number keeps what reads as one', () => {
    const change = [typed('long-text'), typed('decimal')] as const
    expect(outcome(...change, ' 42 ')).toEqual(kept('42'))
    expect(outcome(...change, '-3.5')).toEqual(kept('-3.5'))
    expect(outcome(...change, 'hello')).toEqual(cleared)
    expect(outcome(...change, 'NaN')).toEqual(cleared)
  })

  test('a whole number is read from text as written, and takes the nearest to a number', () => {
    expect(outcome(typed('email'), typed('integer'), '3.9')).toEqual(cleared)
    expect(outcome(typed('email'), typed('integer'), '007')).toEqual(kept('7'))
    expect(outcome(typed('decimal'), typed('duration'), '3.50')).toEqual(cut('4'))
    expect(outcome(typed('decimal'), typed('integer'), '-1.5')).toEqual(cut('-2'))
    expect(outcome(typed('decimal'), typed('integer'), '5e-05')).toEqual(cut('0'))
    expect(
      ['1.0', '3.00', '12'].map((held) => outcome(typed('currency'), typed('progress'), held))
    ).toEqual(['1', '3', '12'].map(kept))
    expect(outcome(typed('checkbox'), typed('integer'), 'true')).toEqual(kept('1'))
  })

  test('a number outside the bounds of the detail does not fit it', () => {
    const rating = typed('rating', { max: 5 })
    expect(outcome(typed('decimal'), rating, '4')).toEqual(kept('4'))
    expect(outcome(typed('decimal'), rating, '9')).toEqual(cleared)
    expect(outcome(typed('decimal'), rating, '0')).toEqual(cleared)
    expect(outcome(typed('decimal'), typed('progress'), '140')).toEqual(cleared)
  })

  test('a day keeps a day, however it is written, and never a phrase', () => {
    const change = [typed('long-text'), typed('date')] as const
    expect(outcome(...change, '2026-12-01')).toEqual(kept('2026-12-01'))
    expect(outcome(...change, '2026-02-30')).toEqual(cleared)
    expect(outcome(...change, 'soon')).toEqual(cleared)
    expect(outcome(typed('datetime'), typed('date'), '2026-12-01T22:30:00.000Z')).toEqual(
      cut('2026-12-01')
    )
    expect(outcome(typed('datetime'), typed('date'), '2026-12-01T00:00:00.000Z')).toEqual(
      kept('2026-12-01')
    )
    expect(outcome(typed('integer'), typed('date'), '20261201')).toEqual(cleared)
  })

  test('a moment and an hour are read the way they are stored', () => {
    expect(outcome(typed('date'), typed('datetime'), '2026-12-01')).toEqual(
      kept('2026-12-01T00:00:00.000Z')
    )
    expect(outcome(typed('single-line-text'), typed('time'), '8:05')).toEqual(kept('08:05:00'))
    expect(outcome(typed('datetime'), typed('time'), '2026-12-01T22:30:00.000Z')).toEqual(
      cut('22:30:00')
    )
  })

  test('a text that holds a moment keeps its day, its hour lost unless it is midnight in UTC', () => {
    const outcomes = (from: FieldShape, ...held: readonly string[]) =>
      held.map((each) => outcome(from, typed('date'), each))
    const midnights = ['2026-01-02T00:00:00Z', '2026-01-02 00:00', '2026-01-02T00:00:00.000+00:00']
    const hours = ['2026-01-02T03:04Z', '2026-01-02 03:04:05', '2026-01-02T00:00:01']
    for (const from of [typed('long-text'), select([...midnights, ...hours])]) {
      expect(outcomes(from, ...midnights)).toEqual(midnights.map(() => kept('2026-01-02')))
      expect(outcomes(from, ...hours)).toEqual(hours.map(() => cut('2026-01-02')))
    }
    expect(outcomes(typed('url'), '2026-01-02T00:00:00+02:00')).toEqual([cut('2026-01-01')])
  })

  test('yes and no are read from their spellings, and from 1 and 0 alone among numbers', () => {
    const change = [typed('single-line-text'), typed('checkbox')] as const
    expect(['yes', 'TRUE', 'on', '1'].map((held) => outcome(...change, held)?.becomes)).toEqual([
      '1',
      '1',
      '1',
      '1',
    ])
    expect(['no', 'off', 'f', '0'].map((held) => outcome(...change, held)?.becomes)).toEqual([
      '0',
      '0',
      '0',
      '0',
    ])
    expect(outcome(...change, 'maybe')).toEqual(cleared)
    expect(outcome(typed('decimal'), typed('checkbox'), '2')).toEqual(cleared)
  })

  test('a text holds everything', () => {
    const text = typed('long-text')
    expect(outcome(tags(['Red', 'Blue']), text, '["Red","Blue"]')).toEqual(kept('Red, Blue'))
    expect(outcome(typed('decimal'), text, '42.0000')).toEqual(kept('42'))
    expect(outcome(typed('checkbox'), text, '0')).toEqual(kept('false'))
    expect(outcome(select(['Call']), text, 'Call')).toEqual(kept('Call'))
  })

  test('a choice is read from a text that names one', () => {
    expect(outcome(typed('long-text'), select(['Call']), 'call')).toEqual(kept('Call'))
    expect(outcome(typed('long-text'), select(['Call']), 'Visit')).toEqual(cleared)
    expect(outcome(tags(['A', 'B']), select(['A', 'B']), '["A","B"]')).toEqual(cleared)
    expect(outcome(select(['A']), tags(['A']), 'A')).toEqual(kept('["A"]'))
  })

  test('a blank text is nothing, and no loss', () => {
    expect(outcome(typed('long-text'), typed('decimal'), '  ')).toEqual({
      becomes: undefined,
      lost: false,
      blocked: false,
    })
  })

  test('a required detail takes a default it can hold, never one it cannot', () => {
    const after = (start: unknown) => typed('decimal', { required: true, default: start })
    expect(outcome(typed('long-text'), after(0), 'hello')?.becomes).toBe('0')
    expect(outcome(typed('long-text'), after('later'), 'hello')?.blocked).toBe(true)
  })
})

/** Texts, and choices, of every sort another kind may read. */
const WORDS = [
  ...['Paid', 'hello, you', 'yes', 'off', '1', '007', ' 4 ', '3.0', '1e3', '19.99', '-0.5'],
  ...['2026-01-02', '2026-01-02T00:00:00Z', '2026-01-02T02:00:00+02:00', '2026-01-02T24:00'],
  ...['2026-01-02T03:04', '2026-01-02 03:04:05', '2026-01-02T03:04:05.123456Z'],
  ...['2026-01-02T23:30:00-05:00', '08:05', '8:05:30.5', '08:05:30.123456', '24:00'],
  ...['[1]', '["New","Won"]', '[]'],
]

/** Each kind of value, a detail of it, and what its records hold. */
const FAMILIES = [
  { shape: typed('long-text'), values: WORDS },
  { shape: select(WORDS), values: WORDS },
  { shape: tags(WORDS), values: [...WORDS.map((one) => JSON.stringify([one])), '["1","Paid"]'] },
  { shape: typed('integer'), values: ['0', '1', '42', '-7'] },
  { shape: typed('decimal'), values: ['0', '1.0000', '3.00', '19.99', '-2.5', '1000000.5'] },
  { shape: typed('checkbox'), values: ['1', '0', 'true', 'false'] },
  { shape: typed('date'), values: ['2026-01-02', '1999-12-31'] },
  {
    shape: typed('datetime'),
    values: [
      ...['2026-01-02T00:00:00.000Z', '2026-01-02T03:04:05.000Z'],
      ...['2026-01-02T03:04:05.250Z', '2026-01-02T03:04:05.123456Z'],
    ],
  },
  { shape: typed('time'), values: ['00:00:00', '08:05:00', '08:05:30.5', '08:05:30.123456'] },
] as const

/** The digits of a fraction, without the zeros that say nothing. */
const digitsOf = (fraction = ''): string => fraction.replace(/0+$/, '')

/** The moment a text names, to the last digit typed: a day is its first moment in UTC. */
const momentOf = (text: string): readonly string[] => {
  const said = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d)(:\d\d)?(?:\.(\d+))?(Z|[+-]\d\d:\d\d)?)?$/.exec(
    text
  )
  if (said === null) return []
  const [, day, clock = '00:00', seconds = ':00', fraction, zone = 'Z'] = said
  return [`${String(Date.parse(`${String(day)}T${clock}${seconds}${zone}`))}.${digitsOf(fraction)}`]
}

const clockOf = (text: string): readonly string[] => {
  const said = /^(\d?\d):(\d\d)(?::(\d\d)(?:\.(\d+))?)?$/.exec(text)
  if (said === null) return []
  const [, hours, minutes, seconds = '00', fraction] = said
  return [`${String(Number(hours))}:${String(minutes)}:${seconds}.${digitsOf(fraction)}`]
}

const YES_NO = new Map([
  ...['1', 'true', 'yes'].map((said) => [said, 'yes'] as const),
  ...['0', 'false', 'off'].map((said) => [said, 'no'] as const),
])

/** The one text a list of choices reads as: its entries, joined. */
const joined = (held: string): string => (JSON.parse(held) as readonly string[]).join(', ')

/** Everything a text may be read as: two values are one when they share a reading. */
const readingsOf = (text: string): readonly string[] => {
  const said = text.trim().toLowerCase()
  const number = said === '' ? Number.NaN : Number(said)
  return [
    `text ${said}`,
    ...(Number.isNaN(number) ? [] : [`number ${String(number)}`]),
    ...(YES_NO.has(String(Number.isNaN(number) ? said : number))
      ? [`yes or no ${String(YES_NO.get(String(Number.isNaN(number) ? said : number)))}`]
      : []),
    ...momentOf(text.trim()).map((moment) => `moment ${moment}`),
    ...clockOf(text.trim()).map((clock) => `clock ${clock}`),
  ]
}

/** The same for what a detail of `shape` holds: a list is one under several choices alone. */
const readingsUnder = (shape: FieldShape, held: string): readonly string[] =>
  readingsOf(shape['type'] === 'multi-select' && held.startsWith('[') ? joined(held) : held)

interface HeldUnder {
  readonly from: FieldShape
  readonly to: FieldShape
  readonly held: string
  /** The kinds the value went through, named. */
  readonly through?: string
}

const nameOf = (shape: FieldShape): string => String(shape['type'])

const isChosen = (shape: FieldShape): boolean => nameOf(shape).endsWith('-select')

/** What a change does to a value: loses it, keeps it, or cuts it and says nothing. */
const verdictOf = ({ from, to, held, through = nameOf(from) }: HeldUnder) => {
  const { becomes, lost } = outcome(from, to, held)!
  const read = new Set([
    ...readingsUnder(from, held),
    // A list left under another kind comes back as a list, or as the one choice it holds.
    ...(isChosen(to) && held.startsWith('[') ? readingsOf(joined(held)) : []),
  ])
  const same = becomes !== undefined && readingsUnder(to, becomes).some((one) => read.has(one))
  return {
    how: lost ? 'lost' : same ? 'kept' : 'cut in silence',
    said: `${through} to ${nameOf(to)}: ${held} becomes ${String(becomes)}`,
  }
}

const othersThan = (one: (typeof FAMILIES)[number]) => FAMILIES.filter((each) => each !== one)

const cutInSilence = (seen: readonly ReturnType<typeof verdictOf>[]) =>
  seen.filter(({ how }) => how === 'cut in silence').map(({ said }) => said)

describe('every change of kind', () => {
  test('counts as lost each value it does not keep whole', () => {
    const seen = FAMILIES.flatMap((before) =>
      othersThan(before).flatMap((after) =>
        before.values.map((held) => verdictOf({ from: before.shape, to: after.shape, held }))
      )
    )
    expect(cutInSilence(seen)).toEqual([])
    // Both verdicts are met often enough for the test to have read something.
    const counted = Map.groupBy(seen, ({ how }) => how)
    expect(counted.get('kept')?.length).toBeGreaterThan(150)
    expect(counted.get('lost')?.length).toBeGreaterThan(150)
  })

  test('counts as lost each value it does not keep whole, one its own kind cannot read included', () => {
    const seen = FAMILIES.flatMap((first) =>
      othersThan(first).flatMap((second) => {
        // SQLite may leave these under the second kind as they were typed.
        const typedStill = first.values.filter(
          (held) => outcome(first.shape, second.shape, held)?.lost
        )
        return othersThan(second).flatMap((third) =>
          typedStill.map((held) =>
            verdictOf({
              ...{ from: second.shape, to: third.shape, held },
              through: `${nameOf(first.shape)} to ${nameOf(second.shape)}`,
            })
          )
        )
      })
    )
    expect(cutInSilence(seen)).toEqual([])
    const counted = Map.groupBy(seen, ({ how }) => how)
    expect(counted.get('kept')?.length).toBeGreaterThan(1000)
    expect(counted.get('lost')?.length).toBeGreaterThan(1000)
  })

  test('gives back whole a value the kind between could not read', () => {
    // Neither database starts on a value that is not among the choices of a single one.
    const leaving = FAMILIES.filter(({ shape }) => nameOf(shape) !== 'single-select')
    const back = FAMILIES.flatMap((first) =>
      leaving
        .filter((each) => each !== first)
        .flatMap((between) =>
          first.values
            .filter((held) => {
              const there = outcome(first.shape, between.shape, held)!
              return there.lost && there.inPart !== true
            })
            .map((held) => ({ first, between, held }))
        )
    )
    const changed = back.flatMap(({ first, between, held }) => {
      const returned = { from: between.shape, to: first.shape, held }
      // Digits finer than the millisecond are counted, as in any text.
      const inPart = outcome(returned.from, returned.to, held)?.inPart === true
      const { how, said } = verdictOf(returned)
      return how === 'kept' || inPart ? [] : [`${nameOf(first.shape)}, ${said}`]
    })
    expect(changed).toEqual([])
    expect(back.length).toBeGreaterThan(200)
  })
})

describe('a choice spelled like a list', () => {
  const spelled = select(['[1]', '[2]', 'a'])

  test('is the choice it is, made a text or when another choice goes', () => {
    expect(outcome(spelled, typed('long-text'), '[1]')).toEqual(kept('[1]'))
    expect(outcome(spelled, select(['[1]', '[2]']), '[1]')).toEqual(kept('[1]'))
    expect(outcome(spelled, select(['[2]', 'a']), '[1]')).toEqual(cleared)
    expect(outcome(spelled, tags(['[1]']), '[1]')).toEqual(kept('["[1]"]'))
    expect(outcome(spelled, tags(['1']), '[1]')).toEqual(cleared)
  })
})

describe('a value its own kind cannot read', () => {
  test('is kept whole by a kind that reads the text held', () => {
    expect(outcome(typed('checkbox'), typed('decimal'), '19.99')).toEqual(kept('19.99'))
    expect(outcome(typed('checkbox'), typed('long-text'), '42')).toEqual(kept('42'))
    expect(outcome(tags(['New']), select(['New']), 'New')).toEqual(kept('New'))
    expect(outcome(typed('date'), tags(['New']), '["New"]')).toEqual(kept('["New"]'))
  })

  test('stays a text character for character, one that looks like a list included', () => {
    for (const held of ['[1]', '["New","Won"]', '["New"]', '[]', '[ 1, 2 ]'])
      for (const between of ['date', 'time', 'checkbox', 'integer'])
        expect(outcome(typed(between), typed('long-text'), held)).toEqual(kept(held))
  })

  test('is read as a list of choices when none of them goes, and counted otherwise', () => {
    const both = tags(['New', 'Won'])
    expect(outcome(typed('date'), both, '["New","Won"]')).toEqual(kept('["New","Won"]'))
    expect(outcome(typed('date'), select(['New']), '["New"]')).toEqual(kept('New'))
    expect(outcome(typed('date'), tags(['["New"]']), '["New"]')).toEqual(kept('["[\\"New\\"]"]'))
    expect(outcome(typed('date'), both, '["New","Gone"]')).toEqual(cleared)
    expect(outcome(typed('date'), both, '["New","New"]')).toEqual(cleared)
    expect(outcome(typed('date'), select(['New', 'Won']), '["New","Won"]')).toEqual(cleared)
  })

  test('is no blank when it is spelled as an empty list, which several choices hold as nothing', () => {
    expect(outcome(typed('date'), tags(['New']), '[]')).toEqual(kept('[]'))
    for (const after of [typed('datetime'), typed('integer'), select(['New'])])
      expect(outcome(typed('date'), after, '[]')).toEqual(cleared)
    const blank = { becomes: undefined, lost: false, blocked: false }
    expect(outcome(tags(['New']), typed('date'), '[]')).toEqual(blank)
  })

  test('is counted when the new kind cannot read it, or only in part', () => {
    expect(outcome(typed('checkbox'), typed('integer'), '19.99')).toEqual(cleared)
    expect(outcome(tags(['New']), select(['New']), 'abc')).toEqual(cleared)
    expect(outcome(typed('date'), typed('checkbox'), 'soon')).toEqual(cleared)
    expect(outcome(typed('time'), typed('date'), '2026-01-02T03:04:05Z')).toEqual(cut('2026-01-02'))
  })

  test('is taken by a change that clears it, a yes/no included', () => {
    expect(takenValueOf(typed('checkbox'), typed('rating', { max: 5 }), '42')).toEqual({
      left: undefined,
    })
    expect(takenValueOf(typed('checkbox'), typed('decimal'), '42')).toEqual({ left: undefined })
    expect(takenValueOf(typed('checkbox'), typed('long-text'), '1')).toBeUndefined()
  })
})

describe('what is not read here', () => {
  test('a change within one kind, and one from or to a link, a person or a file', () => {
    expect(valueChangeOf(typed('single-line-text'), typed('email'))).toBeUndefined()
    expect(valueChangeOf(typed('relationship'), typed('long-text'))).toBeUndefined()
    expect(valueChangeOf(typed('long-text'), typed('user'))).toBeUndefined()
    expect(valueFamilyOf(typed('long-text', { translatable: true }))).toBeUndefined()
    expect(valueFamilyOf(typed('constructor'))).toBeUndefined()
  })
})

describe('hasEffect', () => {
  test('a blank text that becomes a number is emptied, and is no loss', () => {
    const blank = outcome(typed('long-text'), typed('decimal'), ' ')!
    expect(hasEffect(blank, 'emptied')).toBe(true)
    expect(hasEffect(blank, 'lost')).toBe(false)
  })

  test('a value nothing can replace is lost and blocks the change', () => {
    const gone = outcome(
      select(['A', 'B'], { required: true }),
      select(['A'], { required: true }),
      'B'
    )!
    expect(hasEffect(gone, 'lost')).toBe(true)
    expect(hasEffect(gone, 'blocked')).toBe(true)
    expect(hasEffect(gone, 'cleared')).toBe(true)
    expect(hasEffect(gone, 'inPart')).toBe(false)
  })

  test('a value kept in part is lost, neither cleared nor emptied', () => {
    const rounded = valueChangeOf(typed('decimal'), typed('integer'))!.outcomeOf('19.99')
    const effects = ['lost', 'inPart', 'cleared', 'emptied', 'blocked'] as const
    expect(effects.filter((that) => hasEffect(rounded, that))).toEqual(['lost', 'inPart'])
  })
})

const counts = (before: string, after: string) => lossesToCount(typed(before), typed(after))

describe('lossesToCount', () => {
  test('counts the values kept in part apart, for the changes that may keep one', () => {
    expect(counts('percentage', 'rating')).toEqual(['cleared', 'inPart'])
    expect(counts('status', 'date')).toEqual(['cleared', 'inPart'])
    expect(counts('time', 'date')).toEqual(['cleared', 'inPart'])
    expect(counts('long-text', 'integer')).toEqual(['lost'])
    expect(counts('decimal', 'currency')).toEqual(['lost'])
  })
})

describe('takenValueOf', () => {
  test('a dropped choice is taken, and nothing stands in its place', () => {
    expect(takenValueOf(select(['A', 'B']), select(['A']), 'B')).toEqual({ left: undefined })
    expect(takenValueOf(select(['A', 'B']), select(['A']), 'A')).toBeUndefined()
  })

  test('the default that took its place is what an undo finds there', () => {
    const more = { required: true, default: 'New' }
    expect(takenValueOf(select(['New', 'Won'], more), select(['New'], more), 'Won')).toEqual({
      left: 'New',
    })
  })

  test('a list that lost one entry is found with the others', () => {
    expect(takenValueOf(tags(['Red', 'Blue']), tags(['Blue']), '["Red","Blue"]')).toEqual({
      left: '["Blue"]',
    })
  })

  test('a value the way back gives again is not taken; one it spells otherwise is', () => {
    const toNumber = [typed('long-text'), typed('decimal')] as const
    expect(takenValueOf(...toNumber, '42')).toBeUndefined()
    expect(takenValueOf(...toNumber, 'hello')).toEqual({ left: undefined })
    expect(takenValueOf(typed('long-text'), typed('integer'), '042')).toEqual({ left: '42' })
    expect(takenValueOf(typed('decimal'), typed('integer'), '19.99')).toEqual({ left: '20' })
  })
})
