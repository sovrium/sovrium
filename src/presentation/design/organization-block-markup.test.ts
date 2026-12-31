/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { computePartButtonClasses } from './button-variant-classes'
import { cn } from './class-merge'
import { answerButtonClasses, pendingProps, renderSpinner } from './organization-block-markup'
import { pendingControlProps } from './pending-state'
import { renderSpinnerMark } from './spinner-mark'

const sorted = (classes: string): readonly string[] => classes.split(' ').toSorted()

test('a button that waits says so and spins as every other of the product', () => {
  expect(pendingProps(true)).toEqual(pendingControlProps(true))
  expect(pendingProps(false)).toEqual(pendingControlProps(false))
  expect(renderToStaticMarkup(renderSpinner())).toBe(renderToStaticMarkup(renderSpinnerMark()))
})

test('the button that answers a dialog gives way where its label is long', () => {
  const variants = ['default', 'destructive'] as const
  variants.forEach((variant) => {
    const given = cn(computePartButtonClasses({ variant }), 'min-w-0 shrink')
    expect(sorted(answerButtonClasses(variant))).toEqual(sorted(given))
  })
})
