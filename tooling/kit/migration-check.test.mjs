// The destructive-migration matcher, and how `infra:apply` asks about what it finds.
import { describe, expect, test } from "vite-plus/test";
import { runApply } from "./infra-apply.mjs";
import { flaggedStatements, splitStatements } from "./migration-check.mjs";
import { CREATE, NOOP, codeFor, makeApplyContext, node, stackPlan } from "./infra-test-kit.mjs";

const reasons = (sql) => flaggedStatements(sql).map((item) => item.reason);

describe("what is flagged", () => {
  test.each([
    ["DROP TABLE users;", "drops a table"],
    ["drop table if exists users", "drops a table"],
    ["ALTER TABLE users DROP COLUMN email;", "drops a column"],
    ["ALTER TABLE users RENAME TO people;", "renames a table or column"],
    ["ALTER TABLE users RENAME COLUMN a TO b;", "renames a table or column"],
    ["DELETE FROM users;", "deletes every row (DELETE with no WHERE)"],
    ["UPDATE users SET role = 'x';", "changes every row (UPDATE with no WHERE)"],
  ])("%s", (sql, reason) => {
    expect(reasons(sql)).toEqual([reason]);
  });

  test("a DELETE or UPDATE with its own WHERE is not flagged; creating and adding is not", () => {
    expect(reasons("DELETE FROM users WHERE id = 1; UPDATE users SET a = 1 WHERE id = 2;")).toEqual(
      [],
    );
    expect(
      reasons(
        "CREATE TABLE t (id INTEGER); ALTER TABLE t ADD COLUMN x TEXT; INSERT INTO t VALUES (1);",
      ),
    ).toEqual([]);
    expect(reasons("CREATE INDEX i ON t (a); CREATE VIEW v AS SELECT 1;")).toEqual([]);
  });

  test("case and extra whitespace do not hide anything", () => {
    expect(reasons("dRoP\n\t  TaBlE   users")).toEqual(["drops a table"]);
    expect(reasons("  \n  ALTER   TABLE\n users\n   rename   to  p ;")).toEqual([
      "renames a table or column",
    ]);
    expect(reasons("DeLeTe\n FROM\tusers")).toEqual(["deletes every row (DELETE with no WHERE)"]);
    expect(reasons("update users\n set a = 1\n where\n id = 1")).toEqual([]);
  });
});

describe("forms the first keyword hides", () => {
  test("DELETE and UPDATE are found anywhere, and need a WHERE at their own depth", () => {
    expect(reasons("WITH doomed AS (SELECT 1) DELETE FROM users;")).toHaveLength(1);
    expect(reasons("WITH doomed AS (SELECT 1) DELETE FROM users WHERE id IN doomed;")).toEqual([]);
    expect(
      reasons("UPDATE users SET role = (SELECT role FROM defaults WHERE id = 1);"),
    ).toHaveLength(1);
    expect(
      reasons("UPDATE users SET role = (SELECT role FROM defaults WHERE id = 1) WHERE id = 2;"),
    ).toEqual([]);
    expect(reasons("DELETE FROM users RETURNING (SELECT 1 WHERE 1);")).toHaveLength(1);
    expect(reasons("DELETE FROM users WHERE id = 1 RETURNING id;")).toEqual([]);
    expect(reasons("UPDATE OR REPLACE users SET a = 1;")).toHaveLength(1);
    expect(reasons("UPDATE users AS u SET a = 1;")).toHaveLength(1);
  });

  test("a trigger body is judged statement by statement, and stays one trigger", () => {
    expect(
      reasons("CREATE TRIGGER wipe AFTER INSERT ON audit BEGIN DELETE FROM users; END;"),
    ).toHaveLength(1);
    expect(
      reasons(
        "CREATE TRIGGER t AFTER INSERT ON a BEGIN UPDATE b SET x = 1 WHERE id = NEW.id; DELETE FROM c WHERE id = NEW.id; END;",
      ),
    ).toEqual([]);
    expect(
      reasons(
        "CREATE TRIGGER t AFTER INSERT ON a BEGIN INSERT INTO b VALUES (1); UPDATE c SET x = 1; END; DROP TABLE z;",
      ),
    ).toEqual(["changes every row (UPDATE with no WHERE)", "drops a table"]);
    expect(
      reasons("CREATE TRIGGER t AFTER UPDATE ON a BEGIN SELECT CASE WHEN 1 THEN 2 END; END;"),
    ).toEqual([]);
  });

  test("replacing rows and dropping indexes, views and triggers are flagged", () => {
    expect(reasons("REPLACE INTO t VALUES (1);")).toHaveLength(1);
    expect(reasons("INSERT OR REPLACE INTO t VALUES (1);")).toHaveLength(1);
    expect(reasons("DROP INDEX i;")).toEqual(["drops an index"]);
    expect(reasons("DROP VIEW v;")).toEqual(["drops a view"]);
    expect(reasons("DROP TRIGGER tr;")).toEqual(["drops a trigger"]);
  });

  test("foreign-key and upsert clauses that contain the words are not flagged", () => {
    expect(
      reasons(
        "CREATE TABLE c (id INTEGER, p INTEGER REFERENCES t(id) ON DELETE CASCADE ON UPDATE CASCADE);",
      ),
    ).toEqual([]);
    expect(
      reasons(
        "INSERT INTO t (id, n) VALUES (1, 'a') ON CONFLICT (id) DO UPDATE SET n = excluded.n;",
      ),
    ).toEqual([]);
  });

  test("known limit: a condition that is always true is still a WHERE", () => {
    expect(reasons("DELETE FROM users WHERE 1;")).toEqual([]);
    expect(reasons("UPDATE users SET a = 1 WHERE true;")).toEqual([]);
  });
});

describe("comments", () => {
  test("a comment becomes a space: it cannot hide a keyword, and cannot join two", () => {
    expect(reasons("DRO/**/P TABLE users;")).toEqual([]);
    expect(reasons("DROP/**/TABLE users;")).toEqual(["drops a table"]);
    expect(reasons("DROP -- the old table\n TABLE users;")).toEqual(["drops a table"]);
    expect(reasons("/* safe */ DROP /* really */ TABLE users; -- done")).toEqual(["drops a table"]);
    expect(reasons("DELETE/**/FROM users;")).toEqual(["deletes every row (DELETE with no WHERE)"]);
  });

  test("a WHERE in a comment does not count", () => {
    expect(reasons("-- WHERE id = 1\nDELETE FROM users;")).toEqual([
      "deletes every row (DELETE with no WHERE)",
    ]);
    expect(reasons("DELETE FROM users /* WHERE id = 1 */;")).toEqual([
      "deletes every row (DELETE with no WHERE)",
    ]);
    expect(reasons("UPDATE users SET a = 1 -- WHERE id = 1\n;")).toEqual([
      "changes every row (UPDATE with no WHERE)",
    ]);
  });

  test("a flagged statement inside a comment is not flagged", () => {
    expect(reasons("-- DROP TABLE users;\nSELECT 1;")).toEqual([]);
    expect(reasons("/* DELETE FROM users; */ SELECT 1;")).toEqual([]);
  });

  test("an unterminated comment runs to the end", () => {
    expect(reasons("SELECT 1; /* DROP TABLE users;")).toEqual([]);
  });
});

describe("statements", () => {
  test("a WHERE that belongs to an earlier or later statement does not count", () => {
    expect(reasons("SELECT * FROM t WHERE a = 1; DELETE FROM users;")).toEqual([
      "deletes every row (DELETE with no WHERE)",
    ]);
    expect(reasons("UPDATE users SET a = 1; SELECT 1 WHERE 1;")).toEqual([
      "changes every row (UPDATE with no WHERE)",
    ]);
    expect(reasons("DELETE FROM a; DELETE FROM b WHERE x = 1;")).toEqual([
      "deletes every row (DELETE with no WHERE)",
    ]);
  });

  test("a semicolon inside a string or a name does not split a statement", () => {
    expect(splitStatements("INSERT INTO t VALUES ('a;b'); SELECT 1;")).toEqual([
      "INSERT INTO t VALUES ('a;b')",
      "SELECT 1",
    ]);
    expect(reasons("INSERT INTO t VALUES ('DROP TABLE users;');")).toEqual([]);
    expect(reasons("UPDATE t SET a = 'x; WHERE' ;")).toEqual([
      "changes every row (UPDATE with no WHERE)",
    ]);
    expect(reasons('UPDATE "weird;name" SET a = 1;')).toEqual([
      "changes every row (UPDATE with no WHERE)",
    ]);
  });

  test("the last statement needs no semicolon, and several flagged statements are all found", () => {
    expect(reasons("DROP TABLE a; DROP TABLE b")).toEqual(["drops a table", "drops a table"]);
  });

  test("a comment marker inside a string is data, not a comment", () => {
    expect(reasons("INSERT INTO t VALUES ('--'); DROP TABLE users;")).toEqual(["drops a table"]);
    expect(
      reasons("INSERT INTO t VALUES ('/*'); DROP TABLE users; INSERT INTO t VALUES ('*/');"),
    ).toEqual(["drops a table"]);
  });
});

describe("infra:apply asks about them", () => {
  const SQL = "-- drop the old table\nDROP TABLE legacy;\n";
  const withMigration = (answers, extra = {}) => {
    const asked = [];
    const done = stackPlan([NOOP]);
    const plan = stackPlan([
      { ...CREATE, resource: { FQN: "Users", Type: "Cloudflare.D1Database" } },
    ]);
    const ctx = makeApplyContext({
      plans: [plan, done],
      ctx: {
        migrations: async () => [{ name: "0007_cleanup.sql", sql: SQL }],
        ask: async (question) => {
          asked.push(question);
          return answers.shift();
        },
        ...extra,
      },
    });
    return { ctx, asked, code: codeFor(plan) };
  };

  test("a flagged migration is listed and needs its own yes, then the stage name", async () => {
    const { ctx, asked, code } = withMigration(["yes", "prod"]);
    expect(await runApply([code], ctx)).toBe(0);
    expect(asked).toHaveLength(2);
    expect(ctx.output.join("\n")).toMatch(/0007_cleanup\.sql: drops a table: DROP TABLE legacy/);
    expect(ctx.log).toContain("apply");
  });

  test("anything but yes stops before the export, with nothing applied", async () => {
    for (const answer of ["", "y", "YES", "no", undefined]) {
      const { ctx, code } = withMigration([answer]);
      expect(await runApply([code], ctx)).toBe(3);
      expect(ctx.log).not.toContain("apply");
      expect([...ctx.bucket.objects.keys()].filter((key) => key.startsWith("state/"))).toEqual([]);
      expect(ctx.bucket.objects.size).toBe(0);
    }
  });

  test("a plan that does not touch a database asks nothing about migrations", async () => {
    const plan = stackPlan([
      node("Files", "create", { type: "Cloudflare.R2.Bucket", props: { name: "files" } }),
    ]);
    const asked = [];
    const ctx = makeApplyContext({
      plans: [plan, stackPlan([NOOP])],
      ctx: {
        migrations: async () => [{ name: "0007.sql", sql: SQL }],
        ask: async (question) => {
          asked.push(question);
          return "prod";
        },
      },
    });
    expect(await runApply([codeFor(plan)], ctx)).toBe(0);
    expect(asked).toHaveLength(1);
  });

  test("migrations with nothing destructive add no question", async () => {
    const { ctx, asked, code } = withMigration(["prod"], {
      migrations: async () => [{ name: "a.sql", sql: "ALTER TABLE t ADD COLUMN x TEXT;" }],
    });
    expect(await runApply([code], ctx)).toBe(0);
    expect(asked).toHaveLength(1);
  });
});
