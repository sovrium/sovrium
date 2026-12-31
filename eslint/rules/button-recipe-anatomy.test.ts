/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import rule from './button-recipe-anatomy'

/**
 * Behavioural contract for `sovrium/button-recipe-anatomy`. The config carries
 * an explicit `files` glob and the TypeScript parser with JSX on: without the
 * glob a `.tsx` filename lints nothing and every silence below passes
 * vacuously, which the harness test guards against.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.tsx'],
    plugins: { sovrium: { rules: { 'button-recipe-anatomy': rule } } },
    rules: { 'sovrium/button-recipe-anatomy': 'error' },
    languageOptions: {
      parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
      ecmaVersion: 2022 as const,
      sourceType: 'module' as const,
    },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string): readonly string[] => {
  const messages = linter.verify(source, config, 'src/presentation/islands/probe.tsx')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => m.messageId ?? '?')
}

describe('harness', () => {
  test('the fixture path is actually linted', () => {
    expect(idsOf(`const a = <button className={computeButtonDefaultClasses()} />`)).toEqual([
      'missingAnatomy',
    ])
  })
})

describe('missing anatomy', () => {
  test('flags each recipe drawn with no slot', () => {
    expect(
      idsOf(`const a = <>
        <button className={computeButtonDefaultClasses({ size: 'sm' })} />
        <button className={computePartButtonClasses({ variant: 'ghost' })} />
        <button type="submit" className={computeSubmitButtonClasses(variant)} />
        <button className={joinPartButtonClasses(PART_BUTTON_OUTLINE, PART_BUTTON_SM)} />
      </>`)
    ).toEqual(['missingAnatomy', 'missingAnatomy', 'missingAnatomy', 'missingAnatomy'])
  })

  test('finds the recipe inside a template literal, a merge call and a conditional', () => {
    expect(
      idsOf(`const a = <>
        <button className={\`\${computeButtonDefaultClasses()} w-full\`} />
        <button className={resolveClasses(computeButtonDefaultClasses(), extra)} />
        <button className={part('submit', computeSubmitButtonClasses(v))} />
        <button className={on ? computePartButtonClasses() : 'x'} />
      </>`)
    ).toEqual(['missingAnatomy', 'missingAnatomy', 'missingAnatomy', 'missingAnatomy'])
  })

  test('follows a const declared in the same file', () => {
    expect(
      idsOf(`const CLEAR = computePartButtonClasses({ variant: 'ghost', size: 'sm' })
        const WIDE = \`\${CLEAR} w-full\`
        const a = <button className={WIDE} />`)
    ).toEqual(['missingAnatomy'])
  })
})

describe('missing or wrong size', () => {
  test('flags a small recipe stamped as a button with no size', () => {
    expect(
      idsOf(
        `const a = <button data-slot="button" className={computePartButtonClasses({ variant: 'ghost', size: 'sm' })} />`
      )
    ).toEqual(['missingSize'])
  })

  test('flags a small recipe from a same-file const stamped with no size', () => {
    expect(
      idsOf(`const SAVE = computePartButtonClasses({ size: 'sm' })
        const a = <button data-slot="button" className={SAVE} />`)
    ).toEqual(['missingSize'])
  })

  test('flags a stamped size that is not the one the recipe draws', () => {
    expect(
      idsOf(
        `const a = <button data-slot="button" data-size="sm" className={computeButtonDefaultClasses()} />`
      )
    ).toEqual(['wrongSize'])
  })

  test('flags a helper spread naming another size than the recipe', () => {
    expect(
      idsOf(
        `const a = <button {...buttonSlotAttributes()} className={computeButtonDefaultClasses({ size: 'icon-xs' })} />`
      )
    ).toEqual(['wrongSize'])
  })
})

describe('silent', () => {
  test('on the helper spread at the right size, before or after the class', () => {
    expect(
      idsOf(`const a = <>
        <button {...buttonSlotAttributes('sm')} className={computeButtonDefaultClasses({ size: 'sm' })} />
        <button className={computeButtonDefaultClasses()} {...buttonSlotAttributes()} />
      </>`)
    ).toEqual([])
  })

  test('on a literal stamp at the right size', () => {
    expect(
      idsOf(
        `const a = <button data-slot="button" data-size="icon-xs" className={computePartButtonClasses({ variant: 'ghost', size: 'icon-xs' })} />`
      )
    ).toEqual([])
  })

  test('on a default-size recipe stamped with the slot alone: an absent size is the default', () => {
    expect(
      idsOf(`const a = <button data-slot="button" className={computeButtonDefaultClasses()} />`)
    ).toEqual([])
  })

  test('on any other spread: a hoisted stamp may live in another file', () => {
    expect(
      idsOf(
        `const a = <button {...SUBMIT_BUTTON_PARTS} className={computeButtonDefaultClasses()} />`
      )
    ).toEqual([])
  })

  test('on another anatomy slot, the deliberate exceptions', () => {
    expect(
      idsOf(`const a = <>
        <button data-slot="popover-trigger" className={computeButtonDefaultClasses()} />
        <button data-slot="alert-dialog-cancel" className={computeButtonDefaultClasses({ variant: 'outline' })} />
        <button data-slot="reorderable-list-handle" className={computePartButtonClasses({ size: 'icon-xs' })} />
        <button data-slot={slot} className={computeButtonDefaultClasses()} />
      </>`)
    ).toEqual([])
  })

  test('on a stamped size that differs when the class adds to the recipe (a raised small button)', () => {
    expect(
      idsOf(
        `const a = <button data-slot="button" data-size="default" className={\`\${computeButtonDefaultClasses({ size: 'sm' })} h-8\`} />`
      )
    ).toEqual([])
  })

  test('on a size the rule cannot read: computed, or a fab', () => {
    expect(
      idsOf(`const a = <>
        <button data-slot="button" className={computeButtonDefaultClasses({ size })} />
        <button data-slot="button" className={computeButtonDefaultClasses({ variant: 'fab', size: 'sm' })} />
        <button data-slot="button" data-size={size} className={computeButtonDefaultClasses({ size: 'sm' })} />
      </>`)
    ).toEqual([])
  })

  test('on a className with no recipe, and on a recipe imported from another file', () => {
    expect(
      idsOf(`import { PRIMARY_BUTTON } from './comment-button-classes'
        const a = <>
          <button className="px-2" />
          <button className={PRIMARY_BUTTON} />
        </>`)
    ).toEqual([])
  })
})
