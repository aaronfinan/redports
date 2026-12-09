import { PUBLIC_SUPABASE_ANON_KEY, PUBLIC_SUPABASE_URL } from "$app/env/public";
import { dev } from "$app/env";
import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { sequence, type Handle, type HandleServerError } from "@sveltejs/kit/hooks";
import { isBillingCurrency, PRICING_CURRENCY_COOKIE } from "@redports/core";
import { resolvePricingCurrency } from "$lib/server/pricing-locale";
import { needsTwoFactorStepUp, routeAccess } from "$lib/server/auth";
import {
  applySecurityHeaders,
  GENERIC_ERROR_MESSAGE,
  hookRedirect,
  requestIdFrom,
  sanitizedErrorLog,
} from "$lib/server/security";

const supabaseHandle: Handle = async ({ event, resolve }) => {
  event.locals.requestId = requestIdFrom(event.request.headers);
  event.locals.setCookieHeaders = [];
  event.locals.supabaseAuth = { url: PUBLIC_SUPABASE_URL, anonKey: PUBLIC_SUPABASE_ANON_KEY };

  event.locals.supabase = createServerClient(PUBLIC_SUPABASE_URL, PUBLIC_SUPABASE_ANON_KEY, {
    // Only the server reads the session (there is no browser Supabase
    // client), so keep it out of reach of page JavaScript.
    cookieOptions: { httpOnly: true, secure: !dev, sameSite: "lax" },
    cookies: {
      getAll: () => event.cookies.getAll(),
      setAll: ((cookiesToSet) => {
        for (const { name, value, options } of cookiesToSet) {
          const cookieOptions = { ...options, path: options?.path ?? "/" };
          event.cookies.set(name, value, cookieOptions);
          // Kept for redirects returned from hooks (see hookRedirect).
          try {
            event.locals.setCookieHeaders.push(event.cookies.serialize(name, value, cookieOptions));
          } catch {
            // Only possible before routing; such a response goes through resolve().
          }
        }
      }) satisfies SetAllCookies,
    },
  });

  event.locals.safeGetSession = async () => {
    const {
      data: { session },
    } = await event.locals.supabase.auth.getSession();
    if (!session) return { session: null, user: null };

    // getUser() re-validates the JWT against Supabase Auth rather than
    // trusting the (spoofable) session cookie payload.
    const {
      data: { user },
      error,
    } = await event.locals.supabase.auth.getUser();
    if (error) return { session: null, user: null };

    return { session, user };
  };

  const { session, user } = await event.locals.safeGetSession();
  event.locals.session = session;
  event.locals.user = user;

  return resolve(event, {
    filterSerializedResponseHeaders: (name) => name === "content-range" || name === "x-supabase-api-version",
  });
};

/**
 * Session and two-factor checks for every request (see routeAccess). The
 * path is decoded before matching, so encoded paths can't skip it.
 */
const authGuardHandle: Handle = async ({ event, resolve }) => {
  const rawPath = event.url.pathname;
  const access = routeAccess(rawPath, {
    signedIn: Boolean(event.locals.session),
    needsStepUp: needsTwoFactorStepUp(event.locals.session, event.locals.user),
  });

  if (access.kind === "redirect") {
    // Returned rather than thrown, so the security headers and any session
    // cookie changes still go out with the redirect.
    return hookRedirect({
      location: access.location,
      pathname: rawPath,
      isDataRequest: event.isDataRequest,
      setCookies: event.locals.setCookieHeaders,
    });
  }

  if (access.kind === "refuse") {
    const response = new Response(JSON.stringify({ error: "Finish two-factor sign-in first." }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
    for (const cookie of event.locals.setCookieHeaders) response.headers.append("set-cookie", cookie);
    applySecurityHeaders(response.headers, rawPath);
    return response;
  }

  return resolve(event);
};

const securityHeadersHandle: Handle = async ({ event, resolve }) => {
  const response = await resolve(event);
  applySecurityHeaders(response.headers, event.url.pathname);
  return response;
};

const pricingLocaleHandle: Handle = async ({ event, resolve }) => {
  const queryCurrency = event.url.searchParams.get("currency");
  // Cloudflare's request properties are on the request in SvelteKit 3.
  const country = (event.request as Request & { cf?: { country?: string } }).cf?.country;
  event.locals.pricingCurrency = resolvePricingCurrency(country, {
    query: queryCurrency,
    cookie: event.cookies.get(PRICING_CURRENCY_COOKIE),
  });

  if (queryCurrency && isBillingCurrency(queryCurrency.toLowerCase())) {
    event.cookies.set(PRICING_CURRENCY_COOKIE, event.locals.pricingCurrency, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
    });
  }

  return resolve(event);
};

export const handle: Handle = sequence(
  supabaseHandle,
  authGuardHandle,
  pricingLocaleHandle,
  securityHeadersHandle,
);

/**
 * Unexpected errors: log the error class, route and request ID only, never
 * the message or stack (PostgREST errors can echo row contents), and show
 * the user a generic message. The request ID goes back with the error so a
 * page can show it for support.
 *
 * SvelteKit 3 also calls this for errors thrown with `error()` (kind "app").
 * Those keep their own status and message, as before.
 */
export const handleError: HandleServerError = ({ kind, error, event }) => {
  if (kind === "app") return;
  const requestId = event.locals.requestId ?? requestIdFrom(event.request.headers);
  const status = kind === "unknown" ? 500 : error.status;
  if (status === 404) {
    return { message: "Page not found.", requestId };
  }
  console.error(
    JSON.stringify(sanitizedErrorLog({ error, status, routeId: event.route.id, requestId })),
  );
  return { message: GENERIC_ERROR_MESSAGE, requestId };
};
