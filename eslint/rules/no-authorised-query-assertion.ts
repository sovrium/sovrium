/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium/no-authorised-query-assertion`
 *
 * A type assertion to `AuthorisedQuery` (`x as AuthorisedQuery<'list'>`,
 * `<AuthorisedQuery<'get'>>x`) is refused everywhere but the brand's own file,
 * `src/application/use-cases/tables/outside-query-brand.ts`.
 *
 * WHY THIS RULE EXISTS
 * --------------------
 * An outside table's statement is built only from an `AuthorisedQuery`, a
 * branded type the outside permission compiler applies once its verdict has
 * admitted the query (`authorised()` in the brand file). The brand is the whole
 * guarantee that no statement leaves the engine unjudged, and the type system
 * holds it only as long as nobody spells the brand by hand: an assertion
 * anywhere else hands the statement builders a query the compiler never saw,
 * and typechecks.
 *
 * WHAT IT REPORTS (syntactic)
 * ---------------------------
 * An `as` expression or an angle-bracket assertion whose target type is a
 * reference named `AuthorisedQuery`, bare or qualified (`ns.AuthorisedQuery`),
 * with or without type arguments. `as unknown as AuthorisedQuery<…>` is reported
 * on its outer assertion.
 *
 * WHAT IT DOES NOT SEE
 * --------------------
 * - An alias of the type under another name (`type Q = AuthorisedQuery<'list'>`
 *   then `x as Q`), or an import renamed (`import type { AuthorisedQuery as A }`).
 * - A `satisfies`, which brands nothing, and is therefore not reported.
 * - A value typed `any` flowing into a parameter of the branded type: that is
 *   what `no-explicit-any` and the typed lint are for.
 */

import type { Rule } from 'eslint'

type AnyNode = { readonly type: string; readonly [key: string]: unknown }

/** The brand's type name. */
export const BRAND_TYPE = 'AuthorisedQuery'

/** The rightmost name of a type reference's `typeName` (`A`, `ns.A`). */
const rightmostName = (typeName: AnyNode | undefined): string | undefined => {
  if (typeName === undefined) return undefined
  if (typeName.type === 'Identifier') return typeName['name'] as string
  if (typeName.type === 'TSQualifiedName') return (typeName['right'] as AnyNode)['name'] as string
  return undefined
}

/** True when an assertion's target type is the brand. Exported for direct testing. */
export const assertsTheBrand = (typeAnnotation: AnyNode | undefined): boolean =>
  typeAnnotation?.type === 'TSTypeReference' &&
  rightmostName(typeAnnotation['typeName'] as AnyNode | undefined) === BRAND_TYPE

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow a type assertion to `AuthorisedQuery` outside the brand file of the outside permission compiler.',
      recommended: true,
    },
    schema: [],
    messages: {
      brandAssertion:
        'Asserts `AuthorisedQuery` by hand. The brand is applied only by the outside permission compiler (`authorised()` in `src/application/use-cases/tables/outside-query-brand.ts`) once its verdict admitted the query: an assertion here hands the statement builders a query nobody judged. Ask the compiler for the query instead.',
    },
  },

  create(context) {
    const check = (node: unknown): void => {
      const annotation = (node as AnyNode)['typeAnnotation'] as AnyNode | undefined
      if (assertsTheBrand(annotation)) {
        context.report({ node: node as never, messageId: 'brandAssertion' })
      }
    }
    return {
      TSAsExpression: check,
      TSTypeAssertion: check,
    } as Rule.RuleListener
  },
}

export default rule
