/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The French twin of `developers.ts`: the API, MCP and schema surfaces.
//
// Exact key parity with `developers.ts`, in its key order. The rules every French
// string here follows (voice, no-break spaces) are in `fr.ts`, which merges
// the four.

export default {
  'admin.api.heading': 'API',
  'admin.api.blurb':
    'Ton app expose une API REST générée depuis sa config. Chaque table devient un ensemble de points d’accès CRUD. Voici l’essentiel pour démarrer, plus la référence interactive complète.',
  'admin.api.access.heading': 'Accès',
  'admin.api.baseUrl.heading': 'URL de base',
  'admin.api.auth.heading': 'Authentification',
  'admin.api.auth.blurb':
    'Session Better Auth (cookie de connexion). Une requête envoyée depuis ce navigateur, connecté en tant qu’administrateur, est authentifiée automatiquement.',
  'admin.api.keys.heading': 'Clés d’API',
  'admin.api.keys.blurb':
    'Un script n’a pas de session de navigateur. Donne-lui plutôt une clé de longue durée et envoie-la dans l’en-tête x-api-key.',
  'admin.api.keys.link': 'Gérer les clés',
  'admin.api.examples.heading': 'Exemples de requêtes',
  'admin.api.examples.note':
    'Le verbe et le chemin suffisent ; la référence interactive détaille les paramètres, les corps de requête et les réponses de chaque point d’accès.',
  'admin.api.examples.httpList':
    '# Lister « $record.label »\nGET  /api/tables/$record.name/records',
  'admin.api.examples.httpCreate':
    '# Créer un enregistrement dans « $record.exampleTableLabel »\nPOST /api/tables/$record.exampleTable/records',
  'admin.api.examples.curlListComment':
    '# Lister « $record.exampleTableLabel » (la session admin de ce navigateur authentifie l’appel)',
  'admin.api.examples.jsListComment':
    '// Lister « $record.exampleTableLabel » depuis ce navigateur (le cookie de session est inclus)',
  'admin.api.examples.httpListAny':
    'GET  /api/tables/{table}/records      # Lister les enregistrements d’une table',
  'admin.api.examples.httpCreateAny':
    'POST /api/tables/{table}/records      # Créer un enregistrement',
  'admin.api.examples.curlListAnyComment':
    '# Lister les enregistrements d’une table (la session admin de ce navigateur authentifie l’appel)',
  'admin.api.examples.jsListAnyComment':
    '// Lister les enregistrements d’une table depuis ce navigateur (le cookie de session est inclus)',
  'admin.api.createUser.heading': 'Créer un utilisateur',
  'admin.api.createUser.blurb':
    'Crée un compte avec l’API admin de Better Auth, ou avec le serveur MCP. Choisis un mot de passe fort ; la personne le change après sa première connexion.',
  'admin.api.createUser.comment': '# POST /api/auth/admin/create-user — créer un compte',
  'admin.api.reference.heading': 'Référence interactive',
  'admin.api.reference.blurb':
    'Parcours chaque point d’accès, essaie des requêtes et lis les schémas dans la référence interactive (Scalar).',
  'admin.api.reference.link': 'Ouvrir la référence interactive',

  'admin.mcp.heading': 'MCP',
  'admin.mcp.blurb':
    'Connecte un client IA, comme Claude ou Cursor, à cette app via MCP. Il agit par les outils listés en bas de cette page.',
  'admin.mcp.connect.heading': 'Connecter Claude',
  'admin.mcp.connect.blurb':
    'Chaque personne connecte Claude à son propre compte. Donne-lui cette adresse.',
  'admin.mcp.connect.step1': 'Dans Claude, ajoute un connecteur personnalisé.',
  'admin.mcp.connect.step2': 'Colle cette adresse comme URL du connecteur.',
  'admin.mcp.connect.step3':
    'Connecte-toi avec ton compte sur cette app, choisis ce que Claude pourra faire, puis clique sur Autoriser.',
  'admin.mcp.connect.reach':
    'Claude agit alors comme cette personne et n’atteint que ce que son compte permet. Il ne fait que lire, sauf si elle choisit Lecture et modification.',
  'admin.mcp.connect.off.title': 'MCP est désactivé sur cette app',
  'admin.mcp.connect.off.body':
    'Claude ne peut pas encore s’y connecter. Mets MCP_ENABLED=true et redémarre l’app : les étapes pour connecter Claude s’affichent ici.',
  'admin.mcp.connect.baseUrl.title': 'Claude a besoin d’une adresse publique',
  'admin.mcp.connect.baseUrl.body':
    'Claude atteint cette app par internet. Mets BASE_URL sur l’adresse https publique de l’app et redémarre avant que quelqu’un s’y connecte.',
  'admin.mcp.connect.roles':
    'Le client IA d’une personne peut faire ce que son rôle lui permet. Vérifie tes rôles avant d’activer MCP_ENABLED.',
  'admin.mcp.connect.network.title': 'Claude sur le web risque d’être refusé',
  'admin.mcp.connect.network.body':
    'Cette app n’accepte son API que depuis les réseaux listés dans networkAccess. Claude sur le web, l’application de bureau et le mobile appellent depuis les serveurs d’Anthropic : on peut se connecter, mais chaque appel est refusé. Ajoutez à la règle les adresses qu’Anthropic publie pour ses serveurs, ou utilisez Claude Code depuis un réseau autorisé.',
  'admin.mcp.clients.heading': 'Clients IA connectés',
  'admin.mcp.clients.blurb':
    'Qui a connecté quel client IA à son compte. Déconnecter coupe l’accès de ce client tout de suite ; la personne peut le reconnecter.',
  'admin.mcp.clients.col.account': 'Compte',
  'admin.mcp.clients.col.client': 'Client',
  'admin.mcp.clients.col.access': 'Accès',
  'admin.mcp.clients.access.read': 'Lecture seule',
  'admin.mcp.clients.access.full': 'Lecture et modification',
  'admin.mcp.clients.col.identifiedBy': 'Identifié par',
  'admin.mcp.clients.col.connected': 'Connecté le',
  'admin.mcp.clients.col.lastUsed': 'Dernière utilisation',
  'admin.mcp.clients.col.actions': 'Actions',
  'admin.mcp.clients.registered': 'Client enregistré, non vérifié',
  'admin.mcp.clients.never': 'Jamais',
  'admin.mcp.clients.empty': 'Personne n’a encore connecté de client IA.',
  'admin.mcp.clients.disconnect': 'Déconnecter',
  'admin.mcp.clients.confirm.title': 'Déconnecter $record.name de $record.account.email ?',
  'admin.mcp.clients.confirm.body':
    'Le client cesse de fonctionner pour ce compte tout de suite. La personne peut le reconnecter ; pour l’en empêcher, bannis le compte.',
  'admin.mcp.clients.disconnectFailed':
    'Impossible de déconnecter ce client. Recharge la page et réessaie.',
  'admin.mcp.endpoint.filename': 'Point d’accès',
  'admin.mcp.credential.heading': 'Émettre un identifiant',
  'admin.mcp.credential.blurb':
    'Claude n’en a pas besoin. N’enregistre un client à la main que s’il ne peut pas se connecter par un navigateur ; pour un script, une clé d’API est plus simple. Lance la commande connecté en tant qu’admin : « $SOVRIUM_SESSION » porte ton cookie de connexion, et sans lui le point d’accès répond 401. La réponse renvoie un « client_id » et un « client_secret » à coller dans ce client.',
  'admin.mcp.credential.comment':
    '# POST /api/auth/oauth2/register — émettre un identifiant MCP (RFC 7591)',
  'admin.mcp.credential.anonymous':
    'Certains clients s’enregistrent eux-mêmes avant toute connexion. Pour le leur permettre, mets « SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true » : l’enregistrement accepte alors n’importe quel appelant, jusqu’à 20 par minute et par IP, et ces clients apparaissent comme non vérifiés sur l’écran de consentement. Claude n’en a pas besoin : il s’identifie par l’adresse de son document de métadonnées.',
  'admin.mcp.config.heading': 'Configuration de référence',
  'admin.mcp.config.filename': 'Config du client MCP',
  'admin.mcp.config.blurb':
    'Pour un client qui lit ses serveurs dans un fichier de config. Le point d’accès est déjà réglé sur l’adresse de cette app.',
  'admin.mcp.tools.heading': 'Outils disponibles',
  'admin.mcp.tools.region': 'Outils MCP disponibles',
  'admin.mcp.tools.data': 'Données',
  'admin.mcp.tools.automations': 'Automatisations',
  'admin.mcp.tools.empty': 'Aucun outil exposé pour l’instant',
  'admin.mcp.tools.emptyHint':
    'Cette app n’a ni table ni automatisation manuelle : un client IA n’a rien à utiliser.',

  // ── Journal des versions (`/changelog`) ─────────────────────────────────
  'admin.changelog.heading': 'Journal des versions',
  'admin.changelog.blurb':
    'Chaque démarrage enregistré par cette instance, du plus récent au plus ancien, et ce qui a changé entre eux.',
  'admin.changelog.ledger.region': 'Journal des démarrages',
  'admin.changelog.ledger.blurb':
    'Une ligne par démarrage dont la version ou la configuration différait du précédent.',
  'admin.changelog.ledger.search': 'Rechercher une version',
  'admin.changelog.ledger.empty': 'Aucun démarrage enregistré pour l’instant.',
  'admin.changelog.ledger.empty.guidance':
    'Chaque démarrage qui change la version ou la config ajoute une ligne ici.',
  'admin.changelog.ledger.noMatch': 'Aucun démarrage ne correspond à cette recherche.',
  'admin.changelog.current': 'en cours',
  'admin.changelog.current.heading': 'Configuration telle qu’elle a démarré',
  'admin.changelog.current.declarations': 'déclarations',
  'admin.changelog.toCurrent': 'Lire la configuration telle qu’elle a démarré',
  'admin.changelog.back': 'Retour au journal',

  // ── Un démarrage (`/changelog/:hash`) ───────────────────────────────────
  'admin.changelog.one.heading': 'Version',
  'admin.changelog.one.blurb':
    'Un démarrage enregistré : ce qu’il a appliqué à ta base, et en quoi sa configuration différait du démarrage précédent.',
  'admin.changelog.boot.region': 'Fiche du démarrage',
  'admin.changelog.boot.heading': 'Démarrage',
  'admin.changelog.field.version': 'Version',
  'admin.changelog.notVersioned': 'Non versionnée',
  'admin.changelog.copyConfigHash': 'Copier l’empreinte de config',
  'admin.changelog.field.bootedAt': 'Démarré le',
  'admin.changelog.field.bootedBy': 'Lancé par',
  'admin.changelog.field.engine': 'Moteur',
  'admin.changelog.field.previousEngine': 'Moteur précédent',
  'admin.changelog.field.config': 'Config',
  'admin.changelog.field.previousConfig': 'Config précédente',
  'admin.changelog.diff.heading': 'Différences de configuration',
  'admin.changelog.diff.baseline':
    'Le premier démarrage enregistré n’a rien avant lui à comparer : il ne porte donc aucune différence.',
  'admin.changelog.diff.pruned':
    'Le démarrage qui précédait celui-ci a été effacé par la rétention : il ne reste rien à comparer.',
  'admin.changelog.diff.redaction':
    'Les deux côtés de cette comparaison sont des démarrages qui ont eu lieu. Les secrets ont été masqués avant leur enregistrement. Exporte-la pour en lire les lignes.',
  'admin.changelog.ddl.heading': 'Tables modifiées',
  'admin.changelog.ddl.empty':
    'Aucune table modifiée : le moteur n’a rien déduit à appliquer depuis cette configuration.',
  'admin.changelog.migrations.heading': 'Migrations moteur',
  'admin.changelog.migrations.empty': 'Aucune : le moteur n’a pas changé.',

  // ── La configuration telle qu’elle a démarré (`?view=current`) ──────────
  'admin.schema.heading': 'Schéma',
  'admin.schema.declared.heading': 'Configuration déclarée',
  'admin.schema.declared.region': 'Configuration déclarée',
  'admin.schema.declared.empty': 'Cette config ne déclare encore rien.',
  'admin.schema.raw.heading': 'Déclarations par famille',
  'admin.schema.raw.summary': 'Exporte la configuration pour lire ou partager le document entier.',
  'admin.schema.nav.region': 'Configuration',
  'admin.schema.nav.overview': 'Vue d’ensemble',
  'admin.schema.nav.rootKeys': 'Clés racine',
  'admin.schema.overview.body':
    'Ce avec quoi ce serveur a démarré, décodé et expurgé. Choisis une clé racine pour lire une famille, ou exporte la configuration entière ci-dessous.',
  'admin.schema.counts.tables': 'Tables',
  'admin.schema.counts.pages': 'Pages',
  'admin.schema.counts.forms': 'Formulaires',
  'admin.schema.counts.automations': 'Automatisations',
  'admin.schema.counts.agents': 'Agents',
  'admin.schema.counts.buckets': 'Buckets',
  'admin.schema.counts.connections': 'Connexions',

  'admin.locked.audit.schema.readOnlyNotice':
    'Modifie ton fichier de config d’app et redémarre pour changer quoi que ce soit ici. La console lit la configuration qui tourne ; elle ne l’écrit jamais.',
  'admin.locked.audit.schema.redactionNotice':
    'La configuration depuis laquelle cette instance a démarré, exactement telle qu’elle tourne. Les identifiants sont expurgés avant la construction de la page.',
  'admin.locked.audit.mcp.exposureNotice':
    'Ton IA ne peut faire que ce que ton compte permet : c’est ton rôle qui décide.',

  'admin.schema.readOnly.heading': 'La configuration vit dans le code',
} as const
