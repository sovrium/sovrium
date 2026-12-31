/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  BusinessRuleViolationError,
  isBusinessRuleViolationError,
} from '@/domain/errors/business-rule-violation-error'
import { readerLanguageTranslator } from '@/domain/models/app/languages/translation-resolver'
import { pageReaderLanguage } from '@/presentation/api/runtime/page-write-language'
import type { App } from '@/domain/models/app'
import type { Context, Next } from 'hono'

/**
 * A business rule's refusal, said in the language of the page the write was
 * made from.
 *
 * The refusal itself carries the app's default-language text, which is what an
 * automation, the assistant and an MCP client read: they are addressed to no
 * page. A route a person writes through runs {@link saysRulesInPageLanguage},
 * and the answer then says each message again in the language she reads
 * ({@link inPageLanguage}).
 */

/** The context variable the translator of a request is kept under. */
const RULE_TRANSLATOR = 'ruleMessageTranslator'

/** Middleware: the refusals of the routes behind it are said in the page's language. */
export const saysRulesInPageLanguage =
  (app: App) =>
  async (c: Context, next: Next): Promise<void> => {
    if (app.languages !== undefined) {
      c.set(RULE_TRANSLATOR, (text: string) =>
        readerLanguageTranslator(app.languages, pageReaderLanguage(c, app))(text)
      )
    }
    await next()
  }

/**
 * `error` as the caller of `c` is told it: a rule's refusal with each message
 * its author wrote as a `$t:` key said in the page's language, on a route
 * running {@link saysRulesInPageLanguage}; anything else unchanged.
 */
export const inPageLanguage = <E>(
  c: Context,
  error: E
): E | Readonly<BusinessRuleViolationError> => {
  if (!isBusinessRuleViolationError(error)) return error
  const translate: unknown = c.get(RULE_TRANSLATOR)
  if (typeof translate !== 'function') return error
  return new BusinessRuleViolationError(
    error.tableName,
    error.violations.map(({ written, ...violation }) =>
      written === undefined ? violation : { ...violation, message: String(translate(written)) }
    )
  )
}
