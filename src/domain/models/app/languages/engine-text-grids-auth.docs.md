# Engine Text Keys for Grids and Sign-in

> The `sovrium.` keys that rename the words a grid, a filter bar and the sign-in and account screens draw themselves.

Use when the person asks: "rename New record in the table toolbar", "translate the pager", "change the wrong password message", "reword the sign-in button".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: en
  supported: [{ code: en, locale: en-GB, label: English }]
  translations:
    en:
      sovrium.datatable.columns: Fields
      sovrium.auth.invalidCredentials: That email and password do not match
```

## Constraints

- Write each key under `sovrium.` in the language's `translations`; an override applies to that language only. Placeholders such as `{label}` or `{page}` are filled by the engine.
- How overrides fall back, and the notices `sovrium validate` prints: **Engine Interface Text**.

## Constraints on the keys

- Grids: `datatable.*`: toolbar, `datatable.viewGrid`, `datatable.viewCalendar`, `datatable.pagination.*`, `datatable.noRecordsIn` (names the table), `datatable.noRecords`, `datatable.selectAll`, `datatable.selectRow`, `datatable.sortAscending`, `datatable.sortDescending`, `datatable.clearSort`, `datatable.viewOptions`, `datatable.loadingTable`, `datatable.liveDisconnected`, `datatable.fillHandle`, `datatable.fillRefused`, `datatable.takesNumber`, `datatable.editField`, `datatable.conflict`, `datatable.unread`, `datatable.addRow.pick`, `datatable.addRow.write`, `datatable.picker.*`, `datatable.passkeyName`
- Filter bars: `filterBar.*`, with `filterBar.operator.*`, `filterBar.range`, `filterBar.from`, `filterBar.to`, `filterBar.value`, `filterBar.addCondition`, `filterBar.removeCondition`, `filterBar.combine`, `filterBar.reset`
- Whose a record is, in the console of an app with `auth.organizations`: `organizations.records.organization`, `organizations.records.all`, `organizations.records.nameErased`, `organizations.records.find`
- Opening an organisation there for an address without an account: `organizations.ownerWithoutAccount`, under the owner's field
- Closing or erasing one: `organizations.ending.*`, why it did not start; `organizations.erasure.*`, why an erasure did not finish; `organizations.passkey.*`, the passkey dialog
- Sign-in and accounts: `auth.*` (`auth.email`, `auth.password`, `auth.submit.<method>`, `auth.pending.<method>`, `auth.fixErrors`, `auth.forgotPassword`, `auth.required`, `auth.invalidEmail`, `auth.invalidCredentials`, `auth.userExists`, `auth.signUpClosed`, `auth.passwordBreached`, `auth.passwordCheckUnavailable`, `auth.signUpFailed`, `auth.checkEmail`, `auth.claimedDomainHint`, `auth.passwordSet`, `auth.signInLink`, `auth.trustDevice`, `auth.recoveryCode`, `auth.keyName`, `auth.resetSent`, `auth.magicLinkSent`, and in their place without a mail server `auth.resetNotSent`, `auth.magicLinkNotSent`, `auth.confirmationNotSent`, `auth.sessionEnded`), `twoFactor.*`, `passkey.*`, `sso.*`, `signInPage.*` (the built-in sign-in page), `accountLink.failed`, `apiKeys.*`, `deviceApproval.*` (the page that approves the command line: **Device Authorization**), `email.*`
- Customer organisations: `organizations.*` (its switcher, people, settings and API keys, and the pages Sovrium draws: **Organization Pages**), `organization.changed`, `organization.changed.none` (a page left open in another one)

## Prove it live

Open a grid page: its column menu reads Fields; a wrong password on the sign-in page shows the new message.
