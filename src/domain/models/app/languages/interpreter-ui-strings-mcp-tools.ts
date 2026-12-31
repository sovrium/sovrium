/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the MCP tool titles: the human-readable name an AI
 * client shows for each tool the app serves. Part of
 * {@link INTERPRETER_UI_STRINGS} through the components table; kept apart only
 * so no file outgrows its ceiling. An author renames any key under
 * `sovrium.<key>`.
 *
 * `{table}` is the table's name exactly as the app declares it, never
 * translated; `{subject}` names an engine tool's subject, a console read's
 * from its `mcpTool.console.<suffix>` entry.
 */
export const MCP_TOOL_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  /** A table's list tool. */
  'mcpTool.list': { en: 'List {table}', fr: 'Lister {table}' },
  /** A table's read tool. */
  'mcpTool.read': {
    en: 'Read a record from {table}',
    fr: 'Lire un enregistrement de {table}',
  },
  /** A table's create tool. */
  'mcpTool.create': {
    en: 'Add a record to {table}',
    fr: 'Ajouter un enregistrement à {table}',
  },
  /** A table's update tool. */
  'mcpTool.update': {
    en: 'Change a record in {table}',
    fr: 'Modifier un enregistrement de {table}',
  },
  /** A table's delete tool. */
  'mcpTool.delete': {
    en: 'Delete a record from {table}',
    fr: 'Supprimer un enregistrement de {table}',
  },
  /** An engine table's list tool; `{table}` is `schema.table`. */
  'mcpTool.engineList': {
    en: 'List the internal table {table}',
    fr: 'Lister la table interne {table}',
  },
  /** An engine table's read tool; `{table}` is `schema.table`. */
  'mcpTool.engineRead': {
    en: 'Read a row of the internal table {table}',
    fr: 'Lire une ligne de la table interne {table}',
  },
  /** An operator console read; `{subject}` is what it reads. */
  'mcpTool.console': { en: 'Console: {subject}', fr: 'Console : {subject}' },
  /**
   * What each operator console read does, the `{subject}` of its title, keyed
   * by its tool suffix (the name after `{app}_admin_`). A read with no entry
   * falls back to its suffix read as words.
   */
  'mcpTool.console.agent_conversation_read': {
    en: 'read an agent conversation',
    fr: 'lire une conversation d’agent',
  },
  'mcpTool.console.agent_conversations_list': {
    en: 'list agent conversations',
    fr: 'lister les conversations d’agents',
  },
  'mcpTool.console.agent_read': { en: 'read an agent', fr: 'lire un agent' },
  'mcpTool.console.agents_list': { en: 'list agents', fr: 'lister les agents' },
  'mcpTool.console.attention_read': {
    en: 'read what needs attention',
    fr: 'lire ce qui demande de l’attention',
  },
  'mcpTool.console.audit_log_entry_read': {
    en: 'read an audit log entry',
    fr: 'lire une entrée du journal d’audit',
  },
  'mcpTool.console.audit_log_facets': {
    en: 'read the audit log filters',
    fr: 'lire les filtres du journal d’audit',
  },
  'mcpTool.console.audit_log_list': { en: 'list the audit log', fr: 'lister le journal d’audit' },
  'mcpTool.console.automation_run_read': {
    en: 'read an automation run',
    fr: 'lire une exécution d’automatisation',
  },
  'mcpTool.console.automation_runs_list': {
    en: 'list automation runs',
    fr: 'lister les exécutions d’automatisations',
  },
  'mcpTool.console.automations_catalog': {
    en: 'list automations',
    fr: 'lister les automatisations',
  },
  'mcpTool.console.automations_overview': {
    en: 'read the automations overview',
    fr: 'lire la vue d’ensemble des automatisations',
  },
  'mcpTool.console.bucket_files_list': {
    en: 'list the files in a bucket',
    fr: 'lister les fichiers d’un bucket',
  },
  'mcpTool.console.bucket_read': { en: 'read a bucket', fr: 'lire un bucket' },
  'mcpTool.console.buckets_list': { en: 'list buckets', fr: 'lister les buckets' },
  'mcpTool.console.buckets_overview': {
    en: 'read the buckets overview',
    fr: 'lire la vue d’ensemble des buckets',
  },
  'mcpTool.console.component_type_options': {
    en: 'read a component type’s options',
    fr: 'lire les options d’un type de composant',
  },
  'mcpTool.console.component_type_read': {
    en: 'read a component type',
    fr: 'lire un type de composant',
  },
  'mcpTool.console.component_types_list': {
    en: 'list component types',
    fr: 'lister les types de composants',
  },
  'mcpTool.console.config_declarations_list': {
    en: 'list what the configuration declares',
    fr: 'lister ce que déclare la configuration',
  },
  'mcpTool.console.config_reflection': {
    en: 'read the configuration as the app runs it',
    fr: 'lire la configuration telle que l’app l’exécute',
  },
  'mcpTool.console.config_schema': {
    en: 'read the configuration schema',
    fr: 'lire le schéma de configuration',
  },
  'mcpTool.console.config_version': {
    en: 'read the configuration version',
    fr: 'lire la version de la configuration',
  },
  'mcpTool.console.connection_read': { en: 'read a connection', fr: 'lire une connexion' },
  'mcpTool.console.connections_list': { en: 'list connections', fr: 'lister les connexions' },
  'mcpTool.console.decisions_list': { en: 'list decisions', fr: 'lister les décisions' },
  'mcpTool.console.glossary_list': { en: 'list the glossary', fr: 'lister le glossaire' },
  'mcpTool.console.env_list': {
    en: 'list environment variables',
    fr: 'lister les variables d’environnement',
  },
  'mcpTool.console.field_types_list': { en: 'list field types', fr: 'lister les types de champs' },
  'mcpTool.console.footprint_overview': {
    en: 'read the footprint overview',
    fr: 'lire la vue d’ensemble de l’empreinte',
  },
  'mcpTool.console.form_analytics': {
    en: 'read a form’s analytics',
    fr: 'lire l’analytique d’un formulaire',
  },
  'mcpTool.console.form_read': { en: 'read a form', fr: 'lire un formulaire' },
  'mcpTool.console.form_submission_read': {
    en: 'read a form submission',
    fr: 'lire une réponse de formulaire',
  },
  'mcpTool.console.form_submissions_export': {
    en: 'export a form’s submissions',
    fr: 'exporter les réponses d’un formulaire',
  },
  'mcpTool.console.form_submissions_list': {
    en: 'list a form’s submissions',
    fr: 'lister les réponses d’un formulaire',
  },
  'mcpTool.console.forms_list': { en: 'list forms', fr: 'lister les formulaires' },
  'mcpTool.console.groups_list': { en: 'list groups', fr: 'lister les groupes' },
  'mcpTool.console.instance_read': { en: 'read the instance', fr: 'lire l’instance' },
  'mcpTool.console.invitations_list': { en: 'list invitations', fr: 'lister les invitations' },
  'mcpTool.console.link_read': { en: 'read a link', fr: 'lire un lien' },
  'mcpTool.console.links_list': { en: 'list links', fr: 'lister les liens' },
  'mcpTool.console.mcp_clients_list': {
    en: 'list connected AI clients',
    fr: 'lister les clients IA connectés',
  },
  'mcpTool.console.mcp_tools_list': { en: 'list MCP tools', fr: 'lister les outils MCP' },
  'mcpTool.console.customer_organizations_get': {
    en: 'read a customer organisation',
    fr: 'lire une organisation cliente',
  },
  'mcpTool.console.customer_organizations_list': {
    en: 'list customer organisations',
    fr: 'lister les organisations clientes',
  },
  'mcpTool.console.organisation_graph': {
    en: 'read the organisation chart',
    fr: 'lire l’organigramme',
  },
  'mcpTool.console.overview_read': { en: 'read the overview', fr: 'lire la vue d’ensemble' },
  'mcpTool.console.record_access_read': {
    en: 'read who can reach a record',
    fr: 'lire qui peut accéder à un enregistrement',
  },
  'mcpTool.console.release_read': { en: 'read a release', fr: 'lire une version publiée' },
  'mcpTool.console.releases_list': { en: 'list releases', fr: 'lister les versions publiées' },
  'mcpTool.console.report_installation_read': {
    en: 'read a report’s installation',
    fr: 'lire l’installation d’un rapport',
  },
  'mcpTool.console.report_latest_read': {
    en: 'read a report’s latest run',
    fr: 'lire la dernière exécution d’un rapport',
  },
  'mcpTool.console.report_request_read': {
    en: 'read a report request',
    fr: 'lire une demande de rapport',
  },
  'mcpTool.console.report_run_read': {
    en: 'read a report run',
    fr: 'lire une exécution de rapport',
  },
  'mcpTool.console.roles_list': { en: 'list roles', fr: 'lister les rôles' },
  'mcpTool.console.search': { en: 'search the console', fr: 'chercher dans la console' },
  'mcpTool.console.signature_requests_list': {
    en: 'list signature requests',
    fr: 'lister les demandes de signature',
  },
  'mcpTool.console.storage_status': {
    en: 'read the storage status',
    fr: 'lire l’état du stockage',
  },
  'mcpTool.console.tables_overview': {
    en: 'read the tables overview',
    fr: 'lire la vue d’ensemble des tables',
  },
  'mcpTool.console.template_preview_read': {
    en: 'preview a template',
    fr: 'prévisualiser un modèle',
  },
  'mcpTool.console.templates_list': { en: 'list templates', fr: 'lister les modèles' },
  'mcpTool.console.users_list': { en: 'list users', fr: 'lister les utilisateurs' },
  'mcpTool.console.users_overview': {
    en: 'read the users overview',
    fr: 'lire la vue d’ensemble des utilisateurs',
  },
  'mcpTool.console.design_system_brand': { en: 'read the brand', fr: 'lire la marque' },
  'mcpTool.console.design_system_bundle': {
    en: 'read the design system bundle',
    fr: 'lire le paquet du système de design',
  },
  'mcpTool.console.design_system_bundle_file': {
    en: 'read a file of the design system bundle',
    fr: 'lire un fichier du paquet du système de design',
  },
  'mcpTool.console.design_system_coverage': {
    en: 'read the design system coverage',
    fr: 'lire la couverture du système de design',
  },
  'mcpTool.console.design_system_css': {
    en: 'read the design system CSS',
    fr: 'lire le CSS du système de design',
  },
  'mcpTool.console.design_system_exports': {
    en: 'list the design system exports',
    fr: 'lister les exports du système de design',
  },
  'mcpTool.console.design_system_guidance': {
    en: 'read the design guidance',
    fr: 'lire les consignes de design',
  },
  'mcpTool.console.design_system_json': {
    en: 'read the design system as JSON',
    fr: 'lire le système de design en JSON',
  },
  'mcpTool.console.design_system_markdown': {
    en: 'read the design system as Markdown',
    fr: 'lire le système de design en Markdown',
  },
  'mcpTool.console.design_system_shares_list': {
    en: 'list design system shares',
    fr: 'lister les partages du système de design',
  },
  'mcpTool.console.design_system_specimen_graph': {
    en: 'read the specimen graph',
    fr: 'lire le graphe des spécimens',
  },
  'mcpTool.console.design_system_specimen_rows': {
    en: 'read the specimen rows',
    fr: 'lire les lignes de spécimens',
  },
  'mcpTool.console.design_system_tokens': {
    en: 'read the design tokens',
    fr: 'lire les jetons de design',
  },
  'mcpTool.console.design_system_type_ladder': {
    en: 'read the type scale',
    fr: 'lire l’échelle typographique',
  },
  'mcpTool.console.design_system_usage': {
    en: 'read where the design system is used',
    fr: 'lire où le système de design est utilisé',
  },
  'mcpTool.console.design_system_zones': {
    en: 'list the design zones',
    fr: 'lister les zones de design',
  },
  /** The configuration read tools. */
  'mcpTool.config.read': { en: 'Read the configuration', fr: 'Lire la configuration' },
  'mcpTool.config.validate': {
    en: 'Check the configuration',
    fr: 'Vérifier la configuration',
  },
  'mcpTool.config.schema': {
    en: 'Read the configuration schema',
    fr: 'Lire le schéma de configuration',
  },
  'mcpTool.config.status': {
    en: 'Read the configuration status',
    fr: 'Lire l’état de la configuration',
  },
}
