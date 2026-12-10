import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../server/app.js";
import { db } from "../server/db/database.js";

async function withReportingApi(run, authenticated = true) {
  const originals = {
    getSession: db.getSession,
    getDashboardOverview: db.getDashboardOverview,
    getRecentActivity: db.getRecentActivity,
    getOrderReport: db.getOrderReport,
    getEnquiryReport: db.getEnquiryReport,
    getProductReport: db.getProductReport,
    getRevenueReport: db.getRevenueReport,
    getNotificationReport: db.getNotificationReport,
  };
  const calls = { overview: [], activity: [], orders: [], enquiries: [], products: [], revenue: [], notifications: [] };
  db.getSession = async () => authenticated
    ? { adminId: "00000000-0000-4000-8000-000000000001", adminEmail: "owner@example.test", role: "admin" }
    : null;
  db.getDashboardOverview = async (period) => {
    calls.overview.push(period);
    return {
      products: { total: 8, available: 6, unavailable: 2 },
      productDistributionByCategory: [{ categoryId: "audio", label: "Audio", productCount: 8 }],
      categories: { total: 2, withProducts: 1, withoutProducts: 1 },
      services: { total: 3, active: 2, inactive: 1 },
      enquiries: { total: 5, new: 2, pending: 2, inProgress: 1, resolved: 1, closed: 1, receivedInPeriod: 2 },
      orders: {
        total: 4,
        byStatus: { draft: 1, confirmed: 1, preparing: 1, ready: 0, out_for_delivery: 0, delivered: 1, cancelled: 0 },
      },
      notifications: { total: 3, sent: 2, pending: 1, failed: 0, successRate: 66.67 },
    };
  };
  db.getRecentActivity = async (filters) => {
    calls.activity.push(filters);
    return {
      activities: [{
        id: "order-status:synthetic",
        type: "order_status_changed",
        timestamp: "2026-12-10T10:00:00.000Z",
        entityType: "order",
        entityId: "00000000-0000-4000-8000-000000000002",
        summary: "Order status changed from confirmed to preparing",
      }],
      total: 12,
    };
  };
  db.getOrderReport = async (filters) => {
    calls.orders.push(filters);
    return {
      totalOrders: 3,
      ordersByStatus: { confirmed: 2 },
      trends: [{ date: "2026-12-01T00:00:00.000Z", count: 3, cancelled: 1 }],
      orderValueByCurrency: [{ currency: "KES", orderCount: 2, orderValue: "1200.00", averageOrderValue: "600.00" }],
      cancelledOrders: 1,
      cancellationRate: 33.33,
      previousTotalOrders: 2,
    };
  };
  db.getEnquiryReport = async (filters) => {
    calls.enquiries.push(filters);
    return {
      totalEnquiries: 0,
      enquiriesByStatus: {},
      trends: [],
      resolvedInPeriod: 0,
      averageResolutionMinutes: null,
      previousTotalEnquiries: 0,
      previousResolvedInPeriod: 0,
    };
  };
  db.getProductReport = async (filters) => {
    calls.products.push(filters);
    return {
      totalProducts: 8,
      availableProducts: 6,
      unavailableProducts: 2,
      productsByCategory: [
        { categoryId: "audio", label: "Audio", productCount: 8 },
        { categoryId: "empty", label: "Empty", productCount: 0 },
      ],
      trends: [],
    };
  };
  db.getRevenueReport = async (filters) => {
    calls.revenue.push(filters);
    return {
      totalOrders: 3,
      cancelledOrders: 1,
      orderValueByCurrency: [{ currency: "KES", orderCount: 2, orderValue: "1200.00" }],
      previousOrderValueByCurrency: [],
    };
  };
  db.getNotificationReport = async (filters) => {
    calls.notifications.push(filters);
    return {
      total: 0, sent: 0, pending: 0, processing: 0, failed: 0, successRate: 0,
      previousTotal: 2, previousSent: 1, previousFailed: 1,
      byType: [], trends: [], failureTrends: [],
    };
  };

  const listener = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve, reject) => {
    listener.once("listening", resolve);
    listener.once("error", reject);
  });
  const baseUrl = `http://127.0.0.1:${listener.address().port}`;
  const api = (path) => fetch(`${baseUrl}${path}`, {
    headers: {
      Origin: "http://localhost:3000",
      ...(authenticated ? { Cookie: "daspar_session=synthetic-session-token" } : {}),
    },
  });
  try {
    await run({ api, calls });
  } finally {
    await new Promise((resolve) => listener.close(resolve));
    Object.assign(db, originals);
  }
}

test("dashboard overview is administrator-only and applies validated UTC date filters", async () => {
  await withReportingApi(async ({ api, calls }) => {
    const response = await api("/api/admin/dashboard/overview?startDate=2026-12-01&endDate=2026-12-07");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.reportingPeriod, {
      startDate: "2026-12-01",
      endDate: "2026-12-07",
      timezone: "UTC",
      startInclusive: true,
      endInclusive: true,
    });
    assert.equal(body.summary.products.total, 8);
    assert.equal(body.summary.orders.byStatus.delivered, 1);
    assert.equal(body.summary.notifications.successRate, 66.67);
    assert.deepEqual(calls.overview, [{
      startAt: "2026-12-01T00:00:00.000Z",
      endExclusive: "2026-12-08T00:00:00.000Z",
    }]);

    const invalidDate = await api("/api/admin/dashboard/overview?startDate=2026-02-30");
    const invalidRange = await api("/api/admin/dashboard/overview?startDate=2026-12-08&endDate=2026-12-07");
    const unsupported = await api("/api/admin/dashboard/overview?startDate=2026-12-01&sort=created_at");
    assert.deepEqual([invalidDate.status, invalidRange.status, unsupported.status], [400, 400, 400]);
    assert.equal(calls.overview.length, 1);
  });
  await withReportingApi(async ({ api }) => {
    const response = await api("/api/admin/dashboard/overview");
    assert.equal(response.status, 401);
  }, false);
});

test("reporting endpoints return consistent period envelopes and accurate metric labels", async () => {
  await withReportingApi(async ({ api, calls }) => {
    const orders = await api("/api/admin/reports/orders?period=90d&groupBy=month");
    const orderBody = await orders.json();
    assert.equal(orders.status, 200);
    assert.equal(orderBody.reportingPeriod.groupBy, "month");
    assert.equal(orderBody.summary.ordersByStatus.draft, 0);
    assert.equal(orderBody.summary.cancelledOrders, 1);
    assert.equal(orderBody.comparison.percentChange, 50);
    assert.equal(calls.orders[0].groupBy, "month");

    const enquiries = await api("/api/admin/reports/enquiries?startDate=2026-12-01&endDate=2026-12-01");
    const enquiryBody = await enquiries.json();
    assert.equal(enquiries.status, 200);
    assert.deepEqual(enquiryBody.summary.enquiriesByStatus, { new: 0, in_progress: 0, resolved: 0, closed: 0 });
    assert.equal(enquiryBody.summary.averageResolutionMinutes, null);
    assert.deepEqual(enquiryBody.trends, []);

    const products = await api("/api/admin/reports/products");
    const productBody = await products.json();
    assert.equal(products.status, 200);
    assert.equal(productBody.summary.topCategories.length, 1);
    assert.equal("customerEmail" in productBody.summary, false);

    const revenue = await api("/api/admin/reports/revenue");
    const revenueBody = await revenue.json();
    assert.equal(revenue.status, 200);
    assert.equal(revenueBody.summary.confirmedRevenue, null);
    assert.equal(revenueBody.summary.revenueAvailable, false);
    assert.equal(revenueBody.summary.orderValueByCurrency[0].orderValue, "1200.00");
    assert.match(revenueBody.summary.revenueLimitation, /not confirmed revenue/);

    const notifications = await api("/api/admin/reports/notifications?groupBy=week");
    const notificationBody = await notifications.json();
    assert.equal(notifications.status, 200);
    assert.equal(notificationBody.summary.successRate, 0);
    assert.deepEqual(notificationBody.failureTrends, []);
    assert.deepEqual(notificationBody.comparison, {
      previousTotal: 2, previousSent: 1, previousFailed: 1,
      totalChange: -2, sentChange: -1, failedChange: -1,
    });
    assert.equal(calls.notifications[0].groupBy, "week");

    const activity = await api("/api/admin/dashboard/recent-activity?page=2&pageSize=5&type=order_status_changed");
    const activityBody = await activity.json();
    assert.equal(activity.status, 200);
    assert.equal(activityBody.pagination.totalPages, 3);
    assert.equal(activityBody.activities[0].type, "order_status_changed");
    assert.equal("reason" in activityBody.activities[0], false);
    assert.deepEqual(calls.activity[0], { page: 2, pageSize: 5, type: "order_status_changed" });

    const invalidGroup = await api("/api/admin/reports/orders?groupBy=day%3BDROP%20TABLE%20orders");
    const invalidType = await api("/api/admin/dashboard/recent-activity?type=internal_note");
    assert.deepEqual([invalidGroup.status, invalidType.status], [400, 400]);
    assert.equal(calls.orders.length, 1);
  });
});

test("all reporting endpoints reject requests without administrator authentication", async () => {
  await withReportingApi(async ({ api }) => {
    const paths = [
      "/api/admin/dashboard/overview",
      "/api/admin/dashboard/recent-activity",
      "/api/admin/reports/orders",
      "/api/admin/reports/enquiries",
      "/api/admin/reports/products",
      "/api/admin/reports/revenue",
      "/api/admin/reports/notifications",
    ];
    const responses = await Promise.all(paths.map((path) => api(path)));
    assert.deepEqual(responses.map((response) => response.status), Array(paths.length).fill(401));
  }, false);
});
