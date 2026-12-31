/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AgentLimitsSchema, AgentPermissionsSchema } from '@/domain/models/app/agents'
import agentApprovalDecisionsBody from '@/domain/models/app/agents/agent-approval-decisions.docs.md' with { type: 'file' }
import agentCallerReachBody from '@/domain/models/app/agents/agent-caller-reach.docs.md' with { type: 'file' }
import agentEmbedBody from '@/domain/models/app/agents/agent-embed.docs.md' with { type: 'file' }
import agentLimitsBody from '@/domain/models/app/agents/agent-limits.docs.md' with { type: 'file' }
import agentMemberAllowanceBody from '@/domain/models/app/agents/agent-member-allowance.docs.md' with { type: 'file' }
import agentPermissionsBody from '@/domain/models/app/agents/agent-permissions.docs.md' with { type: 'file' }
import agentSkillsBody from '@/domain/models/app/agents/agent-skills.docs.md' with { type: 'file' }
import agentToolsInChatBody from '@/domain/models/app/agents/agent-tools-in-chat.docs.md' with { type: 'file' }
import agentWebManualToolsBody from '@/domain/models/app/agents/agent-web-manual-tools.docs.md' with { type: 'file' }
import aiChatAccessBody from '@/domain/models/app/agents/ai-chat-access.docs.md' with { type: 'file' }
import aiChatApprovalsBody from '@/domain/models/app/agents/ai-chat-approvals.docs.md' with { type: 'file' }
import aiChatDictationBody from '@/domain/models/app/agents/ai-chat-dictation.docs.md' with { type: 'file' }
import aiChatEndpointBody from '@/domain/models/app/agents/ai-chat-endpoint.docs.md' with { type: 'file' }
import aiChatQuestionsBody from '@/domain/models/app/agents/ai-chat-questions.docs.md' with { type: 'file' }
import aiChatRateLimitsBody from '@/domain/models/app/agents/ai-chat-rate-limits.docs.md' with { type: 'file' }
import aiConversationHistoryBody from '@/domain/models/app/agents/ai-conversation-history.docs.md' with { type: 'file' }
import aiProviderModelsBody from '@/domain/models/app/agents/ai-provider-models.docs.md' with { type: 'file' }
import aiRagCitationsBody from '@/domain/models/app/agents/ai-rag-citations.docs.md' with { type: 'file' }
import aiRagSearchAccessBody from '@/domain/models/app/agents/ai-rag-search-access.docs.md' with { type: 'file' }
import aiSpeechToTextBody from '@/domain/models/app/agents/ai-speech-to-text.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/**
 * The AI articles split out of the provider and chat articles, one request
 * each: model defaults, speech-to-text, chat access, the chat endpoint, rate
 * limits, approvals, questions and dictation. Their own module so `agents.ts`
 * stays under its line ceiling.
 */
export const aiDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'ai-provider-models',
    title: 'AI Provider Models and Aliases',
    description:
      'The model each AI provider uses when none is named, the conventional key variables each one also reads, and the warning on an unknown model name.',
    keywords: [
      'sovrium',
      'AI_MODEL',
      'default model',
      'OPENAI_API_KEY',
      'ANTHROPIC_API_KEY',
      'OLLAMA_BASE_URL',
      'unknown model',
    ],
    order: 6011,
    sidebarLabel: 'Provider Models',
    body: aiProviderModelsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-speech-to-text',
    title: 'Speech-to-Text',
    description:
      'Transcription through a speech server you run, apart from the language model: STT_PROVIDER, its fast and accurate tiers, and its limits.',
    keywords: [
      'sovrium',
      'speech-to-text',
      'STT_PROVIDER',
      'transcription',
      'whisper',
      'dictation',
    ],
    order: 6012,
    sidebarLabel: 'Speech-to-Text',
    body: aiSpeechToTextBody,
    documents: [],
    stories: ['US-AI-SPEECH-TO-TEXT'],
  }),
  defineArticle({
    slug: 'ai-chat-access',
    title: 'AI Chat Access',
    description:
      'What a person reaches through chat: exactly what the records API lets her read and write, with the same refusals and the same 404.',
    keywords: [
      'sovrium',
      'ai chat',
      'permissions',
      'field permissions',
      'row-level',
      '404',
      'manual trigger',
    ],
    order: 6030.2,
    sidebarLabel: 'Chat Access',
    body: aiChatAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-chat-endpoint',
    title: 'AI Chat Endpoint',
    description:
      'Call the chat over HTTP with a session or an API key, continue a conversation, chat without an account, and what a caller sees when the provider fails.',
    keywords: [
      'sovrium',
      'ai chat',
      'POST /api/ai/chat',
      'x-api-key',
      'sessionId',
      'sovrium_chat_visitor',
      '415',
    ],
    order: 6030.4,
    sidebarLabel: 'Chat Endpoint',
    body: aiChatEndpointBody,
    documents: [],
    stories: ['US-AI-CHAT-ERROR-HANDLING'],
  }),
  defineArticle({
    slug: 'ai-chat-rate-limits',
    title: 'AI Chat Rate Limits',
    description:
      'Per-user caps on chat: messages per window, message length, the first-chunk deadline, and the stricter cap on anonymous callers.',
    keywords: [
      'sovrium',
      'rate limiting',
      'AI_CHAT_RATE_LIMIT',
      'AI_CHAT_MAX_MESSAGE_LENGTH',
      'AI_ANON_RATE_LIMIT',
      '429',
    ],
    order: 6030.6,
    sidebarLabel: 'Chat Rate Limits',
    body: aiChatRateLimitsBody,
    documents: [],
    stories: ['US-AI-CHAT-RATE-LIMITING'],
  }),
  defineArticle({
    slug: 'ai-chat-approvals',
    title: 'AI Chat Approvals',
    description:
      'Approve or reject a call an agent holds in the middle of a chat, who may decide which call, and how the buffered endpoint lists held writes.',
    keywords: [
      'sovrium',
      'ai chat',
      'approval',
      'pending-approval',
      'awaiting_input',
      'pendingApprovals',
    ],
    order: 6031.3,
    sidebarLabel: 'Chat Approvals',
    body: aiChatApprovalsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-chat-questions',
    title: 'AI Chat Questions',
    description:
      'An agent asks the person a short form in a streamed chat with ask_user, and her answer, refusal or dismissal reaches it.',
    keywords: ['sovrium', 'ai chat', 'ask_user', 'elicitation', 'elicit', 'form'],
    order: 6031.6,
    sidebarLabel: 'Chat Questions',
    body: aiChatQuestionsBody,
    documents: [],
    stories: ['US-AI-CHAT-ASK-USER'],
  }),
  defineArticle({
    slug: 'ai-chat-dictation',
    title: 'AI Chat Dictation',
    description:
      'Turn a voice recording into text for the chat composer through the speech server the operator runs, and the refusals it answers.',
    keywords: [
      'sovrium',
      'dictation',
      'transcription',
      'POST /api/ai/transcriptions',
      'speech-to-text',
    ],
    order: 6033,
    sidebarLabel: 'Chat Dictation',
    body: aiChatDictationBody,
    documents: [],
    stories: [],
  }),
]

/**
 * The Agents articles split out of the agent, tools, approval, limits, RAG and
 * memory articles, one request each.
 */
export const agentsDetailArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'agent-skills',
    title: 'Agent Skills',
    description:
      'Give an agent written know-how it reads only when a task needs it: skill directories holding a SKILL.md in the Agent Skills format.',
    keywords: ['sovrium', 'agent skills', 'SKILL.md', 'load_skill', 'skills'],
    order: 6201,
    sidebarLabel: 'Skills',
    body: agentSkillsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-caller-reach',
    title: 'Agent Reach per Caller',
    description:
      'How an agent is reached, and why it never shows a person more than she may read: in a chat it acts as her, alone it acts as its role.',
    keywords: [
      'sovrium',
      'agent permissions',
      'acts as the user',
      'userRole',
      'row-level',
      'agent conversations',
    ],
    order: 6202,
    sidebarLabel: 'Reach per Caller',
    body: agentCallerReachBody,
    documents: [],
    stories: ['US-AI-AGENTS-PERMISSIONS'],
  }),
  defineArticle({
    slug: 'agent-embed',
    title: 'Agent on Another Website',
    description:
      'Put an agent as a chat widget on another website: one script tag, anonymous visitors, read-only tools and SOVRIUM_AGENT_EMBED_ORIGINS.',
    keywords: [
      'sovrium',
      'embed',
      'widget',
      'embed.js',
      'SOVRIUM_AGENT_EMBED_ORIGINS',
      'chat bubble',
    ],
    order: 6203,
    sidebarLabel: 'Embed',
    body: agentEmbedBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-tools-in-chat',
    title: 'Agent Tools in a Chat',
    description:
      'Which actions an agent takes while a person chats with it: her tables, its action list, and the calls that always wait for approval.',
    keywords: ['sovrium', 'agent tools', 'chat', 'approval', 'email.send', 'record.update'],
    order: 6205.5,
    sidebarLabel: 'Tools in a Chat',
    body: agentToolsInChatBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-web-manual-tools',
    title: 'Agent Web and Manual Tools',
    description:
      'Let an agent read the web with a browser on chosen sites (browser.use), and answer how Sovrium works from this manual (manual.search, manual.read).',
    keywords: ['sovrium', 'browser.use', 'allowedHosts', 'manual.search', 'manual.read'],
    order: 6207,
    sidebarLabel: 'Web and Manual Tools',
    body: agentWebManualToolsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-permissions',
    title: 'Agent Permissions',
    description:
      'Who may set an agent in motion and read it back: anyone signed in, everyone, chosen roles, or nobody but automations; outsiders get 404.',
    keywords: [
      'sovrium',
      'agent permissions',
      'permissions.trigger',
      'public agent',
      'agent 404',
      'anti-enumeration',
    ],
    order: 6209,
    sidebarLabel: 'Permissions',
    body: agentPermissionsBody,
    documents: [AgentPermissionsSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-approval-decisions',
    title: 'Agent Approval Decisions',
    description:
      'What an approval decision returns, why an approved call may still not run, and what a person who may decide reads on a held request.',
    keywords: [
      'sovrium',
      'approval',
      'execution',
      'APPROVAL_CANNOT_RUN',
      'actionExecuted',
      'executedAs',
    ],
    order: 6211,
    sidebarLabel: 'Approval Decisions',
    body: agentApprovalDecisionsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'agent-limits',
    title: 'Agent Limits',
    description:
      'Cap what an agent consumes: actions per minute, tokens per day and tasks at once, with the daily budget refusal and its reset.',
    keywords: [
      'sovrium',
      'agent limits',
      'maxActionsPerMinute',
      'maxTokensPerDay',
      'maxConcurrentTasks',
      'AGENT_DAILY_BUDGET',
    ],
    order: 6216,
    sidebarLabel: 'Limits',
    body: agentLimitsBody,
    documents: [AgentLimitsSchema],
    stories: ['US-AI-AGENTS-LIMITS'],
  }),
  defineArticle({
    slug: 'agent-member-allowance',
    title: 'Agent Member Allowance',
    description:
      'Cap what each signed-in person spends on an agent per day or per month, with larger allowances per role.',
    keywords: ['sovrium', 'perMember', 'allowance', 'MEMBER_AI_LIMIT', 'usage/me'],
    order: 6217,
    sidebarLabel: 'Member Allowance',
    body: agentMemberAllowanceBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-rag-citations',
    title: 'AI RAG Citations',
    description:
      'Answers that cite the passages they came from: which passages a turn searches, and how each document or table row is named.',
    keywords: ['sovrium', 'rag', 'citations', 'sources', 'knowledge'],
    order: 6231,
    sidebarLabel: 'RAG Citations',
    body: aiRagCitationsBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-rag-search-access',
    title: 'AI RAG Search and Access',
    description:
      'Rebuild the knowledge index, search it directly, and why a search never returns a passage the caller may not read.',
    keywords: [
      'sovrium',
      'rag',
      'reindex',
      '/api/ai/rag/rebuild',
      '/api/ai/rag/search',
      'field permissions',
    ],
    order: 6232,
    sidebarLabel: 'RAG Search and Access',
    body: aiRagSearchAccessBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'ai-conversation-history',
    title: 'AI Conversation History',
    description:
      "Every signed-in person's chat conversations are kept: list them, read one back, edit a question, ask again, delete, and the retention cap.",
    keywords: [
      'sovrium',
      'conversation history',
      'branch',
      'regenerate',
      'AI_MEMORY_MAX_AGE_DAYS',
      'AI_MEMORY_CONTEXT_MESSAGES',
    ],
    order: 6241,
    sidebarLabel: 'Conversation History',
    body: aiConversationHistoryBody,
    documents: [],
    stories: ['US-AI-MEMORY-CONVERSATION-HISTORY'],
  }),
]
