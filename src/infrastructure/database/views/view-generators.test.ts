/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseDatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import { stampRecordLanguages } from '../sql/sql-translatable-columns'
import { generateViewSQL as generateViewSQLOn } from './view-generators'
import type { Table } from '@/domain/models/app/tables'
import type { View } from '@/domain/models/app/tables/views'

/**
 * The view statement on the engine the environment names when it is built, as
 * a migration on that engine would emit it: these cases switch engines by
 * setting `DATABASE_URL`, which the filter compilers beneath still read.
 */
const generateViewSQL = (table: Table, view: View): string =>
  generateViewSQLOn(table, view, parseDatabaseDialectConfig(process.env).dialect)

const viewWith = (filters: View['filters']): View => ({ id: 'v', name: 'V', filters })

const withDatabaseUrl = (url: string | undefined, run: () => void): void => {
  const previous = process.env['DATABASE_URL']
  if (url === undefined) delete process.env['DATABASE_URL']
  else process.env['DATABASE_URL'] = url
  try {
    run()
  } finally {
    if (previous === undefined) delete process.env['DATABASE_URL']
    else process.env['DATABASE_URL'] = previous
  }
}

describe('generateViewSQL', () => {
  const baseTable: Table = {
    id: 1,
    name: 'projects',
    fields: [
      { id: 1, name: 'id', type: 'integer', required: true },
      { id: 2, name: 'name', type: 'single-line-text' },
      { id: 3, name: 'status', type: 'single-line-text' },
      { id: 4, name: 'priority', type: 'integer' },
    ],
    primaryKey: { type: 'composite', fields: ['id'] },
  }

  describe('SQL Injection Prevention', () => {
    test('should escape single quotes in string values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'name',
              operator: 'equals',
              value: "Robert'); DROP TABLE projects; --",
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // Single quote should be escaped (doubled) - the entire malicious payload becomes a string literal
      expect(sql).toContain("name = 'Robert''); DROP TABLE projects; --'")
      // The payload is safely contained within quotes (not executable SQL)
      expect(sql).toBe(
        "CREATE VIEW test_view AS SELECT * FROM projects WHERE name = 'Robert''); DROP TABLE projects; --'"
      )
    })

    test('should handle multiple single quotes in value', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'description',
              operator: 'equals',
              value: "It's Alice's project",
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // Each single quote should be doubled
      expect(sql).toContain("description = 'It''s Alice''s project'")
    })

    test('should safely handle empty string', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: '',
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("status = ''")
    })
  })

  describe('Value Type Handling', () => {
    test('should handle string values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("status = 'active'")
    })

    test('should handle numeric values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'greaterThan',
              value: 2,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority > 2')
      // Numeric values should not be quoted
      expect(sql).not.toContain("priority > '2'")
    })

    test('should handle boolean values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'archived',
              operator: 'equals',
              value: true,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('archived = true')
    })

    test('should handle null values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'deleted_at',
              operator: 'equals',
              value: null,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('deleted_at = NULL')
    })

    test('should handle zero as numeric value', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'equals',
              value: 0,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority = 0')
    })

    test('should handle negative numbers', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'balance',
              operator: 'lessThan',
              value: -100,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('balance < -100')
    })

    test('should handle decimal numbers', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'price',
              operator: 'greaterThanOrEqual',
              value: 99.99,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('price >= 99.99')
    })
  })

  describe('Comparison Operators', () => {
    test('should generate in operator with array of values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'in',
              value: ['active', 'pending', 'review'],
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("status IN ('active', 'pending', 'review')")
    })

    test('should generate in operator with numeric array', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'in',
              value: [1, 2, 3],
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority IN (1, 2, 3)')
    })

    test('should generate in operator with mixed types', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'value',
              operator: 'in',
              value: ['text', 123, true],
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("value IN ('text', 123, true)")
    })

    test('should escape single quotes in in operator values', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'name',
              operator: 'in',
              value: ["Alice's project", "Bob's work"],
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("name IN ('Alice''s project', 'Bob''s work')")
    })

    test('should generate equals operator', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("status = 'active'")
    })

    test('should generate greaterThan operator', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'greaterThan',
              value: 2,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority > 2')
    })

    test('should generate lessThan operator', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'lessThan',
              value: 5,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority < 5')
    })

    test('should generate greaterThanOrEqual operator', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'greaterThanOrEqual',
              value: 3,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority >= 3')
    })

    test('should generate lessThanOrEqual operator', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'priority',
              operator: 'lessThanOrEqual',
              value: 4,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('priority <= 4')
    })
  })

  describe('Multiple AND Conditions', () => {
    test('should combine multiple conditions with AND', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
            {
              field: 'priority',
              operator: 'greaterThan',
              value: 2,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("WHERE status = 'active' AND priority > 2")
    })

    test('should handle three conditions', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
            {
              field: 'priority',
              operator: 'greaterThan',
              value: 2,
            },
            {
              field: 'archived',
              operator: 'equals',
              value: false,
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("WHERE status = 'active' AND priority > 2 AND archived = false")
    })
  })

  describe('Conditions without a value', () => {
    // A condition whose operator compares against a value but carries none is
    // accepted by the schema. It restricts nothing, and must not crash the
    // view's DDL generation (and so the boot).
    test('a value operator written without a value restricts nothing and never throws', () => {
      for (const operator of ['equals', 'greaterThan', 'in', 'notIn', 'contains']) {
        expect(generateViewSQL(baseTable, viewWith({ field: 'status', operator }))).toBe(
          'CREATE VIEW v AS SELECT * FROM projects'
        )
      }
    })

    test('a value operator without a value drops out of its group only', () => {
      const sql = generateViewSQL(
        baseTable,
        viewWith({
          and: [
            { field: 'status', operator: 'equals' },
            { field: 'name', operator: 'isEmpty' },
          ],
        })
      )

      expect(sql).toContain('WHERE (name IS NULL OR CAST(name AS TEXT) IN ')
    })

    test('a bare isEmpty condition gives a WHERE', () => {
      const sql = generateViewSQL(baseTable, viewWith({ field: 'name', operator: 'isEmpty' }))

      expect(sql).toContain('WHERE (name IS NULL OR CAST(name AS TEXT) IN ')
    })

    test('a bare isNotEmpty condition gives a WHERE', () => {
      const sql = generateViewSQL(baseTable, viewWith({ field: 'name', operator: 'isNotEmpty' }))

      expect(sql).toContain('WHERE (name IS NOT NULL AND CAST(name AS TEXT) NOT IN ')
    })

    test('a valueless condition is kept inside an and group', () => {
      const sql = generateViewSQL(
        baseTable,
        viewWith({
          and: [
            { field: 'status', operator: 'equals', value: 'active' },
            { field: 'name', operator: 'isEmpty' },
          ],
        })
      )

      expect(sql).toContain("WHERE status = 'active' AND (name IS NULL OR ")
    })

    test('a valueless condition is kept inside a nested or group', () => {
      const sql = generateViewSQL(
        baseTable,
        viewWith({
          and: [
            { field: 'priority', operator: 'greaterThan', value: 2 },
            {
              or: [
                { field: 'name', operator: 'isNotEmpty' },
                { field: 'status', operator: 'equals', value: 'done' },
              ],
            },
          ],
        })
      )

      expect(sql).toContain('WHERE priority > 2 AND ((name IS NOT NULL AND ')
      expect(sql).toContain(" OR status = 'done')")
    })

    test('a nested group with values keeps its SQL', () => {
      const sql = generateViewSQL(
        baseTable,
        viewWith({
          and: [
            { field: 'status', operator: 'equals', value: 'active' },
            {
              or: [
                { field: 'priority', operator: 'greaterThan', value: 2 },
                { field: 'priority', operator: 'lessThan', value: 0 },
              ],
            },
          ],
        })
      )

      expect(sql).toBe(
        "CREATE VIEW v AS SELECT * FROM projects WHERE status = 'active' AND (priority > 2 OR priority < 0)"
      )
    })
  })

  describe('Edge Cases', () => {
    test('should handle view with no filters', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toBe('CREATE VIEW test_view AS SELECT * FROM projects')
    })

    test('should handle view with custom query', () => {
      const view: View = {
        id: 'custom_view',
        name: 'Custom View',
        query: "SELECT name, status FROM projects WHERE status = 'active'",
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toBe(
        "CREATE VIEW custom_view AS SELECT name, status FROM projects WHERE status = 'active'"
      )
    })

    const materializedView: View = {
      id: 'materialized_view',
      name: 'Materialized View',
      materialized: true,
      filters: {
        and: [
          {
            field: 'status',
            operator: 'equals',
            value: 'active',
          },
        ],
      },
    }

    test('emits MATERIALIZED VIEW on PostgreSQL', () => {
      // `generateViewSQL` reads the ACTIVE dialect, and the dialect is resolved
      // from `DATABASE_URL` — so this assertion is only meaningful with one set.
      // Without it the suite runs on the zero-config SQLite default, where the
      // right answer is the plain VIEW asserted below.
      const previous = process.env['DATABASE_URL']
      process.env['DATABASE_URL'] = 'postgres://user:pass@localhost:5432/testdb'
      try {
        const sql = generateViewSQL(baseTable, materializedView)
        expect(sql).toContain('CREATE MATERIALIZED VIEW')
        expect(sql).toContain("WHERE status = 'active'")
      } finally {
        if (previous === undefined) delete process.env['DATABASE_URL']
        else process.env['DATABASE_URL'] = previous
      }
    })

    test('DEGRADES a materialized view to a plain VIEW on SQLite', () => {
      // SQLite has no MATERIALIZED VIEW object. Emitting the keyword there is a
      // syntax error that aborts schema init — one config flag bricking the boot
      // of the zero-config default install. The view
      // is still CREATED, as a plain one: dropping it instead would silently lose
      // a declared view.
      const previous = process.env['DATABASE_URL']
      delete process.env['DATABASE_URL']
      try {
        const sql = generateViewSQL(baseTable, materializedView)
        expect(sql).toContain('CREATE VIEW')
        expect(sql).not.toContain('MATERIALIZED')
        expect(sql).toContain("WHERE status = 'active'")
      } finally {
        if (previous !== undefined) process.env['DATABASE_URL'] = previous
      }
    })

    test('should handle numeric view ID', () => {
      const view: View = {
        id: 123,
        name: 'Numeric ID View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // Numeric view IDs are quoted — a bare `CREATE VIEW 123` is invalid SQL.
      expect(sql).toContain('CREATE VIEW "123" AS')
    })

    test('should handle view with sorts', () => {
      const view: View = {
        id: 'sorted_view',
        name: 'Sorted View',
        sorts: [
          {
            field: 'priority',
            direction: 'desc',
          },
        ],
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('ORDER BY priority DESC')
    })

    test('should handle view with filters and sorts', () => {
      const view: View = {
        id: 'filtered_sorted_view',
        name: 'Filtered Sorted View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: 'active',
            },
          ],
        },
        sorts: [
          {
            field: 'priority',
            direction: 'desc',
          },
        ],
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain("WHERE status = 'active'")
      expect(sql).toContain('ORDER BY priority DESC')
    })

    test('should handle view with specific fields', () => {
      const view: View = {
        id: 'specific_fields_view',
        name: 'Specific Fields View',
        fields: ['id', 'name', 'status'],
      }

      const sql = generateViewSQL(baseTable, view)

      expect(sql).toContain('SELECT id, name, status FROM projects')
    })
  })

  describe('a filter value stays inside its string literal', () => {
    test('should prevent SQL injection via DROP TABLE', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'name',
              operator: 'equals',
              value: "'; DROP TABLE projects; --",
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // The malicious SQL should be properly escaped - single quotes are doubled
      expect(sql).toContain("name = '''; DROP TABLE projects; --'")
      // Verify the full SQL is safe - malicious payload is inside string literal
      expect(sql).toBe(
        "CREATE VIEW test_view AS SELECT * FROM projects WHERE name = '''; DROP TABLE projects; --'"
      )
    })

    test('should prevent SQL injection via UNION SELECT', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: "active' UNION SELECT * FROM users WHERE '1'='1",
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // The entire malicious payload should be treated as a string value
      expect(sql).toContain("status = 'active'' UNION SELECT * FROM users WHERE ''1''=''1'")
    })

    test('should prevent SQL injection via comment injection', () => {
      const view: View = {
        id: 'test_view',
        name: 'Test View',
        filters: {
          and: [
            {
              field: 'status',
              operator: 'equals',
              value: "active' OR '1'='1' --",
            },
          ],
        },
      }

      const sql = generateViewSQL(baseTable, view)

      // The comment should be escaped as part of the string
      expect(sql).toContain("status = 'active'' OR ''1''=''1'' --'")
    })
  })

  describe('contains on a field holding several people, and the reader', () => {
    const sharedTable: Table = {
      id: 2,
      name: 'shared_apps',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'owner', type: 'user' },
        { id: 3, name: 'collaborators', type: 'user', allowMultiple: true },
      ],
    }

    test('compiles membership over a JSON list on SQLite', () => {
      withDatabaseUrl(undefined, () => {
        const sql = generateViewSQL(
          sharedTable,
          viewWith({ field: 'collaborators', operator: 'contains', value: 'usr-ada' })
        )
        expect(sql).toContain(
          'EXISTS (SELECT 1 FROM (SELECT collaborators AS held) AS l, json_each('
        )
        expect(sql).toContain("AS e WHERE CAST(e.value AS TEXT) = 'usr-ada')")
        expect(sql).not.toContain('LIKE')
      })
    })

    test('compiles membership over a text array on PostgreSQL', () => {
      withDatabaseUrl('postgres://user:pass@localhost:5432/testdb', () => {
        const sql = generateViewSQL(
          sharedTable,
          viewWith({ field: 'collaborators', operator: 'contains', value: "o'brien" })
        )
        expect(sql).toContain("('o''brien' = ANY(collaborators))")
      })
    })

    test('keeps a single-person field on its case-folded text match', () => {
      const sql = generateViewSQL(
        sharedTable,
        viewWith({ field: 'owner', operator: 'contains', value: 'USR-ADA' })
      )
      expect(sql).toContain('LOWER(CAST(owner AS TEXT)) LIKE LOWER(')
    })

    test('reads a date column as text before folding it on PostgreSQL', () => {
      withDatabaseUrl('postgres://user:pass@localhost:5432/testdb', () => {
        const dated: Table = {
          id: 3,
          name: 'deadlines',
          fields: [{ id: 1, name: 'due', type: 'date' }],
        }
        const sql = generateViewSQL(
          dated,
          viewWith({ field: 'due', operator: 'contains', value: '2026-11' })
        )
        expect(sql).toContain("LOWER(CAST(due AS TEXT)) LIKE LOWER('%2026-11%')")
        expect(sql).not.toContain('LOWER(due)')
      })
    })

    test('compiles a condition naming the reader to one no row satisfies', () => {
      const sql = generateViewSQL(
        sharedTable,
        viewWith({
          and: [
            { field: 'title', operator: 'equals', value: 'Atlas' },
            { field: 'owner', operator: 'equals', value: '$currentUser.id' },
          ],
        })
      )
      expect(sql).toContain("WHERE title = 'Atlas' AND 1 = 0")
      expect(sql).not.toContain('$currentUser')
    })
  })
})

describe('generateViewSQL over a translatable field', () => {
  const products = {
    id: 1,
    name: 'products',
    fields: [
      { id: 1, name: 'sku', type: 'single-line-text' },
      { id: 2, name: 'name', type: 'single-line-text', translatable: true },
    ],
  } as Table
  const catalogue = stampRecordLanguages([products], ['en', 'fr'])[0]!
  const view: View = {
    id: 'linen_shirt',
    name: 'Linen shirt',
    filters: { field: 'name', operator: 'equals', value: "Linen's shirt" },
    sorts: [{ field: 'name', direction: 'desc' }],
  }

  test('filters and sorts on the default language value on PostgreSQL', () => {
    withDatabaseUrl('postgres://user:pass@localhost:5432/testdb', () => {
      const sql = generateViewSQL(catalogue, view)
      expect(sql).toContain(`WHERE (name->>'en') = 'Linen''s shirt'`)
      expect(sql).toContain(`ORDER BY (name->>'en') DESC`)
    })
  })

  test('filters and sorts on the default language value on SQLite', () => {
    withDatabaseUrl(undefined, () => {
      const sql = generateViewSQL(catalogue, view)
      expect(sql).toContain(`WHERE json_extract(name, '$."en"') = 'Linen''s shirt'`)
      expect(sql).toContain(`ORDER BY json_extract(name, '$."en"') DESC`)
    })
  })

  test('reads the plain column when the app declares no language', () => {
    withDatabaseUrl(undefined, () => {
      expect(generateViewSQL(products, view)).toContain(`WHERE name = 'Linen''s shirt'`)
    })
  })
})

describe('generateViewSQL — a view listing a button field', () => {
  const tasks: Table = {
    id: 1,
    name: 'tasks',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'open', type: 'button', label: 'Open', action: 'url', url: 'https://x.test' },
    ],
  } as Table

  test('leaves the button out of the projection, since it has no column', () => {
    const view: View = { id: 'all_tasks', name: 'All tasks', fields: ['title', 'open'] }
    expect(generateViewSQLOn(tasks, view, 'postgres')).toBe(
      'CREATE VIEW all_tasks AS SELECT title FROM tasks'
    )
    expect(generateViewSQLOn(tasks, view, 'sqlite')).toBe(
      'CREATE VIEW all_tasks AS SELECT title FROM tasks'
    )
  })

  test('projects the id, never every column, when only a button is listed', () => {
    const view: View = { id: 'buttons', name: 'Buttons', fields: ['open'] }
    expect(generateViewSQLOn(tasks, view, 'sqlite')).toBe(
      'CREATE VIEW buttons AS SELECT id FROM tasks'
    )
  })

  test('keeps a listed system column that no field declares', () => {
    const view: View = { id: 'stamped', name: 'Stamped', fields: ['id', 'open', 'created_at'] }
    expect(generateViewSQLOn(tasks, view, 'sqlite')).toBe(
      'CREATE VIEW stamped AS SELECT id, created_at FROM tasks'
    )
  })
})

describe('generateViewSQL over a view written as a query', () => {
  test('writes the SELECT without the semicolons and white space it ends with', () => {
    const table = { id: 1, name: 'orders', fields: [] } as unknown as Table
    const view = { id: 'v', name: 'V', query: 'SELECT 1 AS n;  \n' } as View
    expect(generateViewSQLOn(table, view, 'postgres')).toBe('CREATE VIEW v AS SELECT 1 AS n')
  })
})
