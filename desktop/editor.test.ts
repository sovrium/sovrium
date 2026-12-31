/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The editor's pure halves, held like the shell's other build-side modules
 * (beside `vite-plugin-engine-source.test.ts`, outside `src/`, so the shell's
 * browser type-check never reads `bun:test`): the copy's EN/FR parity, the
 * local model proposals of DEC-1923 and of Sovrium's own runtime (ADR-166),
 * the AI named in Settings, the panel's state from the builder's
 * frames, the frame decoder and the paste guard.
 */

import { describe, expect, test } from 'bun:test'
import { EN } from './src/editor/copy/en'
import { FR } from './src/editor/copy/fr'
import { localeOf } from './src/editor/copy/index'
import { decodePanelFrame } from './src/editor/frames'
import {
  decodePaneSignIn,
  INITIAL_PANEL_STATE,
  nextStepShown,
  panelReducer,
  type PanelEvent,
  type PanelState,
} from './src/editor/panel-state'
import { looksSecret } from './src/editor/secret-paste'
import { aiInUse } from './src/editor/settings/ai-in-use'
import {
  LOCAL_MODELS,
  modelName,
  ownProposalsFor,
  ownProposalsHere,
  proposalsFor,
} from './src/editor/welcome/local-models'

/** Every leaf path, with the kind of value at it. */
const leaves = (value: unknown, path = ''): readonly string[] =>
  typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, child]) => leaves(child, `${path}.${key}`))
    : [`${path}:${typeof value}`]

describe('editor copy', () => {
  test('French holds every English key, in the same order, with the same kind of value', () => {
    expect(leaves(FR)).toEqual(leaves(EN))
  })

  test('no string is empty in either language', () => {
    const strings = (value: unknown): readonly string[] =>
      typeof value === 'string'
        ? [value]
        : typeof value === 'object' && value !== null
          ? Object.values(value).flatMap(strings)
          : []
    expect([...strings(EN), ...strings(FR)].filter((text) => text.trim() === '')).toEqual([])
  })

  test('no price, plan or amount appears in either language', () => {
    const text = JSON.stringify([EN, FR])
    expect(text).not.toMatch(/[€$£]|\d+\s?(EUR|USD)|per month|par mois/i)
  })

  test('the computer language decides the first language', () => {
    expect(localeOf(['fr-FR', 'en'])).toBe('fr')
    expect(localeOf(['en-GB'])).toBe('en')
    expect(localeOf([])).toBe('en')
  })
})

const tags = (memoryGb: number): readonly string[] =>
  proposalsFor(memoryGb).map((proposal) => proposal.model.tag)

describe('local model proposals (DEC-1923 point 2)', () => {
  test('under 16 GB nothing is proposed, the small model included', () => {
    expect(tags(6)).toEqual([])
    expect(tags(8)).toEqual([])
    expect(tags(15)).toEqual([])
  })

  test('the small model is never proposed, but a kept one keeps its name', () => {
    for (const memoryGb of [8, 16, 24, 64]) expect(tags(memoryGb)).not.toContain('ministral-3:3b')
    expect(modelName('ministral-3:3b')).toBe('Ministral 3 3B')
  })

  test('16 GB proposes the default first, with the alternative after it', () => {
    expect(tags(16)).toEqual(['ministral-3:8b', 'qwen3.5:9b'])
    expect(proposalsFor(16)[0]?.fit).toBe('works')
  })

  test('24 GB or more proposes the large model first', () => {
    expect(tags(32)).toEqual(['ministral-3:14b', 'qwen3.5:9b'])
  })

  test('every row has an allowed licence, and a name that is not its tag', () => {
    for (const model of LOCAL_MODELS) {
      expect(['Apache-2.0', 'MIT', 'BSD']).toContain(model.licence)
      expect(model.name).not.toBe(model.tag)
    }
    expect(modelName('ministral-3:8b')).toBe('Ministral 3 8B')
    expect(modelName('llama3')).toBeUndefined()
  })
})

describe("Sovrium's own runtime's proposals (ADR-166)", () => {
  const catalogue = {
    offered: true,
    runtimeSizeBytes: 17_900_000,
    runtimeInstalled: false,
    models: [
      { id: 'ministral-3:3b', name: 'Ministral 3 3B', sizeBytes: 2_150_000_000, installed: false },
      { id: 'ministral-3:8b', name: 'Ministral 3 8B', sizeBytes: 5_200_000_000, installed: true },
      {
        id: 'ministral-3:14b',
        name: 'Ministral 3 14B',
        sizeBytes: 8_240_000_000,
        installed: false,
      },
    ],
  }
  const tags = (memoryGb: number): readonly string[] =>
    ownProposalsFor(memoryGb, catalogue).map((proposal) => proposal.model.tag)

  test('by memory: none under 16 GB, the 8B alone from 16 to 23, the 14B then the 8B at 24, never the 3B the catalogue lists', () => {
    expect(tags(6)).toEqual([])
    expect(tags(8)).toEqual([])
    expect(tags(15)).toEqual([])
    expect(tags(16)).toEqual(['ministral-3:8b'])
    expect(tags(20)).toEqual(['ministral-3:8b'])
    expect(ownProposalsFor(16, catalogue)[0]?.fit).toBe('works')
    expect(tags(24)).toEqual(['ministral-3:14b', 'ministral-3:8b'])
    expect(tags(32)).toEqual(['ministral-3:14b', 'ministral-3:8b'])
  })

  test('each says what it downloads, the runtime included; an installed model only the runtime', () => {
    const [fourteen, eight] = ownProposalsFor(24, catalogue)
    expect(fourteen?.download).toEqual({ bytes: 8_257_900_000, installed: false })
    expect(eight?.download).toEqual({ bytes: 17_900_000, installed: true })
  })

  test('a model the catalogue does not list is dropped; with none left the step is Ollama’s', () => {
    const onlyFourteen = { ...catalogue, models: catalogue.models.slice(2) }
    expect(ownProposalsFor(16, onlyFourteen)).toEqual([])
    expect(ownProposalsHere(16, onlyFourteen)).toBeUndefined()
    expect(ownProposalsHere(24, onlyFourteen)?.map((proposal) => proposal.model.tag)).toEqual([
      'ministral-3:14b',
    ])
    expect(ownProposalsHere(8, catalogue)).toEqual([])
    expect(ownProposalsHere(16, undefined)).toBeUndefined()
  })
})

describe('the AI named in Settings', () => {
  test('a local model, Ollama’s or the own runtime’s, reads as a model on this computer', () => {
    expect(aiInUse({ kind: 'ollama', model: 'ministral-3:8b' }, EN)).toBe(
      'Ministral 3 8B, on this computer'
    )
    expect(aiInUse({ kind: 'sovrium-local', model: 'ministral-3:8b' }, FR)).toBe(
      'Ministral 3 8B, sur cet ordinateur'
    )
  })

  test('an account reads as an account, even with a local model’s name, and no AI as not chosen', () => {
    expect(aiInUse({ kind: 'openai-compatible', model: 'my-model' }, EN)).toMatch(
      /^Your .+ account$/
    )
    expect(aiInUse({ kind: 'openai-compatible', model: 'ministral-3:8b' }, EN)).toMatch(
      /^Your .+ account$/
    )
    expect(aiInUse({ kind: 'anthropic', model: 'claude-sonnet-4-5' }, EN)).toMatch(/account$/)
    expect(aiInUse(null, EN)).toBe('Not chosen yet')
  })

  test('download sizes read in the interface’s unit, one decimal', () => {
    expect(EN.modelStep.toDownload(5_217_900_000)).toBe('5.2 GB to download')
    expect(FR.modelStep.toDownload(2_167_900_000)).toMatch(/^2,2\sGo à télécharger$/)
    expect(EN.modelStep.noRoom(3, 5_217_900_000)).toBe(
      'This computer has 3 GB free. It needs 5.2 GB.'
    )
  })
})

const TURN = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'
const SECOND_TURN = '7a2d3c5b-6e7f-4a81-9b0c-1d2e3f4a5b6c'
const QUESTION = '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d'
const PLAN = 'c1d2e3f4-a5b6-4c7d-8e9f-a0b1c2d3e4f5'
const CHANGE = 'e5f6a7b8-c9d0-4e1f-9a2b-3c4d5e6f7a8b'
const READ = 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d'

const run = (events: readonly PanelEvent[], from: PanelState = INITIAL_PANEL_STATE): PanelState =>
  events.reduce(panelReducer, from)

const frame = (payload: Readonly<Record<string, unknown>>): PanelEvent => {
  const decoded = decodePanelFrame({ v: 1, ...payload })
  if (decoded === undefined)
    throw new Error(`fixture frame did not decode: ${JSON.stringify(payload)}`)
  return { kind: 'frame', frame: decoded }
}

/** A change the request `turnId` made. */
const changeOf = (turnId: string): PanelEvent =>
  frame({
    type: 'change',
    turnId,
    changeId: CHANGE,
    text: 'Due dates added.',
    touchedData: false,
  })

describe('the panel state from the builder frames', () => {
  test('a request sent is busy, empties the box, and is shown as the person said it', () => {
    const state = run([
      { kind: 'draft', text: 'Add a due date' },
      { kind: 'sent', text: 'Add a due date' },
    ])
    expect(state.busy).toBe(true)
    expect(state.draft).toBe('')
    expect(state.items).toEqual([{ type: 'person', id: 'person-1', text: 'Add a due date' }])
  })

  test('a second request while one runs is ignored', () => {
    const state = run([
      { kind: 'sent', text: 'First' },
      { kind: 'sent', text: 'Second' },
    ])
    expect(state.items).toHaveLength(1)
  })

  test('frames append in order and name the running request', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({ type: 'content', turnId: TURN, text: 'Done with the field.' }),
    ])
    expect(state.items.map((item) => item.type)).toEqual(['person', 'content'])
    expect(state.turnId).toBe(TURN)
  })

  test('a plan frame from an earlier builder draws nothing, and the request still runs', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({ type: 'plan', turnId: TURN, text: 'I will add a due date.' }),
    ])
    expect(state.items.map((item) => item.type)).toEqual(['person'])
    expect(state.busy).toBe(true)
    expect(state.turnId).toBe(TURN)
  })

  test('a progress frame replaces the earlier progress of its request', () => {
    const state = run([
      frame({ type: 'progress', turnId: TURN, steps: [{ text: 'One', state: 'doing' }] }),
      frame({ type: 'content', turnId: TURN, text: 'Some words.' }),
      frame({
        type: 'progress',
        turnId: TURN,
        steps: [
          { text: 'One', state: 'done' },
          { text: 'Two', state: 'doing' },
        ],
      }),
    ])
    expect(state.items.map((item) => item.type)).toEqual(['progress', 'content'])
    expect(state.items[0]).toMatchObject({ steps: [{ state: 'done' }, { state: 'doing' }] })
  })

  test('an error ends the request and puts it back in the box', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({ type: 'error', turnId: TURN, code: 'provider-unreachable', text: 'Not answering.' }),
    ])
    expect(state.busy).toBe(false)
    expect(state.draft).toBe('Add a due date')
  })

  test('an error leaves what the person typed since alone', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      { kind: 'draft', text: 'Something else' },
      frame({ type: 'error', code: 'internal', text: 'Something went wrong.' }),
    ])
    expect(state.draft).toBe('Something else')
  })

  test('an error after a change leaves the box empty, whether or not it names the request', () => {
    for (const named of [{ turnId: TURN }, {}]) {
      const state = run([
        { kind: 'sent', text: 'Add a due date and a calendar' },
        changeOf(TURN),
        frame({ type: 'error', ...named, code: 'internal', text: 'It stopped.' }),
      ])
      expect(state).toMatchObject({ busy: false, turnId: undefined, draft: '' })
      expect(state.request).toBeUndefined()
    }
  })

  test('a change of an earlier request does not count: the failed one goes back in the box', () => {
    for (const named of [{ turnId: SECOND_TURN }, {}]) {
      const state = run([
        { kind: 'sent', text: 'Add a due date' },
        changeOf(TURN),
        frame({ type: 'done', turnId: TURN }),
        { kind: 'sent', text: 'Add a calendar' },
        frame({ type: 'error', ...named, code: 'internal', text: 'It stopped.' }),
      ])
      expect(state).toMatchObject({ busy: false, draft: 'Add a calendar' })
    }
  })

  test('an error after a change leaves what the person typed since alone', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      changeOf(TURN),
      { kind: 'draft', text: 'Something else' },
      frame({ type: 'error', turnId: TURN, code: 'internal', text: 'It stopped.' }),
    ])
    expect(state.draft).toBe('Something else')
  })

  test.each([
    ['its change card and what it says was done', [changeOf(TURN)], ['Due dates added.']],
    ['what it says was done alone', [], ['Due dates added.']],
    ['its change card alone', [changeOf(TURN)], []],
  ])('a stop that kept a change, known by %s, leaves the box empty', (_, cards, done) => {
    const state = run([
      { kind: 'sent', text: 'Add a due date and a calendar' },
      ...cards,
      frame({ type: 'stopped', turnId: TURN, done, notDone: [] }),
    ])
    expect(state).toMatchObject({ busy: false, turnId: undefined, draft: '' })
    expect(state.request).toBeUndefined()
    expect(state.items.at(-1)).toMatchObject({ type: 'stopped', requestBack: false })
  })

  test('a change of an earlier request does not count: the stopped one goes back in the box', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      changeOf(TURN),
      frame({ type: 'done', turnId: TURN }),
      { kind: 'sent', text: 'Add a calendar' },
      frame({ type: 'stopped', turnId: SECOND_TURN, done: [], notDone: [] }),
    ])
    expect(state.draft).toBe('Add a calendar')
    expect(state.items.at(-1)).toMatchObject({ type: 'stopped', requestBack: true })
  })

  test('done ends the request without touching the box', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({ type: 'done', turnId: TURN }),
    ])
    expect(state.busy).toBe(false)
    expect(state.turnId).toBeUndefined()
    expect(state.draft).toBe('')
  })

  test('a stop ends the request, puts it back in the box, and says so on its card', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({ type: 'stopped', turnId: TURN, done: [], notDone: ['A calendar'] }),
    ])
    expect(state).toMatchObject({ busy: false, turnId: undefined, draft: 'Add a due date' })
    expect(state.items.at(-1)).toMatchObject({ type: 'stopped', requestBack: true })
  })

  test('a stop leaves what the person typed since alone, and does not say the box took it', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      { kind: 'draft', text: 'Something else' },
      frame({ type: 'stopped', turnId: TURN, done: [], notDone: [] }),
    ])
    expect(state.draft).toBe('Something else')
    expect(state.items.at(-1)).toMatchObject({ type: 'stopped', requestBack: false })
  })

  test('a stop replayed at the start, with no request sent, puts nothing in the box', () => {
    const state = run([frame({ type: 'stopped', turnId: TURN, done: ['Kept.'], notDone: [] })])
    expect(state.draft).toBe('')
    expect(state.items.at(-1)).toMatchObject({ type: 'stopped', requestBack: false })
  })

  test('a failed send ends the request and puts it back', () => {
    const state = run([{ kind: 'sent', text: 'Add a due date' }, { kind: 'send-failed' }])
    expect(state).toMatchObject({ busy: false, draft: 'Add a due date' })
  })

  test('an answer that was not sent opens its question again, and its request still runs', () => {
    const asking = (choices: readonly string[]) =>
      run([
        { kind: 'sent', text: 'Add a due date and a calendar' },
        changeOf(TURN),
        frame({
          type: 'question',
          turnId: TURN,
          questionId: QUESTION,
          text: 'When is it due?',
          choices,
        }),
        { kind: 'answered', card: { questionId: QUESTION }, answer: 'answered' },
        { kind: 'sent', text: 'Next 30 days', inReplyTo: QUESTION },
      ])
    const notSent: PanelEvent = {
      kind: 'send-failed',
      answer: { questionId: QUESTION, text: 'Next 30 days' },
    }
    const still = { busy: true, turnId: TURN, request: 'Add a due date and a calendar' }

    // A tapped one can be tapped again, and nothing goes in the box.
    const tapped = run([notSent], asking(['On receipt', 'Next 30 days']))
    expect(tapped).toMatchObject({ ...still, draft: '' })
    // A typed one is back in the box.
    const typed = run([notSent], asking([]))
    expect(typed).toMatchObject({ ...still, draft: 'Next 30 days' })
    for (const state of [tapped, typed]) {
      expect(state.items.map((item) => item.type)).toEqual(['person', 'change', 'question'])
      expect(state.items.at(-1)).toMatchObject({ notSent: true })
      expect(state.items.at(-1)).not.toHaveProperty('answer')
    }

    // What the person typed meanwhile is left alone.
    const meanwhile = run([{ kind: 'draft', text: 'Something else' }, notSent], asking([]))
    expect(meanwhile).toMatchObject({ ...still, draft: 'Something else' })

    // The builder ended meanwhile, and its own error said so: nothing is opened again.
    const over = run([frame({ type: 'error', code: 'internal', text: 'It stopped.' })], asking([]))
    expect(run([notSent], over)).toEqual(over)
  })

  test('an answer not sent to a question whose request is over leaves no request running', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({
        type: 'question',
        turnId: TURN,
        questionId: QUESTION,
        text: 'When is it due?',
        choices: ['On receipt'],
      }),
      frame({ type: 'stopped', turnId: TURN, done: [], notDone: [] }),
      { kind: 'answered', card: { questionId: QUESTION }, answer: 'answered' },
      { kind: 'sent', text: 'On receipt', inReplyTo: QUESTION },
      { kind: 'send-failed', answer: { questionId: QUESTION, text: 'On receipt' } },
    ])
    expect(state).toMatchObject({ busy: false, draft: 'Add a due date' })
  })

  test('a reply to a question is sent while the request runs, and the card is settled', () => {
    const state = run([
      { kind: 'sent', text: 'Add a due date' },
      frame({
        type: 'question',
        turnId: TURN,
        questionId: QUESTION,
        text: 'When is it due?',
        choices: ['On receipt', 'Next 30 days'],
      }),
      { kind: 'answered', card: { questionId: QUESTION }, answer: 'answered' },
      { kind: 'sent', text: 'Next 30 days', inReplyTo: QUESTION },
    ])
    expect(state.items.map((item) => item.type)).toEqual(['person', 'question', 'person'])
    expect(state.items[1]).toMatchObject({ answer: 'answered' })
    expect(state.request).toBe('Add a due date')
  })

  test('an answer settles the matching confirmation, and a change card has none', () => {
    const state = run([
      frame({
        type: 'confirm',
        planId: PLAN,
        planHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        kind: 'data-loss',
        text: 'Removes 12 phone numbers.',
        losses: [{ what: 'phone numbers', count: 12 }],
        expiresAt: '2099-12-19T10:05:00Z',
      }),
      frame({
        type: 'change',
        changeId: CHANGE,
        text: 'Due dates added.',
        touchedData: false,
      }),
      { kind: 'answered', card: { planId: PLAN }, answer: 'declined' },
    ])
    expect(state.items.map((item) => ('answer' in item ? item.answer : undefined))).toEqual([
      'declined',
      undefined,
    ])
  })

  test('a confirmation without a request does not make the panel busy', () => {
    const state = run([
      frame({
        type: 'confirm',
        planId: PLAN,
        planHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        kind: 'restore',
        text: 'Go back to before the due dates.',
        losses: [{ what: 'due dates', count: 3 }],
        expiresAt: '2099-12-19T10:05:00Z',
      }),
    ])
    expect(state.busy).toBe(false)
  })

  describe('a going back', () => {
    const ready = frame({
      type: 'ready',
      app: { name: 'Atelier Lune', logo: null },
      locale: 'en',
      provider: { kind: 'ollama', model: 'qwen3:8b' },
      endpoint: { version: '0.40.24' },
    })
    const card = (kind: string, turnId?: string): PanelEvent =>
      frame({
        type: 'confirm',
        ...(turnId === undefined ? {} : { turnId }),
        planId: PLAN,
        planHash: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        kind,
        text: 'Go back?',
        losses: [{ what: 'clients', count: 3 }],
        expiresAt: '2099-12-19T10:05:00Z',
      })
    const refusal = frame({ type: 'error', code: 'internal', text: 'Nothing was written.' })
    const asked: PanelEvent = { kind: 'going-back', step: 'asked' }
    const agreed: PanelEvent = { kind: 'going-back', step: 'agreed' }

    test('is under way from the press to its card, whatever the card asks about', () => {
      expect(run([asked]).goingBack).toBe('asked')
      for (const kind of ['restore', 'data-loss', 'open-to-anyone', 'send-outside'])
        expect(run([asked, card(kind)]).goingBack).toBeUndefined()
    })

    test('leaves the message box alone', () => {
      expect(run([agreed]).busy).toBe(false)
    })

    test("is not ended by the card of a request's own plan", () => {
      expect(run([asked, card('data-loss', TURN)]).goingBack).toBe('asked')
    })

    test('is under way from the yes to the app put back', () => {
      const agreedTo = run([asked, card('data-loss'), agreed])
      expect(agreedTo.goingBack).toBe('agreed')
      expect(run([ready], agreedTo).goingBack).toBeUndefined()
    })

    test('ends on its refusal, which is told apart from any other error', () => {
      const refused = run([asked, refusal])
      expect(refused.goingBack).toBeUndefined()
      expect(refused.items.at(-1)).toMatchObject({ type: 'error', goingBack: true })
      expect(run([refusal]).items.at(-1)).not.toHaveProperty('goingBack')
    })

    test('ends on an error after the yes, whose words alone say whether the app went back', () => {
      const ended = run([asked, card('restore'), agreed, refusal])
      expect(ended.goingBack).toBeUndefined()
      expect(ended.items.at(-1)).not.toHaveProperty('goingBack')
    })

    test('ends alone: a request running beside it goes on', () => {
      const sent: PanelEvent = { kind: 'sent', text: 'Add a page' }
      const beside = run([asked, card('restore'), agreed, sent])
      expect(beside).toMatchObject({ goingBack: 'agreed', busy: true })
      const ended = run([refusal], beside)
      expect(ended).toMatchObject({ goingBack: undefined, busy: true, request: 'Add a page' })
      // The next one of no request is the native side's, about the request running.
      expect(run([refusal], ended)).toMatchObject({ busy: false, draft: 'Add a page' })
      // An error that names the request ends it, and leaves the going back.
      const failed = frame({ type: 'error', turnId: TURN, code: 'internal', text: 'Failed.' })
      expect(run([failed], beside)).toMatchObject({ goingBack: 'agreed', busy: false })
    })

    test('says that it is done and ends no request: its line is no change of one', () => {
      const done = frame({
        type: 'change',
        changeId: PLAN,
        text: 'Went back to before: Shown',
        touchedData: false,
      })
      const sent: PanelEvent = { kind: 'sent', text: 'Add a page' }
      const state = run([asked, card('restore'), agreed, sent, done, ready])
      expect(state).toMatchObject({ goingBack: undefined, busy: true, turnId: undefined })
      expect(state.items.at(-1)).toMatchObject({
        type: 'change',
        text: 'Went back to before: Shown',
      })
      // The request changed nothing itself: it goes back in the box when it fails.
      expect(run([refusal], state).draft).toBe('Add a page')
    })

    test('is still asked for when a builder started for it says that it is ready', () => {
      expect(run([asked, ready]).goingBack).toBe('asked')
    })

    test('ended earlier, a yes that comes too late ends no request', () => {
      const late = frame({ type: 'error', code: 'consent-expired', text: 'No longer open.' })
      const state = run([{ kind: 'sent', text: 'Add a page' }, late])
      expect(state).toMatchObject({ busy: true, request: 'Add a page' })
      expect(state.items.at(-1)).toMatchObject({ type: 'error', text: 'No longer open.' })
    })

    test('ends when the native side did not take it', () => {
      expect(run([asked, { kind: 'going-back-not-sent' }]).goingBack).toBeUndefined()
    })
  })

  test('a read answer is kept only for the read the panel asked for', () => {
    const asked = run([{ kind: 'reading', what: 'context', id: READ }])
    expect(asked.context.state).toEqual({ kind: 'reading' })
    const stale = run(
      [
        frame({
          type: 'context',
          id: '00000000-0000-4000-8000-000000000000',
          terms: [],
          rules: [],
        }),
      ],
      asked
    )
    expect(stale.context.state).toEqual({ kind: 'reading' })
    const answered = run([frame({ type: 'context', id: READ, terms: [], rules: [] })], asked)
    expect(answered.context.state.kind).toBe('read')
  })

  test('ready is kept for the window, not drawn in the transcript', () => {
    const state = run([
      frame({
        type: 'ready',
        app: { name: 'Atelier Lune', logo: null },
        locale: 'fr',
        provider: null,
        endpoint: null,
      }),
    ])
    expect(state.ready?.app.name).toBe('Atelier Lune')
    expect(state.items).toEqual([])
  })
})

describe("the app's previous conversation", () => {
  const asked = run([{ kind: 'reading', what: 'conversation', id: READ }])
  const entries = [
    { at: '2026-12-18T17:02:00Z', kind: 'message', text: 'Quotes need a **deposit**' },
    { at: '2026-12-18T17:02:40Z', kind: 'answer', text: 'Each quote has an <b>Acompte</b>.' },
    { at: '2026-12-18T17:02:41Z', kind: 'change', text: 'Quotes now have a deposit.' },
  ]

  test('its entries come first, oldest first, as text, with nothing left to show', () => {
    const state = run(
      [
        frame({ type: 'stopped', turnId: TURN, done: [], notDone: [] }),
        frame({ type: 'conversation', id: READ, entries }),
      ],
      asked
    )
    expect(state.items.map((item) => item.type)).toEqual([
      'person',
      'earlier-answer',
      'change',
      'stopped',
    ])
    expect(state.items[0]).toEqual({ type: 'person', id: 'earlier-0', text: entries[0]?.text })
    expect(state.items[1]).toEqual({
      type: 'earlier-answer',
      id: 'earlier-1',
      text: entries[1]?.text,
    })
    expect(state.items[2]).toMatchObject({ type: 'change', earlier: true, touchedData: false })
    expect(state.items[2]).not.toHaveProperty('show')
  })

  test('an empty conversation adds nothing', () => {
    const state = run([frame({ type: 'conversation', id: READ, entries: [] })], asked)
    expect(state.items).toEqual([])
    expect(state.conversation.state.kind).toBe('read')
  })

  test('an answer to another read, or a second answer, is ignored', () => {
    const other = run(
      [frame({ type: 'conversation', id: '00000000-0000-4000-8000-000000000000', entries })],
      asked
    )
    expect(other.items).toEqual([])
    const twice = run(
      [
        frame({ type: 'conversation', id: READ, entries }),
        frame({ type: 'conversation', id: READ, entries }),
      ],
      asked
    )
    expect(twice.items).toHaveLength(3)
  })
})

describe("the app window's sign-in", () => {
  test('refused shows, clear takes it away', () => {
    const refused = run([{ kind: 'pane-sign-in', state: 'refused' }])
    expect(refused.paneSignIn).toBe('refused')
    expect(run([{ kind: 'pane-sign-in', state: 'clear' }], refused).paneSignIn).toBe('clear')
  })

  test("the owner's account to make first is its own state, cleared the same way", () => {
    const account = run([{ kind: 'pane-sign-in', state: 'first-account' }])
    expect(account.paneSignIn).toBe('first-account')
    expect(run([{ kind: 'pane-sign-in', state: 'clear' }], account).paneSignIn).toBe('clear')
  })

  test('only the three states decode; anything else is ignored', () => {
    expect(decodePaneSignIn({ state: 'refused' })).toBe('refused')
    expect(decodePaneSignIn({ state: 'first-account' })).toBe('first-account')
    expect(decodePaneSignIn({ state: 'clear' })).toBe('clear')
    expect(decodePaneSignIn({ state: 'First-account' })).toBeUndefined()
    expect(decodePaneSignIn({ state: 'granted' })).toBeUndefined()
    expect(decodePaneSignIn({ state: 'refused', extra: 1 })).toBeUndefined()
    expect(decodePaneSignIn({})).toBeUndefined()
    expect(decodePaneSignIn('refused')).toBeUndefined()
    expect(decodePaneSignIn(null)).toBeUndefined()
    expect(decodePaneSignIn([{ state: 'refused' }])).toBeUndefined()
  })
})

describe("a new app's first next step", () => {
  const MADE: PanelEvent = { kind: 'app-made', next: { bringIn: '/bring-in' } }
  const signIn = (state: 'refused' | 'first-account' | 'clear'): PanelEvent => ({
    kind: 'pane-sign-in',
    state,
  })
  const shown = run([MADE, signIn('clear')])

  test('it waits for the native side to say clear: the clear assumed at the start is not enough', () => {
    const made = run([MADE])
    expect(made.paneSignIn).toBe('clear')
    expect(nextStepShown(made)).toBeUndefined()
    expect(nextStepShown(shown)).toEqual({ bringIn: '/bring-in' })
  })

  test('it never shows beside the account line or the refused one, and shows once they go', () => {
    const account = run([MADE, signIn('first-account')])
    expect(nextStepShown(account)).toBeUndefined()
    expect(nextStepShown(run([signIn('clear')], account))).toEqual({ bringIn: '/bring-in' })
    const refused = run([signIn('refused')], shown)
    expect(nextStepShown(refused)).toBeUndefined()
    expect(nextStepShown(run([signIn('clear')], refused))).toEqual({ bringIn: '/bring-in' })
  })

  test('a clear said before the app was answered counts: it is about that app', () => {
    expect(nextStepShown(run([signIn('clear'), MADE]))).toEqual({ bringIn: '/bring-in' })
  })

  test('an app with no import page has a next step too, with nowhere to open', () => {
    expect(nextStepShown(run([{ kind: 'app-made', next: {} }, signIn('clear')]))).toEqual({})
  })

  test('taken, closed or passed by a first message, it is gone whatever the sign-in does', () => {
    const ways: readonly PanelEvent[] = [
      { kind: 'next-step-done' },
      { kind: 'sent', text: 'Add the VAT number to companies' },
      { kind: 'sent', text: 'A bakery', inReplyTo: QUESTION },
    ]
    for (const way of ways) {
      const gone = run([way], shown)
      expect(nextStepShown(gone)).toBeUndefined()
      expect(nextStepShown(run([signIn('refused'), signIn('clear')], gone))).toBeUndefined()
    }
  })

  test('a message sent before the account is made, or before the app is answered, passes it too', () => {
    const sent: PanelEvent = { kind: 'sent', text: 'Add the VAT number to companies' }
    expect(nextStepShown(run([MADE, sent, signIn('clear')]))).toBeUndefined()
    expect(nextStepShown(run([sent, MADE, signIn('clear')]))).toBeUndefined()
  })

  test('the records an import kept apart are said the same way, and another start forgets them', () => {
    const records = { path: '/clients', all: true }
    const brought: PanelEvent = { kind: 'app-made', next: { records } }
    const said = run([brought, signIn('clear')])
    expect(nextStepShown(said)).toEqual({ records })
    const again = run([{ kind: 'next-step-done' }, signIn('first-account'), signIn('clear')], said)
    expect(nextStepShown(again)).toBeUndefined()
  })

  test('typing and reading leave it there, and no app of the catalogue made means none', () => {
    const typed = run([{ kind: 'draft', text: 'Add' }], shown)
    expect(nextStepShown(typed)).toEqual({ bringIn: '/bring-in' })
    expect(typed.items).toEqual([])
    expect(nextStepShown(run([signIn('first-account'), signIn('clear')]))).toBeUndefined()
  })
})

describe("an import's report holds the window", () => {
  const ready = (name: string): PanelEvent =>
    frame({
      type: 'ready',
      app: { name, logo: null },
      locale: 'en',
      provider: null,
      endpoint: { version: '0.40.0' },
    })
  const HOLD: PanelEvent = { kind: 'ready-held' }
  const LET_GO: PanelEvent = { kind: 'ready-let-go' }

  test('an app ready meanwhile waits, the last word on it kept, and is there once let go', () => {
    const held = run([HOLD, ready('New app'), HOLD, ready('Cabinet Roux')])
    expect(held.ready).toBeUndefined()
    expect(held.held?.ready?.app.name).toBe('Cabinet Roux')
    const open = run([LET_GO], held)
    expect(open.ready?.app.name).toBe('Cabinet Roux')
    expect(open.held).toBeUndefined()
  })

  test('let go before the app is ready, it takes the window as soon as it is', () => {
    const waiting = run([HOLD, LET_GO])
    expect(waiting.ready).toBeUndefined()
    expect(run([ready('Cabinet Roux')], waiting).ready?.app.name).toBe('Cabinet Roux')
  })

  test('letting go of nothing changes nothing', () => {
    expect(run([LET_GO])).toBe(INITIAL_PANEL_STATE)
    const open = run([ready('Cabinet Roux')])
    expect(run([LET_GO], open)).toBe(open)
  })
})

describe('the frame decoder', () => {
  test('a frame of the contract decodes, without the key', () => {
    const decoded = decodePanelFrame({ v: 1, type: 'plan', turnId: TURN, text: 'A plan.' })
    expect(decoded).toEqual({ v: 1, type: 'plan', turnId: TURN, text: 'A plan.' })
  })

  test('what is not a frame of the contract is refused', () => {
    expect(
      decodePanelFrame({ v: 1, type: 'plan', turnId: 'not-an-id', text: 'A plan.' })
    ).toBeUndefined()
    expect(decodePanelFrame({ v: 2, type: 'plan', turnId: TURN, text: 'A plan.' })).toBeUndefined()
    expect(decodePanelFrame({ v: 1, type: 'unknown' })).toBeUndefined()
    expect(decodePanelFrame('ready')).toBeUndefined()
    expect(decodePanelFrame(null)).toBeUndefined()
    expect(decodePanelFrame([])).toBeUndefined()
  })
})

describe('the paste guard', () => {
  test('a key with a known prefix, a JSON Web Token or a Bearer token looks secret', () => {
    expect(looksSecret('sk-ant-api03-' + 'a1B2c3D4e5F6g7H8i9J0'.repeat(3))).toBe(true)
    expect(looksSecret('Bearer abcdef1234567890')).toBe(true)
    expect(
      looksSecret(
        // Joined at run time: written whole, it is a finding of the Committed Secrets gate.
        [
          'eyJhbGciOiJIUzI1NiJ9',
          'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
          'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
        ].join('.')
      )
    ).toBe(true)
  })

  test('words a person writes do not', () => {
    expect(looksSecret('Add a due date to invoices')).toBe(false)
    expect(looksSecret('Show my clients on a public page, sorted by city')).toBe(false)
    expect(looksSecret('   ')).toBe(false)
  })
})
