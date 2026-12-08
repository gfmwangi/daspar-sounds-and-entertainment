import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { db } from "../server/db/database.js";

test("enquiry lifecycle administrator endpoints reject unauthenticated access", async () => {
  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const origin = "http://localhost:3000";
    const inquiryId = "00000000-0000-4000-8000-000000000001";
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/admin/inquiries`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/inquiries/${inquiryId}`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/inquiries/${inquiryId}/status`, {
        method: "PATCH",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "in_progress", reason: "Synthetic review" }),
      }),
      fetch(`${baseUrl}/api/admin/inquiries/${inquiryId}/history`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/inquiries/${inquiryId}/notes`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ note: "Synthetic internal note" }),
      }),
      fetch(`${baseUrl}/api/admin/inquiries/${inquiryId}/notes`, { headers: { Origin: origin } }),
    ]);

    for (const response of responses) {
      assert.equal(response.status, 401);
    }
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("administrator enquiry lifecycle supports listing, details, status history, notes, and audits", async () => {
  const originals = {
    getSession: db.getSession,
    consumeRateLimit: db.consumeRateLimit,
    getContactInquiries: db.getContactInquiries,
    countContactInquiries: db.countContactInquiries,
    getContactInquiryById: db.getContactInquiryById,
    updateContactInquiryStatus: db.updateContactInquiryStatus,
    getContactInquiryHistory: db.getContactInquiryHistory,
    addContactInquiryNote: db.addContactInquiryNote,
    getContactInquiryNotes: db.getContactInquiryNotes,
    logAudit: db.logAudit,
  };

  db.getSession = async () => ({
    adminId: "00000000-0000-4000-8000-000000000001",
    adminEmail: "owner@example.test",
    role: "admin",
  });
  db.consumeRateLimit = async () => ({ allowed: true, remaining: 29, retryAfter: 0 });

  const enquiryId = "00000000-0000-4000-8000-000000000010";
  let enquiry = {
    id: enquiryId,
    name: "Synthetic Visitor",
    email: "visitor@example.test",
    subject: "PA system inquiry",
    message: "Synthetic inquiry message",
    status: "new",
    createdAt: "2026-12-08T09:00:00.000Z",
    updatedAt: "2026-12-08T09:00:00.000Z",
  };
  const history = [];
  const notes = [];
  const audits = [];

  db.getContactInquiries = async ({ status, search } = {}) => {
    if (status && status !== enquiry.status) return [];
    if (search && !`${enquiry.name} ${enquiry.email} ${enquiry.subject}`.toLowerCase().includes(search.toLowerCase())) return [];
    return [enquiry];
  };
  db.countContactInquiries = async ({ status, search } = {}) => {
    if (status && status !== enquiry.status) return 0;
    if (search && !`${enquiry.name} ${enquiry.email} ${enquiry.subject}`.toLowerCase().includes(search.toLowerCase())) return 0;
    return 1;
  };
  db.getContactInquiryById = async (id) => id === enquiryId ? enquiry : null;
  db.updateContactInquiryStatus = async (id, status, reason, adminId) => {
    if (id !== enquiryId) return { notFound: true };
    if (enquiry.status === status) {
      return { notChanged: true, previousStatus: enquiry.status, status };
    }
    const previousStatus = enquiry.status;
    enquiry = { ...enquiry, status, updatedAt: "2026-12-08T10:00:00.000Z" };
    history.push({
      id: "00000000-0000-4000-8000-000000000020",
      previousStatus,
      newStatus: status,
      adminId,
      adminEmail: "owner@example.test",
      reason,
      changedAt: "2026-12-08T10:00:00.000Z",
    });
    return { previousStatus, status };
  };
  db.getContactInquiryHistory = async (id) => id === enquiryId ? history : [];
  db.addContactInquiryNote = async (id, note, adminId) => {
    if (id !== enquiryId) return { notFound: true };
    const created = {
      id: "00000000-0000-4000-8000-000000000030",
      enquiryId: id,
      adminId,
      adminEmail: "owner@example.test",
      note,
      createdAt: "2026-12-08T10:30:00.000Z",
    };
    notes.push(created);
    return { note: created };
  };
  db.getContactInquiryNotes = async (id) => id === enquiryId ? notes : [];
  db.logAudit = async (entry) => {
    audits.push(entry);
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

    const list = await api("/api/admin/inquiries?page=1&pageSize=25&status=new&search=PA");
    assert.equal(list.status, 200);
    assert.deepEqual(await list.json(), [enquiry]);
    assert.equal(list.headers.get("x-total-count"), "1");
    assert.equal(list.headers.get("x-page-size"), "25");

    const invalidListStatus = await api("/api/admin/inquiries?status=cancelled");
    assert.equal(invalidListStatus.status, 400);

    const detail = await api(`/api/admin/inquiries/${enquiryId}`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).status, "new");

    const invalidStatus = await api(`/api/admin/inquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled", reason: "Invalid status" }),
    });
    assert.equal(invalidStatus.status, 400);

    const statusUpdate = await api(`/api/admin/inquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_progress", reason: "Customer contacted" }),
    });
    assert.equal(statusUpdate.status, 200);
    const statusPayload = await statusUpdate.json();
    assert.equal(statusPayload.previousStatus, "new");
    assert.equal(statusPayload.status, "in_progress");

    const duplicateUpdate = await api(`/api/admin/inquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_progress", reason: "Duplicate update" }),
    });
    assert.equal(duplicateUpdate.status, 200);
    assert.equal((await duplicateUpdate.json()).unchanged, true);
    assert.equal(history.length, 1);

    const historyResponse = await api(`/api/admin/inquiries/${enquiryId}/history`);
    assert.equal(historyResponse.status, 200);
    assert.equal((await historyResponse.json()).length, 1);

    const missing = await api("/api/admin/inquiries/00000000-0000-4000-8000-000000000099");
    assert.equal(missing.status, 404);

    const addNote = await api(`/api/admin/inquiries/${enquiryId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Customer requested additional product information." }),
    });
    assert.equal(addNote.status, 201);
    assert.equal((await addNote.json()).adminEmail, "owner@example.test");

    const noteList = await api(`/api/admin/inquiries/${enquiryId}/notes`);
    assert.equal(noteList.status, 200);
    assert.equal((await noteList.json()).length, 1);

    const invalidNote = await api(`/api/admin/inquiries/${enquiryId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "" }),
    });
    assert.equal(invalidNote.status, 400);

    const closeStatus = await api(`/api/admin/inquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "closed", reason: "Resolved by phone" }),
    });
    assert.equal(closeStatus.status, 200);

    const reopenInvalid = await api(`/api/admin/inquiries/${enquiryId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "new", reason: "Attempted invalid reopening" }),
    });
    assert.equal(reopenInvalid.status, 409);

    assert.ok(audits.some((entry) => entry.action === "UPDATE_INQUIRY_STATUS"));
    assert.ok(audits.some((entry) => entry.action === "ADD_INQUIRY_NOTE"));

    const publicProducts = await fetch(`${baseUrl}/api/public/products`);
    assert.equal([200, 503].includes(publicProducts.status), true);

    const publicNotes = await fetch(`${baseUrl}/api/public/inquiries/${enquiryId}/notes`);
    assert.equal(publicNotes.status, 404);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
});

test("enquiry lifecycle migration adds lifecycle fields and append-only tables", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const migrationPath = path.join(root, "server", "db", "migrations", "009_enquiry_lifecycle.sql");
  const sql = await fs.readFile(migrationPath, "utf8");

  assert.match(sql, /ADD COLUMN IF NOT EXISTS status TEXT/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS enquiry_status_history/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS enquiry_notes/);
  assert.match(sql, /Enquiry status history is append-only/);
  assert.match(sql, /Enquiry notes are append-only/);
  assert.match(sql, /WHERE status IS NULL/);
  assert.match(sql, /ON DELETE CASCADE/);
  assert.match(sql, /ON DELETE RESTRICT/);
});

test("enquiry lifecycle migration safely upgrades existing enquiries in the isolated database", {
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
    const migrationPath = path.join(root, "server", "db", "migrations", "009_enquiry_lifecycle.sql");
    const sql = await fs.readFile(migrationPath, "utf8");
    await client.query("BEGIN");

    const syntheticId = "00000000-0000-4000-8000-000000000110";
    await client.query(
      `INSERT INTO contact_inquiries(id,name,email,subject,message)
       VALUES($1,'Existing Synthetic Visitor','existing@example.test','Existing inquiry','Synthetic existing row')
       ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name`,
      [syntheticId],
    );

    await client.query(sql);
    await client.query(sql);

    const existing = await client.query(
      "SELECT status, updated_at FROM contact_inquiries WHERE id=$1",
      [syntheticId],
    );
    assert.equal(existing.rows[0].status, "new");
    assert.ok(existing.rows[0].updated_at);

    await assert.rejects(
      () => client.query(
        "UPDATE contact_inquiries SET status='invalid_status' WHERE id=$1",
        [syntheticId],
      ),
    );

    await client.query("ROLLBACK");
  } finally {
    client.release();
    await pool.end();
  }
});
