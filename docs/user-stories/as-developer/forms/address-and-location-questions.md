# Address and Location Questions

> **Feature Area**: Forms - Question Types
> **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`StandaloneInputTypeSchema`: `address`, `location`; `FormAddressSchema`, `FORM_ADDRESS_PARTS`), `src/domain/models/api/forms/forms.ts` (`addressSuggestionsQuerySchema`, `addressSuggestionsResponseSchema`, `addressSuggestionsUnavailableSchema`: the suggestions route's wire contract)
> **Decision**: DEC-1543 points 2 to 4.

---

## US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS: A Form Asks an Address in Its Parts, Suggested by the Operator's Geocoder, and a Location

**As a** developer,
**I want to** ask an address as one question with its street, city, region, postal code and country, offer suggestions as the respondent types from a geocoder my operator runs, and ask a location the respondent's device can fill in,
**so that** a delivery form, a site visit request or a field report takes an address and coordinates in a shape the table and the automations can read, as Typeform's and Fillout's address and location questions do, without the respondent's browser ever talking to a map vendor.

### Behaviour

```yaml
tables:
  - name: deliveries
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: shipping_address, type: json }
      - { id: 3, name: drop_point, type: geolocation }
forms:
  - id: 1
    name: delivery-request
    title: Where should we deliver?
    submitTo: { table: deliveries }
    fields:
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: standalone
        name: shipping_address
        inputType: address
        label: Delivery address
        required: true
        address: { autocomplete: true, countries: [fr, be] }
      - { kind: table-field, column: drop_point, label: Drop point }
```

```bash
GEOCODER_URL=https://geocoder.example.org/search   # a Nominatim-compatible search endpoint the operator runs
```

**An address question** (`inputType: address`) is a group named by its label holding one box per part asked, in this order: « Street », « Address line 2 », « City », « Region », « Postal code » and « Country » (French: « Rue », « Complément d'adresse », « Ville », « Région », « Code postal », « Pays »), each with its browser autofill hint (`address-line1`, `address-line2`, `address-level2`, `address-level1`, `postal-code`, `country-name`). `address.parts` asks fewer, still drawn in that order. The answer is one object holding the parts filled in, keyed `street`, `line2`, `city`, `region`, `postalCode` and `country`, and `latitude` and `longitude` when a suggestion was picked; an empty part is left out. It is stored in the submission and, through `submitTo.mapping` or a field of the same name, in a `json` column.

- **Required**: every part asked but `line2` must be filled, in the page and on the server, which names the question and the part: « Delivery address: enter the city ». A part longer than 200 characters, a key that is not a part, or a part sent as anything but text is refused naming the question.
- **Every road**: a JSON client, a step, a draft, an edit link and a page posted without JavaScript store the same object; a refused post draws each part again as posted. On the review step, in the answer copy and in a recall the address reads on one line: « 12 Rue de la Pantoufle Rêveuse, 75002 Paris, France ».

**Suggestions** (`address.autocomplete: true`, with `GEOCODER_URL` set) draw a search box above the parts, a combobox named « Search for an address » (« Rechercher une adresse »). From the third character typed, a pause of 300 milliseconds asks this server, never the geocoder, for at most five addresses, listed in a listbox under the box; the arrow keys move through them and Enter or a click picks one. A pick fills the parts, which stay editable, and keeps the suggestion's coordinates in the answer. `address.countries` (two-letter codes) narrows the suggestions to those countries. The code that draws the search box is loaded only on a page whose form asks for suggestions and whose operator set `GEOCODER_URL`.

- **The route**: `GET /api/forms/{name}/address-suggestions?q=…` answers `{ suggestions: [{ label, street, city, region, postalCode, country, latitude, longitude }] }`, best first. A query shorter than 3 or longer than 200 characters is answered 400. A form that does not exist, asks no address with suggestions, may not be answered by the caller (its access rules, its password, its countries) or whose operator set no `GEOCODER_URL` is answered 404, and the geocoder is not asked.
- **What the geocoder receives**: `GET {GEOCODER_URL}?q={typed text}&format=jsonv2&addressdetails=1&limit=5&accept-language={form language}`, plus `&countrycodes=fr,be` when the question names countries, with `Accept: application/json` and `User-Agent: Sovrium`. Nothing that identifies the respondent: no cookie, no `Authorization`, no `Referer`, no forwarded address, no trace header, not the respondent's own user agent or languages. The typed text is never written to the server's log.
- **What a suggestion is made of**: from each result of the geocoder, `label` is its `display_name`; `street` its house number and road; `city` its city, town or village; `region` its state; `postalCode` its postcode; `country` its country; `latitude` and `longitude` its `lat` and `lon`. A result without coordinates is dropped.
- **Rate**: 30 lookups a minute from one address on one form; the next is answered 429 with `Retry-After` in seconds and the geocoder is not asked. Another form has its own count.
- **Failure**: a geocoder that the outbound check refuses, that takes more than 3 seconds, that answers anything but a list, or that answers an error is answered 503 `{ "success": false, "error": "address_suggestions_unavailable", "message": "Address suggestions are unavailable.", "code": "SERVICE_UNAVAILABLE" }`, the same words whatever went wrong: never the geocoder's address, its status or its words. The respondent reads « Address suggestions are unavailable. Enter the address below. » (« Les suggestions d'adresse sont indisponibles. Saisissez l'adresse ci-dessous. ») in a polite status under the box, and the parts stay editable and sendable. Redirects from the geocoder are not followed.

**`GEOCODER_URL`** is read when the server starts. It is unset by default, and a Sovrium app then asks no geocoder: an address question draws its parts alone. It must be an `https://` address, or an `http://` address on this machine (`localhost`, `127.0.0.1` or `[::1]`), with no user name, password, query or fragment; otherwise the server refuses to start: « GEOCODER_URL must be an https:// address, or an http:// address on this machine (localhost, 127.0.0.1 or [::1]), with no query or fragment; got "http://geo.example.com/search" », and for an address carrying credentials, without echoing them: « GEOCODER_URL must not carry a user name or a password ». Every lookup goes through the outbound check: a geocoder that is, or resolves to, a loopback, private or link-local address is asked only when its host and port are listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, whatever `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` says.

**A location question** (`inputType: location`) is a group named by its label holding « Latitude » and « Longitude » number boxes and, once the page's script runs, a « Use my location » button (« Utiliser ma position ») that asks the browser for the device's position and fills both boxes. The answer is `{ latitude, longitude }`, and `accuracy` in whole metres when the device gave it. A latitude outside -90 to 90 or a longitude outside -180 to 180 is refused naming the question: « Drop point must be a latitude from -90 to 90 and a longitude from -180 to 180 ». A refused or failed device reading says « Your location could not be read. Enter it below. » in a polite status, the boxes staying editable. A table field bound to a `geolocation` column is drawn as a location question and writes the point. The page of a form asking a location allows the browser's location to the page itself (`Permissions-Policy: geolocation=(self)`); every other page keeps it denied.

**Refused when the config is read** (`sovrium validate` and `start` alike):

- « Form '{form}': question '{name}' sets address, which only an address question takes »
- « Form '{form}': question '{name}' sets address.countries without address.autocomplete »
- « Form '{form}': question '{name}' is an address, which submitTo.mapping can write only into a json column; '{column}' is {type} »
- « Form '{form}': question '{name}' is a location, which submitTo.mapping can write only into a geolocation column; '{column}' is {type} »

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                           | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-ADDRESS-001        | An address question is a group named by its label holding Street, Address line 2, City, Region, Postal code and Country with their autofill hints, stores the parts filled in as one object into a json column, asks only the parts listed, and reads Rue, Ville, Pays on a French page                             | ✅     |
| APP-FORMS-ADDRESS-002        | A required address left without its city is refused in the page and, from a JSON client, with 400 « Delivery address: enter the city », while a part longer than 200 characters or a key that is not a part is refused naming the question and nothing is stored                                                    | ✅     |
| APP-FORMS-ADDRESS-003        | Without JavaScript an address is posted and stored, a refused post draws each part again as posted, and the review step reads it on one line                                                                                                                                                                        | ✅     |
| APP-FORMS-ADDRESS-004        | A location question fills Latitude and Longitude from the device with « Use my location » and stores them with the accuracy, a refused device reading says it could not be read and the typed coordinates are stored, and a latitude of 91 is refused naming the question                                           | ✅     |
| APP-FORMS-ADDRESS-005        | A table field bound to a geolocation column is drawn as a location question and writes the point, and the page of a form asking a location allows geolocation to itself while a form without one keeps it denied                                                                                                    | ✅     |
| APP-FORMS-ADDRESS-006        | A server whose `GEOCODER_URL` is an http address on another machine, or carries a password, refuses to start with its sentence, the password never printed                                                                                                                                                          | ✅     |
| APP-FORMS-ADDRESS-007        | The suggestions route answers the geocoder's results mapped to the address parts, refuses a two-character query with 400 and a form asking no suggestions with 404, and the geocoder receives the typed text and the form's settings and none of the caller's cookie, forwarded address, trace header or user agent | ✅     |
| APP-FORMS-ADDRESS-008        | From one address, the 31st lookup within a minute on one form is answered 429 with Retry-After and the geocoder is not asked again, while another form of the app still answers                                                                                                                                     | ✅     |
| APP-FORMS-ADDRESS-009        | A geocoder on a loopback address not listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, or on a name resolving to a private address, is never contacted, even with private outbound allowed, and the route answers 503 with words naming neither its host nor its port                                               | ✅     |
| APP-FORMS-ADDRESS-010        | A geocoder slower than 3 seconds, or one answering an error with its own words, is answered 503 with the same fixed words in under 4 seconds, carrying nothing of the geocoder's answer                                                                                                                             | ✅     |
| APP-FORMS-ADDRESS-011        | Typing three characters into « Search for an address » lists the geocoder's suggestions, picking one with the keyboard fills the parts, which stay editable, and the stored answer carries the suggestion's coordinates; `countries` narrows the lookup to those countries                                          | ✅     |
| APP-FORMS-ADDRESS-012        | When the geocoder cannot answer, the respondent reads « Address suggestions are unavailable. Enter the address below. » under the search box, types the parts and sends the form, and the address is stored                                                                                                         | ✅     |
| APP-FORMS-ADDRESS-013        | Without `GEOCODER_URL` an address asking suggestions draws its parts with no search box and the route answers 404; with it, the code that draws the search box is loaded only on a page whose form asks for suggestions                                                                                             | ✅     |
| APP-FORMS-ADDRESS-014        | `address` on a question that is not an address, `countries` without `autocomplete`, and an address or a location mapped into a column of another type are each refused when the config is read, naming the form and the question                                                                                    | ✅     |
| APP-FORMS-ADDRESS-015        | A page placing a form that asks a location allows geolocation to itself while a page placing a form without one keeps it denied, and the frame the embed launcher opens on another site delegates it, so « Use my location » fills the spot on the page and in the frame                                            | ✅     |
| APP-FORMS-ADDRESS-016        | Suggestions on a form past its closing time or before its opening time get the not-found answer of a form that does not exist, and the geocoder is not asked                                                                                                                                                        | ✅     |
| APP-FORMS-ADDRESS-017        | The typed text is measured and forwarded without its surrounding spaces, so three spaces are refused with 400 and never reach the geocoder, and no answer of the suggestions route is kept by a cache                                                                                                               | ✅     |
| APP-FORMS-ADDRESS-018        | Suggestions on a form that has reached its `maxSubmissions` cap get the not-found answer of a form that does not exist, and the geocoder is not asked                                                                                                                                                               | ✅     |
| APP-FORMS-ADDRESS-REGRESSION | A shop takes a delivery address picked from the operator's geocoder and a drop point read from the device                                                                                                                                                                                                           | ✅     |

### Inspiration

Typeform's address question (address, line 2, city, state, postal code, country, each optional or required), Fillout's address field with its parts, its Google Maps autocomplete and its location coordinates. Sovrium asks the operator's own geocoder, through its server, so the respondent's browser contacts no map vendor and no key is shipped to it; any Nominatim-compatible service fits, an OpenStreetMap Nominatim the operator runs among them.

### Out of Scope

- A map to pick a point on, and a map drawn under a location.
- Address validation against a postal register, and a structured postal format per country.
- A geocoder that is not Nominatim-compatible, a key for one, and a cache of lookups.
- An address bound to several text columns of a table; it is stored whole in a `json` column.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/standalone.ts`; the wire contract in `src/domain/models/api/forms/forms.ts`
- **Environment**: the `geocoder` module beside `src/domain/models/process-env/map-tiles.ts`, which it mirrors, with its line in `.env.example`
- **Egress**: `src/application/ports/services/outbound-http.ts` with `listedPrivateHostsOnly`, `followRedirects: false`, `wholeDeadline` and a 3,000 millisecond deadline
- **Route**: beside `src/presentation/api/forms/routes.ts`, with the form's access gate (`src/presentation/api/forms/access-gate.ts`)
- **Renderer**: `src/presentation/render/forms/form-standalone-field.ts`, `form-field-elements-typed.tsx`, `form-table-field.ts`; the search box is a lazy island
- **Permissions**: `src/infrastructure/server/middleware/security-headers.ts`
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`
- **Decision**: [DEC-1543](../../decisions.md) points 2 to 4
- **E2E Spec**: `specs/forms/address-and-location-questions.spec.ts`

- **Related**: [question-types.md](./question-types.md), [date-time-questions.md](./date-time-questions.md)

---

## Coverage Summary

| User Story                              | Title                                                                                     | Spec Count | Status   |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-ADDRESS-AND-LOCATION-QUESTIONS | A Form Asks an Address in Its Parts, Suggested by the Operator's Geocoder, and a Location | 18         | Complete |
| **Total**                               |                                                                                           | **18**     |          |
