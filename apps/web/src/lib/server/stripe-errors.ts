import Stripe from "stripe";
import { SUPPORT_EMAIL } from "@redports/core";

/** Map Stripe/API failures to user-safe messages for the tip jar and portal. */
export function billingErrorMessage(error: unknown): string {
  if (error instanceof Stripe.errors.StripeError) {
    if (error.code === "resource_missing") {
      return `Tip details couldn't be found in Stripe. Email ${SUPPORT_EMAIL} to sort it out.`;
    }
    return "Stripe couldn't complete that just now. Try again in a moment.";
  }

  if (error instanceof Error) {
    if (
      error.message.includes("Missing required env vars") ||
      error.message.includes("platform.env is unavailable")
    ) {
      return `Tips are unavailable right now. Try again shortly, or email ${SUPPORT_EMAIL}.`;
    }
  }

  return `Something went wrong with Stripe. Try again, or email ${SUPPORT_EMAIL}.`;
}
