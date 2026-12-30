import { Capacitor } from "@capacitor/core";

import type { SQLiteDBConnection } from "@capacitor-community/sqlite";
import { nativeSQLite as sqlite } from "./native-connection";

import { useAuthStore } from "@/features/auth/store/auth.store";

import { useOfflineSessionStore } from "@/features/auth/store/offline-session.store";

/* -------------------------------------------------------------------------- */
/* Database Configuration                                                      */
/* -------------------------------------------------------------------------- */

const DATABASE_VERSION = 1;

let database: SQLiteDBConnection | null = null;

let workspaceDatabaseName: string | null = null;

let initialization: Promise<void> | null = null;

/* -------------------------------------------------------------------------- */
/* Workspace Identity                                                          */
/* -------------------------------------------------------------------------- */

function getWorkspaceDatabaseName(): string {
  const auth = useAuthStore.getState();

  const workspace = useOfflineSessionStore.getState();

  if (
    !auth.isAuthenticated ||
    !auth.user?.id ||
    !auth.user.currentBusiness ||
    workspace.mode !== "online"
  ) {
    throw new Error("No verified business workspace is available.");
  }

  const userId = auth.user.id;

  const businessId = auth.user.currentBusiness;

  const objectIdPattern = /^[a-fA-F0-9]{24}$/;

  if (!objectIdPattern.test(userId) || !objectIdPattern.test(businessId)) {
    throw new Error("Invalid workspace identity.");
  }

  return `onehub_${userId}_${businessId}`;
}

/* -------------------------------------------------------------------------- */
/* Get Database                                                                */
/* -------------------------------------------------------------------------- */

export async function getDatabase(): Promise<SQLiteDBConnection> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error("SQLite is available only on the native Capacitor app.");
  }

  if (typeof navigator !== "undefined" && !navigator.onLine)
    throw new Error(
      "Legacy SQLite is read-only during Phase 19 offline migration.",
    );
  const expectedName = getWorkspaceDatabaseName();

  // Dashboard persistence may run before the initializer effect finishes.
  await initializeDatabase();
  if (!navigator.onLine)
    throw new Error("Connection lost during legacy database initialization.");
  if (getWorkspaceDatabaseName() !== expectedName)
    throw new Error("Workspace changed during database initialization.");

  if (workspaceDatabaseName !== expectedName || !database) {
    throw new Error("Workspace database is not initialized.");
  }

  return database;
}

/* -------------------------------------------------------------------------- */
/* Initialize Database                                                         */
/* -------------------------------------------------------------------------- */

export async function initializeDatabase(): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  const databaseName = getWorkspaceDatabaseName();

  /* Prevent switching databases during the same runtime */

  if (workspaceDatabaseName && workspaceDatabaseName !== databaseName) {
    throw new Error("Workspace changed. Reload the application.");
  }

  /* Database already initialized */

  if (database) {
    return;
  }

  /* Reuse existing initialization promise */

  if (initialization) {
    return initialization;
  }

  workspaceDatabaseName = databaseName;

  initialization = (async () => {
    try {
      // Do not reset the shared plugin registry while v2 may hold a connection.
      const existingConnection = await sqlite.isConnection(databaseName, false);

      /* Retrieve or create connection */

      const connection = existingConnection.result
        ? await sqlite.retrieveConnection(databaseName, false)
        : await sqlite.createConnection(
            databaseName,
            false,
            "no-encryption",
            DATABASE_VERSION,
            false,
          );

      /* Open database */

      const opened = await connection.isDBOpen();

      if (!opened.result) {
        await connection.open();
      }

      /* Initialize schema */

      await createTables(connection);

      /* Verify workspace did not change */

      if (getWorkspaceDatabaseName() !== databaseName) {
        throw new Error("Workspace changed during database initialization.");
      }

      database = connection;
    } catch (error) {
      database = null;

      /* Clean up failed connection */

      try {
        const existing = await sqlite.isConnection(databaseName, false);

        if (existing.result) {
          await sqlite.closeConnection(databaseName, false);
        }
      } catch (cleanupError) {
        console.error("Database connection cleanup failed:", cleanupError);
      }

      console.error("Workspace database initialization failed:", error);

      throw error;
    }
  })();

  try {
    await initialization;
  } finally {
    initialization = null;
  }
}

/* -------------------------------------------------------------------------- */
/* Database Schema                                                             */
/* -------------------------------------------------------------------------- */

async function createTables(db: SQLiteDBConnection): Promise<void> {
  await db.execute(`

    /* ---------------------------------------------------------------------- */
    /* APP SESSION                                                            */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS app_session (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      current_business_id TEXT,
      app_lock_enabled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* BUSINESSES                                                             */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      logo TEXT,
      phone TEXT,
      email TEXT,
      address TEXT,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* APP SETTINGS                                                           */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT
    );

    /* ---------------------------------------------------------------------- */
    /* CATEGORIES                                                             */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS categories (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      category_code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      image TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      product_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* SUB CATEGORIES                                                         */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS sub_categories (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      sub_category_code TEXT NOT NULL,
      name TEXT NOT NULL,
      category_id TEXT,
      description TEXT,
      product_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* PRODUCTS                                                               */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      product_code TEXT NOT NULL,
      name TEXT NOT NULL,
      barcode TEXT,
      category_id TEXT,
      sub_category_id TEXT,
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      stock REAL NOT NULL DEFAULT 0,
      minimum_stock REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL,
      brand TEXT NOT NULL,
      hsn_code TEXT NOT NULL,
      tax REAL NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      image TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* CUSTOMERS                                                              */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      customer_code TEXT NOT NULL,
      name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      email TEXT,
      address TEXT,
      gst_no TEXT,
      type TEXT NOT NULL,
      opening_balance REAL NOT NULL DEFAULT 0,
      credit_limit REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* SALES                                                                  */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS sales (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      sale_no TEXT NOT NULL,
      customer_id TEXT,
      sale_date TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_amount REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL,
      payment_status TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* SALE ITEMS                                                             */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS sale_items (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      sale_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,

      FOREIGN KEY (sale_id)
        REFERENCES sales(id)
        ON DELETE CASCADE
    );

    /* ---------------------------------------------------------------------- */
    /* SALE PAYMENTS                                                          */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS sale_payments (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      sale_id TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,

      FOREIGN KEY (sale_id)
        REFERENCES sales(id)
        ON DELETE CASCADE
    );

    /* ---------------------------------------------------------------------- */
    /* PURCHASES                                                              */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS purchases (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      purchase_no TEXT NOT NULL,
      invoice_no TEXT,
      supplier_id TEXT NOT NULL,
      purchase_date TEXT NOT NULL,
      due_date TEXT,
      payment_status TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      gst_total REAL NOT NULL DEFAULT 0,
      transport_charge REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_amount REAL NOT NULL DEFAULT 0,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* PURCHASE ITEMS                                                         */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS purchase_items (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      purchase_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 0,
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      gst_rate REAL NOT NULL DEFAULT 0,
      subtotal REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* PURCHASE PAYMENTS                                                      */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS purchase_payments (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      purchase_id TEXT NOT NULL,
      payment_method TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* SUPPLIERS                                                              */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS suppliers (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT,
      supplier_code TEXT NOT NULL,
      name TEXT NOT NULL,
      mobile TEXT NOT NULL,
      email TEXT,
      address TEXT,
      city TEXT,
      state TEXT,
      pin_code TEXT,
      gst_no TEXT,
      opening_balance REAL NOT NULL DEFAULT 0,
      total_purchases REAL NOT NULL DEFAULT 0,
      total_paid REAL NOT NULL DEFAULT 0,
      total_due REAL NOT NULL DEFAULT 0,
      current_due REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* SYNC QUEUE                                                             */
    /* ---------------------------------------------------------------------- */

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business_id TEXT,
      entity TEXT NOT NULL,
      entity_id TEXT,
      action TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    /* ---------------------------------------------------------------------- */
    /* BUSINESS INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_businesses_business_id
      ON businesses(business_id);

    CREATE INDEX IF NOT EXISTS idx_categories_business
      ON categories(business_id);

    CREATE INDEX IF NOT EXISTS idx_sub_categories_business
      ON sub_categories(business_id);

    CREATE INDEX IF NOT EXISTS idx_products_business
      ON products(business_id);

    CREATE INDEX IF NOT EXISTS idx_customers_business
      ON customers(business_id);

    CREATE INDEX IF NOT EXISTS idx_suppliers_business
      ON suppliers(business_id);

    /* ---------------------------------------------------------------------- */
    /* CATEGORY INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_categories_name
      ON categories(name);

    CREATE INDEX IF NOT EXISTS idx_sub_categories_category
      ON sub_categories(category_id);

    /* ---------------------------------------------------------------------- */
    /* PRODUCT INDEXES                                                        */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_products_name
      ON products(name);

    CREATE INDEX IF NOT EXISTS idx_products_category
      ON products(category_id);

    CREATE INDEX IF NOT EXISTS idx_products_barcode
      ON products(barcode);

    /* ---------------------------------------------------------------------- */
    /* CUSTOMER INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_customers_name
      ON customers(name);

    CREATE INDEX IF NOT EXISTS idx_customers_mobile
      ON customers(mobile);

    CREATE INDEX IF NOT EXISTS idx_customers_code
      ON customers(customer_code);

    /* ---------------------------------------------------------------------- */
    /* SUPPLIER INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_suppliers_name
      ON suppliers(name);

    CREATE INDEX IF NOT EXISTS idx_suppliers_mobile
      ON suppliers(mobile);

    CREATE INDEX IF NOT EXISTS idx_suppliers_code
      ON suppliers(supplier_code);

    /* ---------------------------------------------------------------------- */
    /* SALES INDEXES                                                          */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_sales_business
      ON sales(business_id);

    CREATE INDEX IF NOT EXISTS idx_sales_customer
      ON sales(customer_id);

    CREATE INDEX IF NOT EXISTS idx_sales_date
      ON sales(sale_date);

    CREATE INDEX IF NOT EXISTS idx_sales_sale_no
      ON sales(sale_no);

    CREATE INDEX IF NOT EXISTS idx_sale_items_business
      ON sale_items(business_id);

    CREATE INDEX IF NOT EXISTS idx_sale_items_sale
      ON sale_items(sale_id);

    CREATE INDEX IF NOT EXISTS idx_sale_items_product
      ON sale_items(product_id);

    CREATE INDEX IF NOT EXISTS idx_sale_payments_business
      ON sale_payments(business_id);

    CREATE INDEX IF NOT EXISTS idx_sale_payments_sale
      ON sale_payments(sale_id);

    /* ---------------------------------------------------------------------- */
    /* PURCHASE INDEXES                                                       */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_purchases_business
      ON purchases(business_id);

    CREATE INDEX IF NOT EXISTS idx_purchases_supplier
      ON purchases(supplier_id);

    CREATE INDEX IF NOT EXISTS idx_purchases_date
      ON purchases(purchase_date);

    CREATE INDEX IF NOT EXISTS idx_purchase_items_business
      ON purchase_items(business_id);

    CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase
      ON purchase_items(purchase_id);

    CREATE INDEX IF NOT EXISTS idx_purchase_items_product
      ON purchase_items(product_id);

    CREATE INDEX IF NOT EXISTS idx_purchase_payments_business
      ON purchase_payments(business_id);

    CREATE INDEX IF NOT EXISTS idx_purchase_payments_purchase
      ON purchase_payments(purchase_id);

    /* ---------------------------------------------------------------------- */
    /* SYNC QUEUE INDEXES                                                     */
    /* ---------------------------------------------------------------------- */

    CREATE INDEX IF NOT EXISTS idx_sync_queue_status
      ON sync_queue(status);

    CREATE INDEX IF NOT EXISTS idx_sync_queue_entity
      ON sync_queue(entity);

    CREATE INDEX IF NOT EXISTS idx_sync_queue_business
      ON sync_queue(business_id);

  `);
}

/* -------------------------------------------------------------------------- */
/* Close Database                                                              */
/* -------------------------------------------------------------------------- */

export async function closeDatabase(): Promise<void> {
  /* Wait for ongoing initialization */

  if (initialization) {
    await initialization.catch(() => undefined);
  }

  if (!workspaceDatabaseName) {
    return;
  }

  const databaseName = workspaceDatabaseName;

  database = null;

  try {
    const existing = await sqlite.isConnection(databaseName, false);

    if (existing.result) {
      await sqlite.closeConnection(databaseName, false);
    }
  } catch (error) {
    console.error("Failed to close workspace database:", error);

    throw error;
  }
}

/* -------------------------------------------------------------------------- */
/* OFFLINE READ-ONLY DATABASE                                                 */
/* -------------------------------------------------------------------------- */

let offlineReadQueue: Promise<unknown> = Promise.resolve();

async function readOfflineDashboard(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  const auth = useAuthStore.getState();
  const workspace = useOfflineSessionStore.getState();

  const user = auth.user;
  const session = workspace.session;

  if (
    workspace.mode !== "offline" ||
    !session ||
    !auth.isAuthenticated ||
    !user?.isActive ||
    user.appLockEnabled ||
    user.id !== session.user.id ||
    user.currentBusiness !== session.businessId
  ) {
    return null;
  }

  const userId = user.id;
  const businessId = session.businessId;

  const verifiedAt =
    typeof session.verifiedAt === "number"
      ? session.verifiedAt
      : Date.parse(String(session.verifiedAt));

  const sessionAge = Date.now() - verifiedAt;

  const maxSessionAge = 7 * 24 * 60 * 60 * 1000;

  if (
    !Number.isFinite(sessionAge) ||
    sessionAge < 0 ||
    sessionAge > maxSessionAge
  ) {
    return null;
  }

  const objectIdPattern = /^[a-f0-9]{24}$/i;

  if (!objectIdPattern.test(userId) || !objectIdPattern.test(businessId)) {
    return null;
  }

  const databaseName = `onehub_${userId}_${businessId}`;

  let connection: SQLiteDBConnection | null = null;

  try {
    /* Never create a new database during offline startup. */

    const exists = await sqlite.isDatabase(databaseName);

    if (!exists.result) {
      return null;
    }

    const existingConnection = await sqlite.isConnection(databaseName, true);

    connection = existingConnection.result
      ? await sqlite.retrieveConnection(databaseName, true)
      : await sqlite.createConnection(
          databaseName,
          false,
          "no-encryption",
          DATABASE_VERSION,
          true,
        );

    const open = await connection.isDBOpen();

    if (!open.result) {
      await connection.open();
    }

    /* Verify persisted workspace ownership. */

    const result = await connection.query(
      `
        SELECT a.value

        FROM app_settings a

        INNER JOIN app_session s
          ON s.id = 1

        INNER JOIN businesses b
          ON b.id = s.current_business_id

        WHERE a.key = ?
          AND s.user_id = ?
          AND s.current_business_id = ?
          AND s.app_lock_enabled = 0
          AND b.is_active = 1

        LIMIT 1
      `,
      ["dashboard-snapshot-v1", userId, businessId],
    );

    /* Ensure the workspace did not change during the read. */

    const currentAuth = useAuthStore.getState();

    const currentWorkspace = useOfflineSessionStore.getState();

    if (
      currentWorkspace.mode !== "offline" ||
      currentWorkspace.session !== session ||
      !currentAuth.isAuthenticated ||
      currentAuth.user?.id !== userId ||
      currentAuth.user?.currentBusiness !== businessId ||
      currentAuth.user?.appLockEnabled
    ) {
      return null;
    }

    const value = result.values?.[0]?.value;

    return typeof value === "string" ? value : null;
  } catch (error) {
    console.error("Offline dashboard read failed:", error);

    return null;
  } finally {
    if (connection) {
      try {
        await sqlite.closeConnection(databaseName, true);
      } catch (error) {
        console.error("Failed to close offline connection:", error);
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* SERIALIZED OFFLINE READ                                                    */
/* -------------------------------------------------------------------------- */

export function readVerifiedOfflineDashboard(): Promise<string | null> {
  const task = offlineReadQueue.then(() => readOfflineDashboard());

  offlineReadQueue = task.catch(() => null);

  return task;
}
