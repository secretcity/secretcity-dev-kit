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

/** Why this statement is flagged, or `undefined`. */
export function flagStatement(statement) {
  const text = withoutQuoted(statement);
  if (/^\s*DROP\s+TABLE\b/i.test(text)) return "drops a table";
  if (/^\s*ALTER\s+TABLE\b[\s\S]*?\bDROP\s+(?:COLUMN\b|[^\s]+)/i.test(text))
    return "drops a column";
  if (/^\s*ALTER\s+TABLE\b[\s\S]*?\bRENAME\b/i.test(text)) return "renames a table or column";
  if (/^\s*DELETE\b/i.test(text) && !/\bWHERE\b/i.test(text))
    return "deletes every row (DELETE with no WHERE)";
  if (/^\s*UPDATE\b/i.test(text) && !/\bWHERE\b/i.test(text))
    return "changes every row (UPDATE with no WHERE)";
  return undefined;
}

/** Every flagged statement of one migration file: `[{ statement, reason }]`. */
export function flaggedStatements(sql) {
  const found = [];
  for (const statement of splitStatements(sql)) {
    const reason = flagStatement(statement);
    if (reason) found.push({ statement: statement.replace(/\s+/g, " ").slice(0, 120), reason });
  }
  return found;
}
