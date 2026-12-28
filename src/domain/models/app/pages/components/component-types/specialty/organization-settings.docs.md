# Organization Settings

> The `organization-settings` component: where the owner of a customer organisation renames it, downloads everything it holds, and closes it.

Use when the person asks: "let a customer rename their own space", "a button so customers can download their data", "let a customer close their account themselves".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  organizations: { creation: staff } # {} is enough
pages:
  - name: settings
    path: /settings
    access: { require: ['organization:owner'], redirectTo: /login }
    components: [{ type: organization-settings }]
```

The component has no option of its own. It takes `props` (such as `className`), `classes` and `visibility`, as every component does.

## What each reader sees

- **An owner**: the name, the download and the closing of the organisation she works in.
- **Anybody else**: nothing is drawn. This holds for a member, a visitor, a guest, and an administrator who does not own it.
- **A program that opens the page with an API key**: nothing is drawn, whoever holds the key.

## What an owner does

- **Rename**: every place of the page that names the organisation changes at once, without a page load.
- **Download**: one ZIP with the records, the files and the people. The page has to stay open until the file arrives.
- **Close**: she types the name of the organisation, exactly as written, before the button answers. She then lands on `/choose-organization`.

## Constraints

- Refused: the component in an app without `auth.organizations`. Add `organizations: {}` under `auth`.
- A name that is empty, or longer than 100 characters, is refused under the field. What she typed stays.
- The download holds what her role may read and export: see **Exporting an Organization**.
- Renamed elsewhere while she types its name, the organisation is not closed: the dialog says so and asks for the new name.
- Closing deletes no record, and no page opens the organisation again. She cannot download it afterwards: download first.
- An owner who was made a member meanwhile changes nothing: a message says so and the component leaves the page.
- Its words follow the page's language, in English and French. Rename them in `languages.translations` under `sovrium.organizations.settings` and `sovrium.organizations.close`, such as `sovrium.organizations.settings.title`. Keep `{organization}`, `{count}` and `{app}` in a sentence that has them.

## Prove it live

Signed in as an owner, open `/settings`, type another name and press Save: the menu that names the organisation shows the new one. Signed in as a member, that page does not open.

## Related use cases

- **Closing an Organization**: what stops working when it closes.
- **Exporting an Organization**: what the ZIP holds, file by file.
- **Organization People**: the page where she invites and removes people.
