# Quoting Answers & Input Masks

> Print an earlier answer in a later question's text with `{{name}}`, and give a text or phone answer a fixed format with `mask`.

Use when the person asks: "say Thanks, Marie in the next question", "use their first name in the form", "phone numbers in the 06 12 34 56 78 format", "the reference must look like AB-1234".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: registration
    title: Registration
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: first_name, inputType: short-text, label: Your first name }
      - kind: standalone
        name: dietary_needs
        inputType: long-text
        label: 'Thanks, {{first_name|there}}. Any dietary needs we should plan for?' # fallback after the bar
      - { kind: standalone, name: phone, inputType: phone, label: Phone, mask: '## ## ## ## ##' }
```

## Constraints on quotes

- `{{first_name}}` works in a `label`, `helpText`, or a step's `title` or `description`, and follows the answer as it is typed, across steps too. A choice prints its option's label.
- An answer is printed as plain text, never markup. A `$t:` key is translated first, so the translation keeps the braces.
- Refused, naming the form, the field and the name: a name that is not a field of the form, or the field carrying the text; a field with no text to print (matrix, attachment, checkbox, JSON column, link to other records, signature); a quote inside a markdown link or image address; a fallback holding a brace or a bar.

## Constraints on masks

- `#` is a digit, `@` a letter, `*` either, and `\` makes the next character literal; other characters are written for the respondent. The answer is stored as shown.
- Put a country code in the mask as a literal (`+33 # ## ## ## ##`), or browser autofill fills its digits into the first places.
- An answer that does not fill the mask answers `400`, naming the field and the format; on a multi-step form, Next refuses it before leaving the step.
- Refused when read: a mask on a question that is not `short-text` or `phone` (or a `single-line-text` or `phone-number` column), with no `#`, `@` or `*`, or longer than 64 characters.

## Prove it live

Type Marie on `/forms/registration`: the next label reads "Thanks, Marie."; a phone of 9 digits is refused.
