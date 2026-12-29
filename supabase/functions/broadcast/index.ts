// Duty Desk Edge Function: staff broadcasts + a personal test push.
// Deploy name: broadcast
// verify_jwt: true
// Secrets required (same as super-action): VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY
// Also uses SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (provided by the platform).
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import webpush from "npm:web-push@3.6.7";

const SITE_ORIGIN = "https://p2-dutodesk.vercel.app";
const LOCAL_ORIGINS = new Set([
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
]);
const CATEGORIES = new Set(["Staff meeting", "Allowance", "General"]);
const TITLE_MAX = 80;
const BODY_MAX = 500;
const BROADCASTS_PER_HOUR = 8;
const TESTS_PER_HOUR = 6;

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

function clip(s: unknown, max: number) {
  return String(s || "").trim().slice(0, max);
}

async function sendToSubs(
  admin: ReturnType<typeof createClient>,
  subs: { endpoint: string; p256dh: string; auth_key: string }[],
  payload: string,
) {
  webpush.setVapidDetails(
    Deno.env.get("VAPID_SUBJECT")!,
    Deno.env.get("VAPID_PUBLIC_KEY")!,
    Deno.env.get("VAPID_PRIVATE_KEY")!,
  );
  let sent = 0;
  const dead: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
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
  return { sent, removed: dead.length };
}

async function staffProfile(admin: ReturnType<typeof createClient>, userId: string) {
  const res = await admin.from("staff_profiles").select("id, username, full_name, role").eq("id", userId).maybeSingle();
  return res.data;
}

async function handleTest(req: Request, admin: ReturnType<typeof createClient>, userId: string) {
  const staff = await staffProfile(admin, userId);
  if (!staff) return reply(req, { error: "Only staff can send a test alert." }, 403);

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await admin
    .from("push_test_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .gte("created_at", since);
  if (!recent.error && (recent.count || 0) >= TESTS_PER_HOUR) {
    return reply(req, { error: "Too many test alerts in the last hour. Try again later." }, 429);
  }

  const subs = await admin.from("push_subscriptions").select("endpoint, p256dh, auth_key").eq("user_id", userId);
  if (!subs.data || !subs.data.length) {
    return reply(req, { error: "This account has no phone registered for alerts yet. Tap Enable alerts first.", sent: 0 }, 400);
  }

  const payload = JSON.stringify({
    title: "Duty Desk · Test alert",
    body: "Phone alerts are working on this device.",
    tag: "duty-desk-test",
    url: "/#/news",
    kind: "test",
  });
  const result = await sendToSubs(admin, subs.data, payload);
  const logged = await admin.from("push_test_log").insert({ user_id: userId });
  if (logged.error) console.error("could not write the test log:", logged.error.message);
  return reply(req, { ok: true, ...result });
}

async function handleBroadcast(
  req: Request,
  admin: ReturnType<typeof createClient>,
  userClient: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>,
) {
  const staff = await staffProfile(admin, userId);
  if (!staff || !(staff.role === "admin" || staff.role === "superadmin")) {
    return reply(req, { error: "Only the duty office (admins) can send a staff broadcast." }, 403);
  }

  const title = clip(body.title, TITLE_MAX);
  const message = clip(body.body, BODY_MAX);
  let category = clip(body.category, 32) || "General";
  if (!CATEGORIES.has(category)) category = "General";
  if (!title) return reply(req, { error: "Write a short title." }, 400);
  if (!message) return reply(req, { error: "Write the message." }, 400);

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const recent = await admin
    .from("broadcasts")
    .select("id", { count: "exact", head: true })
    .eq("sender_id", userId)
    .gte("created_at", since);
  if (recent.error) {
    const missing = String(recent.error.message || "").toLowerCase();
    if (missing.includes("broadcasts") || missing.includes("schema cache") || recent.error.code === "42P01") {
      return reply(req, { error: "Staff broadcasts are not on the school server yet." }, 503);
    }
  } else if ((recent.count || 0) >= BROADCASTS_PER_HOUR) {
    return reply(req, { error: "Too many broadcasts in the last hour. Try again later." }, 429);
  }

  const inserted = await userClient
    .from("broadcasts")
    .insert({ title, body: message, category })
    .select("id, title, body, category, sender_name, created_at")
    .single();
  if (inserted.error || !inserted.data) {
    const msg = String((inserted.error && inserted.error.message) || "").toLowerCase();
    if (msg.includes("broadcasts") || msg.includes("schema cache") || (inserted.error && inserted.error.code === "42P01")) {
      return reply(req, { error: "Staff broadcasts are not on the school server yet." }, 503);
    }
    if (msg.includes("row-level security") || msg.includes("permission")) {
      return reply(req, { error: "Only the duty office (admins) can send a staff broadcast." }, 403);
    }
    console.error("broadcast insert failed:", inserted.error && inserted.error.message);
    return reply(req, { error: "Could not save the broadcast. Try again." }, 500);
  }

  const row = inserted.data;
  const profs = await admin.from("staff_profiles").select("id");
  if (profs.error) console.error("could not load staff for broadcast:", profs.error.message);
  const staffIds = (profs.data || []).map((p) => p.id);
  const subs = await admin.from("push_subscriptions").select("endpoint, p256dh, auth_key").in("user_id", staffIds);
  let fanout = { sent: 0, removed: 0 };
  if (subs.data && subs.data.length) {
    const payload = JSON.stringify({
      title: "Duty Desk · " + (row.category || "General"),
      body: String(row.title).slice(0, 80),
      tag: "broadcast-" + row.id,
      url: "/#/news",
      kind: "broadcast",
    });
    fanout = await sendToSubs(admin, subs.data, payload);
  }
  return reply(req, { ok: true, broadcast: row, ...fanout });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const admin = createClient(url, service, { auth: { persistSession: false } });

    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
    if (!jwt || jwt.length > 4096) return reply(req, { error: "not signed in" }, 401);
    const who = await admin.auth.getUser(jwt);
    if (!who.data || !who.data.user) return reply(req, { error: "not signed in" }, 401);

    const userClient = createClient(url, anon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: "Bearer " + jwt } },
    });

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(req, { error: "Invalid request." }, 400);
    if (body.action === "test") return await handleTest(req, admin, who.data.user.id);
    if (body.action === "send" || body.title || body.body) {
      return await handleBroadcast(req, admin, userClient, who.data.user.id, body as Record<string, unknown>);
    }
    return reply(req, { error: "Unknown action." }, 400);
  } catch (err) {
    console.error(err);
    return reply(req, { error: "Something went wrong. Try again." }, 500);
  }
});
