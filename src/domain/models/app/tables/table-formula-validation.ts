/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { detectCycles } from '../../../kernel/matching/cycle-detection'
import { FORMULA_KEYWORDS, REFUSED_FORMULA_FUNCTIONS } from './formula-keywords'

/**
 * Special field references that are always available in formulas.
 * These are system-managed fields that exist on all tables.
 */
export const SPECIAL_FIELDS = new Set([
  'id',
  'created_at',
  'updated_at',
  'deleted_at',
]) as ReadonlySet<string>

/**
 * Validate formula syntax to detect common syntax errors.
 * Checks for patterns that would cause SQL syntax errors.
 *
 * @param formula - The formula expression to validate
 * @returns Error message if invalid, undefined if valid
 */
const validateFormulaSyntax = (formula: string): string | undefined => {
  // Every check below reads the formula with its quoted text ('text', "text",
  // a regex pattern such as '^a(b)$') replaced by one neutral operand, so a
  // parenthesis or an operator INSIDE a string is never counted. The operand
  // stands in for the literal rather than deleting it, so `UPPER('x')` does not
  // read as the empty call `UPPER()`.
  const withoutLiterals = formula.replace(/'[^']*'|"[^"]*"/g, '0')

  // Check for consecutive operators (e.g., "* *", "+ +", "- -")
  // Only check outside of string literals and regex patterns
  const consecutiveOperatorPattern = /[+\-*/%]\s*[+\-*/%]/
  if (consecutiveOperatorPattern.test(withoutLiterals)) {
    return 'Invalid formula syntax: consecutive operators detected'
  }

  // Check for unmatched parentheses
  const openParens = (withoutLiterals.match(/\(/g) || []).length
  const closeParens = (withoutLiterals.match(/\)/g) || []).length
  if (openParens !== closeParens) {
    return 'Invalid formula syntax: unmatched parentheses'
  }

  // Check for empty parentheses
  if (/\(\s*\)/.test(withoutLiterals)) {
    return 'Invalid formula syntax: empty parentheses'
  }

  return undefined
}

/**
 * Extract potential field references from a formula expression.
 * This is a simplified parser that extracts identifiers (words) from the formula,
 * excluding string literals (content within quotes).
 * It doesn't handle complex syntax but catches common field reference patterns.
 *
 * @param formula - The formula expression to parse
 * @returns Array of field names referenced in the formula
 */
export const extractFieldReferences = (formula: string): ReadonlyArray<string> => {
  // Remove single-quoted and double-quoted string literals to avoid treating
  // literal values as field names (e.g., 'World' in STRPOS(text, 'World'))
  const withoutStringLiterals = formula
    .replace(/'[^']*'/g, '') // Remove single-quoted strings
    .replace(/"[^"]*"/g, '') // Remove double-quoted strings

  // Match word characters (field names) - exclude function names and operators
  // This regex matches identifiers that could be field names
  const identifierPattern = /\b([a-z_][a-z0-9_]*)\b/gi
  const matches = withoutStringLiterals.match(identifierPattern) || []

  return matches
    .map((match) => match.toLowerCase())
    .filter(
      (identifier) =>
        !FORMULA_KEYWORDS.has(identifier) && !REFUSED_FORMULA_FUNCTIONS.has(identifier)
    )
}

/** A call token (`name(`, any case) not the tail of a longer or qualified name. */
const CALL_TOKEN_PATTERN = /(?<![\w.])([a-z_][a-z0-9_]*)\s*\(/gi

/**
 * The first function a formula calls that runs on neither engine, outside
 * string literals and quoted names — a field named `flatten` is not a call.
 */
const findRefusedFunction = (formula: string): string | undefined => {
  const withoutLiterals = formula.replace(/'[^']*'|"[^"]*"/g, "''")
  return [...withoutLiterals.matchAll(CALL_TOKEN_PATTERN)]
    .map((match) => (match[1] ?? '').toLowerCase())
    .find((name) => REFUSED_FORMULA_FUNCTIONS.has(name))
}

/**
 * A text literal (skipped), a double-quoted name or a name in braces, or a
 * bare word, the last two followed or not by the parenthesis of a call.
 */
const CIRCLE_TOKEN =
  /'(?:[^']|'')*'?|"((?:[^"]|"")*)"(\s*\()?|\{([^}]*)\}|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/g

/** A bare word read as a field, as the reference check reads it: never a keyword. */
const bareReference = (word: string | undefined): string | undefined =>
  word === undefined || FORMULA_KEYWORDS.has(word.toLowerCase()) ? undefined : word

/**
 * The fields of the table a formula names, for the circle check: a bare word
 * that is no keyword, a double-quoted name or a name in braces, each compared
 * in any letter case with the table's fields. A called name is never a
 * reference, and a text literal is never read.
 */
const circleReferences = (
  formula: string,
  fieldsByLowerName: ReadonlyMap<string, string>
): ReadonlyArray<string> =>
  [...formula.matchAll(CIRCLE_TOKEN)].flatMap((match) => {
    const [, quoted, quotedCall, braced, bare, bareCall] = match
    const name =
      quoted !== undefined && quotedCall === undefined
        ? quoted.replace(/""/g, '"')
        : (braced?.trim() ?? (bareCall === undefined ? bareReference(bare) : undefined))
    const field = name === undefined ? undefined : fieldsByLowerName.get(name.toLowerCase())
    return field === undefined ? [] : [field]
  })

/**
 * Detect circular dependencies in formula fields, in time linear in the
 * formulas' length: a formula field that reads itself directly or through a
 * chain of other formula fields, however each names the next.
 *
 * @param fields - Array of fields to validate
 * @returns Array of field names involved in circular dependencies, or empty array if none found
 */
const detectCircularDependencies = (
  fields: ReadonlyArray<{ readonly name: string; readonly type: string; readonly formula?: string }>
): ReadonlyArray<string> => {
  const fieldsByLowerName: ReadonlyMap<string, string> = new Map(
    fields.map((field) => [field.name.toLowerCase(), field.name] as const)
  )
  // Build dependency graph: field name -> fields it references
  const dependencyGraph: ReadonlyMap<string, ReadonlyArray<string>> = new Map(
    fields
      .filter(
        (field): field is typeof field & { formula: string } =>
          'formula' in field && typeof field.formula === 'string'
      )
      .map((field) => [field.name, circleReferences(field.formula, fieldsByLowerName)] as const)
  )

  // Use shared cycle detection utility
  return detectCycles(dependencyGraph)
}

/**
 * Validate formula fields in a table (syntax, field references, circular dependencies).
 *
 * @param fields - Array of fields to validate
 * @returns Error object if invalid, undefined if valid
 */
export const validateFormulaFields = (
  fields: ReadonlyArray<{ readonly name: string; readonly type: string; readonly formula?: string }>
): { readonly message: string; readonly path: ReadonlyArray<string> } | undefined => {
  const fieldNames = new Set(fields.map((field) => field.name))
  const formulaFields = fields.filter(
    (field): field is typeof field & { readonly formula: string } =>
      field.type === 'formula' && typeof field.formula === 'string'
  )

  // Validate formula syntax first (before checking field references)
  const syntaxError = formulaFields
    .map((formulaField) => ({
      field: formulaField,
      error: validateFormulaSyntax(formulaField.formula),
    }))
    .find((result) => result.error !== undefined)

  if (syntaxError?.error) {
    return {
      message: syntaxError.error,
      path: ['fields'],
    }
  }

  // A function neither engine runs is refused by name, before it could read as a field
  const refusedCall = formulaFields
    .map((formulaField) => ({ formulaField, name: findRefusedFunction(formulaField.formula) }))
    .find((result) => result.name !== undefined)

  if (refusedCall?.name !== undefined) {
    const { formulaField, name } = refusedCall
    return {
      message: `Formula field '${formulaField.name}' calls ${name}(), which runs on neither SQLite nor PostgreSQL: ${REFUSED_FORMULA_FUNCTIONS.get(name) ?? ''}`,
      path: ['fields'],
    }
  }

  // Find the first invalid field reference across all formula fields
  const invalidReference = formulaFields
    .flatMap((formulaField) => {
      const referencedFields = extractFieldReferences(formulaField.formula)
      const invalidField = referencedFields.find(
        (refField) => !fieldNames.has(refField) && !SPECIAL_FIELDS.has(refField)
      )
      return invalidField ? [{ formulaField, invalidField }] : []
    })
    .at(0)

  if (invalidReference) {
    return {
      message: `Invalid field reference: field '${invalidReference.invalidField}' not found in formula '${invalidReference.formulaField.formula}'`,
      path: ['fields'],
    }
  }

  // Detect circular dependencies in formula fields
  const circularFields = detectCircularDependencies(fields)
  if (circularFields.length > 0) {
    return {
      message: `Circular dependency detected in formula fields: ${circularFields.join(' -> ')}`,
      path: ['fields'],
    }
  }

  return undefined
}
