/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  accountExportProfileSchema,
  accountExportSessionSchema,
  accountExportLinkedAccountSchema,
  accountExportRecordSchema,
  accountExportFormSubmissionSchema,
  accountExportAuditEntrySchema,
  accountExportAiConversationSchema,
  accountExportAiActivityEntrySchema,
  accountExportAiToolCallSchema,
  accountExportEmailSuppressionSchema,
  accountExportFavoriteSchema,
  accountExportRecentItemSchema,
  accountExportResponseSchema,
  accountDeleteConfirmRequestSchema,
  accountDeleteCancelRequestSchema,
  accountDeleteRequestSchema,
  accountDeleteScheduledResponseSchema,
  accountDeleteCancelledResponseSchema,
  accountDeleteResponseSchema,
  accountAvatarResponseSchema,
  activityRetentionResponseSchema,
} from './account'
import { accountExportAiFactSchema } from './export'

const validTimestamps = {
  createdAt: '2025-01-15T10:30:00Z',
  updatedAt: '2025-01-15T11:00:00Z',
}

/** Parse a minimal valid profile carrying `image`, to exercise that field alone. */
const profileWith = (image: unknown) =>
  decodeOrThrow(accountExportProfileSchema)({
    id: 'user_1',
    email: 'alice@example.com',
    name: null,
    image,
    language: null,
    notifyAutomationAlerts: true,
    notifyWeeklyDigest: true,
    emailVerified: true,
    role: 'viewer',
    ...validTimestamps,
  })

describe('accountExportProfileSchema', () => {
  test('parses a complete profile', () => {
    const profile = decodeOrThrow(accountExportProfileSchema)({
      id: 'user_1',
      email: 'alice@example.com',
      name: 'Alice',
      image: 'https://cdn.example.com/avatar.png',
      language: null,
      notifyAutomationAlerts: true,
      notifyWeeklyDigest: true,
      emailVerified: true,
      role: 'admin',
      ...validTimestamps,
    })
    expect(profile.id).toBe('user_1')
    expect(profile.role).toBe('admin')
  })

  test('requires both notification preferences as booleans', () => {
    const base = {
      id: 'user_3',
      email: 'carol@example.com',
      name: null,
      image: null,
      language: null,
      emailVerified: true,
      role: 'admin',
      ...validTimestamps,
    }
    expect(() =>
      decodeOrThrow(accountExportProfileSchema)({ ...base, notifyWeeklyDigest: true })
    ).toThrow()
    const profile = decodeOrThrow(accountExportProfileSchema)({
      ...base,
      notifyAutomationAlerts: true,
      notifyWeeklyDigest: false,
    })
    expect(profile.notifyWeeklyDigest).toBe(false)
  })

  test('accepts null name and image', () => {
    const profile = decodeOrThrow(accountExportProfileSchema)({
      id: 'user_2',
      email: 'bob@example.com',
      name: null,
      image: null,
      language: null,
      notifyAutomationAlerts: true,
      notifyWeeklyDigest: true,
      emailVerified: false,
      role: 'member',
      ...validTimestamps,
    })
    expect(profile.name).toBeNull()
    expect(profile.image).toBeNull()
  })

  test('rejects an invalid email', () => {
    expect(() =>
      decodeOrThrow(accountExportProfileSchema)({
        id: 'user_1',
        email: 'not-an-email',
        name: null,
        image: null,
        language: null,
        notifyAutomationAlerts: true,
        notifyWeeklyDigest: true,
        emailVerified: true,
        role: 'admin',
        ...validTimestamps,
      })
    ).toThrow()
  })

  test('rejects an unknown role', () => {
    expect(() =>
      decodeOrThrow(accountExportProfileSchema)({
        id: 'user_1',
        email: 'alice@example.com',
        name: null,
        image: null,
        language: null,
        notifyAutomationAlerts: true,
        notifyWeeklyDigest: true,
        emailVerified: true,
        role: 'superuser',
        ...validTimestamps,
      })
    ).toThrow()
  })

  /**
   * The image field NEUTRALISES rather than throws.
   *
   * This schema is `.parse`d rather than `safeParse`d, so a strict URL check
   * would THROW on an unrecognised value — surfacing as a 500 on the caller's
   * own GDPR Art. 15 export. A user who had once set a relative avatar path
   * could permanently deny themselves their own data-access right. Refusing to
   * serve the whole export is the worst available response to a value that is
   * merely not renderable, so anything other than a URL this instance issued
   * reads as "no avatar".
   */
  describe('image', () => {
    test('passes through a bucket object URL this instance issued', () => {
      expect(profileWith('/api/buckets/avatars/files/me.png').image).toBe(
        '/api/buckets/avatars/files/me.png'
      )
    })

    test.each([
      ['avatar.png', 'a bare relative path'],
      ['/avatars/me.png', 'a root-relative path outside the buckets route'],
      ['https://cdn.example.com/avatar.png', 'an external host'],
      ['javascript:alert(1)', 'a javascript: URI — which z.url() ADMITTED'],
      ['//evil.example/track.gif', 'a protocol-relative URL'],
    ])('reads %s as no avatar (%s)', (image) => {
      expect(profileWith(image).image).toBeNull()
    })

    test('does not throw on any of them — the export must always be servable', () => {
      expect(() => profileWith('javascript:alert(1)')).not.toThrow()
      // A relative avatar path, the shape a strict URL check would 500 on.
      expect(() => profileWith('/api/buckets/avatars/files/me.png')).not.toThrow()
    })

    test('still rejects a non-string, which is a shape error rather than a bad URL', () => {
      expect(() => profileWith(42)).toThrow()
    })
  })
})

describe('accountExportSessionSchema', () => {
  test('parses a session with nullable client metadata', () => {
    const session = decodeOrThrow(accountExportSessionSchema)({
      id: 'sess_1',
      userId: 'user_1',
      expiresAt: '2025-02-15T10:30:00Z',
      ipAddress: null,
      userAgent: null,
      ...validTimestamps,
    })
    expect(session.id).toBe('sess_1')
    expect(session.ipAddress).toBeNull()
  })

  test('rejects a non-datetime expiresAt', () => {
    expect(() =>
      decodeOrThrow(accountExportSessionSchema)({
        id: 'sess_1',
        userId: 'user_1',
        expiresAt: '2025-02-15',
        ipAddress: '127.0.0.1',
        userAgent: 'curl',
        ...validTimestamps,
      })
    ).toThrow()
  })
})

describe('accountExportLinkedAccountSchema', () => {
  test('parses a linked account', () => {
    const account = decodeOrThrow(accountExportLinkedAccountSchema)({
      id: 'acc_1',
      userId: 'user_1',
      providerId: 'google',
      accountId: 'google-123',
      scope: 'email profile',
      ...validTimestamps,
    })
    expect(account.providerId).toBe('google')
    expect(account.scope).toBe('email profile')
  })

  test('accepts a null scope', () => {
    const account = decodeOrThrow(accountExportLinkedAccountSchema)({
      id: 'acc_1',
      userId: 'user_1',
      providerId: 'credential',
      accountId: 'user_1',
      scope: null,
      ...validTimestamps,
    })
    expect(account.scope).toBeNull()
  })

  test('rejects a missing providerId', () => {
    expect(() =>
      decodeOrThrow(accountExportLinkedAccountSchema)({
        id: 'acc_1',
        userId: 'user_1',
        accountId: 'user_1',
        scope: null,
        ...validTimestamps,
      })
    ).toThrow()
  })
})

describe('accountExportRecordSchema', () => {
  test('parses an authored record', () => {
    const record = decodeOrThrow(accountExportRecordSchema)({
      tableSlug: 'contacts',
      recordId: 'rec_1',
      fields: { name: 'Alice', age: 30 },
      ...validTimestamps,
    })
    expect(record.tableSlug).toBe('contacts')
    expect(record.fields).toEqual({ name: 'Alice', age: 30 })
  })

  test('accepts an empty fields object', () => {
    const record = decodeOrThrow(accountExportRecordSchema)({
      tableSlug: 'notes',
      recordId: 'rec_2',
      fields: {},
      ...validTimestamps,
    })
    expect(record.fields).toEqual({})
  })

  test('carries the waiting proposals of reviewed AI fields beside the fields', () => {
    const record = decodeOrThrow(accountExportRecordSchema)({
      tableSlug: 'articles',
      recordId: '3',
      fields: { body: 'The harbour reopens on Monday.', summary: null },
      proposals: { summary: 'The harbour reopens Monday.' },
      ...validTimestamps,
    })
    expect(record.proposals).toEqual({ summary: 'The harbour reopens Monday.' })
    expect(record.fields['summary']).toBeNull()
  })

  test('refuses a proposal that is not text', () => {
    expect(() =>
      decodeOrThrow(accountExportRecordSchema)({
        tableSlug: 'articles',
        recordId: '3',
        fields: {},
        proposals: { summary: { text: 'nested' } },
        ...validTimestamps,
      })
    ).toThrow()
  })
})

describe('accountExportFormSubmissionSchema', () => {
  const validSubmission = {
    submissionId: 'sub_1',
    formName: 'feedback',
    status: 'received',
    data: { message: 'The wizard lost my answers.' },
    userAgent: 'Mozilla/5.0',
    submittedAt: '2026-05-16T11:00:00Z',
  }

  test('parses a submission with its submitted values', () => {
    const submission = decodeOrThrow(accountExportFormSubmissionSchema)(validSubmission)
    expect(submission.submissionId).toBe('sub_1')
    expect(submission.formName).toBe('feedback')
    expect(submission.data).toEqual({ message: 'The wizard lost my answers.' })
  })

  test('accepts a null formName, status, and userAgent', () => {
    // The ledger columns are nullable — it also stores share-link submissions,
    // which carry no form name, and a client may send no user agent.
    const submission = decodeOrThrow(accountExportFormSubmissionSchema)({
      ...validSubmission,
      formName: null,
      status: null,
      userAgent: null,
    })
    expect(submission.formName).toBeNull()
    expect(submission.status).toBeNull()
    expect(submission.userAgent).toBeNull()
  })

  test('accepts an empty data object', () => {
    const submission = decodeOrThrow(accountExportFormSubmissionSchema)({
      ...validSubmission,
      data: {},
    })
    expect(submission.data).toEqual({})
  })

  test('strips a submitterIpHash rather than exporting it', () => {
    // The salted IP digest is never part of the contract: the raw address never
    // reaches the app layer, and the digest is an unstable correlation token.
    const submission = decodeOrThrow(accountExportFormSubmissionSchema)({
      ...validSubmission,
      submitterIpHash: 'a'.repeat(64),
    })
    expect(submission).not.toHaveProperty('submitterIpHash')
  })

  test('rejects a non-ISO submittedAt', () => {
    expect(() =>
      decodeOrThrow(accountExportFormSubmissionSchema)({
        ...validSubmission,
        submittedAt: 'yesterday',
      })
    ).toThrow()
  })

  test('rejects a missing submissionId', () => {
    const { submissionId: _omitted, ...withoutId } = validSubmission
    expect(() => decodeOrThrow(accountExportFormSubmissionSchema)(withoutId)).toThrow()
  })
})

describe('accountExportAuditEntrySchema', () => {
  const validEntry = {
    action: 'user.role.changed',
    occurredAt: '2026-05-16T10:00:00.000Z',
    resourceType: 'user',
    resourceId: 'user_2',
    result: 'success',
  }

  test('parses one act of the caller', () => {
    expect(decodeOrThrow(accountExportAuditEntrySchema)(validEntry)).toEqual(validEntry)
  })

  test('strips metadata, which can describe somebody else', () => {
    const entry = decodeOrThrow(accountExportAuditEntrySchema)({
      ...validEntry,
      metadata: { previousRole: 'member', role: 'viewer' },
    })
    expect(entry).not.toHaveProperty('metadata')
  })

  test('rejects a non-ISO occurredAt', () => {
    expect(() =>
      decodeOrThrow(accountExportAuditEntrySchema)({ ...validEntry, occurredAt: 'yesterday' })
    ).toThrow()
  })

  test('rejects an entry with no action', () => {
    const { action: _omitted, ...withoutAction } = validEntry
    expect(() => decodeOrThrow(accountExportAuditEntrySchema)(withoutAction)).toThrow()
  })
})

describe('accountExportAiConversationSchema', () => {
  const validConversation = {
    id: 'conv_1',
    sessionId: 'session-1',
    agentName: null,
    title: 'Renewal quote for Dupont SARL',
    startedAt: '2026-10-01T09:00:00.000Z',
    lastActivityAt: '2026-10-01T09:01:00.000Z',
    attachmentIds: ['att_1'],
    messages: [
      {
        id: 'msg_1',
        role: 'user',
        content: 'Draft the renewal quote for Dupont SARL.',
        status: 'complete',
        model: null,
        toolCalls: null,
        sentAt: '2026-10-01T09:00:00.000Z',
      },
      {
        id: 'msg_2',
        role: 'assistant',
        content: '',
        status: 'complete',
        model: 'llama3',
        toolCalls: [{ id: 'call_1', name: 'list_records' }],
        sentAt: '2026-10-01T09:01:00.000Z',
      },
    ],
  }

  test('parses a conversation with its messages and attachment ids', () => {
    expect(decodeOrThrow(accountExportAiConversationSchema)(validConversation)).toEqual(
      validConversation
    )
  })

  test('strips the arguments of a tool call, which name other people', () => {
    const conversation = decodeOrThrow(accountExportAiConversationSchema)({
      ...validConversation,
      messages: [
        {
          ...validConversation.messages[1],
          toolCalls: [{ id: 'call_1', name: 'list_records', arguments: { name: 'Bob Martin' } }],
        },
      ],
    })
    expect(conversation.messages[0]?.toolCalls?.[0]).toEqual({ id: 'call_1', name: 'list_records' })
  })

  test('strips the store metadata', () => {
    const conversation = decodeOrThrow(accountExportAiConversationSchema)({
      ...validConversation,
      metadata: { provider: 'ollama' },
    })
    expect(conversation).not.toHaveProperty('metadata')
  })
})

describe('accountExportAiFactSchema', () => {
  test('parses a remembered fact', () => {
    const fact = {
      id: 'fact_1',
      namespace: 'sales',
      agentName: 'quote-assistant',
      fact: 'Prefers quotes in euros, VAT shown separately',
      learnedAt: '2026-10-01T09:02:00.000Z',
    }
    expect(decodeOrThrow(accountExportAiFactSchema)(fact)).toEqual(fact)
  })
})

describe('accountExportAiActivityEntrySchema', () => {
  const validEntry = {
    action: 'ai.chat.message',
    targetTable: null,
    agentName: null,
    occurredAt: '2026-10-01T09:01:00.000Z',
  }

  test('parses an entry written before the feed recorded a surface', () => {
    expect(decodeOrThrow(accountExportAiActivityEntrySchema)(validEntry)).toEqual(validEntry)
  })

  test('accepts the surface the agent ran on', () => {
    const entry = decodeOrThrow(accountExportAiActivityEntrySchema)({
      ...validEntry,
      surface: 'chat',
    })
    expect(entry.surface).toBe('chat')
  })

  test('keeps the name of an agent that acted for the caller', () => {
    const entry = decodeOrThrow(accountExportAiActivityEntrySchema)({
      ...validEntry,
      action: 'ai.agent.action',
      agentName: 'quote-assistant',
    })
    expect(entry.agentName).toBe('quote-assistant')
  })

  test('strips the caller identifiers, which every listed entry names', () => {
    const entry = decodeOrThrow(accountExportAiActivityEntrySchema)({
      ...validEntry,
      actorName: 'user_1',
      userEmail: 'alice@example.com',
    })
    expect(entry).not.toHaveProperty('actorName')
    expect(entry).not.toHaveProperty('userEmail')
  })
})

describe('accountExportAiToolCallSchema', () => {
  const validCall = {
    id: 'tool_1',
    toolName: 'records.update',
    callerRole: 'member',
    transport: 'http',
    sessionId: null,
    outcome: 'success' as const,
    errorCode: null,
    latencyMs: 12,
    calledAt: '2026-10-01T09:03:00.000Z',
  }

  test('parses one call the caller made', () => {
    expect(decodeOrThrow(accountExportAiToolCallSchema)(validCall)).toEqual(validCall)
  })

  test('strips the payloads the tool read or wrote', () => {
    const call = decodeOrThrow(accountExportAiToolCallSchema)({
      ...validCall,
      input: { body: 'Bob Martin, 07700 900461' },
      output: { rows: [{ name: 'Bob Martin' }] },
      errorMessage: 'record 4 of Bob Martin is locked',
    })
    expect(call).not.toHaveProperty('input')
    expect(call).not.toHaveProperty('output')
    expect(call).not.toHaveProperty('errorMessage')
  })

  test('rejects an unknown outcome', () => {
    expect(() =>
      decodeOrThrow(accountExportAiToolCallSchema)({ ...validCall, outcome: 'pending' })
    ).toThrow()
  })
})

describe('accountExportFavoriteSchema', () => {
  const starredQuote = {
    entityType: 'record' as const,
    tableName: 'quotes',
    entityId: '42',
    createdAt: '2026-10-19T08:15:00.000Z',
  }

  test('parses a starred record with its table', () => {
    expect(decodeOrThrow(accountExportFavoriteSchema)(starredQuote)).toEqual(starredQuote)
  })

  test('parses a starred page, which names no table', () => {
    const page = {
      ...starredQuote,
      entityType: 'page' as const,
      tableName: null,
      entityId: '/pipeline',
    }
    expect(decodeOrThrow(accountExportFavoriteSchema)(page)).toEqual(page)
  })

  test('keeps only what the caller starred, never a copy of the record', () => {
    const favorite = decodeOrThrow(accountExportFavoriteSchema)({
      ...starredQuote,
      fields: { reference: 'DV-2026-0142', margin: 1840.5 },
      deletedAt: null,
    })
    expect(favorite).not.toHaveProperty('fields')
    expect(favorite).not.toHaveProperty('deletedAt')
  })

  test('rejects an entity type the favorites do not hold', () => {
    expect(() =>
      decodeOrThrow(accountExportFavoriteSchema)({ ...starredQuote, entityType: 'view' })
    ).toThrow()
  })
})

describe('accountExportRecentItemSchema', () => {
  const openedQuote = {
    entityType: 'record' as const,
    tableName: 'quotes',
    entityId: '42',
    viewedAt: '2026-10-19T08:20:00.000Z',
  }

  test('parses an opened record with the moment it was last opened', () => {
    expect(decodeOrThrow(accountExportRecentItemSchema)(openedQuote)).toEqual(openedQuote)
  })

  test('rejects an item with no viewing time', () => {
    const { viewedAt: _viewedAt, ...undated } = openedQuote
    expect(() => decodeOrThrow(accountExportRecentItemSchema)(undated)).toThrow()
  })
})

describe('accountExportResponseSchema', () => {
  test('parses a complete export document', () => {
    const response = decodeOrThrow(accountExportResponseSchema)({
      exportedAt: '2026-05-16T12:00:00Z',
      format: 'json',
      schemaVersion: '1.0',
      profile: {
        id: 'user_1',
        email: 'alice@example.com',
        name: 'Alice',
        image: null,
        language: null,
        notifyAutomationAlerts: true,
        notifyWeeklyDigest: true,
        emailVerified: true,
        role: 'admin',
        ...validTimestamps,
      },
      sessions: [
        {
          id: 'sess_1',
          userId: 'user_1',
          expiresAt: '2026-06-16T12:00:00Z',
          ipAddress: '127.0.0.1',
          userAgent: 'Mozilla/5.0',
          ...validTimestamps,
        },
      ],
      accounts: [],
      authoredRecords: [],
      formSubmissions: [
        {
          submissionId: 'sub_1',
          formName: 'feedback',
          status: 'received',
          data: { message: 'Hello' },
          userAgent: 'Mozilla/5.0',
          submittedAt: '2026-05-16T11:00:00Z',
        },
      ],
      auditTrail: [
        {
          action: 'user.role.changed',
          occurredAt: '2026-05-16T10:00:00Z',
          resourceType: 'user',
          resourceId: 'user_2',
          result: 'success',
        },
      ],
      aiChatAttachments: [
        {
          id: 'att_1',
          name: 'quote.csv',
          size: 42,
          mimeType: 'text/csv',
          sessionId: null,
          uploadedAt: '2026-05-16T09:00:00Z',
        },
      ],
      aiConversations: [],
      aiFacts: [
        {
          id: 'fact_1',
          namespace: 'sales',
          agentName: 'quote-assistant',
          fact: 'Prefers quotes in euros',
          learnedAt: '2026-05-16T09:30:00Z',
        },
      ],
      aiMemberUsage: [
        { agentName: 'quote-assistant', periodStart: '2026-05-01T00:00:00Z', tokens: 1242 },
      ],
      aiActivity: [],
      aiToolCalls: [],
      favorites: [],
      recentItems: [],
      viewStates: [],
      readState: [],
      formClocks: [],
      presence: { lastSeen: null },
      notifications: [],
      notificationPreferences: [],
      emailSuppressions: [],
      signatures: [],
      approvalAnswers: [],
      heldElsewhere: [],
      inboundEmails: [],
      connectedApps: [],
      organisation: null,
      groups: [],
      invitations: [],
      oauthClients: [],
      activity: [],
      commentReadState: [],
      files: [],
      comments: [],
      grants: [],
    })
    expect(response.format).toBe('json')
    expect(response.aiFacts).toHaveLength(1)
    expect(response.aiChatAttachments[0]?.sessionId).toBeNull()
    expect(response.auditTrail).toHaveLength(1)
    expect(response.sessions).toHaveLength(1)
    expect(response.formSubmissions).toHaveLength(1)
    expect(response.formSubmissions[0]?.data).toEqual({ message: 'Hello' })
  })

  // A document that carries every section, empty where it can be, so each
  // test below fails on the one section it removes and on nothing else.
  const everySection = {
    exportedAt: '2026-05-16T12:00:00Z',
    format: 'json',
    schemaVersion: '1.0',
    profile: {
      id: 'user_1',
      email: 'alice@example.com',
      name: null,
      image: null,
      language: null,
      notifyAutomationAlerts: true,
      notifyWeeklyDigest: true,
      emailVerified: true,
      role: 'admin',
      ...validTimestamps,
    },
    sessions: [],
    accounts: [],
    authoredRecords: [],
    formSubmissions: [],
    auditTrail: [],
    aiChatAttachments: [],
    aiConversations: [],
    aiFacts: [],
    aiMemberUsage: [],
    aiActivity: [],
    aiToolCalls: [],
    favorites: [],
    recentItems: [],
    viewStates: [],
    readState: [],
    formClocks: [],
    presence: { lastSeen: null },
    notifications: [],
    notificationPreferences: [],
    emailSuppressions: [],
    signatures: [],
    approvalAnswers: [],
    heldElsewhere: [],
    inboundEmails: [],
    connectedApps: [],
    organisation: null,
    groups: [],
    invitations: [],
    oauthClients: [],
    activity: [],
    commentReadState: [],
    files: [],
    comments: [],
    grants: [],
  }

  test('carries every answer she gave to an approval request, and refuses an export without the section', () => {
    const document = decodeOrThrow(accountExportResponseSchema)({
      ...everySection,
      approvalAnswers: [
        {
          requestId: 'req-1',
          automation: 'committee-sign-off',
          answer: 'approve',
          answeredAt: '2026-11-11T09:00:00.000Z',
        },
      ],
    })
    expect(document.approvalAnswers.map((entry) => entry.answer)).toEqual(['approve'])
    const { approvalAnswers: _approvalAnswers, ...withoutSection } = everySection
    expect(() => decodeOrThrow(accountExportResponseSchema)(withoutSection)).toThrow()
  })

  test('carries every signature she gave, a flow signature naming its flow and her role', () => {
    const document = decodeOrThrow(accountExportResponseSchema)({
      ...everySection,
      signatures: [
        {
          ...{ requestId: 'r-1', flow: 'employment_contract', signer: 'employee' },
          ...{ table: 'contracts', recordId: '7', field: 'employee_signature' },
          ...{ signedAt: '2026-11-02T10:00:00.000Z', method: 'typed' },
          statement: 'I accept the contract.',
          identity: { kind: 'email-otp' },
          contact: { email: 'ada@example.com' },
        },
        {
          ...{ requestId: 'r-2', table: 'quotes', recordId: '3', field: 'client_signature' },
          ...{ signedAt: '2026-11-03T10:00:00.000Z', method: 'drawn' },
          statement: 'I approve the quote.',
          identity: { kind: 'account' },
          contact: {},
        },
      ],
    })
    expect(document.signatures.map((entry) => entry.flow)).toEqual([
      'employment_contract',
      undefined,
    ])
  })

  test('parses a document whose every section is empty', () => {
    expect(decodeOrThrow(accountExportResponseSchema)(everySection).aiToolCalls).toEqual([])
  })

  test('carries the clocks of timed forms she opened and has not sent', () => {
    const document = decodeOrThrow(accountExportResponseSchema)({
      ...everySection,
      formClocks: [{ form: 'entry-quiz', startedAt: '2026-11-10T10:00:00.000Z' }],
    })
    expect(document.formClocks[0]?.form).toBe('entry-quiz')
  })

  test('carries read state, last seen, notifications and preferences when the export lists them', () => {
    const document = decodeOrThrow(accountExportResponseSchema)({
      ...everySection,
      readState: [{ table: 'channels', recordId: '1', lastReadAt: '2026-10-22T09:00:00.000Z' }],
      presence: { lastSeen: '2026-10-22T09:30:00.000Z' },
      notifications: [
        {
          kind: 'mention',
          title: 'Inès Ferrand mentioned you',
          body: null,
          source: { table: 'tickets', recordId: '4' },
          read: false,
          createdAt: '2026-10-22T09:10:00.000Z',
          readAt: null,
        },
      ],
      notificationPreferences: [
        { kind: 'mention', channels: { inApp: true, email: false, digest: false } },
      ],
    })
    expect(document.readState[0]?.table).toBe('channels')
    expect(document.notificationPreferences[0]?.channels.email).toBe(false)
  })

  test('refuses an export without its notifications section', () => {
    const { notifications: _dropped, ...withoutNotifications } = everySection
    expect(() => decodeOrThrow(accountExportResponseSchema)(withoutNotifications)).toThrow()
  })

  test('carries the favorites and recent items when the export lists them', () => {
    const document = decodeOrThrow(accountExportResponseSchema)({
      ...everySection,
      favorites: [
        {
          entityType: 'record',
          tableName: 'tasks',
          entityId: '1',
          createdAt: '2026-10-19T08:15:00.000Z',
        },
        {
          entityType: 'record',
          tableName: 'projects',
          entityId: '1',
          createdAt: '2026-10-19T08:14:00.000Z',
        },
      ],
      recentItems: [
        {
          entityType: 'page',
          tableName: null,
          entityId: '/pipeline',
          viewedAt: '2026-10-19T08:20:00.000Z',
        },
      ],
    })
    expect(document.favorites?.map((favorite) => favorite.tableName)).toEqual(['tasks', 'projects'])
    expect(document.recentItems?.[0]?.entityId).toBe('/pipeline')
  })

  test('carries each kept grid arrangement, its key and when it was stored', () => {
    const viewStates = [
      {
        key: '/tasks#task-grid',
        state: { sort: [{ field: 'due', direction: 'desc' }], pageSize: 50 },
        updatedAt: '2026-10-19T08:15:00.000Z',
      },
    ]
    const document = decodeOrThrow(accountExportResponseSchema)({ ...everySection, viewStates })
    expect(document.viewStates.map((entry) => entry.key)).toEqual(['/tasks#task-grid'])
    expect(document.viewStates[0]?.state.pageSize).toBe(50)
  })

  // Each AI and entity-list section is required, like every other: an export that silently
  // omitted one would under-report the caller's data under GDPR Art. 15.
  test.each([
    'aiConversations',
    'aiFacts',
    'aiMemberUsage',
    'aiActivity',
    'aiToolCalls',
    'favorites',
    'recentItems',
    'viewStates',
  ])('rejects a document with no %s section', (section) => {
    const document = Object.fromEntries(
      Object.entries(everySection).filter(([key]) => key !== section)
    )
    expect(() => decodeOrThrow(accountExportResponseSchema)(document)).toThrow()
  })

  test('rejects a document with no formSubmissions section', () => {
    // The section is required, not optional: an export that silently omitted it
    // would under-report the caller's data footprint under GDPR Art. 15.
    expect(() =>
      decodeOrThrow(accountExportResponseSchema)({
        exportedAt: '2026-05-16T12:00:00Z',
        format: 'json',
        schemaVersion: '1.0',
        profile: {
          id: 'user_1',
          email: 'alice@example.com',
          name: null,
          image: null,
          language: null,
          notifyAutomationAlerts: true,
          notifyWeeklyDigest: true,
          emailVerified: true,
          role: 'admin',
          ...validTimestamps,
        },
        sessions: [],
        accounts: [],
        authoredRecords: [],
        auditTrail: [],
      })
    ).toThrow()
  })

  test('rejects a document with no auditTrail section', () => {
    // Required for the same reason as formSubmissions: omitting it would
    // under-report the acts the caller performed.
    expect(() =>
      decodeOrThrow(accountExportResponseSchema)({
        exportedAt: '2026-05-16T12:00:00Z',
        format: 'json',
        schemaVersion: '1.0',
        profile: {
          id: 'user_1',
          email: 'alice@example.com',
          name: null,
          image: null,
          language: null,
          notifyAutomationAlerts: true,
          notifyWeeklyDigest: true,
          emailVerified: true,
          role: 'admin',
          ...validTimestamps,
        },
        sessions: [],
        accounts: [],
        authoredRecords: [],
        formSubmissions: [],
      })
    ).toThrow()
  })

  test('rejects a non-json format literal', () => {
    expect(() =>
      decodeOrThrow(accountExportResponseSchema)({
        exportedAt: '2026-05-16T12:00:00Z',
        format: 'csv',
        schemaVersion: '1.0',
        profile: {
          id: 'user_1',
          email: 'alice@example.com',
          name: null,
          image: null,
          language: null,
          notifyAutomationAlerts: true,
          notifyWeeklyDigest: true,
          emailVerified: true,
          role: 'admin',
          ...validTimestamps,
        },
        sessions: [],
        accounts: [],
        authoredRecords: [],
        // Present so the document is otherwise valid — the parse must fail on
        // the `format` literal, not on a missing section.
        formSubmissions: [],
        auditTrail: [],
      })
    ).toThrow()
  })

  test('rejects an unsupported schemaVersion', () => {
    expect(() =>
      decodeOrThrow(accountExportResponseSchema)({
        exportedAt: '2026-05-16T12:00:00Z',
        format: 'json',
        schemaVersion: '2.0',
        profile: {
          id: 'user_1',
          email: 'alice@example.com',
          name: null,
          image: null,
          language: null,
          notifyAutomationAlerts: true,
          notifyWeeklyDigest: true,
          emailVerified: true,
          role: 'admin',
          ...validTimestamps,
        },
        sessions: [],
        accounts: [],
        authoredRecords: [],
        // Present so the document is otherwise valid — the parse must fail on
        // the `schemaVersion` literal, not on a missing section.
        formSubmissions: [],
        auditTrail: [],
      })
    ).toThrow()
  })
})

describe('accountDeleteConfirmRequestSchema', () => {
  test('accepts { confirm: true }', () => {
    expect(decodeOrThrow(accountDeleteConfirmRequestSchema)({ confirm: true })).toEqual({
      confirm: true,
    })
  })

  test('rejects { confirm: false }', () => {
    expect(() => decodeOrThrow(accountDeleteConfirmRequestSchema)({ confirm: false })).toThrow()
  })

  test('rejects a missing confirm field', () => {
    expect(() => decodeOrThrow(accountDeleteConfirmRequestSchema)({})).toThrow()
  })
})

describe('accountDeleteCancelRequestSchema', () => {
  test('accepts { cancel: true }', () => {
    expect(decodeOrThrow(accountDeleteCancelRequestSchema)({ cancel: true })).toEqual({
      cancel: true,
    })
  })

  test('rejects { cancel: false }', () => {
    expect(() => decodeOrThrow(accountDeleteCancelRequestSchema)({ cancel: false })).toThrow()
  })
})

describe('accountDeleteRequestSchema', () => {
  test('accepts the confirm shape', () => {
    expect(decodeOrThrow(accountDeleteRequestSchema)({ confirm: true })).toEqual({ confirm: true })
  })

  test('accepts the cancel shape', () => {
    expect(decodeOrThrow(accountDeleteRequestSchema)({ cancel: true })).toEqual({ cancel: true })
  })

  test('rejects a body matching neither shape', () => {
    expect(() => decodeOrThrow(accountDeleteRequestSchema)({ erase: true })).toThrow()
  })
})

describe('accountDeleteScheduledResponseSchema', () => {
  test('parses a scheduled erasure response', () => {
    const response = decodeOrThrow(accountDeleteScheduledResponseSchema)({
      status: 'scheduled',
      scheduledErasureAt: '2026-05-23T12:00:00Z',
      gracePeriodDays: 7,
      cancellable: true,
    })
    expect(response.status).toBe('scheduled')
    expect(response.gracePeriodDays).toBe(7)
  })

  test('rejects a wrong gracePeriodDays literal', () => {
    expect(() =>
      decodeOrThrow(accountDeleteScheduledResponseSchema)({
        status: 'scheduled',
        scheduledErasureAt: '2026-05-23T12:00:00Z',
        gracePeriodDays: 14,
        cancellable: true,
      })
    ).toThrow()
  })
})

describe('accountDeleteCancelledResponseSchema', () => {
  test('parses a cancelled response', () => {
    expect(decodeOrThrow(accountDeleteCancelledResponseSchema)({ status: 'cancelled' })).toEqual({
      status: 'cancelled',
    })
  })

  test('rejects a wrong status literal', () => {
    expect(() =>
      decodeOrThrow(accountDeleteCancelledResponseSchema)({ status: 'scheduled' })
    ).toThrow()
  })
})

describe('accountDeleteResponseSchema', () => {
  test('accepts the scheduled response shape', () => {
    const result = decodeOrThrow(accountDeleteResponseSchema)({
      status: 'scheduled',
      scheduledErasureAt: '2026-05-23T12:00:00Z',
      gracePeriodDays: 7,
      cancellable: true,
    })
    expect(result.status).toBe('scheduled')
  })

  test('accepts the cancelled response shape', () => {
    const result = decodeOrThrow(accountDeleteResponseSchema)({ status: 'cancelled' })
    expect(result.status).toBe('cancelled')
  })

  test('rejects an unknown status', () => {
    expect(() => decodeOrThrow(accountDeleteResponseSchema)({ status: 'pending' })).toThrow()
  })
})

describe('accountExportEmailSuppressionSchema', () => {
  test('accepts a category left by unsubscribing, and an every-category bounce', () => {
    const decode = decodeOrThrow(accountExportEmailSuppressionSchema)
    expect(
      decode({ category: 'newsletter', reason: 'unsubscribe', createdAt: '2026-10-24T08:00:00Z' })
        .category
    ).toBe('newsletter')
    expect(
      decode({ category: null, reason: 'bounce', createdAt: '2026-10-24T08:00:00Z' }).reason
    ).toBe('bounce')
  })

  test('refuses an unknown reason', () => {
    expect(() =>
      decodeOrThrow(accountExportEmailSuppressionSchema)({
        category: null,
        reason: 'deferred',
        createdAt: '2026-10-24T08:00:00Z',
      })
    ).toThrow()
  })
})

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

describe('the account answers', () => {
  test('a new avatar answers its address', () => {
    expectUnchanged(accountAvatarResponseSchema, {
      success: true,
      image: '/api/account/avatar/a.png',
    })
  })

  test('the retention sweep answers the rows it deleted', () => {
    expectUnchanged(activityRetentionResponseSchema, { status: 'ok', deletedCount: 4 })
  })
})
