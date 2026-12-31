/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The Organisations pages: the customers of an app that serves several, and the
// facts of one. Mirrored key for key in `fr-organizations.ts`.

export default {
  'admin.organizations.heading': 'Organisations',
  'admin.organizations.blurb': 'The customers of your app. Each one sees its own data only.',
  'admin.organizations.search': 'Find an organisation',
  'admin.organizations.filter.state': 'Filter by state',
  'admin.organizations.filter.allStates': 'All states',
  'admin.organizations.col.organization': 'Organisation',
  'admin.organizations.state': 'State',
  'admin.organizations.state.open': 'Open',
  'admin.organizations.state.closed': 'Closed',
  'admin.organizations.state.erased': 'Erased',
  'admin.organizations.people': 'People',
  'admin.organizations.owners': 'Owners',
  'admin.organizations.opened': 'Opened',
  'admin.organizations.closed': 'Closed',
  'admin.organizations.record': 'Customer record',
  'admin.organizations.noOwner': 'No owner',
  'admin.organizations.nameErased': 'Name erased',
  'admin.organizations.empty': 'No organisation yet',
  'admin.organizations.empty.guidance':
    'Open one for a customer: its first owner then invites the others.',
  'admin.organizations.noMatch': 'No organisation matches. Try another name or another state.',
  'admin.organizations.facts.region': 'Where it stands',
  'admin.organizations.erasedNote':
    'Only the records your app must keep by law remain. They read “Name erased” in the lists.',
  'admin.organizations.noOwner.choose':
    'Nobody in it can invite people, change its settings or close it. Choose one of its people below.',
  'admin.organizations.noOwner.nobody':
    'Nobody belongs to it, so there is nobody to make its owner. Close it if it is no longer needed.',
  'admin.organizations.people.empty': 'Nobody belongs to it',
  'admin.organizations.role.owner': 'Owner',
  'admin.organizations.role.member': 'Member',
  'admin.organizations.joined': 'Joined',
  'admin.organizations.makeOwner': 'Make owner',
  'admin.organizations.makeOwner.ask': 'Make $record.nameLabel the owner?',
  'admin.organizations.makeOwner.message':
    '$record.email will be able to invite people, change the settings and close the organisation.',
  'admin.organizations.makeOwner.done': '$record.nameLabel is the owner',
  'admin.organizations.makeOwner.failed':
    'The owner did not change. Reload the page to see who owns it now.',
  'admin.organizations.acts': 'Close or erase',
  'admin.organizations.typeName': 'Type $record.name to confirm',
  'admin.organizations.close': 'Close',
  'admin.organizations.close.line': 'Close it',
  'admin.organizations.close.body': 'Its people lose access at once. Nothing is deleted.',
  'admin.organizations.close.ask': 'Close $record.name?',
  'admin.organizations.close.message':
    'Access ends at once for $record.memberCountLabel, and its API keys stop working. The data is kept until it is erased.',
  'admin.organizations.close.confirm': 'Close it',
  'admin.organizations.close.pending': 'Closing…',
  'admin.organizations.close.done': 'The organisation is closed',
  'admin.organizations.erase': 'Erase',
  'admin.organizations.erase.line': 'Erase it',
  'admin.organizations.erase.bodyOpen':
    'Possible once it is closed. Its records and files are deleted for good.',
  'admin.organizations.erase.body':
    'Its records, its files and its people’s places are deleted for good.',
  'admin.organizations.erase.ask': 'Erase $record.name for good?',
  'admin.organizations.erase.message':
    'Its records, files and people’s places are deleted, except what the law makes you keep. This cannot be undone.',
  'admin.organizations.erase.confirm': 'Erase it',
  'admin.organizations.erase.pending': 'Erasing…',
  'admin.organizations.erase.done': 'The organisation is erased',
  'admin.organizations.open': 'Open an organisation',
  'admin.organizations.open.blurb':
    'The person becomes its owner and gets to work in it at once if they have no other.',
  'admin.organizations.open.name': 'Organisation name',
  'admin.organizations.open.owner': 'Owner’s email address',
  'admin.organizations.open.owner.help': 'They need an account in the app already.',
  'admin.organizations.open.submit': 'Open it',
  'admin.organizations.open.done': 'The organisation is open',
  'admin.organizations.open.failed':
    'Nothing was opened. Check that the owner has an account, then try again.',
} as const
