/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The types of an operation's arguments, as an AI reads them.
 *
 * {@link unionsTyped} says what an argument of several shapes takes as one
 * `type` list, for `sovrium op --list`. {@link typedSchema} is the short form
 * the desktop window's assistant is sent on every request: each argument's own
 * type and nothing else. Never a list of types there: some providers refuse
 * every tool for one. An argument of several shapes is text, which each
 * operation reads as the yes, the number or the list it holds, with its
 * example beside it. Pure.
 */

import type { ConfigToolDefinition } from './config-mcp-tools'

type Node = Readonly<Record<string, unknown>>

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** An argument of several shapes as one node: every type it takes, its list's own keys kept. */
const unionTyped = (node: Node): Node => {
  const { anyOf, ...rest } = node
  if (!Array.isArray(anyOf) || !anyOf.every((shape) => isNode(shape) && 'type' in shape))
    return node
  const shapes: readonly Node[] = anyOf
  return shapes.reduce<Node>((all, { type: _type, ...shape }) => ({ ...all, ...shape }), {
    type: shapes.map(({ type }) => type),
    ...rest,
  })
}

/** A JSON Schema fragment whose every argument of several shapes says its types. */
export const unionsTyped = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(unionsTyped)
  if (!isNode(value)) return value
  return unionTyped(
    Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, unionsTyped(inner)]))
  )
}

const typedArgument = (argument: unknown): Node => {
  if (!isNode(argument)) return { type: 'string' }
  const { type, items, description } = argument
  if (Array.isArray(type)) return { type: 'string', description }
  return type === 'array' ? { type, items: { type: typedArgument(items)['type'] } } : { type }
}

/** An operation's argument schema as the window's assistant is sent it. */
export const typedSchema = (
  schema: ConfigToolDefinition['inputSchema']
): ConfigToolDefinition['inputSchema'] => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(schema.properties).map(([name, argument]) => [name, typedArgument(argument)])
  ),
  ...(schema.required === undefined || schema.required.length === 0
    ? {}
    : { required: schema.required }),
})
