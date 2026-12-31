# Form Access Limits

> Narrow who reaches a form with a shared password, a list of email domains, a country rule, or a date a role's access ends.

Use when the person asks: "protect the form with a password", "only our company's email addresses", "only visitors from France and the UK", "contractors lose access at the end of September".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
env: [{ key: FORM_PASSWORD, description: Shared form password }] # no default
forms:
  - id: 1
    name: staff-feedback
    title: Staff feedback
    access:
      require: [member, contractor]
      emailDomains: [atelier-marceau.example, marceau-studio.example] # up to 50, exact match
      expires: [{ role: contractor, on: 2026-09-30 }] # midnight UTC unless an offset is written
      redirectTo: /sign-in
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: feedback, inputType: long-text }]
  - id: 2
    name: summer-volunteers
    title: Summer volunteers
    access: { require: all, password: $env.FORM_PASSWORD, countries: { allow: [GB, FR] } }
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email }]
```

<!-- sovrium:options AccessCountriesSchema -->

## Constraints on passwords and domains

- `password` is `$env.NAME`, a variable declared in `env` with no `default`. The right password opens that form for seven days; changing the variable locks everyone out until they type the new one. Unset, empty or blank keeps the form shut.
- Ten wrong passwords from one address in fifteen minutes lock the prompt for a while, counted per server process; people behind one shared connection share the count.
- Refused at load: a page placing a password-protected form with `formRef` (link to it instead); a page with its own `access.password` showing a table everyone, or any signed-in account, may read.
- `emailDomains` admits confirmed addresses in its domains; a subdomain is another domain. Outside them, an admin included, the form answers `404`; a page placing it draws without it. An unconfirmed address is outside every domain.
- Refused at load: `emailDomains` without a `require` asking for a sign-in; a domain-limited page showing a table everyone or any signed-in account may read. To admit named people, use a role or a group.

## Constraints on countries and dates

- `countries` takes ISO 3166-1 alpha-2 codes in capitals: `GB`, never `UK`; `EU` is not a country; `XK` is accepted. Refused: any other code, both `allow` and `block`, or a page placing the form with `formRef`, anywhere it is drawn (a card's footer, an item's media, a slot).
- The operator names a MaxMind-format database in `GEOIP_DATABASE`, such as GeoLite2 Country (IPv4 and IPv6). Unset or unreadable: every country-ruled form answers as unknown, and the server warns. An IPv4-only database refuses every IPv6 visitor.
- Behind a proxy set `TRUSTED_PROXY_HOPS` or `TRUSTED_CLIENT_IP_HEADER`; without it, a request carrying `X-Forwarded-For`, `Forwarded`, `X-Real-IP` or `CF-Connecting-IP` finds the form closed.
- A refused visitor gets what an unknown form returns; nothing is stored, and the country is never recorded. An address in no country passes `block` and fails `allow`; an unreadable one, or an automation calling the app, fails both. A VPN changes the country seen.
- `expires`: an account admitted by another listed role keeps access; answers already given stay stored. Refused at load: `require` not a role list, a role it does not list or named twice, an impossible date (`2026-02-31`).

## Prove it live

Sign in as `ana@example.com`: `/forms/staff-feedback` answers `404`; as `ana@atelier-marceau.example` it opens.
