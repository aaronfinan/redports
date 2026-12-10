# Running your own Redports

This takes you from an empty Cloudflare and Supabase account to a working copy. Budget an hour or so the first time. Most of it is copying keys from one dashboard into another.

Before you start, a quick reminder of the [licence](../LICENSE): your copy is for you, or for your organisation's own shows. Don't open it up to the public, don't charge for it, and give it your own name.

## What you'll need

- A **Cloudflare** account, for the two Workers and their queues. Check Cloudflare's current pricing for Queues on your plan.
- A **Supabase** project. The free tier is plenty for one person or a small team.
- Node 20+, pnpm, the [Supabase CLI](https://supabase.com/docs/guides/cli) and `wrangler` (it comes with the repo, so `npx wrangler` works).
- Optional: a **Telegram** bot, if you want updates there as well as push notifications.
- Optional: **Stripe**, only for the tip jar. Skip it and the tip jar is hidden.
- Optional: your own domain. A `workers.dev` address works fine to begin with.

## 1. Make it yours

A few things point at the original deployment. Change them before you deploy anything.

- `apps/web/wrangler.jsonc` and `apps/ingest/wrangler.jsonc`: set `account_id` to your Cloudflare account ID, or delete the line and let `wrangler` ask. Set `PUBLIC_SITE_URL` (web) and `SITE_URL` (ingest) to your address.
- `supabase/config.toml`: `site_url` and `additional_redirect_urls`.
- `packages/core/src/fair-use.ts`: `SUPPORT_EMAIL`.
- The name. Search for `Redports` and `redports.app` across `apps/web/src`, `apps/web/static/manifest.webmanifest`, `packages/core/src/email.ts` (then regenerate `supabase/templates`, see the top of `packages/core/test/email-templates.test.ts`) and `packages/core/src/messages`, and swap in your own.

## 2. Generate your keys

Make these once and keep them in a password manager. They don't go in git.

```bash
openssl rand -base64 32              # CRED_ENCRYPTION_KEY: encrypts Red61 passwords
openssl rand -base64 32              # FINGERPRINT_KEY: for "Only when sales change"
openssl rand -hex 32                 # TELEGRAM_WEBHOOK_SECRET (if using Telegram)
node scripts/generate-vapid-keys.mjs # VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY for push
```

`CRED_ENCRYPTION_KEY` goes on both Workers and must be the same on each. If you lose it, every saved Red61 password has to be entered again.

## 3. Set up Supabase

Create a project, then link it and push the schema:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

That runs everything in `supabase/migrations/`, in order: every table, the daily-send view, the functions, row level security and grants. `supabase/seed.sql` has a few example currency overrides for Red61 hostnames. You don't need them, because currency is worked out from the hostname anyway.

In the Supabase dashboard:

1. **Authentication → URL Configuration.** Site URL is your address. Add `https://<your-address>/**` to the redirect URLs. Keep `localhost` addresses out of a live project's list.
2. **Authentication → Sign In / Providers.** Set the minimum password length to 12 and require lowercase, uppercase letters and digits, so Supabase matches the rule the sign-up form checks. Turn on secure password change. If your copy is just for you, turn off sign-ups once your account exists.
3. **Authentication → Emails → Notifications.** Turn on the emails for a changed password, a changed email address and an added or removed authenticator app, so people hear about changes to their account.
4. **Authentication → Emails → SMTP.** Supabase's built-in email is heavily rate-limited, so plug in your own provider. Anything that speaks SMTP will do. `supabase/config.toml` shows the settings used with Cloudflare Email Service if you want a starting point.
5. **Authentication → Passkeys.** Optional. Turn on passkey sign-in, set the relying party ID to your domain (for example `redports.example.com`, no `https://`) and the origin to your address. Changing the ID later makes every saved passkey stop working. Supabase doesn't email anyone when a passkey is added; the web Worker does if it has a `send_email` binding named `EMAIL` (Cloudflare Email Service) that can send from `no-reply@` your domain. Without one, passkeys still work but nobody is told when one is added.
6. **Email templates.** Push the branded ones in `supabase/templates/`:

   ```bash
   SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=... node scripts/sync-supabase-email-templates.mjs
   ```

   Make a personal access token at supabase.com/dashboard/account/tokens.
7. **Keys.** Copy the project URL, the publishable (anon) key and the secret (service role) key. You'll need all three in a minute. The secret key is server-only. Never put it in `.env` or anywhere the browser can see.

## 4. Set up Cloudflare

Log in and create the queues:

```bash
npx wrangler login
for q in redports-report-checks redports-broadcasts redports-push-sends; do
  npx wrangler queues create "$q"
  npx wrangler queues create "$q-dlq"
done
```

### The ingest Worker

```bash
cd apps/ingest
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put CRED_ENCRYPTION_KEY
npx wrangler secret put FINGERPRINT_KEY
npx wrangler secret put VAPID_PUBLIC_KEY
npx wrangler secret put VAPID_PRIVATE_KEY
npx wrangler secret put VAPID_SUBJECT          # mailto:you@example.com
npx wrangler secret put TELEGRAM_BOT_TOKEN     # if using Telegram
cd ../..
pnpm build:core
pnpm deploy:ingest
```

### The web Worker

The web app needs some public values at build time. Fill in `apps/web/.env` with your production values:

```bash
PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
PUBLIC_SUPABASE_ANON_KEY=<publishable key>
PUBLIC_SITE_URL=https://<your-address>
PUBLIC_VAPID_PUBLIC_KEY=<same as the ingest Worker's VAPID_PUBLIC_KEY>
PUBLIC_TURNSTILE_SITE_KEY=                     # leave empty unless you set up CAPTCHA (step 7)
```

Then the secrets, and deploy:

```bash
cd apps/web
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put CRED_ENCRYPTION_KEY
npx wrangler secret put TELEGRAM_BOT_TOKEN       # if using Telegram
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET  # if using Telegram
npx wrangler secret put TELEGRAM_BOT_USERNAME    # if using Telegram, without the @
cd ../..
pnpm build
pnpm deploy:web
```

If you want a custom domain, add it under Workers & Pages → your web Worker → Settings → Domains & Routes.

### Deploying from GitHub instead (optional)

You can hook the web Worker up to Cloudflare Workers Builds so every push to `main` deploys it:

| Setting | Value |
|---|---|
| Root directory | `/` (the repo root, so the workspace builds) |
| Build command | `pnpm run build` |
| Deploy command | `cd apps/web && npx wrangler deploy` |
| Build watch paths | include `*`, exclude `*.md`, `docs/*`, `apps/ingest/*` |
| Build variables | the five `PUBLIC_*` values from `.env` above |

The `PUBLIC_*` values are baked in at build time, so changing one needs a fresh build. You can set up a second trigger for the ingest Worker the same way, watching `apps/ingest`, `packages` and `pnpm-lock.yaml`.

## 5. Sign up and make yourself admin

Open your address, sign up and confirm your email. Then in the Supabase SQL editor:

```sql
update public.profiles set is_admin = true where email = 'you@example.com';
```

Sign out and back in, and the admin pages appear under Account. From there you can raise anyone's report limit (10 by default) and send broadcasts, to the app and Telegram or by email. Email broadcasts need a `send_email` binding named `EMAIL` on the ingest Worker that can send from `no-reply@` your domain; an email is either feature news, which links to a page where people can turn it off, or a service notice (outages, maintenance), which reaches everyone.

## 6. Telegram (optional)

1. Make a bot with [@BotFather](https://t.me/botfather). Keep the token, and note the username.
2. Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` and `TELEGRAM_BOT_USERNAME` on the web Worker, and `TELEGRAM_BOT_TOKEN` on the ingest Worker (step 4).
3. Point Telegram at your web Worker. The `secret_token` must match `TELEGRAM_WEBHOOK_SECRET` exactly:

   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{
       "url": "https://<your-address>/api/webhooks/telegram",
       "secret_token": "<TELEGRAM_WEBHOOK_SECRET>",
       "allowed_updates": ["message", "callback_query"]
     }'
   ```

4. Give the bot a face. `pnpm bot:setup` uploads `apps/web/static/logo-bot.png`, reading the token from `apps/web/.dev.vars` or your environment. `pnpm bot:set-photo <url-or-path>` does the same with any image. BotFather's `/setdescription` and `/setcommands` are worth a minute too.

Linking only works in a private chat with the bot. Links expire after 15 minutes and work once.

## 7. CAPTCHA on sign-in (optional)

If your copy is just for you, you can skip this. If you've got a few people signing up, Cloudflare Turnstile keeps the bots out.

1. Cloudflare → Turnstile → add a widget for your hostname, mode **Managed**.
2. Put the site key in `PUBLIC_TURNSTILE_SITE_KEY`, rebuild and deploy the web app. Do this first, or sign-in breaks in step 3.
3. Supabase → Authentication → Attack Protection: turn on CAPTCHA, provider Turnstile, and paste the secret key.

## 8. The tip jar (optional)

The tip jar takes one-off and monthly tips through Stripe Checkout. On your own copy you probably don't need it. Leave the Stripe settings out and it disappears: no tip buttons, no prompts, nothing about tips on the home or privacy pages or in the bot, and the tip routes return 404. It only switches on once all three Stripe values below are set.

If you do want it:

1. In Stripe, create a Product called **Tip** and copy its `prod_...` ID.
2. Add a webhook endpoint at `https://<your-address>/api/webhooks/stripe` for `checkout.session.completed`, `invoice.paid`, `customer.subscription.updated` and `customer.subscription.deleted`. Pin its API version to `2025-02-24.acacia`, which is the version the code is written against (`apps/web/src/lib/server/stripe.ts`).
3. In the Customer Portal settings, allow cancelling subscriptions and updating the payment method, and nothing else.
4. On the web Worker, set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_TIP_PRODUCT_ID`.

## 9. Check it works

- Your address loads, and `/dashboard` sends you to the login page when signed out.
- Sign up: the email arrives, and the link signs you in.
- Add a report. Live figures load and step 2 (Delivery) appears.
- Turn on notifications for this device and press **Send test**.
- `npx wrangler tail redports-ingest` shows the 15-minute cron running without errors.

## Keeping it running

**Updating.** Pull the latest code. Apply any new migrations with `supabase db push`, then deploy ingest, then web. Always in that order, so the database is ready before the code that needs it.

**Watching.** `npx wrangler tail redports-ingest` shows what the daily sends are up to. Things to look out for: `dlq_messages` (something failed three times), `daily_send_missed` (from the 09:41 UTC check) and `push_endpoint_rejected`. Alerts on the three dead-letter queues are a good idea.

**Rotating secrets.**

| Secret | Where it lives | How to rotate |
|---|---|---|
| `CRED_ENCRYPTION_KEY` | Both Workers (same value) | Not quick. Every stored Red61 password is encrypted with it, so you'd need to re-encrypt them, or ask everyone to re-enter their password. |
| `SUPABASE_SERVICE_ROLE_KEY` | Both Workers | Make a new secret key in Supabase, update both Workers, then revoke the old one. |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` | Ingest, plus the web build's `PUBLIC_VAPID_PUBLIC_KEY` | Make a new pair. Keep the old one as `VAPID_PREVIOUS_PUBLIC_KEY` / `VAPID_PREVIOUS_PRIVATE_KEY` on ingest until devices have re-subscribed, which they do on their next visit. |
| `FINGERPRINT_KEY` | Ingest only | Replace it. Every "Only when sales change" report will send once more. |
| `TELEGRAM_BOT_TOKEN` | Both Workers | `/revoke` in BotFather, update both Workers, run `setWebhook` again. |
| `TELEGRAM_WEBHOOK_SECRET` | Web | New random value, update the Worker, run `setWebhook` again. |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | Web | Roll them in Stripe and update the Worker. |

## Every setting in one place

### Web Worker (`apps/web`)

| Name | Kind | What it's for |
|---|---|---|
| `PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY` | Build-time | The browser and server Supabase client |
| `PUBLIC_SITE_URL` | Build-time, and a var in `wrangler.jsonc` | Links in emails, Stripe and Telegram |
| `PUBLIC_VAPID_PUBLIC_KEY` | Build-time | The key browsers subscribe to push with |
| `PUBLIC_TURNSTILE_SITE_KEY` | Build-time | The CAPTCHA widget. Empty means none |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Secret | Server-side database access |
| `CRED_ENCRYPTION_KEY` | Secret | Encrypting Red61 passwords |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` | Secret | Telegram |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_TIP_PRODUCT_ID` | Secret | The tip jar |
| `EMAIL` | `send_email` binding (optional) | The "passkey added" email |

### Ingest Worker (`apps/ingest`)

| Name | Kind | What it's for |
|---|---|---|
| `SITE_URL` | Var in `wrangler.jsonc` | Links in notifications |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Secret | Reading due reports, recording sends |
| `CRED_ENCRYPTION_KEY` | Secret | Decrypting Red61 passwords (same as web) |
| `FINGERPRINT_KEY` | Secret | "Only when sales change" |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Secret | Sending push notifications |
| `VAPID_PREVIOUS_PUBLIC_KEY`, `VAPID_PREVIOUS_PRIVATE_KEY` | Secret, rotation only | Old devices during a key change |
| `TELEGRAM_BOT_TOKEN` | Secret | Telegram daily updates |
| `EMAIL` | `send_email` binding (optional) | Broadcasts sent by email |
