# Built-In Sign-In Page

> The sign-in page the engine serves when sign-in is on and the app declares no page at the sign-in path, and how to reword or replace it.

Use when the person asks: "I never made a login page, where do users sign in?", "change the title of the sign-in page", "translate the login page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
languages:
  default: fr
  supported: [{ code: fr, locale: fr-FR, label: Français }]
  translations:
    fr:
      sovrium.signInPage.title: Accès à l’atelier
```

## What it shows

- It speaks the app's default language, with the ways in the app enables: single sign-on and social providers, a passkey, email and password, a sign-in link, and the two-step code form.
- An open app adds a sign-up form; a closed one says to ask the administrator.
- Its password form links to your reset page when one exists and `SMTP_HOST` is set.

## Constraints

- Opened directly, it signs the user in to `auth.landingPath`, else to `/`, and so does a code typed there.
- A page you declare at the sign-in path (`auth.loginPage`, `/login` unless set) replaces it. `sovrium validate` and the server's start warn while the engine's page is served.
- Reword it under `sovrium.signInPage.<key>`: `title`, `sendLink`, `secondStep`, `signUp` and `signUpClosed`. The forms keep their own `auth.*`, `passkey.*`, `sso.*` and `twoFactor.*` words.

## Prove it live

`sovrium validate` warns that the engine's sign-in page is served; `/login` shows the page with its title in the app's default language.
