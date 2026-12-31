/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ApiKeyConnectionSchema,
  BasicConnectionSchema,
  BearerConnectionSchema,
  TokenExchangeConnectionSchema,
} from '@/domain/models/app/connections'
import connectionApiKeyBody from '@/domain/models/app/connections/connection-api-key.docs.md' with { type: 'file' }
import connectionBaseUrlPerCustomerBody from '@/domain/models/app/connections/connection-base-url-per-customer.docs.md' with { type: 'file' }
import connectionBasicAuthBody from '@/domain/models/app/connections/connection-basic-auth.docs.md' with { type: 'file' }
import connectionFileServersBody from '@/domain/models/app/connections/connection-file-servers.docs.md' with { type: 'file' }
import connectionOperationBodiesBody from '@/domain/models/app/connections/connection-operation-bodies.docs.md' with { type: 'file' }
import connectionOperationFilesBody from '@/domain/models/app/connections/connection-operation-files.docs.md' with { type: 'file' }
import connectionTokenExchangeBody from '@/domain/models/app/connections/connection-token-exchange.docs.md' with { type: 'file' }
import oauth2ClientCredentialsBody from '@/domain/models/app/connections/oauth2-client-credentials.docs.md' with { type: 'file' }
import oauth2CredentialRequestsBody from '@/domain/models/app/connections/oauth2-credential-requests.docs.md' with { type: 'file' }
import oauth2TokenRenewalBody from '@/domain/models/app/connections/oauth2-token-renewal.docs.md' with { type: 'file' }
import { defineArticle } from './define'
import type { DocArticle } from './define'

/** The Connections articles split from the connections, OAuth2 and operations pages. */
export const connectionArticles: readonly DocArticle[] = [
  defineArticle({
    slug: 'automation-connection-api-key',
    title: 'API Key and Bearer Connections',
    description:
      'A service that takes a fixed key in a header or the address, or a static bearer token, attached to every request a step makes.',
    keywords: ['sovrium', 'api key', 'bearer token', 'x-api-key', 'query key'],
    order: 5040.1,
    sidebarLabel: 'API Key and Bearer',
    body: connectionApiKeyBody,
    documents: [ApiKeyConnectionSchema, BearerConnectionSchema],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-connection-basic-auth',
    title: 'Basic Auth Connections',
    description:
      'A service that signs requests with a username and password, an API taking its key as the password, and Twilio for text messages.',
    keywords: ['sovrium', 'basic auth', 'username', 'password', 'twilio'],
    order: 5040.2,
    sidebarLabel: 'Basic Auth',
    body: connectionBasicAuthBody,
    documents: [BasicConnectionSchema],
    stories: ['US-AUTOMATIONS-CONNECTIONS-BASIC-EMPTY-USERNAME'],
  }),
  defineArticle({
    slug: 'automation-connection-token-exchange',
    title: 'Token Exchange Connections',
    description:
      'An API that trades a key for a short-lived token without being an OAuth2 server: the engine fetches, keeps and renews the token.',
    keywords: ['sovrium', 'token exchange', 'short-lived token', 'tokenUrl', 'spendesk'],
    order: 5040.3,
    sidebarLabel: 'Token Exchange',
    body: connectionTokenExchangeBody,
    documents: [TokenExchangeConnectionSchema],
    stories: ['US-AUTOMATIONS-CONNECTIONS-TOKEN-EXCHANGE'],
  }),
  defineArticle({
    slug: 'automation-connection-file-servers',
    title: 'File Server and SSH Connections',
    description:
      'An SFTP or FTP file server for transfer steps, or one of your servers for the SSH command step, with its host key pinned.',
    keywords: ['sovrium', 'sftp', 'ftp', 'ssh', 'hostKeyFingerprint'],
    order: 5040.4,
    sidebarLabel: 'File Servers and SSH',
    body: connectionFileServersBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-oauth2-client-credentials',
    title: 'OAuth2 Client Credentials',
    description:
      'An OAuth2 connection that authenticates the app itself, with no user and no consent step: the engine fetches and reuses the token.',
    keywords: ['sovrium', 'client credentials', 'machine to machine', 'grantType', 'audience'],
    order: 5042.1,
    sidebarLabel: 'Client Credentials',
    body: oauth2ClientCredentialsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-CONNECTIONS-CLIENT-CREDENTIALS'],
  }),
  defineArticle({
    slug: 'automation-oauth2-credential-requests',
    title: 'OAuth2 Credential Request Links',
    description:
      "A one-time link that lets someone outside the team consent at the provider, so their token becomes an app-scoped connection's.",
    keywords: ['sovrium', 'credential request', 'consent link', 'outside the team', 'expiresIn'],
    order: 5042.2,
    sidebarLabel: 'Credential Request Links',
    body: oauth2CredentialRequestsBody,
    documents: [],
    stories: ['US-AUTOMATIONS-CONNECTIONS-CREDENTIAL-REQUESTS'],
  }),
  defineArticle({
    slug: 'automation-oauth2-token-renewal',
    title: 'OAuth2 Tokens That Cannot Renew',
    description:
      "Providers with no refresh token, such as LinkedIn and Meta: the warning before a token lapses, Meta's long-lived token, and each status.",
    keywords: ['sovrium', 'reconnect-needed', 'long-lived token', 'linkedin', 'meta'],
    order: 5042.3,
    sidebarLabel: 'Tokens That Cannot Renew',
    body: oauth2TokenRenewalBody,
    documents: [],
    stories: [
      'US-AUTOMATIONS-CONNECTIONS-LONG-LIVED-TOKEN',
      'US-AUTOMATIONS-CONNECTIONS-RECONNECT-NEEDED',
    ],
  }),
  defineArticle({
    slug: 'automation-connection-base-url-per-customer',
    title: 'Per-Customer Base URL',
    description:
      "A service that returns each customer's API root with the OAuth2 token, such as Salesforce's instance_url, used as the baseUrl.",
    keywords: ['sovrium', 'tokenFields', 'instance_url', '$token', 'salesforce'],
    order: 5042.4,
    sidebarLabel: 'Per-Customer Base URL',
    body: connectionBaseUrlPerCustomerBody,
    documents: [],
    stories: ['US-AUTOMATIONS-CONNECTIONS-TOKEN-RESPONSE-FIELDS'],
  }),
  defineArticle({
    slug: 'automation-connection-operation-bodies',
    title: 'Connection Operation Written Bodies',
    description:
      "A connection operation that sends its body as written: a CSV file, an XML document, or a file's bytes beside its metadata.",
    keywords: ['sovrium', 'raw body', 'multipart/related', 'csv upload', 'xml body'],
    order: 5045.1,
    sidebarLabel: 'Written Bodies',
    body: connectionOperationBodiesBody,
    documents: [],
    stories: [],
  }),
  defineArticle({
    slug: 'automation-connection-operation-files',
    title: 'Connection Operation File Parameters',
    description:
      'Send a file beside ordinary fields in a connection operation: a multipart part named after the parameter, or base64 in a JSON body.',
    keywords: ['sovrium', 'file parameter', 'multipart', 'base64', 'attachment'],
    order: 5045.2,
    sidebarLabel: 'File Parameters',
    body: connectionOperationFilesBody,
    documents: [],
    stories: [],
  }),
]
