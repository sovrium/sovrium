/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE ARTICLE AN EXACT OPTION NAME BELONGS TO, for `sovrium docs search`.
 *
 * A request that is an option path (`llms.full`, `tables[].permissions`) or an
 * option name (`allowDestructive`) is answered first with the article
 * `sovrium docs config` names as that option's owner, not with whichever page
 * mentions it most. The path is resolved by the config lookup itself, so the
 * two answers can never name different articles. A bare name is resolved
 * against each article's own schemas: the article whose schema declares a key
 * of that name.
 */

import { lookupConfigOption } from '@/application/use-cases/admin/docs-lookup'
import { asWritten } from '@/application/use-cases/admin/docs-lookup-encoded-ast'
import { schemaOptionAt } from '@/domain/models/app/design/schema-option-tree'
import type { DocsCorpusEntry } from '@/application/use-cases/admin/docs-lookup'
import type { SchemaNode } from '@/domain/models/app/design/type-introspection'

/** A config path or key as the config writes it: no space, no quote. */
const OPTION_PATH = /^[A-Za-z][\w]*(?:\[\])*(?:\.[A-Za-z][\w:]*(?:\[\])*)*$/

/** A bare camelCase key, `allowDestructive`: a name, not a word of a request. */
const CAMEL_CASE_KEY = /^[a-z]+[A-Z][A-Za-z0-9]*$/

/**
 * The owner of the option `query` names exactly, or `undefined` when it names
 * none: a request in words, a key no schema declares.
 *
 * @param root - `astOf(AppSchema)`.
 * @param astOfValue - `astOf`, injected as the config lookup takes it.
 */
export const searchOwner = (
  root: SchemaNode | undefined,
  query: string,
  corpus: readonly DocsCorpusEntry[],
  astOfValue: (value: unknown) => SchemaNode | undefined
): string | undefined => {
  const name = query.trim()
  if (root === undefined || !OPTION_PATH.test(name)) return undefined
  const owner = lookupConfigOption(root, name, corpus, astOfValue)?.owner
  if (owner !== undefined || !CAMEL_CASE_KEY.test(name)) return owner
  const written = asWritten(astOfValue)
  return corpus
    .filter((entry) =>
      entry.documents.some((document) => {
        const node = astOfValue(document)
        return node !== undefined && schemaOptionAt(written(node), name) !== undefined
      })
    )
    .map((entry) => entry.address)
    .toSorted()[0]
}
