// Duty Desk Edge Function: next-lesson reminders and extra-lesson alerts.
// Deploy name: desk-alerts
// verify_jwt: false  (cron uses CRON_SECRET; extra-lesson calls still send a staff JWT)
// Secrets: VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET
// Also uses SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.121.0";
import webpush from "npm:web-push@3.6.7";

const SITE_ORIGIN = "https://p2-dutodesk.vercel.app";
const LOCAL_ORIGINS = new Set([
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:4177",
  "http://127.0.0.1:4177",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REMIND_MINUTES = 10;
const PERIODS: Record<string, { label: string; startMin: number; start: string }> = {
  p1: { label: "Period 1", startMin: 8 * 60, start: "8:00" },
  p2: { label: "Period 2", startMin: 9 * 60 + 20, start: "9:20" },
  p3: { label: "Period 3", startMin: 11 * 60 + 10, start: "11:10" },
  p4: { label: "Period 4", startMin: 14 * 60, start: "2:00" },
  p5: { label: "Period 5", startMin: 15 * 60 + 20, start: "3:20" },
  night: { label: "Night prep", startMin: 19 * 60, start: "7:00 PM" },
  winter: { label: "Winter prep", startMin: 21 * 60, start: "9:00 PM" },
};

type Staff = {
  id: string;
  username: string;
  full_name: string;
  role: string;
  title: string | null;
  teacher_code: string | null;
  is_dos: boolean | null;
  lesson_reminders: boolean | null;
};

function corsHeaders(req: Request) {
  const origin = req.headers.get("Origin") || "";
  const allow = origin === SITE_ORIGIN || LOCAL_ORIGINS.has(origin) ? origin : SITE_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const reply = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), "Content-Type": "application/json" } });

const norm = (s: unknown) => String(s || "").trim().toLowerCase();
const slugName = (name: unknown) =>
  String(name || "").toLowerCase().replace(/[^a-z\s]/g, "").trim().replace(/\s+/g, ".");
const sameName = (a: unknown, b: unknown) => {
  const x = norm(a), y = norm(b);
  return x.length > 0 && y.length > 0 && (x === y || x.includes(y) || y.includes(x));
};

function isDos(p: Staff) {
  return !!(p.is_dos || norm(p.username) === "mukasa.james" || String(p.title || "").trim().toUpperCase() === "DOS");
}

function onDuty(p: Staff, names: string[]) {
  return names.some((n) => {
    if (sameName(p.full_name, n) || slugName(n) === norm(p.username)) return true;
    if (norm(p.username) === "kenneth" && /katende kenneth/i.test(n)) return true;
    if ((norm(p.username) === "arch" || norm(p.username) === "akampwera.arc") && /akampwera arc/i.test(n)) return true;
    return false;
  });
}

function kampalaNow() {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Kampala",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date()).map((p) => [p.type, p.value]));
  const iso = `${parts.year}-${parts.month}-${parts.day}`;
  const dayMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    iso,
    day: dayMap[parts.weekday] || 1,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

async function sendToSubs(
  admin: ReturnType<typeof createClient>,
  subs: { endpoint: string; p256dh: string; auth_key: string }[],
  payload: string,
) {
  if (!subs.length) return { sent: 0, removed: 0 };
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

async function writeNotice(
  admin: ReturnType<typeof createClient>,
  userId: string,
  kind: "lesson" | "extra",
  title: string,
  body: string,
  url: string,
  dedupe: string,
) {
  const row = await admin.from("staff_notices").upsert({
    user_id: userId,
    kind,
    title: title.slice(0, 80),
    body: body.slice(0, 400),
    url,
    dedupe_key: dedupe.slice(0, 160),
  }, { onConflict: "user_id,dedupe_key" });
  if (row.error) console.error("notice write failed", row.error.message);
}

async function staffList(admin: ReturnType<typeof createClient>) {
  const res = await admin.from("staff_profiles").select("id, username, full_name, role, title, teacher_code, is_dos, lesson_reminders");
  return (res.data || []) as Staff[];
}

async function handleExtraLesson(
  req: Request,
  admin: ReturnType<typeof createClient>,
  userId: string,
  body: Record<string, unknown>,
) {
  const extraId = String(body.extra_lesson_id || "");
  if (!UUID_RE.test(extraId)) return reply(req, { error: "extra_lesson_id missing" }, 400);

  const caller = await admin.from("staff_profiles").select("id, role").eq("id", userId).maybeSingle();
  if (!caller.data || !caller.data.role) return reply(req, { error: "Only staff can send extra-lesson alerts." }, 403);

  const found = await admin.from("extra_lessons").select("*").eq("id", extraId).maybeSingle();
  const row = found.data;
  if (!row) return reply(req, { skipped: "extra lesson not found" }, 404);
  if (row.teacher_id !== userId && caller.data.role !== "admin" && caller.data.role !== "superadmin") {
    return reply(req, { error: "You can only alert for your own extra lesson." }, 403);
  }

  const today = kampalaNow().iso;
  const weeks = await admin.from("weeks").select("start_date, end_date, day_names, night_names");
  const week = (weeks.data || []).find((w) => w.start_date <= today && today <= w.end_date);
  const names = week ? [...(week.day_names || []), ...(week.night_names || [])] : [];
  const staff = await staffList(admin);
  const seen = new Set<string>();
  const recipients: Staff[] = [];
  staff.forEach((p) => {
    if (isDos(p) && !seen.has(p.id)) {
      seen.add(p.id);
      recipients.push(p);
    }
  });
  staff.forEach((p) => {
    if (onDuty(p, names) && !seen.has(p.id)) {
      seen.add(p.id);
      recipients.push(p);
    }
  });

  const title = "Extra lesson logged";
  const text = `${row.teacher_name} taught an extra lesson: ${row.class_name} · ${row.period} · ${row.time_taught} · ${row.lesson_date}`;
  for (const person of recipients) {
    await writeNotice(admin, person.id, "extra", title, text, "/#/timetable", "extra-" + extraId);
  }

  const ids = recipients.map((p) => p.id);
  const subs = ids.length
    ? await admin.from("push_subscriptions").select("endpoint, p256dh, auth_key, user_id").in("user_id", ids)
    : { data: [] as { endpoint: string; p256dh: string; auth_key: string }[] };
  const payload = JSON.stringify({
    title: "Duty Desk · Extra lesson",
    body: text.slice(0, 160),
    tag: "extra-" + extraId,
    url: "/#/timetable",
    kind: "extra",
  });
  const fanout = await sendToSubs(admin, (subs.data || []) as { endpoint: string; p256dh: string; auth_key: string }[], payload);
  return reply(req, {
    ok: true,
    recipients: recipients.map((p) => ({ id: p.id, username: p.username, name: p.full_name })),
    ...fanout,
  });
}

async function handleLessonReminders(req: Request, admin: ReturnType<typeof createClient>) {
  const now = kampalaNow();
  const staff = (await staffList(admin)).filter((p) => p.teacher_code && p.lesson_reminders !== false);
  if (!staff.length) return reply(req, { ok: true, sent: 0, reminded: 0 });

  const tables = await admin.from("timetables").select("id, kind").in("kind", ["olevel", "alevel"]);
  const ids = (tables.data || []).map((t) => t.id);
  if (!ids.length) return reply(req, { ok: true, sent: 0, reminded: 0 });
  const slots = await admin
    .from("timetable_slots")
    .select("id, timetable_id, day, class_code, period, subject, teacher_code, subject_2, teacher_code_2")
    .in("timetable_id", ids)
    .eq("day", now.day);

  let reminded = 0;
  let sent = 0;
  for (const teacher of staff) {
    const code = String(teacher.teacher_code || "").toUpperCase();
    const mine = (slots.data || []).filter((s) =>
      String(s.teacher_code || "").toUpperCase() === code || String(s.teacher_code_2 || "").toUpperCase() === code
    );
    for (const slot of mine) {
      const period = PERIODS[slot.period];
      if (!period) continue;
      const until = period.startMin - now.minutes;
      if (!(until > 0 && until <= REMIND_MINUTES)) continue;
      const once = await admin.from("lesson_reminder_sent").insert({
        teacher_id: teacher.id,
        slot_id: slot.id,
        lesson_date: now.iso,
      });
      if (once.error) continue;
      const useSecond = String(slot.teacher_code_2 || "").toUpperCase() === code && String(slot.teacher_code || "").toUpperCase() !== code;
      const subject = (useSecond ? slot.subject_2 : slot.subject) || "Lesson";
      const title = "Lesson in " + until + " min";
      const body = `${subject} · ${slot.class_code} · ${period.label} · ${period.start}`;
      await writeNotice(admin, teacher.id, "lesson", title, body, "/#/timetable", `lesson-${slot.id}-${now.iso}`);
      const subs = await admin.from("push_subscriptions").select("endpoint, p256dh, auth_key").eq("user_id", teacher.id);
      const payload = JSON.stringify({
        title: "Duty Desk · Next lesson",
        body,
        tag: "lesson-" + slot.id + "-" + now.iso,
        url: "/#/timetable",
        kind: "lesson",
      });
      const fanout = await sendToSubs(admin, subs.data || [], payload);
      reminded++;
      sent += fanout.sent;
    }
  }
  return reply(req, { ok: true, reminded, sent });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req) });
  if (req.method !== "POST") return reply(req, { error: "Use POST." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(url, service, { auth: { persistSession: false } });
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(req, { error: "Invalid request." }, 400);

    if (body.action === "lesson_reminders") {
      const secret = Deno.env.get("CRON_SECRET") || "";
      const got = req.headers.get("x-cron-secret") || "";
      if (!secret || got !== secret) return reply(req, { error: "Cron secret missing or wrong." }, 401);
      return await handleLessonReminders(req, admin);
    }

    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer /i, "");
    if (!jwt || jwt.length > 4096) return reply(req, { error: "not signed in" }, 401);
    const who = await admin.auth.getUser(jwt);
    if (!who.data || !who.data.user) return reply(req, { error: "not signed in" }, 401);

    if (body.action === "extra_lesson") {
      return await handleExtraLesson(req, admin, who.data.user.id, body as Record<string, unknown>);
    }
    return reply(req, { error: "Unknown action." }, 400);
  } catch (err) {
    console.error(err);
    return reply(req, { error: "Something went wrong. Try again." }, 500);
  }
});
