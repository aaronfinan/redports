import { PUBLIC_SUPABASE_ANON_KEY, PUBLIC_SUPABASE_URL } from "$env/static/public";
import { dev } from "$app/environment";
import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import type { Handle, HandleServerError } from "@sveltejs/kit";
import { sequence } from "@sveltejs/kit/hooks";
import { isBillingCurrency, PRICING_CURRENCY_COOKIE } from "@redports/core";
import { resolvePricingCurrency } from "$lib/server/pricing-locale";
import {
  applySecurityHeaders,
  GENERIC_ERROR_MESSAGE,
  hookRedirect,
  requestIdFrom,
  sanitizedErrorLog,
} from "$lib/server/security";

const PROTECTED_PREFIXES = ["/dashboard", "/onboarding", "/admin", "/tip/"];
const AUTH_PAGES = ["/login", "/signup", "/forgot-password"];

const supabaseHandle: Handle = async ({ event, resolve }) => {
  event.locals.requestId = requestIdFrom(event.request.headers);
  event.locals.setCookieHeaders = [];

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

const authGuardHandle: Handle = async ({ event, resolve }) => {
  const path = event.url.pathname;
  const isProtected = PROTECTED_PREFIXES.some((prefix) => path.startsWith(prefix));
  const isAuthPage = AUTH_PAGES.some((prefix) => path.startsWith(prefix));

  // Returned rather than thrown, so the security headers and any session
  // cookie changes still go out with the redirect.
  const redirectTo = (location: string) =>
    hookRedirect({
      location,
      pathname: path,
      isDataRequest: event.isDataRequest,
      setCookies: event.locals.setCookieHeaders,
    });

  if (isProtected && !event.locals.session) {
    return redirectTo(`/login?redirectTo=${encodeURIComponent(path)}`);
  }

  if (isAuthPage && event.locals.session) {
    return redirectTo("/dashboard");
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
  event.locals.pricingCurrency = resolvePricingCurrency(event.platform?.cf?.country, {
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
 */
export const handleError: HandleServerError = ({ error, event, status }) => {
  const requestId = event.locals.requestId ?? requestIdFrom(event.request.headers);
  if (status === 404) {
    return { message: "Page not found.", requestId };
  }
  console.error(
    JSON.stringify(sanitizedErrorLog({ error, status, routeId: event.route.id, requestId })),
  );
  return { message: GENERIC_ERROR_MESSAGE, requestId };
};
