/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { generateColumnDefinition } from './sql-generators'

// These cases assert PostgreSQL DDL, so each names the engine. The SQLite
// branch is covered by the dialect-aware DDL/CRUD smoke test.

describe('sql-generators', () => {
  describe('generateColumnDefinition', () => {
    test('a duration is an INTEGER count of seconds with a numeric default on PostgreSQL', () => {
      const field = { name: 'rest_time', type: 'duration', default: 600 }

      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      expect(result).toBe('rest_time INTEGER DEFAULT 600')
      expect(result).not.toContain('INTERVAL')
    })

    test('a datetime default written $now or now is the moment of writing on both engines', () => {
      for (const spelling of ['$now', 'now']) {
        const field = { name: 'signed_at', type: 'datetime', default: spelling }
        expect(generateColumnDefinition(field as any, { dialect: 'postgres' })).toContain(
          'DEFAULT NOW()'
        )
        const sqlite = generateColumnDefinition(field as any, { dialect: 'sqlite' })
        expect(sqlite).toContain('DEFAULT (')
        expect(sqlite).not.toContain("'$now'")
      }
    })

    test('a date default written $today or today is the day of writing', () => {
      for (const spelling of ['$today', 'today']) {
        const field = { name: 'opened_on', type: 'date', default: spelling }
        expect(generateColumnDefinition(field as any, { dialect: 'postgres' })).toContain(
          'DEFAULT CURRENT_DATE'
        )
      }
    })

    test("a date default written in the field's format is stored as the ISO date it names", () => {
      const field = {
        name: 'returns_on',
        type: 'date',
        format: 'DD/MM/YYYY',
        default: '15/03/2026',
      }
      for (const dialect of ['postgres', 'sqlite'] as const) {
        expect(generateColumnDefinition(field as any, { dialect })).toContain(
          "DEFAULT '2026-03-15'"
        )
      }
    })

    test('a text default of now stays text', () => {
      const field = { name: 'note', type: 'single-line-text', default: '$now' }
      expect(generateColumnDefinition(field as any, { dialect: 'postgres' })).toContain("'$now'")
    })

    test('generates definition for simple text field', () => {
      // Given

      const field = {
        name: 'title',
        type: 'single-line-text',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('title VARCHAR(255)')
    })

    test('generates definition for required field with NOT NULL', () => {
      // Given

      const field = {
        name: 'title',
        type: 'single-line-text',
        required: true,
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('title VARCHAR(255) NOT NULL')
    })

    test('generates definition for field with default value', () => {
      // Given

      const field = {
        name: 'status',
        type: 'single-line-text',
        default: 'draft',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe("status VARCHAR(255) DEFAULT 'draft'")
    })

    test('generates definition for checkbox field with boolean default', () => {
      // Given

      const field = {
        name: 'active',
        type: 'checkbox',
        default: true,
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('active BOOLEAN DEFAULT true')
    })

    test('generates SERIAL for autonumber field', () => {
      // Given

      const field = {
        name: 'order_number',
        type: 'autonumber',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('order_number SERIAL NOT NULL')
    })

    test('generates SERIAL for integer primary key', () => {
      // Given

      const field = {
        name: 'id',
        type: 'integer',
      }

      // When
      const result = generateColumnDefinition(field as any, {
        dialect: 'postgres',
        isPrimaryKey: true,
      })

      // Then
      expect(result).toBe('id SERIAL PRIMARY KEY')
    })

    test('generates definition for created-at with CURRENT_TIMESTAMP', () => {
      // Given

      const field = {
        name: 'created_at',
        type: 'created-at',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP')
    })

    test('generates definition for updated-at with CURRENT_TIMESTAMP', () => {
      // Given

      const field = {
        name: 'updated_at',
        type: 'updated-at',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP')
    })

    test('generates definition for created-by as NOT NULL when auth configured (default)', () => {
      // Given

      const field = {
        name: 'created_by',
        type: 'created-by',
      }

      // When — default hasAuthConfig is true
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('created_by TEXT NOT NULL')
    })

    test('generates definition for created-by as nullable when auth NOT configured', () => {
      // Given

      const field = {
        name: 'created_by',
        type: 'created-by',
      }

      // When — hasAuthConfig explicitly false
      const result = generateColumnDefinition(field as any, {
        dialect: 'postgres',
        hasAuthConfig: false,
      })

      // Then
      expect(result).toBe('created_by TEXT')
    })

    test('generates definition for updated-by as nullable (NULL until first update)', () => {
      // Given

      const field = {
        name: 'updated_by',
        type: 'updated-by',
      }

      // When — default hasAuthConfig is true
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then — updated-by is always nullable (only set on UPDATE, not INSERT)
      expect(result).toBe('updated_by TEXT')
    })

    test('generates definition for updated-by as nullable when auth NOT configured', () => {
      // Given

      const field = {
        name: 'updated_by',
        type: 'updated-by',
      }

      // When — hasAuthConfig explicitly false
      const result = generateColumnDefinition(field as any, {
        dialect: 'postgres',
        hasAuthConfig: false,
      })

      // Then
      expect(result).toBe('updated_by TEXT')
    })

    test('generates definition for deleted-by as nullable (no NOT NULL)', () => {
      // Given

      const field = {
        name: 'deleted_by',
        type: 'deleted-by',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('deleted_by TEXT')
    })

    test('generates GENERATED column for formula field', () => {
      // Given

      const field = {
        name: 'total',
        type: 'formula',
        formula: 'price * quantity',
        resultType: 'decimal',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('total DECIMAL GENERATED ALWAYS AS (price * quantity) STORED')
    })

    test('generates GENERATED column for formula with integer result', () => {
      // Given

      const field = {
        name: 'count',
        type: 'formula',
        formula: 'items + 1',
        resultType: 'integer',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('count INTEGER GENERATED ALWAYS AS (items + 1) STORED')
    })

    test('generates GENERATED column with TEXT default for formula without resultType', () => {
      // Given

      const field = {
        name: 'computed',
        type: 'formula',
        formula: 'value',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe('computed TEXT GENERATED ALWAYS AS (value) STORED')
    })

    test('auto-detects TEXT[] for STRING_TO_ARRAY formula without array resultType', () => {
      // Given
      const field = {
        name: 'parts',
        type: 'formula',
        formula: "STRING_TO_ARRAY(text, ',')",
        resultType: 'text',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe("parts TEXT[] GENERATED ALWAYS AS (STRING_TO_ARRAY(text, ',')) STORED")
    })

    test('does not add duplicate [] when resultType already specifies array', () => {
      // Given
      const field = {
        name: 'items',
        type: 'formula',
        formula: "STRING_TO_ARRAY(data, ';')",
        resultType: 'text[]',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe("items TEXT[] GENERATED ALWAYS AS (STRING_TO_ARRAY(data, ';')) STORED")
    })

    test('handles STRING_TO_ARRAY with string[] resultType', () => {
      // Given
      const field = {
        name: 'values',
        type: 'formula',
        formula: "STRING_TO_ARRAY(field, ',')",
        resultType: 'string[]',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      // `values` is a SQL keyword, so the column name is quoted
      expect(result).toBe(
        `"values" TEXT[] GENERATED ALWAYS AS (STRING_TO_ARRAY(field, ',')) STORED`
      )
    })

    test('translates SUBSTR in formula with array detection', () => {
      // Given
      const field = {
        name: 'parts',
        type: 'formula',
        formula: "STRING_TO_ARRAY(SUBSTR(text, 1, 10), ',')",
        resultType: 'text',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then
      expect(result).toBe(
        "parts TEXT[] GENERATED ALWAYS AS (STRING_TO_ARRAY(SUBSTRING(text FROM 1 FOR 10), ',')) STORED"
      )
    })

    test('generates GENERATED column for nested function calls', () => {
      // Given
      const field = {
        name: 'result',
        type: 'formula',
        formula: 'ROUND(SQRT(ABS(value)), 2)',
        resultType: 'decimal',
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'postgres' })

      // Then: ROUND with SQRT requires NUMERIC cast because SQRT returns double precision
      expect(result).toBe(
        'result DECIMAL GENERATED ALWAYS AS (ROUND((SQRT(ABS(value)))::NUMERIC, 2)) STORED'
      )
    })
  })
})
