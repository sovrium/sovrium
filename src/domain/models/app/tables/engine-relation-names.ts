/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database names the engine keeps its OWN data under, which a table, link
 * table or stored view of a config may not be stored as.
 *
 * Not the sibling of `reserved-table-names.ts`: that list names tables a config
 * may BIND without declaring them, because the engine serves them. These are
 * names a config may not TAKE, because the engine's own relations (its tables,
 * views and indexes) hold them in the namespace the app's tables live in.
 *
 * Two lists, by what happens to a config naming one:
 *
 * - REFUSED now: no configuration using the name works on any engine (a
 *   relation both engines create on every install in the app's namespace).
 *   Refused when the config is read. Empty today: the engine keeps its
 *   always-created relations under its own `system` schema on PostgreSQL and
 *   its `system_` prefix on SQLite, out of the app's way. The list stays as
 *   the place such a name would go.
 * - HELD on some engine or on demand: a configuration using the name would
 *   start on one engine and not on the other, so it is refused on every
 *   engine when the config is read (`engine-relation-name-validation.ts`).
 *
 * Every name is lowercased and compared with the name a table is stored as,
 * the way both engines compare. Names under the `auth_` and `system_` prefixes
 * are refused by their own rule and are not repeated here; names the table-name
 * sanitizer can never produce (a leading or doubled underscore) are left out.
 *
 * DERIVED, NEVER HAND-KEPT. The domain cannot read the engine's schema, so the
 * census test `src/infrastructure/database/drizzle/engine-relation-names-census.test.ts`
 * enumerates both Drizzle schema barrels and the relations created by raw DDL
 * and asserts these lists EQUAL what it finds: every engine relation name an
 * app table could take is on exactly one of the two. An engine table or index
 * added to either schema fails that test until the lists here follow.
 */

/**
 * The names refused now: the relations both engines hold on every install, in
 * the namespace the app's tables live in (PostgreSQL's `public`), mapped to
 * what the engine keeps there, for the refusal's sentence. None today.
 */
export const REFUSED_ENGINE_RELATION_NAMES: ReadonlyMap<string, string> = new Map<string, string>()

/**
 * The names held on some engine or on demand, refused on every engine when
 * the config is read: every other engine relation
 * an app table could be stored under. Most are the indexes over the engine's
 * tables, which SQLite keeps in one namespace with the app's tables, letter
 * case ignored, and PostgreSQL keeps in its `auth` and `system` schemas, out
 * of the app's way. The exceptions are listed below.
 */
export const WARNED_ENGINE_RELATION_NAMES: ReadonlySet<string> = new Set([
  'access_request_created_at_idx',
  'access_request_requester_id_idx',
  'account_issuer_accountid_uidx',
  'account_userid_idx',
  'activity_logs_action_idx',
  'activity_logs_created_at_idx',
  'activity_logs_organization_created_at_idx',
  'activity_logs_table_record_idx',
  'activity_logs_user_created_at_idx',
  'admin_digest_snapshots_period_end_idx',
  'admin_search_type_entity_unique',
  'ai_activity_logs_action_idx',
  'ai_activity_logs_actortype_idx',
  'ai_activity_logs_createdat_idx',
  'ai_chat_attachments_sessionid_idx',
  'ai_chat_attachments_userid_idx',
  'ai_compute_status_proposed_idx',
  'ai_conversations_agentname_idx',
  'ai_conversations_createdat_idx',
  'ai_conversations_sessionid_idx',
  'ai_conversations_userid_idx',
  'ai_embeddings_agentname_idx',
  'ai_embeddings_organization_agent_idx',
  'ai_embeddings_source_idx',
  'ai_embeddings_sourceref_idx',
  'ai_facts_agentname_idx',
  'ai_facts_createdat_idx',
  'ai_facts_namespace_idx',
  'ai_facts_userid_idx',
  'ai_field_cache_inputhash_idx',
  'ai_field_cache_table_record_field_idx',
  'ai_knowledge_sources_type_idx',
  'ai_member_usage_user_id_idx',
  'ai_messages_conversationid_idx',
  'ai_messages_createdat_idx',
  'ai_tool_call_records_record_idx',
  'ai_tool_calls_callerid_idx',
  'ai_tool_calls_callerrole_idx',
  'ai_tool_calls_createdat_idx',
  'ai_tool_calls_errorcode_idx',
  'ai_tool_calls_sessionid_idx',
  'ai_tool_calls_toolname_idx',
  'analytics_events_app_session_idx',
  'analytics_events_app_type_name_idx',
  'analytics_events_app_type_ts_idx',
  'analytics_events_app_visitor_idx',
  'apikey_configid_idx',
  'apikey_organizationid_idx',
  'apikey_referenceid_idx',
  'apikeytombstone_keyhash_idx',
  'apikeytombstone_referenceid_idx',
  'automation_approval_requests_agentname_idx',
  'automation_approval_requests_agentrunid_idx',
  'automation_approval_requests_organization_status_idx',
  'automation_approval_requests_record_idx',
  'automation_approval_requests_record_lock_idx',
  'automation_approval_requests_runid_idx',
  'automation_approval_requests_status_idx',
  'automation_approval_requests_status_nextreminderat_idx',
  'automation_approval_tables_freeze_idx',
  'automation_approval_tables_requestid_position_idx',
  'automation_approval_tables_tablename_idx',
  'automation_approval_votes_requestid_userid_idx',
  'automation_definitions_name_uidx',
  'automation_delayed_steps_resumeat_idx',
  'automation_digest_buckets_automation_key_idx',
  'automation_digest_buckets_key_organization_idx',
  'automation_digest_buckets_status_idx',
  'automation_digest_items_bucketid_idx',
  'automation_digest_items_dedupekey_idx',
  'automation_pauses_automationname_idx',
  'automation_run_refs_record_idx',
  'automation_run_steps_runid_idx',
  'automation_run_writes_record_idx',
  'automation_run_writes_run_seq_unique',
  'automation_runs_actedas_idx',
  'automation_runs_automationid_createdat_idx',
  'automation_runs_automationid_failurekey_idx',
  'automation_runs_automationid_idx',
  'automation_runs_automationid_status_idx',
  'automation_runs_createdat_idx',
  'automation_runs_mail_rootrunid_idx',
  'automation_runs_messagerunid_idx',
  'automation_runs_organization_created_idx',
  'automation_runs_relayrun_idx',
  'automation_runs_status_createdat_idx',
  'automation_runs_status_idx',
  'automation_runs_status_resumeat_idx',
  'automation_runs_triggeredbyuserid_idx',
  'automation_scheduled_jobs_nextrunat_idx',
  'automation_state_automation_key_organization_unique',
  'automation_state_ttl_idx',
  'booking_links_record_idx',
  'booking_links_starts_at_idx',
  'boot_ledger_app_booted_at_idx',
  'browser_sessions_name_organization_unique',
  'calendar_feed_tokens_digest_unique',
  'calendar_feed_tokens_user_table_organization_unique',
  'config_applies_version_unique',
  'connection_app_tokens_connection_unique',
  'connection_credential_requests_expiresat_idx',
  'connection_credential_requests_secrethash_unique',
  'connection_tokens_connection_user_unique',
  'connection_tokens_connectionid_idx',
  'connection_tokens_userid_idx',
  'connections_name_unique',
  'connections_provider_idx',
  'design_system_shares_app_revoked_idx',
  'design_system_shares_token_hash_unique',
  'devicecode_devicecode_uidx',
  'devicecode_usercode_uidx',
  'devicecode_userid_idx',
  'email_messages_campaign_idx',
  'email_messages_message_id_idx',
  'email_suppressions_address_idx',
  'file_storage_metadata_bucket_idx',
  'file_storage_metadata_key_idx',
  'file_storage_metadata_organization_idx',
  'file_storage_metadata_table_record_idx',
  'file_storage_metadata_uploadedbyid_idx',
  'form_clocks_user_form_organization_unique',
  'form_openings_form_key_unique',
  'form_submissions_accesstokenhash_idx',
  'form_submissions_deletedat_idx',
  'form_submissions_formname_submitted_idx',
  'form_submissions_ip_submitted_idx',
  'form_submissions_organization_submitted_idx',
  'form_submissions_resulttokenhash_idx',
  'form_submissions_sharetoken_idx',
  'idx_admin_search_type',
  'idx_comment_read_state_user_table_record',
  'idx_search_index_table',
  'idx_user_access_user_id',
  'idx_user_access_user_table',
  'idx_webhook_deliveries_created_at',
  'idx_webhook_deliveries_webhook_name',
  'inbound_emails_automation_message_key',
  'inbound_emails_automation_received_idx',
  'inbound_emails_from_address_idx',
  'inbound_emails_runid_idx',
  'invitation_email_idx',
  'invitation_organizationid_idx',
  'invite_link_creator_id_idx',
  'invite_link_expires_at_idx',
  'links_app_archived_idx',
  'links_app_slug_unique',
  'links_deleted_at_idx',
  'member_organizationid_userid_uidx',
  'member_userid_idx',
  'notification_preferences_user_kind_unique',
  'notifications_read_at_idx',
  'notifications_recipient_created_idx',
  'oauthaccesstoken_clientid_idx',
  'oauthaccesstoken_refreshid_idx',
  'oauthaccesstoken_sessionid_idx',
  'oauthaccesstoken_token_idx',
  'oauthaccesstoken_userid_idx',
  'oauthclient_clientid_idx',
  'oauthclient_userid_idx',
  'oauthclientresource_clientid_idx',
  'oauthclientresource_clientid_resourceid_uidx',
  'oauthclientresource_resourceid_idx',
  'oauthconsent_clientid_idx',
  'oauthconsent_userid_idx',
  'oauthrefreshtoken_clientid_idx',
  'oauthrefreshtoken_sessionid_idx',
  'oauthrefreshtoken_token_idx',
  'oauthrefreshtoken_userid_idx',
  'passkey_credentialid_idx',
  'passkey_userid_idx',
  'phonecode_createdat_idx',
  'phonecode_numberhash_idx',
  'phonecodesend_clienthash_idx',
  'phonecodesend_kind_createdat_idx',
  'phonecodesend_subjecthash_idx',
  'read_state_user_record_unique',
  'record_comment_attachments_comment_idx',
  'record_comment_attachments_user_idx',
  'record_comments_deleted_at_idx',
  'record_comments_guest_email_status_idx',
  'record_comments_parentid_idx',
  'record_comments_record_created_idx',
  'record_comments_status_idx',
  'record_comments_user_created_idx',
  'record_shares_group_uidx',
  'record_shares_recipient_user_idx',
  'record_shares_shared_by_idx',
  'record_shares_user_uidx',
  'replace_holds_key_idx',
  'sample_records_entry_unique',
  'sample_records_organization_idx',
  'search_index_table_record_unique',
  'search_indexes_table_field_idx',
  'session_userid_idx',
  'signature_challenges_signer_idx',
  'signature_evidence_request_seq_unique',
  'signature_requests_keep_until_idx',
  'signature_requests_organization_created_idx',
  'signature_requests_record_idx',
  'signature_requests_status_idx',
  'signature_signers_request_idx',
  'signature_signers_request_position_unique',
  'signature_signers_token_hash_unique',
  'signature_signers_user_idx',
  'signature_subjects_request_idx',
  'signature_subjects_signer_idx',
  'team_organizationid_idx',
  'teammember_teamid_idx',
  'teammember_userid_idx',
  'template_runs_slot_organization_unique',
  'twofactor_secret_idx',
  'twofactor_userid_idx',
  'user_anonymous_id_idx',
  'user_favorites_deletedat_idx',
  'user_favorites_user_entity_idx',
  'user_phone_number_confirmed_uidx',
  'user_recent_items_user_viewedat_idx',
  'user_view_state_user_key_unique',
  'verification_identifier_idx',
  'walletaddress_chain_address_idx',
  'walletaddress_userid_idx',
  'webhook_configs_tablename_idx',
  'webhook_deliveries_createdat_idx',
  'webhook_deliveries_status_idx',
  'webhook_deliveries_webhookid_idx',
  'webhook_outbox_status_nextattemptat_idx',
  'webhook_outbox_subjects_outboxid_idx',
  'webhook_outbox_subjects_userid_idx',
  'webhook_outbox_tablename_recordid_idx',
])

/**
 * The warned names only PostgreSQL holds in its `public` schema, which SQLite
 * keeps under a name of its own. None today: the engine keeps its PostgreSQL
 * relations in its `auth` and `system` schemas.
 */
export const POSTGRES_HELD_ENGINE_RELATION_NAMES: ReadonlySet<string> = new Set<string>()

/**
 * The warned names both engines hold only once the app needs them: the indexes
 * of the webhook delivery log, created when the app declares a webhook. An app
 * without one starts with these names on either engine.
 */
export const ON_DEMAND_ENGINE_RELATION_NAMES: ReadonlySet<string> = new Set([
  'idx_webhook_deliveries_created_at',
  'idx_webhook_deliveries_webhook_name',
])

/** The prefix SQLite keeps for its own objects (`sqlite_stat1`, `sqlite_sequence`). */
const SQLITE_RESERVED_PREFIX = 'sqlite_'

/** What the engine keeps under a refused name, or `undefined` when the name is not refused now. */
export const refusedEngineRelationOf = (stored: string): string | undefined =>
  REFUSED_ENGINE_RELATION_NAMES.get(stored.toLowerCase())

/**
 * Whether `stored` is held by the engine on some engine or on demand: one of
 * {@link WARNED_ENGINE_RELATION_NAMES}, or a name under the prefix SQLite keeps
 * for its own objects.
 */
export const isWarnedEngineRelationName = (stored: string): boolean => {
  const name = stored.toLowerCase()
  return WARNED_ENGINE_RELATION_NAMES.has(name) || name.startsWith(SQLITE_RESERVED_PREFIX)
}

/** Where the engine holds a held name, as a refusal says it. */
export type EngineHolding = 'sqlite' | 'postgres' | 'on-demand'

/** Where the engine holds `stored`, or `undefined` when it is not a warned name. */
export const engineHoldingOf = (stored: string): EngineHolding | undefined => {
  if (!isWarnedEngineRelationName(stored)) return undefined
  const name = stored.toLowerCase()
  if (POSTGRES_HELD_ENGINE_RELATION_NAMES.has(name)) return 'postgres'
  if (ON_DEMAND_ENGINE_RELATION_NAMES.has(name)) return 'on-demand'
  return 'sqlite'
}
