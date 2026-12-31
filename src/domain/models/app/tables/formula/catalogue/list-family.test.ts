/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { matchAll } from '@/domain/kernel/matching/linear-pattern'
import { compilePattern, isProgram } from '@/domain/kernel/matching/linear-pattern-program'
import { textStepsOf } from './formula-text-service'
import { bool, tooLong, txt, wrongType } from './formula-value'
import { LIST_FAMILY } from './list-family'

describe('the list family answers its golden cases', () => {
  for (const entry of LIST_FAMILY) {
    test(entry.name, () => {
      for (const each of entry.golden) {
        expect(entry.implement(each.args), JSON.stringify(each.args)).toEqual(each.expected)
      }
    })
  }
})

const regexEntry = (name: string) => {
  const found = LIST_FAMILY.find((each) => each.name === name)
  if (found === undefined) throw new Error(`no entry ${name}`)
  return found
}

/** A meter that grants every request and records it. */
const recordingMeter = () => {
  const asked: number[] = []
  return { asked, meter: { take: (steps: number) => (asked.push(steps), true) } }
}

/** A meter holding `budget` steps, refusing (and counting nothing) past it. */
const budgetMeter = (budget: number) => {
  const state = { left: budget, granted: 0 }
  return {
    state,
    meter: {
      take: (steps: number) => {
        if (steps > state.left) return false
        state.left -= steps
        state.granted += steps
        return true
      },
    },
  }
}

/** The steps the kernel matcher spends running `pattern` over `text`, unbounded. */
const matcherSteps = (pattern: string, text: string): number => {
  const program = compilePattern(pattern, false)
  if (!isProgram(program)) throw new Error(`not a program: ${pattern}`)
  const spent = { steps: 0 }
  const outcome = matchAll(program, text, (steps) => ((spent.steps += steps), true))
  expect(outcome).not.toBe('over')
  return spent.steps
}

/**
 * Asked before any slow input is run: the family draws from the meter. On an
 * implementation that ignores the meter this fails at once, so a slow pattern
 * is never handed to a backtracking engine by this file.
 */
const expectFamilyDrawsFromTheMeter = () => {
  const { asked, meter } = recordingMeter()
  regexEntry('REGEX_MATCH').implement([txt('ab'), txt('a')], meter)
  expect(asked.length).toBeGreaterThan(0)
}

describe('the regular-expression family runs on the linear matcher under the step counter', () => {
  test('REGEX_MATCH of .*a.*a.*a.*b over 600 a is FALSE, drawing at most one counter step per 32 matcher steps', () => {
    expectFamilyDrawsFromTheMeter()
    const pattern = '.*a.*a.*a.*b'
    const text = 'a'.repeat(600)
    const { asked, meter } = recordingMeter()
    expect(regexEntry('REGEX_MATCH').implement([txt(text), txt(pattern)], meter)).toEqual(
      bool(false)
    )
    const drawn = asked.reduce((sum, steps) => sum + steps, 0)
    expect(drawn).toBeGreaterThan(0)
    expect(drawn).toBeLessThanOrEqual(Math.ceil(matcherSteps(pattern, text) / 32))
  })

  test('REGEX_MATCH of (a|a)+$ over 22 a then b is FALSE, drawing at most one counter step per 32 matcher steps', () => {
    expectFamilyDrawsFromTheMeter()
    const pattern = '(a|a)+$'
    const text = `${'a'.repeat(22)}b`
    const { asked, meter } = recordingMeter()
    expect(regexEntry('REGEX_MATCH').implement([txt(text), txt(pattern)], meter)).toEqual(
      bool(false)
    )
    const drawn = asked.reduce((sum, steps) => sum + steps, 0)
    expect(drawn).toBeGreaterThan(0)
    expect(drawn).toBeLessThanOrEqual(Math.ceil(matcherSteps(pattern, text) / 32))
  })

  test('with a counter holding 10 steps, REGEX_MATCH of .*a.*a.*a.*b answers the over-budget error and no value', () => {
    expectFamilyDrawsFromTheMeter()
    const { state, meter } = budgetMeter(10)
    const result = regexEntry('REGEX_MATCH').implement(
      [txt('a'.repeat(600)), txt('.*a.*a.*a.*b')],
      meter
    )
    expect(result.kind).toBe('error')
    expect(state.granted).toBeLessThanOrEqual(10)
  })

  test('REGEX_REPLACE expands numbered captures over the match', () => {
    expect(
      regexEntry('REGEX_REPLACE').implement([
        txt('2024-11-16'),
        txt(String.raw`(\d+)-(\d+)-(\d+)`),
        txt('$3/$2/$1'),
      ])
    ).toEqual(txt('16/11/2024'))
  })

  test('REGEX_REPLACE keeps named captures, the whole match and the escaped dollar', () => {
    expect(
      regexEntry('REGEX_REPLACE').implement([
        txt('ab-cd'),
        txt(String.raw`(?<x>\w+)-(\w+)`),
        txt('$2.$<x>|$&|$$'),
      ])
    ).toEqual(txt('cd.ab|ab-cd|$'))
  })

  test('REGEX_MATCH of a Unicode property the matcher does not read is a value error', () => {
    expect(regexEntry('REGEX_MATCH').implement([txt('é'), txt(String.raw`\p{L}`)])).toEqual(
      wrongType()
    )
  })

  test('a pattern past the matcher program ceiling is a value error, without matching', () => {
    const pattern = 'a{1000}a{1000}a{100}'
    expect(compilePattern(pattern, false)).toBe('tooLarge')
    expect(regexEntry('REGEX_MATCH').implement([txt('a'.repeat(2100)), txt(pattern)])).toEqual(
      wrongType()
    )
  })

  test('no formula source compiles an author pattern on the JavaScript engine', async () => {
    const root = join(import.meta.dir, '..')
    const offenders: string[] = []
    for await (const path of new Bun.Glob('**/*.ts').scan(root)) {
      if (path.endsWith('.test.ts')) continue
      const source = await Bun.file(join(root, path)).text()
      if (/new RegExp\(\s*(?!['"])/.test(source)) offenders.push(path)
    }
    expect(offenders).toEqual([])
  })
})

describe('a replacement is capped and charged as the text functions are', () => {
  test('a result past the text cap is too long, and nothing is charged for producing it', () => {
    const text = 'a'.repeat(200)
    const template = 'b'.repeat(200)
    const { asked, meter } = recordingMeter()
    const result = regexEntry('REGEX_REPLACE').implement(
      [txt(text), txt('a'), txt(template)],
      meter
    )
    expect(result).toEqual(tooLong())
    // 163 matches fit under the cap (32,600 code points); the 164th is charged for its
    // walk of the template, measured past the cap, and never built.
    const walked = Math.floor((32 * 1024) / template.length) + 1
    const drawn = asked.reduce((sum, steps) => sum + steps, 0)
    expect(drawn).toBe(
      Math.ceil(matcherSteps('a', text) / 32) + walked * textStepsOf(template.length)
    )
  })

  test('one match whose replacement repeats the after-match text past the cap is too long', () => {
    const text = 'a'.repeat(200)
    const { asked, meter } = recordingMeter()
    const result = regexEntry('REGEX_REPLACE').implement(
      [txt(text), txt('^a'), txt("$'".repeat(200))],
      meter
    )
    expect(result).toEqual(tooLong())
    expect(Math.max(...asked)).toBeLessThan(textStepsOf(32 * 1024))
  })

  test('each match is charged for walking the replacement template', () => {
    const template = '#'.repeat(100)
    const text = 'x'.repeat(10)
    const { asked, meter } = recordingMeter()
    regexEntry('REGEX_REPLACE').implement([txt(text), txt('x'), txt(template)], meter)
    const drawn = asked.reduce((sum, steps) => sum + steps, 0)
    expect(drawn).toBeGreaterThanOrEqual(10 * textStepsOf(template.length))
  })

  test('an ordinary replacement is charged at least what its result costs', () => {
    const { asked, meter } = recordingMeter()
    const result = regexEntry('REGEX_REPLACE').implement(
      [txt('a1b22c333'), txt('[0-9]+'), txt('#####')],
      meter
    )
    expect(result).toEqual(txt('a#####b#####c#####'))
    const drawn = asked.reduce((sum, steps) => sum + steps, 0)
    expect(drawn).toBeGreaterThanOrEqual(textStepsOf('a#####b#####c#####'.length))
  })

  test('a meter that refuses the result answers the wrong type, never a partial text', () => {
    const { meter } = budgetMeter(
      Math.ceil(matcherSteps('[0-9]+', 'a1b22') / 32) + 2 * textStepsOf('#'.length)
    )
    expect(
      regexEntry('REGEX_REPLACE').implement([txt('a1b22'), txt('[0-9]+'), txt('#')], meter)
    ).toEqual(wrongType())
  })
})

/** The arguments of a file function called on the file value `value`. */
const file = (value: string) => [txt(value)]

describe('a file function reads the JSON a file value holds', () => {
  const fileName = regexEntry('GET_FILE_VISIBLE_NAME')

  test('reads the member it names, blank when the value lacks it', () => {
    expect(fileName.implement(file('{"name":"invoice.pdf"}'))).toEqual(txt('invoice.pdf'))
    expect(fileName.implement(file('{"size":3}'))).toEqual({ kind: 'blank' })
    expect(fileName.implement(file('["invoice.pdf"]'))).toEqual({ kind: 'blank' })
    expect(fileName.implement(file('7'))).toEqual({ kind: 'blank' })
  })

  test('answers the wrong type for text that is no JSON, and for the JSON null', () => {
    expect(fileName.implement(file('invoice.pdf'))).toEqual(wrongType())
    expect(fileName.implement(file('null'))).toEqual(wrongType())
  })
})
