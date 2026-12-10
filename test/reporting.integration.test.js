import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { Database } from "../server/db/database.js";

function isolatedDatabaseSkipReason() {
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
}

function moneyCents(value) {
  const [whole, fraction = ""] = String(value).split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}

test("PostgreSQL reports aggregate dashboard and business metrics without exposing private data", {
  skip: isolatedDatabaseSkipReason(),
}, async () => {
  const database = new Database();
  const suffix = crypto.randomUUID();
  const adminId = crypto.randomUUID();
  const categoryId = `reporting-${suffix}`;
  const productIds = [`reporting-a-${suffix}`, `reporting-b-${suffix}`];
  const serviceIds = [`reporting-a-${suffix}`, `reporting-b-${suffix}`];
  const enquiryIds = [crypto.randomUUID(), crypto.randomUUID()];
  const orderIds = [crypto.randomUUID(), crypto.randomUUID()];
  const notificationIds = [crypto.randomUUID(), crypto.randomUUID()];
  let startAt;
  let endExclusive;
  let previousStartAt;
  let previousEndExclusive;

  try {
    const identity = await database.pool.query(`SELECT current_database() AS database_name,
      inet_server_addr()::text AS server_host, inet_server_port() AS server_port`);
    assert.deepEqual({
      database_name: identity.rows[0].database_name,
      server_host: identity.rows[0].server_host?.replace(/\/\d+$/, ""),
      server_port: identity.rows[0].server_port,
    }, { database_name: "daspar_test_isolated", server_host: "127.0.0.1", server_port: 5432 });

    await database.init();
    const migration = await database.pool.query("SELECT 1 FROM schema_migrations WHERE version='013'");
    assert.equal(migration.rowCount, 1);

    const reportDay = new Date("2020-02-01T00:00:00.000Z");
    startAt = reportDay.toISOString();
    endExclusive = new Date(reportDay.getTime() + 24 * 60 * 60 * 1000).toISOString();
    previousStartAt = new Date(reportDay.getTime() - 24 * 60 * 60 * 1000).toISOString();
    previousEndExclusive = startAt;
    const period = { startAt, endExclusive, previousStartAt, previousEndExclusive, groupBy: "day" };
    const [overviewBefore, ordersBefore, enquiriesBefore, productsBefore, revenueBefore, notificationsBefore] = await Promise.all([
      database.getDashboardOverview(period),
      database.getOrderReport(period),
      database.getEnquiryReport(period),
      database.getProductReport(period),
      database.getRevenueReport(period),
      database.getNotificationReport(period),
    ]);

    const createdAt = new Date(reportDay.getTime() + 9 * 3_600_000);
    await database.pool.query(
      `INSERT INTO admins(id,email,salt,password_hash)
       VALUES($1,$2,'synthetic-salt','synthetic-hash')`,
      [adminId, `reporting-${suffix}@example.test`],
    );
    const sortResult = await database.pool.query(
      "SELECT COALESCE(MAX(sort_order),0)::int AS category_order FROM categories",
    );
    await database.pool.query(
      "INSERT INTO categories(id,label,category_group,sort_order) VALUES($1,$2,'Synthetic',$3)",
      [categoryId, `Synthetic ${suffix}`, sortResult.rows[0].category_order + 1],
    );
    await database.pool.query(
      `INSERT INTO products(id,name,category_id,category_label,product_group,availability,created_at,updated_at)
       VALUES($1,'Synthetic available',$3,$4,'Synthetic','in_stock',$5,$5),
             ($2,'Synthetic unavailable',$3,$4,'Synthetic','out_of_stock',$5,$5)`,
      [productIds[0], productIds[1], categoryId, `Synthetic ${suffix}`, createdAt],
    );
    const serviceSort = await database.pool.query("SELECT COALESCE(MAX(sort_order),0)::int AS service_order FROM services");
    await database.pool.query(
      `INSERT INTO services(id,name,slug,sort_order,active)
       VALUES($1,'Synthetic active',$2,$4,TRUE),($3,'Synthetic inactive',$5,$6,FALSE)`,
      [serviceIds[0], `reporting-a-${suffix}`, serviceIds[1], serviceSort.rows[0].service_order + 1,
        `reporting-b-${suffix}`, serviceSort.rows[0].service_order + 2],
    );
    await database.pool.query(
      `INSERT INTO contact_inquiries(id,name,email,subject,message,status,created_at,updated_at)
       VALUES($1,'Synthetic one','one@example.test','Synthetic','Private message one','resolved',$3,$4),
             ($2,'Synthetic two','two@example.test','Synthetic','Private message two','new',$3,$3)`,
      [enquiryIds[0], enquiryIds[1], createdAt, new Date(createdAt.getTime() + 1_800_000)],
    );
    await database.pool.query(
      `INSERT INTO enquiry_status_history(id,enquiry_id,previous_status,new_status,changed_by_admin_id,reason,changed_at)
       VALUES($1,$2,'in_progress','resolved',$3,'Private internal reason',$4)`,
      [crypto.randomUUID(), enquiryIds[0], adminId, new Date(createdAt.getTime() + 1_800_000)],
    );
    await database.pool.query(
      `INSERT INTO orders(
        id,order_number,customer_name,customer_email,customer_phone,status,currency,
        subtotal_amount,additional_cost_amount,total_amount,created_at,updated_at
      ) VALUES
        ($1,$3,'Synthetic customer','private@example.test','0000000000','confirmed','KES',25,0,25,$5,$5),
        ($2,$4,'Synthetic customer','private@example.test','0000000000','cancelled','KES',50,0,50,$5,$5)`,
      [orderIds[0], orderIds[1], `DSP-R${suffix.slice(0, 10)}A`, `DSP-R${suffix.slice(0, 10)}B`, createdAt],
    );
    await database.pool.query(
      `INSERT INTO order_status_history(id,order_id,from_status,to_status,changed_by_admin_id,reason,changed_at)
       VALUES($1,$2,'draft','confirmed',$3,'Private status reason',$4)`,
      [crypto.randomUUID(), orderIds[0], adminId, createdAt],
    );
    await database.pool.query(
      `INSERT INTO notification_outbox(id,dedupe_key,event_type,status,recipient_email,order_id,sent_at,created_at,updated_at)
       VALUES($1,$3,'order_created_customer','sent','private@example.test',$5,$7,$8,$8),
             ($2,$4,'order_status_changed','failed','private@example.test',$6,NULL,$8,$8)`,
      [notificationIds[0], notificationIds[1], `reporting-a-${suffix}`, `reporting-b-${suffix}`,
        orderIds[0], orderIds[1], createdAt, createdAt],
    );

    const [overviewAfter, orderReport, enquiryReport, productReport, revenueReport, notificationReport] = await Promise.all([
      database.getDashboardOverview(period),
      database.getOrderReport(period),
      database.getEnquiryReport(period),
      database.getProductReport(period),
      database.getRevenueReport(period),
      database.getNotificationReport(period),
    ]);
    assert.equal(overviewAfter.products.total - overviewBefore.products.total, 2);
    assert.equal(overviewAfter.products.available - overviewBefore.products.available, 1);
    assert.equal(overviewAfter.products.unavailable - overviewBefore.products.unavailable, 1);
    assert.equal(overviewAfter.categories.total - overviewBefore.categories.total, 1);
    assert.equal(overviewAfter.services.total - overviewBefore.services.total, 2);
    assert.equal(overviewAfter.services.active - overviewBefore.services.active, 1);
    assert.equal(overviewAfter.services.inactive - overviewBefore.services.inactive, 1);
    assert.equal(overviewAfter.enquiries.receivedInPeriod - overviewBefore.enquiries.receivedInPeriod, 2);
    assert.equal(overviewAfter.enquiries.pending - overviewBefore.enquiries.pending, 2);
    assert.equal(overviewAfter.enquiries.resolved - overviewBefore.enquiries.resolved, 1);
    assert.equal(overviewAfter.orders.total - overviewBefore.orders.total, 2);
    assert.equal(overviewAfter.orders.byStatus.confirmed - overviewBefore.orders.byStatus.confirmed, 1);
    assert.equal(overviewAfter.orders.byStatus.cancelled - overviewBefore.orders.byStatus.cancelled, 1);
    assert.equal(overviewAfter.notifications.total - overviewBefore.notifications.total, 2);
    assert.equal(overviewAfter.notifications.sent - overviewBefore.notifications.sent, 1);
    assert.equal(overviewAfter.notifications.failed - overviewBefore.notifications.failed, 1);
    assert.equal(orderReport.totalOrders - ordersBefore.totalOrders, 2);
    assert.equal(orderReport.cancelledOrders - ordersBefore.cancelledOrders, 1);
    assert.equal(enquiryReport.totalEnquiries - enquiriesBefore.totalEnquiries, 2);
    assert.equal(enquiryReport.resolvedInPeriod - enquiriesBefore.resolvedInPeriod, 1);
    assert.ok(Number.isFinite(enquiryReport.averageResolutionMinutes));
    assert.ok(enquiryReport.averageResolutionMinutes > 0);
    assert.equal(productReport.totalProducts - productsBefore.totalProducts, 2);
    assert.equal(productReport.availableProducts - productsBefore.availableProducts, 1);
    assert.equal(productReport.unavailableProducts - productsBefore.unavailableProducts, 1);
    assert.equal(revenueReport.totalOrders - revenueBefore.totalOrders, 2);
    assert.equal(revenueReport.cancelledOrders - revenueBefore.cancelledOrders, 1);
    assert.equal(notificationReport.total - notificationsBefore.total, 2);
    assert.equal(notificationReport.sent - notificationsBefore.sent, 1);
    assert.equal(notificationReport.failed - notificationsBefore.failed, 1);
    assert.equal(notificationReport.successRate,
      Number((100 * (notificationsBefore.sent + 1) / (notificationsBefore.total + 2)).toFixed(2)));
    const syntheticCategory = productReport.productsByCategory.find((row) => row.categoryId === categoryId);
    assert.equal(syntheticCategory.productCount, 2);
    const syntheticOrderValue = revenueReport.orderValueByCurrency.find((row) => row.currency === "KES");
    const previousOrderValue = revenueBefore.orderValueByCurrency.find((row) => row.currency === "KES");
    assert.equal(
      moneyCents(syntheticOrderValue.orderValue) - moneyCents(previousOrderValue?.orderValue || "0.00"),
      2500,
      "Cancelled order value is excluded from the order-value summary.",
    );
    assert.ok(orderReport.trends.some((row) => row.count >= 2));
    assert.ok(enquiryReport.trends.some((row) => row.count >= 2));
    assert.ok(notificationReport.failureTrends.some((row) => row.failed >= 1));
    assert.ok(notificationReport.byType.some((row) => row.type === "order_created_customer" && row.count >= 1));

    const activity = await database.getRecentActivity({ page: 1, pageSize: 100, type: "order_status_changed" });
    const syntheticActivity = activity.activities.find((row) => row.entityId === orderIds[0]);
    assert.ok(syntheticActivity);
    assert.equal(syntheticActivity.summary, "Order status changed from draft to confirmed");
    assert.equal("reason" in syntheticActivity, false);
    assert.equal("customerEmail" in syntheticActivity, false);
  } finally {
    await database.pool.query("DELETE FROM orders WHERE id=ANY($1::uuid[])", [orderIds]).catch(() => {});
    await database.pool.query("DELETE FROM contact_inquiries WHERE id=ANY($1::uuid[])", [enquiryIds]).catch(() => {});
    await database.pool.query("DELETE FROM products WHERE id=ANY($1::text[])", [productIds]).catch(() => {});
    await database.pool.query("DELETE FROM categories WHERE id=$1", [categoryId]).catch(() => {});
    await database.pool.query("DELETE FROM services WHERE id=ANY($1::text[])", [serviceIds]).catch(() => {});
    await database.pool.query("DELETE FROM admins WHERE id=$1", [adminId]).catch(() => {});
    await database.close();
  }
});
