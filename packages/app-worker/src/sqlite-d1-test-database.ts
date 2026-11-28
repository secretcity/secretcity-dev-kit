/// <reference types="node" />

import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** A D1Database stand-in backed by in-memory SQLite with every baseline migration applied. */
export type SqliteD1TestDatabase = D1Database;

type SqliteValue = string | number | null;

interface SqliteD1Statement {
  bind(...values: SqliteValue[]): SqliteD1Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export function createSqliteD1Database(): SqliteD1TestDatabase {
  const sqlite = new DatabaseSync(":memory:");
  for (const migration of [
    "0001_users_and_app_settings.sql",
    "0002_branding_and_user_preferences.sql",
    "0003_app_user_directory_management.sql",
    "0004_secretcity_theme.sql",
    "9003_baseline_assistant_panel.sql",
  ]) {
    const source = readFileSync(join(import.meta.dirname, "..", "migrations", migration), "utf8");
    sqlite.exec(source);
  }

  const database = {
    prepare(sql: string): SqliteD1Statement {
      const statement = sqlite.prepare(sql);
      let values: SqliteValue[] = [];
      const boundStatement: SqliteD1Statement = {
        bind(...nextValues) {
          values = nextValues;
          return boundStatement;
        },
        async first<T>() {
          return (statement.get(...values) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: statement.all(...values) as T[] };
        },
        async run() {
          const result = statement.run(...values);
          return { meta: { changes: Number(result.changes) } };
        },
      };
      return boundStatement;
    },
    async batch(statements: SqliteD1Statement[]) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return database as unknown as SqliteD1TestDatabase;
}
