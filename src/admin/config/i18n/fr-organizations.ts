/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// French for `organizations.ts`, key for key, in the same order.

export default {
  'admin.organizations.heading': 'Organisations',
  'admin.organizations.blurb': 'Les clients de ton app. Chacun ne voit que ses propres données.',
  'admin.organizations.search': 'Trouver une organisation',
  'admin.organizations.filter.state': 'Filtrer par état',
  'admin.organizations.filter.allStates': 'Tous les états',
  'admin.organizations.col.organization': 'Organisation',
  'admin.organizations.state': 'État',
  'admin.organizations.state.open': 'Ouverte',
  'admin.organizations.state.closed': 'Fermée',
  'admin.organizations.state.erased': 'Effacée',
  'admin.organizations.people': 'Personnes',
  'admin.organizations.owners': 'Propriétaires',
  'admin.organizations.opened': 'Ouverte le',
  'admin.organizations.closed': 'Fermée le',
  'admin.organizations.record': 'Fiche client',
  'admin.organizations.noOwner': 'Aucun propriétaire',
  'admin.organizations.nameErased': 'Nom effacé',
  'admin.organizations.empty': 'Aucune organisation pour l’instant',
  'admin.organizations.empty.guidance':
    'Ouvres-en une pour un client : son premier propriétaire invite ensuite les autres.',
  'admin.organizations.noMatch':
    'Aucune organisation ne correspond. Essaie un autre nom ou un autre état.',
  'admin.organizations.facts.region': 'Où elle en est',
  'admin.organizations.erasedNote':
    'Il ne reste que les enregistrements que la loi oblige à garder. Les listes les montrent sous « Nom effacé ».',
  'admin.organizations.noOwner.choose':
    'Personne ne peut y inviter quelqu’un, changer ses réglages ni la fermer. Choisis l’une de ses personnes ci-dessous.',
  'admin.organizations.noOwner.nobody':
    'Personne n’en fait partie : il n’y a donc personne à nommer propriétaire. Ferme-la si elle ne sert plus.',
  'admin.organizations.people.empty': 'Personne n’en fait partie',
  'admin.organizations.role.owner': 'Propriétaire',
  'admin.organizations.role.member': 'Membre',
  'admin.organizations.joined': 'Depuis le',
  'admin.organizations.makeOwner': 'Nommer propriétaire',
  'admin.organizations.makeOwner.ask': 'Nommer $record.nameLabel propriétaire ?',
  'admin.organizations.makeOwner.message':
    '$record.email pourra inviter des personnes, changer les réglages et fermer l’organisation.',
  'admin.organizations.makeOwner.done': '$record.nameLabel est propriétaire',
  'admin.organizations.makeOwner.failed':
    'Le propriétaire n’a pas changé. Recharge la page pour voir à qui elle appartient.',
  'admin.organizations.acts': 'Fermer ou effacer',
  'admin.organizations.typeName': 'Saisis $record.name pour confirmer',
  'admin.organizations.close': 'Fermer',
  'admin.organizations.close.line': 'La fermer',
  'admin.organizations.close.body': 'Ses membres perdent l’accès aussitôt. Rien n’est supprimé.',
  'admin.organizations.close.ask': 'Fermer $record.name ?',
  'admin.organizations.close.message':
    'L’accès s’arrête aussitôt pour $record.memberCountLabel, et ses clés d’API cessent de fonctionner. Les données sont gardées jusqu’à l’effacement.',
  'admin.organizations.close.confirm': 'La fermer',
  'admin.organizations.close.pending': 'Fermeture…',
  'admin.organizations.close.done': 'L’organisation est fermée',
  'admin.organizations.erase': 'Effacer',
  'admin.organizations.erase.line': 'L’effacer',
  'admin.organizations.erase.bodyOpen':
    'Possible une fois fermée. Ses enregistrements et ses fichiers sont supprimés pour de bon.',
  'admin.organizations.erase.body':
    'Ses enregistrements, ses fichiers et les places de ses membres sont supprimés pour de bon.',
  'admin.organizations.erase.ask': 'Effacer $record.name pour de bon ?',
  'admin.organizations.erase.message':
    'Ses enregistrements, ses fichiers et les places de ses membres sont supprimés, sauf ce que la loi oblige à garder. C’est irréversible.',
  'admin.organizations.erase.confirm': 'L’effacer',
  'admin.organizations.erase.pending': 'Effacement…',
  'admin.organizations.erase.done': 'L’organisation est effacée',
  'admin.organizations.open': 'Ouvrir une organisation',
  'admin.organizations.open.blurb':
    'La personne en devient propriétaire et y travaille aussitôt si elle n’en a pas d’autre.',
  'admin.organizations.open.name': 'Nom de l’organisation',
  'admin.organizations.open.owner': 'Adresse e-mail du propriétaire',
  'admin.organizations.open.owner.help': 'Il lui faut déjà un compte dans l’app.',
  'admin.organizations.open.submit': 'L’ouvrir',
  'admin.organizations.open.done': 'L’organisation est ouverte',
  'admin.organizations.open.failed':
    'Rien n’a été ouvert. Vérifie que le propriétaire a un compte, puis réessaie.',
} as const
