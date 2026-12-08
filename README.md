# Redports

Your Red61 sales report, on your phone.

If you run shows on Red61, you know the drill: log in on a laptop, open the Full Sales report, squint. Redports skips all that. Connect a report once and you get live figures every time you open the app, plus a daily update by push notification or Telegram at a time you pick.

It's built for producers, venue teams and box office folk who want the numbers between shows, not just at a desk.

> Redports isn't affiliated with or endorsed by Red61. It reads the same shareable report you'd open in a browser, with the login you give it.

## What it does

- **Live figures.** Open a report and Redports fetches it fresh from Red61. Nothing is kept on the server. Your history builds up on your own device instead.
- **A daily update, your way.** Per report, choose app notifications, Telegram, both or neither. Pick the time and time zone, and whether you want it every day or only when sales have changed.
- **Telegram, if you want it.** Link your account once and ask the bot for any report, any time.
- **Installs like an app.** It's a web app you add to your home screen. No app store needed.
- **Lock-screen privacy.** You can hide the sold count or the money from notifications.

Red61 passwords are encrypted before they're stored and never sent back to the browser. Every table is locked down with row level security.

## How it fits together

```mermaid
flowchart TD
    Browser[Phone or browser] -->|sign in, manage reports| Web
    TG[Telegram] -->|webhook| Web
    subgraph cf [Cloudflare Workers]
        Web["apps/web<br/>SvelteKit: site, dashboard, API"]
        Ingest["apps/ingest<br/>15-minute cron + queues"]
    end
    Web --> Supabase[(Supabase<br/>Postgres + Auth)]
    Ingest --> Supabase
    Web -->|live fetch| Red61[Red61 report]
    Ingest -->|daily fetch| Red61
    Ingest -->|Web Push| Browser
    Ingest -->|messages| TG
    Web -->|tips, optional| Stripe
```

- **`apps/web`**: the SvelteKit app, run as one Cloudflare Worker. Marketing page, sign-in, dashboard, the JSON API the dashboard calls, and the Telegram and Stripe webhooks.
- **`apps/ingest`**: a small Worker with no web routes. Every 15 minutes it works out which reports are due their daily update, fetches each one from Red61 once and sends it on. A daily check at 09:41 UTC flags missed sends and tidies up old push subscriptions.
- **`packages/core`**: shared TypeScript used by both. The Red61 fetcher and parser, message formatting, the Telegram client, Web Push, encryption, tip amounts and the report limit. No framework, no Node-only APIs.
- **`supabase/`**: the database schema (one migration), the seed, the auth email templates and the local CLI config.

## What's in the repo

```
redports-app/
├── apps/
│   ├── web/            SvelteKit app (site, dashboard, API, webhooks)
│   └── ingest/         Cron + queue Worker for daily updates
├── packages/
│   └── core/           Shared TypeScript
├── supabase/
│   ├── migrations/     The schema
│   ├── templates/      Auth emails
│   ├── seed.sql        Example currency overrides
│   └── config.toml     Local Supabase settings
├── scripts/            Key generation, email template sync, Telegram bot photo
├── docs/
│   └── SELF_HOSTING.md Running your own copy, start to finish
├── PRODUCT.md          Who it's for and how it should feel
└── DESIGN.md           How it looks
```

## Running it locally

You'll need Node 20+, pnpm and the [Supabase CLI](https://supabase.com/docs/guides/cli).

```bash
pnpm install
supabase start
supabase db reset        # applies supabase/migrations and supabase/seed.sql
```

Then set up the web app's env files and start it:

```bash
cp apps/web/.env.example apps/web/.env              # PUBLIC_SUPABASE_* from `supabase status`
cp apps/web/.dev.vars.example apps/web/.dev.vars    # server secrets
pnpm dev
```

The ingest Worker is optional locally. `pnpm dev:ingest` runs it under `wrangler dev` if you want to poke at it.

Tests and type checks run across every package:

```bash
pnpm test
pnpm typecheck
```

## Deploying your own

Everything you need is in [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md): Supabase, Cloudflare, the keys to generate, Telegram, and the optional tip jar. Have a read of the [licence](#licence) first. You're welcome to run Redports for yourself, but not as a public service.

## A few rules the code sticks to

- **No sales figures on the server.** Live views and daily updates fetch from Red61 and throw the numbers away once they're shown or sent. "Only when sales change" reports keep a keyed fingerprint (an HMAC), never the figures. The `message_log` table holds summaries, not numbers.
- **The browser can't touch server-only fields.** Users talk to the database with their own token. Row level security scopes everything to `auth.uid()`, and the `enforce_report_user_writes` trigger stops users changing credentials or the server's bookkeeping. It also enforces the report limit.
- **Every database function is locked down.** Each one is revoked from `public`, `anon` and `authenticated` and granted to `service_role` only where needed. New migrations should do the same.
- **Secrets stay out of git.** `.env` and `.dev.vars` are ignored. Only the `.example` files are committed.
- **Webhooks are verified.** Stripe signatures are checked, and Telegram must send the right secret-token header.
- **Telegram links are single-use.** Link tokens are random, stored only as a SHA-256 hash, expire after 15 minutes and work once.

## When things go wrong

| What you see | What's probably up | What to do |
|---|---|---|
| A report says its password was rejected | The Red61 password changed | Re-enter it on the report page. Redports stops fetching until you do, so it can't lock you out of Red61. |
| No daily update | The report is paused, no channel is on, the time hasn't come round yet in that time zone, it's on "Only when sales change" and nothing changed, or there's no device or Telegram link to send to | Check the report's Updates card. The status lines underneath say which. |
| The Telegram webhook returns 401 | `TELEGRAM_WEBHOOK_SECRET` doesn't match what you gave `setWebhook` | Set them to the same value and run `setWebhook` again. |
| The bot ignores `/start` | Stale webhook, wrong bot username or an expired link | Check `getWebhookInfo`, check `TELEGRAM_BOT_USERNAME`, and get a fresh link from Account → Telegram. |
| The Stripe webhook returns 400 | Wrong signing secret | Copy the signing secret from Stripe again and update the Worker secret. |
| `platform.env is unavailable` locally | Running plain Vite instead of the Cloudflare dev setup | Use `pnpm dev`, and make sure `apps/web/.dev.vars` exists. |
| `CRED_ENCRYPTION_KEY must decode to 32 bytes` | The key isn't 32 bytes of base64 | Make a new one with `openssl rand -base64 32` and set it on both Workers. |
| `/dashboard/admin` gives a 403 | Your account isn't an admin | Set `profiles.is_admin = true` for your user and sign in again. |
| A broadcast is queued but nothing arrives | Missing queue or consumer binding | Create the `redports-broadcasts` queues, redeploy both Workers and check `broadcast_deliveries`. |

## Licence

Redports is source-available under the [Redports Personal Use Licence](LICENSE). In short: you can run your own copy for yourself or your organisation's own shows, change it, and share it for free under the same terms. You can't run it as a public website or app, charge for it, or use the Redports name for your copy. Because of those limits it isn't "open source" in the strict OSI sense. If you want to do something the licence doesn't cover, get in touch.
