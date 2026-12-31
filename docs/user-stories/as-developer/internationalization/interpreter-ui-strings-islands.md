# Internationalization — The Filter Bar's Vocabulary, the Data Components' States and the Controls That Carry Their Own Words

> **Feature Area**: Internationalization - Localizing the strings the interpreter renders itself (not app content)
> **Parent story**: [Interpreter UI strings](./interpreter-ui-strings.md) (`US-I18N-INTERPRETER-UI-STRINGS`), whose acceptance table is full; this sub-story continues its spec family from `APP-I18N-UI-STRINGS-048`
> **Schema**: `src/domain/models/app/languages/interpreter-ui-strings.ts` (the built-in catalogue this story extends; no AppSchema change)
> **E2E Specs**: `specs/internationalization/interpreter-ui-strings-islands.spec.ts`

---

## Overview

This story covers the engine's own words in these places, beyond the ones the [parent story](./interpreter-ui-strings.md) covers:

- **The filter bar's condition builder and chips.** Every operator (`is`, `contains`, `is greater than`, `is on or after`, `is between`…), the two ends of a range (`From`, `To`), the builder's `Apply` button, the name of its value control (`Client value`), and the `and` joining a range on its chip.
- **The notice a data component draws when it cannot show its records.** A failed read (`Failed to load KPI records: …`, `Refresh the page to try again.`) and a missing binding (`KPI is missing a dataSource.table binding.`, `Add it to this component in your app config, then redeploy.`) on the KPI, chart, calendar, gallery, kanban board, timeline, list and record field.
- **The empty state a data component draws when it has no record and the author wrote no message**: the gallery (`No records yet.` and its guidance line), the timeline and the chart.
- **The controls that carry their own words**: the tree (its filter box, loading, failed read and empty state, and its default name `Tree`), the signature pad (its well, its buttons, the pending and failed signing, and the reading of a signed field), the file upload (the drop zone's invitation, limits and refusal, and the button an upload with no label draws), the toast a button field's automation run ends with, the matrix and the graph (a refused or partial read, and nothing to draw), and the `ai-chat` panel, whose words resolve through the same catalogue, so an author can rename one.
- **The operator console's conversation list**: its loading, failed read, retry and empty state, in the language the operator saved on her profile.
- **More controls**: the passkey and SSO sign-in forms, a hosted form's drop zone, user picker and sticky save bar, a delete that asks first and the record it leaves deleted, an attachment already uploaded, the map's empty list, missing tiles and zoom buttons, a kanban column with no card, the ⌘K palette (its name, search fields, quick-action group, dark-mode toggle and its toast, and the authored palette's empty result), the date and period pickers with no label, a typed confirmation's field, the two panels of a `resizable`, the record picker's search, a searchable select with no label, the name a chart with no title is read by, and, in the console, the API-key manager and the conversation page's search box, new-conversation button and composer.

- **The pickers, the grid, the import, the account forms and the comments**: the pickers' shared words (searching, nothing matched, load more, the count of linked records) and the searchable select's empty result; the grid's live-updates notice, its fill handle, a refused fill and its dismiss button, the name of a cell editor, and the notice of an edit another writer overwrote; the CSV import from its drop zone to its result; a refusal the server sends a hosted form; the account forms' « trust this device », second-step code, new API key and « check your email »; the comment thread's own controls and the name of who is reading the page; the rich-text toolbar; the dictation button and its two refusals; and the remainder a chart folds its smallest categories into.
  The rule: **a French page shows no English engine string.** Every one of these words joins the interpreter catalogue and resolves like the rest of it — the page language picks the built-in wording, English by default and French built in, and an author renames any entry under `languages.translations[<lang>]['sovrium.<key>']`.

**The misconfiguration notices are translated too.** An author may well read a French page in French, and a reader of an unfinished page meets the notice as well. The setting they name (`dataSource.table`, `kanbanGroupBy.field`, `startField`…) stays verbatim, drawn as code, because it is a configuration path rather than a word. The operator console follows the same rule: its conversation list reads in the language the operator saved on her profile.

**What the specs do not cover, and why.** A missing-binding notice is specced only where a configuration that `sovrium validate` accepts actually draws it. A chart declaring no `dataSource` does not reach its notice: the island stops before it, so that notice is translated in the catalogue but has no criterion here. The chart's missing-axes notice is drawn only once records exist, and is likewise left to the catalogue.

Among the controls, these are translated in the catalogue and have no criterion here. A sidebar entry whose children are fetched says `Aucun élément.` when the fetch returns no row; reaching that state needs a sidebar fetching from a system endpoint, so it is translated in the catalogue and left to the sidebar's own specs. A button field drawn in a record drawer opened stacked over another (the « Linked from » drawer) uses the same outcome toast as the grid's, already held French by APP-I18N-UI-STRINGS-060; the stacked case is not fixtured again here. Of the passkey form's three outcomes, the specs reach the browser that cannot use passkeys, which is decided before any network call; the added and failed ceremonies need a virtual authenticator and are translated in the catalogue. The console's agent filter (`Tous les agents`) is drawn only when one page lists several agents, which no console page does, so it too is left to the catalogue.

Of the matrix and the graph, the specs reach the refused read (a signed-out visitor, to whom the admin graph answers 404) and the empty one (axes admitting only forms, on a studio that declares none); the partial read (`Some sources could not be read: …`) needs a ledger dropped under the server, so it is translated in the catalogue and left to the matrix's own specs. Of a button field's four outcomes, the specs reach the completed run and the unavailable one; the unfinished and the unreachable runs differ from them only by status, and are translated in the catalogue. The signature pad's signing is failed at the image upload, which is the first write it makes.

A multi-select whose options resolve to none draws « Ce champ ne propose aucune option » in its grid editor, but a `multi-select` field must declare at least one option, so no configuration `sovrium validate` accepts reaches that state. The rich-text slash menu's empty result and its link prompt, the pickers' « Afficher plus » and « {linked} sur {max} liés », the user picker's empty and failed states, the import's other result lines and the « Ignorer » of a column mapped to nothing, the other refusals a hosted form may receive (not yet open, closed, too many submissions, refused), the magic-link « check your email », and the comment thread's reply count and « Anonyme » are translated in the catalogue and held by the surfaces' own specs. A server message is translated on the page that shows it, never on the wire: a program posting to the API reads the same English `message` and the same machine `error` slug in every language, because a client may already branch on either.

The grid's new row invites a picked column in French and refuses an empty required column with the form's own sentence; the grid's link and person pickers name their search in French, the link picker still naming the linked table as the author called it; the standalone picker offers the rest of a paged list and counts what it shows in French; and the rich-text slash menu offers its blocks in French and matches what it shows, so `/tit` finds « Titre » on a French page. The shared refusal of a value a column cannot hold (« {label} attend un nombre ») is read only beside the fill handle: the record form shows the server's answer instead, the paste import flags the refused cell without a sentence, and the new row's number control cannot hold a non-number, so the other callers take the page language's words without a spec to hold them. The chat addresses its reader as « vous », as every other surface does.

### Catalogue — the wording

English is the literal the engine shipped; the specs assert rendered strings, so a key rename never breaks them.

| Key                                           | English                                                     | French                                                                             |
| --------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `filterBar.operator.eq` / `.neq`              | is / is not                                                 | est / n’est pas                                                                    |
| `filterBar.operator.contains` / `.startsWith` | contains / starts with                                      | contient / commence par                                                            |
| `filterBar.operator.in` / `.between`          | is any of / is between                                      | est l’un de / est entre                                                            |
| `filterBar.operator.number.gt` … `.lte`       | is greater than / is less than / is at least / is at most   | est supérieur à / est inférieur à / est au moins / est au plus                     |
| `filterBar.operator.date.gt` … `.lte`         | is after / is before / is on or after / is on or before     | est après le / est avant le / est à partir du / est jusqu’au                       |
| `filterBar.range`                             | {from} and {to}                                             | {from} et {to}                                                                     |
| `filterBar.from` / `filterBar.to`             | From / To                                                   | De / À                                                                             |
| `filterBar.apply`                             | Apply                                                       | Appliquer                                                                          |
| `filterBar.value`                             | {field} value                                               | Valeur de {field}                                                                  |
| `organizations.records.organization` / `.all` | Organisation / All organisations                            | Organisation / Toutes les organisations                                            |
| `organizations.records.nameErased` / `.find`  | Name erased / Find an organisation                          | Nom effacé / Trouver une organisation                                              |
| `organizations.ownerWithoutAccount`           | This address has no account in the app                      | Cette adresse n’a pas de compte dans l’app                                         |
| `component.refreshToRetry`                    | Refresh the page to try again.                              | Actualisez la page pour réessayer.                                                 |
| `component.configHint`                        | Add it to this component in your app config, then redeploy. | Ajoutez-la à ce composant dans la configuration de l’application, puis redéployez. |
| `kpi.loadFailed`                              | Failed to load KPI records: {error}                         | Impossible de charger les données de l’indicateur : {error}                        |
| `chart.loadFailed`                            | Couldn’t load the chart.                                    | Impossible de charger le graphique.                                                |
| `calendar.loadFailed`                         | Failed to load calendar records: {error}                    | Impossible de charger les données du calendrier : {error}                          |
| `gallery.loadFailed`                          | Failed to load gallery records: {error}                     | Impossible de charger les données de la galerie : {error}                          |
| `kanban.loadFailed`                           | Failed to load kanban records: {error}                      | Impossible de charger les données du tableau kanban : {error}                      |
| `timeline.loadFailed`                         | Failed to load timeline records: {error}                    | Impossible de charger les données de la chronologie : {error}                      |
| `field.loadFailed`                            | Failed to load field                                        | Impossible de charger le champ                                                     |
| `kpi.missingTable`                            | KPI is missing a dataSource.table binding.                  | Il manque la liaison dataSource.table à cet indicateur.                            |
| `chart.missingTable`                          | Chart is missing a dataSource.table binding.                | Il manque la liaison dataSource.table à ce graphique.                              |
| `chart.missingAxes`                           | Chart is missing xAxis or yAxis configuration.              | Il manque la configuration xAxis ou yAxis à ce graphique.                          |
| `calendar.missingDateField`                   | Calendar is missing required {setting} configuration.       | Il manque la configuration requise {setting} à ce calendrier.                      |
| `gallery.missingTable`                        | Gallery is missing required {setting} configuration.        | Il manque la configuration requise {setting} à cette galerie.                      |
| `kanban.missingGroupBy`                       | Kanban board is missing required {setting} configuration.   | Il manque la configuration requise {setting} à ce tableau kanban.                  |
| `timeline.missingTable`                       | data-timeline is missing a dataSource.table binding.        | Il manque la liaison dataSource.table à cette chronologie.                         |
| `timeline.missingStartField`                  | data-timeline is missing a required {setting} binding.      | Il manque la liaison requise {setting} à cette chronologie.                        |
| `list.missing`                                | List is missing required {setting} configuration.           | Il manque la configuration requise {setting} à cette liste.                        |
| `field.missingSource`                         | Record field is missing required dataSource configuration.  | Il manque la configuration requise dataSource à ce champ.                          |

| `gallery.empty` / `.emptyHint` | No records yet. / Records added to this table will appear here. | Aucun enregistrement pour l’instant. / Les enregistrements ajoutés à cette table s’afficheront ici. |
| `timeline.empty` / `.emptyHint` | No records on the timeline yet. / Records with a value in the configured date field will appear here. | Aucun enregistrement sur la frise pour l’instant. / Les enregistrements ayant une valeur dans le champ de date configuré s’afficheront ici. |
| `chart.empty` / `.emptyHint` | No data to chart yet. / Records matching this chart's data source will appear here. | Aucune donnée à afficher pour l’instant. / Les enregistrements correspondant à la source de données de ce graphique s’afficheront ici. |
| `tree.label` | Tree | Arborescence |
| `tree.filter` / `tree.filterLabel` | Filter / Filter {label} | Filtrer / Filtrer {label} |
| `tree.loading` / `tree.empty` | Loading… / Nothing here yet. | Chargement… / Rien à afficher pour l’instant. |
| `tree.loadFailed` | {label} could not be loaded. Refresh to try again. | Impossible de charger {label}. Actualisez la page pour réessayer. |
| `signaturePad.well` | Signing well: draw your signature | Zone de signature : dessine ta signature |
| `signaturePad.clear` / `.sign` / `.signing` | Clear / Sign / Signing… | Effacer / Signer / Signature en cours… |
| `signaturePad.typeInstead` / `.drawInstead` | Type your name instead / Draw instead | Saisir mon nom plutôt / Dessiner plutôt |
| `signaturePad.fullName` | Full name | Nom complet |
| `signaturePad.saveFailed` | The signature could not be saved. Check the connection and sign again. | La signature n’a pas pu être enregistrée. Vérifie la connexion et signe à nouveau. |
| `signaturePad.signedBy` | Signed by {name} on {date} | Signé par {name} le {date} |
| `fileUpload.dropPrompt` / `.browse` | Drop files here / Browse files | Déposez des fichiers ici / Parcourir les fichiers |
| `fileUpload.button` | Upload file | Envoyer un fichier |
| `fileUpload.maxFiles` / `.maxOneFile` | up to {count} files / up to 1 file | jusqu’à {count} fichiers / jusqu’à 1 fichier |
| `fileUpload.sizeEach` | {size} each | {size} chacun |
| `fileUpload.tooMany` | Too many files (max {count}) | Trop de fichiers (maximum {count}) |
| `action.completed` / `.unavailable` | Action completed. / This action is not available on this record. | Action terminée. / Cette action n’est pas disponible sur cet enregistrement. |
| `action.unfinished` / `.unreachable` | The action ran but did not complete. / The action could not be run. Try again. | L’action a été lancée mais ne s’est pas terminée. / L’action n’a pas pu être exécutée. Réessayez. |
| `matrix.unavailable` / `graph.unavailable` | This grid could not be read. / This map could not be read. | Impossible de lire cette grille. / Impossible de lire cette carte. |
| `matrix.degraded` / `graph.degraded` | Some sources could not be read: {sources} | Certaines sources n’ont pas pu être lues : {sources} |
| `matrix.empty` / `graph.empty` | Nothing to show. | Rien à afficher. |
| `aiChat.*` | the panel's words, unchanged | the panel's French, unchanged |
| `agentConversations.loading` | Loading conversations | Chargement des conversations |
| `agentConversations.loadFailed` / `.loadFailedBody` | Couldn’t load conversations / The list could not be loaded. Try again. | Impossible de charger les conversations / La liste n’a pas pu être chargée. Réessayez. |
| `agentConversations.loadFailedLabel` / `.retry` | Couldn’t load / Retry | Échec du chargement / Réessayer |
| `agentConversations.empty` / `.emptyBody` | No conversations yet / Conversations appear here once a user talks to this agent. | Aucune conversation pour l’instant / Les conversations apparaissent ici dès qu’un utilisateur parle à cet agent. |
| `passkey.unsupported` | This browser cannot use passkeys. | Ce navigateur ne prend pas en charge les clés d’accès. |
| `passkey.added` / `.addFailed` / `.signInFailed` | Passkey added / The passkey was not added. Please try again. / Sign in with a passkey failed. Please try again. | Clé d’accès ajoutée / La clé d’accès n’a pas été ajoutée. Veuillez réessayer. / La connexion avec une clé d’accès a échoué. Veuillez réessayer. |
| `sso.workEmail` / `sso.continue` | Work email / Continue | E-mail professionnel / Continuer |
| `sso.noProvider` / `sso.enterWorkEmail` | No sign-in provider is set up for {domain}. / Enter your work email address. | Aucun fournisseur de connexion n’est configuré pour {domain}. / Saisissez votre adresse e-mail professionnelle. |
| `form.dropFiles` / `form.selectUser` | Drop files here or click to browse / Select a user... | Déposez des fichiers ici ou cliquez pour parcourir / Choisissez un utilisateur… |
| `form.noUnsavedChanges` / `.unsavedChange(s)` / `.discard` | No unsaved changes / {count} unsaved change(s) / Discard | Aucune modification non enregistrée / {count} modification(s) non enregistrée(s) / Annuler les modifications |
| `form.confirmPrompt` / `.confirmNamed` / `.cancel` | Are you sure? / Confirm {label} / Cancel | Voulez-vous vraiment continuer ? / Confirmer : {label} / Annuler |
| `form.recordDeleted` / `.uploading` / `.uploadComplete` | This record has been deleted. / Uploading… / Upload complete | Cet enregistrement a été supprimé. / Envoi en cours… / Envoi terminé |
| `map.empty` / `.noTiles` / `.zoomIn` / `.zoomOut` | No locations to show. / No map tiles configured / Zoom in / Zoom out | Aucun lieu à afficher. / Aucun fond de carte configuré / Zoom avant / Zoom arrière |
| `kanban.empty` | No records | Aucun enregistrement |
| `commandPalette.title` / `.searchPlaceholder` / `.quickActions` | Command palette / Search… / Quick actions | Palette de commandes / Rechercher… / Actions rapides |
| `commandPalette.toggleDarkMode` / `.darkModeOn` | Toggle dark mode / Dark mode enabled | Basculer le mode sombre / Mode sombre activé |
| `commandPalette.commandPlaceholder` / `.empty` | Type a command or search… / No results found. | Saisissez une commande ou recherchez… / Aucun résultat. |
| `datePicker.pick` / `.choose` | Pick a date / Choose date | Choisir une date / Choisir la date |
| `dateRangePicker.pick` / `.choose` | Pick a period / Choose a period | Choisir une période / Choisir la période |
| `dialog.typeToConfirm` | To confirm, type “{text}” | Pour confirmer, saisissez « {text} » |
| `splitPane.label` / `.resize` | Split pane / Resize panels | Panneaux / Redimensionner les panneaux |
| `recordPicker.search` / `select.open` / `select.placeholder` | Search records / Open options / Select... | Rechercher des enregistrements / Ouvrir les options / Choisir… |
| `sidebar.empty` | No items. | Aucun élément. |
| `chartName.bar` / `chartName.pie` | Bar chart / Pie chart | Graphique en barres / Graphique en secteurs |
| `apiKeys.empty` / `.create` / `.createTitle` / `.generate` | You have no API keys yet. / Create key / Create an API key / Generate key | Vous n’avez encore aucune clé d’API. / Créer une clé / Créer une clé d’API / Générer la clé |
| `agentConversations.search` / `.newConversation` / `.message` | Search conversations… / New conversation / Message the agent… | Rechercher des conversations… / Nouvelle conversation / Écrire à l’agent… |
| `picker.searching` / `picker.noMatchingRecords` / `picker.loadFailed` | Searching… / No matching records / Could not load records | Recherche… / Aucun enregistrement correspondant / Impossible de charger les enregistrements |
| `picker.unconfigured` / `picker.loadMore` / `picker.linkCount` | This field declares no related table / Load more / {linked} of {max} linked | Ce champ ne déclare aucune table liée / Afficher plus / {linked} sur {max} liés |
| `picker.noMatchingPeople` / `picker.directoryFailed` | No matching people / Could not load the directory | Aucune personne correspondante / Impossible de charger l’annuaire |
| `select.noResults` | No results | Aucun résultat |
| `datatable.liveDisconnected` | Live updates are disconnected — reconnecting. This view may not show the latest changes. | Les mises à jour en direct sont interrompues — reconnexion en cours. Cette vue peut ne pas afficher les dernières modifications. |
| `datatable.fillHandle` / `datatable.fillRefused` / `datatable.dismiss` | Drag to fill / {reason} — that column was left unchanged. / Dismiss | Faire glisser pour remplir / {reason} — cette colonne n’a pas été modifiée. / Fermer |
| `datatable.takesNumber` / `datatable.takesYesNo` | {label} takes a number / {label} takes yes or no | {label} attend un nombre / {label} attend oui ou non |
| `datatable.editField` / `datatable.noOptions` | Edit {field} / This field declares no options to choose from | Modifier {field} / Ce champ ne propose aucune option |
| `datatable.conflict` / `.conflictFields` | Your pending change to field {fields} was overwritten by {writer}. The latest server value is now shown. / … to fields {fields} … | Votre modification en attente du champ {fields} a été écrasée par {writer}. La dernière valeur du serveur est maintenant affichée. / … des champs {fields} … |
| `datatable.anotherUser` / `datatable.dismissConflict` | another user / Dismiss conflict notification | un autre utilisateur / Fermer la notification de conflit |
| `csvImport.*` | the dialog's words, in `interpreter-ui-strings-csv-import.ts` | the same file's French |
| `forms.limitReached` / `forms.closed` / `forms.notYetOpen` | This form has reached its submission limit / This form is no longer accepting submissions / This form is not accepting submissions yet | Ce formulaire a atteint son nombre maximal de réponses. / Ce formulaire n’accepte plus de réponses. / Ce formulaire n’accepte pas encore de réponses. |
| `forms.rateLimited` / `forms.rejected` | Too many submissions — try again shortly / This submission was rejected | Trop d’envois — réessayez dans quelques instants. / Cet envoi a été refusé. |
| `auth.trustDevice` / `auth.recoveryCode` / `auth.keyName` | Trust this device / Recovery code / Name | Faire confiance à cet appareil / Code de récupération / Nom |
| `auth.resetSent` / `auth.magicLinkSent` | Check your email — a reset link has been sent / Check your email — a sign-in link has been sent | Vérifiez vos e-mails — un lien de réinitialisation vous a été envoyé / Vérifiez vos e-mails — un lien de connexion vous a été envoyé |
| `apiKeys.copyOnce` / `apiKeys.copied` | Copy this key now — it will not be shown again. / I have copied this key | Copiez cette clé maintenant — elle ne sera plus affichée. / J’ai copié cette clé |
| `comments.edit` / `comments.delete` / `comments.editLabel` | Edit / Delete / Edit comment | Modifier / Supprimer / Modifier le commentaire |
| `comments.save` / `comments.cancel` / `comments.confirm` | Save / Cancel / Confirm | Enregistrer / Annuler / Confirmer |
| `comments.deleteLabel` / `comments.deleteQuestion` | Delete comment / Are you sure you want to delete this comment by {author}? | Supprimer le commentaire / Voulez-vous vraiment supprimer ce commentaire de {author} ? |
| `comments.oneReply` / `comments.replies` / `comments.anonymous` | 1 reply / {count} replies / Anonymous | 1 réponse / {count} réponses / Anonyme |
| `presence.label` | Users viewing this page | Personnes consultant cette page |
| `richText.bold` / `.italic` / `.strike` / `.heading` | Bold / Italic / Strikethrough / Heading | Gras / Italique / Barré / Titre |
| `richText.bulletList` / `.orderedList` / `.codeBlock` / `.blockquote` | Bullet list / Ordered list / Code block / Blockquote | Liste à puces / Liste numérotée / Bloc de code / Citation |
| `richText.link` / `.image` / `.table` / `.rule` | Link / Insert image / Insert table / Horizontal rule | Lien / Insérer une image / Insérer un tableau / Ligne horizontale |
| `richText.linkPrompt` / `richText.noMatches` | URL / No matches | Adresse du lien / Aucun résultat |
| `voice.holdToTalk` | Hold to talk | Maintenir pour parler |
| `voice.unsupported` / `voice.refused` | This browser cannot record from a microphone. / Microphone access was refused. | Ce navigateur ne peut pas enregistrer depuis un micro. / L’accès au micro a été refusé. |
| `chart.other` | Other | Autres |
| `datatable.addRow.pick` / `datatable.addRow.write` | Pick {label}… / Write {label}… | Choisir {label}… / Rédiger {label}… |
| `form.requiredNamed` (reused by the grid's new row) | {label} is required | Le champ {label} est obligatoire |
| `datatable.picker.search` / `datatable.picker.searchBy` | Search {table} / Search by {field} | Rechercher dans {table} / Rechercher par {field} |
| `datatable.picker.searchPeople` / `datatable.picker.searchByName` | Search people / Search by name | Rechercher des personnes / Rechercher par nom |
| `datatable.picker.linkedRecords` / `datatable.picker.people` | Linked records / People | Enregistrements liés / Personnes |
| `picker.loadMoreCount` / `picker.candidateCount` | Load {count} more / {shown} of {total} | Afficher {count} de plus / {shown} sur {total} |
| `richText.slash.image` / `richText.slash.table` (the other slash entries reuse the toolbar's names) | Image / Table | Image / Tableau |
| `richText.overLimit` | Content exceeds maximum of {max} characters | Le contenu dépasse la limite de {max} caractères |
| `aiChat.placeholder` / `aiChat.awaitingApproval` | Ask a question… / Waiting for your approval | Posez une question… / En attente de votre accord |
| `aiChat.closed` / `aiChat.question.closed` | No longer waiting for a decision. Ask again if you still need it. / This question is closed. Ask again if you still need it. | Plus en attente de décision. Redemandez si vous en avez encore besoin. / Cette question est close. Redemandez si vous en avez encore besoin. |
| `aiChat.composer.voiceError` / `aiChat.notConfigured` | The recording could not be transcribed. Try again. / AI chat is not configured here. Set AI_PROVIDER, and AI_API_KEY for a hosted provider, to turn it on. | L’enregistrement n’a pas pu être transcrit. Réessayez. / Le chat IA n’est pas configuré ici. Définissez AI_PROVIDER, et AI_API_KEY pour un fournisseur hébergé, pour l’activer. |

`{error}` is the message the failed read returned, kept verbatim; only the sentence around it is translated. `{setting}` is the configuration path, drawn as code. `{label}` is the tree's accessible name, lowercased in its filter's name and inside its failed-read sentence; `{date}` is the signing day, already written in the page's language; `{sources}` names the sources a partial read could not reach.

---

## US-I18N-INTERPRETER-UI-STRINGS-ISLANDS: The filter bar, the data components' states and the controls that carry their own words follow the page language

**As a** developer building an app in French,
**I want to** have the filter bar's operators and controls, the notice a data component draws when its read fails, its binding is missing or it has nothing to show, and the words the tree, the signature pad, the file upload, a button field, the matrix, the graph and the chat draw themselves, read in the page's language,
**so that** a French reader never meets an English engine word on a page I built in French.

### Configuration

```yaml
# A French app: the filter bar's builder and chips read French, and an author
# renames the builder's Add a condition button under the engine's prefix.
name: atelier-lumen
languages:
  default: fr
  supported:
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    fr:
      sovrium.filterBar.addCondition: Nouvelle condition
tables:
  - id: 1
    name: factures
    permissions:
      read: all
    fields:
      - { id: 1, name: client, type: single-line-text }
      - { id: 2, name: montant, type: integer }
pages:
  - name: factures
    path: /factures
    components:
      - type: filter-bar
        publishes: { bindTo: factures }
        fields:
          - { name: client, label: Client, kind: text }
          - { name: montant, label: Montant, kind: number }
      - type: table
        dataSource: { table: factures, bindTo: factures, sharedFilter: {} }
        columns:
          - { field: client, label: Client }
          - { field: montant, label: Montant }
      - type: kpi
        label: Factures
        dataSource: { table: factures }
        kpiAggregate: { function: count }
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                                                          | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-I18N-UI-STRINGS-048           | On a French page, the filter bar's text operators read « est », « n’est pas », « contient » and « commence par », its value control is named « Valeur de {field} », its « Add a condition » reads « Ajouter une condition », and a chip shows the operator in French                                                                               | ✅     |
| APP-I18N-UI-STRINGS-049           | On a French page, a number field's comparisons read « est supérieur à », « est inférieur à », « est au moins », « est au plus » and « est entre », the two ends of a range are named « De » and « À », and a range chip reads « est entre 100 et 500 »                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-050           | On a French page, a date field's comparisons read « est après le », « est avant le », « est à partir du » and « est jusqu’au », and a select field offers « est l’un de »                                                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-051           | On a French page, a KPI whose read fails keeps its label and says « Impossible de charger les données de l’indicateur : » followed by the returned error, then « Actualisez la page pour réessayer. »                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-052           | On a French page, a chart, a kanban board, a timeline and a calendar whose read fails each name their own failure in French and ask for a refresh in French                                                                                                                                                                                        | ✅     |
| APP-I18N-UI-STRINGS-053           | On a French page, a KPI with no table, a kanban board with no grouping and a timeline with no start field say in French which binding is missing, the setting drawn as code, and how to add it                                                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-054           | An author renames the filter bar's « Add a condition » by writing `sovrium.filterBar.addCondition`, and the renamed button still adds a row; an app that still renames the former commit under `sovrium.filterBar.apply` boots and shows that word nowhere                                                                                         | ✅     |
| APP-I18N-UI-STRINGS-055           | On an English page, the filter bar's operators, range ends, commit and value control, a failed KPI and a missing binding keep their English words exactly                                                                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-056           | On a French page, an empty gallery, timeline and chart with no authored message say so in French, each with its guidance line                                                                                                                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-057           | On a French page, a tree with no name of its own is named « Arborescence »: its filter box is named « Filtrer arborescence » and reads « Filtrer », and its loading, failed read (the name lower-cased inside the sentence) and empty state read French                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-058           | On a French page, the signature pad's well, its Clear, Sign and typed-name controls, its pending and failed signing, and the reading of a signed field (« Signé par … le … ») read French                                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-059           | On a French page, a drop zone's invitation, its limits (« jusqu’à 3 fichiers », « jusqu’à 1 fichier », « … chacun ») and its refusal of too many files, and the button of an upload with no label, read French                                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-060           | On a French page, the toast a button field's automation run ends with reads French, for a completed run and for an action unavailable on the record                                                                                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-061           | On a French page, a matrix and a graph whose read is refused say in French that they could not be read, and say « Rien à afficher. » when there is nothing to draw                                                                                                                                                                                 | ✅     |
| APP-I18N-UI-STRINGS-062           | A French chat shows the built-in « Posez une question… » in its message box, and an author renames it by writing `sovrium.aiChat.placeholder`                                                                                                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-063           | In the console, an operator who saved French on her profile reads the conversation list's loading, failed read, retry and empty state in French                                                                                                                                                                                                    | ✅     |
| APP-I18N-UI-STRINGS-064           | On an English page, the empty states, the tree, the signature pad, the drop zone, a button field's run and the refused matrix and graph keep their English words exactly                                                                                                                                                                           | ✅     |
| APP-I18N-UI-STRINGS-065           | On a French page, a passkey form in a browser that cannot use passkeys says so in French, and the SSO form's work-email field, its « Continuer » button and its refusal of an address no provider owns read French                                                                                                                                 | ✅     |
| APP-I18N-UI-STRINGS-066           | On a French hosted form, the drop zone's invitation, the user picker's prompt, the sticky save bar's count of unsaved changes and its « Annuler les modifications » button read French                                                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-067           | On a French page, a delete that asks first reads « Voulez-vous vraiment continuer ? », « Confirmer : … » and « Annuler », the deleted record reads « Cet enregistrement a été supprimé. », and an attachment already uploaded reads « Envoi terminé »                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-068           | On a French page, a map with no place to show says « Aucun lieu à afficher. » and « Aucun fond de carte configuré », its zoom buttons are named « Zoom avant » and « Zoom arrière », and a kanban column with no card reads « Aucun enregistrement »                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-069           | On a French page, the ⌘K palette is named « Palette de commandes », its search field invites « Rechercher… », its own actions are grouped under « Actions rapides » and switching to dark mode toasts « Mode sombre activé »; an authored palette invites « Saisissez une commande ou recherchez… » and says « Aucun résultat. »                   | ✅     |
| APP-I18N-UI-STRINGS-070           | On a French page, a date picker and a period picker with no label read « Choisir une date » and « Choisir une période », and their open panels are named « Choisir la date » and « Choisir la période »                                                                                                                                            | ✅     |
| APP-I18N-UI-STRINGS-071           | On a French page, a typed confirmation's field is named « Pour confirmer, saisissez « … » », two panels and their handle are named « Panneaux » and « Redimensionner les panneaux », a record picker searches « Rechercher des enregistrements », and a searchable select with no label opens with « Ouvrir les options » and prompts « Choisir… » | ✅     |
| APP-I18N-UI-STRINGS-072           | On a French page, a bar chart and a pie chart with no title are read as « Graphique en barres » and « Graphique en secteurs »                                                                                                                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-073           | In the console, an operator who saved French on her profile reads the API-key manager's empty state, its « Créer une clé » button and its create dialog in French                                                                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-074           | In the console, an operator who saved French on her profile reads the conversation page's search box in French, the page offers no composer, and the Welcome page's chat speaks « tu » (« En attente de ton accord »), never the engine's « vous »                                                                                                 | ✅     |
| APP-I18N-UI-STRINGS-075           | On an English page, the passkey and SSO forms, the hosted form, the delete prompt, the map, the empty column, the palette, the pickers, the two panels, the searchable select and an untitled chart keep their English words exactly                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-076           | On a French page, a record picker searching says « Recherche… », a search that matched nothing says « Aucun enregistrement correspondant », and a searchable select with no match says « Aucun résultat »                                                                                                                                          | ✅     |
| APP-I18N-UI-STRINGS-077           | On a French page, a grid that cannot follow live changes says so in French, its fill handle invites « Faire glisser pour remplir », a refused fill names the column and what it takes in French with a « Fermer » button, and a cell editor is named « Modifier … »                                                                                | ✅     |
| APP-I18N-UI-STRINGS-079           | On a French page, the CSV import reads French from its title and drop zone, through its column mapping and its question about duplicates, to the count of what it imported and its « Terminé » button                                                                                                                                              | ✅     |
| APP-I18N-UI-STRINGS-080           | On a French hosted form, a refusal the server sends (the form has reached its cap) is shown in French, while a program posting to the form still reads the English message and the same machine slug                                                                                                                                               | ✅     |
| APP-I18N-UI-STRINGS-081           | On a French page, a new API key's warning, confirmation and « Terminé » read French, the second step names its code field « Code de vérification » and offers « Faire confiance à cet appareil » with « Vérifier », and a forgotten password answers « Vérifiez vos e-mails — un lien de réinitialisation vous a été envoyé »                      | ✅     |
| APP-I18N-UI-STRINGS-082           | On a French page, who is reading it is named « Personnes consultant cette page », and the comment thread's « Modifier », « Supprimer », edit box, « Enregistrer », « Annuler » and the question before a deletion read French                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-083           | On a French page, every tool of the rich-text toolbar is named in French                                                                                                                                                                                                                                                                           | ✅     |
| APP-I18N-UI-STRINGS-084           | On a French page, the dictation button is named « Maintenir pour parler », and a refused microphone and a browser that cannot record are each explained in French                                                                                                                                                                                  | ✅     |
| APP-I18N-UI-STRINGS-085           | On a French page, a chart that folds its smallest categories names the remainder « Autres » when the author named none                                                                                                                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-086           | On an English page, the grid's fill handle and refusal, the CSV import, the folded chart, the toolbar, the comment controls, the name of who is reading the page and a new API key keep their English words exactly                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-087           | On a French page, the grid's new row invites a column chosen from a list with « Choisir … », and refuses to save without a required column with « Le champ … est obligatoire »                                                                                                                                                                     | ✅     |
| APP-I18N-UI-STRINGS-088           | On a French page, the grid's link picker searches « Rechercher dans … » by « Rechercher par … », and its person picker searches « Rechercher des personnes » by « Rechercher par nom »                                                                                                                                                             | ✅     |
| APP-I18N-UI-STRINGS-089           | On a French page, a record picker that shows a page at a time offers « Afficher 1 de plus », and once its list is complete counts « 2 sur 2 »                                                                                                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-090           | On a French page, the rich-text slash menu offers its blocks in French and matches what it shows, and notes past the cap read « Le contenu dépasse la limite de 200 caractères »                                                                                                                                                                   | ✅     |
| APP-I18N-UI-STRINGS-091           | A French chat addresses its reader as « vous »: its message box asks « Posez une question… », and on a host with no AI provider its notice asks to « Définissez AI_PROVIDER »                                                                                                                                                                      | ✅     |
| APP-I18N-UI-STRINGS-092           | On an English page, the grid's new row, its link and person pickers, a paged record picker, the slash menu and the over-limit line keep their English words exactly                                                                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-117           | A kanban column's count, which only a screen reader says in words, is named in the language of the page: « 2 enregistrements », « 1 enregistrement », "1 record" on an English page                                                                                                                                                                | ✅     |
| APP-I18N-UI-STRINGS-REGRESSION-10 | The filter bar, the data components' states and the controls that carry their own words follow the page language, French and English, end-to-end                                                                                                                                                                                                   | ✅     |

### How the specs hold the line

Each French criterion also asserts that the English word is gone, and APP-I18N-UI-STRINGS-055, APP-I18N-UI-STRINGS-064, APP-I18N-UI-STRINGS-075, APP-I18N-UI-STRINGS-086 and APP-I18N-UI-STRINGS-092 hold an English page to the exact English words, so swapping one hard-coded language for the other fails one half or the other. A pending state (the tree's loading, the signing under way, the console list's loading) is read by holding the request in the browser, and the failed state by then answering it with a server fault. A failed read is produced by answering the component's records read with a server fault in the browser, so the specs need no broken server. A browser that cannot use passkeys is produced the same way: the page's WebAuthn JSON codecs are taken away before its scripts run. The returned error message is asserted only by its French lead-in: it is the server's text and stays verbatim.

The catalogue above is the engine's French, which says « vous » because it reaches every app's end users. The console says « tu »: it renames each engine string it renders under `sovrium.<key>` in its own translations, so its conversation list explains a failed read with « Les conversations n’ont pas pu se charger. Réessaie. » where an app page says « Réessayez. ». The console criteria (APP-I18N-UI-STRINGS-063, APP-I18N-UI-STRINGS-073, APP-I18N-UI-STRINGS-074) assert the « tu » wording and that the « vous » default is gone; the criteria on app pages keep the engine's « vous ».

### Implementation References

- **Catalogue**: `INTERPRETER_UI_STRINGS` in `src/domain/models/app/languages/interpreter-ui-strings.ts`, resolved on the server for the page language and handed to each island pre-resolved, as the parent story's loading names are.
- **Sites**: the filter bar's builder and chip (`src/presentation/islands/filter-bar/`), the operator words (`src/presentation/design/filter-expression.ts`), and each data component's states module under `src/presentation/islands/`.
- **Controls**: the passkey and SSO forms (`src/presentation/islands/auth-form/`), the hosted form's drop zone, user picker and save bar (`src/presentation/render/forms/`), the record form's delete and upload states (`src/presentation/islands/parts/`), the map (`src/presentation/islands/map/`), the kanban column (`src/presentation/islands/kanban/`), the palette (`src/presentation/islands/command/`), the date pickers, the typed confirmation, the panels, the record picker, the searchable select and the chart names under `src/presentation/islands/` and `src/presentation/render/registry/`, and the console's API-key manager and conversation controls (`src/presentation/islands/admin/`). The new keys live in `interpreter-ui-strings-controls.ts` and `interpreter-ui-strings-console.ts`.
- **Pickers, grid, import, account forms and comments**: the pickers' shared words (`src/presentation/islands/runtime/picker-contract.ts`, read by `parts/record-picker/` and `parts/crud-form/record-picker-chrome.tsx`) and the searchable select's empty result (`select/select-option-renderers.tsx`); the grid's live notice (`data-table/island/view/status-banners.tsx`), fill handle (`data-table/data-row.tsx`), refusal and dismiss (`data-table/island/table-content.tsx`, `runtime/field-value-coercion.ts`), cell editors' names (`data-table/editors/*-editor.tsx`) and conflict notice (`data-table/island/conflict-toast.tsx`), all through `useGridString`; the CSV import (`data-table/import-csv-dialog/`, handed the page language's words by `render/elements/open-import-button.tsx`); a hosted form's server refusals (`render/forms/form-runtime-submit.ts`, by the refusal's `error` slug, the wire unchanged); the account forms (`auth-form/account-method-form.tsx`, `auth-form/api-key-reveal.tsx`, `auth-form/auth-form-submit.ts`, `design/auth-form-types.ts`); the comments (`comments/comment-thread-item.tsx`, `comments/comment-item-parts.tsx`) and the presence indicator (`presence-indicator-island.tsx`, `render/page/dynamic-page.tsx`); the rich-text toolbar (`parts/rich-text-editor-field/actions.ts`); the dictation button (`ai-chat-island/chat-voice-button.tsx`, `render/registry/ai-chat-skeleton.tsx`, `hooks/use-voice-recorder.ts`); and the chart's remainder (`chart/chart-aggregate.ts`). Paths are under `src/presentation/islands/` unless they say otherwise.
- **New row, slash menu and chat**: the grid's new row (`data-table/add-row.tsx` for the invitation, `data-table/use-add-row-draft.ts` for the required refusal and the coercion words), the grid's pickers (`data-table/editors/record-picker-editor.tsx`, `data-table/editors/user-picker-editor.tsx`), the standalone picker's footer (`runtime/picker-contract.ts`, `parts/record-picker/record-picker-chrome.tsx`), the slash menu and over-limit line (`parts/rich-text-editor-field/actions.ts`, `slash-menu.tsx`, `index.tsx`, and the submit check in `crud-form-island/submit-pipeline.ts`), the coercion words for the callers that show none (`parts/crud-form/wire-values.ts`, `data-table/paste-preview/paste-records.ts`), and the chat's register (`src/domain/models/app/languages/interpreter-ui-strings-ai-chat.ts`). Paths are under `src/presentation/islands/` unless they say otherwise.
- **Tree, signature pad, upload, matrix, graph and chat**: the tree (`src/presentation/render/registry/tree-component.tsx`, `src/presentation/islands/tree/`), the signature pad (`src/presentation/render/registry/signature-pad-component.tsx`, `src/presentation/islands/form-controls/`), the file upload (`src/presentation/design/file-upload-default-classes.ts`, `src/presentation/islands/file-upload/`), a button field's outcome (`src/presentation/islands/runtime/record-button-outcome.ts`), the matrix and the graph (`src/presentation/render/registry/matrix-component.tsx`, `island-graph-component.tsx`), the chat (`src/presentation/render/registry/ai-chat-labels.ts`) and the console's conversation list (`src/presentation/islands/admin/agents/admin-agent-conversations-states.tsx`).

---

## Coverage Summary

| User Story                             | Title                                                                                                            | Spec Count | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------- | ------ |
| US-I18N-INTERPRETER-UI-STRINGS-ISLANDS | The filter bar, the data components' states and the controls that carry their own words follow the page language | 46         | 🚧     |
| **Total**                              |                                                                                                                  | **46**     |        |
