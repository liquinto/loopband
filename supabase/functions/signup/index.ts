// Creates an account without a confirmation e-mail: Supabase's free mail service only
// writes to the project's own team. It has to be open to people who have no account yet,
// so it limits how many accounts can be made in an hour.
import { createClient } from "jsr:@supabase/supabase-js@2";

const PER_HOUR = 20;
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return answer(405, { error: "Use POST." });
  const data = await req.json().catch(() => null);
  const name = typeof data?.name === "string" ? data.name.trim().slice(0, 40) : "";
  const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
  const password = data?.password;
  if (!name) return answer(400, { error: "Enter a name." });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return answer(400, { error: "Enter your e-mail address." });
  if (typeof password !== "string" || password.length < 8 || password.length > 72) {
    return answer(400, { error: "Choose a password of 8 to 72 characters." });
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: recent, error: failed } = await admin.auth.admin.listUsers({ page: 1, perPage: PER_HOUR });
  if (failed) return answer(502, { error: "Creating an account doesn't work right now. Try again later." });
  const hourAgo = Date.now() - 3600e3;
  if (recent.users.filter((u) => Date.parse(u.created_at) > hourAgo).length >= PER_HOUR) {
    return answer(429, { error: "Too many new accounts at the moment. Try again in an hour." });
  }
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
  if (error) {
    const taken = error.code === "email_exists";
    return answer(taken ? 409 : 400, { error: taken ? "There is already an account with this e-mail address. Log in instead." : error.message });
  }
  return answer(200, { ok: true });
});
