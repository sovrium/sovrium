/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The interpreter strings of the CSV import wizard an `openImport` button
 * opens: its three steps (File, Columns, Check), the file line, the column
 * mapping table, the values of a choice column to match to options, the
 * outcome of each row, before the import and after it, and what to do with a
 * row the app already holds. The dialog is an app's own page, and an app calls
 * its reader « tu » or « vous » as its author chose: the French here says
 * neither, so it fits beside both. Part of {@link INTERPRETER_UI_STRINGS}
 * through the components table; kept apart only so no file outgrows its
 * ceiling. English is the wizard's own literal word for word, and an author
 * renames any key under `sovrium.<key>`.
 */
export const CSV_IMPORT_UI_STRINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'csvImport.title': { en: 'Import CSV', fr: 'Importer un CSV' },
  /** The name of the step list, and its three steps. */
  'csvImport.steps': { en: 'Import steps', fr: 'Étapes de l’import' },
  'csvImport.stepFile': { en: 'File', fr: 'Fichier' },
  'csvImport.stepColumns': { en: 'Columns', fr: 'Colonnes' },
  'csvImport.stepCheck': { en: 'Check', fr: 'Vérification' },
  /** The File step before a file is chosen. */
  'csvImport.drop': {
    en: 'Drag and drop a CSV file here',
    fr: 'Glisser-déposer un fichier CSV ici',
  },
  'csvImport.dropHint': {
    en: 'Your spreadsheet, or the tool you are leaving, can save your list as CSV.',
    fr: 'Un tableur, ou l’outil d’avant, peut enregistrer une liste en CSV.',
  },
  'csvImport.browse': { en: 'Browse file', fr: 'Parcourir les fichiers' },
  'csvImport.noRows': {
    en: 'No data rows found. The first line names the columns, and each line under it is a record.',
    fr: 'Aucune ligne de données trouvée. La première ligne nomme les colonnes, et chaque ligne en dessous est un enregistrement.',
  },
  /** The file line: how many rows the file holds, and the separator it was read with. */
  'csvImport.rowCount': { en: '{count} rows', fr: '{count} lignes' },
  'csvImport.rowCountOne': { en: '{count} row', fr: '{count} ligne' },
  'csvImport.separator': { en: 'separator {separator}', fr: 'séparateur {separator}' },
  'csvImport.back': { en: 'Back', fr: 'Retour' },
  'csvImport.next': { en: 'Next', fr: 'Suivant' },
  'csvImport.import': { en: 'Import', fr: 'Importer' },
  /** Import from the Columns step, the Check step left out. */
  'csvImport.importUnchecked': { en: 'Import without checking', fr: 'Importer sans vérifier' },
  'csvImport.cancel': { en: 'Cancel', fr: 'Annuler' },
  'csvImport.done': { en: 'Done', fr: 'Terminé' },
  /** The Columns step: the mapping table's name and its four headings. */
  'csvImport.mapping': { en: 'Column mapping', fr: 'Correspondance des colonnes' },
  'csvImport.csvColumn': { en: 'CSV column', fr: 'Colonne du CSV' },
  'csvImport.firstRow': { en: 'First row', fr: 'Première ligne' },
  'csvImport.field': { en: 'Field', fr: 'Champ' },
  'csvImport.reading': { en: 'How it is read', fr: 'Lecture' },
  /** A column mapped to no field, and what its reading cell says. */
  'csvImport.skip': { en: 'Skip', fr: 'Ignorer' },
  'csvImport.fieldFor': { en: 'Field for column {column}', fr: 'Champ pour la colonne {column}' },
  'csvImport.notImported': { en: 'Not imported', fr: 'Non importée' },
  /** The rows after the first, shown while the pointer rests on a column. */
  'csvImport.nextRows': { en: 'Next rows:', fr: 'Lignes suivantes :' },
  'csvImport.requiredUnmapped': {
    en: "Required field '{field}' has no mapping: without it, no row can be imported",
    fr: 'Le champ obligatoire « {field} » n’a pas de correspondance : sans lui, aucune ligne ne peut être importée',
  },
  /** A choice column holding values the field has no option for. */
  'csvImport.unknownValues': {
    en: 'Values of {field} with no matching option',
    fr: 'Valeurs de {field} sans option correspondante',
  },
  'csvImport.leaveEmpty': { en: 'Leave empty', fr: 'Laisser vide' },
  /** Several columns joined in one text field, named in the order they are read. */
  'csvImport.readTogether': { en: 'Put together: {columns}', fr: 'Réunis : {columns}' },
  /** How a field reads the column it is given, by kind of field. */
  'csvImport.readText': { en: 'Text', fr: 'Texte' },
  'csvImport.readNumber': { en: 'Number', fr: 'Nombre' },
  'csvImport.readCurrency': { en: 'Currency · {currency}', fr: 'Montant · {currency}' },
  'csvImport.readPercentage': { en: 'Percentage', fr: 'Pourcentage' },
  'csvImport.readDate': { en: 'Date', fr: 'Date' },
  'csvImport.readDateTime': { en: 'Date and time', fr: 'Date et heure' },
  'csvImport.readTime': { en: 'Time', fr: 'Heure' },
  'csvImport.readCheckbox': { en: 'Yes or no', fr: 'Oui ou non' },
  'csvImport.readSingleSelect': { en: 'Single select', fr: 'Choix unique' },
  'csvImport.readMultiSelect': { en: 'Multiple select', fr: 'Choix multiple' },
  'csvImport.readEmail': { en: 'Email', fr: 'E-mail' },
  'csvImport.readUrl': { en: 'Link', fr: 'Lien' },
  'csvImport.readPhone': { en: 'Phone number', fr: 'Numéro de téléphone' },
  'csvImport.readRelationship': { en: 'Linked by its name', fr: 'Relié par son nom' },
  /**
   * The Check step, under what the import would do: what to do with a row the
   * app already holds. Each choice says on a second line what it costs.
   */
  'csvImport.duplicates': {
    en: 'When a row is already in the app',
    fr: 'Si une ligne est déjà dans l’application',
  },
  'csvImport.skipDuplicates': {
    en: 'Keep what the app has',
    fr: 'Garder ce qui est dans l’application',
  },
  'csvImport.skipDuplicatesHint': {
    en: 'Your changes stay. Empty fields are filled in when everything else matches.',
    fr: 'Les modifications faites ici restent. Les champs vides sont remplis si tout le reste concorde.',
  },
  'csvImport.overwriteDuplicates': {
    en: 'Use what the file has',
    fr: 'Prendre ce qui est dans le fichier',
  },
  'csvImport.overwriteDuplicatesHint': {
    en: 'Your changes are lost, and an empty cell in the file empties the field.',
    fr: 'Les modifications faites ici sont perdues, et une case vide du fichier vide le champ.',
  },
  'csvImport.createNew': { en: 'Add the row anyway', fr: 'Ajouter la ligne quand même' },
  'csvImport.createNewHint': {
    en: 'What the app already has will be there twice.',
    fr: 'Ce qui est déjà dans l’application y sera deux fois.',
  },
  /** The field that recognises a row, and what its empty choice means under each strategy. */
  'csvImport.uniqueField': {
    en: 'Field that recognises a row already in the app',
    fr: 'Champ qui reconnaît une ligne déjà dans l’application',
  },
  'csvImport.uniqueFieldHint': {
    en: 'The same value in this field means the same record.',
    fr: 'La même valeur dans ce champ désigne le même enregistrement.',
  },
  'csvImport.noField': {
    en: 'No field: only a row identical in every way',
    fr: 'Aucun : seulement une ligne identique en tout point',
  },
  'csvImport.noFieldAddsAll': {
    en: 'No field: every row is added',
    fr: 'Aucun : toutes les lignes sont ajoutées',
  },
  /** What the import would do, shown before anything is written, and what it did. */
  'csvImport.checkIntro': {
    en: 'Nothing is saved yet. Here is what the import will do with the rows of the file:',
    fr: 'Rien n’est encore enregistré. Voici ce que l’import fera des lignes du fichier :',
  },
  'csvImport.resultIntro': {
    en: 'Import finished. Here is what it did with the rows of the file:',
    fr: 'Import terminé. Voici ce qu’il a fait des lignes du fichier :',
  },
  'csvImport.checking': { en: 'Checking the file…', fr: 'Vérification du fichier…' },
  'csvImport.checkFailed': {
    en: 'The file could not be checked. It is checked again when you press Import.',
    fr: 'Le fichier n’a pas pu être vérifié. Il le sera à nouveau au moment de l’import.',
  },
  'csvImport.countedLater': {
    en: 'How many rows are added and how many replaced is shown once the import is done.',
    fr: 'Le nombre de lignes ajoutées et de lignes remplacées s’affiche à la fin de l’import.',
  },
  /** One line per outcome, in the same words before the import and after it. */
  'csvImport.created': { en: '{count} added', fr: '{count} ajoutées' },
  'csvImport.createdOne': { en: '{count} added', fr: '{count} ajoutée' },
  'csvImport.skipped': {
    en: '{count} already in the app, nothing to change',
    fr: '{count} déjà dans l’application, rien à changer',
  },
  'csvImport.completed': {
    en: '{count} already in the app, empty fields filled in',
    fr: '{count} déjà dans l’application, champs vides remplis',
  },
  'csvImport.kept': {
    en: '{count} already in the app with other values, left as they are',
    fr: '{count} déjà dans l’application avec d’autres valeurs, laissées telles quelles',
  },
  'csvImport.keptOne': {
    en: '{count} already in the app with other values, left as it is',
    fr: '{count} déjà dans l’application avec d’autres valeurs, laissée telle quelle',
  },
  'csvImport.leftOut': {
    en: '{count} left out: there is no telling which record each one is',
    fr: '{count} laissées de côté : impossible de savoir à quels enregistrements elles correspondent',
  },
  'csvImport.leftOutOne': {
    en: '{count} left out: there is no telling which record it is',
    fr: '{count} laissée de côté : impossible de savoir à quel enregistrement elle correspond',
  },
  'csvImport.updated': {
    en: '{count} already in the app, replaced with the file',
    fr: '{count} déjà dans l’application, remplacées par le fichier',
  },
  'csvImport.updatedOne': {
    en: '{count} already in the app, replaced with the file',
    fr: '{count} déjà dans l’application, remplacée par le fichier',
  },
  'csvImport.failed': { en: '{count} not imported', fr: '{count} non importées' },
  'csvImport.failedOne': { en: '{count} not imported', fr: '{count} non importée' },
  /** Every row was added, and nothing else is to tell. */
  'csvImport.imported': {
    en: '{count} records imported',
    fr: '{count} enregistrements importés',
  },
  'csvImport.importedOne': { en: '{count} record imported', fr: '{count} enregistrement importé' },
  /**
   * What the names given in a link become, under the link's label. The rows
   * linked include those whose record is one the import adds.
   */
  'csvImport.linkTied': {
    en: '{count} rows linked to a record',
    fr: '{count} lignes reliées à un enregistrement',
  },
  'csvImport.linkTiedOne': {
    en: '{count} row linked to a record',
    fr: '{count} ligne reliée à un enregistrement',
  },
  'csvImport.linkAdded': {
    en: '{count} added to {table}, with only their name: {names}',
    fr: '{count} ajouts dans {table}, avec le nom seulement : {names}',
  },
  'csvImport.linkAddedOne': {
    en: '{count} added to {table}, with only its name: {names}',
    fr: '{count} ajout dans {table}, avec le nom seulement : {names}',
  },
  /** The names that tie their row to nothing, by reason. */
  'csvImport.untiedSeveral': {
    en: 'Not linked, because several records have this name: {names}',
    fr: 'Sans lien, car plusieurs enregistrements portent ce nom : {names}',
  },
  'csvImport.untiedNotAllowed': {
    en: 'Not linked, because you cannot add to {table}: {names}',
    fr: 'Sans lien, car l’ajout dans {table} n’est pas permis : {names}',
  },
  'csvImport.untiedMissingField': {
    en: 'Not linked, because adding to {table} also needs {missing}: {names}',
    fr: 'Sans lien, car un ajout dans {table} demande aussi {missing} : {names}',
  },
  'csvImport.untied': { en: 'Not linked: {names}', fr: 'Sans lien : {names}' },
  'csvImport.moreNames': { en: '{names} and {count} more', fr: '{names} et {count} de plus' },
  /** The import running: the rows the server has answered for, of all those in the file. */
  'csvImport.importing': {
    en: 'Importing: {done} of {total} rows',
    fr: 'Import en cours : {done} lignes sur {total}',
  },
  /** The report's reason for a row never sent because the server stopped the import. */
  'csvImport.busyRow': {
    en: 'Not imported: the server was busy. Import this row again later.',
    fr: 'Non importée : le serveur était occupé. Cette ligne est à importer plus tard.',
  },
  /** The report's reasons for a row not written as the file has it. */
  'csvImport.noteRequired': {
    en: '{field}: required, but empty in the file',
    fr: '{field} : obligatoire, mais vide dans le fichier',
  },
  'csvImport.noteInvalid': {
    en: '{field}: “{value}” is not a valid value',
    fr: '{field} : « {value} » n’est pas une valeur valide',
  },
  'csvImport.noteUnclear': {
    en: '{field}: “{value}” can be read in two ways',
    fr: '{field} : « {value} » peut se lire de deux façons',
  },
  'csvImport.noteClash': {
    en: 'One of its values must be unique, and another record already has it',
    fr: 'Une de ses valeurs doit être unique, et un autre enregistrement l’a déjà',
  },
  'csvImport.noteUnplaced': {
    en: 'This row cannot be added. One of its values may already be used.',
    fr: 'Cette ligne ne peut pas être ajoutée. Une de ses valeurs est peut-être déjà utilisée.',
  },
  'csvImport.noteSeveral': {
    en: '{field}: {count} records are named “{value}”, so the row is linked to none',
    fr: '{field} : {count} enregistrements s’appellent « {value} », la ligne n’est reliée à aucun',
  },
  'csvImport.noteNotAllowed': {
    en: '{field}: no record is named “{value}”, and you cannot add one',
    fr: '{field} : aucun enregistrement ne s’appelle « {value} », et en ajouter un n’est pas permis',
  },
  'csvImport.noteMissingField': {
    en: '{field}: “{value}” was not added, because a new record also needs {missing}',
    fr: '{field} : « {value} » n’a pas été ajouté, car un nouvel enregistrement demande aussi {missing}',
  },
  'csvImport.noteNotTied': {
    en: '{field}: “{value}” could not be linked to a record',
    fr: '{field} : « {value} » n’a pu être relié à aucun enregistrement',
  },
  'csvImport.noteDiffers': {
    en: '{field}: the app holds another value, so “{value}” was not imported',
    fr: '{field} : l’application contient une autre valeur, « {value} » n’a pas été importé',
  },
  'csvImport.noteNotChanged': {
    en: '{field}: you cannot change this record, so “{value}” was not imported',
    fr: '{field} : cet enregistrement n’est pas modifiable, « {value} » n’a pas été importé',
  },
  'csvImport.noteSeveralRecords': {
    en: '{field}: {count} records hold “{value}”, so the row was left out',
    fr: '{field} : {count} enregistrements contiennent « {value} », la ligne a été laissée de côté',
  },
  'csvImport.noteSeveralRows': {
    en: '{field}: {count} rows of the file hold “{value}”, so the row was left out',
    fr: '{field} : {count} lignes du fichier contiennent « {value} », la ligne a été laissée de côté',
  },
  /** The report of the rows not written as the file has them: its last column, its link, its line, its file. */
  'csvImport.reviewColumn': { en: 'To review', fr: 'À revoir' },
  'csvImport.errorReport': {
    en: 'Download the report of rows to review',
    fr: 'Télécharger le rapport des lignes à revoir',
  },
  'csvImport.errorReportHint': {
    en: 'It lists each row that was not imported as written, and why.',
    fr: 'Il liste chaque ligne qui n’a pas été importée telle quelle, et pourquoi.',
  },
  'csvImport.errorReportFile': { en: 'rows-to-review', fr: 'lignes-a-revoir' },
}
