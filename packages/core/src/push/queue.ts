/**
 * Messages on the `redports-push-sends` queue. The web Worker produces them;
 * only the ingest Worker consumes them, so only ingest holds the VAPID
 * private key. Messages carry IDs only, never figures: ingest fetches the
 * report itself.
 */

export type DeliveryChannelName = "push" | "telegram";

export type PushSendMessage =
  | {
      kind: "test";
      userId: string;
      /** Only this device, when the page knows which one it is. */
      subscriptionId?: string;
    }
  | {
      kind: "report_added";
      userId: string;
      reportId: string;
      /** Channels just switched on for the report. */
      channels: DeliveryChannelName[];
    };

export function isPushSendMessage(value: unknown): value is PushSendMessage {
  if (!value || typeof value !== "object") return false;
  const message = value as Record<string, unknown>;
  if (typeof message.userId !== "string") return false;
  if (message.kind === "test") {
    return message.subscriptionId === undefined || typeof message.subscriptionId === "string";
  }
  if (message.kind === "report_added") {
    return (
      typeof message.reportId === "string" &&
      Array.isArray(message.channels) &&
      message.channels.every((channel) => channel === "push" || channel === "telegram")
    );
  }
  return false;
}
