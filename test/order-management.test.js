import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { db } from "../server/db/database.js";

test("order management administrator endpoints reject unauthenticated access", async () => {
  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const origin = "http://localhost:3000";
    const orderId = "00000000-0000-4000-8000-000000000010";
    const enquiryId = "00000000-0000-4000-8000-000000000020";
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/admin/orders`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/orders`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ customer: { name: "Test", phone: "+254700000000" }, items: [] }),
      }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}`, {
        method: "PATCH",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ deliveryNotes: "Synthetic" }),
      }),
      fetch(`${baseUrl}/api/admin/enquiries/${enquiryId}/convert-to-order`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ customer: { name: "Test", phone: "+254700000000" }, items: [] }),
      }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}/status`, {
        method: "PATCH",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ status: "confirmed", reason: "Synthetic" }),
      }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}/history`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}/notes`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/orders/${orderId}/notes`, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ note: "Synthetic note" }),
      }),
    ]);

    for (const response of responses) {
      assert.equal(response.status, 401);
    }
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("administrator order lifecycle supports creation, listing, status, history, notes, and conversion", async () => {
  const originals = {
    getSession: db.getSession,
    consumeRateLimit: db.consumeRateLimit,
    getOrders: db.getOrders,
    countOrders: db.countOrders,
    getOrderById: db.getOrderById,
    createOrder: db.createOrder,
    updateOrder: db.updateOrder,
    convertEnquiryToOrder: db.convertEnquiryToOrder,
    updateOrderStatus: db.updateOrderStatus,
    getOrderHistory: db.getOrderHistory,
    addOrderNote: db.addOrderNote,
    getOrderNotes: db.getOrderNotes,
    logAudit: db.logAudit,
  };

  db.getSession = async () => ({
    adminId: "00000000-0000-4000-8000-000000000001",
    adminEmail: "owner@example.test",
    role: "admin",
  });
  db.consumeRateLimit = async () => ({ allowed: true, remaining: 29, retryAfter: 0 });

  const productId = "00000000-0000-4000-8000-000000000030";
  const orderId = "00000000-0000-4000-8000-000000000040";
  const enquiryId = "00000000-0000-4000-8000-000000000050";
  let currentOrder = null;
  let converted = false;
  const history = [];
  const notes = [];
  const audits = [];

  db.getOrders = async () => currentOrder ? [currentOrder] : [];
  db.countOrders = async () => currentOrder ? 1 : 0;
  db.getOrderById = async (id) => id === orderId ? currentOrder : null;
  db.createOrder = async (input) => {
    if (input.items.some((item) => item.productId === "00000000-0000-4000-8000-000000000099")) {
      return { invalidProduct: "00000000-0000-4000-8000-000000000099" };
    }
    const subtotalCents = input.items.reduce((sum, item) => sum + Math.round(Number(item.unitPrice) * 100) * item.quantity, 0);
    const additionalCents = Math.round(Number(input.additionalCostAmount || "0") * 100);
    currentOrder = {
      id: orderId,
      orderNumber: "DASPAR-20261208-ABC123",
      customerName: input.customer.name,
      customerEmail: input.customer.email || null,
      customerPhone: input.customer.phone,
      sourceInquiryId: input.sourceEnquiryId || null,
      status: "draft",
      currency: input.currency || "KES",
      subtotalAmount: (subtotalCents / 100).toFixed(2),
      additionalCostAmount: (additionalCents / 100).toFixed(2),
      totalAmount: ((subtotalCents + additionalCents) / 100).toFixed(2),
      deliveryLocation: input.delivery?.location || null,
      deliveryAddress: input.delivery?.address || null,
      deliveryNotes: input.delivery?.notes || "",
      createdAt: "2026-12-08T11:00:00.000Z",
      updatedAt: "2026-12-08T11:00:00.000Z",
      items: input.items.map((item, index) => ({
        id: `00000000-0000-4000-8000-0000000000${String(60 + index).padStart(2, "0")}`,
        productId: item.productId,
        productName: "Synthetic Product",
        categoryName: "Synthetic Category",
        description: "Synthetic snapshot",
        specifications: [{ label: "Type", value: "Synthetic" }],
        quantity: item.quantity,
        unitPrice: Number(item.unitPrice).toFixed(2),
        lineTotal: (Number(item.unitPrice) * item.quantity).toFixed(2),
        createdAt: "2026-12-08T11:00:00.000Z",
      })),
      sourceInquiry: input.sourceEnquiryId ? { id: input.sourceEnquiryId } : null,
    };
    history.push({
      id: "00000000-0000-4000-8000-000000000070",
      fromStatus: null,
      toStatus: "draft",
      adminId: "00000000-0000-4000-8000-000000000001",
      adminEmail: "owner@example.test",
      reason: "Order created",
      changedAt: "2026-12-08T11:00:00.000Z",
    });
    return { order: currentOrder };
  };
  db.updateOrder = async (id, updates) => {
    if (id !== orderId) return { notFound: true };
    if (updates.customerName) currentOrder.customerName = updates.customerName;
    if (updates.customerEmail !== undefined) currentOrder.customerEmail = updates.customerEmail;
    if (updates.deliveryNotes !== undefined) currentOrder.deliveryNotes = updates.deliveryNotes;
    if (updates.additionalCostAmount !== undefined) {
      currentOrder.additionalCostAmount = updates.additionalCostAmount;
      currentOrder.totalAmount = (Number(currentOrder.subtotalAmount) + Number(updates.additionalCostAmount)).toFixed(2);
    }
    return { updated: true };
  };
  db.convertEnquiryToOrder = async (id, input) => {
    if (id === "00000000-0000-4000-8000-000000000099") return { notFound: true };
    if (converted) return { duplicate: true };
    converted = true;
    const created = await db.createOrder({ ...input, sourceEnquiryId: id }, "00000000-0000-4000-8000-000000000001");
    return created;
  };
  db.updateOrderStatus = async (id, status) => {
    if (id !== orderId) return { notFound: true };
    if (currentOrder.status === status) return { notChanged: true, previousStatus: currentOrder.status, status, order: currentOrder };
    const previousStatus = currentOrder.status;
    const allowed = (
      previousStatus === "draft" && ["confirmed", "cancelled"].includes(status)
    ) || (
      previousStatus === "confirmed" && ["preparing", "cancelled"].includes(status)
    ) || (
      previousStatus === "preparing" && ["ready", "cancelled"].includes(status)
    ) || (
      previousStatus === "ready" && ["out_for_delivery", "delivered", "cancelled"].includes(status)
    ) || (
      previousStatus === "out_for_delivery" && status === "delivered"
    );
    if (!allowed) return { invalidTransition: true, previousStatus, status };
    currentOrder.status = status;
    history.push({
      id: "00000000-0000-4000-8000-000000000071",
      fromStatus: previousStatus,
      toStatus: status,
      adminId: "00000000-0000-4000-8000-000000000001",
      adminEmail: "owner@example.test",
      reason: "Synthetic status change",
      changedAt: "2026-12-08T12:00:00.000Z",
    });
    return { previousStatus, status, order: currentOrder };
  };
  db.getOrderHistory = async () => history;
  db.addOrderNote = async (id, note, adminId) => {
    if (id !== orderId) return { notFound: true };
    const created = {
      id: "00000000-0000-4000-8000-000000000080",
      orderId: id,
      adminId,
      adminEmail: "owner@example.test",
      note,
      createdAt: "2026-12-08T12:30:00.000Z",
    };
    notes.push(created);
    return { note: created };
  };
  db.getOrderNotes = async () => notes;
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
      headers: { Origin: origin, Cookie: cookie, ...(options.headers || {}) },
    });

    const invalidCreate = await api("/api/admin/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: { name: "Test Customer", phone: "+254700000000" },
        items: [{ productId, quantity: 0, unitPrice: "15000" }],
      }),
    });
    assert.equal(invalidCreate.status, 400);

    const negativeCreate = await api("/api/admin/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: { name: "Test Customer", phone: "+254700000000" },
        items: [{ productId, quantity: 2, unitPrice: "-1" }],
      }),
    });
    assert.equal(negativeCreate.status, 400);

    const create = await api("/api/admin/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: { name: "Test Customer", email: "customer@example.test", phone: "+254700000000" },
        items: [{ productId, quantity: 2, unitPrice: "15000" }],
        delivery: { location: "Nairobi", address: "Synthetic address", notes: "" },
        additionalCostAmount: "500",
        currency: "KES",
      }),
    });
    assert.equal(create.status, 201);
    const created = await create.json();
    assert.equal(created.subtotalAmount, "30000.00");
    assert.equal(created.totalAmount, "30500.00");

    const list = await api("/api/admin/orders?page=1&pageSize=25&status=draft&search=Test");
    assert.equal(list.status, 200);
    assert.equal((await list.json()).length, 1);

    const detail = await api(`/api/admin/orders/${orderId}`);
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).items.length, 1);

    const update = await api(`/api/admin/orders/${orderId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deliveryNotes: "Call before delivery", additionalCostAmount: "750" }),
    });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).totalAmount, "30750.00");

    const statusUpdate = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "confirmed", reason: "Customer confirmed" }),
    });
    assert.equal(statusUpdate.status, 200);

    const duplicateStatus = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "confirmed", reason: "Duplicate" }),
    });
    assert.equal(duplicateStatus.status, 200);
    assert.equal((await duplicateStatus.json()).unchanged, true);

    const invalidTransition = await api(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "delivered", reason: "Invalid" }),
    });
    assert.equal(invalidTransition.status, 400);

    const history = await api(`/api/admin/orders/${orderId}/history`);
    assert.equal(history.status, 200);
    assert.ok((await history.json()).length >= 1);

    const note = await api(`/api/admin/orders/${orderId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Customer prefers afternoon delivery." }),
    });
    assert.equal(note.status, 201);

    const noteList = await api(`/api/admin/orders/${orderId}/notes`);
    assert.equal(noteList.status, 200);
    assert.equal((await noteList.json()).length, 1);

    const convert = await api(`/api/admin/enquiries/${enquiryId}/convert-to-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: { name: "Converted Customer", phone: "+254700000001" },
        items: [{ productId, quantity: 1, unitPrice: "9000" }],
      }),
    });
    assert.equal(convert.status, 201);
    assert.equal((await convert.json()).sourceInquiryId, enquiryId);

    const duplicateConvert = await api(`/api/admin/enquiries/${enquiryId}/convert-to-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer: { name: "Converted Customer", phone: "+254700000001" },
        items: [{ productId, quantity: 1, unitPrice: "9000" }],
      }),
    });
    assert.equal(duplicateConvert.status, 409);

    assert.ok(audits.some((entry) => entry.action === "CREATE_ORDER"));
    assert.ok(audits.some((entry) => entry.action === "UPDATE_ORDER_STATUS"));
    assert.ok(audits.some((entry) => entry.action === "ADD_ORDER_NOTE"));
    assert.ok(audits.some((entry) => entry.action === "CONVERT_INQUIRY_TO_ORDER"));

    const publicNotes = await fetch(`${baseUrl}/api/public/orders/${orderId}/notes`);
    assert.equal(publicNotes.status, 404);
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
});

test("order migration creates tables, constraints, snapshots, and append-only protections", async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const migrationPath = path.join(root, "server", "db", "migrations", "010_orders.sql");
  const sql = await fs.readFile(migrationPath, "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS orders/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS order_items/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS order_status_history/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS order_notes/);
  assert.match(sql, /NUMERIC\(12,2\)/);
  assert.match(sql, /source_inquiry_id UUID UNIQUE/);
  assert.match(sql, /Order status history is append-only/);
  assert.match(sql, /Order notes are append-only/);
});

test("order migration safely upgrades the isolated test database", {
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
    const migrationPath = path.join(root, "server", "db", "migrations", "010_orders.sql");
    const sql = await fs.readFile(migrationPath, "utf8");
    await client.query("BEGIN");
    await client.query(sql);
    await client.query(sql);

    await assert.rejects(
      () => client.query(
        `INSERT INTO orders(id,order_number,customer_name,customer_phone,status,currency,
          subtotal_amount,additional_cost_amount,total_amount)
         VALUES(gen_random_uuid(),'DASPAR-INVALID','Synthetic','+254700000000','invalid','KES',0,0,0)`,
      ),
      (error) => error.code === "23514",
    );
    await client.query("ROLLBACK");
  } finally {
    client.release();
    await pool.end();
  }
});
