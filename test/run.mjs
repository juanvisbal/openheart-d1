// Runs the endpoint against a real SQLite database (node:sqlite) standing in for D1,
// so the SQL and the request logic are exercised together. `npm test` or `node test/run.mjs`.
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

// --- A minimal stand-in for the D1 binding --------------------------------------
class Statement {
  constructor(db, sql, params = []) {
    Object.assign(this, { db, sql, params });
  }
  bind(...params) {
    return new Statement(this.db, this.sql, params);
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.params) };
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.params) ?? null;
  }
  async run() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { meta: { changes: Number(r.changes) } };
  }
}

class D1 {
  constructor(db) {
    this.db = db;
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  // D1 runs a batch inside one transaction.
  async batch(statements) {
    this.db.exec("BEGIN");
    try {
      const out = [];
      for (const s of statements) out.push(await s.run());
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
}

const db = new DatabaseSync(":memory:");
for (const file of ["0001_hearts.sql", "0002_heart_visitors.sql"]) {
  db.exec(readFileSync(join(root, "migrations", file), "utf8"));
}

// --- Pages' ASSETS binding: the page exists, or it doesn't ----------------------
const PAGES = new Set(["/blog/2026/10/13/hello.html"]);
const ASSETS = {
  async fetch(input) {
    return new Response(PAGES.has(new URL(input).pathname) ? "ok" : "nope", {
      status: PAGES.has(new URL(input).pathname) ? 200 : 404,
    });
  },
};

const { onRequest } = await import(join(root, "functions", "openheart", "[[path]].js"));

const PAGE = "/blog/2026/10/13/hello.html";
const OTHER = "/blog/2026/10/13/other.html";
const MISSING = "/blog/2026/10/13/missing.html";
const VISITOR = "3f1b8c4e-2a6d-4c1b-9a55-0d7e2f9b6c11";

const call = async (method, path, body, ip = "203.0.113.7") => {
  const request = new Request("https://example.com/openheart" + path, {
    method,
    body,
    headers: ip ? { "CF-Connecting-IP": ip } : {},
  });
  const params = { path: path.replace(/^\//, "").split("/") };
  const response = await onRequest({ request, env: { HEARTS: new D1(db), ASSETS }, params });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: response.status, json };
};

let failures = 0;
const check = (name, actual, expected) => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n        expected ${JSON.stringify(expected)}\n        actual   ${JSON.stringify(actual)}`}`);
};

// --- Scenarios -----------------------------------------------------------------
check("GET empty post is {}", (await call("GET", PAGE)).json, {});
check("POST hearts the page", await call("POST", PAGE, "❤️\n" + VISITOR).then((r) => [r.status, r.json]), [200, { "❤️": 1 }]);
check("GET shows the heart", (await call("GET", PAGE)).json, { "❤️": 1 });
check("same network, same day is rate limited", await call("POST", PAGE, "❤️").then((r) => [r.status, r.json]), [429, { "❤️": 1 }]);
check("same browser again is 409", await call("POST", PAGE, "❤️\n" + VISITOR, "198.51.100.9").then((r) => [r.status, r.json]), [409, { "❤️": 1 }]);
check("a different network can heart", await call("POST", PAGE, "❤️", "198.51.100.9").then((r) => [r.status, r.json]), [200, { "❤️": 2 }]);
check("counts are per page", (await call("GET", OTHER)).json, {});
check("unknown page is refused", await call("POST", MISSING, "❤️").then((r) => [r.status, r.json]), [404, { error: "not a heartable page" }]);
check("unsupported emoji is refused", await call("POST", PAGE, "🥨").then((r) => [r.status, r.json]), [400, { error: "unsupported emoji" }]);
check("DELETE without an id is refused", await call("DELETE", PAGE, "").then((r) => [r.status, r.json]), [400, { error: "missing visitor id" }]);
check("DELETE unhearts the visitor", await call("DELETE", PAGE, VISITOR).then((r) => [r.status, r.json]), [200, { "❤️": 1 }]);
check("DELETE twice is 404", await call("DELETE", PAGE, VISITOR).then((r) => [r.status]), [404]);
check("the network may heart again after unhearting", await call("POST", PAGE, "❤️", "203.0.113.7").then((r) => [r.status, r.json]), [200, { "❤️": 2 }]);
check("PUT is not allowed", await call("PUT", PAGE, "").then((r) => [r.status, r.json]), [405, { error: "method not allowed" }]);
check("a missing HEARTS binding is reported", await onRequest({
  request: new Request("https://example.com/openheart" + PAGE),
  env: {},
  params: { path: PAGE.replace(/^\//, "").split("/") },
}).then((r) => r.status), 500);

console.log(failures ? `\n${failures} failing` : "\nall pass");
process.exit(failures ? 1 : 0);
