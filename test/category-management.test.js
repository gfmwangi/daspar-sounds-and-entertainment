import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";
import { createApp } from "../server/app.js";
import { config } from "../server/config.js";
import { db } from "../server/db/database.js";
import { verifyPassword } from "../server/services/authService.js";

let listener;
let cookie;
let databaseSafetyGuardPassed = false;
let databaseInitialized = false;
let categoryEnvironmentReady = false;
const baseApi = () => `http://127.0.0.1:${listener.address().port}`;

function assertDisposableDatabase() {
  const databaseUrl = new URL(config.databaseUrl);
  const databaseName = databaseUrl.pathname.replace(/^\//, "");
  const localHost = ["localhost", "127.0.0.1", "::1"].includes(databaseUrl.hostname);
  const testName = /(^|[_-])test([_-]|$)/i.test(databaseName);
  if (config.nodeEnv !== "test" || !localHost || !testName) {
    throw new Error("Category integration tests require NODE_ENV=test and a loopback PostgreSQL database whose name contains a separate test segment.");
  }
  databaseSafetyGuardPassed = true;
}

async function ensureCategoryEnvironment() {
  if (categoryEnvironmentReady) return;
  assertDisposableDatabase();
  await db.init();
  databaseInitialized = true;

  const testEmail = process.env.TEST_ADMIN_EMAIL || "";
  const testPassword = process.env.TEST_ADMIN_PASSWORD || "";
  assert.match(testEmail, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
  assert.ok(testPassword.length >= 32, "A synthetic test password must be configured privately.");

  const existingCount = await db.pool.query("SELECT COUNT(*)::int AS count FROM admins");
  if (existingCount.rows[0].count === 0) {
    await db.createInitialAdmin({ email: testEmail, password: testPassword });
  } else {
    assert.equal(existingCount.rows[0].count, 1, "The category test database must contain no other administrator accounts.");
    const existing = await db.getAdminByEmail(testEmail);
    assert.ok(existing, "The synthetic fixture administrator must exist.");
    assert.ok(verifyPassword(testPassword, existing.salt, existing.passwordHash), "The synthetic test credentials must match.");
  }

  listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  const login = await fetch(`${baseApi()}/api/admin/session`, {
    method: "POST",
    headers: { Origin: "http://localhost:3000", "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: testPassword }),
  });
  assert.equal(login.status, 200);
  cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  assert.match(cookie, /^daspar_session=/);
  categoryEnvironmentReady = true;
}

async function api(route, options = {}) {
  return fetch(`${baseApi()}${route}`, {
    ...options,
    headers: {
      Origin: "http://localhost:3000",
      Cookie: cookie,
      ...(options.headers || {}),
    },
  });
}

after(async () => {
  if (listener?.listening) {
    await new Promise((resolve) => listener.close(resolve));
  }
  if (databaseSafetyGuardPassed && databaseInitialized) {
    await db.pool.query("DELETE FROM products WHERE name LIKE 'Category Test %'").catch(() => {});
    await db.pool.query("DELETE FROM categories WHERE id LIKE 'category-test-%'").catch(() => {});
    await db.pool.query("DELETE FROM audit_logs WHERE action LIKE '%_CATEGORY'").catch(() => {});
    await db.pool.query("DELETE FROM rate_limit_events").catch(() => {});
  }
  if (databaseInitialized) {
    await db.close().catch(() => {});
  }
});

test("category management endpoints reject unauthenticated access", async () => {
  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });

  try {
    const baseUrl = `http://127.0.0.1:${listener.address().port}`;
    const origin = "http://localhost:3000";
    const responses = await Promise.all([
      fetch(`${baseUrl}/api/admin/categories`, { headers: { Origin: origin } }),
      fetch(`${baseUrl}/api/admin/categories`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ label: "Synthetic category", categoryGroup: "Synthetic" }) }),
      fetch(`${baseUrl}/api/admin/categories/synthetic-category`, { method: "PATCH", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ label: "Updated synthetic category" }) }),
      fetch(`${baseUrl}/api/admin/categories/synthetic-category`, { method: "DELETE", headers: { Origin: origin } }),
    ]);

    for (const response of responses) {
      assert.equal(response.status, 401);
    }
  } finally {
    await new Promise((resolve) => listener.close(resolve));
  }
});

test("administrator category retrieval is ordered and public category retrieval remains functional", async () => {
  await ensureCategoryEnvironment();
  const adminResponse = await api("/api/admin/categories");
  assert.equal(adminResponse.status, 200);
  const adminCategories = await adminResponse.json();
  assert.ok(Array.isArray(adminCategories));
  for (let index = 1; index < adminCategories.length; index += 1) {
    assert.ok(adminCategories[index - 1].sortOrder <= adminCategories[index].sortOrder);
  }

  const publicResponse = await api("/api/public/categories");
  assert.equal(publicResponse.status, 200);
  const publicCategories = await publicResponse.json();
  assert.ok(Array.isArray(publicCategories));
  assert.ok(publicCategories.every((category) => typeof category.id === "string"));
});

test("category creation validates input and generates unique stable IDs", async () => {
  await ensureCategoryEnvironment();

  const invalid = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "", categoryGroup: "" }),
  });
  assert.equal(invalid.status, 400);

  const unknownField = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Unknown", categoryGroup: "Test", sortOrder: 999 }),
  });
  assert.equal(unknownField.status, 400);

  const created = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Collision", categoryGroup: "Synthetic Test" }),
  });
  assert.equal(created.status, 201);
  const first = await created.json();
  assert.equal(first.id, "category-test-collision");
  assert.equal(first.label, "Category Test Collision");
  assert.equal(first.group, "Synthetic Test");

  const duplicate = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Collision", categoryGroup: "Different Synthetic Group" }),
  });
  assert.equal(duplicate.status, 409);

  const slugCollision = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category-Test-Collision", categoryGroup: "Synthetic Test" }),
  });
  assert.equal(slugCollision.status, 201);
  const second = await slugCollision.json();
  assert.equal(second.id, "category-test-collision-1");
});

test("category updates preserve the ID and product relationships", async () => {
  await ensureCategoryEnvironment();

  const createResponse = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Update", categoryGroup: "Before Update" }),
  });
  assert.equal(createResponse.status, 201);
  const category = await createResponse.json();

  const productCreate = await api("/api/admin/products", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Category Test Relationship Product",
      categoryId: category.id,
      description: "Synthetic category relationship test",
      specifications: [],
      availability: "pending",
    }),
  });
  assert.equal(productCreate.status, 201);
  const product = await productCreate.json();

  const updateResponse = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Updated", categoryGroup: "After Update" }),
  });
  assert.equal(updateResponse.status, 200);
  const updated = await updateResponse.json();
  assert.equal(updated.id, category.id);
  assert.equal(updated.label, "Category Test Updated");
  assert.equal(updated.group, "After Update");

  const productAfterUpdate = await db.getProductById(product.id);
  assert.equal(productAfterUpdate.categoryId, category.id);
  assert.equal(productAfterUpdate.categoryLabel, "Category Test Updated");
  assert.equal(productAfterUpdate.group, "After Update");

  const productDelete = await api(`/api/admin/products/${encodeURIComponent(product.id)}`, {
    method: "DELETE",
  });
  assert.equal(productDelete.status, 200);
});

test("category updates reject invalid and nonexistent categories", async () => {
  await ensureCategoryEnvironment();

  const invalid = await api("/api/admin/categories/category-test-invalid", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "" }),
  });
  assert.equal(invalid.status, 400);

  const empty = await api("/api/admin/categories/category-test-invalid", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  assert.equal(empty.status, 400);

  const missing = await api("/api/admin/categories/category-test-missing", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Missing Category" }),
  });
  assert.equal(missing.status, 404);
});

test("category deletion rejects categories containing products", async () => {
  await ensureCategoryEnvironment();

  const createResponse = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test In Use", categoryGroup: "Synthetic Test" }),
  });
  assert.equal(createResponse.status, 201);
  const category = await createResponse.json();
  const product = await db.createProduct({
    name: "Category Test In Use Product",
    categoryId: category.id,
    description: "Synthetic category deletion test",
    specifications: [],
    images: [],
    availability: "pending",
  });

  const blocked = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "DELETE",
  });
  assert.equal(blocked.status, 409);
  const blockedPayload = await blocked.json();
  assert.equal(blockedPayload.productCount, 1);
  assert.ok(blockedPayload.error.includes("cannot be deleted"));
  assert.ok(await db.getProductById(product.id));

  await db.deleteProduct(product.id);
});

test("category deletion succeeds for an unused category and returns 404 for missing IDs", async () => {
  await ensureCategoryEnvironment();

  const createResponse = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Delete", categoryGroup: "Synthetic Test" }),
  });
  assert.equal(createResponse.status, 201);
  const category = await createResponse.json();

  const deleted = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "DELETE",
  });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { success: true, deletedId: category.id });

  const missing = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "DELETE",
  });
  assert.equal(missing.status, 404);
});

test("category creation records audit entries", async () => {
  await ensureCategoryEnvironment();

  const createResponse = await api("/api/admin/categories", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Audit", categoryGroup: "Synthetic Audit" }),
  });
  assert.equal(createResponse.status, 201);
  const category = await createResponse.json();

  const updateResponse = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Category Test Audit Updated" }),
  });
  assert.equal(updateResponse.status, 200);

  const deleteResponse = await api(`/api/admin/categories/${encodeURIComponent(category.id)}`, {
    method: "DELETE",
  });
  assert.equal(deleteResponse.status, 200);

  const auditResponse = await api("/api/admin/audit-logs");
  assert.equal(auditResponse.status, 200);
  const auditLogs = await auditResponse.json();
  assert.ok(auditLogs.some((entry) => entry.action === "CREATE_CATEGORY"));
  assert.ok(auditLogs.some((entry) => entry.action === "UPDATE_CATEGORY"));
  assert.ok(auditLogs.some((entry) => entry.action === "DELETE_CATEGORY"));
});

test("concurrent category creation assigns unique sort orders and stable IDs", async () => {
  await ensureCategoryEnvironment();

  const responses = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    api("/api/admin/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: `Category Test Concurrent ${index}-${crypto.randomUUID().slice(0, 8)}`,
        categoryGroup: "Synthetic Concurrency",
      }),
    }),
  ));

  for (const response of responses) assert.equal(response.status, 201);
  const categories = await Promise.all(responses.map((response) => response.json()));
  const sortOrders = categories.map((category) => category.sortOrder);
  assert.equal(new Set(categories.map((category) => category.id)).size, categories.length);
  assert.equal(new Set(sortOrders).size, sortOrders.length);
});
