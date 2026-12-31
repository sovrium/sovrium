/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the code-action validator's `CODE_CONTEXT_PRELUDE` lives, read for the
 * two drift checks that compare it against something else
 * (`check-sandbox-globals-drift.ts`, `check-codecontext-mirror-parity.ts`).
 *
 * The prelude has two legitimate homes, and this module accepts both:
 *
 *  1. **The text asset** `code-context-prelude.d.ts.txt`, a sibling of `layer.ts`,
 *     imported there as `import CODE_CONTEXT_PRELUDE from
 *     './code-context-prelude.d.ts.txt' with { type: 'text' }`. Preferred.
 *  2. **The inline binding** `const CODE_CONTEXT_PRELUDE = \`…\`` in `layer.ts`,
 *     the shape before the asset existed. Read only when the asset is ABSENT.
 *
 * The asset branch carries one extra assertion the binding branch never needed:
 * the asset must actually be WIRED. A `.d.ts.txt` that `layer.ts` no longer
 * imports is a file the boot gate does not read, and comparing it would report
 * parity for text that validates nothing. So an asset without the import is a
 * failure with its own sentence, never a silent fall-through to the binding.
 *
 * Every failure is returned, not thrown: both callers fail closed on it with
 * their own report.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { parseModule } from '../ts-ast-reader'

const VALIDATOR_DIR = 'src/infrastructure/automations/typescript-validator'

/** The validator layer, repository-relative. */
export const VALIDATOR_SOURCE = `${VALIDATOR_DIR}/layer.ts`
/** The prelude's text asset, repository-relative. */
export const PRELUDE_ASSET = `${VALIDATOR_DIR}/code-context-prelude.d.ts.txt`
/** The specifier `layer.ts` imports the asset by. */
export const PRELUDE_ASSET_SPECIFIER = './code-context-prelude.d.ts.txt'
/** The name the prelude is bound to in `layer.ts`, inline or imported. */
export const PRELUDE_BINDING = 'CODE_CONTEXT_PRELUDE'

export type PreludeReading =
  | { readonly ok: true; readonly text: string; readonly origin: string }
  | { readonly ok: false; readonly reason: string }

const findVariableInitializer = (
  sourceFile: ts.SourceFile,
  name: string
): ts.Expression | undefined => {
  const visit = (node: ts.Node): ts.Expression | undefined => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer !== undefined
    ) {
      return node.initializer
    }
    return ts.forEachChild(node, visit)
  }
  return visit(sourceFile)
}

/**
 * The cooked text of an INLINE `const CODE_CONTEXT_PRELUDE = \`…\`` in the layer
 * source, or `undefined` when there is none.
 */
export const extractPreludeBinding = (layerSource: string): string | undefined => {
  const initializer = findVariableInitializer(parseModule('layer.ts', layerSource), PRELUDE_BINDING)
  if (initializer === undefined) return undefined
  if (ts.isNoSubstitutionTemplateLiteral(initializer)) return initializer.text
  // Handle the substitution form too, so a future interpolation does not
  // silently turn into "prelude not found".
  if (ts.isTemplateExpression(initializer)) {
    return [
      initializer.head.text,
      ...initializer.templateSpans.map((span) => span.literal.text),
    ].join('')
  }
  return undefined
}

/**
 * Does the layer source import the asset as the prelude binding, as text?
 * Requires all three: the asset specifier, `CODE_CONTEXT_PRELUDE` as the
 * default import, and a `type: 'text'` import attribute. Without the attribute
 * Bun would resolve the specifier as a module, not as the file's text.
 */
export const importsPreludeAsset = (layerSource: string): boolean =>
  parseModule('layer.ts', layerSource).statements.some((statement) => {
    if (!ts.isImportDeclaration(statement)) return false
    if (!ts.isStringLiteral(statement.moduleSpecifier)) return false
    if (statement.moduleSpecifier.text !== PRELUDE_ASSET_SPECIFIER) return false
    if (statement.importClause?.name?.text !== PRELUDE_BINDING) return false
    const attributes = statement.attributes?.elements ?? []
    return attributes.some(
      (attribute) =>
        attribute.name.text === 'type' &&
        ts.isStringLiteral(attribute.value) &&
        attribute.value.text === 'text'
    )
  })

/**
 * Pure resolution over already-read inputs. `assetText` is `undefined` when the
 * asset file does not exist.
 */
export const resolvePrelude = (
  layerSource: string,
  assetText: string | undefined
): PreludeReading => {
  if (assetText !== undefined) {
    if (!importsPreludeAsset(layerSource)) {
      return {
        ok: false,
        reason:
          `${PRELUDE_ASSET} exists but ${VALIDATOR_SOURCE} does not import it as ` +
          `\`import ${PRELUDE_BINDING} from '${PRELUDE_ASSET_SPECIFIER}' with { type: 'text' }\`; ` +
          'an unwired asset is text the boot gate never reads. Wire it, or delete it ' +
          `and keep the inline \`${PRELUDE_BINDING}\` binding.`,
      }
    }
    return { ok: true, text: assetText, origin: PRELUDE_ASSET }
  }
  const inline = extractPreludeBinding(layerSource)
  if (inline === undefined) {
    return {
      ok: false,
      reason:
        `neither ${PRELUDE_ASSET} nor an inline \`const ${PRELUDE_BINDING} = \`…\`\` ` +
        `in ${VALIDATOR_SOURCE} was found`,
    }
  }
  return { ok: true, text: inline, origin: VALIDATOR_SOURCE }
}

/** Read both inputs from `root` and resolve. */
export const readPrelude = (root: string): PreludeReading => {
  const layerSource = readFileSync(join(root, VALIDATOR_SOURCE), 'utf8')
  const assetPath = join(root, PRELUDE_ASSET)
  const assetText = existsSync(assetPath) ? readFileSync(assetPath, 'utf8') : undefined
  return resolvePrelude(layerSource, assetText)
}
