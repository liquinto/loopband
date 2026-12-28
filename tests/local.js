// A stand-in for Supabase on this computer, for trying things out without touching the real
// one: PostgREST with the real migration, and just enough of the sign-in service.
//   PGURL=postgres://... POSTGREST=/path/to/postgrest node tests/local.js
import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { extname, join } from "node:path";

const SECRET = "only-for-tests-only-for-tests-only-for-tests", REST = 8097;
export const PORT = 8098;
const b64 = v => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };

export async function start(pgurl, postgrest) {
  const child = spawn(postgrest, [], { stdio: "ignore", env: { PGRST_DB_URI: pgurl, PGRST_DB_SCHEMAS: "public", PGRST_DB_ANON_ROLE: "anon", PGRST_JWT_SECRET: SECRET, PGRST_SERVER_PORT: String(REST) } });
  const users = new Map();
  const session = u => {
    const now = Math.floor(Date.now() / 1000), head = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, role: "authenticated", email: u.email, exp: now + 3600, iat: now })}`;
    return { access_token: `${head}.${createHmac("sha256", SECRET).update(head).digest("base64url")}`, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: u.id, user: { id: u.id, email: u.email, aud: "authenticated", app_metadata: {}, user_metadata: {} } };
  };
  const server = createServer(async (req, res) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization", "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
    const send = (status, body, type = "application/json") => { res.writeHead(status, { ...cors, "Content-Type": type }); res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
    if (req.method === "OPTIONS") return send(200, {});
    const url = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks), json = () => JSON.parse(body.toString() || "{}");
    if (url.pathname.startsWith("/rest/v1/")) {
      const headers = { ...req.headers };
      delete headers.host;
      if (!headers.authorization?.includes(".")) delete headers.authorization;
      const up = request({ port: REST, method: req.method, path: req.url.slice(8), headers }, r => { res.writeHead(r.statusCode, { ...r.headers, ...cors }); r.pipe(res); });
      up.on("error", () => send(502, {}));
      return up.end(body);
    }
    if (url.pathname === "/functions/v1/signup") {
      const { name, email, password } = json();
      if ([...users.values()].some(u => u.email === email)) return send(409, { error: "There is already an account with this e-mail address. Log in instead." });
      const id = randomUUID();
      const psql = spawn("psql", [pgurl, "-v", "ON_ERROR_STOP=1", "-v", `id=${id}`, "-v", `email=${email}`, "-v", `meta=${JSON.stringify({ name })}`], { stdio: ["pipe", "ignore", "inherit"] });
      psql.stdin.end("insert into auth.users (id, email, raw_user_meta_data) values (:'id', :'email', :'meta');");
      await new Promise(r => psql.on("close", r));
      users.set(id, { id, email, password });
      return send(200, { ok: true });
    }
    if (url.pathname === "/functions/v1/reset") {  // like supabase/functions/reset
      const { email, code, password } = json();
      const psql = spawn("psql", [pgurl, "-qtA", "-v", `email=${email}`, "-v", `code=${code}`], { stdio: ["pipe", "pipe", "inherit"] });
      psql.stdin.end("select public.recovery_owner(:'email', :'code') as who \\gset\nselect public.finish_recovery(nullif(:'who', '')::uuid);\n\\echo :who\n");
      let who = "";
      for await (const part of psql.stdout) who += part;
      const user = users.get(who.trim());
      if (!user) return send(400, { error: "That e-mail address and recovery code don't match." });
      user.password = password;
      return send(200, { ok: true });
    }
    if (url.pathname === "/auth/v1/token") {
      const b = json(), u = b.refresh_token ? users.get(b.refresh_token) : [...users.values()].find(v => v.email === b.email && v.password === b.password);
      return u ? send(200, session(u)) : send(400, { code: "invalid_credentials", error_code: "invalid_credentials", msg: "Invalid login credentials" });
    }
    if (url.pathname.startsWith("/auth/v1/")) return send(200, {});
    try { const path = url.pathname === "/" ? "/index.html" : url.pathname; send(200, await readFile(join(import.meta.dirname, "../docs", path)), TYPES[extname(path)]); }
    catch { send(404, {}); }
  });
  await new Promise(r => server.listen(PORT, r));
  await new Promise(r => setTimeout(r, 1500));
  return () => { child.kill(); server.close(); };
}
if (process.argv[1] === import.meta.filename) { await start(process.env.PGURL, process.env.POSTGREST); console.log(`http://localhost:${PORT}`); }
