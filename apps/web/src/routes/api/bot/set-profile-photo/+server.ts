import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { assertSafeHttpsUrl } from '@redports/core';
import { requireAdmin } from '$lib/server/admin/auth';
import { setBotProfilePhoto } from '$lib/server/bot/telegram-bot';
import { requireEnv } from '$lib/server/env';

export const POST: RequestHandler = async ({ request, locals, platform }) => {
  if (!locals.user) {
    error(401, 'Authentication required.');
  }

  await requireAdmin(locals.supabase, locals.user.id);

  try {
    const { photoUrl } = await request.json();

    if (!photoUrl || typeof photoUrl !== 'string') {
      return json({ error: 'photoUrl is required' }, { status: 400 });
    }

    assertSafeHttpsUrl(photoUrl);

    const { TELEGRAM_BOT_TOKEN } = requireEnv(platform, ['TELEGRAM_BOT_TOKEN']);

    const result = await setBotProfilePhoto(TELEGRAM_BOT_TOKEN, photoUrl);

    if (!result.success) {
      return json({ error: result.error }, { status: 400 });
    }

    return json({ message: 'Bot profile photo updated successfully!' });
  } catch (err) {
    // Class only: a fetch error can echo the Bot API URL, which holds the token.
    console.error(`Setting the bot profile photo failed (${err instanceof Error ? err.name : typeof err}).`);
    return json({ error: 'Internal server error' }, { status: 500 });
  }
};
