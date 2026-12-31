/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { resolveRunContextValue } from '../resolve-trigger-data'
import {
  buildStepsResultView,
  finalNestedActionProps,
  renderNestedActionProps,
} from './run-context-resolution'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

/** The production engine: these tests pin the resolvers' contract with it. */
const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

/**
 * The whole-string `{{name}}` contract a handler relies on inside a `path`
 * branch or a loop body: a path unwraps to its raw value, a MISSING path stays
 * `undefined` (a write then skips the key rather than storing ''), and only a
 * Sovrium helper such as `{{now}}` falls back to rendering.
 */
describe('resolveRunContextValue', () => {
  test('an unknown whole-string path stays undefined', () => {
    expect(resolveRunContextValue('{{nope}}', {}, templates)).toBeUndefined()
    expect(resolveRunContextValue('{{step.missing}}', { step: {} }, templates)).toBeUndefined()
  })

  test('a Handlebars built-in name is not a helper call: it stays undefined', () => {
    for (const name of ['each', 'if', 'log', 'lookup', 'with', 'unless']) {
      expect(resolveRunContextValue(`{{${name}}}`, {}, templates), name).toBeUndefined()
    }
  })

  test('an inherited member is not a value of the context', () => {
    expect(resolveRunContextValue('{{constructor}}', {}, templates)).toBeUndefined()
    expect(resolveRunContextValue('{{__proto__}}', {}, templates)).toBeUndefined()
    expect(resolveRunContextValue('{{step.valueOf}}', { step: {} }, templates)).toBeUndefined()
  })

  test('a Sovrium helper renders when no key of its name exists', () => {
    expect(resolveRunContextValue('{{now}}', {}, templates)).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(resolveRunContextValue('{{today}}', {}, templates)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('a key named like a helper reads as the key', () => {
    expect(resolveRunContextValue('{{now}}', { now: 'field' }, templates)).toBe('field')
    expect(resolveRunContextValue('{{toString}}', { toString: 'field' }, templates)).toBe('field')
  })

  test('a looked-up value is returned, never rendered as a template', () => {
    const context = { record: { note: '{{now}}', plan: '{{lookup this "x"}}' } }
    expect(resolveRunContextValue('{{record.note}}', context, templates)).toBe('{{now}}')
    expect(resolveRunContextValue('{{record.plan}}', context, templates)).toBe(
      '{{lookup this "x"}}'
    )
  })
})

describe('buildStepsResultView', () => {
  test('adds a .result alias beside the bare keys', () => {
    const view = buildStepsResultView({ pickPlan: { value: 'pro' } })
    expect(view['pickPlan']).toEqual({ value: 'pro', result: { value: 'pro' } })
  })

  test('passes an output that already carries result through untouched', () => {
    const output = { result: { decision: 'approved' } }
    expect(buildStepsResultView({ ask: output })['ask']).toBe(output)
  })
})

/**
 * A named template called from a path or a loop carries its `$vars`: they are
 * filled in against the same context as its props, so an inline template
 * inside it reads them, as it does at the top level.
 */
describe('nested template variables', () => {
  const call = {
    name: 'welcomeAttendee',
    type: 'email',
    operator: 'send',
    props: { to: '{{loop.item.email}}' },
    $vars: { guest: '{{loop.item.name}}', event: '{{trigger.data.event}} (speakers)' },
  }
  const context = {
    loop: { item: { email: 'hugo@example.com', name: 'Hugo' } },
    trigger: { data: { event: 'Nantes Summit' } },
  }

  test('a rendered nested action fills its $vars in with its props', () => {
    const rendered = renderNestedActionProps(call, context, templates)
    expect(rendered.props['to']).toBe('hugo@example.com')
    expect(rendered.templateVars).toEqual({ guest: 'Hugo', event: 'Nantes Summit (speakers)' })
  })

  test('final props carry their $vars as given', () => {
    expect(finalNestedActionProps(call).templateVars).toEqual(call.$vars)
  })

  test('an action that is no template call carries no variables', () => {
    const { $vars: _vars, ...plain } = call
    expect(renderNestedActionProps(plain, context, templates).templateVars).toBeUndefined()
    expect('templateVars' in finalNestedActionProps(plain)).toBe(false)
  })
})

/**
 * A browser action nested in a path or a loop: what it fills itself (`steps`,
 * `credentials`) is kept as written there — so a `$env` secret never reaches
 * the stored input — and marked, so the handler still fills it when reached.
 */
describe('handler-filled props of a nested action', () => {
  const context = {
    loop: { item: { email: 'ada@example.com', site: 'portal.example.com' } },
    trigger: { data: {} },
  }

  test("a browser/agent's credentials are kept as written, marked for the handler to fill", () => {
    const agent = {
      name: 'signIn',
      type: 'browser',
      operator: 'agent',
      props: {
        allowedHosts: ['{{loop.item.site}}'],
        credentials: { email: '{{loop.item.email}}', password: '$env.PORTAL_PASSWORD' },
      },
    }
    const rendered = renderNestedActionProps(agent, context, templates)
    expect(rendered.props['allowedHosts']).toEqual(['portal.example.com'])
    expect(rendered.props['credentials']).toEqual(agent.props.credentials)
    expect(rendered.handlerFills).toBe(true)
  })

  test("a browser/run's steps are kept as written, marked for the handler to fill", () => {
    const steps = [{ do: 'fill', target: { label: 'Email' }, value: '{{loop.item.email}}' }]
    const run = { name: 'file', type: 'browser', operator: 'run', props: { steps } }
    const rendered = renderNestedActionProps(run, context, templates)
    expect(rendered.props['steps']).toEqual(steps)
    expect(rendered.handlerFills).toBe(true)
  })

  test('an action that fills nothing itself is not marked', () => {
    const set = {
      name: 'echo',
      type: 'data',
      operator: 'set',
      props: { value: '{{loop.item.email}}' },
    }
    expect('handlerFills' in renderNestedActionProps(set, context, templates)).toBe(false)
  })

  test('final props a step handed over are never marked', () => {
    const agent = { name: 'a', type: 'browser', operator: 'agent', props: { credentials: {} } }
    expect('handlerFills' in finalNestedActionProps(agent)).toBe(false)
  })
})
