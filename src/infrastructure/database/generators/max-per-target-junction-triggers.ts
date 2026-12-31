/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { LINK_CAPACITY_SQLSTATE } from '@/domain/errors/link-capacity-error'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { INTRINSIC_DELETED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-junction-tables'
import {
  limitExpression,
  refusalLiteral,
  relatedRecordLock,
  type CappedLink,
} from './max-per-target-triggers'
import type { LinkSourceTable } from '@/domain/models/app/tables/table-derived-name-validation'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * A `many-to-many` relationship's `maxPerTarget`, held by a `BEFORE INSERT`
 * trigger on the field's link table: a link row naming a related record that
 * already has its limit of live linking records is refused, the row of a
 * record already linking it excepted, so saving an unchanged set is never
 * refused. Each linked record is counted on its own. Locking and the refusal
 * are those of `max-per-target-triggers.ts`.
 *
 * Restoring a linking record from the trash does not write its link rows, so
 * it is not checked here.
 */

/** The many-to-many field this trigger reads. */
type CappedManyToMany = {
  readonly name: string
  readonly relatedTable: string
  readonly maxPerTarget?: number | { readonly field: string }
}

/** The physical relation of a config table: its base table when it is read through a view. */
const physicalNameOf = (configName: string, tableUsesView: ReadonlyMap<string, boolean>) => {
  const name = sanitizeTableName(configName)
  return tableUsesView.get(configName) === true ? `${name}_base` : name
}

/**
 * The statements that (re)install the `maxPerTarget` trigger of one
 * many-to-many field's link table: always its drop, so a removed limit stops
 * being enforced, then the trigger when the field declares one.
 */
export const generateJunctionMaxPerTargetTriggers = (
  source: LinkSourceTable,
  field: CappedManyToMany,
  options: {
    readonly dialect: DatabaseDialect
    readonly tableUsesView: ReadonlyMap<string, boolean>
  }
): readonly string[] => {
  const junction = generateJunctionTableName(source, field)
  const name = quoteSqlIdentifier(`trigger_${junction}_max_per_target`)
  const table = quoteSqlIdentifier(junction)
  const drop =
    options.dialect === 'sqlite'
      ? `DROP TRIGGER IF EXISTS ${name}`
      : `DROP TRIGGER IF EXISTS ${name} ON ${table}`
  if (field.maxPerTarget === undefined) return [drop]
  const [sourceColumn, relatedColumn] = junctionKeyColumns(source.name, field.relatedTable)
  const link: CappedLink = {
    column: relatedColumn,
    relatedTable: field.relatedTable,
    relatedField: 'id',
    limit: field.maxPerTarget,
  }
  const sources = quoteSqlIdentifier(physicalNameOf(source.name, options.tableUsesView))
  const [s, r] = [quoteSqlIdentifier(sourceColumn), quoteSqlIdentifier(relatedColumn)]
  const count = `(SELECT COUNT(*) FROM ${table} j JOIN ${sources} s ON s.id = j.${s} WHERE j.${r} = NEW.${r} AND j.${s} <> NEW.${s} AND s.${INTRINSIC_DELETED_AT_COLUMN} IS NULL)`
  if (options.dialect === 'sqlite') {
    return [
      drop,
      `CREATE TRIGGER ${name}\nBEFORE INSERT ON ${table}\nFOR EACH ROW\nWHEN ${count} >= ${limitExpression(link)}\nBEGIN\n  SELECT RAISE(ABORT, ${refusalLiteral({ ...link, column: field.name })});\nEND`,
    ]
  }
  return [
    `CREATE OR REPLACE FUNCTION ${name}()
RETURNS TRIGGER AS $$
DECLARE
  link_limit numeric;
BEGIN
  ${relatedRecordLock(link)}
  link_limit := ${limitExpression(link)};
  IF link_limit IS NOT NULL AND ${count} >= link_limit THEN
    RAISE EXCEPTION USING MESSAGE = ${refusalLiteral({ ...link, column: field.name })}, ERRCODE = '${LINK_CAPACITY_SQLSTATE}';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    drop,
    `CREATE TRIGGER ${name}\nBEFORE INSERT ON ${table}\nFOR EACH ROW\nEXECUTE FUNCTION ${name}()`,
  ]
}
