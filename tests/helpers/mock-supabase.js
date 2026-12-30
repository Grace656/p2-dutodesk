/* In-memory Supabase mock for Playwright. Loaded in place of the CDN client. */
(function () {
  const AUTH_ID = "11111111-1111-4111-8111-111111111111";
  const OTHER_ID = "22222222-2222-4222-8222-222222222222";
  const DOS_ID = "33333333-3333-4333-8333-333333333333";
  const NIGHT_ID = "44444444-4444-4444-8444-444444444444";

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function uuid() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  const WEEKS = [
    { id: "2026-T3::w1", term_id: "2026-T3", week: 1, start_date: "2026-09-14", end_date: "2026-09-20", label: "14th – 20th September 2026",
      day_names: ["Atuhaire Joan", "Tumwine Micheal", "Atukwatse Racheal", "Nareeba Amos", "Keinemukama Price"],
      night_names: ["Natukunda Meles", "Mucunguzi Brian", "Kamuganga Nicholas", "Musinguzi Laurence"] },
    { id: "2026-T3::w6", term_id: "2026-T3", week: 6, start_date: "2026-10-19", end_date: "2026-10-26", label: "19th – 26th October 2026",
      day_names: ["Barigye Denis", "Tumwine Micheal", "Rwamango Alexson", "Gumoshabe Gregory", "Ahabwe Dickson", "Katende Kenneth", "Ashabahebwa Sheila", "Masika Brenda"],
      night_names: ["Mukasa James", "Nakibuule Juliet", "Tumwesigye Robert", "Abimanya James", "Kategaya Isaac"] },
    { id: "2026-T3::w11", term_id: "2026-T3", week: 11, start_date: "2026-11-23", end_date: "2026-11-29", label: "23rd – 29th November 2026",
      day_names: ["Akampwera Arc", "Ahabwe Dickson", "Katende Kenneth", "Turyatunga Elias", "Ayebare Betty", "Tumwesigye Robert"],
      night_names: ["Atuhe Allan", "Masika Brenda", "Musinguzi Laurence", "Mugabe Nicholas"] },
    { id: "2026-T3::w16", term_id: "2026-T3", week: 16, start_date: "2026-12-28", end_date: "2027-01-03", label: "28th December 2026 – 3rd January 2027",
      day_names: ["Mukasa James", "Atuhaire Joan"],
      night_names: ["Nareeba Amos"] }
  ];

  function defaultDb(opts) {
    const empty = !!(opts && opts.empty);
    const avatars = !(opts && opts.noAvatars);
    const staff = [
      { id: AUTH_ID, username: "kenneth", full_name: "Katende Kenneth John", role: "superadmin", title: "Developer · Super Admin", teacher_code: opts && opts.noTeacherCode ? null : "KK", avatar_path: null, is_dos: false, lesson_reminders: true },
      { id: OTHER_ID, username: "joan.atuhaire", full_name: "Atuhaire Joan", role: "teacher", title: "Teacher", teacher_code: "AJ", avatar_path: null, is_dos: false, lesson_reminders: true },
      { id: DOS_ID, username: "mukasa.james", full_name: "Mukasa James", role: "teacher", title: "DOS", teacher_code: null, avatar_path: null, is_dos: true, lesson_reminders: true },
      { id: NIGHT_ID, username: "nareeba.amos", full_name: "Nareeba Amos", role: "teacher", title: "Teacher", teacher_code: null, avatar_path: null, is_dos: false, lesson_reminders: true }
    ];
    if (!avatars) staff.forEach(function (s) { delete s.avatar_path; });
    return {
      staff_profiles: staff,
      terms: empty ? [] : [{ id: "2026-T3", year: 2026, term: 3, label: "Term III, 2026" }],
      weeks: empty ? [] : WEEKS,
      planner: empty ? [] : [{ id: "2026-T3::p1", term_id: "2026-T3", event_date: "2026-09-10", title: "Beginning of Term 3 Administrators meeting", kind: "admin" }],
      broadcasts: empty ? [] : [{ id: "b1", title: "Staff meeting Friday", body: "Meet in the staff room at 4pm.", category: "Staff meeting", sender_name: "Duty office", sender_id: AUTH_ID, created_at: "2026-12-28T10:00:00.000Z" }],
      broadcast_reads: [],
      duty_chat: empty ? [] : [{
        id: "c1111111-1111-4111-8111-111111111111",
        term_id: "2026-T3", week_id: "w1", shift: "day",
        body: "Please check the dining hall after lunch.",
        author_name: "Atuhaire Joan", author_username: "joan.atuhaire",
        created_at: "2026-10-20T09:15:00.000Z",
        attachment_path: null, attachment_name: null, attachment_type: null, attachment_size: null,
        edited_at: null, deleted_at: null, deleted_by: null
      }, {
        id: "c2222222-2222-4222-8222-222222222222",
        term_id: "2026-T3", week_id: "w1", shift: "day",
        body: "Noted. I will walk through after period 5.",
        author_name: "Katende Kenneth John", author_username: "kenneth",
        created_at: "2026-10-20T09:18:00.000Z",
        attachment_path: null, attachment_name: null, attachment_type: null, attachment_size: null,
        edited_at: null, deleted_at: null, deleted_by: null
      }],
      duty_notes: [],
      duty_chat_reads: [],
      duty_chat_hidden: [],
      timetables: empty ? [] : [{
        id: "t-olevel", term_id: "2026-T3", kind: "olevel", title: "O level teaching timetable",
        date_start: null, date_end: null, subtitle: "", note: "", published_at: "2026-09-15T08:00:00.000Z"
      }, {
        id: "t-alevel", term_id: "2026-T3", kind: "alevel", title: "A level teaching timetable",
        date_start: null, date_end: null, subtitle: "", note: "", published_at: "2026-09-15T08:00:00.000Z"
      }],
      timetable_slots: empty ? [] : [
        { id: "slot-kk-p1", timetable_id: "t-olevel", day: 3, class_code: "3S", period: "p1", subject: "MTC", teacher_code: "KK", subject_2: "", teacher_code_2: null, room: "R12", raw_text: "MTC KK" },
        { timetable_id: "t-olevel", day: 3, class_code: "3S", period: "p2", subject: "ENG", teacher_code: "AJ", subject_2: "", teacher_code_2: null, room: "", raw_text: "ENG AJ" },
        { timetable_id: "t-olevel", day: 3, class_code: "3S", period: "p3", subject: "BIO", teacher_code: "KK", subject_2: "", teacher_code_2: null, room: "Lab", raw_text: "BIO KK" },
        { timetable_id: "t-olevel", day: 1, class_code: "3S", period: "p1", subject: "PHY", teacher_code: "AJ", subject_2: "", teacher_code_2: null, room: "", raw_text: "PHY AJ" },
        { timetable_id: "t-olevel", day: 2, class_code: "3S", period: "p4", subject: "CHEM", teacher_code: "KK", subject_2: "", teacher_code_2: null, room: "", raw_text: "CHEM KK" },
        { timetable_id: "t-olevel", day: 4, class_code: "3S", period: "p5", subject: "HIS", teacher_code: "AJ", subject_2: "", teacher_code_2: null, room: "", raw_text: "HIS AJ" },
        { timetable_id: "t-olevel", day: 5, class_code: "3S", period: "p2", subject: "GEO", teacher_code: "KK", subject_2: "", teacher_code_2: null, room: "", raw_text: "GEO KK" },
        { timetable_id: "t-alevel", day: 3, class_code: "5A", period: "p1", subject: "GP", teacher_code: "KK", subject_2: "", teacher_code_2: null, room: "", raw_text: "GP KK" }
      ],
      exam_papers: [],
      exam_paper_supervisors: [],
      push_subscriptions: [],
      extra_lessons: [],
      staff_notices: [],
      lesson_reminder_sent: []
    };
  }

  function matchFilters(row, filters) {
    return filters.every(function (f) {
      const v = row[f.col];
      if (f.op === "eq") return String(v) === String(f.val);
      if (f.op === "in") return (f.val || []).map(String).indexOf(String(v)) !== -1;
      return true;
    });
  }

  function project(row, cols) {
    if (!cols || cols === "*") return clone(row);
    const out = {};
    String(cols).split(",").map(function (c) { return c.trim(); }).filter(Boolean).forEach(function (c) {
      if (Object.prototype.hasOwnProperty.call(row, c)) out[c] = row[c];
    });
    return out;
  }

  function missingColumn(table, cols, db, opts) {
    if (!cols || cols === "*") {
      if (table === "staff_profiles" && opts && opts.noAvatars) return false;
      return false;
    }
    const names = String(cols).split(",").map(function (c) { return c.trim(); });
    if (table === "staff_profiles" && names.indexOf("avatar_path") !== -1 && opts && opts.noAvatars) return true;
    const sample = (db[table] && db[table][0]) || {};
    return names.some(function (n) {
      if (n === "*") return false;
      if (table === "staff_profiles" && n === "avatar_path" && opts && opts.noAvatars) return true;
      return db[table] && db[table].length ? !Object.prototype.hasOwnProperty.call(sample, n) && n !== "avatar_path" : false;
    });
  }

  window.__P2_MOCK = window.__P2_MOCK || {};

  window.supabase = {
    createClient: function () {
      const opts = window.__P2_MOCK_OPTS || {};
      const db = defaultDb(opts);
      window.__P2_MOCK.db = db;
      window.__P2_MOCK.opts = opts;
      let session = opts.loggedOut ? null : {
        user: {
          id: AUTH_ID,
          email: "kenneth@dutodesk.p2.internal",
          user_metadata: {}
        }
      };

      function from(table) {
        const state = { table: table, filters: [], cols: "*", order: [], limit: null, single: false, maybe: false, action: "select", payload: null, wantSelect: false };
        const api = {
          select: function (cols) { state.cols = cols || "*"; if (state.action !== "select") state.wantSelect = true; return api; },
          eq: function (col, val) { state.filters.push({ op: "eq", col: col, val: val }); return api; },
          in: function (col, val) { state.filters.push({ op: "in", col: col, val: val }); return api; },
          order: function (col, o) { state.order.push({ col: col, asc: !(o && o.ascending === false) }); return api; },
          limit: function (n) { state.limit = n; return api; },
          maybeSingle: function () { state.maybe = true; state.single = true; return api; },
          single: function () { state.single = true; return api; },
          insert: function (payload) { state.action = "insert"; state.payload = payload; return api; },
          update: function (payload) { state.action = "update"; state.payload = payload; return api; },
          delete: function () { state.action = "delete"; return api; },
          upsert: function (payload) { state.action = "upsert"; state.payload = payload; return api; },
          then: function (resolve, reject) {
            return Promise.resolve().then(function () {
              if (!db[state.table]) db[state.table] = [];
              if (state.action === "select" && missingColumn(state.table, state.cols, db, opts)) {
                return { data: null, error: { message: "column avatar_path does not exist", code: "42703" } };
              }
              if (state.action === "select") {
                let rows = db[state.table].filter(function (r) { return matchFilters(r, state.filters); });
                state.order.forEach(function (o) {
                  rows.sort(function (a, b) {
                    const av = a[o.col], bv = b[o.col];
                    if (av === bv) return 0;
                    return (av > bv ? 1 : -1) * (o.asc ? 1 : -1);
                  });
                });
                if (state.limit != null) rows = rows.slice(0, state.limit);
                const projected = rows.map(function (r) { return project(r, state.cols); });
                if (state.single) {
                  if (!projected.length) return { data: null, error: state.maybe ? null : { message: "not found" } };
                  return { data: projected[0], error: null };
                }
                return { data: projected, error: null };
              }
              if (state.action === "insert") {
                const items = Array.isArray(state.payload) ? state.payload : [state.payload];
                const saved = items.map(function (item) {
                  const row = Object.assign({ id: item.id || uuid(), created_at: new Date().toISOString() }, item);
                  if (state.table === "duty_chat") {
                    row.author_name = row.author_name || "Katende Kenneth John";
                    row.author_username = row.author_username || "kenneth";
                    row.edited_at = null; row.deleted_at = null; row.deleted_by = null;
                  }
                  if (state.table === "extra_lessons") {
                    const me = db.staff_profiles.find(function (p) { return p.id === AUTH_ID; }) || {};
                    row.teacher_id = AUTH_ID;
                    row.created_by = AUTH_ID;
                    row.teacher_name = me.full_name || "Katende Kenneth John";
                  }
                  db[state.table].push(row);
                  return row;
                });
                const data = state.single ? saved[0] : saved;
                return { data: state.wantSelect || state.single ? data : saved, error: null };
              }
              if (state.action === "update") {
                db[state.table].forEach(function (r) {
                  if (matchFilters(r, state.filters)) Object.assign(r, state.payload);
                });
                return { data: null, error: null };
              }
              if (state.action === "delete") {
                db[state.table] = db[state.table].filter(function (r) { return !matchFilters(r, state.filters); });
                return { data: null, error: null };
              }
              if (state.action === "upsert") {
                const items = Array.isArray(state.payload) ? state.payload : [state.payload];
                items.forEach(function (item) {
                  db[state.table].push(clone(item));
                });
                return { data: items, error: null };
              }
              return { data: null, error: null };
            }).then(resolve, reject);
          }
        };
        return api;
      }

      const storageApi = {
        from: function (bucket) {
          return {
            list: async function () {
              if (bucket === "avatars" && opts.noAvatars) return { data: null, error: { message: "Bucket not found" } };
              return { data: [], error: null };
            },
            upload: async function (path) {
              window.__P2_MOCK.lastUpload = { bucket: bucket, path: path };
              return { data: { path: path }, error: null };
            },
            remove: async function (paths) {
              window.__P2_MOCK.lastRemove = { bucket: bucket, paths: paths };
              return { data: paths, error: null };
            },
            createSignedUrl: async function (path) {
              return { data: { signedUrl: "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect fill="#1d4e3a" width="96" height="96"/><circle cx="48" cy="36" r="16" fill="#f2d7b6"/><ellipse cx="48" cy="78" rx="26" ry="18" fill="#f2d7b6"/></svg>') }, error: null };
            }
          };
        }
      };

      return {
        auth: {
          getSession: async function () { return { data: { session: session }, error: null }; },
          signInWithPassword: async function () {
            session = { user: { id: AUTH_ID, email: "kenneth@dutodesk.p2.internal", user_metadata: {} } };
            return { data: { user: session.user, session: session }, error: null };
          },
          signOut: async function () { session = null; return { error: null }; }
        },
        from: from,
        rpc: async function (name, args) {
          window.__P2_MOCK.lastRpc = { name: name, args: args };
          if (name === "set_own_lesson_reminders") {
            const me = db.staff_profiles.find(function (p) { return p.id === AUTH_ID; });
            if (me) me.lesson_reminders = !(args && args.p_on === false);
            return { data: me && me.lesson_reminders, error: null };
          }
          if (name === "set_own_avatar") {
            if (opts.noAvatars) return { data: null, error: { message: "Could not find the function public.set_own_avatar", code: "PGRST202" } };
            const me = db.staff_profiles.find(function (p) { return p.id === AUTH_ID; });
            if (me) me.avatar_path = args && args.p_path ? args.p_path : null;
            return { data: me && me.avatar_path, error: null };
          }
          if (name === "admin_clear_avatar") {
            const target = db.staff_profiles.find(function (p) { return p.id === (args && args.p_staff_id); });
            if (target) target.avatar_path = null;
            return { data: null, error: null };
          }
          return { data: true, error: null };
        },
        storage: storageApi,
        functions: { invoke: async function (name, opts) {
          const body = (opts && opts.body) || {};
          window.__P2_MOCK.lastInvoke = { name: name, body: body };
          if (name === "desk-alerts" && body.action === "extra_lesson") {
            const staff = db.staff_profiles || [];
            const weeks = db.weeks || [];
            const iso = (window.P2_LESSONS && window.P2_LESSONS.kampalaNow().iso) || "2026-12-30";
            const recipients = window.P2_LESSONS
              ? window.P2_LESSONS.extraLessonRecipients(staff, weeks, iso)
              : [];
            const lesson = (db.extra_lessons || []).find(function (r) { return r.id === body.extra_lesson_id; }) || {};
            const text = window.P2_LESSONS ? window.P2_LESSONS.extraNoticeText(lesson) : "Extra lesson";
            recipients.forEach(function (person) {
              db.staff_notices.push({
                id: uuid(),
                user_id: person.id,
                kind: "extra",
                title: "Extra lesson logged",
                body: text,
                url: "/#/timetable",
                dedupe_key: "extra-" + body.extra_lesson_id,
                read_at: null,
                created_at: new Date().toISOString()
              });
            });
            window.__P2_MOCK.lastExtraAlert = {
              recipients: recipients,
              ids: recipients.map(function (p) { return p.id; }),
              usernames: recipients.map(function (p) { return p.username; })
            };
            return { data: { ok: true, recipients: recipients, sent: recipients.length }, error: null };
          }
          return { data: { ok: true, sent: 1 }, error: null };
        } },
        channel: function () {
          const ch = {
            on: function () { return ch; },
            subscribe: function (cb) { if (typeof cb === "function") setTimeout(function () { cb("SUBSCRIBED"); }, 0); return ch; },
            track: async function () {},
            untrack: function () {},
            presenceState: function () { return {}; }
          };
          return ch;
        },
        removeChannel: function () {}
      };
    }
  };
})();
