// Supabase Edge Function (the one called "super-action")
// It does two jobs for StaffDesk:
//   1. sends a phone alert to the shift team when a Duty log message is posted
//   2. lets the duty office (admins) reset a staff member's forgotten password
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import webpush from "npm:web-push@3.6.7";

const SHOW_PREVIEW = false;
const DEVELOPER_GETS_ALL = false;
const DEVELOPER_USERNAME = "kenneth";
const RESETS_PER_HOUR = 15;
const SITE_ORIGIN = "https://p2-dutodesk.vercel.app";
const LOCAL_ORIGINS = new Set([
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
]);
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,62}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const allow = origin === SITE_ORIGIN || LOCAL_ORIGINS.has(origin) ? origin : SITE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const reply = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), "Content-Type": "application/json" } });

const norm = (s: unknown) => String(s || "").trim().toLowerCase();
const sameName = (a: unknown, b: unknown) => {
  const x = norm(a), y = norm(b);
  return x.length > 0 && y.length > 0 && (x === y || x.includes(y) || y.includes(x));
};

function canReset(caller: { id: string; role: string }, target: { id: string; role: string }) {
  const isAdmin = caller.role === "admin" || caller.role === "superadmin";
  if (!isAdmin) return { ok: false, status: 403, error: "Only the duty office (admins) can reset passwords." };
  if (caller.id === target.id) return { ok: false, status: 400, error: "Use Change password in the menu to change your own password." };
  const targetIsAdmin = target.role === "admin" || target.role === "superadmin";
  if (targetIsAdmin && caller.role !== "superadmin") return { ok: false, status: 403, error: "Only the developer can reset an admin's password." };
  return { ok: true };
}

const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
function randomIndex(n: number) {
  const limit = 256 - (256 % n);
  const b = new Uint8Array(1);
  for (;;) {
    crypto.getRandomValues(b);
    if (b[0] < limit) return b[0] % n;
  }
}
function makeTempPassword() {
  for (;;) {
    let s = "";
    for (let i = 0; i < 10; i++) s += TEMP_ALPHABET[randomIndex(TEMP_ALPHABET.length)];
    if (/[A-Z]/.test(s) && /[a-z]/.test(s) && /[2-9]/.test(s)) return s.slice(0, 5) + "-" + s.slice(5);
  }
}

async function handleReset(req: Request, admin: ReturnType<typeof createClient>, user: { id: string }, body: Record<string, unknown>) {
  const username = norm(body.username);
  if (!USERNAME_RE.test(username)) return reply(req, { error: "Choose a staff member." }, 400);

  const callerRes = await admin.from("staff_profiles").select("id, username, role").eq("id", user.id).maybeSingle();
  const caller = callerRes.data;
  if (!caller || !(caller.role === "admin" || caller.role === "superadmin")) {
    return reply(req, { error: "Only the duty office (admins) can reset passwords." }, 403);
  }
  const targetRes = await admin.from("staff_profiles").select("id, username, full_name, role").eq("username", username).maybeSingle();
  const target = targetRes.data;
  if (!target) return reply(req, { error: "No staff member has that username." }, 404);

  const verdict = canReset(caller, target);
  if (!verdict.ok) return reply(req, { error: verdict.error }, verdict.status);

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await admin.from("password_resets").select("id", { count: "exact", head: true }).eq("by_id", caller.id).gte("created_at", since);
  if (!recent.error && (recent.count || 0) >= RESETS_PER_HOUR) {
    return reply(req, { error: "Too many resets in the last hour. Try again later." }, 429);
  }

  const temp = makeTempPassword();
  const upd = await admin.auth.admin.updateUserById(target.id, {
    password: temp,
    user_metadata: { must_change_password: true },
  });
  if (upd.error) {
    console.error("password reset failed:", upd.error.message);
    return reply(req, { error: "Could not reset the password. Try again." }, 500);
  }

  const rv = await admin.rpc("revoke_user_sessions", { p_user: target.id });
  if (rv.error) console.error("could not end old sessions:", rv.error.message);
  try {
    if (admin.auth.admin.passkey && typeof admin.auth.admin.passkey.listPasskeys === "function") {
      const lp = await admin.auth.admin.passkey.listPasskeys({ userId: target.id });
      const raw = lp && lp.data;
      const keys = Array.isArray(raw) ? raw : (raw && raw.passkeys) || [];
      for (const k of keys) await admin.auth.admin.passkey.deletePasskey({ userId: target.id, passkeyId: k.id });
    }
  } catch (e) {
    console.error("could not remove fingerprint sign-ins:", e && (e as Error).message);
  }
  const log = await admin.from("password_resets").insert({
    target_id: target.id, target_username: target.username, by_id: caller.id, by_username: caller.username,
  });
  if (log.error) console.error("could not write the reset record:", log.error.message);

  return reply(req, { temp_password: temp, name: target.full_name });
}

async function handleNotify(req: Request, admin: ReturnType<typeof createClient>, user: { id: string }, body: Record<string, unknown>) {
  const message_id = String(body.message_id || "");
  if (!UUID_RE.test(message_id)) return reply(req, { error: "message_id missing" }, 400);

  const staff = await admin.from("staff_profiles").select("id").eq("id", user.id).maybeSingle();
  if (!staff.data) return reply(req, { error: "Only staff can send message alerts." }, 403);

  const found = await admin.from("duty_chat").select("*").eq("id", message_id).maybeSingle();
  const msg = found.data;
  if (!msg) return reply(req, { skipped: "message not found" });
  if (Date.now() - new Date(msg.created_at).getTime() > 2 * 60 * 1000) return reply(req, { skipped: "message too old" });

  const once = await admin.from("push_sent").insert({ message_id });
  if (once.error) return reply(req, { skipped: "already sent" });

  const wk = await admin.from("weeks").select("day_names, night_names").eq("id", msg.term_id + "::" + msg.week_id).maybeSingle();
  if (!wk.data) return reply(req, { skipped: "week not found" });
  const team = (msg.shift === "night" ? wk.data.night_names : wk.data.day_names) || [];

  const profs = await admin.from("staff_profiles").select("id, username, full_name");
  const recipients = (profs.data || []).filter((p) => {
    if (p.username === msg.author_username) return false;
    if (DEVELOPER_GETS_ALL && p.username === DEVELOPER_USERNAME) return true;
    return team.some((n: string) => sameName(p.full_name, n));
  });
  if (!recipients.length) return reply(req, { sent: 0, note: "nobody to alert" });

  const subs = await admin
    .from("push_subscriptions")
    .select("endpoint, p256dh, auth_key")
    .in("user_id", recipients.map((p) => p.id));
  if (!subs.data || !subs.data.length) return reply(req, { sent: 0, note: "no phones registered yet" });

  webpush.setVapidDetails(
    Deno.env.get("VAPID_SUBJECT")!,
    Deno.env.get("VAPID_PUBLIC_KEY")!,
    Deno.env.get("VAPID_PRIVATE_KEY")!,
  );
  const label = msg.shift === "night" ? "Night" : "Day";
  const payload = JSON.stringify({
    title: "StaffDesk · " + label + " team",
    body: SHOW_PREVIEW
      ? msg.author_name + ": " + String(msg.body).slice(0, 120)
      : "New message in the " + label.toLowerCase() + " team chat",
    tag: "chat-" + msg.term_id + "-" + msg.week_id + "-" + msg.shift,
    url: "/#/log",
  });

  let sent = 0;
  const dead: string[] = [];
  await Promise.all(
    subs.data.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth_key } },
          payload,
          { TTL: 60 * 60 * 12, urgency: "high" },
        );
        sent++;
      } catch (err) {
        const e = err as { statusCode?: number; body?: unknown };
        if (e && (e.statusCode === 404 || e.statusCode === 410)) dead.push(s.endpoint);
        else console.error("push failed", e && e.statusCode, e && e.body);
      }
    }),
  );
  if (dead.length) await admin.from("push_subscriptions").delete().in("endpoint", dead);
  return reply(req, { sent, removed: dead.length });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, experimental: { passkey: true } },
    });

    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
    if (!jwt || jwt.length > 4096) return reply(req, { error: "not signed in" }, 401);
    const who = await admin.auth.getUser(jwt);
    if (!who.data || !who.data.user) return reply(req, { error: "not signed in" }, 401);

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(req, { error: "Invalid request." }, 400);
    if (body.action === "reset_password") return await handleReset(req, admin, who.data.user, body as Record<string, unknown>);
    return await handleNotify(req, admin, who.data.user, body as Record<string, unknown>);
  } catch (err) {
    console.error(err);
    return reply(req, { error: "Something went wrong. Try again." }, 500);
  }
});
