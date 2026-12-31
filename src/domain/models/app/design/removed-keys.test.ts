/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { migrationHintForRemovedKey } from './removed-keys'
import { TYPE_SCALE_STEPS, TypeScaleStepsSchema } from './type-scale'
import { DesignSchema } from '.'

/**
 * These messages are strings ABOUT the schema, so nothing types them against
 * it. The suite is what holds them true: the first block below re-reads every
 * `design.<key>` a message names out of `DesignSchema.fields`, which is the
 * assertion that catches a later rename turning this guidance into a lie.
 */
/**
 * Every `design.<segment>` a message points the author AT, deduplicated.
 *
 * Anchored on the two ways a destination is introduced — `→` in the
 * member lists and "is now" in the prose — so the REMOVED spelling a message
 * names as the offence (`design.theme`, `design.scales`) is not mistaken for
 * a destination and does not have to be excluded by name.
 */
const namedDesignKeys = (message: string): readonly string[] =>
  Array.from(
    new Set(Array.from(message.matchAll(/(?:→|is now) `design\.([a-zA-Z]+)/g), (m) => m[1] ?? ''))
  )

const everyMessage = (): readonly string[] =>
  [
    migrationHintForRemovedKey('', 'theme'),
    migrationHintForRemovedKey('design', 'theme'),
    migrationHintForRemovedKey('design', 'scales'),
    migrationHintForRemovedKey('design', 'borderRadius'),
    migrationHintForRemovedKey('design', 'shadows'),
    migrationHintForRemovedKey('design', 'fonts'),
    migrationHintForRemovedKey('design', 'animations'),
    migrationHintForRemovedKey('design.typeScale', 'h1'),
  ].flatMap((m) => (m === undefined ? [] : [m]))

describe('migrationHintForRemovedKey', () => {
  test('every destination key a message names is a real key of DesignSchema', () => {
    const declared = new Set(Object.keys(DesignSchema.fields))
    const named = new Set(everyMessage().flatMap(namedDesignKeys))

    // Non-vacuous: the messages must actually name several keys, or an empty
    // set would satisfy the subset check while proving nothing.
    expect(named.size).toBeGreaterThanOrEqual(10)
    expect(Array.from(named).filter((key) => !declared.has(key))).toEqual([])
  })

  test('the removed root block names every member destination', () => {
    const message = migrationHintForRemovedKey('', 'theme')
    expect(message).toContain('`theme` has been removed')
    for (const destination of [
      '`design.colors`',
      '`design.darkColors`',
      '`design.typeScale.families`',
      '`design.spacing`',
      '`design.radius`',
      '`design.elevation`',
      '`design.breakpoints`',
      '`design.colorScheme`',
      '`design.baseline`',
      '`design.motion.durations`',
      '`design.motion.easings`',
      '`design.motion.keyframes`',
      '`design.motion.animations`',
    ]) {
      expect(message).toContain(destination)
    }
  })

  test('design.theme names itself, so the author knows which of the two they wrote', () => {
    const nested = migrationHintForRemovedKey('design', 'theme')
    expect(nested).toContain('`design.theme` has been removed')
    expect(nested).not.toContain('`theme` has been removed')
  })

  test('design.codeBlock says it has been removed and points at design.code.tokens', () => {
    const message = migrationHintForRemovedKey('design', 'codeBlock')
    expect(message).toContain('`design.codeBlock` has been removed')
    expect(message).toContain('`github-light`')
    expect(message).toContain('`github-dark`')
    expect(message).toContain('use `design.code.tokens`')
    expect(message).not.toContain('no replacement is needed')
  })

  test('the removed token block says its codeBlock member is gone, not moved', () => {
    const message = migrationHintForRemovedKey('', 'theme')
    expect(message).toContain('codeBlock     → removed')
    expect(message).not.toContain('`design.codeBlock`')
  })

  test('design.scales says what moved AND what has no replacement', () => {
    const message = migrationHintForRemovedKey('design', 'scales')
    expect(message).toContain('`design.spacing`')
    expect(message).toContain('`design.motion.durations`')
    expect(message).toContain('`design.motion.easings`')
    expect(message).toContain('have no replacement')
    expect(message).toContain('fontSizes, fontWeights, lineHeights and letterSpacings')
  })

  test('a CSS-property spelling is redirected to the purpose key it became', () => {
    expect(migrationHintForRemovedKey('design', 'borderRadius')).toContain('`design.radius`')
    expect(migrationHintForRemovedKey('design', 'shadows')).toContain('`design.elevation`')
    expect(migrationHintForRemovedKey('design', 'fonts')).toContain('`design.typeScale.families`')
    expect(migrationHintForRemovedKey('design', 'animations')).toContain(
      '`design.motion.animations`'
    )
  })

  /**
   * A left-hand side rewritten with the right-hand one would read
   * "`design.elevation` is now `design.elevation`". It reads as a message and
   * helps nobody, and no type can catch it.
   */
  test('no message renames a key to itself', () => {
    for (const [key, message] of [
      ['borderRadius', migrationHintForRemovedKey('design', 'borderRadius')],
      ['shadows', migrationHintForRemovedKey('design', 'shadows')],
      ['fonts', migrationHintForRemovedKey('design', 'fonts')],
    ] as const) {
      expect(message).toBeDefined()
      expect(message).toMatch(new RegExp('^`' + key + '` is now `design\\.'))
    }
  })

  test('every rung of the real step ladder is redirected under steps', () => {
    expect(TYPE_SCALE_STEPS.length).toBeGreaterThanOrEqual(10)
    for (const rung of TYPE_SCALE_STEPS) {
      expect(migrationHintForRemovedKey('design.typeScale', rung)).toBe(
        `\`design.typeScale.${rung}\` is now \`design.typeScale.steps.${rung}\`. ` +
          'Every rung lives under `steps`; `families` names the faces.'
      )
    }
  })

  /**
   * The redirect above iterates `TYPE_SCALE_STEPS`, which is itself
   * `Object.keys(TypeScaleStepsSchema.fields)`. This pins that the two are the
   * SAME list rather than two lists kept in step by hand, so a rung added to
   * the Struct is redirected without anyone editing `removed-keys.ts`.
   */
  test('the rung set is DERIVED from the step Struct, not hand-listed', () => {
    expect(TYPE_SCALE_STEPS).toEqual(
      Object.keys(TypeScaleStepsSchema.fields) as readonly (typeof TYPE_SCALE_STEPS)[number][]
    )
    expect(new Set(TYPE_SCALE_STEPS).size).toBe(TYPE_SCALE_STEPS.length)
  })

  test('a key this module has nothing to say about yields undefined', () => {
    expect(migrationHintForRemovedKey('design', 'colors')).toBeUndefined()
    expect(migrationHintForRemovedKey('design', 'typoed')).toBeUndefined()
    expect(migrationHintForRemovedKey('', 'tables')).toBeUndefined()
  })

  test('accentBudget on a zone entry says the key is gone and needs no replacement', () => {
    expect(migrationHintForRemovedKey('design.zones[2]', 'accentBudget')).toContain(
      'Delete the key'
    )
    expect(migrationHintForRemovedKey('design', 'accentBudget')).toBeUndefined()
  })

  test('the path selects the message, so a removed name elsewhere is not claimed', () => {
    // `theme` is a live key in other positions (a Shiki theme name, a per-form
    // theme). Claiming those would be worse than saying nothing.
    expect(migrationHintForRemovedKey('design.codeBlock', 'theme')).toBeUndefined()
    expect(migrationHintForRemovedKey('forms.0.display', 'theme')).toBeUndefined()
    expect(migrationHintForRemovedKey('pages.0', 'h1')).toBeUndefined()
  })
})
