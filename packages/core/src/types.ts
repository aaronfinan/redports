/**
 * Domain types shared between the web app, the ingestion worker, and
 * the messaging bots. These mirror the Supabase schema in
 * supabase/migrations - keep both in sync when either changes.
 */

export type ReportFrequency = "daily" | "manual";
/** Where an automated message can go. */
export type DeliveryChannel = "push" | "telegram";

export interface Profile {
  id: string;
  email: string;
  isAdmin: boolean;
  telegramChatId: number | null;
  telegramUserId: number | null;
  telegramUsername: string | null;
  telegramLinkedAt: string | null;
  createdAt: string;
}

export interface AccountOverride {
  userId: string;
  /** Raises (or lowers) the fair-use report cap for this account. */
  maxReports: number;
  reason: string;
  appliedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TipKind = "one_off" | "monthly";

/** One payment received through the tip jar (one-off, or one month of a monthly tip). */
export interface Tip {
  id: string;
  userId: string | null;
  kind: TipKind;
  /** Integer minor units. */
  amount: number;
  currency: string;
  paidAt: string;
}

/** A monthly tip, mirrored from its Stripe subscription. */
export interface MonthlyTip {
  userId: string | null;
  stripeSubscriptionId: string;
  amount: number;
  currency: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
}

export type BroadcastStatus =
  | "draft"
  | "queued"
  | "sending"
  | "completed"
  | "failed"
  | "cancelled";

export type BroadcastDeliveryStatus = "queued" | "sent" | "failed" | "skipped";

export interface Broadcast {
  id: string;
  title: string;
  message: string;
  status: BroadcastStatus;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  totalRecipients: number;
  sentCount: number;
  failedCount: number;
  skippedCount: number;
}

export interface BroadcastDelivery {
  id: string;
  broadcastId: string;
  userId: string;
  channel: DeliveryChannel;
  status: BroadcastDeliveryStatus;
  providerMessageId: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReportSnapshot {
  totalSoldCount: number;
  totalGrossProfit: number;
  eventCount: number;
  venueCount: number;
  checkedAt: string;
  performances: PerformanceRow[];
}

export interface PerformanceRow {
  eventTitle: string;
  date: string;
  sessionTitle: string;
  status: string;
  soldCount: number;
  grossProfit: number;
  fullPriceTickets: number;
  concessionTickets: number;
  comps: number;
}

export interface Report {
  id: string;
  userId: string;
  name: string;
  shareableLink: string;
  red61Username: string;
  /** AES-GCM ciphertext, base64 - never sent to the browser. */
  red61PasswordEncrypted: string;
  /** When false, the report stays readable but skips refresh, daily updates, and bot delivery. */
  isActive: boolean;
  dailyUpdates: boolean;
  /** Local time of day, `HH:MM`. */
  dailyUpdateTime: string;
  /** IANA timezone used to interpret `dailyUpdateTime`. */
  dailyUpdateTimeZone: string;
  /** When the ingest worker last completed a scheduled daily check. */
  lastDailyCheckAt: string | null;
  numEvents: number;
  numVenues: number;
  currencyCode: string;
  currencySymbol: string;
  lastCheckedAt: string | null;
  lastCheckError: string | null;
  createdAt: string;
}

export interface CurrencyInfo {
  code: string;
  symbol: string;
}
