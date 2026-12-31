/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  generateKeyframes,
  generateAnimationClass,
  processAnimationConfigObject,
  processAnimationEntry,
  generateMotionStyles,
} from './animation-styles-generator'
import type { Design } from '@/domain/models/app/design'
import type { AnimationConfigObject } from '@/domain/models/app/design/motion'

describe('Animation Styles Generator', () => {
  describe('generateKeyframes', () => {
    test('generates basic keyframes', () => {
      const keyframes = {
        '0%': { opacity: '0' },
        '100%': { opacity: '1' },
      }

      const result = generateKeyframes('fade-in', keyframes)

      expect(result).toContain('@keyframes fade-in')
      expect(result).toContain('0% { opacity: 0; }')
      expect(result).toContain('100% { opacity: 1; }')
    })

    test('generates keyframes with multiple properties', () => {
      const keyframes = {
        '0%': { opacity: '0', transform: 'translateY(-10px)' },
        '100%': { opacity: '1', transform: 'translateY(0)' },
      }

      const result = generateKeyframes('slide-in', keyframes)

      expect(result).toContain('@keyframes slide-in')
      expect(result).toContain('opacity: 0;')
      expect(result).toContain('transform: translateY(-10px);')
      expect(result).toContain('opacity: 1;')
      expect(result).toContain('transform: translateY(0);')
    })

    test('generates keyframes with color token references', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      const keyframes = {
        '0%': { color: '$colors.primary' },
        '100%': { color: '#ffffff' },
      }

      const result = generateKeyframes('color-change', keyframes, design)

      expect(result).toContain('@keyframes color-change')
      expect(result).toContain('color: #3b82f6;')
      expect(result).toContain('color: #ffffff;')
    })

    test('generates keyframes with multiple steps', () => {
      const keyframes = {
        '0%': { opacity: '0' },
        '50%': { opacity: '0.5' },
        '75%': { opacity: '0.75' },
        '100%': { opacity: '1' },
      }

      const result = generateKeyframes('multi-step', keyframes)

      expect(result).toContain('0% {')
      expect(result).toContain('50% {')
      expect(result).toContain('75% {')
      expect(result).toContain('100% {')
    })

    test('handles empty keyframes object', () => {
      const keyframes = {}

      const result = generateKeyframes('empty', keyframes)

      expect(result).toContain('@keyframes empty')
    })

    test('handles numeric property values', () => {
      const keyframes = {
        '0%': { opacity: 0 },
        '100%': { opacity: 1 },
      }

      const result = generateKeyframes('numeric', keyframes)

      expect(result).toContain('opacity: 0;')
      expect(result).toContain('opacity: 1;')
    })
  })

  describe('generateAnimationClass', () => {
    test('generates animation class with default values', () => {
      const result = generateAnimationClass('fade-in')

      expect(result).toBe('.animate-fade-in { animation: fade-in 300ms ease 0ms; }')
    })

    test('generates animation class with custom duration', () => {
      const result = generateAnimationClass('fade-in', '500ms')

      expect(result).toContain('animation: fade-in 500ms ease 0ms')
    })

    test('generates animation class with custom easing', () => {
      const result = generateAnimationClass('fade-in', '300ms', 'ease-in-out')

      expect(result).toContain('animation: fade-in 300ms ease-in-out 0ms')
    })

    test('generates animation class with custom delay', () => {
      const result = generateAnimationClass('fade-in', '300ms', 'ease', '100ms')

      expect(result).toContain('animation: fade-in 300ms ease 100ms')
    })

    test('generates animation class with all custom values', () => {
      const result = generateAnimationClass(
        'slide-in',
        '1s',
        'cubic-bezier(0.4, 0, 0.2, 1)',
        '200ms'
      )

      expect(result).toBe(
        '.animate-slide-in { animation: slide-in 1s cubic-bezier(0.4, 0, 0.2, 1) 200ms; }'
      )
    })
  })

  describe('an animation may share its name with a motion member', () => {
    test('`duration` is an ordinary animation name', () => {
      // `motion` gives the duration ladder its own member, so an animation may
      // be called `duration`.
      const result = generateMotionStyles({ animations: { duration: true } })

      expect(result).toContain('@keyframes duration')
      expect(result).toContain('.animate-duration')
    })
  })

  describe('processAnimationConfigObject', () => {
    test('processes animation with keyframes', () => {
      const config: AnimationConfigObject = {
        keyframes: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        duration: '500ms',
        easing: 'ease-in',
      }

      const result = processAnimationConfigObject('fade-in', config)

      expect(result).toHaveLength(2)
      expect(result[0]).toContain('@keyframes fade-in')
      expect(result[1]).toContain('.animate-fade-in')
      expect(result[1]).toContain('500ms')
      expect(result[1]).toContain('ease-in')
    })

    test('returns only keyframes when enabled is false', () => {
      const config: AnimationConfigObject = {
        keyframes: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        enabled: false,
      }

      const result = processAnimationConfigObject('fade-in', config)

      expect(result).toHaveLength(1)
      expect(result[0]).toContain('@keyframes fade-in')
    })

    test('returns empty array when no keyframes', () => {
      const config: AnimationConfigObject = {
        duration: '500ms',
      }

      const result = processAnimationConfigObject('fade-in', config)

      expect(result).toHaveLength(0)
    })

    test('includes delay in animation class', () => {
      const config: AnimationConfigObject = {
        keyframes: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        duration: '300ms',
        easing: 'ease',
        delay: '100ms',
      }

      const result = processAnimationConfigObject('delayed', config)

      expect(result).toHaveLength(2)
      expect(result[1]).toContain('100ms')
    })

    test('resolves token references in keyframes', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      const config: AnimationConfigObject = {
        keyframes: {
          '0%': { color: '$colors.primary' },
          '100%': { color: '#ffffff' },
        },
      }

      const result = processAnimationConfigObject('color-fade', config, design)

      expect(result[0]).toContain('#3b82f6')
    })
  })

  describe('processAnimationEntry', () => {
    test('treats a name shared with a motion member as an ordinary animation', () => {
      // `duration`, `easing` and `keyframes` have their own members, so an
      // animation may be called any of them, and none is skipped.
      expect(processAnimationEntry('duration', 'fade 1s ease')).toEqual([
        '.animate-duration { animation: fade 1s ease; }',
      ])
    })

    test('skips false boolean values', () => {
      const result = processAnimationEntry('fade-in', false)

      expect(result).toHaveLength(0)
    })

    test('converts string values to animation CSS class', () => {
      const result = processAnimationEntry('fade-in', 'some-string')

      expect(result).toHaveLength(1)
      expect(result[0]).toContain('.animate-fade-in')
      expect(result[0]).toContain('some-string')
    })

    test('processes object animation configs', () => {
      const config = {
        keyframes: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
      }

      const result = processAnimationEntry('fade-in', config)

      expect(result.length).toBeGreaterThan(0)
      expect(result[0]).toContain('@keyframes fade-in')
    })

    test('skips undefined values', () => {
      const result = processAnimationEntry('fade-in', undefined)

      expect(result).toHaveLength(0)
    })

    test('handles true boolean values with default keyframes', () => {
      // Boolean true generates default fade-in keyframes and animation class
      const result = processAnimationEntry('fade-in', true)

      expect(result).toHaveLength(2)
      expect(result[0]).toContain('@keyframes fade-in')
      expect(result[1]).toContain('.animate-fade-in')
    })
  })

  describe('generateMotionStyles', () => {
    test('returns empty string for undefined animations', () => {
      const result = generateMotionStyles(undefined)

      expect(result).toBe('')
    })

    test('returns empty string for empty animations object', () => {
      const result = generateMotionStyles({})

      expect(result).toBe('')
    })

    test('generates styles from nested keyframes tokens', () => {
      const motion = {
        keyframes: {
          'fade-in': {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
          'slide-up': {
            '0%': { transform: 'translateY(20px)' },
            '100%': { transform: 'translateY(0)' },
          },
        },
      }

      const result = generateMotionStyles(motion)

      expect(result).toContain('@keyframes fade-in')
      expect(result).toContain('@keyframes slide-up')
      expect(result).toContain('opacity: 0;')
      expect(result).toContain('transform: translateY(20px);')
    })

    test('generates styles from an animation with inline keyframes', () => {
      const animations = {
        'fade-in': {
          keyframes: {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
          duration: '500ms',
        },
      }

      const result = generateMotionStyles({ animations })

      expect(result).toContain('@keyframes fade-in')
      expect(result).toContain('.animate-fade-in')
      expect(result).toContain('500ms')
    })

    test('combines named keyframe blocks with per-animation inline ones', () => {
      const motion = {
        keyframes: {
          'nested-anim': {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
        },
        animations: {
          'legacy-anim': {
            keyframes: {
              '0%': { scale: '0' },
              '100%': { scale: '1' },
            },
          },
        },
      }

      const result = generateMotionStyles(motion)

      expect(result).toContain('@keyframes nested-anim')
      expect(result).toContain('@keyframes legacy-anim')
    })

    test('resolves token references in animations', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
        },
      }

      const motion = {
        keyframes: {
          'color-pulse': {
            '0%': { color: '$colors.primary' },
            '100%': { color: '#ffffff' },
          },
        },
      }

      const result = generateMotionStyles(motion, design)

      expect(result).toContain('#3b82f6')
      expect(result).toContain('#ffffff')
    })

    test('skips invalid keyframes entries', () => {
      const motion = {
        keyframes: {
          'valid-anim': {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
          'invalid-anim': 'not-an-object' as unknown as Record<string, unknown>,
        },
      }

      const result = generateMotionStyles(motion)

      expect(result).toContain('@keyframes valid-anim')
      expect(result).not.toContain('@keyframes invalid-anim')
    })

    test('handles disabled animations correctly', () => {
      const animations = {
        'enabled-anim': {
          keyframes: {
            '0%': { opacity: '0' },
            '100%': { opacity: '1' },
          },
        },
        'disabled-anim': {
          keyframes: {
            '0%': { scale: '0' },
            '100%': { scale: '1' },
          },
          enabled: false,
        },
      }

      const result = generateMotionStyles({ animations })

      // Enabled animation should have both keyframes and class
      expect(result).toContain('@keyframes enabled-anim')
      expect(result).toContain('.animate-enabled-anim')

      // Disabled animation should only have keyframes
      expect(result).toContain('@keyframes disabled-anim')
      expect(result).not.toContain('.animate-disabled-anim')
    })

    test('generates complete animation CSS with all features', () => {
      const design: Design = {
        colors: {
          primary: '#3b82f6',
          accent: '#10b981',
        },
      }

      const motion = {
        keyframes: {
          pulse: {
            '0%': { opacity: '1' },
            '50%': { opacity: '0.5' },
            '100%': { opacity: '1' },
          },
        },
        animations: {
          'fade-in': {
            keyframes: {
              '0%': { opacity: '0', color: '$colors.primary' },
              '100%': { opacity: '1', color: '$colors.accent' },
            },
            duration: '600ms',
            easing: 'ease-in-out',
            delay: '100ms',
          },
        },
      }

      const result = generateMotionStyles(motion, design)

      // Nested keyframes
      expect(result).toContain('@keyframes pulse')

      // Animation with token resolution
      expect(result).toContain('@keyframes fade-in')
      expect(result).toContain('#3b82f6')
      expect(result).toContain('#10b981')
      expect(result).toContain('.animate-fade-in')
      expect(result).toContain('600ms')
      expect(result).toContain('ease-in-out')
      expect(result).toContain('100ms')
    })
  })
})

describe('a crafted animation value cannot leave its rule', () => {
  const BREAKOUT = 'ease; } body { display: none } .x {'

  test('the shorthand string, duration, easing and delay', () => {
    const css = [
      ...processAnimationEntry('wiggle', BREAKOUT),
      generateAnimationClass('wiggle', BREAKOUT, BREAKOUT, BREAKOUT),
    ].join('\n')
    expect(css).not.toContain('} body {')
    expect(css.match(/(?<!\\)\}/g)?.length).toBe(2)
  })

  test('keyframe steps, properties and values', () => {
    const css = generateKeyframes('wiggle', {
      '0%': { opacity: BREAKOUT, 'color; } body { x': '1' },
      '50%; } body {': { opacity: '1' },
    })
    expect(css).not.toContain('} body {')
    expect(css.match(/(?<!\\)\}/g)?.length).toBe(3)
  })

  test('a valid animation writes the same shorthand as before', () => {
    expect(generateAnimationClass('fade-in', '500ms', 'ease-in-out')).toBe(
      '.animate-fade-in { animation: fade-in 500ms ease-in-out 0ms; }'
    )
  })
})
