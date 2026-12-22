import pg from "pg";
import {assertStagingIsolation, stagingDatabaseConnectionString} from "./staging-guard.mjs";

let supabasePool;

// Supabase is the sole provider. Connection failures must never switch databases.
/** @returns {{pool: import("pg").Pool}} */
export function getDatabase() {
  const staging = assertStagingIsolation();
  const provider = process.env.DATABASE_PROVIDER || "supabase";
  if (provider !== "supabase") throw new Error("Unsupported DATABASE_PROVIDER");
  if (!supabasePool) {
    const connectionString = staging ? stagingDatabaseConnectionString() : process.env.SUPABASE_DATABASE_URL;
    if (!connectionString) throw new Error("SUPABASE_DATABASE_URL is required");
    const url = new URL(connectionString);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Invalid database protocol");
    // Serverless instances must share backend connections between transactions.
    if (url.hostname.endsWith(".pooler.supabase.com") && (!url.port || url.port === "5432")) {
      url.port = "6543";
    }
    // Set TLS explicitly; URL sslmode parameters must not override verification.
    for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert"]) url.searchParams.delete(key);
    const ca = process.env.SUPABASE_DATABASE_CA?.replaceAll('\\n', '\n');
    supabasePool = new pg.Pool({
      connectionString: url.toString(),
      ssl: {rejectUnauthorized: true, ...(ca ? {ca} : {})},
      max: 1,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
      allowExitOnIdle: true,
    });
    // Do not log connection strings or driver errors containing server details.
    supabasePool.on("error", () => console.error("Supabase idle connection error"));
  }
  return {pool: supabasePool};
}
