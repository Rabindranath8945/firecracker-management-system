import { CapacitorSQLite, SQLiteConnection } from "@capacitor-community/sqlite";

// One JS registry for the native plugin. Legacy, v2, and probe databases
// have different names; never globally reset connections during a workspace read.
export const nativeSQLite = new SQLiteConnection(CapacitorSQLite);
