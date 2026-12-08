import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { createApp } from "../server/app.js";
import { db } from "../server/db/database.js";

test("services administrator endpoints reject unauthenticated access", async () => {
  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const origin = "http://localhost:3000";
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/admin/services`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/services`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Synthetic Service", slug: "synthetic-service", summary: "", description: "", sortOrder: 1, active: true }),
      }),
      fetch(`${baseUrl}/api/admin/services/synthetic-service`, {
        method: "PATCH",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Updated Synthetic Service" }),
      }),
      fetch(`${baseUrl}/api/admin/services/synthetic-service`, {
        method: "DELETE",
        headers: { Origin: origin },
      }),
    ]);

    for (const response of responses) {
      assert.equal(response.status, 401);
    }
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("public services endpoints list active services and hide missing or inactive services", async () => {
  const originalActiveList = db.getActiveServices;
  const originalActiveById = db.getActiveServiceById;
  db.getActiveServices = async () => [
    { id: "pa-systems", name: "PA Systems", slug: "pa-systems", summary: "PA support", description: "Installation", sortOrder: 1 },
    { id: "speaker-repair", name: "Speaker Repair", slug: "speaker-repair", summary: "", description: "Repair", sortOrder: 5 },
  ];
  db.getActiveServiceById = async (id) => id === "pa-systems"
    ? { id: "pa-systems", name: "PA Systems", slug: "pa-systems", summary: "PA support", description: "Installation", sortOrder: 1 }
    : null;

  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const listResponse = await fetch(`${baseUrl}/api/public/services`);
    assert.equal(listResponse.status, 200);
    const listed = await listResponse.json();
    assert.deepEqual(listed, [
      { id: "pa-systems", name: "PA Systems", slug: "pa-systems", summary: "PA support", description: "Installation", sortOrder: 1 },
      { id: "speaker-repair", name: "Speaker Repair", slug: "speaker-repair", summary: "", description: "Repair", sortOrder: 5 },
    ]);

    const detailResponse = await fetch(`${baseUrl}/api/public/services/pa-systems`);
    assert.equal(detailResponse.status, 200);
    assert.equal((await detailResponse.json()).name, "PA Systems");

    const missingResponse = await fetch(`${baseUrl}/api/public/services/missing-service`);
    assert.equal(missingResponse.status, 404);

    const inactiveResponse = await fetch(`${baseUrl}/api/public/services/cctv-installation`);
    assert.equal(inactiveResponse.status, 404);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    db.getActiveServices = originalActiveList;
    db.getActiveServiceById = originalActiveById;
  }
});

test("administrator services endpoints support CRUD, validation, duplicate slugs, and audit logging", async () => {
  const originals = {
    getSession: db.getSession,
    consumeRateLimit: db.consumeRateLimit,
    getAllServices: db.getAllServices,
    createService: db.createService,
    updateService: db.updateService,
    deleteService: db.deleteService,
    logAudit: db.logAudit,
  };

  db.getSession = async () => ({
    adminId: "00000000-0000-4000-8000-000000000001",
    adminEmail: "owner@example.test",
    role: "admin",
  });
  db.consumeRateLimit = async () => ({ allowed: true, remaining: 19, retryAfter: 0 });

  let nextId = 1;
  const services = new Map();
  const auditEntries = [];
  db.getAllServices = async () => [...services.values()].sort((a, b) => a.sortOrder - b.sortOrder);
  db.createService = async ({ name, slug, summary, description, sortOrder, active }) => {
    if ([...services.values()].some((service) => service.slug === slug)) {
      return { conflict: "duplicate_slug" };
    }
    const service = {
      id: slug,
      name,
      slug,
      summary,
      description,
      sortOrder,
      active,
      createdAt: "2026-12-08T10:00:00.000Z",
      updatedAt: "2026-12-08T10:00:00.000Z",
    };
    services.set(service.id, service);
    nextId += 1;
    return { service };
  };
  db.updateService = async (id, updates) => {
    const existing = services.get(id);
    if (!existing) return { notFound: true };
    if (updates.slug !== undefined && [...services.values()].some((service) => service.id !== id && service.slug === updates.slug)) {
      return { conflict: "duplicate_slug" };
    }
    const updated = { ...existing, ...updates, updatedAt: "2026-12-08T11:00:00.000Z" };
    services.set(id, updated);
    return { service: updated };
  };
  db.deleteService = async (id) => {
    const existing = services.get(id);
    if (!existing) return { notFound: true };
    services.delete(id);
    return { deleted: true, service: existing };
  };
  db.logAudit = async (entry) => {
    auditEntries.push(entry);
    return entry;
  };

  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const origin = "http://localhost:3000";
    const cookie = "daspar_session=synthetic-session-token";
    const api = (route, options = {}) => fetch(`${baseUrl}${route}`, {
      ...options,
      headers: {
        Origin: origin,
        Cookie: cookie,
        ...(options.headers || {}),
      },
    });

    const initialList = await api("/api/admin/services");
    assert.equal(initialList.status, 200);
    assert.deepEqual(await initialList.json(), []);

    const invalid = await api("/api/admin/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "", slug: "Invalid Slug", summary: "", description: "", sortOrder: 0, active: true }),
    });
    assert.equal(invalid.status, 400);

    const create = await api("/api/admin/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "PA Systems", slug: "pa-systems", summary: "Professional PA systems", description: "Installation and support", sortOrder: 1, active: true }),
    });
    assert.equal(create.status, 201);
    const created = await create.json();
    assert.equal(created.id, "pa-systems");

    const duplicate = await api("/api/admin/services", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Duplicate PA", slug: "pa-systems", summary: "", description: "", sortOrder: 2, active: true }),
    });
    assert.equal(duplicate.status, 409);

    const update = await api("/api/admin/services/pa-systems", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ summary: "Updated PA summary" }),
    });
    assert.equal(update.status, 200);
    const updated = await update.json();
    assert.equal(updated.name, "PA Systems");
    assert.equal(updated.description, "Installation and support");
    assert.equal(updated.summary, "Updated PA summary");

    const missingUpdate = await api("/api/admin/services/missing-service", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    });
    assert.equal(missingUpdate.status, 404);

    const deleteResponse = await api("/api/admin/services/pa-systems", { method: "DELETE" });
    assert.equal(deleteResponse.status, 200);
    assert.deepEqual(await deleteResponse.json(), { success: true, deletedId: "pa-systems" });

    const missingDelete = await api("/api/admin/services/pa-systems", { method: "DELETE" });
    assert.equal(missingDelete.status, 404);

    assert.ok(auditEntries.some((entry) => entry.action === "CREATE_SERVICE"));
    assert.ok(auditEntries.some((entry) => entry.action === "UPDATE_SERVICE"));
    assert.ok(auditEntries.some((entry) => entry.action === "DELETE_SERVICE"));
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
});

test("services migration creates the table, indexes, checks, and idempotent seed records", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const migrationPath = path.join(root, "server", "db", "migrations", "008_services.sql");
  const sql = await fs.readFile(migrationPath, "utf8");

  assert.match(sql, /CREATE TABLE IF NOT EXISTS services/);
  assert.match(sql, /slug VARCHAR\(160\) NOT NULL UNIQUE/);
  assert.match(sql, /sort_order INTEGER NOT NULL CHECK \(sort_order > 0\)/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS services_active_sort_order_idx/);
  assert.match(sql, /ON CONFLICT\(id\) DO NOTHING/);

  for (const seed of [
    "pa-systems",
    "sound-engineering",
    "installation-maintenance",
    "cctv-installation",
    "speaker-repair",
    "electrical-electronics-maintenance",
    "electrical-engineering",
  ]) {
    assert.match(sql, new RegExp(`['\"]${seed}['\"]`));
  }
});

test("services migration executes safely against the isolated test database", {
  skip: (() => {
    const value = process.env.DATABASE_URL;
    if (!value) return "DATABASE_URL is not configured.";
    let url;
    try {
      url = new URL(value);
    } catch {
      return "DATABASE_URL is invalid.";
    }
    if (url.hostname !== "127.0.0.1"
      || (url.port || "5432") !== "5432"
      || url.pathname !== "/daspar_test_isolated"
      || !url.password) {
      return "Only the password-authenticated isolated daspar_test_isolated database is permitted.";
    }
    return false;
  })(),
}, async () => {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  const client = await pool.connect();
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const migrationPath = path.join(root, "server", "db", "migrations", "008_services.sql");
    const sql = await fs.readFile(migrationPath, "utf8");

    await client.query("BEGIN");
    await client.query(sql);
    await client.query(sql);

    const seeded = await client.query(
      "SELECT COUNT(*)::int AS count FROM services",
    );
    assert.equal(seeded.rows[0].count >= 7, true);

    await client.query(
      "UPDATE services SET summary='Synthetic migration test summary' WHERE id='pa-systems'",
    );
    await client.query(sql);
    const preserved = await client.query(
      "SELECT summary FROM services WHERE id='pa-systems'",
    );
    assert.equal(preserved.rows[0].summary, "Synthetic migration test summary");

    await client.query(
      "INSERT INTO services(id,name,slug,summary,description,sort_order,active) VALUES('service-migration-unique','Service Migration Unique','service-migration-unique','','',99,true)",
    );
    await assert.rejects(
      () => client.query(
        "INSERT INTO services(id,name,slug,summary,description,sort_order,active) VALUES('service-migration-duplicate','Service Migration Duplicate','service-migration-unique','','',100,true)",
      ),
      (error) => error.code === "23505",
    );

    await client.query("ROLLBACK");
  } finally {
    client.release();
    await pool.end();
  }
});
