# Redports: how it looks

The tokens live in `apps/web/src/lib/styles/tokens.css` and the shared component styles in `app.css`. This page is the why behind them.

## The idea

Picture someone in a bright foyer between shows, glancing at their phone. Or at a sunny desk doing the admin. That's who the screens are for, so:

- The background is a clean, almost colourless white that stays readable in bright light. Not dark mode by default, and not the cream or sand look every app seems to have now.
- There's one accent colour, **oxblood**, and it only shows up where you need to notice something.
- It's a product, not a campaign. The screens get out of the way of the numbers.

Notifications and Telegram messages count as screens too. They're designed for their own limits, not squeezed down from the web app.

## Colour

| Token | Name | Used for |
|---|---|---|
| `--color-bg` | Foyer White | The page |
| `--color-surface` | Pure White | Panels, cards, inputs, the sidebar. One step brighter than the page, so no shadow is needed |
| `--color-surface-sunken` | Hush Grey | Callouts and empty states |
| `--color-border` | Soft Line | Card edges and dividers |
| `--color-border-strong` | Strong Line | Inputs and secondary buttons, so things you can tap have a clearer edge |
| `--color-ink` | Box Office Ink | Main text. A warm near-black that sits nicely with the oxblood |
| `--color-ink-muted` | Ink Muted | Labels and helper text |
| `--color-ink-faint` | Ink Faint | Timestamps, placeholders, disabled text |
| `--color-accent` (+ `-hover`, `-active`, `-tint`) | Oxblood | Primary buttons, the "Red" in the wordmark, the current tab |
| `--color-success` (+ `-tint`) | Sold Green | Daily update on, things going well |
| `--color-warning` (+ `-tint`) | Hold Amber | Needs setting up, worth a look |
| `--color-danger` (+ `-tint`) | Failed Red | Failed checks, delete buttons, form errors |

**Go easy on the oxblood.** Primary actions, the current selection and status only. Never a decorative fill or a gradient. If you're reaching for it a third time on one screen, it's decoration.

Failed Red and Oxblood are deliberately different, so "this is the brand" and "this went wrong" never get mixed up.

## Type

One family throughout: the system sans stack (`--font-sans`). Contrast comes from size and weight, not from pairing fonts. Monospace (`--font-mono`) is only for bot commands on the Help page, where it means "type exactly this".

The one exception is the Teho credit's wordmark, which loads a tiny subset of Young Serif for just those four letters.

- **Hero**: the landing page headline only.
- **Title**: page headings.
- **Body**: everyday text and table cells. Long prose is capped at a comfortable line length (`.prose`).
- **Label**: form labels, nav links, buttons.

Keep the hero and title sizes off data screens, buttons and tables.

## Depth

Flat. Panels are a 1px Soft Line border on Pure White, and that's it. If something needs to stand out, change its background a step rather than adding a shadow.

The one shadow (`--shadow-overlay`) is for the phone mockup on the landing page, because it's meant to look like a real phone, and for overlays.

## Components

**Buttons** all share the same `--radius-md` corners.

- *Primary*: oxblood fill. Darkens on hover, presses down 1px.
- *Secondary*: white with a strong border. On hover the border and text turn oxblood.
- *Ghost*: no fill, muted text. For quiet actions like Rename, Cancel or Log out on all devices.
- *Danger*: outlined in Failed Red. Only for things like deleting a report.
- *Disabled*: 55% opacity. Same colours, no press.
- On touch screens every button is at least 44px tall.

One oxblood button per screen. Inside a card, channel actions (Turn on notifications, Open Telegram) are secondary, and Save or Finish setup is the primary.

**Badges** are pills with a word in them ("On", "Check failed", "Needs setup"). Colour never carries the meaning by itself.

**Cards.** Report cards are white with a Soft Line border and `--radius-lg` corners. The main area opens the report, and the footer opens its Updates. Status lines pair a dot with words. Collapsible settings cards show the title on the left and the current value on the right, start closed, and get a "Needs setup" badge when something needs doing. No cards inside cards.

**Inputs.** White, strong border, `--radius-md`. When focused, the border turns oxblood with a soft oxblood ring. Errors turn the border Failed Red, and the message underneath says what's wrong in words.

**Choices.** Selected radio cards and amounts get a 2px oxblood edge. Errors get a Failed Red border, a tint, an icon and text. The two never look alike. Switches handle on/off, and anything that can't apply yet is hidden rather than shown switched off.

**Sheets.** Every dialog is the same component (`Sheet.svelte`): a bottom sheet you can swipe down on phones up to 640px wide, and a centred dialog above that. It's built on the native `<dialog>`, so focus is trapped and Escape closes it. Actions are full width, primary first, then a ghost Cancel.

**Navigation.**

- *Landing page*: a sticky header with a light blur behind it. It's the only glass effect in the app, and it's there so the header stays readable.
- *Dashboard on wide screens (over 860px)*: a fixed left sidebar. The current page gets an oxblood tint and oxblood text.
- *Dashboard on phones*: no drawer. A top bar shows the wordmark on the main tabs, and a back chevron plus the screen title one level down. A bottom tab bar (Reports, Add, Account, Help) does the getting around. Install, usage, admin and log out all live in Account.

## Messages

Treated with the same care as any screen. Telegram messages stay under 4096 characters. Long reports are split by event first, then line by line only if one event is still too long. The bot always offers a way back to the Main Menu. Push notifications keep to what fits on a lock screen, and respect the "hide sold" and "hide gross" settings.

## Do

- Keep oxblood for actions, selection and status.
- Use `--radius-md` on controls and `--radius-lg` on panels.
- Give every coloured state a word.
- Design hover, focus, disabled and error states for everything you can tap.
- Keep motion to quick feedback (150 to 220ms). Nothing decorative.

## Don't

- Use gradients, glows or glass for decoration.
- Put display type on data screens.
- Nest cards, or wrap every list row in its own panel.
- Add a second typeface for polish.
- Send one giant wall of text to Telegram.
