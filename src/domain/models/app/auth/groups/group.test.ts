/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { GroupSchema, GroupNameSchema } from './group'

describe('GroupNameSchema', () => {
  const decode = Schema.decodeUnknownSync(GroupNameSchema)

  test('accepts lowercase alphanumeric with hyphens', () => {
    expect(decode('marketing')).toBe('marketing')
    expect(decode('dev-team')).toBe('dev-team')
    expect(decode('project-alpha')).toBe('project-alpha')
    expect(decode('a')).toBe('a')
    expect(decode('team123')).toBe('team123')
  })

  test('rejects uppercase names', () => {
    expect(() => decode('Marketing')).toThrow()
    expect(() => decode('DEV-TEAM')).toThrow()
  })

  test('rejects names starting with number', () => {
    expect(() => decode('123team')).toThrow()
  })

  test('rejects names starting with hyphen', () => {
    expect(() => decode('-team')).toThrow()
  })

  test('rejects empty string', () => {
    expect(() => decode('')).toThrow()
  })

  test('rejects names with spaces', () => {
    expect(() => decode('my team')).toThrow()
  })

  test('rejects names with special characters', () => {
    expect(() => decode('team_one')).toThrow()
    expect(() => decode('team.one')).toThrow()
  })
})

describe('GroupSchema', () => {
  const decode = Schema.decodeUnknownSync(GroupSchema)

  test('accepts minimal group (name only)', () => {
    const result = decode({ name: 'marketing' })
    expect(result.name).toBe('marketing')
    expect(result.description).toBeUndefined()
    expect(result.maxMembers).toBeUndefined()
  })

  test('accepts group with description', () => {
    const result = decode({
      name: 'finance',
      description: 'Finance team with access to financial data',
    })
    expect(result.name).toBe('finance')
    expect(result.description).toBe('Finance team with access to financial data')
  })

  test('accepts group with maxMembers', () => {
    const result = decode({
      name: 'project-alpha',
      description: 'Cross-functional team',
      maxMembers: 50,
    })
    expect(result.maxMembers).toBe(50)
  })

  test('accepts a group with a label', () => {
    const result = decode({ name: 'equipe-a', label: 'Équipe A' })
    expect(result.label).toBe('Équipe A')
  })

  test('rejects an empty label', () => {
    expect(() => decode({ name: 'equipe-a', label: '' })).toThrow()
  })

  test('accepts maxMembers of 1', () => {
    const result = decode({ name: 'solo', maxMembers: 1 })
    expect(result.maxMembers).toBe(1)
  })

  test('rejects maxMembers of 0', () => {
    expect(() => decode({ name: 'team', maxMembers: 0 })).toThrow()
  })

  test('rejects negative maxMembers', () => {
    expect(() => decode({ name: 'team', maxMembers: -1 })).toThrow()
  })

  test('rejects non-integer maxMembers', () => {
    expect(() => decode({ name: 'team', maxMembers: 2.5 })).toThrow()
  })

  test('rejects missing name', () => {
    expect(() => decode({ description: 'No name' })).toThrow()
  })
})
