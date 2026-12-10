import { db } from "../db/database.js";
import { config } from "../config.js";

function databaseRateLimiter({ buckets, message }) {
  return async (req, res, next) => {
    try {
      for (const bucket of buckets) {
        const key = bucket.key(req);
        const decision = await db.consumeRateLimit(key, bucket.maxHits, bucket.windowSeconds);
        if (!decision.allowed) {
          res.setHeader("Retry-After", String(decision.retryAfter));
          return res.status(429).json({
            error: "Too many requests",
            message,
            retryAfter: decision.retryAfter,
          });
        }
      }
      next();
    } catch {
      res.status(503).json({ error: "Request protection is temporarily unavailable. Please try again shortly." });
    }
  };
}

const loginWindowSeconds = config.loginWindowSeconds;
export const loginLimiter = databaseRateLimiter({
  buckets: [
    { key: (req) => `login-ip:${req.ip || "unknown"}`, maxHits: config.loginMaxAttempts * 2, windowSeconds: loginWindowSeconds },
    { key: (req) => `login-email:${String(req.body?.email || "").trim().toLowerCase() || "missing"}`, maxHits: config.loginMaxAttempts, windowSeconds: loginWindowSeconds },
  ],
  message: "Too many sign-in attempts. Wait before trying again.",
});

export const setupLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `setup-ip:${req.ip || "unknown"}`, maxHits: 3, windowSeconds: 3600 }],
  message: "Administrator setup attempts are temporarily limited. Please wait before trying again.",
});

export function contactRateLimitPolicy({ isProduction, nodeEnv, maxAttempts }) {
  return {
    keyPrefix: isProduction ? "contact" : `contact:${nodeEnv}`,
    maxHits: isProduction ? maxAttempts : Math.max(maxAttempts, 20),
  };
}

const contactPolicy = contactRateLimitPolicy({
  isProduction: config.isProduction,
  nodeEnv: config.nodeEnv,
  maxAttempts: config.contactMaxAttempts,
});

export const contactLimiter = databaseRateLimiter({
  buckets: [{
    key: (req) => `${contactPolicy.keyPrefix}:${req.ip || "unknown"}`,
    maxHits: contactPolicy.maxHits,
    windowSeconds: config.contactWindowSeconds,
  }],
  message: "Too many contact submissions. Please try again later.",
});

export const imageUploadLimiter = databaseRateLimiter({
  buckets: [
    { key: (req) => `image-upload-admin:${req.adminId || "unknown"}`, maxHits: 12, windowSeconds: 900 },
    { key: (req) => `image-upload-ip:${req.ip || "unknown"}`, maxHits: 20, windowSeconds: 900 },
  ],
  message: "Too many image upload requests. Please wait before trying again.",
});

export const imageCleanupLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `image-cleanup-admin:${req.adminId || "unknown"}`, maxHits: 10, windowSeconds: 900 }],
  message: "Too many image cleanup requests. Please wait before trying again.",
});

export const categoryMutationLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `category-mutation-admin:${req.adminId || "unknown"}`, maxHits: 20, windowSeconds: 900 }],
  message: "Too many category changes. Please wait before trying again.",
});

export const serviceMutationLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `service-mutation-admin:${req.adminId || "unknown"}`, maxHits: 20, windowSeconds: 900 }],
  message: "Too many service changes. Please wait before trying again.",
});

export const enquiryMutationLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `enquiry-mutation-admin:${req.adminId || "unknown"}`, maxHits: 30, windowSeconds: 900 }],
  message: "Too many enquiry changes. Please wait before trying again.",
});

export const orderMutationLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `order-mutation-admin:${req.adminId || "unknown"}`, maxHits: 30, windowSeconds: 900 }],
  message: "Too many order changes. Please wait before trying again.",
});

export const orderTrackingLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `order-tracking-ip:${req.ip || "unknown"}`, maxHits: 30, windowSeconds: 900 }],
  message: "Too many order tracking requests. Please wait before trying again.",
});

export const notificationMutationLimiter = databaseRateLimiter({
  buckets: [{ key: (req) => `notification-mutation-admin:${req.adminId || "unknown"}`, maxHits: 10, windowSeconds: 900 }],
  message: "Too many notification retry requests. Please wait before trying again.",
});

export const recoveryLimiter = databaseRateLimiter({
  buckets: [
    { key: (req) => `recovery-ip:${req.ip || "unknown"}`, maxHits: 5, windowSeconds: 900 },
    { key: (req) => `recovery-email:${String(req.body?.email || "").trim().toLowerCase() || "missing"}`, maxHits: 3, windowSeconds: 900 },
  ],
  message: "Too many recovery requests. Please wait before trying again.",
});
