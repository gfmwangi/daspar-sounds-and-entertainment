import { renderNotificationEmail } from "./notificationTemplates.js";

export function createNotificationWorker({
  repository,
  deliver,
  batchSize = 10,
}) {
  return {
    async processOnce() {
      const claimed = await repository.claimNotifications(batchSize);
      let sent = 0;
      let failed = 0;

      for (const notification of claimed) {
        try {
          const record = await repository.getNotificationForDelivery(notification.id);
          if (!record) throw new Error("Notification resource is unavailable.");
          const template = renderNotificationEmail(record.eventType, record.data);
          const result = await deliver({
            recipient: record.recipient,
            replyTo: record.replyTo,
            ...template,
          });
          if (!result.accepted) {
            await repository.markNotificationFailed(notification.id, result.errorCode || "provider_error");
            failed += 1;
            continue;
          }
          await repository.markNotificationSent(notification.id, result.providerMessageId || null);
          sent += 1;
        } catch {
          await repository.markNotificationFailed(notification.id, "notification_processing_error");
          failed += 1;
        }
      }

      return { claimed: claimed.length, sent, failed };
    },
  };
}
