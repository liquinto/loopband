// Sets a new password for someone who has their recovery code. It has to be open to people
// who can't log in. A code is 64 random bits and works once.
import { createClient } from "jsr:@supabase/supabase-js@2";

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
  const { email, code, password } = data ?? {};
  if (typeof email !== "string" || typeof code !== "string" || email.length > 254 || code.length > 40) {
    return answer(400, { error: "Enter your e-mail address and recovery code." });
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 72) {
    return answer(400, { error: "Choose a password of 8 to 72 characters." });
  }

  const broken = () => answer(502, { error: "Setting a new password doesn't work right now. Try again later." });
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: owner, error: failed } = await admin.rpc("recovery_owner", { address: email, code });
  if (failed) return broken();
  if (!owner) return answer(400, { error: "That e-mail address and recovery code don't match." });
  const { error } = await admin.auth.admin.updateUserById(owner, { password });
  if (error) return error.status && error.status < 500 ? answer(400, { error: error.message }) : broken();
  // The password is changed now. This uses up the code and logs out every device.
  const { error: unfinished } = await admin.rpc("finish_recovery", { who: owner });
  if (unfinished) console.error(unfinished);
  return answer(200, { ok: true });
});
