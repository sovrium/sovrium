/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the last app-facing surfaces that drew English
 * words of their own: the pickers' shared words and the searchable select's
 * empty result, the grid's live notice, fill handle, refusal, editor names and
 * conflict notice (the CSV import's words are `interpreter-ui-strings-csv-import`),
 * the refusals a hosted form receives, the
 * account forms, the comment thread's controls and the presence indicator, the
 * rich-text toolbar and slash menu, the dictation button and a chart's folded
 * remainder, the grid's new row and pickers, the docs layout's search
 * field, outline and pager, and a toast's close button. Part
 * of {@link INTERPRETER_UI_STRINGS} through the components table; kept apart
 * only so no file outgrows its ceiling. English and French are built in, and an
 * author renames any key under `sovrium.<key>`.
 */
export const SURFACE_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // ---- A grid whose table the reader may not take out in bulk (`permissions.export`) ----
  'dataProtection.copyOff': {
    en: 'Copying is turned off for this table.',
    fr: 'La copie est désactivée pour cette table.',
  },
  'dataProtection.printOff': {
    en: 'Printing is turned off for this table.',
    fr: 'L’impression est désactivée pour cette table.',
  },
  // ---- The record pickers (grid, form, standalone) and the user picker ----
  'picker.searching': { en: 'Searching…', fr: 'Recherche…' },
  'picker.noMatchingRecords': {
    en: 'No matching records',
    fr: 'Aucun enregistrement correspondant',
  },
  'picker.loadFailed': {
    en: 'Could not load records',
    fr: 'Impossible de charger les enregistrements',
  },
  'picker.unconfigured': {
    en: 'This field declares no related table',
    fr: 'Ce champ ne déclare aucune table liée',
  },
  'picker.loadMore': { en: 'Load more', fr: 'Afficher plus' },
  /** The row creating the record a search did not find, named `{name}` as typed. */
  'picker.create': { en: "Create '{name}'", fr: 'Créer « {name} »' },
  /** `{linked}` links out of the field's `{max}`. */
  'picker.linkCount': { en: '{linked} of {max} linked', fr: '{linked} sur {max} liés' },
  /** A paged picker's next page, `{count}` candidates still to show. */
  'picker.loadMoreCount': { en: 'Load {count} more', fr: 'Afficher {count} de plus' },
  /** A complete list: `{shown}` candidates shown out of `{total}` matching. */
  'picker.candidateCount': { en: '{shown} of {total}', fr: '{shown} sur {total}' },
  'picker.noMatchingPeople': { en: 'No matching people', fr: 'Aucune personne correspondante' },
  'picker.directoryFailed': {
    en: 'Could not load the directory',
    fr: 'Impossible de charger l’annuaire',
  },
  /** The accessible name of a people picker that names nobody; `{label}` is the field's label. */
  'picker.nobody': { en: '{label}, nobody', fr: '{label}, personne' },
  'select.noResults': { en: 'No results', fr: 'Aucun résultat' },

  // ---- The grid: live notice, fill handle and its refusal, editors, conflict ----
  'datatable.liveDisconnected': {
    en: 'Live updates are disconnected — reconnecting. This view may not show the latest changes.',
    fr: 'Les mises à jour en direct sont interrompues — reconnexion en cours. Cette vue peut ne pas afficher les dernières modifications.',
  },
  'datatable.fillHandle': { en: 'Drag to fill', fr: 'Faire glisser pour remplir' },
  /** The hidden word on a row its reader has not read, on a table that tracks reading. */
  'datatable.unread': { en: 'Unread', fr: 'Non lu' },
  /** `{reason}` is one refusal, as `datatable.takesNumber` words it. */
  'datatable.fillRefused': {
    en: '{reason} — that column was left unchanged.',
    fr: '{reason} — cette colonne n’a pas été modifiée.',
  },
  'datatable.dismiss': { en: 'Dismiss', fr: 'Fermer' },
  /** The new row's invitation in a picked or a written column; `{label}` is its name, lowercased. */
  'datatable.addRow.pick': { en: 'Pick {label}…', fr: 'Choisir {label}…' },
  'datatable.addRow.write': { en: 'Write {label}…', fr: 'Rédiger {label}…' },
  /** The grid's link picker: `{table}` is the linked table as configured, `{field}` its display column. */
  'datatable.picker.search': { en: 'Search {table}', fr: 'Rechercher dans {table}' },
  'datatable.picker.searchBy': { en: 'Search by {field}', fr: 'Rechercher par {field}' },
  'datatable.picker.searchPeople': { en: 'Search people', fr: 'Rechercher des personnes' },
  'datatable.picker.searchByName': { en: 'Search by name', fr: 'Rechercher par nom' },
  'datatable.picker.linkedRecords': { en: 'Linked records', fr: 'Enregistrements liés' },
  'datatable.picker.people': { en: 'People', fr: 'Personnes' },
  /** `{label}` is the column's display name. */
  'datatable.takesNumber': { en: '{label} takes a number', fr: '{label} attend un nombre' },
  'datatable.takesYesNo': { en: '{label} takes yes or no', fr: '{label} attend oui ou non' },
  /** A cell editor's name; `{field}` is the column's display name. */
  'datatable.editField': { en: 'Edit {field}', fr: 'Modifier {field}' },
  'datatable.noOptions': {
    en: 'This field declares no options to choose from',
    fr: 'Ce champ ne propose aucune option',
  },
  // ---- A hosted form's server refusals, by the refusal's `error` slug ----
  'forms.limitReached': {
    en: 'This form has reached its submission limit',
    fr: 'Ce formulaire a atteint son nombre maximal de réponses.',
  },
  'forms.closed': {
    en: 'This form is no longer accepting submissions',
    fr: 'Ce formulaire n’accepte plus de réponses.',
  },
  'forms.rateLimited': {
    en: 'Too many submissions — try again shortly',
    fr: 'Trop d’envois. Réessayez dans quelques instants.',
  },
  /** A sending the instance answered busy; `{seconds}` is its `Retry-After`. */
  'forms.busy': {
    en: 'This app is busy right now. Try again in {seconds} s.',
    fr: 'Cette application est très demandée en ce moment. Réessayez dans {seconds} s.',
  },
  'forms.rejected': { en: 'This submission was rejected', fr: 'Cet envoi a été refusé.' },

  // ---- What a page drawn in another customer organisation sent (`auth.organizations`) ----
  /** `{organization}` is the name of the one its reader works in now. */
  'organization.changed': {
    en: 'You now work in {organization}. Nothing was saved from this page: open it again to continue there.',
    fr: 'Vous travaillez maintenant dans {organization}. Rien n’a été enregistré depuis cette page : rouvrez-la pour y continuer.',
  },
  /** The same, for a reader who works in none any more. */
  'organization.changed.none': {
    en: 'You work in no organisation at the moment. Nothing was saved from this page: choose one to continue.',
    fr: 'Vous ne travaillez dans aucune organisation pour le moment. Rien n’a été enregistré depuis cette page : choisissez-en une pour continuer.',
  },

  // ---- A hosted form's refusals of a ranking and a grid, its one-question
  // progress bar, its save-for-later refusal; an enrolment page's reason ----
  /** Above an enrolment form, for an account the app requires to enrol; `{app}` is its name. */
  'twoFactor.requiredNotice': {
    en: '{app} requires two-step verification for your account. Turn it on to continue.',
    fr: '{app} exige la vérification en deux étapes pour votre compte. Activez-la pour continuer.',
  },
  /** A required ranking left as it is, and a required grid with a statement unanswered. */
  'form.rankingUnset': {
    en: 'Put these in your order, or tick Keep this order.',
    fr: 'Classez ces choix dans votre ordre, ou cochez Garder cet ordre.',
  },
  'form.matrixUnanswered': { en: 'Answer every row.', fr: 'Répondez à chaque ligne.' },
  /** A one-question form's progress bar: its name, and its value in words. */
  'form.progress': { en: 'Progress', fr: 'Progression' },
  'form.questionOf': { en: 'Question {current} of {total}', fr: 'Question {current} sur {total}' },
  'form.saveForLaterEmailRequired': {
    en: 'Enter your email address.',
    fr: 'Saisissez votre adresse e-mail.',
  },

  // ---- The account forms: second step, a new key, a mailed link ----
  'auth.trustDevice': { en: 'Trust this device', fr: 'Faire confiance à cet appareil' },
  'auth.recoveryCode': { en: 'Recovery code', fr: 'Code de récupération' },
  'auth.keyName': { en: 'Name', fr: 'Nom' },
  'auth.resetSent': {
    en: 'Check your email — a reset link has been sent',
    fr: 'Vérifiez vos e-mails — un lien de réinitialisation vous a été envoyé',
  },
  // The three sentences an app with no mail server says in place of the ones that
  // promise an email: whom to ask, the same for every address.
  'auth.resetNotSent': {
    en: 'This app cannot send emails yet, so no link was sent. The person who runs it can set a new password.',
    fr: 'Cette application ne peut pas encore envoyer d’e-mails : aucun lien n’est parti. La personne qui la gère peut définir un nouveau mot de passe.',
  },
  'auth.magicLinkNotSent': {
    en: 'This app cannot send emails yet, so no link was sent. The person who runs it can help.',
    fr: 'Cette application ne peut pas encore envoyer d’e-mails : aucun lien n’est parti. La personne qui la gère peut aider.',
  },
  'auth.confirmationNotSent': {
    en: 'This app cannot send emails yet, so the link that finishes creating the account was not sent. The person who runs it can help.',
    fr: 'Cette application ne peut pas encore envoyer d’e-mails : le lien qui termine la création du compte n’est pas parti. La personne qui la gère peut aider.',
  },
  // A sign-up answered without a session: the same words for every address.
  'auth.checkEmail': {
    en: 'Check your email. We sent you a link to finish creating your account.',
    fr: 'Consultez vos e-mails : un lien pour terminer la création de votre compte vous a été envoyé.',
  },
  // Under the address of a claimed domain's sign-up, which asks her no password: `{domain}` is it.
  'auth.claimedDomainHint': {
    en: 'Addresses at {domain} choose their password from the link we email them.',
    fr: 'Les adresses {domain} choisissent leur mot de passe depuis le lien reçu par e-mail.',
  },
  'auth.magicLinkSent': {
    en: 'Check your email — a sign-in link has been sent',
    fr: 'Vérifiez vos e-mails — un lien de connexion vous a été envoyé',
  },
  // A sign-in page reached from a session the page refused (another browser, or ended).
  'auth.sessionEnded': {
    en: 'Your session ended — sign in to continue.',
    fr: 'Votre session a pris fin — connectez-vous pour continuer.',
  },
  // A magic-link sign-in page a refused link (expired, already used) came back to.
  'auth.linkExpired': {
    en: 'This sign-in link has expired or was already used. Ask for a new one below.',
    fr: 'Ce lien de connexion a expiré ou a déjà servi. Demandez-en un nouveau ci-dessous.',
  },
  'apiKeys.copyOnce': {
    en: 'Copy this key now — it will not be shown again.',
    fr: 'Copiez cette clé maintenant — elle ne sera plus affichée.',
  },
  'apiKeys.copiedConfirm': { en: 'I have copied this key', fr: 'J’ai copié cette clé' },

  // ---- The comment thread's own controls, and who is reading the page ----
  'comments.edit': { en: 'Edit', fr: 'Modifier' },
  'comments.delete': { en: 'Delete', fr: 'Supprimer' },
  'comments.editLabel': { en: 'Edit comment', fr: 'Modifier le commentaire' },
  'comments.save': { en: 'Save', fr: 'Enregistrer' },
  'comments.cancel': { en: 'Cancel', fr: 'Annuler' },
  'comments.confirm': { en: 'Confirm', fr: 'Confirmer' },
  'comments.deleteLabel': { en: 'Delete comment', fr: 'Supprimer le commentaire' },
  /** `{author}` is the comment's author, as the thread names them. */
  'comments.deleteQuestion': {
    en: 'Are you sure you want to delete this comment by {author}?',
    fr: 'Voulez-vous vraiment supprimer ce commentaire de {author} ?',
  },
  'comments.oneReply': { en: '1 reply', fr: '1 réponse' },
  'comments.replies': { en: '{count} replies', fr: '{count} réponses' },
  /** A record's comment count with no `format`: the page language's plural rule picks one. */
  'comments.countOne': { en: '{count} comment', fr: '{count} commentaire' },
  'comments.countOther': { en: '{count} comments', fr: '{count} commentaires' },
  'comments.anonymous': { en: 'Anonymous', fr: 'Anonyme' },
  /** The comment box's formatting toolbar, and its five buttons. */
  'comments.formatting': { en: 'Formatting', fr: 'Mise en forme' },
  'comments.bold': { en: 'Bold', fr: 'Gras' },
  'comments.italic': { en: 'Italic', fr: 'Italique' },
  'comments.link': { en: 'Link', fr: 'Lien' },
  'comments.bulletedList': { en: 'Bulleted list', fr: 'Liste à puces' },
  'comments.numberedList': { en: 'Numbered list', fr: 'Liste numérotée' },
  /** The comment box's file input, and what it says of a file over the storage limit. */
  'comments.attachFiles': { en: 'Attach files', fr: 'Joindre des fichiers' },
  'comments.fileTooLarge': {
    en: '{name} is larger than the {limit} limit',
    fr: '{name} dépasse la limite de {limit}',
  },
  /** A comment not published yet, marked in the thread for whoever may see it. */
  'comments.awaitingReview': { en: 'Awaiting review', fr: 'En attente de validation' },
  'comments.turnedDown': { en: 'Turned down', fr: 'Refusé' },
  /** The thread's link for a signed-out reader who may not post as a guest. */
  'comments.signInToComment': { en: 'Sign in to comment', fr: 'Connectez-vous pour commenter' },
  /** A guest's post the server did not take. */
  'comments.submitFailed': {
    en: 'Failed to submit comment',
    fr: 'Votre commentaire n’a pas pu être envoyé. Réessayez.',
  },
  /** A guest's comment the server keeps for review before it is listed. */
  'comments.pendingReview': {
    en: 'Thanks! Your comment will appear once it has been reviewed.',
    fr: 'Merci ! Votre commentaire apparaîtra après modération.',
  },
  /** The guest form's labels, the empty thread with no `emptyText` and the thread's accessible name. */
  'comments.guestName': { en: 'Name', fr: 'Nom' },
  'comments.guestEmail': { en: 'Email', fr: 'E-mail' },
  'comments.guestComment': { en: 'Comment', fr: 'Commentaire' },
  'comments.noComments': { en: 'No comments yet', fr: 'Aucun commentaire pour le moment' },
  'comments.sectionLabel': { en: 'Comments', fr: 'Commentaires' },
  'presence.label': { en: 'Users viewing this page', fr: 'Personnes consultant cette page' },

  // ---- The rich-text toolbar, its link prompt and its slash menu ----
  'richText.toolbar': { en: 'Formatting', fr: 'Mise en forme' },
  'richText.bold': { en: 'Bold', fr: 'Gras' },
  'richText.italic': { en: 'Italic', fr: 'Italique' },
  'richText.strike': { en: 'Strikethrough', fr: 'Barré' },
  'richText.heading': { en: 'Heading', fr: 'Titre' },
  'richText.bulletList': { en: 'Bullet list', fr: 'Liste à puces' },
  'richText.orderedList': { en: 'Ordered list', fr: 'Liste numérotée' },
  'richText.codeBlock': { en: 'Code block', fr: 'Bloc de code' },
  'richText.blockquote': { en: 'Blockquote', fr: 'Citation' },
  'richText.link': { en: 'Link', fr: 'Lien' },
  'richText.image': { en: 'Insert image', fr: 'Insérer une image' },
  'richText.table': { en: 'Insert table', fr: 'Insérer un tableau' },
  'richText.rule': { en: 'Horizontal rule', fr: 'Ligne horizontale' },
  'richText.linkPrompt': { en: 'URL', fr: 'Adresse du lien' },
  'richText.noMatches': { en: 'No matches', fr: 'Aucun résultat' },
  /** The slash menu's own entries; its other entries are named as the toolbar names them. */
  'richText.slash.image': { en: 'Image', fr: 'Image' },
  'richText.slash.table': { en: 'Table', fr: 'Tableau' },
  /** `{max}` is the field's `maxLength`. */
  'richText.overLimit': {
    en: 'Content exceeds maximum of {max} characters',
    fr: 'Le contenu dépasse la limite de {max} caractères',
  },

  // ---- A chart's folded remainder, when the author named none ----
  'chart.other': { en: 'Other', fr: 'Autres' },

  // ---- The line a dialog or a drawer serves before it mounts ----
  'overlay.loading': { en: 'Loading...', fr: 'Chargement…' },

  // ---- A code block's copy button and its confirmation, when the author names neither ----
  'code.copy': { en: 'Copy', fr: 'Copier' },
  'code.copied': { en: 'Copied', fr: 'Copié' },

  // ---- The docs layout: its sidebar search field, its outline and its pager ----
  'docs.search': { en: 'Search the docs', fr: 'Rechercher' },
  'docs.outline': { en: 'Table of contents', fr: 'Table des matières' },
  /** The pager's links under an article; the arrows are drawn beside these words. */
  'docs.pager.previous': { en: 'Previous', fr: 'Précédent' },
  'docs.pager.next': { en: 'Next', fr: 'Suivant' },
  // ---- The close button of a toast that stays until it is dismissed ----
  'toast.dismiss': { en: 'Dismiss', fr: 'Fermer' },

  // ---- The notification bell whose author wrote no words ----
  'bell.label': { en: 'Notifications', fr: 'Notifications' },
  'bell.empty': { en: 'No notifications', fr: 'Aucune notification' },
  'bell.markAllRead': { en: 'Mark all read', fr: 'Tout marquer comme lu' },
  // ---- The docs layout's phone button that opens the sections, and the drawer it opens ----
  'docs.menu': { en: 'Menu', fr: 'Menu' },
}
