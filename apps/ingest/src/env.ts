import type { PushSendMessage } from "@redports/core";

/**
 * One report's daily sends due in this run: the owner's and/or those of
 * people it's shared with. They share one Red61 fetch.
 */
export interface ReportCheckMessage {
  reportId: string;
  /** Whether the owner's own daily update is due. Missing on older messages: see dailyGroupFromMessage. */
  owner?: boolean;
  /** Recipients whose daily update for this report is due. */
  recipientIds?: string[];
  /** Older single-recipient messages. */
  recipientId?: string;
}

export interface BroadcastDeliveryMessage {
  deliveryId: string;
}

export type { PushSendMessage };

export interface Env {
  REPORT_QUEUE: Queue<ReportCheckMessage>;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  TELEGRAM_BOT_TOKEN: string;
  CRED_ENCRYPTION_KEY: string;

  /** Origin for links in notifications, e.g. https://redports.app (wrangler var). */
  SITE_URL: string;

  /**
   * VAPID key pair (base64url, the format every Web Push tool prints). Only
   * this Worker signs pushes; the web app's build-time
   * PUBLIC_VAPID_PUBLIC_KEY must equal VAPID_PUBLIC_KEY.
   */
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  /** mailto: address the push services can reach, e.g. mailto:support@redports.app */
  VAPID_SUBJECT: string;
  /**
   * During a key rotation only: the previous pair, used for devices that
   * haven't re-subscribed with the new key yet. Remove once none are left.
   */
  VAPID_PREVIOUS_PUBLIC_KEY?: string;
  VAPID_PREVIOUS_PRIVATE_KEY?: string;

  /** HMAC key for "Only when sales change" fingerprints. Never stored in the database. */
  FINGERPRINT_KEY: string;

  /**
   * Cloudflare Email Service `send_email` binding, for broadcasts sent by
   * email. Optional: without it, email broadcasts fail with a clear error.
   */
  EMAIL?: EmailSender;
}

/** The part of the `send_email` binding used here. */
export interface EmailSender {
  send(message: {
    from: { email: string; name: string };
    to: string;
    subject: string;
    text: string;
    html: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId: string }>;
}
