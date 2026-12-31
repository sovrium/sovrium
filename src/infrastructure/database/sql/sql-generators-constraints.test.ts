/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  generateColumnDefinition,
  generateForeignKeyConstraints,
  generateJunctionTableDDL,
  generateJunctionTableName,
  generateTableConstraints,
  generateUniqueConstraints,
  isBtreeUniqueField,
  toSingular,
} from './sql-generators'
import type { Fields } from '@/domain/models/app/tables/fields'

/**
 * `generateTableConstraints` emits a `FOREIGN KEY ... REFERENCES <auth-user>`
 * fragment whose qualifier follows the dialect it is handed: `auth.user` under
 * PostgreSQL (the table lives in a dedicated `auth` PG schema), `auth_user`
 * under SQLite (no schemas; flat-prefix table name in the `schema-sqlite/`
 * mirror).
 */
const tableOf = (
  name: string,
  fields: readonly object[],
  primaryKey?: object
): Parameters<typeof generateUniqueConstraints>[0] =>
  ({ id: 1, name, fields, ...(primaryKey ? { primaryKey } : {}) }) as unknown as Parameters<
    typeof generateUniqueConstraints
  >[0]

describe('sql-generators', () => {
  describe('generateUniqueConstraints', () => {
    test('a unique field gets no table constraint — a live-rows index holds it', () => {
      const table = tableOf('users', [{ name: 'email', type: 'email', unique: true }])
      expect(generateUniqueConstraints(table)).toEqual([])
    })

    test('a single-field primary key declared unique keeps its table constraint', () => {
      const table = tableOf(
        'products',
        [
          { name: 'sku', type: 'single-line-text', unique: true },
          { name: 'barcode', type: 'barcode', format: 'EAN-13', unique: true },
        ],
        { type: 'composite', fields: ['sku'] }
      )
      expect(generateUniqueConstraints(table)).toEqual(['CONSTRAINT products_sku_key UNIQUE (sku)'])
    })

    test('a primary key named by `field` keeps its constraint too', () => {
      const table = tableOf('tasks', [{ name: 'code', type: 'single-line-text', unique: true }], {
        type: 'uuid',
        field: 'code',
      })
      expect(generateUniqueConstraints(table)).toEqual(['CONSTRAINT tasks_code_key UNIQUE (code)'])
    })

    test('a composite primary key leaves every unique field to its live-rows index', () => {
      const table = tableOf(
        'memberships',
        [
          { name: 'team', type: 'single-line-text', unique: true },
          { name: 'person', type: 'single-line-text' },
        ],
        { type: 'composite', fields: ['team', 'person'] }
      )
      expect(generateUniqueConstraints(table)).toEqual([])
    })

    /**
     * A `geolocation` field with `unique: true` is legal config. Postgres `POINT`
     * has no default btree operator class, so it gets a UNIQUE GiST *index*
     * instead of a table constraint. CREATE and the constraint-SYNC path, which
     * runs on every boot of an existing table, both decide it through
     * `isBtreeUniqueField`: were they to differ, SYNC would try to ADD the very
     * constraint CREATE skipped, and an app that booted the first time would fail
     * schema-init on the second. These cases pin the shared rule rather than one
     * caller's copy.
     */
    test('excludes geolocation fields — POINT cannot take a btree UNIQUE', () => {
      const table = tableOf('places', [{ name: 'loc', type: 'geolocation', unique: true }], {
        type: 'composite',
        fields: ['loc'],
      })
      expect(generateUniqueConstraints(table)).toEqual([])
    })

    test('isBtreeUniqueField is the shared rule both the create and sync paths apply', () => {
      const geo = { name: 'loc', type: 'geolocation', unique: true } as unknown as Fields[number]
      const text = {
        name: 'code',
        type: 'single-line-text',
        unique: true,
      } as unknown as Fields[number]
      const plain = { name: 'title', type: 'single-line-text' } as unknown as Fields[number]

      expect(isBtreeUniqueField(geo)).toBe(false)
      expect(isBtreeUniqueField(text)).toBe(true)
      expect(isBtreeUniqueField(plain)).toBe(false)
    })
  })

  describe('generateTableConstraints', () => {
    test('generates CHECK constraint for numeric field with min/max', () => {
      // Given

      const table = {
        name: 'products',
        fields: [
          {
            name: 'rating',
            type: 'rating',
            min: 1,
            max: 5,
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain('CONSTRAINT check_rating_range CHECK (rating >= 1 AND rating <= 5)')
    })

    test('generates CHECK constraint for progress field (0-100)', () => {
      // Given

      const table = {
        name: 'tasks',
        fields: [
          {
            name: 'completion',
            type: 'progress',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT check_completion_range CHECK (completion >= 0 AND completion <= 100)'
      )
    })

    test('generates progress field with NOT NULL and DEFAULT 0 when required is true', () => {
      // Given
      const field = {
        name: 'completion',
        type: 'progress',
        required: true,
      }

      // When
      const result = generateColumnDefinition(field as any, { dialect: 'sqlite' })

      // Then
      expect(result).toBe('completion INTEGER NOT NULL DEFAULT 0')
    })

    test('generates CHECK constraint for single-select enum', () => {
      // Given

      const table = {
        name: 'posts',
        fields: [
          {
            name: 'status',
            type: 'single-select',
            options: ['draft', 'published', 'archived'],
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        "CONSTRAINT check_status_enum CHECK (status IN ('draft', 'published', 'archived'))"
      )
    })

    test('generates CHECK constraint for status field', () => {
      // Given
      const table = {
        id: 1,
        name: 'tasks',
        fields: [
          {
            name: 'status',
            type: 'status',
            options: [
              { value: 'todo', color: '#gray' },
              { value: 'in-progress', color: '#blue' },
              { value: 'done', color: '#green' },
            ] as any,
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        "CONSTRAINT check_status_enum CHECK (status IN ('todo', 'in-progress', 'done'))"
      )
    })

    test('leaves a unique field to its live-rows index', () => {
      // Given
      const table = {
        id: 1,
        name: 'users',
        fields: [
          {
            name: 'email',
            type: 'email',
            unique: true,
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then: a unique field is held by a live-rows index, not a table constraint
      expect(result.some((constraint) => constraint.includes('UNIQUE'))).toBe(false)
    })

    describe('user field FK — dialect-aware qualifier (qualifiedAuthTable)', () => {
      const userFkTable = {
        id: 1,
        name: 'posts',
        fields: [
          {
            name: 'author',
            type: 'user',
          },
        ] as any,
      }

      test('postgres: REFERENCES auth.user(id) — qualified schema reference', () => {
        // Given

        // When
        const result = generateTableConstraints(userFkTable as any, 'postgres')

        // Then
        expect(result).toContain(
          'CONSTRAINT posts_author_fkey FOREIGN KEY (author) REFERENCES auth.user(id) ON DELETE SET NULL'
        )
      })

      test('sqlite: REFERENCES auth_user(id) — flat-prefix table name', () => {
        // Given — SQLite has no schemas; the schema-sqlite mirror prefixes the
        // table name. A `REFERENCES auth.user(id)` here would crash boot with
        // `SQLiteError: near ".": syntax error`.

        // When
        const result = generateTableConstraints(userFkTable as any, 'sqlite')

        // Then
        expect(result).toContain(
          'CONSTRAINT posts_author_fkey FOREIGN KEY (author) REFERENCES auth_user(id) ON DELETE SET NULL'
        )
        expect(result.find((c) => c.includes('posts_author_fkey'))).not.toContain('auth.user')
      })

      // The referential action is the difference between an erasable account and
      // an unerasable one, so it is asserted on BOTH dialects rather than left to
      // the exact-string checks above. Without `ON DELETE SET NULL` the key
      // defaults to `NO ACTION`, and any record assigning the user that was
      // authored by SOMEONE ELSE survives the `created_by` sweep — so the closing
      // `DELETE FROM auth.user` raises a foreign-key violation and rolls back the
      // entire GDPR Art. 17 purge transaction.
      test.each([['postgres' as const], ['sqlite' as const]])(
        '%s: the user-field FK sheds the identifier on erasure',
        (dialect) => {
          // When
          const result = generateTableConstraints(userFkTable as any, dialect)
          const userFk = result.find((c) => c.includes('posts_author_fkey'))

          // Then
          expect(userFk).toContain('ON DELETE SET NULL')
          // NOT cascade — the assigned record may belong to another author, and
          // erasing one user must never delete somebody else's row.
          expect(userFk).not.toContain('CASCADE')
        }
      )
    })

    test('generates FOREIGN KEY constraint for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'articles',
        fields: [
          {
            name: 'author_id',
            type: 'relationship',
            relatedTable: 'authors',
            relationType: 'many-to-one',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT articles_author_id_fkey FOREIGN KEY (author_id) REFERENCES authors(id)'
      )
    })

    test('generates FOREIGN KEY with CASCADE delete for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'comments',
        fields: [
          {
            name: 'post_id',
            type: 'relationship',
            relatedTable: 'posts',
            relationType: 'many-to-one',
            onDelete: 'cascade',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE'
      )
    })

    test('generates FOREIGN KEY with SET NULL delete for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'products',
        fields: [
          {
            name: 'category_id',
            type: 'relationship',
            relatedTable: 'categories',
            relationType: 'many-to-one',
            onDelete: 'set-null',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL'
      )
    })

    test('generates FOREIGN KEY with RESTRICT delete for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'books',
        fields: [
          {
            name: 'author_id',
            type: 'relationship',
            relatedTable: 'authors',
            relationType: 'many-to-one',
            onDelete: 'restrict',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT books_author_id_fkey FOREIGN KEY (author_id) REFERENCES authors(id) ON DELETE RESTRICT'
      )
    })

    test('generates FOREIGN KEY with CASCADE update for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'members',
        fields: [
          {
            name: 'team_id',
            type: 'relationship',
            relatedTable: 'teams',
            relationType: 'many-to-one',
            onUpdate: 'cascade',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT members_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON UPDATE CASCADE'
      )
    })

    test('generates FOREIGN KEY with both onDelete and onUpdate for relationship field', () => {
      // Given
      const table = {
        id: 1,
        name: 'orders',
        fields: [
          {
            name: 'customer_id',
            type: 'relationship',
            relatedTable: 'customers',
            relationType: 'many-to-one',
            onDelete: 'cascade',
            onUpdate: 'cascade',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE ON UPDATE CASCADE'
      )
    })

    test('generates FOREIGN KEY without referential actions when not specified', () => {
      // Given
      const table = {
        id: 1,
        name: 'tasks',
        fields: [
          {
            name: 'project_id',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT tasks_project_id_fkey FOREIGN KEY (project_id) REFERENCES projects(id)'
      )
      // Should NOT contain ON DELETE or ON UPDATE
      expect(result.find((c) => c.includes('tasks_project_id_fkey'))).not.toMatch(
        /ON DELETE|ON UPDATE/
      )
    })

    test('generates PRIMARY KEY constraint for composite key', () => {
      // Given
      const table = {
        id: 1,
        name: 'user_roles',
        fields: [
          {
            name: 'user_id',
            type: 'integer',
          },
          {
            name: 'role_id',
            type: 'integer',
          },
        ] as any,
        primaryKey: {
          type: 'composite',
          fields: ['user_id', 'role_id'],
        },
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain('PRIMARY KEY (user_id, role_id)')
    })

    test('generates CHECK constraint for array with maxItems (postgres dialect)', () => {
      // Given — pin PG dialect so the `array_length(col, 1)` form is asserted;
      // the SQLite dialect-flip pair lives in `sql-check-constraints.test.ts`.

      const table = {
        name: 'posts',
        fields: [
          {
            name: 'tags',
            type: 'array',
            itemType: 'text',
            maxItems: 5,
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'postgres')

      // Then
      expect(result).toContain(
        'CONSTRAINT check_tags_max_items CHECK (array_length(tags, 1) IS NULL OR array_length(tags, 1) <= 5)'
      )
    })

    test('generates CHECK constraint for rich-text with maxLength', () => {
      // Given

      const table = {
        name: 'posts',
        fields: [
          {
            name: 'content',
            type: 'rich-text',
            maxLength: 10_000,
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toContain(
        'CONSTRAINT check_content_max_length CHECK (LENGTH(content) <= 10000)'
      )
    })

    test('generates CHECK constraint for barcode format (postgres dialect)', () => {
      // Given — pin PG so the regex `~` form is asserted; SQLite GLOB form is
      // covered by the dialect-flip pair in `sql-check-constraints.test.ts`.

      const table = {
        name: 'products',
        fields: [
          {
            name: 'barcode',
            type: 'barcode',
            format: 'EAN-13',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'postgres')

      // Then
      expect(result).toContain("CONSTRAINT check_barcode_format CHECK (barcode ~ '^[0-9]{13}$')")
    })

    test('generates CHECK constraint for color field (hex format, postgres dialect)', () => {
      // Given — pin PG so the regex `~` form is asserted; SQLite GLOB form is
      // covered by the dialect-flip pair in `sql-check-constraints.test.ts`.

      const table = {
        name: 'themes',
        fields: [
          {
            name: 'primary_color',
            type: 'color',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'postgres')

      // Then
      expect(result).toContain(
        "CONSTRAINT check_primary_color_format CHECK (primary_color ~ '^#[0-9a-fA-F]{6}$')"
      )
    })

    test('generates multiple constraints for complex table (postgres dialect)', () => {
      // Given — exercises UNIQUE + CHECK + FK in a single table; the FK
      // assertion here pins the PG-flavored `auth.user` qualifier so a future
      // refactor that swaps the helper cannot silently regress the PG output.

      const table = {
        name: 'products',
        fields: [
          {
            name: 'sku',
            type: 'single-line-text',
            unique: true,
          },
          {
            name: 'rating',
            type: 'rating',
            min: 1,
            max: 5,
          },
          {
            name: 'status',
            type: 'single-select',
            options: ['active', 'inactive'],
          },
          {
            name: 'author',
            type: 'user',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'postgres')

      // Then
      expect(result.length).toBeGreaterThan(0)
      expect(result.some((constraint) => constraint.includes('UNIQUE'))).toBe(false)
      expect(result).toContain('CONSTRAINT check_rating_range CHECK (rating >= 1 AND rating <= 5)')
      expect(result).toContain(
        "CONSTRAINT check_status_enum CHECK (status IN ('active', 'inactive'))"
      )
      expect(result).toContain(
        'CONSTRAINT products_author_fkey FOREIGN KEY (author) REFERENCES auth.user(id) ON DELETE SET NULL'
      )
    })

    test('returns empty array when no constraints needed', () => {
      // Given

      const table = {
        name: 'simple',
        fields: [
          {
            name: 'title',
            type: 'single-line-text',
          },
          {
            name: 'description',
            type: 'long-text',
          },
        ] as any,
      }

      // When
      const result = generateTableConstraints(table as any, 'sqlite')

      // Then
      expect(result).toEqual([])
    })
  })

  describe('toSingular', () => {
    test('converts regular plurals by removing trailing s', () => {
      expect(toSingular('students')).toBe('student')
      expect(toSingular('courses')).toBe('course')
      expect(toSingular('employees')).toBe('employee')
      expect(toSingular('products')).toBe('product')
    })

    test('handles irregular plurals with mapping', () => {
      expect(toSingular('people')).toBe('person')
      expect(toSingular('children')).toBe('child')
      expect(toSingular('men')).toBe('man')
      expect(toSingular('women')).toBe('woman')
      expect(toSingular('teeth')).toBe('tooth')
      expect(toSingular('feet')).toBe('foot')
      expect(toSingular('geese')).toBe('goose')
      expect(toSingular('mice')).toBe('mouse')
    })

    test('handles technical irregular plurals', () => {
      expect(toSingular('indices')).toBe('index')
      expect(toSingular('matrices')).toBe('matrix')
      expect(toSingular('vertices')).toBe('vertex')
      expect(toSingular('analyses')).toBe('analysis')
      expect(toSingular('criteria')).toBe('criterion')
      expect(toSingular('phenomena')).toBe('phenomenon')
      expect(toSingular('data')).toBe('datum')
      expect(toSingular('media')).toBe('medium')
    })

    test('returns unchanged for words not ending in s', () => {
      expect(toSingular('staff')).toBe('staff')
      expect(toSingular('sheep')).toBe('sheep')
      expect(toSingular('fish')).toBe('fish')
    })
  })
})

describe('table names that are not SQL identifiers', () => {
  const clientField = {
    id: 2,
    name: 'client',
    type: 'relationship',
    relatedTable: 'client-accounts',
    relationType: 'many-to-one',
  } as unknown as Fields[number]

  test('a foreign key is named and targeted by the derived database names', () => {
    const [constraint] = generateForeignKeyConstraints('postgres', {
      name: 'report-requests',
      fields: [clientField],
    })
    expect(constraint).toBe(
      'CONSTRAINT report_requests_client_fkey FOREIGN KEY (client) REFERENCES client_accounts(id)'
    )
  })

  test('a foreign key to a view-backed table references its base, looked up by config name', () => {
    const [constraint] = generateForeignKeyConstraints(
      'postgres',
      { name: 'report-requests', fields: [clientField] },
      new Map([['client-accounts', true]])
    )
    expect(constraint).toContain('REFERENCES client_accounts_base(id)')
  })

  test('a unique constraint is prefixed with the derived name', () => {
    const table = {
      id: 1,
      name: 'Open Orders',
      fields: [{ id: 3, name: 'code', type: 'single-line-text', unique: true }],
      primaryKey: { type: 'composite', fields: ['code'] },
    } as unknown as Parameters<typeof generateUniqueConstraints>[0]
    expect(generateUniqueConstraints(table)).toEqual([
      'CONSTRAINT open_orders_code_key UNIQUE (code)',
    ])
  })

  test('a composite foreign key quotes what its schema does not constrain', () => {
    const [constraint] = generateForeignKeyConstraints('postgres', {
      name: 'permissions',
      fields: [],
      foreignKeys: [
        {
          name: 'fk_permissions_tenant_user',
          fields: ['tenant_id', 'user id'],
          referencedTable: 'Tenant Users',
          referencedFields: ['tenant_id', 'id); DROP TABLE x; --'],
        },
      ],
    })
    expect(constraint).toBe(
      'CONSTRAINT fk_permissions_tenant_user FOREIGN KEY (tenant_id, "user id") REFERENCES tenant_users(tenant_id, "id); DROP TABLE x; --")'
    )
  })

  test('a junction table and its columns derive from the database names', () => {
    expect(
      generateJunctionTableName(
        { name: 'client-accounts' },
        { name: 'link', relatedTable: 'Report Tags' }
      )
    ).toBe('client_accounts_report_tags')
    expect(toSingular('client-accounts')).toBe('client_account')
    expect(
      generateJunctionTableDDL(
        { name: 'client-accounts' },
        { name: 'link', relatedTable: 'tags' },
        { dialect: 'sqlite' }
      )
    ).toContain('REFERENCES client_accounts(id)')
  })

  test('a capitalised name keeps the column its unquoted spelling always folded to', () => {
    expect(toSingular('People')).toBe('people')
    expect(toSingular('Projects')).toBe('project')
  })
})
