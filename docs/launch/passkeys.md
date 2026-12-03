# Passkeys (Google stays primary)

## How it works

- **Sign-in page.** Clerk's `<SignIn/>` already runs on `/signin`. When passkeys are on in the dashboard, it shows "Use passkey instead" and passkey autofill. No code change was needed [S39].
- **Account page.** `/account` now has an **Add a passkey** button (`server/src/auth.ts`, `PASSKEY_JS`) that calls `Clerk.user.createPasskey()`. The button appears only when all of these hold:
  - the person is signed in to Clerk;
  - the browser supports WebAuthn;
  - Clerk's environment doesn't report passkeys as off. If Clerk doesn't say either way, the button shows, and a failure explains itself ("Passkeys aren't switched on for yapping yet. Keep using Google.").
- **Managing passkeys.** "Manage how you sign in" still opens Clerk's profile, where people rename and remove passkeys [S40].
- **Google sign-in** is untouched. A passkey can only be created after signing up, so Google stays the way in for new people [S35].

## What the founder does (Clerk dashboard)

1. **Check the plan.** Passkeys in **production need Clerk Pro**; in development they're free [S35, S36, S37]. If yapping is on the free plan, either upgrade or leave passkeys off. The page degrades gracefully either way.
2. Open the Clerk dashboard and select the **production** instance.
3. Go to **User & authentication** › Passkeys (shown as "Sign-in with passkey") and switch it **on**. Allow autofill, and show the sign-in button [S38].
4. Leave **Google** on as it is.
5. Test:
   - Sign in with Google at https://yap.luqmaan.dev/account and click **Add a passkey**. Touch ID should prompt you.
   - Sign out, then on `/signin` pick "Use passkey".

## Limits

- Passkeys are tied to the domain they were made on (`yap.luqmaan.dev` and its subdomains). They won't carry over if yapping moves to a new domain [S35].
- Each person can have up to 10 [S35].
- Not verified on this branch: a real passkey ceremony. Tests use a fake Clerk key, so the button is checked only by reading the code.

## Sources

- S35 [Clerk: sign-up and sign-in options](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options) (undated, retrieved 2026-12-03)
- S36 [clerk.com/pricing](https://clerk.com/pricing) (undated, retrieved 2026-12-03)
- S37 [Clerk changelog: passkeys GA](https://clerk.com/changelog/2024-07-24-passkeys-ga) (2024-07-24)
- S38 [Clerk: custom passkey flow](https://clerk.com/docs/guides/development/custom-flows/authentication/passkeys) (undated)
- S39 [Clerk SignIn component](https://clerk.com/components/sign-in) (undated)
- S40 [Clerk UserProfile component](https://clerk.com/components/user-profile) (undated)
