# Your Console Profile

> What an operator sets on `/_admin/profile`: the console's language, two-step verification, and the operator emails they receive.

Use when the person asks: "put the admin in French", "turn on two-step login for my account", "stop the automation failure emails", "send me a weekly summary of the app".

## Operation

No operation ships for this yet: edit the config below.

## Config

Each operator sets these on their own profile; two-step verification also needs `auth.twoFactor`:

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  twoFactor: true # offers Two-step verification on every operator's profile
```

## Constraints

- **Language** saves English or French on your account at once, even if your app declares neither. The console ignores the browser's language; the app keeps its own `languages`.
- **Two-step verification**, when `auth.twoFactor` is on: confirm your password, scan the QR code, type the first code, then save the recovery codes, shown once.
- **Notifications** holds **Automation alerts** (failures, timeouts, restarts, pauses and the hourly summary) and **Weekly summary**. Both start on and save as you flip them.
- Only admin-tier accounts receive these emails, and every one links back to the profile.
- The weekly summary goes out Mondays at 08:00 in the operator timezone, with counts and names only, never a record value or an email.
- Instance-wide settings are environment variables: `SOVRIUM_NOTIFY_TO`, `SOVRIUM_NOTIFY_AUTOMATIONS`, `SOVRIUM_NOTIFY_DIGEST` and `SOVRIUM_NOTIFY_DIGEST_CRON`. See **Operator Notifications**.
- `/_admin/gdpr` is your own data export and account erasure.

## Prove it live

Open `/_admin/profile`, pick **Français**, and the sidebar reads in French on the next page. With `twoFactor: true`, the page offers **Two-step verification**.
