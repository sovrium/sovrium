# Form Words in Other Languages

> A form's buttons, progress line, refusals and mails ship in forty-two languages, picked by the page's language, and any of them can be reworded.

Use when the person asks: "the form buttons should be in German", "change the Submit wording", "rename the required-fields line", "does the form work in Arabic?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: fr
  supported: [{ code: fr, label: Français }]
  translations: { fr: { sovrium.form.requiredLegend: 'Les champs marqués * sont obligatoires' } }
forms:
  - id: 1
    name: contact
    title: Contact
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
```

## Constraints

- Reword any shipped word per language under `sovrium.<key>`; the required-fields line is `sovrium.form.requiredLegend`.
- Shipped: Afrikaans `af`, Arabic `ar`, Bengali `bn`, Bulgarian `bg`, Catalan `ca`, Chinese simplified `zh`, Croatian `hr`, Czech `cs`, Danish `da`, Dutch `nl`, English `en`, Estonian `et`, Finnish `fi`, French `fr`, German `de`, Greek `el`, Hebrew `he`, Hindi `hi`, Hungarian `hu`, Indonesian `id`, Italian `it`, Japanese `ja`, Korean `ko`, Latvian `lv`, Lithuanian `lt`, Malay `ms`, Norwegian Bokmål `nb`, Persian `fa`, Polish `pl`, Portuguese (Brazilian usage) `pt`, Romanian `ro`, Russian `ru`, Serbian Cyrillic `sr`, Slovak `sk`, Slovenian `sl`, Spanish `es`, Swedish `sv`, Thai `th`, Turkish `tr`, Ukrainian `uk`, Urdu `ur`, Vietnamese `vi`.
- A regional code reads its language: `nb-NO` and `no` read `nb`. Portuguese serves `pt-BR` and `pt-PT` alike.
- Other languages read the app's fallback language, then its default, then English. `sovrium validate` lists them in one `form-words-fallback` notice per language; it never refuses the config.
- Held until a native speaker reviews them: Irish, Swahili, Filipino, Icelandic. Traditional Chinese, Serbian in Latin script, Norwegian Nynorsk and a locale naming another script (`ms-Arab`) read the fallback too.
- A form's own page opened with no `?lang=` reads in the language chosen in the app: the signed-in account's, else the one the browser remembers, else the app's default. The browser's own language changes nothing.
- An Arabic, Hebrew, Persian or Urdu page declared `direction: rtl` mirrors the form.

## Prove it live

Open the form under a German page: the submit button and the required-fields line read in German.
