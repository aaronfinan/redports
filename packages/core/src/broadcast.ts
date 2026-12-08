import type { BroadcastDeliveryStatus } from "./types.js";

/** Where an admin broadcast goes: push devices, otherwise Telegram. */
export type BroadcastChannel = "push" | "telegram";

export interface BroadcastRecipient {
  userId: string;
  /** The user has at least one push subscription. */
  hasPushDevice: boolean;
  telegramChatId: number | null;
  telegramLinkedAt: string | null;
}

export interface BroadcastRoutingResult {
  channel: BroadcastChannel | null;
  skipReason: string | null;
}

/** Push devices first, otherwise Telegram if linked, otherwise skipped. */
export function routeBroadcastRecipient(recipient: BroadcastRecipient): BroadcastRoutingResult {
  if (recipient.hasPushDevice) return { channel: "push", skipReason: null };
  if (recipient.telegramChatId && recipient.telegramLinkedAt) {
    return { channel: "telegram", skipReason: null };
  }
  return { channel: null, skipReason: "No push device or linked Telegram" };
}

export function isRetryableBroadcastError(error: string | null | undefined): boolean {
  if (!error) return false;
  const normalized = error.toLowerCase();
  if (normalized.includes("rate limit") || normalized.includes("429")) return true;
  if (normalized.includes("timeout") || normalized.includes("temporarily")) return true;
  if (normalized.includes("503") || normalized.includes("502") || normalized.includes("500")) return true;
  return false;
}

export function nextBroadcastDeliveryStatus(
  current: BroadcastDeliveryStatus,
  outcome: "sent" | "failed" | "skipped",
): BroadcastDeliveryStatus {
  if (outcome === "sent") return "sent";
  if (outcome === "skipped") return "skipped";
  return current === "queued" ? "failed" : current;
}
