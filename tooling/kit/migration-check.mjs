// Finds the statements of a D1 migration that drop, rename or mass-change data, so `infra:apply`
// can show them and ask before the plan applies them. A lookup, not a SQL parser: it errs towards
// flagging.
//
//   1. Every SQL comment (`-- to end of line`, and `/* ... */`) becomes one space, so a keyword
//      cannot hide in a comment and a comment cannot supply a keyword (`-- WHERE`). Text inside
//      single-quoted, double-quoted, backtick and bracket-quoted names and strings is left as it is.
//   2. The text is split into statements on `;` outside strings and comments.
//   3. A statement is flagged when it is DROP TABLE, DROP COLUMN, ALTER TABLE ... RENAME, DELETE
//      with no WHERE in that same statement, or UPDATE with no WHERE in that same statement.
//
// A comment replaced by a space also separates tokens: `DRO/**/P` becomes `DRO P`, which is not
// DROP. An unterminated comment or string runs to the end of the file.

/** Replaces comments with one space and splits on `;` outside strings. Returns the statement texts. */
export function splitStatements(sql) {
  const statements = [];
  let current = "";
  let index = 0;
  const text = String(sql);
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "-" && next === "-") {
      const end = text.indexOf("\n", index);
      current += " ";
      index = end === -1 ? text.length : end + 1;
    } else if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      current += " ";
      index = end === -1 ? text.length : end + 2;
    } else if (char === "'" || char === '"' || char === "`" || char === "[") {
      const close = char === "[" ? "]" : char;
      let end = index + 1;
      while (end < text.length) {
        if (text[end] === close) {
          // A doubled quote is an escaped quote inside the string (not for [ ]).
          if (close !== "]" && text[end + 1] === close) end += 2;
          else break;
        } else {
          end += 1;
        }
      }
      current += text.slice(index, Math.min(end + 1, text.length));
      index = end + 1;
    } else if (char === ";") {
      statements.push(current);
      current = "";
      index += 1;
    } else {
      current += char;
      index += 1;
    }
  }
  statements.push(current);
  return statements.map((statement) => statement.trim()).filter((statement) => statement !== "");
}

/** The statement with every quoted string and name blanked, so a keyword inside one is not matched. */
function withoutQuoted(statement) {
  return statement
    .replace(/'(?:[^']|'')*'?/g, "''")
    .replace(/"(?:[^"]|"")*"?/g, '""')
    .replace(/`(?:[^`]|``)*`?/g, "``")
    .replace(/\[[^\]]*\]?/g, "[]");
}

/** True when `text` (quotes already blanked) has a WHERE at the parenthesis depth of `from`, after `from`. */
function hasWhereAtDepth(text, from) {
  let depth = 0;
  for (let index = 0; index < from; index += 1) {
    if (text[index] === "(") depth += 1;
    else if (text[index] === ")") depth -= 1;
  }
  const base = depth;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (
      depth === base &&
      /^WHERE\b/i.test(text.slice(index, index + 6)) &&
      !/\w/.test(text[index - 1] ?? " ")
    ) {
      return true;
    }
  }
  return false;
}

// `DELETE FROM`, and `UPDATE <table> [AS x] SET` (so `ON UPDATE CASCADE` and `DO UPDATE SET` are not).
const DELETE_FROM = /\bDELETE\s+FROM\b/gi;
const UPDATE_SET =
  /\bUPDATE\s+(?:OR\s+(?:ROLLBACK|ABORT|REPLACE|FAIL|IGNORE)\s+)?(?!SET\b)[^\s;()]+(?:\s+(?:AS\s+)?(?!SET\b)[A-Za-z_]\w*)?\s+SET\b/gi;

/** Why this statement is flagged, or `undefined`. */
export function flagStatement(statement) {
  const text = withoutQuoted(statement);
  if (/^\s*DROP\s+TABLE\b/i.test(text)) return "drops a table";
  if (/^\s*DROP\s+INDEX\b/i.test(text)) return "drops an index";
  if (/^\s*DROP\s+VIEW\b/i.test(text)) return "drops a view";
  if (/^\s*DROP\s+TRIGGER\b/i.test(text)) return "drops a trigger";
  if (/^\s*ALTER\s+TABLE\b[\s\S]*?\bDROP\s+(?:COLUMN\b|[^\s]+)/i.test(text))
    return "drops a column";
  if (/^\s*ALTER\s+TABLE\b[\s\S]*?\bRENAME\b/i.test(text)) return "renames a table or column";
  if (/\bINSERT\s+OR\s+REPLACE\b/i.test(text) || /\bREPLACE\s+INTO\b/i.test(text)) {
    return "replaces existing rows (REPLACE INTO or INSERT OR REPLACE)";
  }
  for (const match of text.matchAll(DELETE_FROM)) {
    if (!hasWhereAtDepth(text, match.index)) return "deletes every row (DELETE with no WHERE)";
  }
  for (const match of text.matchAll(UPDATE_SET)) {
    if (!hasWhereAtDepth(text, match.index)) return "changes every row (UPDATE with no WHERE)";
  }
  return undefined;
}

/**
 * The statements to judge: a `CREATE TRIGGER ... BEGIN ... END` is split at its semicolons by
 * `splitStatements`, so its parts are put back as the statements inside it, each judged alone, and
 * the trigger's own `END` is dropped.
 */
function unitsToJudge(statements) {
  const units = [];
  let inTrigger = false;
  for (const statement of statements) {
    const text = withoutQuoted(statement);
    if (inTrigger) {
      if (/^\s*END\s*$/i.test(text)) inTrigger = false;
      else units.push(statement);
      continue;
    }
    if (/^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(text)) {
      const begin = /\bBEGIN\b/i.exec(text);
      if (begin) {
        inTrigger = true;
        const body = statement.slice(begin.index + 5).trim();
        if (body !== "") units.push(body);
      }
      continue;
    }
    units.push(statement);
  }
  return units;
}

/** Every flagged statement of one migration file: `[{ statement, reason }]`. */
export function flaggedStatements(sql) {
  const found = [];
  for (const statement of unitsToJudge(splitStatements(sql))) {
    const reason = flagStatement(statement);
    if (reason) found.push({ statement: statement.replace(/\s+/g, " ").slice(0, 120), reason });
  }
  return found;
}
