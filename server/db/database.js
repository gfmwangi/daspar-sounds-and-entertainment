import crypto from "node:crypto";
import { ORDER_STATUSES, isAllowedOrderTransition } from "../domain/orderStatus.js";
import pg from "pg";
import { config } from "../config.js";
import { hashPassword, generateSalt, generateSessionToken, verifyPassword } from "../services/authService.js";
import { PRODUCT_CATEGORIES, PRODUCTS } from "../../client/src/data/products.js";
import { runMigrations } from "./migrate.js";

const { Pool } = pg;
const SEED_KEY = "catalog-source-2026-10";
const productColumns = `
  id, name, category_id AS "categoryId", category_label AS "categoryLabel",
  product_group AS "group", description, specifications, images, availability,
  created_at AS "createdAt", updated_at AS "updatedAt"`;

function hashToken(token) {
  return crypto.createHmac("sha256", config.sessionSecret).update(token, "utf8").digest("hex");
}

function normalizeRecoveryKey(value) {
  const key = String(value || "").trim().toUpperCase();
  return /^DASPAR-(?:[0-9A-F]{4}-){9}[0-9A-F]{4}$/.test(key) ? key : null;
}

function makeRecoveryKey() {
  const groups = crypto.randomBytes(20).toString("hex").toUpperCase().match(/.{4}/g);
  return `DASPAR-${groups.join("-")}`;
}

function recoveryEncryptionKey() {
  return crypto.createHash("sha256").update("daspar:recovery-key-encryption:v1\0", "utf8").update(config.sessionSecret, "utf8").digest();
}

function encryptRecoveryKey(key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", recoveryEncryptionKey(), iv);
  cipher.setAAD(Buffer.from("daspar-recovery-key-v1", "utf8"));
  const encrypted = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptRecoveryKey(payload) {
  const [version, ivText, tagText, encryptedText] = String(payload || "").split(".");
  if (version !== "v1" || !ivText || !tagText || !encryptedText) throw new Error("The saved recovery key is unavailable. Rotate it from Account Settings.");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", recoveryEncryptionKey(), Buffer.from(ivText, "base64url"));
    decipher.setAAD(Buffer.from("daspar-recovery-key-v1", "utf8"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("The saved recovery key cannot be decrypted. Rotate it from Account Settings after signing in.");
  }
}

function matchesRecoveryKey(candidate, storedHash) {
  const normalized = normalizeRecoveryKey(candidate);
  if (!normalized || typeof storedHash !== "string") return false;
  const actual = Buffer.from(hashToken(normalized), "hex");
  const expected = Buffer.from(storedHash, "hex");
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function mapDate(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function toCents(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}

function centsToMoney(cents) {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

function toMoney(value) {
  const cents = toCents(value);
  return cents === null ? null : centsToMoney(cents);
}

function mapProduct(row) {
  if (!row) return null;
  return {
    ...row,
    createdAt: mapDate(row.createdAt),
    updatedAt: mapDate(row.updatedAt),
  };
}

function slugify(value) {
  const result = String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return result || `product-${crypto.randomUUID()}`;
}

export class Database {
  constructor() {
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      ssl: config.databaseSsl ? { rejectUnauthorized: true } : undefined,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: "daspar-sounds-and-entertainment",
    });
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    await this.pool.query("SELECT 1");
    await runMigrations(this.pool);
    await this.seedCatalog();
    this.initialized = true;
  }

  async close() {
    await this.pool.end();
    this.initialized = false;
  }

  async transaction(callback) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const value = await callback(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async enqueueNotification(client, {
    dedupeKey,
    eventType,
    recipientEmail,
    enquiryId = null,
    orderId = null,
    eventData = {},
  }) {
    if (!recipientEmail) return;
    await client.query(
      `INSERT INTO notification_outbox(
        id,dedupe_key,event_type,recipient_email,enquiry_id,order_id,event_data
      ) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)
      ON CONFLICT(dedupe_key) DO NOTHING`,
      [
        crypto.randomUUID(),
        dedupeKey,
        eventType,
        String(recipientEmail).trim().toLowerCase(),
        enquiryId,
        orderId,
        JSON.stringify(eventData),
      ],
    );
  }

  async seedCatalog() {
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["daspar:initial-catalog-seed"]);
      const seeded = await client.query("SELECT 1 FROM catalog_seed_runs WHERE seed_key = $1", [SEED_KEY]);
      if (seeded.rowCount > 0) return;

      for (const [index, category] of PRODUCT_CATEGORIES.entries()) {
        await client.query(
          `INSERT INTO categories(id, label, category_group, sort_order)
           VALUES($1, $2, $3, $4) ON CONFLICT(id) DO NOTHING`,
          [category.id, category.label, category.group, index],
        );
      }

      for (const product of PRODUCTS) {
        const category = PRODUCT_CATEGORIES.find((item) => item.id === product.categoryId);
        if (!category) throw new Error(`Catalogue seed references missing category: ${product.categoryId}`);
        await client.query(
          `INSERT INTO products(id, name, category_id, category_label, product_group, description,
             specifications, images, availability)
           VALUES($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
           ON CONFLICT(id) DO NOTHING`,
          [product.id, product.name, product.categoryId, category.label, category.group,
            product.description || "", JSON.stringify(product.specifications || []),
            JSON.stringify(product.images || []), product.availability || "in_stock"],
        );
      }

      await client.query(
        `INSERT INTO catalog_seed_runs(seed_key, product_count, category_count) VALUES($1, $2, $3)`,
        [SEED_KEY, PRODUCTS.length, PRODUCT_CATEGORIES.length],
      );
    });
  }

  async getCategories() {
    const result = await this.pool.query(
      `SELECT id, label, category_group AS "group", sort_order AS "sortOrder"
       FROM categories ORDER BY sort_order, id`,
    );
    return result.rows;
  }

  async getCategoryById(id) {
    const result = await this.pool.query(
      `SELECT id, label, category_group AS "group" FROM categories WHERE id = $1`, [id],
    );
    return result.rows[0] || null;
  }

  async getActiveServices() {
    const result = await this.pool.query(
      `SELECT id, name, slug, summary, description, sort_order AS "sortOrder", active,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM services
       WHERE active=TRUE
       ORDER BY sort_order ASC, id ASC`,
    );
    return result.rows.map((row) => ({ ...row, createdAt: mapDate(row.createdAt), updatedAt: mapDate(row.updatedAt) }));
  }

  async getAllServices() {
    const result = await this.pool.query(
      `SELECT id, name, slug, summary, description, sort_order AS "sortOrder", active,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM services
       ORDER BY sort_order ASC, id ASC`,
    );
    return result.rows.map((row) => ({ ...row, createdAt: mapDate(row.createdAt), updatedAt: mapDate(row.updatedAt) }));
  }

  async getActiveServiceById(id) {
    const result = await this.pool.query(
      `SELECT id, name, slug, summary, description, sort_order AS "sortOrder", active,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM services
       WHERE id=$1 AND active=TRUE`,
      [id],
    );
    if (!result.rows[0]) return null;
    return { ...result.rows[0], createdAt: mapDate(result.rows[0].createdAt), updatedAt: mapDate(result.rows[0].updatedAt) };
  }

  async getServiceById(id) {
    const result = await this.pool.query(
      `SELECT id, name, slug, summary, description, sort_order AS "sortOrder", active,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM services
       WHERE id=$1`,
      [id],
    );
    if (!result.rows[0]) return null;
    return { ...result.rows[0], createdAt: mapDate(result.rows[0].createdAt), updatedAt: mapDate(result.rows[0].updatedAt) };
  }

  async createService({ name, slug, summary = "", description = "", sortOrder, active = true }) {
    const baseId = slugify(name);
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["daspar:service-create"]);
      const duplicateSlug = await client.query(
        "SELECT id FROM services WHERE LOWER(slug)=LOWER($1) LIMIT 1",
        [slug],
      );
      if (duplicateSlug.rowCount > 0) return { conflict: "duplicate_slug" };

      let serviceId = baseId;
      for (let suffix = 0; suffix < 10_000; suffix += 1) {
        const candidate = suffix === 0 ? baseId : `${baseId}-${suffix}`;
        const existing = await client.query("SELECT 1 FROM services WHERE id=$1", [candidate]);
        if (!existing.rowCount) {
          serviceId = candidate;
          break;
        }
      }

      const result = await client.query(
        `INSERT INTO services(id, name, slug, summary, description, sort_order, active)
         VALUES($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT(id) DO NOTHING
         RETURNING id, name, slug, summary, description, sort_order AS "sortOrder", active,
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [serviceId, String(name).trim(), slug, String(summary).trim(), String(description).trim(), sortOrder, active],
      );
      if (result.rowCount === 0) return { conflict: "duplicate_id" };
      return {
        service: {
          ...result.rows[0],
          createdAt: mapDate(result.rows[0].createdAt),
          updatedAt: mapDate(result.rows[0].updatedAt),
        },
      };
    });
  }

  async updateService(id, updates) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT id, name, slug, summary, description, sort_order AS "sortOrder", active
         FROM services WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) return { notFound: true };

      if (updates.slug !== undefined) {
        const duplicateSlug = await client.query(
          "SELECT id FROM services WHERE LOWER(slug)=LOWER($1) AND id<>$2 LIMIT 1",
          [updates.slug, id],
        );
        if (duplicateSlug.rowCount > 0) return { conflict: "duplicate_slug" };
      }

      const current = existing.rows[0];
      const values = [
        id,
        updates.name === undefined ? current.name : String(updates.name).trim(),
        updates.slug === undefined ? current.slug : updates.slug,
        updates.summary === undefined ? current.summary : String(updates.summary).trim(),
        updates.description === undefined ? current.description : String(updates.description).trim(),
        updates.sortOrder === undefined ? current.sortOrder : updates.sortOrder,
        updates.active === undefined ? current.active : updates.active,
      ];
      const result = await client.query(
        `UPDATE services
         SET name=$2, slug=$3, summary=$4, description=$5, sort_order=$6, active=$7, updated_at=NOW()
         WHERE id=$1
         RETURNING id, name, slug, summary, description, sort_order AS "sortOrder", active,
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        values,
      );
      return {
        service: {
          ...result.rows[0],
          createdAt: mapDate(result.rows[0].createdAt),
          updatedAt: mapDate(result.rows[0].updatedAt),
        },
      };
    });
  }

  async deleteService(id) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        "SELECT id, name, slug FROM services WHERE id=$1 FOR UPDATE",
        [id],
      );
      if (existing.rowCount === 0) return { notFound: true };
      await client.query("DELETE FROM services WHERE id=$1", [id]);
      return { deleted: true, service: existing.rows[0] };
    });
  }

  async createCategory({ label, categoryGroup }) {
    const cleanLabel = String(label).trim();
    const cleanGroup = String(categoryGroup).trim();
    const baseId = slugify(cleanLabel);
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["daspar:category-create"]);

      const duplicate = await client.query(
        `SELECT id, label, category_group AS "group"
         FROM categories WHERE LOWER(label)=LOWER($1) LIMIT 1`,
        [cleanLabel],
      );
      if (duplicate.rowCount > 0) {
        return { conflict: "duplicate_label", category: duplicate.rows[0] };
      }

      let categoryId = baseId;
      for (let suffix = 1; suffix < 10_000; suffix += 1) {
        const existing = await client.query("SELECT 1 FROM categories WHERE id=$1", [categoryId]);
        if (!existing.rowCount) break;
        categoryId = `${baseId}-${suffix}`;
      }

      const sortResult = await client.query(
        "SELECT COALESCE(MAX(sort_order), -1) + 1 AS sort_order FROM categories",
      );
      const result = await client.query(
        `INSERT INTO categories(id, label, category_group, sort_order)
         VALUES($1, $2, $3, $4)
         ON CONFLICT(id) DO NOTHING
         RETURNING id, label, category_group AS "group", sort_order AS "sortOrder"`,
        [categoryId, cleanLabel, cleanGroup, sortResult.rows[0].sort_order],
      );
      if (result.rowCount === 0) {
        return { conflict: "duplicate_id" };
      }
      return { category: result.rows[0] };
    });
  }

  async updateCategory(id, updates) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT id, label, category_group AS "group", sort_order AS "sortOrder"
         FROM categories WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) return { notFound: true };

      const cleanLabel = updates.label === undefined ? existing.rows[0].label : String(updates.label).trim();
      const cleanGroup = updates.categoryGroup === undefined
        ? existing.rows[0].group
        : String(updates.categoryGroup).trim();

      const duplicate = await client.query(
        `SELECT id FROM categories
         WHERE LOWER(label)=LOWER($1) AND id<>$2 LIMIT 1`,
        [cleanLabel, id],
      );
      if (duplicate.rowCount > 0) {
        return { conflict: "duplicate_label" };
      }

      const result = await client.query(
        `UPDATE categories
         SET label=$2, category_group=$3
         WHERE id=$1
         RETURNING id, label, category_group AS "group", sort_order AS "sortOrder"`,
        [id, cleanLabel, cleanGroup],
      );
      await client.query(
        `UPDATE products
         SET category_label=$2, product_group=$3
         WHERE category_id=$1`,
        [id, cleanLabel, cleanGroup],
      );
      return { category: result.rows[0] };
    });
  }

  async deleteCategory(id) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT id, label, category_group AS "group"
         FROM categories WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) return { notFound: true };

      const productCount = await client.query(
        "SELECT COUNT(*)::int AS count FROM products WHERE category_id=$1",
        [id],
      );
      if (productCount.rows[0].count > 0) {
        return { conflict: "category_in_use", productCount: productCount.rows[0].count, category: existing.rows[0] };
      }

      await client.query("DELETE FROM categories WHERE id=$1", [id]);
      return { deleted: true, category: existing.rows[0] };
    });
  }

  async getProducts({ category, q } = {}) {
    const term = String(q || "").trim().replace(/[\\%_]/g, "\\$&");
    const result = await this.pool.query(
      `SELECT ${productColumns} FROM products
       WHERE ($1::text IS NULL OR $1 = 'all' OR category_id = $1)
         AND ($2::text = '' OR (name || ' ' || category_label || ' ' || description || ' ' || product_group) ILIKE '%' || $2 || '%' ESCAPE E'\\\\')
       ORDER BY created_at DESC, id`,
      [category || null, term],
    );
    return result.rows.map(mapProduct);
  }

  async getProductById(id, client = this.pool) {
    const result = await client.query(`SELECT ${productColumns} FROM products WHERE id = $1`, [id]);
    return mapProduct(result.rows[0]);
  }

  async createProduct({ name, categoryId, description = "", specifications = [], images = [], availability = "in_stock" }) {
    const category = await this.getCategoryById(categoryId);
    if (!category) throw new Error("Choose a valid product category.");
    const baseId = slugify(name);
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:product:${baseId}`]);
      for (let suffix = 0; suffix < 10_000; suffix += 1) {
        const id = suffix === 0 ? baseId : `${baseId}-${suffix}`;
        const result = await client.query(
          `INSERT INTO products(id, name, category_id, category_label, product_group, description,
             specifications, images, availability)
           VALUES($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
           ON CONFLICT(id) DO NOTHING RETURNING ${productColumns}`,
          [id, String(name).trim(), category.id, category.label, category.group, String(description || "").trim(),
            JSON.stringify(specifications), JSON.stringify(images), availability],
        );
        if (result.rowCount > 0) return mapProduct(result.rows[0]);
      }
      throw new Error("Could not allocate a unique product identifier.");
    });
  }

  async updateProduct(id, updates) {
    return this.transaction(async (client) => {
      const lockedProduct = await client.query(`SELECT ${productColumns} FROM products WHERE id=$1 FOR UPDATE`, [id]);
      const current = mapProduct(lockedProduct.rows[0]);
      if (!current) return null;
      const category = updates.categoryId ? await this.getCategoryById(updates.categoryId) : {
        id: current.categoryId, label: current.categoryLabel, group: current.group,
      };
      if (!category) throw new Error("Choose a valid product category.");

      const values = [id,
        updates.name === undefined ? current.name : String(updates.name).trim(),
        category.id, category.label, category.group,
        updates.description === undefined ? current.description : String(updates.description).trim(),
        JSON.stringify(updates.specifications === undefined ? current.specifications : updates.specifications)];
      const imageUpdate = updates.images === undefined ? "" : `, images=$${values.push(JSON.stringify(updates.images))}::jsonb`;
      values.push(updates.availability === undefined ? current.availability : updates.availability);
      const availabilityParameter = values.length;
      const result = await client.query(
        `UPDATE products SET name=$2, category_id=$3, category_label=$4, product_group=$5,
           description=$6, specifications=$7::jsonb${imageUpdate}, availability=$${availabilityParameter}, updated_at=NOW()
         WHERE id=$1 RETURNING ${productColumns}`,
        values,
      );
      return mapProduct(result.rows[0]);
    });
  }

  async deleteProduct(id) {
    const result = await this.pool.query("DELETE FROM products WHERE id = $1 RETURNING id", [id]);
    return result.rowCount > 0;
  }

  async deleteProductAndQueueImageCleanup(id) {
    return this.transaction(async (client) => {
      const product = await client.query("SELECT id FROM products WHERE id=$1 FOR UPDATE", [id]);
      if (product.rowCount === 0) return null;
      const assets = await client.query("SELECT provider_public_id FROM product_image_assets WHERE product_id=$1", [id]);
      const publicIds = assets.rows.map((row) => row.provider_public_id).sort();
      for (const publicId of publicIds) await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${publicId}`]);
      let queuedCount = 0;
      for (const publicId of publicIds) {
        const queued = await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason)
          SELECT $1, 'deletion' WHERE NOT EXISTS (SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 AND product_id<>$2)
          ON CONFLICT(provider_public_id) DO NOTHING RETURNING provider_public_id`, [publicId, id]);
        queuedCount += queued.rowCount;
      }
      await client.query("DELETE FROM products WHERE id=$1", [id]);
      return { id, queuedImageCount: queuedCount };
    });
  }

  async queueCloudinaryImageDeletions(publicIds, { uncertainUpload = false } = {}) {
    const uniqueIds = [...new Set((publicIds || []).filter((id) => typeof id === "string" && id.length > 0))];
    if (uniqueIds.length === 0) return 0;
    return this.transaction(async (client) => {
      let inserted = 0;
      for (const publicId of uniqueIds) {
        const reason = uncertainUpload ? "uncertain_upload" : "deletion";
        const result = await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason, uncertain_since)
          VALUES($1,$2,CASE WHEN $2='uncertain_upload' THEN NOW() ELSE NULL END) ON CONFLICT(provider_public_id) DO NOTHING`, [publicId, reason]);
        inserted += result.rowCount;
        if (uncertainUpload) await client.query(`UPDATE pending_cloudinary_image_deletions
          SET cleanup_reason='uncertain_upload', uncertain_since=COALESCE(uncertain_since,NOW()) WHERE provider_public_id=$1`, [publicId]);
      }
      return inserted;
    });
  }

  async reserveCloudinaryImageUploads(productId, reservations) {
    return this.transaction(async (client) => {
      if (!(await client.query("SELECT id FROM products WHERE id=$1 FOR UPDATE", [productId])).rowCount) return false;
      for (const item of [...reservations].sort((a, b) => a.providerPublicId.localeCompare(b.providerPublicId))) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${item.providerPublicId}`]);
        const exists = await client.query(`SELECT 1 FROM product_image_assets WHERE provider_public_id=$1
          UNION ALL SELECT 1 FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1
          UNION ALL SELECT 1 FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1 LIMIT 1`, [item.providerPublicId]);
        if (exists.rowCount) return false;
      }
      for (const item of reservations) {
        await client.query(`INSERT INTO cloudinary_image_upload_reservations(provider_public_id,reservation_token,product_id,expires_at)
          VALUES($1,$2,$3,NOW()+INTERVAL '15 minutes')`, [item.providerPublicId, item.reservationToken, productId]);
      }
      return true;
    });
  }

  async renewCloudinaryImageUploadReservations(publicIds, reservationToken) {
    const result = await this.pool.query(`UPDATE cloudinary_image_upload_reservations SET expires_at=NOW()+INTERVAL '15 minutes'
      WHERE provider_public_id=ANY($1::text[]) AND reservation_token=$2 AND expires_at>NOW()`, [publicIds, reservationToken]);
    return result.rowCount;
  }

  async failCloudinaryImageUploadReservations(reservations, { uncertainUpload = true } = {}) {
    return this.transaction(async (client) => {
      let queued = 0;
      for (const item of [...reservations].sort((a, b) => a.providerPublicId.localeCompare(b.providerPublicId))) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${item.providerPublicId}`]);
        const removed = await client.query(`DELETE FROM cloudinary_image_upload_reservations
          WHERE provider_public_id=$1 AND reservation_token=$2 RETURNING provider_public_id`, [item.providerPublicId, item.reservationToken]);
        if (removed.rowCount) {
          const reason = uncertainUpload ? "uncertain_upload" : "deletion";
          const inserted = await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason, uncertain_since)
            VALUES($1,$2,CASE WHEN $2='uncertain_upload' THEN NOW() ELSE NULL END)
            ON CONFLICT(provider_public_id) DO NOTHING RETURNING provider_public_id`, [item.providerPublicId, reason]);
          queued += inserted.rowCount;
          if (uncertainUpload) await client.query(`UPDATE pending_cloudinary_image_deletions
            SET cleanup_reason='uncertain_upload', uncertain_since=COALESCE(uncertain_since,NOW()) WHERE provider_public_id=$1`, [item.providerPublicId]);
        }
      }
      return queued;
    });
  }

  async getCloudinaryCleanupCandidates(limit = 100, { bypassBackoff = false } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 100, 500));
    const result = await this.pool.query(`
      SELECT provider_public_id AS "providerPublicId" FROM pending_cloudinary_image_deletions
      WHERE ($2::boolean OR retry_after IS NULL OR retry_after<=NOW())
        AND (cleanup_started_at IS NULL OR cleanup_started_at<=NOW()-INTERVAL '10 minutes')
      UNION
      SELECT provider_public_id AS "providerPublicId" FROM cloudinary_image_upload_reservations WHERE expires_at<=NOW()
      ORDER BY "providerPublicId" LIMIT $1`, [safeLimit, bypassBackoff]);
    return result.rows;
  }

  async countCloudinaryCleanupCandidates({ bypassBackoff = false } = {}) {
    const result = await this.pool.query(`SELECT COUNT(*)::int AS count FROM (
      SELECT provider_public_id FROM pending_cloudinary_image_deletions
      WHERE ($1::boolean OR retry_after IS NULL OR retry_after<=NOW())
        AND (cleanup_started_at IS NULL OR cleanup_started_at<=NOW()-INTERVAL '10 minutes')
      UNION SELECT provider_public_id FROM cloudinary_image_upload_reservations WHERE expires_at<=NOW()
    ) eligible`, [bypassBackoff]);
    return result.rows[0].count;
  }

  async getPendingCloudinaryImageDeletions(limit = 100, { readyOnly = false } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 100, 500));
    const result = await this.pool.query(
      `SELECT provider_public_id AS "providerPublicId", queued_at AS "queuedAt", attempts,
              last_attempt_at AS "lastAttemptAt", retry_after AS "retryAfter",
              cleanup_reason AS "cleanupReason", uncertain_since AS "uncertainSince",
              (cleanup_started_at > NOW()-INTERVAL '10 minutes') AS "cleanupInProgress" FROM pending_cloudinary_image_deletions
       WHERE ($2::boolean = FALSE OR retry_after IS NULL OR retry_after <= NOW())
       ORDER BY queued_at ASC LIMIT $1`,
      [safeLimit, readyOnly],
    );
    return result.rows;
  }

  async completeCloudinaryImageDeletion(publicId) {
    await this.pool.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
  }

  async recordCloudinaryImageDeletionFailure(publicId) {
    await this.pool.query(
      "UPDATE pending_cloudinary_image_deletions SET attempts=attempts+1, last_attempt_at=NOW() WHERE provider_public_id=$1",
      [publicId],
    );
  }

  async countPendingCloudinaryImageDeletions() {
    const result = await this.pool.query("SELECT COUNT(*)::int AS count FROM pending_cloudinary_image_deletions");
    return result.rows[0].count;
  }

  async countActiveCloudinaryImageUploadReservations() {
    const result = await this.pool.query("SELECT COUNT(*)::int AS count FROM cloudinary_image_upload_reservations WHERE expires_at>NOW()");
    return result.rows[0].count;
  }

  async getCloudinaryCleanupStatus() {
    const [queuedCount, expiredReservations, pending, eligible, reservations, next, uncertain] = await Promise.all([
      this.countPendingCloudinaryImageDeletions(),
      this.pool.query("SELECT COUNT(*)::int AS count FROM cloudinary_image_upload_reservations WHERE expires_at<=NOW()"),
      this.getPendingCloudinaryImageDeletions(100),
      this.countCloudinaryCleanupCandidates(),
      this.pool.query("SELECT COUNT(*)::int AS count FROM cloudinary_image_upload_reservations WHERE expires_at>NOW()"),
      this.pool.query(`SELECT MIN(ready_at) AS "nextEligibleAt" FROM (
        SELECT GREATEST(COALESCE(retry_after, queued_at),
          COALESCE(cleanup_started_at + INTERVAL '10 minutes', '-infinity'::timestamptz)) AS ready_at
        FROM pending_cloudinary_image_deletions
        UNION ALL SELECT expires_at AS ready_at FROM cloudinary_image_upload_reservations
      ) pending WHERE ready_at>NOW()`),
      this.pool.query(`SELECT COUNT(*)::int AS count, MIN(created_at) AS "oldestSince" FROM (
        SELECT provider_public_id, MIN(created_at) AS created_at FROM (
          SELECT provider_public_id, COALESCE(uncertain_since, queued_at) AS created_at
          FROM pending_cloudinary_image_deletions WHERE cleanup_reason='uncertain_upload'
          UNION ALL
          SELECT provider_public_id, created_at FROM cloudinary_image_upload_reservations WHERE expires_at<=NOW()
        ) upload_work GROUP BY provider_public_id
      ) unresolved_uploads`),
    ]);
    const expiredReservationCount = expiredReservations.rows[0].count;
    return { count: queuedCount + expiredReservationCount, queuedCount, expiredReservations: expiredReservationCount, pending,
      eligibleCount: eligible, activeReservations: reservations.rows[0].count, nextEligibleAt: next.rows[0].nextEligibleAt,
      uncertainUploads: uncertain.rows[0].count, oldestUncertainUploadAt: uncertain.rows[0].oldestSince };
  }

  async hasCloudinaryImageReference(publicId) {
    const result = await this.pool.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 LIMIT 1", [publicId]);
    return result.rowCount > 0;
  }

  async withCloudinaryCleanupLock(callback) {
    const client = await this.pool.connect();
    let locked = false;
    try {
      const result = await client.query("SELECT pg_try_advisory_lock(hashtext($1)) AS locked", ["daspar:cloudinary-cleanup-worker"]);
      locked = result.rows[0]?.locked === true;
      if (!locked) return { skipped: true };
      return await callback();
    } finally {
      if (locked) await client.query("SELECT pg_advisory_unlock(hashtext($1))", ["daspar:cloudinary-cleanup-worker"]).catch(() => {});
      client.release();
    }
  }

  async withCloudinaryPublicIdLock(publicId, callback) {
    const client = await this.pool.connect();
    let locked = false;
    try {
      const key = `daspar:cloudinary:${publicId}`;
      await client.query("SELECT pg_advisory_lock(hashtext($1))", [key]);
      locked = true;
      const referenced = await client.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 LIMIT 1", [publicId]);
      if (referenced.rowCount) {
        await client.query("BEGIN");
        try {
          await client.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1 AND expires_at<=NOW()", [publicId]);
          await client.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=$1", [publicId]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw error;
        }
        return { referenced: true };
      }
      const reservation = await client.query(`SELECT expires_at>NOW() AS active FROM cloudinary_image_upload_reservations
        WHERE provider_public_id=$1 FOR UPDATE`, [publicId]);
      if (reservation.rowCount && reservation.rows[0].active) return { reserved: true };
      if (reservation.rowCount) {
        await client.query("BEGIN");
        try {
          await client.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=$1 AND expires_at<=NOW()", [publicId]);
          await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason, uncertain_since)
            VALUES($1, 'uncertain_upload', NOW()) ON CONFLICT(provider_public_id) DO UPDATE
            SET cleanup_reason='uncertain_upload', uncertain_since=COALESCE(pending_cloudinary_image_deletions.uncertain_since, NOW())`, [publicId]);
          await client.query("COMMIT");
        } catch (error) {
          await client.query("ROLLBACK").catch(() => {});
          throw error;
        }
      }
      return await callback(client);
    } finally {
      if (locked) await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`daspar:cloudinary:${publicId}`]).catch(() => {});
      client.release();
    }
  }

  async addProductImage(id, { assetUrl, providerPublicId }) {
    return this.addProductImages(id, [{ assetUrl, providerPublicId }]);
  }

  async addProductImages(id, assets, { reservationToken = null } = {}) {
    return this.transaction(async (client) => {
      const locked = await client.query("SELECT images FROM products WHERE id=$1 FOR UPDATE", [id]);
      if (locked.rowCount === 0) return null;
      for (const publicId of [...new Set(assets.map((asset) => asset.providerPublicId))].sort()) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${publicId}`]);
        if (reservationToken) {
          const reservation = await client.query(`SELECT 1 FROM cloudinary_image_upload_reservations
            WHERE provider_public_id=$1 AND reservation_token=$2 AND product_id=$3 AND expires_at>NOW() FOR UPDATE`, [publicId, reservationToken, id]);
          if (!reservation.rowCount) throw new Error("The image upload reservation expired or is no longer owned by this request.");
        }
        const shared = await client.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 AND product_id<>$2 LIMIT 1", [publicId, id]);
        if (shared.rowCount) throw new Error("Cloudinary public ID is already attached to another product.");
      }
      const images = Array.isArray(locked.rows[0].images) ? locked.rows[0].images : [];
      for (const asset of assets) {
        if (!images.includes(asset.assetUrl)) images.push(asset.assetUrl);
        await client.query(
          `INSERT INTO product_image_assets(id, product_id, asset_url, provider, provider_public_id)
           VALUES($1, $2, $3, 'cloudinary', $4) ON CONFLICT(product_id, provider_public_id) DO NOTHING`,
          [crypto.randomUUID(), id, asset.assetUrl, asset.providerPublicId],
        );
      }
      await client.query("UPDATE products SET images=$2::jsonb, updated_at=NOW() WHERE id=$1", [id, JSON.stringify(images)]);
      const publicIds = assets.map((asset) => asset.providerPublicId).filter((publicId) => typeof publicId === "string" && publicId.length > 0);
      if (publicIds.length > 0) {
        await client.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[])", [publicIds]);
        if (reservationToken) await client.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=ANY($1::text[]) AND reservation_token=$2", [publicIds, reservationToken]);
      }
      return this.getProductById(id, client);
    });
  }

  async getUploadedImageAssets(productId) {
    const result = await this.pool.query("SELECT provider_public_id AS \"providerPublicId\" FROM product_image_assets WHERE product_id=$1", [productId]);
    return result.rows;
  }

  async replaceProductImages(id, assets, { reservationToken = null } = {}) {
    return this.transaction(async (client) => {
      const product = await client.query("SELECT images FROM products WHERE id=$1 FOR UPDATE", [id]);
      if (!product.rowCount) return null;
      const old = await client.query("SELECT provider_public_id FROM product_image_assets WHERE product_id=$1", [id]);
      const allIds = [...new Set([...old.rows.map((row) => row.provider_public_id), ...assets.map((asset) => asset.providerPublicId)])].sort();
      for (const publicId of allIds) await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${publicId}`]);
      if (reservationToken) {
        for (const asset of assets) {
          const reservation = await client.query(`SELECT 1 FROM cloudinary_image_upload_reservations
            WHERE provider_public_id=$1 AND reservation_token=$2 AND product_id=$3 AND expires_at>NOW() FOR UPDATE`, [asset.providerPublicId, reservationToken, id]);
          if (!reservation.rowCount) throw new Error("The image upload reservation expired or is no longer owned by this request.");
        }
      }
      for (const asset of assets) {
        const shared = await client.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 AND product_id<>$2 LIMIT 1", [asset.providerPublicId, id]);
        if (shared.rowCount) throw new Error("Cloudinary public ID is already attached to another product.");
      }
      const incomingIds = new Set(assets.map((asset) => asset.providerPublicId));
      for (const { provider_public_id: publicId } of old.rows) {
        if (incomingIds.has(publicId)) continue;
        const other = await client.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 AND product_id<>$2 LIMIT 1", [publicId, id]);
        if (!other.rowCount) await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason)
          VALUES($1, 'deletion') ON CONFLICT(provider_public_id) DO NOTHING`, [publicId]);
      }
      await client.query("DELETE FROM product_image_assets WHERE product_id=$1", [id]);
      const images = assets.map((asset) => asset.assetUrl);
      for (const asset of assets) await client.query(`INSERT INTO product_image_assets(id, product_id, asset_url, provider, provider_public_id)
        VALUES($1,$2,$3,'cloudinary',$4)`, [crypto.randomUUID(), id, asset.assetUrl, asset.providerPublicId]);
      await client.query("UPDATE products SET images=$2::jsonb,updated_at=NOW() WHERE id=$1", [id, JSON.stringify(images)]);
      if (assets.length) {
        await client.query("DELETE FROM pending_cloudinary_image_deletions WHERE provider_public_id=ANY($1::text[])", [assets.map((asset) => asset.providerPublicId)]);
        if (reservationToken) await client.query("DELETE FROM cloudinary_image_upload_reservations WHERE provider_public_id=ANY($1::text[]) AND reservation_token=$2", [assets.map((asset) => asset.providerPublicId), reservationToken]);
      }
      return this.getProductById(id, client);
    });
  }

  async removeProductImage(id, assetUrl) {
    return this.transaction(async (client) => {
      const product = await client.query("SELECT images FROM products WHERE id=$1 FOR UPDATE", [id]);
      if (!product.rowCount) return null;
      const asset = await client.query("SELECT provider_public_id FROM product_image_assets WHERE product_id=$1 AND asset_url=$2 FOR UPDATE", [id, assetUrl]);
      const images = (Array.isArray(product.rows[0].images) ? product.rows[0].images : []).filter((url) => url !== assetUrl);
      if (asset.rowCount) {
        const publicId = asset.rows[0].provider_public_id;
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`daspar:cloudinary:${publicId}`]);
        await client.query("DELETE FROM product_image_assets WHERE product_id=$1 AND asset_url=$2", [id, assetUrl]);
        const shared = await client.query("SELECT 1 FROM product_image_assets WHERE provider_public_id=$1 LIMIT 1", [publicId]);
        if (!shared.rowCount) await client.query(`INSERT INTO pending_cloudinary_image_deletions(provider_public_id, cleanup_reason)
          VALUES($1, 'deletion') ON CONFLICT(provider_public_id) DO NOTHING`, [publicId]);
      }
      await client.query("UPDATE products SET images=$2::jsonb,updated_at=NOW() WHERE id=$1", [id, JSON.stringify(images)]);
      return this.getProductById(id, client);
    });
  }

  async getProductImageAssets(productId) {
    const result = await this.pool.query(`SELECT asset_url AS "assetUrl", provider, provider_public_id AS "providerPublicId"
      FROM product_image_assets WHERE product_id=$1 ORDER BY created_at,id`, [productId]);
    const product = await this.getProductById(productId);
    if (!product) return null;
    const byUrl = new Map(result.rows.map((asset) => [asset.assetUrl, asset]));
    return product.images.map((assetUrl, index) => ({ assetUrl, ...(byUrl.get(assetUrl) || { provider: "legacy", providerPublicId: null }), primary: index === 0 }));
  }

  async getAdminByEmail(email) {
    const normalized = String(email || "").trim().toLowerCase();
    const result = await this.pool.query(
      `SELECT id, email, salt, password_hash AS "passwordHash", role FROM admins WHERE LOWER(email)=$1`, [normalized],
    );
    return result.rows[0] || null;
  }

  async getAdminById(id) {
    const result = await this.pool.query(`SELECT id, email, role FROM admins WHERE id=$1`, [id]);
    return result.rows[0] || null;
  }

  async getSetupStatus() {
    return this.transaction(async (client) => {
      const state = await client.query("SELECT setup_completed_at FROM admin_setup_state WHERE singleton=TRUE FOR UPDATE");
      if (state.rowCount === 0) throw new Error("Administrator setup state has not been initialized.");
      const admins = await client.query("SELECT 1 FROM admins LIMIT 1");
      if (admins.rowCount > 0 && !state.rows[0].setup_completed_at) {
        await client.query("UPDATE admin_setup_state SET setup_completed_at=NOW() WHERE singleton=TRUE");
        return { setupComplete: true };
      }
      return { setupComplete: Boolean(state.rows[0].setup_completed_at) };
    });
  }

  async createInitialAdmin({ email, password }) {
    const normalized = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error("A valid administrator email is required.");
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      throw new Error("The administrator password must contain 12 to 128 characters.");
    }
    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    const recoveryKey = makeRecoveryKey();
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["daspar:initial-admin"]);
      const state = await client.query("SELECT setup_completed_at FROM admin_setup_state WHERE singleton=TRUE FOR UPDATE");
      if (state.rowCount === 0) throw new Error("Administrator setup state has not been initialized.");
      const count = await client.query("SELECT COUNT(*)::int AS count FROM admins");
      if (state.rows[0].setup_completed_at || count.rows[0].count !== 0) {
        if (!state.rows[0].setup_completed_at && count.rows[0].count !== 0) {
          await client.query("UPDATE admin_setup_state SET setup_completed_at=NOW() WHERE singleton=TRUE");
        }
        throw new Error("Administrator setup is permanently locked after the first account is created.");
      }
      const result = await client.query(
        `INSERT INTO admins(id, email, salt, password_hash) VALUES($1, $2, $3, $4)
         RETURNING id, email, role`,
        [crypto.randomUUID(), normalized, salt, passwordHash],
      );
      await client.query(
        `UPDATE admin_setup_state SET setup_completed_at=NOW(), recovery_key_hash=$1, recovery_key_ciphertext=$2 WHERE singleton=TRUE`,
        [hashToken(recoveryKey), encryptRecoveryKey(recoveryKey)],
      );
      return { ...result.rows[0], recoveryKey };
    });
  }

  async getRecoveryKeyForAdmin(adminId) {
    const result = await this.pool.query(
      `SELECT s.recovery_key_ciphertext FROM admin_setup_state s JOIN admins a ON a.id=$1 WHERE s.singleton=TRUE`, [adminId],
    );
    if (result.rowCount === 0 || !result.rows[0].recovery_key_ciphertext) return null;
    return decryptRecoveryKey(result.rows[0].recovery_key_ciphertext);
  }

  async rotateRecoveryKey(adminId, currentPassword) {
    const recoveryKey = makeRecoveryKey();
    return this.transaction(async (client) => {
      const admin = await client.query("SELECT salt,password_hash FROM admins WHERE id=$1 FOR UPDATE", [adminId]);
      if (admin.rowCount === 0 || !verifyPassword(currentPassword, admin.rows[0]?.salt, admin.rows[0]?.password_hash)) return null;
      await client.query("SELECT singleton FROM admin_setup_state WHERE singleton=TRUE FOR UPDATE");
      await client.query(
        "UPDATE admin_setup_state SET recovery_key_hash=$1,recovery_key_ciphertext=$2 WHERE singleton=TRUE",
        [hashToken(recoveryKey), encryptRecoveryKey(recoveryKey)],
      );
      return recoveryKey;
    });
  }

  async resetAdminPasswordWithRecoveryKey({ email, recoveryKey, password }) {
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      throw new Error("The new password must contain 12 to 128 characters.");
    }
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const newRecoveryKey = makeRecoveryKey();
    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    return this.transaction(async (client) => {
      const admin = await client.query("SELECT id,email FROM admins WHERE LOWER(email)=$1 FOR UPDATE", [normalizedEmail]);
      if (admin.rowCount === 0) return null;
      const state = await client.query("SELECT recovery_key_hash FROM admin_setup_state WHERE singleton=TRUE FOR UPDATE");
      if (state.rowCount === 0 || !matchesRecoveryKey(recoveryKey, state.rows[0]?.recovery_key_hash)) return null;
      const adminId = admin.rows[0].id;
      await client.query("UPDATE admins SET salt=$2,password_hash=$3,updated_at=NOW() WHERE id=$1", [adminId, salt, passwordHash]);
      await client.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
      await client.query(
        "UPDATE admin_setup_state SET recovery_key_hash=$1,recovery_key_ciphertext=$2 WHERE singleton=TRUE",
        [hashToken(newRecoveryKey), encryptRecoveryKey(newRecoveryKey)],
      );
      return { id: adminId, email: admin.rows[0].email, recoveryKey: newRecoveryKey };
    });
  }

  async createSession(adminId, ttlHours = config.sessionTtlHours) {
    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    const result = await this.pool.query(
      `INSERT INTO sessions(token_hash, admin_id, expires_at)
       VALUES($1, $2, NOW() + ($3::int * INTERVAL '1 hour'))
       RETURNING created_at AS "createdAt", expires_at AS "expiresAt"`,
      [tokenHash, adminId, ttlHours],
    );
    return { token, createdAt: mapDate(result.rows[0].createdAt), expiresAt: mapDate(result.rows[0].expiresAt) };
  }

  async getSession(token) {
    if (typeof token !== "string" || token.length < 32 || token.length > 256) return null;
    const result = await this.pool.query(
      `SELECT s.token_hash, s.admin_id AS "adminId", a.email AS "adminEmail", a.role,
              s.created_at AS "createdAt", s.expires_at AS "expiresAt"
       FROM sessions s JOIN admins a ON a.id=s.admin_id
       WHERE s.token_hash=$1 AND s.expires_at > NOW()`, [hashToken(token)],
    );
    return result.rows[0] ? { ...result.rows[0], createdAt: mapDate(result.rows[0].createdAt), expiresAt: mapDate(result.rows[0].expiresAt) } : null;
  }

  async deleteSession(token) {
    if (typeof token !== "string" || token.length < 32 || token.length > 256) return false;
    const result = await this.pool.query("DELETE FROM sessions WHERE token_hash=$1", [hashToken(token)]);
    return result.rowCount > 0;
  }

  async deleteAdminSessions(adminId) {
    const result = await this.pool.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
    return result.rowCount;
  }

  async changeAdminPassword(adminId, currentPassword, newPassword) {
    if (typeof newPassword !== "string" || newPassword.length < 12 || newPassword.length > 128) {
      throw new Error("The new password must contain 12 to 128 characters.");
    }
    return this.transaction(async (client) => {
      const result = await client.query("SELECT salt, password_hash FROM admins WHERE id=$1 FOR UPDATE", [adminId]);
      if (result.rowCount === 0) return false;
      if (!verifyPassword(currentPassword, result.rows[0].salt, result.rows[0].password_hash)) return false;
      const salt = generateSalt();
      const passwordHash = hashPassword(newPassword, salt);
      await client.query("UPDATE admins SET salt=$2, password_hash=$3, updated_at=NOW() WHERE id=$1", [adminId, salt, passwordHash]);
      await client.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
      return true;
    });
  }

  async setAdminPassword(adminId, password) {
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      throw new Error("The administrator password must contain 12 to 128 characters.");
    }
    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    return this.transaction(async (client) => {
      const result = await client.query("UPDATE admins SET salt=$2, password_hash=$3, updated_at=NOW() WHERE id=$1 RETURNING email", [adminId, salt, passwordHash]);
      if (result.rowCount === 0) return false;
      await client.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
      return result.rows[0].email;
    });
  }

  async updateAdminEmail(adminId, email) {
    const normalized = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new Error("A valid email address is required.");
    return this.transaction(async (client) => {
      const result = await client.query("UPDATE admins SET email=$2, updated_at=NOW() WHERE id=$1 RETURNING id, email, role", [adminId, normalized]);
      if (result.rowCount === 0) return null;
      await client.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
      return result.rows[0];
    });
  }

  async createPasswordResetToken(email, token, ttlMinutes = 30) {
    const admin = await this.getAdminByEmail(email);
    if (!admin) return null;
    const tokenHash = hashToken(token);
    await this.transaction(async (client) => {
      await client.query("DELETE FROM password_reset_tokens WHERE admin_id=$1", [admin.id]);
      await client.query(
        `INSERT INTO password_reset_tokens(token_hash, admin_id, expires_at)
         VALUES($1, $2, NOW() + ($3::int * INTERVAL '1 minute'))`,
        [tokenHash, admin.id, ttlMinutes],
      );
    });
    return { id: admin.id, email: admin.email };
  }

  async deletePasswordResetToken(token) {
    if (typeof token !== "string" || token.length < 32 || token.length > 256) return false;
    const result = await this.pool.query("DELETE FROM password_reset_tokens WHERE token_hash=$1", [hashToken(token)]);
    return result.rowCount > 0;
  }

  async consumePasswordReset(token, password) {
    if (typeof token !== "string" || token.length < 32 || token.length > 256) return false;
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
      throw new Error("The new password must contain 12 to 128 characters.");
    }
    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    return this.transaction(async (client) => {
      const reset = await client.query(
        `SELECT admin_id FROM password_reset_tokens
         WHERE token_hash=$1 AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`, [hashToken(token)],
      );
      if (reset.rowCount === 0) return false;
      const adminId = reset.rows[0].admin_id;
      await client.query("UPDATE admins SET salt=$2, password_hash=$3, updated_at=NOW() WHERE id=$1", [adminId, salt, passwordHash]);
      await client.query("DELETE FROM sessions WHERE admin_id=$1", [adminId]);
      await client.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE token_hash=$1", [hashToken(token)]);
      return true;
    });
  }

  async addContactInquiry({ name, email, subject, message }) {
    return this.transaction(async (client) => {
      const id = crypto.randomUUID();
      const result = await client.query(
        `INSERT INTO contact_inquiries(id, name, email, subject, message, status, updated_at)
         VALUES($1, $2, $3, $4, $5, 'new', NOW())
         RETURNING id, name, email, subject, message, status,
                   created_at AS "createdAt", updated_at AS "updatedAt"`,
        [id, name.trim(), email.trim().toLowerCase(), subject.trim(), message.trim()],
      );
      const inquiry = result.rows[0];
      await this.enqueueNotification(client, {
        dedupeKey: `enquiry:${id}:received:business`,
        eventType: "enquiry_received_admin",
        recipientEmail: config.contactRecipientEmail,
        enquiryId: id,
      });
      await this.enqueueNotification(client, {
        dedupeKey: `enquiry:${id}:received:customer`,
        eventType: "enquiry_received_customer",
        recipientEmail: inquiry.email,
        enquiryId: id,
      });
      return {
        ...inquiry,
        createdAt: mapDate(inquiry.createdAt),
        updatedAt: mapDate(inquiry.updatedAt),
      };
    });
  }

  async getContactInquiries({ limit = 100, page = 1, status, search } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 100, 200));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const where = [];
    const values = [];
    if (["new", "in_progress", "resolved", "closed"].includes(status)) {
      values.push(status);
      where.push(`c.status=$${values.length}`);
    }
    if (typeof search === "string" && search.trim()) {
      const term = search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
      values.push(term);
      const parameter = `$${values.length}`;
      where.push(`(c.name ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\' OR c.email ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\' OR c.subject ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\')`);
    }
    values.push(safeLimit);
    const limitParameter = `$${values.length}`;
    values.push((safePage - 1) * safeLimit);
    const offsetParameter = `$${values.length}`;
    const whereClause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const result = await this.pool.query(
      `SELECT c.id, c.name, c.email, c.subject, c.message, c.status,
              c.created_at AS "createdAt", c.updated_at AS "updatedAt"
       FROM contact_inquiries c
       ${whereClause}
       ORDER BY c.created_at DESC, c.id
       LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
      values,
    );
    return result.rows.map((row) => ({
      ...row,
      createdAt: mapDate(row.createdAt),
      updatedAt: mapDate(row.updatedAt),
    }));
  }

  async countContactInquiries({ status, search } = {}) {
    const where = [];
    const values = [];
    if (["new", "in_progress", "resolved", "closed"].includes(status)) {
      values.push(status);
      where.push(`status=$${values.length}`);
    }
    if (typeof search === "string" && search.trim()) {
      const term = search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
      values.push(term);
      const parameter = `$${values.length}`;
      where.push(`(name ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\' OR email ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\' OR subject ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\')`);
    }
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM contact_inquiries
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
      values,
    );
    return result.rows[0].count;
  }

  async getContactInquiryById(id) {
    const result = await this.pool.query(
      `SELECT id, name, email, subject, message, status,
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM contact_inquiries
       WHERE id=$1`,
      [id],
    );
    if (!result.rows[0]) return null;
    return {
      ...result.rows[0],
      createdAt: mapDate(result.rows[0].createdAt),
      updatedAt: mapDate(result.rows[0].updatedAt),
    };
  }

  async updateContactInquiryStatus(id, status, reason, adminId) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT id,status,name,email,subject FROM contact_inquiries WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (existing.rowCount === 0) return { notFound: true };
      const previousStatus = existing.rows[0].status;
      if (previousStatus === status) return { notChanged: true, previousStatus, status };
      const allowed = (
        previousStatus === "new" && ["in_progress", "resolved", "closed"].includes(status)
      ) || (
        previousStatus === "in_progress" && ["resolved", "closed"].includes(status)
      ) || (
        previousStatus === "resolved" && ["in_progress", "closed"].includes(status)
      ) || (
        previousStatus === "closed" && ["in_progress", "resolved"].includes(status)
      );
      if (!allowed) {
        return { invalidTransition: true, previousStatus, status };
      }

      await client.query(
        "UPDATE contact_inquiries SET status=$2, updated_at=NOW() WHERE id=$1",
        [id, status],
      );
      const historyId = crypto.randomUUID();
      await client.query(
        `INSERT INTO enquiry_status_history
         (id, enquiry_id, previous_status, new_status, changed_by_admin_id, reason, changed_at)
         VALUES($1,$2,$3,$4,$5,$6,NOW())`,
        [historyId, id, previousStatus, status, adminId, reason || ""],
      );
      await this.enqueueNotification(client, {
        dedupeKey: `enquiry:${id}:status:${historyId}`,
        eventType: "enquiry_status_changed",
        recipientEmail: existing.rows[0].email,
        enquiryId: id,
        eventData: { status },
      });
      return { previousStatus, status };
    });
  }

  async getContactInquiryHistory(id) {
    const result = await this.pool.query(
      `SELECT h.id, h.previous_status AS "previousStatus", h.new_status AS "newStatus",
              h.changed_by_admin_id AS "adminId", a.email AS "adminEmail",
              h.reason, h.changed_at AS "changedAt"
       FROM enquiry_status_history h
       JOIN admins a ON a.id=h.changed_by_admin_id
       WHERE h.enquiry_id=$1
       ORDER BY h.changed_at ASC, h.id ASC`,
      [id],
    );
    return result.rows.map((row) => ({ ...row, changedAt: mapDate(row.changedAt) }));
  }

  async addContactInquiryNote(id, note, adminId) {
    return this.transaction(async (client) => {
      const existing = await client.query("SELECT id FROM contact_inquiries WHERE id=$1 FOR UPDATE", [id]);
      if (existing.rowCount === 0) return { notFound: true };
      const result = await client.query(
        `INSERT INTO enquiry_notes(id, enquiry_id, admin_id, note, created_at)
         VALUES($1,$2,$3,$4,NOW())
         RETURNING id, enquiry_id AS "enquiryId", admin_id AS "adminId", note,
                   created_at AS "createdAt"`,
        [crypto.randomUUID(), id, adminId, note],
      );
      return {
        note: {
          ...result.rows[0],
          createdAt: mapDate(result.rows[0].createdAt),
        },
      };
    });
  }

  async getContactInquiryNotes(id) {
    const result = await this.pool.query(
      `SELECT n.id, n.enquiry_id AS "enquiryId", n.admin_id AS "adminId",
              a.email AS "adminEmail", n.note, n.created_at AS "createdAt"
       FROM enquiry_notes n
       JOIN admins a ON a.id=n.admin_id
       WHERE n.enquiry_id=$1
       ORDER BY n.created_at ASC, n.id ASC`,
      [id],
    );
    return result.rows.map((row) => ({ ...row, createdAt: mapDate(row.createdAt) }));
  }

  async createOrder(input, adminId) {
    return this.transaction((client) => this.createOrderUsingClient(client, input, adminId, null));
  }

  async createOrderUsingClient(client, input, adminId, sourceInquiryId) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["daspar:order-create"]);
      if (sourceInquiryId) {
        const enquiry = await client.query(
          "SELECT id FROM contact_inquiries WHERE id=$1",
          [sourceInquiryId],
        );
        if (!enquiry.rowCount) return { notFound: true };
        const duplicate = await client.query(
          "SELECT id FROM orders WHERE source_inquiry_id=$1 LIMIT 1",
          [sourceInquiryId],
        );
        if (duplicate.rowCount) return { duplicate: true };
      }

      const customer = input.customer;
      const additionalCost = toMoney(input.additionalCostAmount === undefined ? "0.00" : input.additionalCostAmount);
      let subtotalCents = 0;
      const snapshots = [];
      for (const item of input.items) {
        const product = await client.query(
          `SELECT id,name,category_label AS "categoryLabel",description,specifications
           FROM products WHERE id=$1`,
          [item.productId],
        );
        if (!product.rowCount) return { invalidProduct: item.productId };
        const unitPrice = toMoney(item.unitPrice);
        if (unitPrice === null) return { invalidMoney: true };
        const lineCents = toCents(unitPrice) * item.quantity;
        subtotalCents += lineCents;
        snapshots.push({
          productId: product.rows[0].id,
          productName: product.rows[0].name,
          categoryName: product.rows[0].categoryLabel,
          description: product.rows[0].description || "",
          specifications: product.rows[0].specifications || [],
          quantity: item.quantity,
          unitPrice: centsToMoney(toCents(unitPrice)),
          lineTotal: centsToMoney(lineCents),
        });
      }

      const subtotal = centsToMoney(subtotalCents);
      const total = centsToMoney(subtotalCents + toCents(additionalCost));
      const delivery = input.delivery || {};
      let order;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const orderNumber = `DASPAR-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
        const orderId = crypto.randomUUID();
        try {
          const result = await client.query(
            `INSERT INTO orders(
              id,order_number,customer_name,customer_email,customer_phone,
              source_inquiry_id,status,currency,subtotal_amount,
              additional_cost_amount,total_amount,delivery_location,
              delivery_address,delivery_notes,created_at,updated_at
            ) VALUES(
              $1,$2,$3,$4,$5,$6,'draft',$7,$8,$9,$10,$11,$12,$13,NOW(),NOW()
            ) RETURNING id,order_number AS "orderNumber",customer_name AS "customerName",
                        customer_email AS "customerEmail",customer_phone AS "customerPhone",
                        source_inquiry_id AS "sourceInquiryId",status,currency,
                        subtotal_amount AS "subtotalAmount",
                        additional_cost_amount AS "additionalCostAmount",
                        total_amount AS "totalAmount",
                        delivery_location AS "deliveryLocation",
                        delivery_address AS "deliveryAddress",
                        delivery_notes AS "deliveryNotes",
                        created_at AS "createdAt",updated_at AS "updatedAt"`,
            [
              orderId,
              orderNumber,
              customer.name.trim(),
              customer.email ? String(customer.email).trim().toLowerCase() : null,
              customer.phone.trim(),
              sourceInquiryId,
              input.currency || "KES",
              subtotal,
              additionalCost,
              total,
              delivery.location ? String(delivery.location).trim() : null,
              delivery.address ? String(delivery.address).trim() : null,
              delivery.notes ? String(delivery.notes).trim() : "",
            ],
          );
          order = result.rows[0];
          break;
        } catch (error) {
          if (error.code !== "23505" || attempt === 9) throw error;
        }
      }
      if (!order) throw new Error("Could not allocate a unique order number.");

      for (const snapshot of snapshots) {
        await client.query(
          `INSERT INTO order_items(
            id,order_id,product_id_snapshot,product_name_snapshot,
            category_name_snapshot,description_snapshot,specifications_snapshot,
            quantity,unit_price,line_total,created_at
          ) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,NOW())`,
          [
            crypto.randomUUID(),
            order.id,
            snapshot.productId,
            snapshot.productName,
            snapshot.categoryName,
            snapshot.description,
            JSON.stringify(snapshot.specifications),
            snapshot.quantity,
            snapshot.unitPrice,
            snapshot.lineTotal,
          ],
        );
      }
      await client.query(
        `INSERT INTO order_status_history(
          id,order_id,from_status,to_status,changed_by_admin_id,reason,changed_at
        ) VALUES($1,$2,NULL,'draft',$3,'Order created',NOW())`,
        [crypto.randomUUID(), order.id, adminId],
      );
      const notificationData = { status: order.status };
      await this.enqueueNotification(client, {
        dedupeKey: `order:${order.id}:created:business`,
        eventType: "order_created_admin",
        recipientEmail: config.contactRecipientEmail,
        orderId: order.id,
        eventData: notificationData,
      });
      await this.enqueueNotification(client, {
        dedupeKey: `order:${order.id}:created:customer`,
        eventType: "order_created_customer",
        recipientEmail: order.customerEmail,
        orderId: order.id,
        eventData: notificationData,
      });
      return { order };
  }

  async convertEnquiryToOrder(enquiryId, input, adminId) {
    return this.transaction(async (client) => {
      const enquiry = await client.query(
        "SELECT id,status FROM contact_inquiries WHERE id=$1 FOR UPDATE",
        [enquiryId],
      );
      if (!enquiry.rowCount) return { notFound: true };
      const duplicate = await client.query(
        "SELECT id FROM orders WHERE source_inquiry_id=$1 LIMIT 1",
        [enquiryId],
      );
      if (duplicate.rowCount) return { duplicate: true };
      const result = await this.createOrderUsingClient(client, input, adminId, enquiryId);
      if (result.notFound || result.duplicate || result.invalidProduct || result.invalidMoney) return result;

      if (["new", "in_progress"].includes(enquiry.rows[0].status)) {
        const previousStatus = enquiry.rows[0].status;
        await client.query(
          "UPDATE contact_inquiries SET status='resolved',updated_at=NOW() WHERE id=$1",
          [enquiryId],
        );
        await client.query(
          `INSERT INTO enquiry_status_history(
            id,enquiry_id,previous_status,new_status,changed_by_admin_id,reason,changed_at
          ) VALUES($1,$2,$3,'resolved',$4,'Enquiry converted to order',NOW())`,
          [crypto.randomUUID(), enquiryId, previousStatus, adminId],
        );
      }
      return result;
    });
  }

  async getOrders({ page = 1, limit = 100, status, search, createdFrom, createdTo } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 100, 200));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const where = [];
    const values = [];
    if (ORDER_STATUSES.includes(status)) {
      values.push(status);
      where.push(`o.status=$${values.length}`);
    }
    if (typeof search === "string" && search.trim()) {
      const term = search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
      values.push(term);
      const parameter = `$${values.length}`;
      where.push(`(o.order_number ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR o.customer_name ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR COALESCE(o.customer_email,'') ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR o.customer_phone ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\')`);
    }
    if (createdFrom) {
      values.push(createdFrom);
      where.push(`o.created_at>=${`$${values.length}`}::timestamptz`);
    }
    if (createdTo) {
      values.push(createdTo);
      where.push(`o.created_at<=${`$${values.length}`}::timestamptz`);
    }
    values.push(safeLimit);
    const limitParameter = `$${values.length}`;
    values.push((safePage - 1) * safeLimit);
    const offsetParameter = `$${values.length}`;
    const result = await this.pool.query(
      `SELECT o.id,o.order_number AS "orderNumber",o.customer_name AS "customerName",
              o.customer_email AS "customerEmail",o.customer_phone AS "customerPhone",
              o.source_inquiry_id AS "sourceInquiryId",o.status,o.currency,
              o.subtotal_amount AS "subtotalAmount",
              o.additional_cost_amount AS "additionalCostAmount",
              o.total_amount AS "totalAmount",
              o.delivery_location AS "deliveryLocation",
              o.delivery_address AS "deliveryAddress",o.delivery_notes AS "deliveryNotes",
              o.created_at AS "createdAt",o.updated_at AS "updatedAt"
       FROM orders o
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY o.created_at DESC,o.id
       LIMIT ${limitParameter} OFFSET ${offsetParameter}`,
      values,
    );
    return result.rows.map((row) => ({
      ...row,
      createdAt: mapDate(row.createdAt),
      updatedAt: mapDate(row.updatedAt),
    }));
  }

  async countOrders({ status, search, createdFrom, createdTo } = {}) {
    const where = [];
    const values = [];
    if (ORDER_STATUSES.includes(status)) {
      values.push(status);
      where.push(`status=$${values.length}`);
    }
    if (typeof search === "string" && search.trim()) {
      const term = search.trim().slice(0, 100).replace(/[\\%_]/g, "\\$&");
      values.push(term);
      const parameter = `$${values.length}`;
      where.push(`(order_number ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR customer_name ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR COALESCE(customer_email,'') ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\'
        OR customer_phone ILIKE '%' || ${parameter} || '%' ESCAPE E'\\\\')`);
    }
    if (createdFrom) {
      values.push(createdFrom);
      where.push(`created_at>=${`$${values.length}`}::timestamptz`);
    }
    if (createdTo) {
      values.push(createdTo);
      where.push(`created_at<=${`$${values.length}`}::timestamptz`);
    }
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM orders
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
      values,
    );
    return result.rows[0].count;
  }

  async getOrderById(id, queryClient = this.pool) {
    const orderResult = await queryClient.query(
      `SELECT o.id,o.order_number AS "orderNumber",o.customer_name AS "customerName",
              o.customer_email AS "customerEmail",o.customer_phone AS "customerPhone",
              o.source_inquiry_id AS "sourceInquiryId",o.status,o.currency,
              o.subtotal_amount AS "subtotalAmount",
              o.additional_cost_amount AS "additionalCostAmount",
              o.total_amount AS "totalAmount",
              o.delivery_location AS "deliveryLocation",
              o.delivery_address AS "deliveryAddress",o.delivery_notes AS "deliveryNotes",
              o.created_at AS "createdAt",o.updated_at AS "updatedAt",
              ci.name AS "sourceInquiryName",ci.email AS "sourceInquiryEmail",
              ci.subject AS "sourceInquirySubject"
       FROM orders o
       LEFT JOIN contact_inquiries ci ON ci.id=o.source_inquiry_id
       WHERE o.id=$1`,
      [id],
    );
    if (!orderResult.rows[0]) return null;
    const items = await queryClient.query(
      `SELECT id,product_id_snapshot AS "productId",
              product_name_snapshot AS "productName",
              category_name_snapshot AS "categoryName",
              description_snapshot AS "description",
              specifications_snapshot AS "specifications",
              quantity,unit_price AS "unitPrice",line_total AS "lineTotal",
              created_at AS "createdAt"
       FROM order_items
       WHERE order_id=$1
       ORDER BY created_at,id`,
      [id],
    );
    const row = orderResult.rows[0];
    const sourceInquiryId = row.sourceInquiryId;
    const {
      sourceInquiryName,
      sourceInquiryEmail,
      sourceInquirySubject,
      ...orderFields
    } = row;
    return {
      ...orderFields,
      sourceInquiry: sourceInquiryId ? {
        id: sourceInquiryId,
        name: sourceInquiryName,
        email: sourceInquiryEmail,
        subject: sourceInquirySubject,
      } : null,
      items: items.rows.map((item) => ({
        ...item,
        createdAt: mapDate(item.createdAt),
      })),
      createdAt: mapDate(row.createdAt),
      updatedAt: mapDate(row.updatedAt),
    };
  }

  async updateOrder(id, updates) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT id,subtotal_amount AS "subtotalAmount",additional_cost_amount AS "additionalCostAmount",
                currency,customer_name AS "customerName",customer_email AS "customerEmail",
                customer_phone AS "customerPhone",delivery_location AS "deliveryLocation",
                delivery_address AS "deliveryAddress",delivery_notes AS "deliveryNotes"
         FROM orders WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (!existing.rowCount) return { notFound: true };
      const current = existing.rows[0];
      const additionalCost = updates.additionalCostAmount === undefined
        ? current.additionalCostAmount
        : toMoney(updates.additionalCostAmount);
      const currency = updates.currency === undefined ? current.currency : updates.currency;
      const additionalCents = toCents(additionalCost);
      const subtotalCents = toCents(current.subtotalAmount);
      const total = centsToMoney(subtotalCents + additionalCents);
      const customerName = updates.customer?.name ?? updates.customerName ?? current.customerName;
      const customerEmail = updates.customer?.email ?? updates.customerEmail;
      const customerEmailValue = customerEmail === undefined
        ? current.customerEmail
        : (customerEmail === null || customerEmail === "" ? null : String(customerEmail).trim().toLowerCase());
      const customerPhone = updates.customer?.phone ?? updates.customerPhone ?? current.customerPhone;
      const deliveryLocation = updates.delivery?.location ?? updates.deliveryLocation;
      const deliveryLocationValue = deliveryLocation === undefined
        ? current.deliveryLocation
        : (deliveryLocation === "" ? null : String(deliveryLocation).trim());
      const deliveryAddress = updates.delivery?.address ?? updates.deliveryAddress;
      const deliveryAddressValue = deliveryAddress === undefined
        ? current.deliveryAddress
        : (deliveryAddress === "" ? null : String(deliveryAddress).trim());
      const deliveryNotes = updates.delivery?.notes ?? updates.deliveryNotes;
      const deliveryNotesValue = deliveryNotes === undefined ? current.deliveryNotes : String(deliveryNotes).trim();

      const result = await client.query(
        `UPDATE orders SET
          customer_name=$2,
          customer_email=$3,
          customer_phone=$4,
          currency=$5,
          additional_cost_amount=$6,
          total_amount=$7,
          delivery_location=$8,
          delivery_address=$9,
          delivery_notes=$10,
          updated_at=NOW()
         WHERE id=$1
         RETURNING id`,
        [
          id,
          customerName,
          customerEmailValue,
          customerPhone,
          currency,
          additionalCost,
          total,
          deliveryLocationValue,
          deliveryAddressValue,
          deliveryNotesValue,
        ],
      );
      return { updated: true };
    });
  }

  async updateOrderStatus(id, status, reason, adminId) {
    return this.transaction(async (client) => {
      const existing = await client.query(
        `SELECT status,customer_email AS "customerEmail"
         FROM orders WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (!existing.rowCount) return { notFound: true };
      const previousStatus = existing.rows[0].status;
      if (previousStatus === status) {
        return {
          notChanged: true,
          previousStatus,
          status,
          order: await this.getOrderById(id, client),
        };
      }
      if (!isAllowedOrderTransition(previousStatus, status)) {
        return { invalidTransition: true, previousStatus, status };
      }
      if (status === "cancelled" && !String(reason || "").trim()) {
        return { missingReason: true, previousStatus, status };
      }
      await client.query(
        "UPDATE orders SET status=$2,updated_at=clock_timestamp() WHERE id=$1",
        [id, status],
      );
      const historyId = crypto.randomUUID();
      await client.query(
        `INSERT INTO order_status_history(
          id,order_id,from_status,to_status,changed_by_admin_id,reason,changed_at
        ) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())`,
        [historyId, id, previousStatus, status, adminId, reason || ""],
      );
      await this.enqueueNotification(client, {
        dedupeKey: `order:${id}:status:${historyId}`,
        eventType: "order_status_changed",
        recipientEmail: existing.rows[0].customerEmail,
        orderId: id,
        eventData: { status },
      });
      return {
        previousStatus,
        status,
        order: await this.getOrderById(id, client),
      };
    });
  }

  async setOrderTrackingToken(id, tokenHash, expiresAt) {
    return this.transaction(async (client) => {
      const order = await client.query("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [id]);
      if (!order.rowCount) return false;
      await client.query(
        `UPDATE orders
         SET tracking_token_hash=$2,tracking_token_expires_at=$3
         WHERE id=$1`,
        [id, tokenHash, expiresAt],
      );
      return true;
    });
  }

  async getOrderTrackingByTokenHash(tokenHash) {
    const orderResult = await this.pool.query(
      `SELECT id,order_number AS "orderNumber",status,created_at AS "createdAt",
              updated_at AS "updatedAt"
       FROM orders
       WHERE tracking_token_hash=$1 AND tracking_token_expires_at>NOW()`,
      [tokenHash],
    );
    if (!orderResult.rowCount) return null;
    const order = orderResult.rows[0];
    const [items, history] = await Promise.all([
      this.pool.query(
        `SELECT product_name_snapshot AS "productName",
                category_name_snapshot AS "categoryName",quantity
         FROM order_items WHERE order_id=$1 ORDER BY created_at,id`,
        [order.id],
      ),
      this.pool.query(
        `SELECT from_status AS "fromStatus",to_status AS "toStatus",
                changed_at AS "changedAt"
         FROM order_status_history
         WHERE order_id=$1
         ORDER BY changed_at ASC,id ASC`,
        [order.id],
      ),
    ]);
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      createdAt: mapDate(order.createdAt),
      updatedAt: mapDate(order.updatedAt),
      items: items.rows,
      statusHistory: history.rows.map((row) => ({ ...row, changedAt: mapDate(row.changedAt) })),
    };
  }

  async getOrderHistory(id) {
    const result = await this.pool.query(
      `SELECT h.id,h.from_status AS "fromStatus",h.to_status AS "toStatus",
              h.changed_by_admin_id AS "adminId",a.email AS "adminEmail",
              h.reason,h.changed_at AS "changedAt"
       FROM order_status_history h
       JOIN admins a ON a.id=h.changed_by_admin_id
       WHERE h.order_id=$1
       ORDER BY h.changed_at ASC,h.id ASC`,
      [id],
    );
    return result.rows.map((row) => ({ ...row, changedAt: mapDate(row.changedAt) }));
  }

  async addOrderNote(id, note, adminId) {
    return this.transaction(async (client) => {
      const existing = await client.query("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [id]);
      if (!existing.rowCount) return { notFound: true };
      const result = await client.query(
        `INSERT INTO order_notes(id,order_id,admin_id,note,created_at)
         VALUES($1,$2,$3,$4,NOW())
         RETURNING id,order_id AS "orderId",admin_id AS "adminId",note,created_at AS "createdAt"`,
        [crypto.randomUUID(), id, adminId, note],
      );
      return { note: { ...result.rows[0], createdAt: mapDate(result.rows[0].createdAt) } };
    });
  }

  async getOrderNotes(id) {
    const result = await this.pool.query(
      `SELECT n.id,n.order_id AS "orderId",n.admin_id AS "adminId",
              a.email AS "adminEmail",n.note,n.created_at AS "createdAt"
       FROM order_notes n JOIN admins a ON a.id=n.admin_id
       WHERE n.order_id=$1
       ORDER BY n.created_at ASC,n.id ASC`,
      [id],
    );
    return result.rows.map((row) => ({ ...row, createdAt: mapDate(row.createdAt) }));
  }

  async claimNotifications(limit = 10) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 10, 50));
    return this.transaction(async (client) => {
      await client.query(
        `UPDATE notification_outbox
         SET status='failed',locked_at=NULL,last_error_code='worker_lease_expired',updated_at=NOW()
         WHERE status='processing'
           AND locked_at < NOW() - INTERVAL '5 minutes'
           AND attempt_count >= max_attempts`,
      );
      const result = await client.query(
        `WITH candidates AS (
           SELECT id
           FROM notification_outbox
           WHERE attempt_count < max_attempts
             AND (
               (status='pending' AND next_attempt_at <= NOW())
               OR (status='processing' AND locked_at < NOW() - INTERVAL '5 minutes')
             )
           ORDER BY next_attempt_at ASC,created_at ASC,id ASC
           FOR UPDATE SKIP LOCKED
           LIMIT $1
         )
         UPDATE notification_outbox n
         SET status='processing',attempt_count=n.attempt_count+1,locked_at=NOW(),updated_at=NOW()
         FROM candidates
         WHERE n.id=candidates.id
         RETURNING n.id,n.event_type AS "eventType",n.attempt_count AS "attemptCount",
                   n.max_attempts AS "maxAttempts"`,
        [safeLimit],
      );
      return result.rows;
    });
  }

  async getNotificationForDelivery(id) {
    const result = await this.pool.query(
      `SELECT id,event_type AS "eventType",recipient_email AS recipient,
              enquiry_id AS "enquiryId",order_id AS "orderId",event_data AS data
       FROM notification_outbox
       WHERE id=$1 AND status='processing'`,
      [id],
    );
    if (!result.rowCount) return null;
    const notification = result.rows[0];
    if (notification.enquiryId) {
      const enquiry = await this.pool.query(
        `SELECT name,email,subject,message
         FROM contact_inquiries WHERE id=$1`,
        [notification.enquiryId],
      );
      if (!enquiry.rowCount) return null;
      const source = enquiry.rows[0];
      return {
        ...notification,
        replyTo: notification.eventType === "enquiry_received_admin" ? source.email : undefined,
        data: {
          ...notification.data,
          name: source.name,
          email: source.email,
          subject: source.subject,
          message: source.message,
        },
      };
    }

    const order = await this.pool.query(
      `SELECT order_number AS "orderNumber",customer_name AS "customerName",
              status,currency,total_amount AS "totalAmount"
       FROM orders WHERE id=$1`,
      [notification.orderId],
    );
    if (!order.rowCount) return null;
    const orderData = order.rows[0];
    let items = [];
    if (notification.eventType === "order_created_admin" || notification.eventType === "order_created_customer") {
      const itemResult = await this.pool.query(
        `SELECT product_name_snapshot AS "productName",quantity
         FROM order_items WHERE order_id=$1 ORDER BY created_at,id`,
        [notification.orderId],
      );
      items = itemResult.rows;
    }
    return {
      ...notification,
      data: { ...orderData, ...notification.data, items },
    };
  }

  async markNotificationSent(id, providerMessageId) {
    const result = await this.pool.query(
      `UPDATE notification_outbox
       SET status='sent',sent_at=NOW(),locked_at=NULL,last_error_code=NULL,
           provider_message_id=$2,updated_at=NOW()
       WHERE id=$1 AND status='processing'`,
      [id, providerMessageId ? String(providerMessageId).slice(0, 200) : null],
    );
    return result.rowCount > 0;
  }

  async markNotificationFailed(id, errorCode) {
    const safeErrorCode = typeof errorCode === "string" && /^[a-z0-9_-]{1,64}$/i.test(errorCode)
      ? errorCode.toLowerCase()
      : "notification_processing_error";
    const result = await this.pool.query(
      `UPDATE notification_outbox
       SET status=CASE WHEN attempt_count >= max_attempts THEN 'failed' ELSE 'pending' END,
           next_attempt_at=CASE
             WHEN attempt_count >= max_attempts THEN next_attempt_at
             WHEN attempt_count=1 THEN NOW()+INTERVAL '1 minute'
             WHEN attempt_count=2 THEN NOW()+INTERVAL '5 minutes'
             WHEN attempt_count=3 THEN NOW()+INTERVAL '30 minutes'
             ELSE NOW()+INTERVAL '2 hours'
           END,
           locked_at=NULL,last_error_code=$2,updated_at=NOW()
       WHERE id=$1 AND status='processing'`,
      [id, safeErrorCode],
    );
    return result.rowCount > 0;
  }

  async getNotifications({ page = 1, limit = 100, status, type, recipient, createdFrom, createdTo } = {}) {
    const safeLimit = Math.max(1, Math.min(Number.parseInt(limit, 10) || 100, 200));
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const where = [];
    const values = [];
    if (["pending", "processing", "sent", "failed"].includes(status)) {
      values.push(status);
      where.push(`status=$${values.length}`);
    }
    if (typeof type === "string" && /^[a-z_]{1,64}$/.test(type)) {
      values.push(type);
      where.push(`event_type=$${values.length}`);
    }
    if (typeof recipient === "string" && recipient.trim()) {
      const term = recipient.trim().slice(0, 254).replace(/[\\%_]/g, "\\$&");
      values.push(term);
      where.push(`recipient_email ILIKE '%' || $${values.length} || '%' ESCAPE E'\\\\'`);
    }
    if (createdFrom) {
      values.push(createdFrom);
      where.push(`created_at >= $${values.length}::timestamptz`);
    }
    if (createdTo) {
      values.push(createdTo);
      where.push(`created_at <= $${values.length}::timestamptz`);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const countResult = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM notification_outbox ${clause}`,
      values,
    );
    const listValues = [...values, safeLimit, (safePage - 1) * safeLimit];
    const rows = await this.pool.query(
      `SELECT id,event_type AS "eventType",status,recipient_email AS recipient,
              attempt_count AS "attemptCount",max_attempts AS "maxAttempts",
              manual_retry_count AS "manualRetryCount",next_attempt_at AS "nextAttemptAt",
              sent_at AS "sentAt",last_error_code AS "lastErrorCode",
              created_at AS "createdAt",updated_at AS "updatedAt"
       FROM notification_outbox ${clause}
       ORDER BY created_at DESC,id DESC
       LIMIT $${listValues.length - 1} OFFSET $${listValues.length}`,
      listValues,
    );
    return {
      notifications: rows.rows.map((row) => ({
        ...row,
        nextAttemptAt: mapDate(row.nextAttemptAt),
        sentAt: mapDate(row.sentAt),
        createdAt: mapDate(row.createdAt),
        updatedAt: mapDate(row.updatedAt),
      })),
      total: countResult.rows[0].count,
    };
  }

  async getNotificationById(id) {
    const result = await this.pool.query(
      `SELECT id,event_type AS "eventType",status,recipient_email AS recipient,
              attempt_count AS "attemptCount",max_attempts AS "maxAttempts",
              manual_retry_count AS "manualRetryCount",next_attempt_at AS "nextAttemptAt",
              sent_at AS "sentAt",last_error_code AS "lastErrorCode",
              provider_message_id AS "providerMessageId",created_at AS "createdAt",
              updated_at AS "updatedAt"
       FROM notification_outbox WHERE id=$1`,
      [id],
    );
    const row = result.rows[0];
    return row ? {
      ...row,
      nextAttemptAt: mapDate(row.nextAttemptAt),
      sentAt: mapDate(row.sentAt),
      createdAt: mapDate(row.createdAt),
      updatedAt: mapDate(row.updatedAt),
    } : null;
  }

  async getNotificationStats() {
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status='pending')::int AS pending,
              COUNT(*) FILTER (WHERE status='processing')::int AS processing,
              COUNT(*) FILTER (WHERE status='sent')::int AS sent,
              COUNT(*) FILTER (WHERE status='failed')::int AS failed
       FROM notification_outbox`,
    );
    return result.rows[0];
  }

  async retryNotification(id) {
    return this.transaction(async (client) => {
      const result = await client.query(
        `SELECT status,manual_retry_count AS "manualRetryCount"
         FROM notification_outbox WHERE id=$1 FOR UPDATE`,
        [id],
      );
      if (!result.rowCount) return { notFound: true };
      const notification = result.rows[0];
      if (notification.status !== "failed" || notification.manualRetryCount >= 3) {
        return { ineligible: true, status: notification.status, manualRetryCount: notification.manualRetryCount };
      }
      await client.query(
        `UPDATE notification_outbox
         SET status='pending',attempt_count=0,manual_retry_count=manual_retry_count+1,
             next_attempt_at=NOW(),locked_at=NULL,last_error_code=NULL,updated_at=NOW()
         WHERE id=$1`,
        [id],
      );
      return { retryQueued: true, manualRetryCount: notification.manualRetryCount + 1 };
    });
  }

  async logAudit({ adminId = null, adminEmail, action, productId = null, details = "" }) {
    const result = await this.pool.query(
      `INSERT INTO audit_logs(id, admin_id, admin_email, action, product_id, details)
       VALUES($1, $2, $3, $4, $5, $6)
       RETURNING id, admin_email AS "adminEmail", action, product_id AS "productId", details, created_at AS timestamp`,
      [crypto.randomUUID(), adminId, String(adminEmail || "system"), String(action).slice(0, 80), productId, String(details).slice(0, 2000)],
    );
    return result.rows[0];
  }

  async getAuditLogs({ limit = 200 } = {}) {
    const result = await this.pool.query(
      `SELECT id, admin_email AS "adminEmail", action, product_id AS "productId", details, created_at AS timestamp
       FROM audit_logs ORDER BY created_at DESC LIMIT $1`, [Math.max(1, Math.min(Number(limit) || 200, 500))],
    );
    return result.rows.map((row) => ({ ...row, timestamp: mapDate(row.timestamp) }));
  }

  async getDashboardOverview({ startAt, endExclusive }) {
    const result = await this.pool.query(
      `SELECT
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'available', COUNT(*) FILTER (WHERE availability='in_stock')::int,
          'unavailable', COUNT(*) FILTER (WHERE availability<>'in_stock')::int
        ) FROM products) AS products,
        (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'categoryId', category_id, 'label', label, 'productCount', product_count
        ) ORDER BY sort_order, category_id), '[]'::jsonb)
         FROM (
           SELECT c.id AS category_id, c.label, c.sort_order, COUNT(p.id)::int AS product_count
           FROM categories c LEFT JOIN products p ON p.category_id=c.id
           GROUP BY c.id, c.label, c.sort_order
         ) category_counts) AS "productDistributionByCategory",
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'withProducts', COUNT(*) FILTER (WHERE product_count>0)::int,
          'withoutProducts', COUNT(*) FILTER (WHERE product_count=0)::int
        ) FROM (
          SELECT c.id, COUNT(p.id) AS product_count
          FROM categories c LEFT JOIN products p ON p.category_id=c.id
          GROUP BY c.id
        ) category_totals) AS categories,
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'active', COUNT(*) FILTER (WHERE active)::int,
          'inactive', COUNT(*) FILTER (WHERE NOT active)::int
        ) FROM services) AS services,
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'new', COUNT(*) FILTER (WHERE status='new')::int,
          'pending', COUNT(*) FILTER (WHERE status IN ('new','in_progress'))::int,
          'inProgress', COUNT(*) FILTER (WHERE status='in_progress')::int,
          'resolved', COUNT(*) FILTER (WHERE status='resolved')::int,
          'closed', COUNT(*) FILTER (WHERE status='closed')::int,
          'receivedInPeriod', COUNT(*) FILTER (WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz)::int
        ) FROM contact_inquiries) AS enquiries,
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'byStatus', jsonb_build_object(
            'draft', COUNT(*) FILTER (WHERE status='draft')::int,
            'confirmed', COUNT(*) FILTER (WHERE status='confirmed')::int,
            'preparing', COUNT(*) FILTER (WHERE status='preparing')::int,
            'ready', COUNT(*) FILTER (WHERE status='ready')::int,
            'out_for_delivery', COUNT(*) FILTER (WHERE status='out_for_delivery')::int,
            'delivered', COUNT(*) FILTER (WHERE status='delivered')::int,
            'cancelled', COUNT(*) FILTER (WHERE status='cancelled')::int
          )
        ) FROM orders) AS orders,
        (SELECT jsonb_build_object(
          'total', COUNT(*)::int,
          'sent', COUNT(*) FILTER (WHERE status='sent')::int,
          'pending', COUNT(*) FILTER (WHERE status='pending')::int,
          'processing', COUNT(*) FILTER (WHERE status='processing')::int,
          'failed', COUNT(*) FILTER (WHERE status='failed')::int,
          'successRate', COALESCE(ROUND(
            100.0 * COUNT(*) FILTER (WHERE status='sent') / NULLIF(COUNT(*), 0), 2
          ), 0)::float8
        ) FROM notification_outbox) AS notifications`,
      [startAt, endExclusive],
    );
    return result.rows[0];
  }

  async getOrderReport({ startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy }) {
    const result = await this.pool.query(
      `WITH period_orders AS (
         SELECT status,currency,total_amount,created_at
         FROM orders WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       ), previous_orders AS (
         SELECT status FROM orders WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz
       ), status_counts AS (
         SELECT status,COUNT(*)::int AS count FROM period_orders GROUP BY status
       ), trend_counts AS (
         SELECT date_trunc($5::text,created_at,'UTC') AS bucket,COUNT(*)::int AS count,
                COUNT(*) FILTER (WHERE status='cancelled')::int AS cancelled
         FROM period_orders GROUP BY bucket
       ), order_values AS (
         SELECT currency,COUNT(*)::int AS order_count,
                SUM(total_amount) AS total_order_value,
                AVG(total_amount)::numeric(20,2) AS average_order_value
         FROM period_orders WHERE status<>'cancelled' GROUP BY currency
       )
       SELECT
         (SELECT COUNT(*)::int FROM period_orders) AS "totalOrders",
         COALESCE((SELECT jsonb_object_agg(status,count) FROM status_counts), '{}'::jsonb) AS "ordersByStatus",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'date',to_char(bucket AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'count',count,'cancelled',cancelled
         ) ORDER BY bucket) FROM trend_counts), '[]'::jsonb) AS trends,
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'currency',currency,'orderCount',order_count,
           'orderValue',total_order_value::text,
           'averageOrderValue',average_order_value::text
         ) ORDER BY currency) FROM order_values), '[]'::jsonb) AS "orderValueByCurrency",
         (SELECT COUNT(*)::int FROM period_orders WHERE status='cancelled') AS "cancelledOrders",
         COALESCE(ROUND(100.0 *
           (SELECT COUNT(*) FROM period_orders WHERE status='cancelled') /
           NULLIF((SELECT COUNT(*) FROM period_orders),0),2),0)::float8 AS "cancellationRate",
         (SELECT COUNT(*)::int FROM previous_orders) AS "previousTotalOrders"`,
      [startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy],
    );
    return result.rows[0];
  }

  async getEnquiryReport({ startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy }) {
    const result = await this.pool.query(
      `WITH period_enquiries AS (
         SELECT id,status,created_at FROM contact_inquiries
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       ), previous_enquiries AS (
         SELECT id FROM contact_inquiries WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz
       ), first_resolution AS (
         SELECT e.id,MIN(h.changed_at) AS resolved_at,e.created_at
         FROM contact_inquiries e
         JOIN enquiry_status_history h ON h.enquiry_id=e.id AND h.new_status='resolved'
         WHERE h.changed_at >= e.created_at
         GROUP BY e.id,e.created_at
       ), trend_counts AS (
         SELECT date_trunc($5::text,created_at,'UTC') AS bucket,COUNT(*)::int AS count
         FROM period_enquiries GROUP BY bucket
       ), status_counts AS (
         SELECT status,COUNT(*)::int AS count FROM period_enquiries GROUP BY status
       )
       SELECT
         (SELECT COUNT(*)::int FROM period_enquiries) AS "totalEnquiries",
         COALESCE((SELECT jsonb_object_agg(status,count) FROM status_counts), '{}'::jsonb) AS "enquiriesByStatus",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'date',to_char(bucket AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'count',count
         ) ORDER BY bucket)
           FROM trend_counts), '[]'::jsonb) AS trends,
         (SELECT COUNT(*)::int FROM first_resolution
           WHERE resolved_at >= $1::timestamptz AND resolved_at < $2::timestamptz) AS "resolvedInPeriod",
         (SELECT AVG(EXTRACT(EPOCH FROM (resolved_at-created_at))/60)::float8
           FROM first_resolution WHERE resolved_at >= $1::timestamptz AND resolved_at < $2::timestamptz)
           AS "averageResolutionMinutes",
         (SELECT COUNT(*)::int FROM previous_enquiries) AS "previousTotalEnquiries",
         (SELECT COUNT(*)::int FROM first_resolution
           WHERE resolved_at >= $3::timestamptz AND resolved_at < $4::timestamptz) AS "previousResolvedInPeriod"`,
      [startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy],
    );
    return result.rows[0];
  }

  async getProductReport({ startAt, endExclusive, groupBy }) {
    const result = await this.pool.query(
      `WITH category_counts AS (
         SELECT c.id AS category_id,c.label,c.sort_order,COUNT(p.id)::int AS product_count
         FROM categories c LEFT JOIN products p ON p.category_id=c.id
         GROUP BY c.id,c.label,c.sort_order
       ), created_trends AS (
         SELECT date_trunc($3::text,p.created_at,'UTC') AS bucket,COUNT(*)::int AS count
         FROM products p WHERE p.created_at >= $1::timestamptz AND p.created_at < $2::timestamptz
         GROUP BY bucket
       )
       SELECT
         (SELECT COUNT(*)::int FROM products) AS "totalProducts",
         (SELECT COUNT(*)::int FROM products WHERE availability='in_stock') AS "availableProducts",
         (SELECT COUNT(*)::int FROM products WHERE availability<>'in_stock') AS "unavailableProducts",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'categoryId',category_id,'label',label,'productCount',product_count
         ) ORDER BY product_count DESC,label,category_id) FROM category_counts), '[]'::jsonb) AS "productsByCategory",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'date',to_char(bucket AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'count',count
         ) ORDER BY bucket)
           FROM created_trends), '[]'::jsonb) AS trends`,
      [startAt, endExclusive, groupBy],
    );
    return result.rows[0];
  }

  async getRevenueReport({ startAt, endExclusive, previousStartAt, previousEndExclusive }) {
    const result = await this.pool.query(
      `WITH period_orders AS (
         SELECT currency,total_amount,status FROM orders
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       ), previous_orders AS (
         SELECT currency,total_amount,status FROM orders
         WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz
       ), values_by_currency AS (
         SELECT currency,COUNT(*)::int AS order_count,SUM(total_amount) AS order_value
         FROM period_orders WHERE status<>'cancelled' GROUP BY currency
       )
       SELECT
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'currency',currency,'orderCount',order_count,'orderValue',order_value::text
         ) ORDER BY currency) FROM values_by_currency), '[]'::jsonb) AS "orderValueByCurrency",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'currency',currency,'orderCount',order_count,'orderValue',order_value::text
         ) ORDER BY currency) FROM (
           SELECT currency,COUNT(*)::int AS order_count,SUM(total_amount) AS order_value
           FROM previous_orders WHERE status<>'cancelled' GROUP BY currency
         ) previous_values), '[]'::jsonb) AS "previousOrderValueByCurrency",
         (SELECT COUNT(*)::int FROM period_orders WHERE status='cancelled') AS "cancelledOrders",
         (SELECT COUNT(*)::int FROM period_orders) AS "totalOrders"`,
      [startAt, endExclusive, previousStartAt, previousEndExclusive],
    );
    return result.rows[0];
  }

  async getNotificationReport({ startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy }) {
    const result = await this.pool.query(
      `WITH period_notifications AS (
         SELECT event_type,status,created_at FROM notification_outbox
         WHERE created_at >= $1::timestamptz AND created_at < $2::timestamptz
       ), type_counts AS (
         SELECT event_type,COUNT(*)::int AS count FROM period_notifications GROUP BY event_type
       ), trend_counts AS (
         SELECT date_trunc($5::text,created_at,'UTC') AS bucket,COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status='sent')::int AS sent,
                COUNT(*) FILTER (WHERE status='failed')::int AS failed
         FROM period_notifications GROUP BY bucket
       ), failure_counts AS (
         SELECT date_trunc($5::text,updated_at,'UTC') AS bucket,COUNT(*)::int AS count
         FROM notification_outbox
         WHERE status='failed' AND updated_at >= $1::timestamptz AND updated_at < $2::timestamptz
         GROUP BY bucket
       ), previous_notifications AS (
         SELECT status FROM notification_outbox
         WHERE created_at >= $3::timestamptz AND created_at < $4::timestamptz
       )
       SELECT
         (SELECT COUNT(*)::int FROM period_notifications) AS total,
         (SELECT COUNT(*)::int FROM period_notifications WHERE status='sent') AS sent,
         (SELECT COUNT(*)::int FROM period_notifications WHERE status='pending') AS pending,
         (SELECT COUNT(*)::int FROM period_notifications WHERE status='processing') AS processing,
         (SELECT COUNT(*)::int FROM period_notifications WHERE status='failed') AS failed,
         COALESCE(ROUND(100.0 * (SELECT COUNT(*) FROM period_notifications WHERE status='sent') /
           NULLIF((SELECT COUNT(*) FROM period_notifications),0),2),0)::float8 AS "successRate",
         (SELECT COUNT(*)::int FROM previous_notifications) AS "previousTotal",
         (SELECT COUNT(*)::int FROM previous_notifications WHERE status='sent') AS "previousSent",
         (SELECT COUNT(*)::int FROM previous_notifications WHERE status='failed') AS "previousFailed",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'type',event_type,'count',count
         ) ORDER BY event_type) FROM type_counts), '[]'::jsonb) AS "byType",
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'date',to_char(bucket AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
           'total',total,'sent',sent,'failed',failed
         ) ORDER BY bucket) FROM trend_counts), '[]'::jsonb) AS trends,
         COALESCE((SELECT jsonb_agg(jsonb_build_object(
           'date',to_char(bucket AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'failed',count
         ) ORDER BY bucket)
           FROM failure_counts), '[]'::jsonb) AS "failureTrends"`,
      [startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy],
    );
    return result.rows[0];
  }

  async getRecentActivity({ page = 1, pageSize = 50, type }) {
    const safePage = Math.max(1, Math.min(Number(page) || 1, 10000));
    const safePageSize = Math.max(1, Math.min(Number(pageSize) || 50, 100));
    const result = await this.pool.query(
      `WITH all_activity AS (
         SELECT 'order-created:'||o.id::text AS id,'order_created' AS type,
                o.created_at AS timestamp,'order' AS "entityType",o.id::text AS "entityId",
                'Order created' AS summary
         FROM orders o
         UNION ALL
         SELECT 'order-status:'||h.id::text,'order_status_changed',h.changed_at,'order',h.order_id::text,
                'Order status changed from '||COALESCE(h.from_status,'unknown')||' to '||h.to_status
         FROM order_status_history h
         UNION ALL
         SELECT 'enquiry-created:'||e.id::text,'enquiry_received',e.created_at,'enquiry',e.id::text,
                'New enquiry received'
         FROM contact_inquiries e
         UNION ALL
         SELECT 'enquiry-status:'||h.id::text,'enquiry_status_changed',h.changed_at,'enquiry',h.enquiry_id::text,
                'Enquiry status changed from '||COALESCE(h.previous_status,'unknown')||' to '||h.new_status
         FROM enquiry_status_history h
         UNION ALL
         SELECT 'audit:'||a.id::text,
                CASE a.action
                  WHEN 'CREATE_PRODUCT' THEN 'product_created'
                  WHEN 'UPDATE_PRODUCT' THEN 'product_updated'
                  WHEN 'DELETE_PRODUCT' THEN 'product_deleted'
                  WHEN 'UPLOAD_IMAGES' THEN 'product_images_changed'
                  WHEN 'REMOVE_PRODUCT_IMAGE' THEN 'product_images_changed'
                  WHEN 'CREATE_CATEGORY' THEN 'category_created'
                  WHEN 'UPDATE_CATEGORY' THEN 'category_updated'
                  WHEN 'DELETE_CATEGORY' THEN 'category_deleted'
                  WHEN 'CREATE_SERVICE' THEN 'service_created'
                  WHEN 'UPDATE_SERVICE' THEN 'service_updated'
                  WHEN 'DELETE_SERVICE' THEN 'service_deleted'
                  WHEN 'UPDATE_ORDER' THEN 'order_updated'
                  WHEN 'RETRY_NOTIFICATION' THEN 'notification_retry_requested'
                END,
                a.created_at,
                CASE WHEN a.action LIKE '%_PRODUCT' OR a.action IN ('UPLOAD_IMAGES','REMOVE_PRODUCT_IMAGE')
                  THEN 'product'
                  WHEN a.action LIKE '%_CATEGORY' THEN 'category'
                  WHEN a.action LIKE '%_SERVICE' THEN 'service'
                  WHEN a.action='UPDATE_ORDER' THEN 'order'
                  ELSE 'notification'
                END,
                a.product_id,
                CASE a.action
                  WHEN 'CREATE_PRODUCT' THEN 'Product created'
                  WHEN 'UPDATE_PRODUCT' THEN 'Product updated'
                  WHEN 'DELETE_PRODUCT' THEN 'Product deleted'
                  WHEN 'UPLOAD_IMAGES' THEN 'Product images changed'
                  WHEN 'REMOVE_PRODUCT_IMAGE' THEN 'Product images changed'
                  WHEN 'CREATE_CATEGORY' THEN 'Category created'
                  WHEN 'UPDATE_CATEGORY' THEN 'Category updated'
                  WHEN 'DELETE_CATEGORY' THEN 'Category deleted'
                  WHEN 'CREATE_SERVICE' THEN 'Service created'
                  WHEN 'UPDATE_SERVICE' THEN 'Service updated'
                  WHEN 'DELETE_SERVICE' THEN 'Service deleted'
                  WHEN 'UPDATE_ORDER' THEN 'Order details updated'
                  WHEN 'RETRY_NOTIFICATION' THEN 'Notification retry requested'
                END
         FROM audit_logs a
         WHERE a.action IN (
           'CREATE_PRODUCT','UPDATE_PRODUCT','DELETE_PRODUCT','UPLOAD_IMAGES','REMOVE_PRODUCT_IMAGE',
           'CREATE_CATEGORY','UPDATE_CATEGORY','DELETE_CATEGORY',
           'CREATE_SERVICE','UPDATE_SERVICE','DELETE_SERVICE',
           'UPDATE_ORDER','RETRY_NOTIFICATION'
         )
         UNION ALL
         SELECT 'notification-failed:'||n.id::text,'notification_failed',n.updated_at,
                'notification',n.id::text,'Notification delivery failed'
         FROM notification_outbox n WHERE n.status='failed'
       ), filtered_activity AS (
         SELECT * FROM all_activity WHERE $1::text IS NULL OR type=$1
       )
       SELECT COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'id',id,'type',type,'timestamp',timestamp,
                'entityType',"entityType",'entityId',"entityId",'summary',summary
              ) ORDER BY timestamp DESC,id DESC)
              FROM (
                SELECT * FROM filtered_activity
                ORDER BY timestamp DESC,id DESC
                LIMIT $2 OFFSET $3
              ) page_rows), '[]'::jsonb) AS activities,
              (SELECT COUNT(*)::int FROM filtered_activity) AS total`,
      [type || null, safePageSize, (safePage - 1) * safePageSize],
    );
    return {
      activities: result.rows[0].activities.map((row) => ({
        ...row,
        timestamp: mapDate(row.timestamp),
      })),
      total: result.rows[0].total,
    };
  }

  async getStats() {
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS "totalProducts",
         COUNT(*) FILTER (WHERE availability='in_stock')::int AS "inStock",
         (SELECT COUNT(DISTINCT image)::int FROM products p
          CROSS JOIN LATERAL jsonb_array_elements_text(p.images) AS image) AS "totalPhotos"
       FROM products`,
    );
    return result.rows[0];
  }

  async consumeRateLimit(key, maxHits, windowSeconds) {
    const digest = crypto.createHash("sha256").update(String(key), "utf8").digest("hex");
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rate:${digest}`]);
      await client.query("DELETE FROM rate_limit_events WHERE occurred_at < NOW() - ($1::int * INTERVAL '1 second')", [windowSeconds]);
      const countResult = await client.query(
        `SELECT COUNT(*)::int AS count,
                GREATEST(1, CEIL(EXTRACT(EPOCH FROM (MIN(occurred_at) + ($2::int * INTERVAL '1 second') - NOW()))))::int AS retry_after
         FROM rate_limit_events
         WHERE bucket_hash=$1 AND occurred_at >= NOW() - ($2::int * INTERVAL '1 second')`, [digest, windowSeconds],
      );
      const count = countResult.rows[0].count;
      if (count >= maxHits) return { allowed: false, remaining: 0, retryAfter: countResult.rows[0].retry_after || windowSeconds };
      await client.query("INSERT INTO rate_limit_events(bucket_hash) VALUES($1)", [digest]);
      return { allowed: true, remaining: maxHits - count - 1, retryAfter: 0 };
    });
  }

  async ping() {
    const result = await this.pool.query("SELECT 1 AS ready");
    return result.rows[0]?.ready === 1;
  }
}

export const db = new Database();
export { hashToken };
