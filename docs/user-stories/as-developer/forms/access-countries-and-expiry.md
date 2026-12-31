# Country Gates and Role Expiry

> **Feature Area**: Forms — Who may reach a form, by where they connect from and until when
> **Schema**: `src/domain/models/app/forms/access.ts` (`AccessCountriesSchema`, `AccessRoleExpirySchema`)
> **E2E Specs**: `specs/forms/access-countries-and-expiry.spec.ts`

## US-FORMS-ACCESS-COUNTRIES-AND-EXPIRY: Gate a Form by the Visitor's Country, and End a Role's Access on a Date

**As a** developer who publishes forms to a known audience,
**I want to** refuse or admit a visitor by the country her connection comes from, and end the access a role gives to a form on a given day,
**so that** a form meant for one market or one season is not answered from elsewhere or after its time, without closing it for everyone else.

### Overview

Two keys join a form's `access` ([DEC-1459](../../decisions.md)).

**`access.countries`** admits or refuses a visitor by the country of the address the request comes from. It takes `block` (these countries are refused) or `allow` (only these are admitted), never both, each a list of ISO 3166-1 alpha-2 codes in capitals (`FR`, `GB`; `UK` and `EU` are not country codes and are refused). The country is read from a GeoIP country database in the MaxMind format, a file the operator names in `GEOIP_DATABASE`, read at boot and again when it changes. The address is the connection's own, or the one `X-Forwarded-For` names when the operator declares the proxies in front of the server with `TRUSTED_PROXY_HOPS`; a header sent without that declaration is ignored.

- **A refused visitor is answered as if the form did not exist**, on every address of the form: its page and its `path`, `?embed=true`, a page placing it with `formRef`, the launcher frame, the steps and their fragments, drafts and autosave, edit and resume links, the submissions API, the clock and QR code endpoints, and a post to its custom path. The answer is byte for byte the one an unknown form gives: status, content type, cache rule and body. System routes stay reachable.
- **An address the database places in no country** (a private network, an address it does not list) is admitted by a `block` list and refused by an `allow` list.
- **No database, no answer**: while `GEOIP_DATABASE` is unset, missing or unreadable, a form with a country rule refuses every visitor, and the server prints one warning naming the variable and the forms concerned, at boot and whenever the file fails to load again. The server does not stop, and a form without a country rule is untouched.
- **Nothing is stored**: the country is decided per request and kept nowhere, neither on the submission nor in a log line.

**`access.expires`** ends the access a role gives on a given day. Each entry names a role of `require` and `on`, a date (`2026-12-31`, from midnight UTC that day) or an instant with its offset. From then on, an account admitted only by that role is answered as if the form did not exist, on every address listed above, with its edit and resume links; an account holding another role of `require` that has not expired keeps its access. Answers already given stay stored, and the account's export and erasure still reach them. `expires` needs `require` to be a list of roles, each expiring role named in it once.

### Configuration

```yaml
forms:
  - id: 4
    name: seasonal-volunteers
    title: Volunteer for the summer festival
    submitTo: { table: volunteers }
    access:
      require: [member, contractor]
      countries: { allow: [FR, BE, CH, LU] }
      expires:
        - { role: contractor, on: '2026-09-30' }
    fields:
      - { kind: table-field, column: full_name, required: true }
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-COUNTRY-001                            | With `countries.block`, a visitor whose address the database places in a blocked country receives, on the form's page, its `path`, `?embed=true`, its first step, its QR code and its submissions API, exactly what an unknown form returns (status, content type, cache rule, body), and nothing is stored | ✅     |
| APP-FORMS-COUNTRY-002                            | A visitor from a country the block list does not name, or from an address the database places in no country, opens the form in a browser and sends it, and her answer is stored                                                                                                                             | ✅     |
| APP-FORMS-COUNTRY-003                            | With `countries.allow`, a listed country is admitted, and an unlisted country and an address placed in no country are answered as an unknown form, while the health route still answers them                                                                                                                | ✅     |
| APP-FORMS-COUNTRY-004                            | Without `TRUSTED_PROXY_HOPS`, an `X-Forwarded-For` header naming a listed country does not admit a connection the allow list refuses                                                                                                                                                                        | ✅     |
| APP-FORMS-COUNTRY-005                            | With `GEOIP_DATABASE` unset or naming a file that cannot be read, a form with a country rule answers every visitor as an unknown form, a form without one is served, and the server prints a warning naming `GEOIP_DATABASE` and the form                                                                   | ✅     |
| APP-FORMS-COUNTRY-006                            | `countries` with both `block` and `allow`, with neither, with an empty list, or naming a code that is not an assigned ISO 3166-1 alpha-2 code (`UK`, `fr`), is refused when the config is read, naming the form and the code                                                                                | ✅     |
| APP-FORMS-COUNTRY-007                            | A page placing a form that has a country rule with `formRef` is refused when the config is read, naming the page and the form                                                                                                                                                                               | ✅     |
| APP-FORMS-COUNTRY-008                            | An allow list naming `XK`, the code the country databases give Kosovo, is accepted when the config is read, and the countries it lists are admitted                                                                                                                                                         | ✅     |
| APP-FORMS-COUNTRY-009                            | An IPv6 address carrying an IPv4 address (`::ffff:198.51.100.20`) is judged by the country of that IPv4 address                                                                                                                                                                                             | ✅     |
| APP-FORMS-COUNTRY-010                            | A client address that is not an IP address keeps a form with a block list shut, as a database that cannot be read does, and nothing is stored                                                                                                                                                               | ✅     |
| APP-FORMS-COUNTRY-011                            | Without `TRUSTED_PROXY_HOPS`, a request carrying `X-Forwarded-For`, `X-Real-IP` or `CF-Connecting-IP` finds a form with a block list answered as an unknown form, while a request without one is served                                                                                                     | ✅     |
| APP-FORMS-COUNTRY-012                            | A step fragment of a form with a country rule is served `private, no-store`, as its page is                                                                                                                                                                                                                 | ✅     |
| APP-FORMS-COUNTRY-013                            | A page placing a form that has a country rule in a card's footer is refused when the config is read, naming the page and the form                                                                                                                                                                           | ✅     |
| APP-FORMS-EXPIRY-001                             | A signed-in account whose only role of `require` expired yesterday receives, on the form's page, its `path`, its first step and its submissions API, exactly what an unknown form returns, and nothing is stored                                                                                            | ✅     |
| APP-FORMS-EXPIRY-002                             | An account of a role that expires next year, and an account of a role of `require` with no expiry, open the form in a browser and send it                                                                                                                                                                   | ✅     |
| APP-FORMS-EXPIRY-003                             | `expires` beside `require: all` or `authenticated`, naming a role `require` does not list, naming a role twice, or written with a date in another format, is refused when the config is read, naming the form and the role                                                                                  | ✅     |
| APP-FORMS-EXPIRY-004                             | An expiry written as a date that does not exist, such as `2026-02-31`, is refused when the config is read, naming the form, the role and the date                                                                                                                                                           | ✅     |
| APP-FORMS-ACCESS-COUNTRIES-AND-EXPIRY-REGRESSION | A festival's volunteer form admits the countries it lists until its contractors' season ends                                                                                                                                                                                                                | ✅     |

### A gate that stays shut when the country cannot be read (COUNTRY-007 to COUNTRY-013, EXPIRY-004)

[DEC-1469](../../decisions.md) points 11 to 19.

- **Never in a page**: a page is cached for everyone, so a form with a country rule is never drawn in one; a `formRef` placement of it is refused when the config is read (COUNTRY-007), wherever on the page a component keeps it, a card's footer for one (COUNTRY-013). Link to the form's own address instead.
- **`XK` is a country code** here, as the country databases use it for Kosovo (COUNTRY-008).
- **An address the gate cannot place keeps the door shut**: an IPv4 address written as IPv6 (`::ffff:…`) is read as the IPv4 address (COUNTRY-009); a client address that is not an IP address, a lookup that fails and a request an automation makes to the app itself are refused by a `block` and an `allow` list alike (COUNTRY-010).
- **An undeclared proxy shuts the gate**: with `TRUSTED_PROXY_HOPS` unset, a request carrying a forwarding header finds a form with a country rule answered as an unknown form (COUNTRY-011), since behind such a proxy every visitor arrives with the proxy's address.
- **Step fragments** of a gated form are `private, no-store`, as its page is (COUNTRY-012).
- **A date that names no day** is refused (EXPIRY-004).

**Unit contracts** (no E2E road reaches them):

- the in-process request of an automation to a form with a country rule is refused by a `block` and an `allow` list;
- a lookup that throws is a refusal, never an address in no country;
- the test listing the routes reads every route the `src/presentation/api/forms/` folder registers, so a new route cannot skip the gate;
- the country database and the forms that read it belong to one server: two servers in one process, each with its own database, answer each their own country.

### Implementation References

- **Schema**: `src/domain/models/app/forms/access.ts` — `AccessCountriesSchema` (`access.countries`), `AccessRoleExpirySchema` (`access.expires`)
- **Load-time rules**: a `*-validation.ts` beside `access.ts` — exactly one of `block` and `allow`, assigned country codes only, `expires` roles listed in `require` once each
- **Environment**: `GEOIP_DATABASE`, the path of a country database in the MaxMind format, declared beside `TRUSTED_PROXY_HOPS`; read with `mmdb-lib` from `src/infrastructure/` only ([ADR-061](../../../architecture/decisions/061-parity-wave-1-runtime-dependency-intake.md) D4)
- **Gate**: the form gate every route into a form already passes through (the shared password, email domains and sign-in gates of [access-control.md](./access-control.md))
- **E2E spec**: `specs/forms/access-countries-and-expiry.spec.ts`, with the country database it builds in `specs/forms/_geoip-country.ts`
- **Related**: [access-control.md](./access-control.md) — `require`, the shared password, email domains and the routes each gate covers
