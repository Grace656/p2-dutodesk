(function () {
  const { SCHOOL, slugify, buildStaff, WEEKS, PLANNER } = window.P2_SEED;
  const KEY = "p2-dutodesk-v2";
  const LEGACY_KEY = "p2-dutodesk-v1";
  const PUSH_KEY = "p2-dutodesk-push";
  const MUST_KEY = "p2-dutodesk-mustchange";
  const FP_KEY = "p2-dutodesk-fp"; // "on" when fingerprint sign-in is switched on for this phone
  const FP_ID_KEY = "p2-dutodesk-fp-id"; // the passkey saved for this phone, so it can be removed
  const FP_HIDE_KEY = "p2-dutodesk-fp-hide"; // the home-screen suggestion was dismissed
  const SERVER_FUNCTION = "super-action"; // the Supabase Edge Function: sends message alerts and lets admins reset passwords
  const BROADCAST_FUNCTION = "broadcast"; // staff broadcasts + personal test push (deploy separately)
  const DESK_ALERTS_FUNCTION = "desk-alerts"; // next-lesson reminders + extra-lesson alerts
  const VAPID_PUBLIC_KEY = "BOaMBSrLUeSi3WvwUZXn3rEPEQWnyB2Xo6ADYMtqbGXmtGHgbauv7TB8bsu81Zqx_j8rMPTAD3UDpS9Hp57_FQI";
  const SESSION = "p2-dutodesk-session";
  const THEME = "p2-dutodesk-theme";
  const TERM_KEY = "p2-dutodesk-term";
  const LOCK_KEY = "p2-dutodesk-login-lock";
  const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
  const TERM_NAMES = { 1: "Term I", 2: "Term II", 3: "Term III" };
  const root = document.getElementById("root");

  function currentTheme() {
    return localStorage.getItem(THEME) === "dark" ? "dark" : "light";
  }
  function applyTheme() {
    document.documentElement.setAttribute("data-theme", currentTheme());
  }
  applyTheme();

  function termId(year, term) { return year + "-T" + term; }
  function termLabel(year, term) { return (TERM_NAMES[term] || ("Term " + term)) + ", " + year; }
  function seedTerm() {
    return {
      id: "2026-T3",
      year: 2026,
      term: 3,
      label: "Term III, 2026",
      weeks: WEEKS.map((w) => ({ ...w, day: [...w.day], night: [...w.night] })),
      planner: PLANNER.map((p) => ({ ...p }))
    };
  }
  function applyEditorStaff(staff) {
    return (staff || []).map((s) => {
      const next = { ...s };
      delete next.password; // passwords live only in Supabase, never in this app
      return next;
    });
  }
  function defaultState() {
    const t3 = seedTerm();
    return {
      version: 2,
      school: { ...SCHOOL, termLabel: t3.label, termCode: t3.id },
      staff: applyEditorStaff(buildStaff()),
      terms: [t3],
      activeTermId: t3.id,
      weeks: t3.weeks,
      planner: t3.planner,
      updatedAt: new Date().toISOString()
    };
  }
  function migrate(parsed) {
    if (!parsed || !parsed.staff) return defaultState();
    parsed.staff = applyEditorStaff(parsed.staff);
    if (!parsed.terms || !parsed.terms.length) {
      const id = (parsed.school && parsed.school.termCode) || "2026-T3";
      const label = (parsed.school && parsed.school.termLabel) || "Term III, 2026";
      parsed.terms = [{
        id, year: 2026, term: 3, label,
        weeks: (parsed.weeks || seedTerm().weeks).map((w) => ({ ...w, day: [...(w.day || [])], night: [...(w.night || [])] })),
        planner: (parsed.planner || []).map((p) => ({ ...p }))
      }];
    }
    parsed.version = 2;
    const remembered = localStorage.getItem(TERM_KEY);
    parsed.activeTermId = remembered || parsed.activeTermId || parsed.terms[0].id;
    if (!parsed.terms.some((t) => t.id === parsed.activeTermId)) parsed.activeTermId = parsed.terms[0].id;
    return parsed;
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(KEY) || localStorage.getItem(LEGACY_KEY);
      if (!raw) return defaultState();
      const loaded = migrate(JSON.parse(raw));
      // clear any old passwords cached on this phone by earlier versions
      if (raw.indexOf('"password"') !== -1 || localStorage.getItem(LEGACY_KEY)) {
        try { localStorage.setItem(KEY, JSON.stringify(loaded)); localStorage.removeItem(LEGACY_KEY); } catch (err) {}
      }
      return loaded;
    } catch {
      return defaultState();
    }
  }

  function saveState(state) {
    state.updatedAt = new Date().toISOString();
    localStorage.setItem(KEY, JSON.stringify(state));
    return state;
  }
  function sbClient() {
    const cfg = window.P2_SUPABASE;
    if (!cfg || !window.supabase || !cfg.url || !cfg.anonKey) return null;
    if (!window._p2sb) window._p2sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { experimental: { passkey: true } } });
    return window._p2sb;
  }
  // ---------- message alerts (web push) ----------
  const PUSH_TEXT = { on: "Message alerts on", off: "Message alerts", denied: "Alerts blocked in phone settings", install: "Add to Home Screen for alerts" };
  function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }
  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }
  function pushSupported() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  }
  function pushNeedsInstall() {
    return isIos() && !isStandalone();
  }
  function b64ToBytes(s) {
    const pad = "=".repeat((4 - (s.length % 4)) % 4);
    const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  async function pushSub() {
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  }
  async function pushSave(sub) {
    const sb = sbClient();
    if (!sb || !sub) return false;
    const j = sub.toJSON();
    if (!j.keys) return false;
    const res = await sb.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth });
    return !res.error;
  }
  async function pushEnable() {
    if (pushNeedsInstall()) return "install";
    if (!pushSupported()) return "unsupported";
    const perm = await Notification.requestPermission(); // must run straight from the tap
    if (perm !== "granted") return "denied";
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    try {
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
    } catch (e) {
      return "unsupported";
    }
    const ok = await pushSave(sub);
    if (!ok) {
      try { await sub.unsubscribe(); } catch (e) {}
      return "error";
    }
    localStorage.setItem(PUSH_KEY, "on");
    return "on";
  }
  async function pushDisable() {
    localStorage.setItem(PUSH_KEY, "off");
    const sub = await pushSub();
    if (!sub) return;
    const sb = sbClient();
    if (sb) await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
    await sub.unsubscribe();
  }
  // signing out: this phone stops getting this person's alerts
  async function pushLeave() {
    if (!pushSupported()) return;
    const sub = await pushSub();
    const sb = sbClient();
    if (sub && sb) await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  }
  // quiet re-register after sign-in, if alerts were switched on for this phone
  async function pushSync() {
    if (!pushSupported() || Notification.permission !== "granted" || localStorage.getItem(PUSH_KEY) !== "on") return;
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
    await pushSave(sub);
  }
  async function pushState() {
    if (pushNeedsInstall()) return "install";
    if (!pushSupported()) return "unsupported";
    if (Notification.permission === "denied") return "denied";
    const sub = await pushSub();
    return sub && localStorage.getItem(PUSH_KEY) === "on" ? "on" : "off";
  }
  const ALERT_STATUS = {
    on: "Phone alerts are on for this device.",
    off: "Phone alerts are off. Tap Enable alerts so this phone can ring for duty chat and staff broadcasts.",
    denied: "Alerts are blocked in this phone’s settings. Allow notifications for StaffDesk, then come back.",
    install: "On iPhone, add StaffDesk to the Home Screen first. Phone alerts need iOS 16.4 or later, and the installed app.",
    unsupported: "This browser cannot receive phone alerts. Try Chrome on Android, or the installed iPhone app.",
    error: "Could not turn alerts on. Check the data connection and try again."
  };
  function paintAlertsCard(st) {
    const status = document.getElementById("alert-status");
    const help = document.getElementById("alert-help");
    const enable = document.getElementById("alert-enable");
    const test = document.getElementById("alert-test");
    if (status) status.textContent = ALERT_STATUS[st] || ALERT_STATUS.off;
    if (help) {
      help.textContent = st === "install"
        ? "Safari → Share → Add to Home Screen, then open StaffDesk from that icon."
        : "A test uses the school server after it is deployed. If the server is not ready yet, this phone still shows a local check notification.";
    }
    if (enable) {
      enable.disabled = st === "denied" || st === "unsupported";
      enable.textContent = st === "on" ? "Alerts enabled" : "Enable alerts";
    }
    if (test) test.disabled = st === "denied" || st === "unsupported" || st === "install";
  }
  function paintPushNow(st) {
    const r = document.getElementById("push-btn");
    const c = document.getElementById("push-card");
    if (r) {
      r.hidden = st === "unsupported" || !st;
      r.dataset.state = st || "";
      r.disabled = st === "denied" || st === "install";
      r.setAttribute("aria-pressed", String(st === "on"));
      const label = r.querySelector(".push-label");
      if (label) label.textContent = PUSH_TEXT[st] || "Message alerts";
      const sw = r.querySelector(".switch");
      if (sw) sw.className = "switch " + (st === "on" ? "on" : "off");
    }
    if (c) c.hidden = st !== "off";
    paintAlertsCard(st);
  }
  async function paintPush() {
    if (!document.getElementById("push-btn") && !document.getElementById("push-card") && !document.getElementById("sec-alerts")) return;
    if (window._pushState) paintPushNow(window._pushState);
    try {
      const live = await pushState();
      window._pushState = (window._pushState === "unsupported" && live === "off") ? "unsupported" : live;
    } catch (e) { window._pushState = "unsupported"; }
    paintPushNow(window._pushState);
  }
  async function togglePush(turnOn) {
    let st;
    try {
      if (turnOn) st = await pushEnable();
      else { await pushDisable(); st = "off"; }
    } catch (e) { st = "error"; }
    if (st === "error") alert("Could not change message alerts. Check your data connection and try again.");
    window._pushState = st === "on" ? "on" : st === "denied" ? "denied" : st === "install" ? "install" : st === "unsupported" ? "unsupported" : "off";
    paintPush();
  }
  async function showLocalNotice(title, body) {
    if (!("serviceWorker" in navigator) || Notification.permission !== "granted") return false;
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(title, {
      body: body,
      icon: "/badge.jpg",
      badge: "/badge.jpg",
      tag: "duty-desk-local-test",
      data: { url: "/#/news" }
    });
    return true;
  }
  async function sendTestAlert() {
    const note = document.getElementById("alert-note");
    if (note) note.textContent = "";
    let st = window._pushState;
    try { st = await pushState(); } catch (e) {}
    if (st !== "on") {
      if (note) note.textContent = "Turn alerts on first, then send a test.";
      return;
    }
    const sb = sbClient();
    if (sb) {
      try {
        const res = await sb.functions.invoke(BROADCAST_FUNCTION, { body: { action: "test" } });
        if (!res.error && res.data && res.data.ok) {
          if (note) note.textContent = "Test sent to this account’s phones (" + (res.data.sent || 0) + "). Check the notification shade.";
          return;
        }
      } catch (e) {}
    }
    try {
      const shown = await showLocalNotice("StaffDesk · Test alert", "This phone can show StaffDesk notifications. The school test server is not deployed yet.");
      if (note) note.textContent = shown
        ? "The school test server is not deployed yet. A local check notification was shown on this phone instead."
        : "Could not show a test notification on this phone.";
    } catch (e) {
      if (note) note.textContent = "Could not send a test. Check the data connection and try again.";
    }
  }

  // ---------- finish a sign-in (password or fingerprint) ----------
  async function completeSignIn(sb, authUser, typedUsername) {
    let profile = null;
    try {
      const r = await sb.from("staff_profiles").select("*").eq("id", authUser.id).maybeSingle();
      profile = r && r.data;
    } catch (e) {}
    const uname = (profile && profile.username) || typedUsername || String(authUser.email || "").split("@")[0];
    user = {
      id: uname,
      name: profile && profile.full_name ? profile.full_name : uname,
      username: uname,
      role: profile && profile.role ? profile.role : "teacher",
      title: profile && profile.title ? profile.title : "Staff",
      authId: authUser.id,
      teacherCode: profile && profile.teacher_code ? profile.teacher_code : "",
      avatarPath: profile && profile.avatar_path ? profile.avatar_path : "",
      isDos: !!(profile && (profile.is_dos || String(profile.username || "").toLowerCase() === "mukasa.james" || String(profile.title || "").toUpperCase() === "DOS")),
      lessonReminders: profile && profile.lesson_reminders === false ? false : true
    };
    sessionStorage.setItem(SESSION, JSON.stringify(user));
    if (authUser.user_metadata && authUser.user_metadata.must_change_password === true) sessionStorage.setItem(MUST_KEY, "1");
    else sessionStorage.removeItem(MUST_KEY);
    await pullCloud();
    await pullStaff();
    await probeAvatars();
    await loadBroadcasts();
    await loadTimetables();
    await loadStaffNotices();
    await loadExtraLessons();
    await hydrateAvatars();
    window._bootReady = true;
    startLessonWatch();
    go("/");
    render();
  }

  function loginErrorText(error) {
    const msg = String((error && error.message) || "").toLowerCase();
    const name = String((error && error.name) || "");
    const status = Number((error && (error.status || error.statusCode)) || 0);
    if (!error) return "Those details were not accepted. See the duty office if you have forgotten your password.";
    if (name === "AuthRetryableFetchError" || status === 0 || status >= 500 || msg.indexOf("failed to fetch") !== -1 || msg.indexOf("network") !== -1 || msg.indexOf("fetch") !== -1) {
      return "Could not reach the school server. Check your data connection and try again.";
    }
    if (status === 429 || msg.indexOf("rate") !== -1 || msg.indexOf("too many") !== -1) {
      return "Too many tries. Wait a minute and try again.";
    }
    if (msg.indexOf("email not confirmed") !== -1 || msg.indexOf("banned") !== -1) {
      return "This account cannot sign in right now. See the duty office.";
    }
    if (msg.indexOf("invalid login") !== -1 || msg.indexOf("invalid credentials") !== -1 || status === 400) {
      return "Those details were not accepted. See the duty office if you have forgotten your password.";
    }
    return "Could not sign in. Check your data connection and try again.";
  }

  // ---------- fingerprint sign-in (passkeys: the phone checks your fingerprint or screen lock) ----------
  const fpOn = () => localStorage.getItem(FP_KEY) === "on";
  async function fpAvailable() {
    try {
      const sb = sbClient();
      if (!window.PublicKeyCredential || !sb || !sb.auth || typeof sb.auth.registerPasskey !== "function" || typeof sb.auth.signInWithPasskey !== "function") return false;
      if (PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) return !!(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
      return true;
    } catch (e) { return false; }
  }
  function fpErrorText(err) {
    const code = String((err && (err.code || err.error_code)) || "");
    const name = String((err && err.name) || "");
    const msg = String((err && err.message) || "");
    const all = (code + " " + name + " " + msg).toLowerCase();
    if (name === "SecurityError" || all.indexOf("relying party") !== -1 || all.indexOf("rp id") !== -1 || all.indexOf("registrable") !== -1 || all.indexOf("webauthn_verification_failed") !== -1 || all.indexOf("invalid_rp") !== -1) {
      return "The school's fingerprint setting does not match this website address. Ask the developer to check Authentication → Passkeys in Supabase.";
    }
    if (name === "NotAllowedError" || name === "AbortError" || all.indexOf("cancel") !== -1 || all.indexOf("not allowed") !== -1 || all.indexOf("timed out") !== -1) return ""; // the person backed out
    if (all.indexOf("passkey_disabled") !== -1) return "Fingerprint sign-in is not switched on at the school yet. Ask the developer.";
    if (all.indexOf("webauthn_credential_not_found") !== -1) return "Your fingerprint sign-in is no longer valid. Sign in with your password.";
    if (all.indexOf("too_many_passkeys") !== -1) return "This account already has the most fingerprint phones allowed. Ask the duty office to reset it.";
    if (all.indexOf("email_not_confirmed") !== -1 || all.indexOf("user_banned") !== -1) return "This account cannot sign in right now. See the duty office.";
    if (name === "NotSupportedError" || all.indexOf("not supported") !== -1) return "This phone or browser does not support fingerprint sign-in.";
    return "Fingerprint sign-in did not work. Sign in with your password.";
  }
  async function fpDisable() {
    const id = localStorage.getItem(FP_ID_KEY);
    localStorage.removeItem(FP_KEY);
    localStorage.removeItem(FP_ID_KEY);
    const sb = sbClient();
    if (id && sb && sb.auth && sb.auth.passkey && typeof sb.auth.passkey.delete === "function") {
      try { await sb.auth.passkey.delete({ passkeyId: id }); } catch (e) {}
    }
  }
  async function runFingerprintLogin(auto) {
    if (window._fpBusy) return;
    const err = document.getElementById("login-error");
    const sb = sbClient();
    if (!sb || !sb.auth || typeof sb.auth.signInWithPasskey !== "function") {
      if (!auto && err) { err.textContent = "Fingerprint sign-in is not available on this phone. Use your password."; }
      return;
    }
    window._fpBusy = true;
    try {
      const res = await sb.auth.signInWithPasskey();
      if (res.error || !res.data || !res.data.user) {
        const text = fpErrorText(res.error);
        if (res.error && res.error.code === "webauthn_credential_not_found") {
          localStorage.removeItem(FP_KEY);
          localStorage.removeItem(FP_ID_KEY);
          window._fpBusy = false;
          render();
          const e2 = document.getElementById("login-error");
          if (e2) e2.textContent = text;
          return;
        }
        if (text && err) err.textContent = text;
        return;
      }
      await completeSignIn(sb, res.data.user, "");
    } catch (ex) {
      const text = fpErrorText(ex);
      if (text && err) err.textContent = text;
    } finally {
      window._fpBusy = false;
    }
  }
  function fpCardHtml() {
    return '<div class="push-card" id="fp-card" hidden><div><strong>Sign in faster with your fingerprint</strong><span>Skip typing your username and password. Your fingerprint stays on your phone.</span></div>' +
      '<div class="fp-actions"><button class="btn small" id="fp-on" type="button">Turn on</button><button class="btn small ghost" id="fp-hide" type="button">Not now</button></div></div>';
  }
  async function paintFp() {
    if (!document.getElementById("fp-menu") && !document.getElementById("fp-card")) return;
    let ok = false;
    try { ok = await fpAvailable(); } catch (e) {}
    const on = fpOn();
    const r = document.getElementById("fp-menu");
    const c = document.getElementById("fp-card");
    if (r) {
      r.hidden = !ok;
      r.setAttribute("aria-pressed", String(on));
      const sw = r.querySelector(".switch");
      if (sw) sw.className = "switch " + (on ? "on" : "off");
      const l = r.querySelector(".fp-label");
      if (l) l.textContent = on ? "Fingerprint sign-in on" : "Fingerprint sign-in";
    }
    if (c) c.hidden = !(ok && !on && localStorage.getItem(FP_HIDE_KEY) !== "1");
  }
  function fingerprintView() {
    const svg = (size, body) => '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false" fill="currentColor">' + body + "</svg>";
    const lock = (size) => svg(size, '<path d="M7 10V7.5a5 5 0 0 1 10 0V10h.5A2.5 2.5 0 0 1 20 12.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-7A2.5 2.5 0 0 1 6.5 10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/><circle cx="12" cy="16" r="1.6" fill="#fff" fill-opacity=".9"/>');
    return '<div class="lg-shell"><div class="lg-wrap">' +
      '<header class="lg-hero pw-hero"><img class="lg-badge" src="badge.jpg" alt="Plus Two High School badge"><div class="lg-hero-text"><h1>StaffDesk</h1><p class="lg-motto">Combine Efforts</p></div></header>' +
      '<div class="lg-frame"><span class="lg-glow" aria-hidden="true"><i></i></span><form class="lg-card" id="fp-form" novalidate>' +
        '<h2 class="lg-title">' + ICON.finger.replace('width="20" height="20"', 'width="34" height="34"') + "<span>Fingerprint</span></h2>" +
        '<p class="lg-intro">Next time, open StaffDesk and use your fingerprint instead of typing. Your fingerprint never leaves your phone.</p>' +
        '<div class="lg-field"><label class="lg-label" for="fp-pass">' + lock(22) + "<span>Your password</span></label>" +
        '<div class="lg-input">' + lock(22) + '<input type="text" id="fp-pass" class="mask" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></div></div>' +
        '<p class="pw-note">We ask for it once to confirm it is you. Anyone whose fingerprint is saved on this phone will be able to sign in as you, so keep only your own on it.</p>' +
        '<p class="error lg-error" id="fp-error" role="alert"></p>' +
        '<button class="lg-submit" type="submit" id="fp-submit"><span class="lg-submit-label">Turn on fingerprint</span></button>' +
        '<button class="lg-theme" type="button" id="fp-cancel"><span>Cancel</span></button>' +
      "</form></div></div></div>";
  }
  function bindFingerprint() {
    const form = document.getElementById("fp-form");
    if (!form) return;
    const pw = document.getElementById("fp-pass");
    const err = document.getElementById("fp-error");
    const btn = document.getElementById("fp-submit");
    let verified = false; // password already confirmed on this screen, so a retry only needs the fingerprint
    document.getElementById("fp-cancel").onclick = () => { window._fpView = false; render(); };
    function turnedOn(passkeyId) {
      localStorage.setItem(FP_KEY, "on");
      if (passkeyId) localStorage.setItem(FP_ID_KEY, passkeyId);
      window._fpAuto = true;
      form.innerHTML = '<h2 class="lg-title"><span>Fingerprint is on</span></h2><p class="lg-intro lg-ok">Next time, open StaffDesk and tap <b>Sign in with fingerprint</b>. If your phone asks for your screen lock instead, that works the same way.</p><button class="lg-submit" type="button" id="fp-done"><span class="lg-submit-label">Done</span></button>';
      document.getElementById("fp-done").onclick = () => { window._fpView = false; go("/"); render(); };
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = "";
      const sb = sbClient();
      if (!sb) { err.textContent = "The school server could not be reached. Check your data connection."; return; }
      if (!verified && !pw.value) { err.textContent = "Enter your password."; return; }
      btn.disabled = true;
      const label = btn.querySelector(".lg-submit-label");
      label.textContent = "Working…";
      try {
        if (!verified) {
          const cfg = window.P2_SUPABASE || {};
          const email = String(user.username).toLowerCase() + "@" + (cfg.emailDomain || "dutodesk.p2.internal");
          const re = await sb.auth.signInWithPassword({ email, password: pw.value });
          if (re.error) { err.textContent = "Your password is not correct."; return; }
          verified = true;
        }
        const res = await sb.auth.registerPasskey();
        const already = res.error && (res.error.code === "webauthn_credential_exists" || res.error.name === "InvalidStateError");
        if (res.error && !already) {
          const t = fpErrorText(res.error);
          err.textContent = t || "Fingerprint sign-in was not turned on. Tap Turn on fingerprint to try again.";
          return;
        }
        turnedOn(res.data && res.data.id);
      } catch (ex) {
        if (ex && ex.name === "InvalidStateError") { turnedOn(null); return; }
        const t = fpErrorText(ex);
        err.textContent = t || "Fingerprint sign-in was not turned on. Tap Turn on fingerprint to try again.";
      } finally {
        const b2 = document.getElementById("fp-submit");
        if (b2) { b2.disabled = false; const l2 = b2.querySelector(".lg-submit-label"); if (l2) l2.textContent = "Turn on fingerprint"; }
      }
    };
  }

  function cloudWeekId(termId, weekId) { return termId + "::" + weekId; }
  function localWeekId(cloudId) {
    const s = String(cloudId || "");
    return s.includes("::") ? s.slice(s.indexOf("::") + 2) : s;
  }
  function cloudErrorText(error, fallback) {
    const msg = String((error && error.message) || "").toLowerCase();
    if (!error) return fallback;
    if (msg.indexOf("failed to fetch") !== -1 || msg.indexOf("network") !== -1) {
      return "Could not reach the school server. Check your data connection and try again.";
    }
    if (msg.indexOf("row-level security") !== -1 || msg.indexOf("permission") !== -1 || msg.indexOf("not allowed") !== -1) {
      return "The school server refused that change. Sign in as an admin and try again.";
    }
    return fallback;
  }
  function rememberCloudSnap(termId, weekIds, planIds) {
    window._cloudSnap = window._cloudSnap || {};
    window._cloudSnap[termId] = { weeks: weekIds.slice(), planner: planIds.slice() };
  }
  async function pullStaff() {
    const sb = sbClient();
    if (!sb) return false;
    let { data, error } = await sb.from("staff_profiles").select("id, username, full_name, role, title, teacher_code, avatar_path, is_dos, lesson_reminders").order("full_name");
    if (error && /is_dos|lesson_reminders/i.test(String(error.message || ""))) {
      const againFlags = await sb.from("staff_profiles").select("id, username, full_name, role, title, teacher_code, avatar_path").order("full_name");
      data = againFlags.data; error = againFlags.error;
    }
    if (error && /avatar_path/i.test(String(error.message || ""))) {
      window._avatarReady = false;
      const againA = await sb.from("staff_profiles").select("id, username, full_name, role, title, teacher_code").order("full_name");
      data = againA.data; error = againA.error;
    } else if (!error) {
      window._avatarReady = true;
    }
    if (error && String(error.message || "").toLowerCase().indexOf("teacher_code") !== -1) {
      const again = await sb.from("staff_profiles").select("id, username, full_name, role, title").order("full_name");
      data = again.data; error = again.error;
    }
    if (error || !data || !data.length) {
      if (error) window._cloudMsg = cloudErrorText(error, "Could not load the staff list from the school server.");
      return false;
    }
    state.staff = applyEditorStaff(data.map((p) => ({
      id: String(p.username || "").toLowerCase(),
      name: p.full_name || p.username,
      username: String(p.username || "").toLowerCase(),
      role: p.role || "teacher",
      title: p.title || "Staff",
      authId: p.id,
      teacherCode: p.teacher_code || "",
      avatarPath: p.avatar_path || "",
      isDos: !!(p.is_dos || String(p.username || "").toLowerCase() === "mukasa.james" || String(p.title || "").toUpperCase() === "DOS"),
      lessonReminders: p.lesson_reminders === false ? false : true
    })));
    if (user) {
      const me = state.staff.find((s) => s.authId === user.authId || s.username === user.username);
      if (me) {
        user.isDos = me.isDos;
        user.lessonReminders = me.lessonReminders;
        user.teacherCode = me.teacherCode || user.teacherCode;
      }
    }
    saveState(state);
    return true;
  }
  async function pullCloud() {
    const sb = sbClient();
    if (!sb) return false;
    const { data: terms, error } = await sb.from("terms").select("*");
    if (error) {
      window._cloudMsg = cloudErrorText(error, "Could not download the latest rota. Showing the copy on this phone.");
      window._cloudKind = "warn";
      return false;
    }
    if (!terms || !terms.length) {
      window._cloudEmpty = true;
      window._cloudMsg = isEditor(user) ? "The school copy of the rota is empty. Review the sheet on this phone, then publish it." : "";
      window._cloudKind = "warn";
      return false;
    }
    const weeksRes = await sb.from("weeks").select("*");
    const planRes = await sb.from("planner").select("*");
    if (weeksRes.error || planRes.error) {
      window._cloudMsg = cloudErrorText(weeksRes.error || planRes.error, "Could not download the latest rota. Showing the copy on this phone.");
      window._cloudKind = "warn";
      return false;
    }
    const weeks = weeksRes.data || [];
    const events = planRes.data || [];
    window._cloudEmpty = weeks.length === 0 && events.length === 0;
    const mapped = terms.map((t) => {
      const tw = weeks.filter((w) => w.term_id === t.id).sort((a, b) => a.week - b.week);
      const tp = events.filter((p) => p.term_id === t.id);
      const seed = t.id === "2026-T3" ? seedTerm() : null;
      rememberCloudSnap(t.id, tw.map((w) => w.id), tp.map((p) => p.id));
      return {
        id: t.id,
        year: t.year,
        term: t.term,
        label: t.label,
        weeks: tw.length ? tw.map((w) => ({
          id: localWeekId(w.id),
          week: w.week,
          start: w.start_date,
          end: w.end_date,
          label: w.label,
          day: w.day_names || [],
          night: w.night_names || []
        })) : (seed ? seed.weeks : []),
        planner: tp.length ? tp.map((p) => ({
          id: localWeekId(p.id),
          date: p.event_date,
          title: p.title,
          kind: p.kind || "academic"
        })).sort((a, b) => String(a.date).localeCompare(String(b.date))) : (seed ? seed.planner : [])
      };
    }).sort((a, b) => a.year - b.year || a.term - b.term);
    state.terms = mapped;
    if (!mapped.some((t) => t.id === state.activeTermId)) state.activeTermId = mapped[0].id;
    syncTermMirror();
    saveState(state);
    if (window._cloudEmpty && isEditor(user)) {
      window._cloudMsg = "The school copy of this term is empty. The official sheet is on this phone only until you publish it.";
      window._cloudKind = "warn";
    } else if (window._cloudKind !== "ok") {
      window._cloudMsg = "";
    }
    return true;
  }
  async function pushCloud() {
    if (!isEditor(user)) throw new Error("Only an admin can save the rota.");
    const sb = sbClient();
    if (!sb) throw new Error("The school server could not be reached.");
    const t = activeTerm();
    if (!t) throw new Error("No term is open.");
    const termRes = await sb.from("terms").upsert({ id: t.id, year: Number(t.year), term: Number(t.term), label: t.label });
    if (termRes.error) throw new Error(cloudErrorText(termRes.error, "Could not save the term."));
    const weekRows = (t.weeks || []).map((w) => ({
      id: cloudWeekId(t.id, w.id),
      term_id: t.id,
      week: Number(w.week) || 1,
      start_date: w.start,
      end_date: w.end,
      label: w.label || "",
      day_names: w.day || [],
      night_names: w.night || []
    }));
    if (weekRows.length) {
      const weekRes = await sb.from("weeks").upsert(weekRows);
      if (weekRes.error) throw new Error(cloudErrorText(weekRes.error, "Could not save the duty weeks."));
    }
    const planRows = (t.planner || []).map((p) => ({
      id: cloudWeekId(t.id, p.id),
      term_id: t.id,
      event_date: p.date,
      title: p.title,
      kind: p.kind || "academic"
    }));
    if (planRows.length) {
      const planRes = await sb.from("planner").upsert(planRows);
      if (planRes.error) throw new Error(cloudErrorText(planRes.error, "Could not save the planner."));
    }
    const snap = (window._cloudSnap && window._cloudSnap[t.id]) || { weeks: [], planner: [] };
    const keepWeeks = new Set(weekRows.map((w) => w.id));
    const keepPlans = new Set(planRows.map((p) => p.id));
    const dropWeeks = (snap.weeks || []).filter((id) => !keepWeeks.has(id));
    const dropPlans = (snap.planner || []).filter((id) => !keepPlans.has(id));
    if (dropWeeks.length) {
      const delW = await sb.from("weeks").delete().in("id", dropWeeks);
      if (delW.error) throw new Error(cloudErrorText(delW.error, "Could not remove old duty weeks."));
    }
    if (dropPlans.length) {
      const delP = await sb.from("planner").delete().in("id", dropPlans);
      if (delP.error) throw new Error(cloudErrorText(delP.error, "Could not remove old planner items."));
    }
    rememberCloudSnap(t.id, weekRows.map((w) => w.id), planRows.map((p) => p.id));
    window._cloudEmpty = false;
    window._cloudMsg = "Saved to the school copy.";
    window._cloudKind = "ok";
  }

  let state = loadState();
  let user = null;
  try { user = JSON.parse(sessionStorage.getItem(SESSION) || "null"); } catch { user = null; }

  async function restoreAuth() {
    const sb = sbClient();
    if (!sb) {
      user = null;
      sessionStorage.removeItem(SESSION);
      sessionStorage.removeItem(MUST_KEY);
      return;
    }
    try {
      const got = await sb.auth.getSession();
      const session = got && got.data && got.data.session;
      if (!session || !session.user) {
        user = null;
        sessionStorage.removeItem(SESSION);
        sessionStorage.removeItem(MUST_KEY);
        return;
      }
      const authUser = session.user;
      let profile = null;
      try {
        const r = await sb.from("staff_profiles").select("*").eq("id", authUser.id).maybeSingle();
        profile = r && r.data;
      } catch (e) {}
      if (!profile) {
        user = null;
        sessionStorage.removeItem(SESSION);
        sessionStorage.removeItem(MUST_KEY);
        try { await sb.auth.signOut({ scope: "local" }); } catch (e) {}
        return;
      }
      const uname = String(profile.username || "").toLowerCase();
      user = {
        id: uname,
        name: profile.full_name || uname,
        username: uname,
        role: profile.role || "teacher",
        title: profile.title || "Staff",
        authId: authUser.id,
        teacherCode: profile.teacher_code || "",
        avatarPath: profile.avatar_path || "",
        isDos: !!(profile.is_dos || uname === "mukasa.james" || String(profile.title || "").toUpperCase() === "DOS"),
        lessonReminders: profile.lesson_reminders === false ? false : true
      };
      sessionStorage.setItem(SESSION, JSON.stringify(user));
      if (authUser.user_metadata && authUser.user_metadata.must_change_password === true) sessionStorage.setItem(MUST_KEY, "1");
      else sessionStorage.removeItem(MUST_KEY);
    } catch (e) {
      user = null;
      sessionStorage.removeItem(SESSION);
      sessionStorage.removeItem(MUST_KEY);
    }
  }

  function persistLocal() {
    const t = activeTerm();
    if (t) {
      if (state.weeks) t.weeks = state.weeks;
      if (state.planner) t.planner = state.planner;
    }
    syncTermMirror();
    state = saveState(state);
    render();
  }
  function persist() {
    persistLocal();
    if (!isEditor(user)) return;
    pushCloud().then(function () { render(); }).catch(function (err) {
      window._cloudMsg = (err && err.message) || "Could not save the rota to the school server. The copy on this phone is kept.";
      window._cloudKind = "warn";
      render();
    });
  }
  function isEditor(u) {
    if (!u) return false;
    return u.role === "admin" || u.role === "superadmin";
  }
  function isAdmin(u) { return isEditor(u); }
  function isSuper(u) { return !!(u && u.role === "superadmin"); }
  function isDos(u) {
    if (!u) return false;
    if (u.isDos || u.is_dos) return true;
    if (String(u.username || "").toLowerCase() === "mukasa.james") return true;
    return String(u.title || "").trim().toUpperCase() === "DOS";
  }
  function canSeeAllExtra(u) {
    if (isEditor(u) || isDos(u)) return true;
    const week = currentWeek();
    if (!week) return false;
    return onTeam(week.day, u) || onTeam(week.night, u);
  }
  function roleLabel(u) {
    if (isSuper(u)) return "Super admin";
    if (isEditor(u)) return "Admin";
    if (isDos(u)) return "DOS";
    return "Teacher";
  }
  function profileRoleLine(u) {
    const seen = {};
    const parts = [];
    [roleLabel(u), u && u.title].forEach(function (chunk) {
      String(chunk || "").split("·").forEach(function (bit) {
        const text = bit.trim();
        const key = text.toLowerCase();
        if (!text || seen[key]) return;
        seen[key] = true;
        parts.push(text);
      });
    });
    return parts.join(" · ");
  }
  const QA_ICON = {
    megaphone: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10v4h3l7 4V6L7 10H4z"/><path d="M18 9.5a4 4 0 0 1 0 5"/></svg>',
    grid: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 5v15M15 5v15"/></svg>',
    clipboard: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="5" width="12" height="15" rx="2"/><path d="M9 5V4h6v1"/><path d="M9 11h6M9 15h4"/></svg>',
    userPlus: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path d="M17 8v6M14 11h6"/></svg>',
    note: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19h4L19 9a2.1 2.1 0 0 0-3-3L6 16z"/><path d="M14.5 7.5l3 3"/></svg>',
    chat: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9l-4 3v-3H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
    plusBook: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5h10a2 2 0 0 1 2 2v12H7a2 2 0 0 0-2 2V5z"/><path d="M12 9v6M9 12h6"/></svg>'
  };
  function initials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    return ((parts[0] || "")[0] || "") .toUpperCase() + ((parts[1] || "")[0] || "").toUpperCase();
  }
  function greetingNow() {
    let hour = 12;
    try {
      hour = Number(new Date().toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Kampala" }));
    } catch (e) {
      hour = new Date().getHours();
    }
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  }
  function haptic(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 12); } catch (e) {}
  }
  function reduceMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function emptyStateHtml(title, text, actionHtml) {
    return '<div class="empty-state"><h3>' + escapeHtml(title) + "</h3><p>" + escapeHtml(text) + "</p>" + (actionHtml || "") + "</div>";
  }
  function staffByAny(name, username) {
    return staffByUsername(username) || (state.staff || []).find((s) => aliases(s).indexOf(name) !== -1) || null;
  }
  function avatarInner(name, username) {
    const person = staffByAny(name, username);
    const path = person && person.avatarPath;
    const url = path && window._avatarUrls && window._avatarUrls[path];
    const safe = safeMediaUrl(url);
    if (safe) return '<img alt="" src="' + escapeHtml(safe) + '">';
    return escapeHtml(initials(name) || "?");
  }
  async function probeAvatars() {
    const sb = sbClient();
    if (!sb) { window._avatarReady = false; return; }
    const res = await sb.from("staff_profiles").select("avatar_path").limit(1);
    window._avatarReady = !res.error;
  }
  async function hydrateAvatars() {
    if (!window._avatarReady) return;
    const sb = sbClient();
    if (!sb) return;
    window._avatarUrls = window._avatarUrls || {};
    const paths = [];
    (state.staff || []).forEach((s) => { if (s.avatarPath && !window._avatarUrls[s.avatarPath]) paths.push(s.avatarPath); });
    if (user && user.avatarPath && !window._avatarUrls[user.avatarPath]) paths.push(user.avatarPath);
    for (const path of paths) {
      try {
        const signed = await sb.storage.from("avatars").createSignedUrl(path, 3600);
        if (signed && signed.data && signed.data.signedUrl) window._avatarUrls[path] = signed.data.signedUrl;
      } catch (e) {}
    }
  }
  function compressAvatar(file) {
    return new Promise((resolve, reject) => {
      if (!file) { reject(new Error("Choose a photo.")); return; }
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 512;
        let w = img.width, h = img.height;
        if (w > max || h > max) {
          const s = Math.min(max / w, max / h);
          w = Math.max(1, Math.round(w * s));
          h = Math.max(1, Math.round(h * s));
        }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        const tryBlob = (q) => {
          canvas.toBlob((blob) => {
            URL.revokeObjectURL(url);
            if (!blob) { reject(new Error("Could not read that photo.")); return; }
            if (blob.size > 300 * 1024 && q > 0.5) { tryBlob(q - 0.12); return; }
            if (blob.size > 300 * 1024) { reject(new Error("Keep the photo under 300 KB.")); return; }
            resolve(new File([blob], "avatar.jpg", { type: "image/jpeg" }));
          }, "image/jpeg", q);
        };
        tryBlob(0.84);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read that photo.")); };
      img.src = url;
    });
  }
  const ICON = {
    home: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11.5 12 4l8 7.5"/><path d="M6 10v9a1 1 0 0 0 1 1h4v-6h2v6h4a1 1 0 0 0 1-1v-9"/></svg>',
    table: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 10h17M9.5 4.5V19.5"/></svg>',
    list: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
    message: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-4.5 3.4V17H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg>',
    person: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c0-3.6 3.4-6 7.5-6s7.5 2.4 7.5 6"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10.325 4.317c.426 -1.756 2.924 -1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543 -.94 3.31 .826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756 .426 1.756 2.924 0 3.35a1.724 1.724 0 0 0 -1.066 2.573c.94 1.543 -.826 3.31 -2.37 2.37a1.724 1.724 0 0 0 -2.572 1.065c-.426 1.756 -2.924 1.756 -3.35 0a1.724 1.724 0 0 0 -2.573 -1.066c-1.543 .94 -3.31 -.826 -2.37 -2.37a1.724 1.724 0 0 0 -1.065 -2.572c-1.756 -.426 -1.756 -2.924 0 -3.35a1.724 1.724 0 0 0 1.066 -2.573c-.94 -1.543 .826 -3.31 2.37 -2.37c1 .608 2.296 .07 2.572 -1.065z"/><circle cx="12" cy="12" r="3"/></svg>',
    moon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
    bell: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>',
    key: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/></svg>',
    finger: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5a8.5 8.5 0 0 0-8.5 8.5v1.2"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5c0 2-.3 3.6-.8 5"/><path d="M12 7.5a4.5 4.5 0 0 0-4.5 4.5c0 3 .6 5.2 1.6 7.2"/><path d="M12 7.5a4.5 4.5 0 0 1 4.5 4.5c0 2.6-.4 4.7-1.2 6.5"/><path d="M12 11.5a1 1 0 0 0-1 1c0 2.2.4 4.2 1.2 6"/><path d="M12 11.5a1 1 0 0 1 1 1c0 1.8-.3 3.4-.8 4.8"/><path d="M3.6 16.5c.2.8.5 1.6.8 2.3"/></svg>',
    exit: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h4"/><path d="M16 17l5-5-5-5M21 12H9"/></svg>',
    chev: '<svg class="chev" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>'
  };
  const ICON_FILL = {
    home: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 3.2 3.5 11H6v9h5v-6h2v6h5v-9h2.5z"/></svg>',
    table: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5zm1.5.5v3.2h13V6zm0 4.7V18h5.2v-7.3zm6.7 0V18H18.5v-7.3z"/></svg>',
    list: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5" cy="6" r="1.6"/><circle cx="5" cy="12" r="1.6"/><circle cx="5" cy="18" r="1.6"/><rect x="9" y="5" width="11" height="2.2" rx="1"/><rect x="9" y="11" width="11" height="2.2" rx="1"/><rect x="9" y="17" width="11" height="2.2" rx="1"/></svg>',
    calendar: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 3.2h1.8V5h4.4V3.2H16V5h2.2A1.8 1.8 0 0 1 20 6.8v12.4A1.8 1.8 0 0 1 18.2 21H5.8A1.8 1.8 0 0 1 4 19.2V6.8A1.8 1.8 0 0 1 5.8 5H8zm-2.2 7.3v8.7h12.4v-8.7z"/></svg>',
    message: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M4 4.5h16A1.5 1.5 0 0 1 21.5 6v10A1.5 1.5 0 0 1 20 17.5H9.2L4 21v-3.5A1.5 1.5 0 0 1 2.5 16V6A1.5 1.5 0 0 1 4 4.5z"/></svg>'
  };
  function activeTerm() {
    const list = state.terms || [];
    return list.find((t) => t.id === state.activeTermId) || list[0] || seedTerm();
  }
  function weeks() { return activeTerm().weeks || []; }
  function planner() { return activeTerm().planner || []; }
  function syncTermMirror() {
    const t = activeTerm();
    state.weeks = t.weeks;
    state.planner = t.planner;
    state.school = { ...state.school, termLabel: t.label, termCode: t.id };
    state.activeTermId = t.id;
    try { localStorage.setItem(TERM_KEY, t.id); } catch (e) {}
  }
  function switchTerm(id) {
    state.activeTermId = id;
    window._weekId = null;
    window._cal = null;
    syncTermMirror();
    persistLocal();
  }
  function prettyRange(start, end) {
    if (!start || !end) return "";
    const a = parseISO(start);
    const b = parseISO(end);
    const left = a.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
    const right = b.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    return left + " – " + right;
  }
  syncTermMirror();

  function staffNames() {
    const skip = new Set(["kenneth", "headteacher"]);
    return [...new Set(state.staff.filter((s) => !skip.has(s.username)).map((s) => s.name))].sort();
  }
  function matchStaffName(token) {
    const t = String(token || "").replace(/\s+/g, " ").trim();
    if (!t || t.length < 3) return null;
    const names = staffNames();
    const low = t.toLowerCase();
    const exact = names.find((n) => n.toLowerCase() === low);
    if (exact) return exact;
    const starts = names.find((n) => n.toLowerCase().startsWith(low) || low.startsWith(n.toLowerCase()));
    if (starts) return starts;
    return names.find((n) => low.includes(n.toLowerCase()) || n.toLowerCase().includes(low)) || null;
  }
  function parseRotaText(text) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const built = [];
    let cur = null;
    let mode = "day";
    function flush() { if (cur) built.push(cur); cur = null; }
    function startWeek(n, start, end) {
      flush();
      const week = n || built.length + 1;
      const s = start || "";
      const e = end || "";
      cur = { id: "w" + Date.now() + "-" + week, week, start: s, end: e, label: s && e ? prettyRange(s, e) : ("Week " + week), day: [], night: [] };
      mode = "day";
    }
    lines.forEach((line) => {
      const weekHit = line.match(/week\s*(\d+)/i);
      const iso = line.match(/(\d{4}-\d{2}-\d{2}).{1,20}(\d{4}-\d{2}-\d{2})/);
      if (weekHit || iso) {
        startWeek(weekHit ? Number(weekHit[1]) : built.length + 1, iso && iso[1], iso && iso[2]);
      }
      if (/^night\b/i.test(line) || /\bnight duty\b/i.test(line)) mode = "night";
      if (/^day\b/i.test(line) || /\bday duty\b/i.test(line)) mode = "day";
      const chunk = line.replace(/^week\s*\d+\s*[:.\-]?\s*/i, "").replace(/^(day|night)\s*(duty)?\s*[:.\-]?\s*/i, "");
      chunk.split(/[,;|/]+/).forEach((part) => {
        const name = matchStaffName(part);
        if (name && cur && !cur[mode].includes(name)) cur[mode].push(name);
      });
    });
    flush();
    return built;
  }
  function parsePlannerText(text) {
    const months = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const out = [];
    lines.forEach((line) => {
      let date = "";
      let title = line;
      const iso = line.match(/(\d{4}-\d{2}-\d{2})/);
      const dmy = line.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/);
      if (iso) {
        date = iso[1];
        title = line.replace(iso[1], " ").replace(/^[\s|:.\-–]+|[\s|:.\-–]+$/g, "").trim();
      } else if (dmy && months[dmy[2].toLowerCase()]) {
        date = dmy[3] + "-" + pad(months[dmy[2].toLowerCase()]) + "-" + pad(Number(dmy[1]));
        title = line.replace(dmy[0], " ").replace(/^[\s|:.\-–]+|[\s|:.\-–]+$/g, "").trim();
      }
      if (date && title) out.push({ id: "p" + Date.now() + "-" + out.length, date: date, title: title, kind: "academic" });
    });
    return out;
  }
  function draftRotaHtml() {
    const draft = window._rotaDraft;
    if (!draft || !draft.length) return "";
    return '<div class="scan-draft" id="rota-draft"><h3>Check the weeks before saving</h3><p class="hint">Correct any names or dates, then save. Nothing is published until you confirm.</p>' +
      draft.map((w, i) => '<div class="draft-week" data-i="' + i + '"><label>Week ' + escapeHtml(String(w.week)) + ' start</label><input type="date" class="draft-start" value="' + escapeHtml(w.start || "") + '"><label>End</label><input type="date" class="draft-end" value="' + escapeHtml(w.end || "") + '"><label>Day duty</label><textarea class="draft-day" rows="2">' + escapeHtml((w.day || []).join(", ")) + '</textarea><label>Night duty</label><textarea class="draft-night" rows="2">' + escapeHtml((w.night || []).join(", ")) + "</textarea></div>").join("") +
      '<div class="btn-row"><button class="btn" type="button" id="rota-draft-save">Save these weeks</button><button class="btn ghost" type="button" id="rota-draft-cancel">Discard</button></div></div>';
  }
  function draftPlannerHtml() {
    const draft = window._planDraft;
    if (!draft || !draft.length) return "";
    return '<div class="scan-draft" id="plan-draft"><h3>Check the planner before saving</h3><p class="hint">Correct any dates or titles, then save.</p>' +
      draft.map((p, i) => '<div class="draft-week" data-i="' + i + '"><label>Date</label><input type="date" class="draft-date" value="' + escapeHtml(p.date || "") + '"><label>Activity</label><input class="draft-title" value="' + escapeHtml(p.title || "") + '"></div>').join("") +
      '<div class="btn-row"><button class="btn" type="button" id="plan-draft-save">Save these activities</button><button class="btn ghost" type="button" id="plan-draft-cancel">Discard</button></div></div>';
  }
  function readDraftRota() {
    return Array.prototype.map.call(document.querySelectorAll("#rota-draft .draft-week"), (row, i) => {
      const start = (row.querySelector(".draft-start") || {}).value || "";
      const end = (row.querySelector(".draft-end") || {}).value || "";
      const split = (sel) => String((row.querySelector(sel) || {}).value || "").split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
      return { id: (window._rotaDraft[i] && window._rotaDraft[i].id) || ("w" + Date.now() + "-" + i), week: i + 1, start: start, end: end, label: start && end ? prettyRange(start, end) : ("Week " + (i + 1)), day: split(".draft-day"), night: split(".draft-night") };
    });
  }
  function readDraftPlanner() {
    return Array.prototype.map.call(document.querySelectorAll("#plan-draft .draft-week"), (row, i) => ({
      id: (window._planDraft[i] && window._planDraft[i].id) || ("p" + Date.now() + "-" + i),
      date: (row.querySelector(".draft-date") || {}).value || "",
      title: String((row.querySelector(".draft-title") || {}).value || "").trim(),
      kind: (window._planDraft[i] && window._planDraft[i].kind) || "academic"
    })).filter((p) => p.date && p.title);
  }
  function bindPhotoInputs(fileIds, previewId, storeKey) {
    fileIds.forEach((id) => {
      const input = document.getElementById(id);
      if (!input) return;
      input.onchange = () => {
        const file = input.files && input.files[0];
        const preview = document.getElementById(previewId);
        const reason = photoRejectReason(file);
        if (reason) {
          window[storeKey] = null;
          if (window[storeKey + "Url"]) {
            try { URL.revokeObjectURL(window[storeKey + "Url"]); } catch (e) {}
          }
          window[storeKey + "Url"] = "";
          if (preview) { preview.hidden = true; preview.textContent = ""; }
          input.value = "";
          alert(reason);
          return;
        }
        window[storeKey] = file;
        if (window[storeKey + "Url"]) {
          try { URL.revokeObjectURL(window[storeKey + "Url"]); } catch (e) {}
        }
        const url = URL.createObjectURL(file);
        window[storeKey + "Url"] = url;
        if (preview) {
          preview.hidden = false;
          preview.textContent = "";
          const img = document.createElement("img");
          img.src = url;
          img.alt = "Attached sheet";
          preview.appendChild(img);
        }
      };
    });
  }
  function loadTesseract() {
    return new Promise((resolve, reject) => {
      if (window.Tesseract) return resolve(window.Tesseract);
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      s.integrity = "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F";
      s.crossOrigin = "anonymous";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => reject(new Error("Could not load the photo reader"));
      document.head.appendChild(s);
    });
  }
  function todayISO() {
    const d = new Date();
    const local = new Date(d.getTime() + (d.getTimezoneOffset() + 180) * 60000);
    return local.toISOString().slice(0, 10);
  }
  function parseISO(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  function fmtLong(iso) {
    return parseISO(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function addDays(iso, n) {
    const d = parseISO(iso);
    d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  }
  function daysUntil(iso) {
    return Math.round((parseISO(iso) - parseISO(todayISO())) / 86400000);
  }
  function currentWeek() {
    const t = todayISO();
    return state.weeks.find((w) => w.start <= t && t <= w.end) || null;
  }
  function aliases(u) {
    const names = [u && u.name];
    const userName = String((u && u.username) || "").toLowerCase();
    if (userName === "kenneth") names.push("Katende Kenneth", "Katende Kenneth John");
    if (userName === "arch" || userName === "akampwera.arc") names.push("Akampwera Arc");
    return names.filter(Boolean);
  }
  function onTeam(list, u) {
    const names = aliases(u || user).map((n) => String(n).toLowerCase());
    return (list || []).some((n) => {
      const ln = String(n || "").toLowerCase();
      return names.some((a) => a === ln || a.includes(ln) || ln.includes(a));
    });
  }
  function isDeveloper(u) {
    return isSuper(u || user);
  }
  function isHeadTeacher(u) {
    return isEditor(u || user);
  }
  function canOpenChat(w, shift, u) {
    const who = u || user;
    if (!w) return false;
    return canAccessDutyRoom(w, shift, who);
  }
  function fmtClock(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString("en-GB", {
        weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
        hour12: false, timeZone: "Africa/Kampala"
      });
    } catch (e) {
      return String(iso).slice(11, 16);
    }
  }
  function shortWeekLabel(w) {
    if (!w) return "";
    if (!w.start || !w.end) return "Week " + w.week;
    const a = parseISO(w.start);
    const b = parseISO(w.end);
    return "Week " + w.week + " · " + a.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " – " + b.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  }
  function longWeekLabel(w) {
    if (!w) return "";
    if (!w.start || !w.end) return "Week " + w.week;
    const a = parseISO(w.start);
    const b = parseISO(w.end);
    return "Week " + w.week + " · " + a.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " – " + b.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
  function weekIsPublished(w) {
    const term = activeTerm();
    if (!term || !w) return false;
    const snap = window._cloudSnap && window._cloudSnap[term.id];
    if (!snap || !Array.isArray(snap.weeks) || !snap.weeks.length) return false;
    const cloudId = cloudWeekId(term.id, w.id);
    return snap.weeks.indexOf(cloudId) !== -1 || snap.weeks.indexOf(w.id) !== -1;
  }
  function canAccessDutyRoom(w, shift, u) {
    const who = u || user;
    if (!who || !w || (shift !== "day" && shift !== "night")) return false;
    if (isEditor(who)) return true;
    if (!weekIsPublished(w)) return true;
    return onTeam(shift === "night" ? w.night : w.day, who);
  }
  function weekShiftsFor(w, u) {
    const who = u || user;
    const out = [];
    if (!w) return out;
    if (canAccessDutyRoom(w, "day", who)) out.push("day");
    if (canAccessDutyRoom(w, "night", who)) out.push("night");
    return out;
  }
  function deskWeeksOffered(u) {
    const who = u || user;
    const weeks = state.weeks || [];
    if (isEditor(who)) return weeks;
    return weeks.filter((w) => weekShiftsFor(w, who).length > 0);
  }
  function dutiesFor(u) {
    const names = aliases(u);
    const hits = [];
    for (const w of state.weeks) {
      if (names.some((n) => w.day.includes(n))) hits.push({ ...w, shift: "Day" });
      if (names.some((n) => w.night.includes(n))) hits.push({ ...w, shift: "Night" });
    }
    return hits;
  }
  function nextDuty(list) {
    const t = todayISO();
    return list.find((d) => d.end >= t) || null;
  }
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function safeMediaUrl(url) {
    const s = String(url || "");
    if (s.indexOf("blob:") === 0) return s;
    try {
      const parsed = new URL(s, location.origin);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.href;
    } catch (e) {}
    return "";
  }
  function safeChatHref(raw) {
    const decoded = String(raw || "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
    try {
      const parsed = new URL(decoded);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      return escapeHtml(parsed.href);
    } catch (e) {
      return "";
    }
  }
  const COMMON_PASSWORDS = {
    password: 1, password1: 1, password12: 1, password123: 1, password1234: 1,
    "12345678": 1, "123456789": 1, "1234567890": 1, "12345678910": 1,
    plustwo: 1, plustwo1: 1, plustwo12: 1, plustwo123: 1, p2desk: 1, p2desk123: 1,
    school: 1, school123: 1, teacher: 1, teacher1: 1, teacher12: 1, teacher123: 1,
    bushenyi: 1, bushenyi1: 1, bushenyi12: 1, qwerty: 1, qwerty123: 1, qwertyuiop: 1,
    letmein: 1, welcome: 1, welcome1: 1, admin123: 1, dutodesk: 1, dutydesk: 1, staffdesk: 1, staffdesk1: 1,
    iloveyou: 1, abc12345: 1, "11111111": 1, "00000000": 1
  };
  function passwordStrengthError(password, username) {
    const v = String(password || "");
    const u = String(username || "").toLowerCase();
    if (v.length < 10) return "Use at least 10 characters.";
    if (v.length > 72) return "Keep the password to 72 characters or fewer.";
    if (u && v.toLowerCase().indexOf(u) !== -1) return "Do not put the username in the password.";
    if (COMMON_PASSWORDS[v.toLowerCase()]) return "That password is too common. Choose a different one.";
    return "";
  }
  async function sha1Hex(text) {
    const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(String(text || "")));
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  async function passwordBreachError(password) {
    try {
      const hash = await sha1Hex(password);
      const prefix = hash.slice(0, 5);
      const suffix = hash.slice(5);
      const res = await fetch("https://api.pwnedpasswords.com/range/" + prefix, {
        headers: { "Add-Padding": "true" }
      });
      if (!res.ok) return "";
      const body = await res.text();
      const hit = body.split(/\r?\n/).some((line) => String(line).split(":")[0].trim().toUpperCase() === suffix);
      return hit ? "This password has appeared in a data breach. Choose a different password." : "";
    } catch (e) {
      return "";
    }
  }
  async function newPasswordError(password, username) {
    const local = passwordStrengthError(password, username);
    if (local) return local;
    return passwordBreachError(password);
  }
  function safeBlobUrl(url) {
    const s = String(url || "");
    return s.indexOf("blob:") === 0 ? s : "";
  }
  function photoRejectReason(file) {
    if (!file) return "Choose a photo first.";
    const type = String(file.type || "").toLowerCase();
    const name = String(file.name || "").toLowerCase();
    const imageType = type.indexOf("image/") === 0;
    const imageName = /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/.test(name);
    if (type && !imageType) return "Use a photo (JPEG, PNG, WebP or HEIC).";
    if (!type && name && !imageName) return "Use a photo (JPEG, PNG, WebP or HEIC).";
    if (file.size > MAX_PHOTO_BYTES) return "That photo is larger than 10 MB. Choose a smaller picture.";
    return "";
  }
  function loginLockState() {
    try { return JSON.parse(sessionStorage.getItem(LOCK_KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function loginWaitMs() {
    return Math.max(0, Number(loginLockState().until || 0) - Date.now());
  }
  function noteLoginFailure() {
    const stateNow = loginLockState();
    const fails = Number(stateNow.fails || 0) + 1;
    const wait = fails < 5 ? 0 : Math.min(15 * 60 * 1000, 1000 * Math.pow(2, fails - 5));
    sessionStorage.setItem(LOCK_KEY, JSON.stringify({ fails: fails, until: Date.now() + wait }));
    return wait;
  }
  function clearLoginFailures() {
    sessionStorage.removeItem(LOCK_KEY);
  }
  function route() {
    const h = (location.hash || "#/").replace(/^#/, "");
    return h.startsWith("/") ? h : "/" + h;
  }
  function go(path) {
    location.hash = "#" + path;
  }

  function download(filename, text, type) {
    const blob = new Blob([text], { type: type || "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  function icsEscape(text) {
    return String(text).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  }
  function icsStamp() {
    const d = new Date();
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
  }
  function vevent({ uid, start, end, title, desc, alarms }) {
    const lines = [
      "BEGIN:VEVENT",
      "UID:" + uid,
      "DTSTAMP:" + icsStamp(),
      "DTSTART;VALUE=DATE:" + start.replace(/-/g, ""),
      "DTEND;VALUE=DATE:" + end.replace(/-/g, ""),
      "SUMMARY:" + icsEscape(title),
      "DESCRIPTION:" + icsEscape(desc),
      "LOCATION:" + icsEscape(SCHOOL.fullName)
    ];
    (alarms || []).forEach((a) => {
      lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsEscape(a.desc), "TRIGGER:" + a.trigger, "END:VALARM");
    });
    lines.push("END:VEVENT");
    return lines.join("\r\n");
  }
  function buildIcs(person) {
    const duties = dutiesFor(person);
    const events = [];
    duties.forEach((d) => {
      events.push(vevent({
        uid: "duty-" + d.id + "-" + d.shift + "-" + person.id + "@plustwo.dutodesk",
        start: d.start, end: addDays(d.end, 1),
        title: d.shift + " duty · Week " + d.week + " · " + SCHOOL.name,
        desc: person.name + " is on " + d.shift.toLowerCase() + " duty.\nWeek " + d.week + ": " + d.label + "\nDuty head: " + (d.shift === "Day" ? orderTeam(d.day)[0] : orderTeam(d.night)[0]) + "\nTeam: " + orderTeam(d.shift === "Day" ? d.day : d.night).join(", ") + "\n" + SCHOOL.motto,
        alarms: [
          { trigger: "-PT24H", desc: "Reminder 1: duty week begins tomorrow" },
          { trigger: "-PT19H", desc: "Reminder 2: duty week begins tomorrow" },
          { trigger: "-PT13H", desc: "Reminder 3: duty week begins tomorrow" }
        ]
      }));
      events.push(vevent({
        uid: "prep-" + d.id + "-" + d.shift + "-" + person.id + "@plustwo.dutodesk",
        start: addDays(d.start, -1), end: d.start,
        title: "Prepare · " + d.shift + " duty starts tomorrow (Week " + d.week + ")",
        desc: "Three reminders today before your duty week begins.",
        alarms: [
          { trigger: "-PT11H", desc: "Morning reminder — duty week starts tomorrow" },
          { trigger: "-PT6H", desc: "Midday reminder — duty week starts tomorrow" },
          { trigger: "-PT0H", desc: "Evening reminder — duty week starts tomorrow" }
        ]
      }));
    });
    state.planner.forEach((p) => {
      events.push(vevent({
        uid: "plan-" + p.id + "@plustwo.dutodesk",
        start: p.date, end: addDays(p.date, 1),
        title: p.title + " · " + SCHOOL.name,
        desc: activeTerm().label + " · " + SCHOOL.motto,
        alarms: [{ trigger: "-PT16H", desc: p.title }]
      }));
    });
    return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Plus Two High School//StaffDesk//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH","X-WR-CALNAME:StaffDesk · " + person.name,"X-WR-TIMEZONE:Africa/Kampala", events.join("\r\n"), "END:VCALENDAR"].join("\r\n");
  }
  function googleUrl(title, start, end, details) {
    const dates = start.replace(/-/g, "") + "/" + addDays(end || start, 1).replace(/-/g, "");
    const p = new URLSearchParams({ action: "TEMPLATE", text: title, dates, details: details || "", location: SCHOOL.fullName });
    return "https://calendar.google.com/calendar/render?" + p.toString();
  }

  function orderTeam(list) {
    const clean = (list || []).filter(Boolean);
    if (!clean.length) return [];
    const head = clean[0];
    const rest = clean.slice(1).filter((n) => n !== head).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    return [head, ...rest];
  }
  function chips(list, mine) {
    return '<div class="people">' + orderTeam(list).map((n, i) =>
      '<span class="person' + (i === 0 ? " head" : "") + (n === mine ? " me" : "") + '">' + escapeHtml(n) + (i === 0 ? " · head" : "") + "</span>"
    ).join("") + "</div>";
  }

  function navLink(path, label) {
    return '<a href="#' + path + '" class="' + (route() === path ? "active" : "") + '">' + label + "</a>";
  }

  function deskWeek() {
    const id = window._deskWeekId;
    const chosen = state.weeks.find((w) => w.id === id);
    if (chosen) return chosen;
    const offered = deskWeeksOffered(user);
    const current = currentWeek();
    if (current && offered.some((w) => w.id === current.id)) return current;
    return offered[0] || current || state.weeks[0] || null;
  }
  const NOTE_CATS = ["Visitors", "Incidents", "Sick students", "General"];
  const ATTACH_BUCKET = "duty-attachments";
  const ATTACH_MAX = 10 * 1024 * 1024;
  const ATTACH_MIME = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "application/pdf": "pdf" };
  const AV_COLORS = ["#c0561a", "#1f6fb2", "#b83280", "#6b46c1", "#0f766e", "#b45309", "#be123c", "#1d4ed8"];
  const CAT_STYLE = {
    Visitors: { color: "#1f5fa8", bg: "#e6effa", dot: "#1f5fa8" },
    Incidents: { color: "#b42318", bg: "#fbe9e7", dot: "#b42318" },
    "Sick students": { color: "#a8650a", bg: "#fdf1dc", dot: "#a8650a" },
    General: { color: "#3d4a43", bg: "#eef2ef", dot: "#5f6f66" }
  };
  function logTab() {
    return window._logTab === "notes" ? "notes" : "chat";
  }
  function hashColor(key) {
    const s = String(key || "");
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AV_COLORS[h % AV_COLORS.length];
  }
  function kampalaDate(iso) {
    try {
      return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Kampala" });
    } catch (e) {
      return String(iso || "").slice(0, 10);
    }
  }
  function fmtTime(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Kampala" });
    } catch (e) {
      return String(iso).slice(11, 16);
    }
  }
  function dayChipLabel(iso) {
    const today = todayISO();
    const d = parseISO(iso);
    const short = d.toLocaleDateString("en-GB", { weekday: "short" }) + ", " + d.getDate() + " " + d.toLocaleDateString("en-GB", { month: "short" });
    if (iso === today) return "Today · " + short;
    if (iso === addDays(today, -1)) return "Yesterday · " + short;
    return short;
  }
  function formatChatHtml(text) {
    const escaped = escapeHtml(text);
    return escaped.replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, function (url) {
      const href = safeChatHref(url);
      if (!href) return url;
      return '<a href="' + href + '" target="_blank" rel="noopener noreferrer">' + url + "</a>";
    });
  }
  function parseNoteBody(body) {
    const raw = String(body || "");
    const m = raw.match(/^\[(Visitors|Incidents|Sick students|General)\]\s*([\s\S]*)$/);
    if (m) return { cat: m[1], text: m[2] };
    const low = raw.toLowerCase();
    if (/\b(visitor|parent|guardian|guest)s?\b/.test(low)) return { cat: "Visitors", text: raw };
    if (/\b(incident|broke|broken|crack|fight|injur|accident|theft)\b/.test(low)) return { cat: "Incidents", text: raw };
    if (/\b(sick|sick bay|unwell|fever|clinic|nurse)\b/.test(low)) return { cat: "Sick students", text: raw };
    return { cat: "General", text: raw };
  }
  function packNoteBody(cat, text) {
    const label = NOTE_CATS.indexOf(cat) !== -1 ? cat : "General";
    return "[" + label + "] " + String(text || "").trim();
  }
  function staffByUsername(username) {
    const u = String(username || "").toLowerCase();
    return (state.staff || []).find((s) => String(s.username || "").toLowerCase() === u) || null;
  }
  function roleTagFor(name, username, team) {
    const head = orderTeam(team)[0];
    if (head && (name === head || (staffByUsername(username) && aliases(staffByUsername(username)).indexOf(head) !== -1))) return "Duty head";
    const st = staffByUsername(username);
    if (st && st.title && st.title !== "Teacher" && st.title !== "Staff") return st.title;
    return "";
  }
  function missingSchema(error) {
    const msg = String((error && (error.message || error.code || error.statusCode)) || "").toLowerCase();
    return /42p01|42703|pgrst20[045]|schema cache|does not exist|could not find|attachment_/.test(msg);
  }
  function newUuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      const r = Math.random() * 16 | 0;
      return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }
  function avatarHtml(name, username, size) {
    return '<span class="dl-av' + (size === "sm" ? " sm" : "") + '" style="background:' + hashColor(username || name) + '">' + avatarInner(name, username) + "</span>";
  }
  function isImageType(type) {
    return String(type || "").indexOf("image/") === 0;
  }
  function attachChipHtml(row) {
    if (!row || !row.attachment_path) return "";
    const name = escapeHtml(row.attachment_name || "Attachment");
    if (isImageType(row.attachment_type)) {
      return '<button type="button" class="dl-thumb" data-path="' + escapeHtml(row.attachment_path) + '" data-name="' + name + '"><img alt="' + name + '" data-signed="' + escapeHtml(row.attachment_path) + '"></button>';
    }
    return '<button type="button" class="dl-file" data-path="' + escapeHtml(row.attachment_path) + '" data-name="' + name + '"><span>PDF</span>' + name + "</button>";
  }
  const CHAT_EDIT_MS = 15 * 60 * 1000;
  const HIDDEN_CHAT_KEY = "p2-dutodesk-chat-hidden";
  const ICON_EDIT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14.5 7.5l3 3"/></svg>';
  const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>';
  const ICON_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg>';
  const ICON_TRASH_ME = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/></svg>';
  const ICON_TICK = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 20.5V14l12-2l-12-2V3.5L22 12z"/></svg>';
  const ICON_BAN = '<svg class="ban" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>';
  const ICON_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  function chatMutateReady() {
    return window._deskChatMutateReady === true;
  }
  function missingRpc(error) {
    const msg = String((error && (error.message || error.code || error.statusCode)) || "").toLowerCase();
    return missingSchema(error) || /pgrst202|42883|could not find the function|function .* does not exist/.test(msg);
  }
  function localHiddenIds() {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN_CHAT_KEY) || "[]");
      return Array.isArray(raw) ? raw.map(String) : [];
    } catch (e) {
      return [];
    }
  }
  function rememberHiddenId(id) {
    const ids = localHiddenIds();
    if (ids.indexOf(String(id)) === -1) ids.push(String(id));
    localStorage.setItem(HIDDEN_CHAT_KEY, JSON.stringify(ids));
  }
  function hiddenChatIds() {
    const ids = {};
    localHiddenIds().forEach((id) => { ids[id] = true; });
    (window._deskHiddenIds || []).forEach((id) => { ids[String(id)] = true; });
    return ids;
  }
  function isOwnChat(msg) {
    return !!(msg && user && msg.author_username === user.username);
  }
  function chatAgeMs(msg) {
    const stamp = msg && msg.created_at ? new Date(msg.created_at).getTime() : 0;
    return stamp ? Date.now() - stamp : CHAT_EDIT_MS + 1;
  }
  function canEditChat(msg) {
    return chatMutateReady() && isOwnChat(msg) && !msg.deleted_at && !msg._pending && !msg._failed && chatAgeMs(msg) < CHAT_EDIT_MS;
  }
  function canDeleteChat(msg) {
    return chatMutateReady() && msg && !msg._pending && !msg._failed && (isOwnChat(msg) || isAdmin(user));
  }
  function canCopyChat(msg) {
    return !!(msg && !msg.deleted_at && String(msg.body || "").trim());
  }
  function deletedByAdmin(msg) {
    if (!msg || !msg.deleted_at || !msg.deleted_by) return false;
    const author = staffByUsername(msg.author_username);
    if (author && author.authId) return String(msg.deleted_by) !== String(author.authId);
    if (user && isOwnChat(msg) && user.authId) return String(msg.deleted_by) !== String(user.authId);
    return true;
  }
  function deletedBubbleHtml(msg, mid) {
    const admin = deletedByAdmin(msg);
    return '<div class="dl-b deleted' + (mid || "") + '" data-id="' + escapeHtml(msg.id || "") + '">' + ICON_BAN +
      "<span>" + (admin ? "This message was removed by an admin" : "This message was deleted") + "</span></div>";
  }
  function findChatMsg(id) {
    const rows = (window._deskChats || []).concat(window._pendingChat || []);
    return rows.find((m) => String(m.id) === String(id)) || null;
  }
  function closeChatOverlays() {
    document.querySelectorAll(".chat-scrim, .lp-layer, .del-sheet").forEach((el) => el.remove());
    document.querySelectorAll(".dl-grp.lp-target, .dl-grp.del-target").forEach((el) => {
      el.classList.remove("lp-target");
      el.classList.remove("del-target");
    });
    window._chatMenuId = null;
    window._chatDeleteId = null;
  }
  function editBarHtml() {
    const edit = window._chatEdit;
    if (!edit) return "";
    return '<div class="edit-bar" id="chat-edit-bar"><span class="edit-ico">' + ICON_EDIT + '</span><div class="edit-copy"><b>Editing message</b><span>' +
      escapeHtml(edit.original || "") + '</span></div><button type="button" class="edit-x" id="chat-edit-cancel" aria-label="Cancel editing">✕</button></div>';
  }
  function logShiftState(w) {
    const myShifts = weekShiftsFor(w, user);
    const canNotesDay = canAccessDutyRoom(w, "day", user);
    const canNotesNight = canAccessDutyRoom(w, "night", user);
    const showDay = canNotesDay;
    const showNight = canNotesNight;
    const defaultShift = myShifts[0] || (isEditor(user) ? "day" : "");
    if (!window._deskShift) window._deskShift = defaultShift;
    if (window._deskShift === "day" && !showDay && showNight) window._deskShift = "night";
    if (window._deskShift === "night" && !showNight && showDay) window._deskShift = "day";
    const shift = window._deskShift || defaultShift;
    const allowed = canAccessDutyRoom(w, shift, user);
    return {
      shift: shift,
      showDay: showDay,
      showNight: showNight,
      canChat: allowed && canOpenChat(w, shift, user),
      canNotes: allowed && (shift === "day" ? canNotesDay : canNotesNight),
      otherTeam: !allowed,
      team: shift === "night" ? w.night : w.day
    };
  }
  function shiftSwitchHtml(st) {
    if (!st.showDay && !st.showNight) return "";
    return '<div class="dl-shift">' +
      (st.showDay ? '<button type="button" class="' + (st.shift === "day" ? "on" : "") + '" id="shift-day">Day</button>' : "") +
      (st.showNight ? '<button type="button" class="' + (st.shift === "night" ? "on" : "") + '" id="shift-night">Night</button>' : "") +
      "</div>";
  }
  function weekSelectHtml(w, compact) {
    const offered = deskWeeksOffered(user);
    const extra = w && !offered.some((x) => x.id === w.id)
      ? '<option value="' + escapeHtml(w.id) + '" selected disabled>' + (compact ? "W" : "Week ") + escapeHtml(String(w.week)) + "</option>"
      : "";
    return '<label class="dl-week' + (compact ? " compact" : "") + '"><span class="sr-only">Week</span><select id="desk-week">' +
      extra +
      offered.map((x) => '<option value="' + escapeHtml(x.id) + '"' + (x.id === w.id ? " selected" : "") + ">" + (compact ? "W" : "Week ") + escapeHtml(String(x.week)) + "</option>").join("") +
      "</select></label>";
  }
  function teamHeadHtml(w, st) {
    const members = orderTeam(st.team);
    const shown = members.slice(0, 2);
    const extra = members.length - shown.length;
    const online = window._deskOnline || [];
    return '<div class="dl-head">' +
      '<div class="dl-avs">' + shown.map((n) => {
        const stf = (state.staff || []).find((s) => aliases(s).indexOf(n) !== -1);
        return avatarHtml(n, stf && stf.username, "sm");
      }).join("") + (extra > 0 ? '<span class="dl-av sm more">+' + extra + "</span>" : "") + "</div>" +
      '<div class="dl-head-copy"><b>' + (st.shift === "night" ? "Night" : "Day") + " team · Week " + escapeHtml(String(w.week)) + "</b>" +
      "<span>" + members.length + " member" + (members.length === 1 ? "" : "s") +
      (online.length ? " · " + online.length + " online" : "") + "</span>" +
      "</div>" + weekSelectHtml(w, true) + shiftSwitchHtml(st) + "</div>";
  }
  function sundayReportHtml(w, shift, notes) {
    const team = shift === "night" ? w.night : w.day;
    const members = orderTeam(team);
    const groups = {};
    NOTE_CATS.forEach((c) => { groups[c] = []; });
    (notes || []).slice().sort((a, b) => String(a.note_date).localeCompare(String(b.note_date)) || String(a.created_at).localeCompare(String(b.created_at))).forEach((n) => {
      const parsed = parseNoteBody(n.body);
      groups[parsed.cat].push({ n: n, text: parsed.text });
    });
    const sections = NOTE_CATS.filter((c) => groups[c].length).map((c) => {
      const style = CAT_STYLE[c];
      const rows = groups[c].map((hit) => {
        const when = parseISO(hit.n.note_date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
        return '<div class="dl-ent"><span class="bl">•</span><p>' + formatChatHtml(hit.text) +
          (hit.n.attachment_name ? '<span class="who">' + escapeHtml(hit.n.attachment_name) + "</span>" : "") +
          '<span class="who">' + escapeHtml(when) + " · " + escapeHtml(fmtTime(hit.n.created_at)) + " · " + escapeHtml(hit.n.author_name) + "</span></p></div>";
      }).join("");
      return '<section class="dl-sec"><h4><i style="background:' + style.dot + '"></i>' + escapeHtml(c) + "<em>" + groups[c].length + (groups[c].length === 1 ? " entry" : " entries") + "</em></h4>" + rows + "</section>";
    }).join("");
    return '<article class="dl-report" id="sunday-report">' +
      '<header class="dl-rh"><div class="k">' + escapeHtml(SCHOOL.fullName.toUpperCase()) + "</div><h2>Sunday Duty Report</h2>" +
      '<div class="sub">Week ' + escapeHtml(String(w.week)) + " · " + escapeHtml(activeTerm().label) + "</div></header>" +
      '<dl class="dl-meta"><dt>Team</dt><dd>' + (shift === "night" ? "Night" : "Day") + " team · " + members.length + " member" + (members.length === 1 ? "" : "s") + "</dd>" +
      "<dt>Duty head</dt><dd>" + escapeHtml(members[0] || "—") + "</dd>" +
      "<dt>Compiled by</dt><dd>" + escapeHtml(user.name) + " · " + escapeHtml(fmtLong(todayISO())) + "</dd></dl>" +
      (sections || '<p class="hint" style="padding:12px 16px">No notes for this week yet.</p>') +
      '<div class="dl-acts no-print"><button type="button" class="a1" id="print-report">Print</button><button type="button" class="a2" id="share-report">Share</button></div>' +
      "</article>";
  }
  function logView() {
    const w = deskWeek();
    if (!w) {
      return emptyStateHtml("No published week", "Publish a rota first, then this page can hold the week chat and daily notes.", isEditor(user) ? '<button type="button" class="btn" id="publish-rota">Publish this rota</button>' : "");
    }
    window._deskWeekId = w.id;
    const st = logShiftState(w);
    const tab = logTab();
    const locked = (st.otherTeam || (!st.canNotes && !st.canChat))
      ? '<div class="dl-other-wrap">' + weekSelectHtml(w, false) +
        '<div class="card dl-other-team"><h2>This is another team\'s log</h2><p>You can open the Duty log for the weeks and shifts you are on. Ask the duty office if you need a different room.</p></div></div>'
      : "";
    const attachOk = window._deskAttachReady === true && window._deskBucketReady === true;
    const chatPane = !st.canChat
      ? '<p class="hint">Chat is only for this ' + escapeHtml(st.shift) + " team. The developer can open both rooms.</p>"
      : teamHeadHtml(w, st) +
        '<div class="dl-msgs" id="chat-log"></div>' +
        '<button type="button" class="dl-jump" id="chat-jump" hidden>New messages</button>' +
        '<form class="dl-comp' + (window._chatEdit ? " is-editing" : "") + '" id="chat-form">' +
          editBarHtml() +
          '<div class="dl-comp-box">' +
            '<textarea name="body" id="chat-body" maxlength="500" rows="1" placeholder="Message the ' + (st.shift === "night" ? "Night" : "Day") + ' team" autocomplete="off"></textarea>' +
            (attachOk && !window._chatEdit ? '<label class="dl-clip" title="Attach a photo or PDF"><input type="file" id="chat-file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" hidden><span aria-hidden="true">📎</span></label>' : "") +
            '<button class="dl-send' + (window._chatEdit ? " save" : "") + '" id="chat-send" type="submit" disabled aria-label="' + (window._chatEdit ? "Save edit" : "Send") + '">' + (window._chatEdit ? ICON_TICK : ICON_SEND) + "</button>" +
          "</div>" +
          '<p class="dl-attach-name" id="chat-attach-name" hidden></p>' +
        "</form>";
    const noteFormOpen = !!window._noteFormOpen;
    const notesPane = !st.canNotes ? "" :
      '<div class="dl-nhead"><div><h2>Duty notes</h2><p>' + (st.shift === "night" ? "Night" : "Day") + " team · visible to this team and the Headteacher</p></div>" +
      '<div class="dl-nhead-side">' + weekSelectHtml(w) + shiftSwitchHtml(st) + "</div></div>" +
      (noteFormOpen
        ? '<form class="dl-form" id="note-form"><h3>Add note</h3>' +
          '<div class="dl-chips" id="note-cats">' + NOTE_CATS.map((c, i) => '<button type="button" class="dl-chip' + ((window._noteCat || "Visitors") === c ? " on" : "") + '" data-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + "</button>").join("") + "</div>" +
          '<textarea name="body" maxlength="3900" placeholder="Write what happened…" required></textarea>' +
          (attachOk ? '<label class="dl-note-file">Attach photo or PDF<input type="file" id="note-file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"></label>' : "") +
          '<div class="dl-frow"><label class="d"><input type="date" name="date" value="' + todayISO() + '" min="' + escapeHtml(w.start) + '" max="' + escapeHtml(w.end) + '"> ' + escapeHtml(dayChipLabel(todayISO())) + "</label>" +
          '<button class="save" type="submit">Save note</button></div><p class="ok" id="note-ok"></p></form>'
        : "") +
      '<div id="notes-log"></div>' +
      '<div class="dl-compile no-print"><button class="btn gold" id="compile-report" type="button">Compile Sunday report</button></div>' +
      (window._reportOpen ? sundayReportHtml(w, st.shift, window._deskNotes || []) : "") +
      (!noteFormOpen ? '<button type="button" class="dl-fab" id="add-note-fab"><span>+</span>Add note</button>' : "");
    return '<div class="log-page' + (tab === "chat" ? " is-chat" : " is-notes") + '" id="' + (tab === "notes" ? "sec-notes" : "sec-chat") + '">' +
      (st.canChat && tab === "chat" ? '<div class="push-card" id="push-card" hidden><div><strong>Get alerts for new messages</strong><span>Your phone tells you when your team chat has a new message, even when StaffDesk is closed.</span></div><button class="btn small" id="push-on" type="button">Turn on</button></div>' : "") +
      (locked || (tab === "chat" ? chatPane : notesPane)) +
      '<div class="dl-lightbox" id="attach-view" hidden><button type="button" class="dl-lightbox-x" id="attach-close" aria-label="Close">×</button><img alt="" id="attach-full"></div>' +
      '<div class="dl-seen-pop" id="seen-pop" hidden></div>' +
      "</div>";
  }
  function datesInWeek(w) {
    const out = [];
    if (!w || !w.start || !w.end) return out;
    let d = w.start;
    while (d <= w.end) {
      out.push(d);
      d = addDays(d, 1);
    }
    return out;
  }
  function compileDutyReport(w, shift, notes) {
    const team = shift === "night" ? w.night : w.day;
    const days = datesInWeek(w);
    const lines = [];
    lines.push(SCHOOL.fullName);
    lines.push("WEEK DUTY REPORT");
    lines.push((shift === "night" ? "NIGHT" : "DAY") + " DUTY  ·  Week " + w.week + "  ·  " + w.label);
    lines.push("Term: " + activeTerm().label);
    lines.push("Team: " + orderTeam(team).join(", "));
    lines.push("Duty head: " + (orderTeam(team)[0] || "—"));
    lines.push("Prepared: " + fmtLong(todayISO()) + " by " + user.name);
    lines.push("");
    days.forEach((iso) => {
      lines.push(fmtLong(iso).toUpperCase());
      const hits = (notes || []).filter((n) => n.note_date === iso).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      if (!hits.length) lines.push("No record entered.");
      hits.forEach((n) => {
        const parsed = parseNoteBody(n.body);
        lines.push("- " + n.author_name + ": " + parsed.text + (n.attachment_name ? " [" + n.attachment_name + "]" : ""));
      });
      lines.push("");
    });
    lines.push("Compiled from StaffDesk daily records so the Sunday book is not written from memory.");
    lines.push(SCHOOL.motto);
    return lines.join("\n");
  }

  function loginView() {
    const svg = (size, body, extra) =>
      '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false" ' + (extra || 'fill="currentColor"') + ">" + body + "</svg>";
    const stroke = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
    const I = {
      users: svg(38, '<circle cx="9" cy="8" r="3.6"/><path d="M2.5 19.5c0-3.4 2.9-5.6 6.5-5.6s6.5 2.2 6.5 5.6z"/><circle cx="17" cy="9" r="2.8"/><path d="M16.6 13.9c3 .2 5 2 5 4.9v.7h-4.2c0-2.2-.3-3.8-.8-5.6z"/>'),
      user: svg(28, '<circle cx="12" cy="7.5" r="4.2"/><path d="M3.8 21c0-4.4 3.6-7 8.2-7s8.2 2.6 8.2 7z"/>'),
      lock: svg(28, '<path d="M7 10V7.5a5 5 0 0 1 10 0V10h.5A2.5 2.5 0 0 1 20 12.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-7A2.5 2.5 0 0 1 6.5 10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/><circle cx="12" cy="16" r="1.6" fill="#fff" fill-opacity=".9"/>'),
      user24: svg(24, '<circle cx="12" cy="7.5" r="4.2"/><path d="M3.8 21c0-4.4 3.6-7 8.2-7s8.2 2.6 8.2 7z"/>'),
      lock24: svg(24, '<path d="M7 10V7.5a5 5 0 0 1 10 0V10h.5A2.5 2.5 0 0 1 20 12.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-7A2.5 2.5 0 0 1 6.5 10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/><circle cx="12" cy="16" r="1.6" fill="#fff" fill-opacity=".9"/>'),
      eyeOff: svg(24, '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20 20 4"/>', stroke),
      eye: svg(24, '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>', stroke),
      enter: svg(26, '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4"/><path d="M4 12h11M11 7.5 15.5 12 11 16.5"/>', stroke.replace('stroke-width="2"', 'stroke-width="2.2"')),
      phone: svg(40, '<rect x="6.5" y="2.5" width="11" height="19" rx="2.6"/><circle cx="12" cy="17.6" r=".9" fill="currentColor"/>', stroke.replace('stroke-width="2"', 'stroke-width="2.2"')),
      call: svg(26, '<path d="M6.6 3.5h2.9l1.6 4-2 1.5a11 11 0 0 0 5.9 5.9l1.5-2 4 1.6v2.9a2 2 0 0 1-2.2 2C10.9 19 5 13.1 4.6 5.7a2 2 0 0 1 2-2.2z"/>'),
      sun: svg(22, '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.9 1.9M16.8 16.8l1.9 1.9M18.7 5.3l-1.9 1.9M7.2 16.8l-1.9 1.9"/>', stroke),
      moon: svg(22, '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', stroke)
    };
    const dark = currentTheme() === "dark";
    return '<div class="lg-shell"><div class="lg-wrap">' +
      '<header class="lg-hero">' +
        '<img class="lg-badge" src="badge.jpg" alt="Plus Two High School badge">' +
        '<div class="lg-hero-text"><h1>StaffDesk</h1>' +
        '<p class="lg-school">' + SCHOOL.fullName + "</p>" +
        '<p class="lg-motto">Combine Efforts</p></div>' +
      "</header>" +
      '<div class="lg-frame"><span class="lg-glow" aria-hidden="true"><i></i></span><form class="lg-card' + (fpOn() ? " fp-on" : "") + '" id="login-form">' +
        '<h2 class="lg-title">' + I.users + "<span>Staff Login</span></h2>" +
        (fpOn() ? '<button class="lg-fp" id="fp-login" type="button">' + ICON.finger + '<span>Sign in with fingerprint</span></button><div class="lg-or lg-or-pw">or use your password</div>' : "") +
        '<p class="lg-intro">Staff desk for Plus Two High School, Bushenyi.<br>Sign in with the username and password issued by the school. Use your username, not an email address.</p>' +
        '<div class="lg-field"><label class="lg-label" for="login-user">' + I.user + "<span>Username</span></label>" +
          '<div class="lg-input">' + I.user24 + '<input id="login-user" name="username" placeholder="firstname.lastname" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" autofocus></div></div>' +
        '<div class="lg-field"><label class="lg-label" for="login-pass">' + I.lock + "<span>Password</span></label>" +
          '<div class="lg-input">' + I.lock24 + '<input type="password" name="password" id="login-pass" placeholder="School password" autocomplete="current-password">' +
          '<button type="button" class="lg-eye" id="pw-toggle" aria-label="Show password"><span class="lg-eye-icon">' + I.eyeOff + '</span><span class="lg-eye-label">Show</span></button></div></div>' +
        '<p class="error lg-error" id="login-error" role="alert"></p>' +
        '<button class="lg-submit" type="submit" id="login-submit">' + I.enter + '<span class="lg-submit-label">Enter the staff desk</span></button>' +
        '<div class="lg-or">OR</div>' +
        '<div class="lg-help">' + I.phone + '<div><strong>Forgotten your password?</strong><span>See the duty office.</span></div></div>' +
        '<button class="lg-install" id="install-btn" type="button">' + I.call + "<span>Install on this phone</span></button>" +
        '<button class="lg-theme" id="theme-btn" type="button">' + (dark ? I.sun : I.moon) + "<span>" + (dark ? "Use light mode" : "Use dark mode") + "</span></button>" +
      "</form></div>" +
      "</div></div>";
  }

  function yearChoices() {
    const years = [];
    for (let y = 2024; y <= 2035; y++) years.push(y);
    return years;
  }
  function ensureTerm(year, term) {
    const id = termId(year, term);
    const existing = (state.terms || []).find((x) => x.id === id);
    if (existing) return existing;
    const fresh = { id, year, term, label: termLabel(year, term), weeks: [], planner: [] };
    state.terms = [...(state.terms || []), fresh].sort((a, b) => a.year - b.year || a.term - b.term);
    return fresh;
  }
  function termPicker() {
    const t = activeTerm();
    return '<div class="term-picker">' +
      '<label><span>Year</span><select id="year-sel">' + yearChoices().map((y) => '<option value="' + y + '"' + (y === t.year ? " selected" : "") + ">" + y + "</option>").join("") + "</select></label>" +
      '<label><span>Term</span><select id="term-sel">' + [1, 2, 3].map((n) => '<option value="' + n + '"' + (n === t.term ? " selected" : "") + ">" + TERM_NAMES[n] + "</option>").join("") + "</select></label>" +
      "</div>";
  }
  function tabLink(path, label, icon, fill) {
    const on = route() === path;
    return '<a href="#' + path + '" class="tab' + (on ? " active" : "") + '" aria-current="' + (on ? "page" : "false") + '"><i class="tab-pill" aria-hidden="true"></i>' + (on && fill ? fill : icon || "") + '<span>' + label + "</span></a>";
  }
  function pagePills() {
    const path = route();
    if (path === "/rota") return [{ id: "sec-rota", label: "Full rota" }, { id: "sec-live", label: "This week" }];
    if (path === "/planner") return isEditor(user) ? [{ id: "sec-programme", label: "Programme" }, { id: "sec-add", label: "Add" }] : [{ id: "sec-programme", label: "Programme" }];
    if (path === "/calendar") return [{ id: "sec-month", label: "Month" }, { id: "sec-agenda", label: "Agenda" }];
    if (path === "/log") return [{ id: "sec-chat", label: "Chat" }, { id: "sec-notes", label: "Notes" }];
    if (path === "/news") return isEditor(user)
      ? [
        { id: "sec-inbox", label: "Announcements", hint: "Messages from admins", icon: ICON.bell },
        { id: "sec-compose", label: "Broadcast", hint: "Send to all staff", icon: ICON.message },
        { id: "sec-alerts", label: "Phone alerts", hint: "Turn on notifications", icon: ICON.bell }
      ]
      : [
        { id: "sec-inbox", label: "Announcements", hint: "Messages from admins", icon: ICON.bell },
        { id: "sec-alerts", label: "Phone alerts", hint: "Turn on notifications", icon: ICON.bell }
      ];
    if (path === "/admin") return [{ id: "sec-enter", label: "Enter duty" }, { id: "sec-scan", label: "Scan" }];
    if (path === "/control") return [{ id: "sec-staff", label: "Staff" }, { id: "sec-data", label: "Data" }];
    if (path === "/timetable") return [];
    return [{ id: "sec-overview", label: "My duty" }, { id: "sec-weeks", label: "My weeks" }, { id: "sec-cal", label: "Calendar" }];
  }
  function heroSlides() {
    const now = currentWeek();
    const upcoming = nextDuty(dutiesFor(user));
    const first = user && user.name ? user.name.split(" ")[0] : "Staff";
    const slides = [];
    const logWeek = route() === "/log" ? deskWeek() : null;
    slides.push({
      kicker: "Today",
      title: fmtLong(todayISO()),
      text: route() === "/log"
        ? (activeTerm().label + " · Duty log" + (logWeek ? " · Week " + logWeek.week : ""))
        : route() === "/timetable"
        ? (activeTerm().label + " · Timetable" + (ttTab() === "publish" ? " · Publishing" : ""))
        : (now ? ("On campus week " + now.week + " · " + now.label) : (activeTerm().label + " · no live duty week today"))
    });
    if (upcoming) {
      slides.push({
        kicker: "Next duty",
        title: "Week " + upcoming.week + " · " + upcoming.shift,
        text: upcoming.label
      });
    } else {
      slides.push({
        kicker: "Next duty",
        title: "No remaining week",
        text: "You are not on a remaining published week this term."
      });
    }
    slides.push({
      kicker: first,
      title: SCHOOL.name,
      text: SCHOOL.campus + " · " + activeTerm().label
    });
    return slides;
  }
  function missingTable(error) {
    const msg = String((error && (error.message || error.code)) || "").toLowerCase();
    return msg.indexOf("broadcast") !== -1 || msg.indexOf("schema cache") !== -1 || msg.indexOf("42p01") !== -1 || msg.indexOf("does not exist") !== -1;
  }
  async function loadBroadcasts() {
    const sb = sbClient();
    window._broadcasts = window._broadcasts || [];
    window._broadcastReads = window._broadcastReads || {};
    window._broadcastReady = false;
    window._broadcastMissing = false;
    if (!sb || !user) return;
    const list = await sb.from("broadcasts").select("id, title, body, category, sender_name, created_at").order("created_at", { ascending: false }).limit(50);
    if (list.error) {
      window._broadcastMissing = missingTable(list.error);
      window._broadcasts = [];
      return;
    }
    window._broadcasts = list.data || [];
    window._broadcastReady = true;
    const reads = await sb.from("broadcast_reads").select("broadcast_id");
    const map = {};
    (reads.data || []).forEach((r) => { map[r.broadcast_id] = true; });
    window._broadcastReads = map;
    window._unreadBroadcasts = window._broadcasts.filter((b) => !map[b.id]).length;
  }
  async function markBroadcastsRead() {
    const sb = sbClient();
    if (!sb || !user || !window._broadcasts || !window._broadcasts.length) return;
    const unread = window._broadcasts.filter((b) => !(window._broadcastReads || {})[b.id]);
    if (!unread.length) return;
    const rows = unread.map((b) => ({ broadcast_id: b.id, user_id: user.authId }));
    if (!user.authId) return;
    await sb.from("broadcast_reads").insert(rows);
    unread.forEach((b) => { window._broadcastReads[b.id] = true; });
    window._unreadBroadcasts = 0;
  }
  function newsView() {
    const items = window._broadcasts || [];
    const missing = window._broadcastMissing;
    const list = missing
      ? emptyStateHtml("Announcements are not ready", "Staff notices will appear here after the school server is updated.")
      : (!items.length ? emptyStateHtml("No staff broadcasts yet", isEditor(user) ? "Send the first notice from Broadcast below." : "When the duty office sends a notice, it will appear here.") : items.map((b) => {
        const unread = !(window._broadcastReads || {})[b.id];
        return '<article class="announce-item' + (unread ? " unread" : "") + '"><div class="announce-meta">' + escapeHtml(b.category || "General") + " · " + escapeHtml(b.sender_name || "Duty office") + " · " + escapeHtml(fmtClock(b.created_at)) + "</div><h3>" + escapeHtml(b.title) + "</h3><p>" + escapeHtml(b.body) + "</p></article>";
      }).join(""));
    const composer = isEditor(user)
      ? '<form class="card" id="broadcast-form"><h3>Broadcast to all staff</h3><p class="hint">Every staff member sees this in Announcements. Phones with alerts on also get a notification.</p>' +
        '<label class="field"><span>Title</span><input name="title" maxlength="80" required placeholder="Staff meeting on Friday"></label>' +
        '<label class="field"><span>Category</span><select name="category"><option>General</option><option>Staff meeting</option><option>Allowance</option></select></label>' +
        '<label class="field"><span>Message</span><textarea name="body" maxlength="500" required placeholder="Write the notice for every staff member."></textarea></label>' +
        '<button class="btn" type="submit">Send broadcast</button><p class="ok" id="broadcast-ok"></p><p class="error" id="broadcast-err" role="alert"></p></form>'
      : "";
    return '<div id="sec-inbox" class="card"><h3>Announcements</h3>' + list + "</div>" +
      (composer ? '<div id="sec-compose" style="margin-top:14px">' + composer + "</div>" : "") +
      '<div class="card phone-alerts" id="sec-alerts" style="margin-top:14px"><h3>Phone alerts</h3>' +
      '<p class="alert-status" id="alert-status">Checking this phone…</p>' +
      '<p class="hint" id="alert-help"></p>' +
      '<div class="btn-row"><button class="btn" id="alert-enable" type="button">Enable alerts</button>' +
      '<button class="btn gold" id="alert-test" type="button">Send me a test</button></div>' +
      '<p class="hint" id="alert-note"></p></div>';
  }
  function nextLessonSummary() {
    if (!TT || window._ttMissing) return { title: "Timetable not ready", detail: "Lessons appear after a timetable is published." };
    const code = myTeacherCode();
    if (!code) return { title: "Add your teacher code", detail: "Save your code on the Timetable page to see the next lesson." };
    const now = TT.kampalaNow();
    const slots = ttSlotsFor("olevel").concat(ttSlotsFor("alevel")).filter((s) => TT.normCode(s.teacher_code) === code || TT.normCode(s.teacher_code_2) === code);
    const today = slots.filter((s) => s.day === now.day).sort((a, b) => TT.PERIODS.findIndex((p) => p.id === a.period) - TT.PERIODS.findIndex((p) => p.id === b.period));
    const upcoming = today.find((s) => {
      const p = TT.PERIODS.find((x) => x.id === s.period);
      return p && p.endMin > now.minutes;
    }) || today[0];
    if (!upcoming) return { title: "No lesson now", detail: "You have no matching lessons on today's published timetable." };
    const p = TT.PERIODS.find((x) => x.id === upcoming.period);
    const subj = TT.subjectName(TT.normCode(upcoming.teacher_code) === code ? upcoming.subject : upcoming.subject_2 || upcoming.subject);
    return { title: subj || upcoming.raw_text || "Lesson", detail: (upcoming.class_code || "") + (p ? " · " + p.label + " · " + p.short : "") };
  }
  function lessonRemindersOn() {
    return !(user && user.lessonReminders === false);
  }
  function comingLesson() {
    if (!TT || !window.P2_LESSONS || !lessonRemindersOn()) return null;
    const slots = ttSlotsFor("olevel").concat(ttSlotsFor("alevel"));
    return window.P2_LESSONS.upcomingLesson(slots, myTeacherCode(), TT.PERIODS, TT.kampalaNow());
  }
  function comingLessonBannerHtml() {
    const hit = comingLesson();
    if (!hit) return "";
    const subj = TT.subjectName(hit.subject);
    return '<div class="lesson-banner" id="lesson-banner" role="status">' +
      "<b>Next lesson in " + hit.until + " min</b>" +
      "<span>" + escapeHtml(subj || "Lesson") + " · " + escapeHtml(hit.classCode) + " · " + escapeHtml(hit.label) + " · " + escapeHtml(String(hit.start).replace(/^0/, "")) + "</span>" +
      '<a href="#/timetable">Open My lessons</a></div>';
  }
  async function loadStaffNotices() {
    const sb = sbClient();
    window._staffNotices = window._staffNotices || [];
    window._staffNoticesMissing = false;
    if (!sb || !user) return;
    const list = await sb.from("staff_notices").select("id, kind, title, body, url, read_at, created_at").order("created_at", { ascending: false }).limit(40);
    if (list.error) {
      window._staffNoticesMissing = missingTable(list.error) || /staff_notices/i.test(String(list.error.message || ""));
      window._staffNotices = [];
      return;
    }
    window._staffNotices = list.data || [];
  }
  function unreadNoticeCount() {
    const broadcasts = Number(window._unreadBroadcasts || 0);
    const notices = (window._staffNotices || []).filter((n) => !n.read_at).length;
    const lesson = comingLesson() ? 1 : 0;
    return broadcasts + notices + lesson;
  }
  async function markStaffNoticesRead() {
    const sb = sbClient();
    if (!sb || !user) return;
    const unread = (window._staffNotices || []).filter((n) => !n.read_at);
    if (!unread.length) return;
    await sb.from("staff_notices").update({ read_at: new Date().toISOString() }).eq("user_id", user.authId);
    unread.forEach((n) => { n.read_at = new Date().toISOString(); });
  }
  function extraMissing(error) {
    const msg = String((error && (error.message || error.code)) || "").toLowerCase();
    return msg.indexOf("extra_lessons") !== -1 || missingTable(error);
  }
  async function loadExtraLessons() {
    const sb = sbClient();
    window._extraLessons = window._extraLessons || [];
    window._extraMissing = false;
    if (!sb || !user) return;
    const list = await sb.from("extra_lessons").select("id, teacher_id, teacher_name, lesson_date, class_name, period, time_taught, subject, notes, created_at").order("lesson_date", { ascending: false }).order("created_at", { ascending: false }).limit(200);
    if (list.error) {
      window._extraMissing = extraMissing(list.error);
      window._extraLessons = [];
      return;
    }
    window._extraLessons = list.data || [];
  }
  function extraFormHtml() {
    const LS = window.P2_LESSONS;
    const today = (TT && TT.kampalaNow().iso) || todayISO();
    const period = window._extraPeriod || "Period 1";
    const time = window._extraTime != null ? window._extraTime : (LS ? LS.defaultTimeFor(period) : "");
    return '<form class="card extra-form" id="extra-form">' +
      "<h3>Log extra lesson</h3>" +
      '<p class="hint">Duty members and the DOS are notified. Keep the class, period, time and date.</p>' +
      '<label class="field"><span>Date</span><input type="date" name="lesson_date" id="extra-date" value="' + escapeHtml(today) + '" required></label>' +
      '<label class="field"><span>Class and stream</span><select name="class_name" id="extra-class" required>' +
      (LS ? LS.EXTRA_CLASSES : []).map((c) => '<option value="' + c + '">' + c + "</option>").join("") +
      "</select></label>" +
      '<label class="field"><span>Period</span><select name="period" id="extra-period" required>' +
      (LS ? LS.EXTRA_PERIODS : []).map((p) => '<option value="' + escapeHtml(p.id) + '"' + (p.id === period ? " selected" : "") + ">" + escapeHtml(p.id) + "</option>").join("") +
      "</select></label>" +
      '<label class="field"><span>Time taught</span><input name="time_taught" id="extra-time" maxlength="40" required value="' + escapeHtml(time) + '" placeholder="4:40–5:40 PM"></label>' +
      '<label class="field"><span>Subject (optional)</span><input name="subject" maxlength="40" placeholder="Mathematics"></label>' +
      '<label class="field"><span>Notes (optional)</span><textarea name="notes" maxlength="400" placeholder="Cover lesson, extra prep, or weekend class."></textarea></label>' +
      '<button class="btn" type="submit">Save extra lesson</button>' +
      '<p class="ok" id="extra-ok"></p><p class="error" id="extra-err" role="alert"></p></form>';
  }
  function extraRegisterHtml() {
    const rows = window._extraLessons || [];
    const filter = window._extraFilter || "all";
    const classFilter = window._extraClassFilter || "";
    const mineId = user && user.authId;
    const shown = rows.filter((r) => {
      if (filter === "mine" && r.teacher_id !== mineId) return false;
      if (filter === "class" && classFilter && r.class_name !== classFilter) return false;
      return true;
    });
    const canExport = isEditor(user) || isDos(user);
    const LS = window.P2_LESSONS;
    const filters = '<div class="x-filters extra-filters"><div class="x-filterline">' +
      '<button type="button" data-extra-filter="all" class="' + (filter === "all" ? "on" : "") + '">All</button>' +
      '<button type="button" data-extra-filter="mine" class="' + (filter === "mine" ? "on" : "") + '">Mine</button>' +
      '<button type="button" data-extra-filter="class" class="' + (filter === "class" ? "on" : "") + '">Class</button>' +
      "</div>" +
      (filter === "class"
        ? '<div class="x-filterline classes">' + (LS ? LS.EXTRA_CLASSES : []).map((c) => '<button type="button" data-extra-class="' + c + '" class="' + (classFilter === c ? "on" : "") + '">' + c + "</button>").join("") + "</div>"
        : "") +
      "</div>";
    const table = !shown.length
      ? emptyStateHtml("No extra lessons yet", canSeeAllExtra(user) ? "When a teacher logs an extra lesson, it will appear here." : "Log an extra lesson and it will stay on your register.")
      : '<div class="table-wrap extra-table"><table><thead><tr><th>Date</th><th>Class</th><th>Period</th><th>Time taught</th><th>Teacher</th></tr></thead><tbody>' +
        shown.map((r) => "<tr><td>" + escapeHtml(r.lesson_date) + "</td><td>" + escapeHtml(r.class_name) + "</td><td>" + escapeHtml(r.period) + "</td><td>" + escapeHtml(r.time_taught) + "</td><td>" + escapeHtml(r.teacher_name) + (r.subject ? '<div class="muted">' + escapeHtml(r.subject) + "</div>" : "") + "</td></tr>").join("") +
        "</tbody></table></div>";
    const tools = canExport
      ? '<div class="btn-row no-print"><button class="btn gold" type="button" id="extra-csv">Download CSV</button><button class="btn ghost" type="button" id="extra-print">Print summary</button></div>'
      : "";
    return '<div class="card extra-register" id="extra-register"><h3>Extra lessons register</h3><p class="muted">Permanent record of extra teaching.</p>' + tools +
      filters + table + "</div>";
  }
  function extraLessonsHtml() {
    if (window._extraMissing) {
      return emptyStateHtml("Extra lessons are not ready", "The school server still needs the extra-lesson update.");
    }
    return '<div class="print-only" style="text-align:center;margin-bottom:12px"><img src="badge.jpg" width="72" alt=""><h2 style="margin:6px 0 0">' + escapeHtml(SCHOOL.fullName) + "</h2><div>STAFFDESK EXTRA LESSONS · " + escapeHtml(activeTerm().label.toUpperCase()) + "</div><div>" + escapeHtml(SCHOOL.motto) + "</div></div>" + extraFormHtml() + extraRegisterHtml();
  }
  function extraCsv() {
    const rows = window._extraLessons || [];
    const lines = [
      '"' + SCHOOL.fullName.replace(/"/g, '""') + '"',
      '"StaffDesk extra lessons · ' + String(activeTerm().label || "").replace(/"/g, '""') + '"',
      "Date,Class,Period,Time taught,Teacher,Subject,Notes"
    ];
    rows.forEach((r) => {
      lines.push([r.lesson_date, r.class_name, r.period, r.time_taught, r.teacher_name, r.subject || "", r.notes || ""].map((v) => '"' + String(v).replace(/"/g, '""') + '"').join(","));
    });
    return lines.join("\n");
  }
  function profileSheetHtml() {
    const photoOn = window._avatarReady === true;
    const remindOn = lessonRemindersOn();
    return '<div class="sheet-scrim" id="profile-scrim"></div><section class="app-sheet" id="profile-sheet" role="dialog" aria-labelledby="profile-title">' +
      '<div class="grab"></div><button type="button" class="sheet-close" id="profile-close" aria-label="Close profile">×</button>' +
      '<div class="profile-hero"><span class="profile-avatar-btn" aria-hidden="true">' + avatarInner(user.name, user.username) + "</span>" +
      '<h2 id="profile-title">' + escapeHtml(user.name) + "</h2><p class=\"muted\">" + escapeHtml(profileRoleLine(user)) + "</p></div>" +
      (photoOn
        ? '<div class="profile-actions">' +
          '<label class="btn">Take photo<input type="file" id="avatar-camera" accept="image/*" capture="user" hidden></label>' +
          '<label class="btn ghost">Choose photo<input type="file" id="avatar-gallery" accept="image/jpeg,image/png,image/webp,image/*" hidden></label>' +
          "</div>" +
          (user.avatarPath ? '<button type="button" class="text-danger" id="avatar-remove">Remove photo</button>' : "") +
          '<p class="hint" id="avatar-note">Optional. Photos are cropped on this phone and kept private to staff.</p>'
        : '<p class="hint">Profile photos will appear here after the school server is updated.</p>') +
      '<button type="button" class="profile-row lesson-toggle" id="lesson-remind-toggle" aria-pressed="' + remindOn + '"><span>Next-lesson reminders</span><span class="switch ' + (remindOn ? "on" : "off") + '"><span class="knob"></span></span></button>' +
      '<p class="hint">On by default. StaffDesk reminds you 10 minutes before a timetabled lesson.</p>' +
      '<button type="button" class="profile-row" id="profile-password">Change password</button>' +
      '<p class="error" id="avatar-error" role="alert"></p></section>';
  }
  function notifySheetHtml() {
    const items = window._broadcasts || [];
    const missing = window._broadcastMissing;
    const notices = window._staffNotices || [];
    const hit = comingLesson();
    const lessonItem = hit
      ? '<article class="note-item unread" id="note-next-lesson"><div><b>Next lesson in ' + hit.until + " min</b><small>" + escapeHtml(hit.label + " · " + String(hit.start).replace(/^0/, "")) + "</small><p>" +
        escapeHtml(TT.subjectName(hit.subject) + " · " + hit.classCode) + "</p></div></article>"
      : "";
    const noticeItems = notices.map((n) => {
      return '<article class="note-item' + (!n.read_at ? " unread" : "") + '"><div><b>' + escapeHtml(n.title) + "</b><small>" + escapeHtml((n.kind === "extra" ? "Extra lesson" : "Lesson") + " · " + fmtClock(n.created_at)) + "</small><p>" + escapeHtml(n.body) + "</p></div></article>";
    }).join("");
    const list = missing
      ? emptyStateHtml("Announcements are not ready", "Staff notices will appear here after the school server is updated.")
      : (!items.length
        ? emptyStateHtml("No announcements yet", isEditor(user) ? "Send the first staff notice from Broadcast." : "When the duty office sends a notice, it will land here.", isEditor(user) ? '<button type="button" class="btn" id="notes-broadcast">Broadcast</button>' : "")
        : '<div class="note-list">' + items.map((b) => {
          const unread = !(window._broadcastReads || {})[b.id];
          return '<article class="note-item' + (unread ? " unread" : "") + '"><div><b>' + escapeHtml(b.title) + "</b><small>" + escapeHtml((b.category || "General") + " · " + (b.sender_name || "Duty office") + " · " + fmtClock(b.created_at)) + "</small><p>" + escapeHtml(b.body) + "</p></div></article>";
        }).join("") + "</div>");
    return '<div class="sheet-scrim" id="notes-scrim"></div><section class="app-sheet" id="notes-sheet" role="dialog" aria-labelledby="notes-title">' +
      '<div class="grab"></div><button type="button" class="sheet-close" id="notes-close" aria-label="Close notifications">×</button>' +
      '<h2 id="notes-title">Notifications</h2>' +
      ((lessonItem || noticeItems) ? '<div class="note-list" id="lesson-notes">' + lessonItem + noticeItems + "</div>" : "") +
      list +
      '<div class="btn-row" style="margin-top:12px"><a class="btn ghost" href="#/news">Open announcements</a></div></section>';
  }
  function qaItemHtml(it) {
    return '<button type="button" class="qa-item" id="' + it.id + '"><span class="qa-ico">' + it.icon + '</span><span>' + escapeHtml(it.title) + "<small>" + escapeHtml(it.hint) + "</small></span></button>";
  }
  function quickSheetHtml() {
    const admin = isEditor(user);
    const adminItems = [
      { id: "qa-broadcast", title: "Broadcast", hint: "Send a notice to all staff", icon: QA_ICON.megaphone },
      { id: "qa-timetable", title: "Publish timetable", hint: "Teaching or exam timetable", icon: QA_ICON.grid },
      { id: "qa-rota", title: "Publish rota", hint: "Save the duty sheet to the school copy", icon: QA_ICON.clipboard },
      { id: "qa-staff", title: "Add staff", hint: "Create a staff sign-in", icon: QA_ICON.userPlus }
    ];
    const everyone = [
      { id: "qa-note", title: "Add duty note", hint: "Write in this week's duty log", icon: QA_ICON.note },
      { id: "qa-chat", title: "Message my team", hint: "Open the Duty log chat", icon: QA_ICON.chat },
      { id: "qa-tt", title: "My timetable", hint: "Lessons, school grid and exams", icon: QA_ICON.clock },
      { id: "qa-extra", title: "Log extra lesson", hint: "Record class, period, time and date", icon: QA_ICON.plusBook }
    ];
    return '<div class="sheet-scrim" id="quick-scrim"></div><section class="app-sheet" id="quick-sheet" role="dialog" aria-labelledby="quick-title">' +
      '<div class="grab"></div><button type="button" class="sheet-close" id="quick-close" aria-label="Close quick actions">×</button>' +
      '<h2 id="quick-title">Quick actions</h2>' +
      (admin ? '<p class="qa-label">Admin</p><div class="qa-list">' + adminItems.map(qaItemHtml).join("") + "</div>" : "") +
      '<p class="qa-label">Everyone</p><div class="qa-list">' + everyone.map(qaItemHtml).join("") + "</div></section>";
  }
  function shell(inner) {
    const t = activeTerm();
    const menuOn = !!window._menuOpen;
    const termOn = !!window._termOpen;
    const unread = unreadNoticeCount();
    const pills = pagePills();
    const slides = heroSlides();
    const first = user && user.name ? user.name.split(" ")[0] : "Staff";
    const profileOpen = !!window._profileOpen;
    const notesOpen = !!window._notesOpen;
    const quickOpen = !!window._quickOpen;
    return '<div class="app-shell desk-app' + (route() === "/log" ? " app-log" + (logTab() === "notes" ? " log-notes" : " log-chat") : "") + (route() === "/timetable" ? " app-tt" : "") + '">' +
      '<header class="desk-top"><button type="button" class="profile-avatar-btn" id="profile-open" aria-label="Open profile">' + avatarInner(user.name, user.username) + "</button>" +
      '<div class="desk-hello"><strong>' + escapeHtml(greetingNow() + ", " + first) + '</strong><span>' + escapeHtml(roleLabel(user)) + " · " + escapeHtml(TERM_NAMES[t.term] || "") + "</span></div>" +
      '<button type="button" class="desk-icon-btn term-chip-mini" id="term-open" aria-label="Change term">' + escapeHtml(String(t.year).slice(2)) + "</button>" +
      '<button type="button" class="desk-icon-btn" id="bell-btn" aria-label="Announcements and notifications">' + ICON.bell + (unread ? '<span class="bell-badge">' + (unread > 9 ? "9+" : unread) + "</span>" : "") + "</button>" +
      '<button type="button" class="desk-icon-btn" id="menu-btn" aria-label="Menu">☰</button></header>' +
      '<div class="desk-stage"><div class="desk-hero-motion" id="desk-hero"></div>' +
      '<div class="hero-carousel" id="hero-carousel">' + slides.map((s) => '<article class="hero-slide"><span class="kicker">' + escapeHtml(s.kicker) + "</span><h2>" + escapeHtml(s.title) + "</h2><p>" + escapeHtml(s.text) + "</p></article>").join("") + "</div>" +
      '<div class="hero-dots" id="hero-dots">' + slides.map((_, i) => "<i" + (i === 0 ? ' class="on"' : "") + "></i>").join("") + "</div>" +
      "</div>" +
      (termOn ? '<div class="term-sheet" id="term-sheet">' + termPicker() + "</div>" : "") +
      (menuOn ? '<div class="menu-scrim" id="menu-scrim"></div><aside class="side-menu open" id="side-menu">' +
        '<button type="button" class="menu-close" id="menu-close" aria-label="Close menu">&#10005;</button>' +
        '<div class="menu-id"><img src="badge.jpg" alt="School badge" class="menu-badge"><h2>StaffDesk</h2><p>' + SCHOOL.fullName + "</p></div>" +
        '<div class="menu-who"><span class="menu-avatar">' + avatarInner(user.name, user.username) + '</span><div><strong>' + escapeHtml(user.name) + '</strong><span class="menu-role">' + roleLabel(user) + "</span></div></div>" +
        '<nav class="menu-links">' +
        '<a href="#/timetable">' + ICON.calendar + '<span>Timetable</span>' + ICON.chev + "</a>" +
        '<a href="#/news">' + ICON.bell + '<span>Announcements</span>' + ICON.chev + "</a>" +
        '<a href="#/calendar">' + ICON.calendar + '<span>Calendar</span>' + ICON.chev + "</a>" +
        (isEditor(user) ? '<a href="#/admin">' + ICON.person + '<span>Assign duty</span>' + ICON.chev + "</a>" : "") +
        (isSuper(user) ? '<a href="#/control">' + ICON.gear + '<span>Control</span>' + ICON.chev + "</a>" : "") +
        (isEditor(user) ? '<a href="#/admin" id="reset-link">' + ICON.key + '<span>Reset staff password</span>' + ICON.chev + "</a>" : "") +
        '<button type="button" id="push-btn" class="menu-toggle" aria-pressed="false" hidden>' + ICON.bell + '<span class="push-label">Message alerts</span><span class="switch off"><span class="knob"></span></span></button>' +
        '<button type="button" id="fp-menu" class="menu-toggle" aria-pressed="false" hidden>' + ICON.finger + '<span class="fp-label">Fingerprint sign-in</span><span class="switch off"><span class="knob"></span></span></button>' +
        '<button type="button" id="theme-btn" class="menu-toggle" aria-pressed="' + (currentTheme() === "dark") + '">' + ICON.moon + '<span>Dark mode</span><span class="switch ' + (currentTheme() === "dark" ? "on" : "off") + '"><span class="knob"></span></span></button>' +
        '<button type="button" id="pw-open" class="menu-signout">' + ICON.key + "<span>Change password</span>" + ICON.chev + "</button>" +
        '<button type="button" id="logout" class="menu-signout">' + ICON.exit + "<span>Sign out</span>" + ICON.chev + "</button>" +
        "</nav>" +
        '<p class="menu-motto">' + escapeHtml(SCHOOL.motto) + "</p>" +
        "</aside>" : "") +
      (profileOpen ? profileSheetHtml() : "") +
      (notesOpen ? notifySheetHtml() : "") +
      (quickOpen ? quickSheetHtml() : "") +
      '<div class="desk-sheet"><div class="ptr" id="ptr-hint">Release to refresh</div><div class="desk-scroll" id="desk-scroll">' +
      '<div class="pill-row" id="pill-row">' + pills.map((p, i) => {
        const on = route() === "/log" ? ((logTab() === "notes" ? "sec-notes" : "sec-chat") === p.id) : i === 0;
        return '<button type="button" class="pill' + (p.hint ? " pill-help" : "") + (on ? " active" : "") + '" data-sec="' + p.id + '">' + (p.icon ? '<span class="pill-icon">' + p.icon + "</span>" : "") + '<span class="pill-copy"><span class="pill-label">' + escapeHtml(p.label) + "</span>" + (p.hint ? '<span class="pill-hint">' + escapeHtml(p.hint) + "</span>" : "") + "</span></button>";
      }).join("") + "</div>" +
      '<main class="page">' + comingLessonBannerHtml() + (window._cloudMsg ? '<div class="cloud-banner' + (window._cloudKind === "warn" ? " warn" : "") + '" role="status">' + escapeHtml(window._cloudMsg) + (isEditor(user) && window._cloudEmpty ? '<div class="btn-row"><button class="btn" type="button" id="publish-rota">Publish this rota</button></div>' : "") + "</div>" : "") + inner + "</main>" +
      "</div></div>" +
      '<div class="tabbar-shell">' +
      '<nav class="tabbar">' +
      tabLink("/", "My duty", ICON.home, ICON_FILL.home) +
      tabLink("/rota", "Full rota", ICON.table, ICON_FILL.table) +
      '<span class="tab-fab-slot" aria-hidden="true"></span>' +
      tabLink("/planner", "Planner", ICON.list, ICON_FILL.list) +
      tabLink("/log", "Duty log", ICON.message, ICON_FILL.message) +
      "</nav>" +
      '<button type="button" class="tab-fab" id="tab-fab" aria-label="Quick actions">+</button>' +
      "</div></div>";
  }

  function homeView() {
    const t = todayISO();
    const now = currentWeek();
    const unique = dutiesFor(user);
    const upcoming = nextDuty(unique);
    let nextHtml = '<p class="muted">No remaining weeks assigned this term.</p>';
    if (upcoming) {
      const du = daysUntil(upcoming.start);
      const status = du > 0 ? "Starts in " + du + " day(s)" : daysUntil(upcoming.end) >= 0 ? "This is your live week" : "Completed";
      const isHead = (upcoming.shift === "Day" ? upcoming.day[0] : upcoming.night[0]);
      const headChip = aliases(user).includes(isHead) ? '<span class="chip head" style="margin-left:6px">Duty head</span>' : "";
      nextHtml = '<div class="stat">Week ' + upcoming.week + " · " + upcoming.shift + '</div><p class="muted">' + escapeHtml(upcoming.label) + "<br>" + status + "</p>" +
        '<span class="chip ' + upcoming.shift.toLowerCase() + '">' + upcoming.shift + " duty</span>" + headChip;
    }
    const rows = unique.length ? unique.map((d) => {
      const team = d.shift === "Day" ? d.day : d.night;
      const live = now && now.id === d.id;
      return "<tr" + (live ? ' class="mine"' : "") + "><td class=\"col-week\"><b>W" + d.week + "</b>" + (live ? ' <span class="chip live">Live</span>' : "") + '<div class="week-dates">' + escapeHtml(d.label) + "</div></td><td class=\"col-shift\"><span class=\"chip " + d.shift.toLowerCase() + '">' + d.shift + "</span></td><td>" + escapeHtml(team[0] || "—") + "</td><td>" + chips(team, user.name) + "</td></tr>";
    }).join("") : '<tr><td colspan="4">You are not on the published rota for ' + escapeHtml(activeTerm().label) + ".</td></tr>";

    const unread = Number(window._unreadBroadcasts || 0);
    const nextLesson = nextLessonSummary();
    const dutyStatus = now
      ? ((dutiesFor(user).some((d) => d.id === now.id)) ? "You are on duty this week" : "On campus · week " + now.week)
      : "No live duty week today";
    const emptyWeeks = !unique.length
      ? emptyStateHtml("No duty weeks assigned", "You are not on the published rota for " + activeTerm().label + ". Ask the duty office if that looks wrong.", isEditor(user) ? '<a class="btn" href="#/admin">Assign duty</a>' : "")
      : '<div class="table-wrap mine-table"><table><thead><tr><th>Week</th><th>Shift</th><th>Duty head</th><th>Team</th></tr></thead><tbody>' + rows + "</tbody></table></div>";
    return '<div id="sec-overview">' + fpCardHtml() +
      '<div class="dash-grid">' +
      '<article class="dash-card"><h3>Today\'s duty</h3><div class="stat">' + escapeHtml(dutyStatus) + "</div><p>" + escapeHtml(fmtLong(t) + (now ? " · " + now.label : "")) + "</p></article>" +
      '<article class="dash-card"><h3>Next lesson</h3><div class="stat">' + escapeHtml(nextLesson.title) + "</div><p>" + escapeHtml(nextLesson.detail) + '</p><div class="btn-row"><a class="dash-pill" href="#/timetable">Open timetable</a></div></article>' +
      '<article class="dash-card"><h3>Announcements</h3><div class="stat">' + (unread ? unread + " unread" : "All caught up") + "</div><p>" + (unread ? "Open the bell to read staff notices." : "No unread staff notices.") + '</p><div class="btn-row"><button class="dash-pill" type="button" id="dash-notes">Open notices</button></div></article>' +
      "</div>" +
      '<a class="tt-home" href="#/timetable"><div><b>Timetable</b><span>My lessons, whole school and exams</span></div><i>Open</i></a>' +
      '<div class="grid three"><div class="card"><h3>Today</h3><div class="stat">' + fmtLong(t) + '</div><p class="muted">' + (now ? "On campus week " + now.week + " · " + now.label : "Outside a published duty week.") + "</p></div>" +
      '<div class="card"><h3>Your next duty</h3>' + nextHtml + "</div>" +
      '<div class="card" id="sec-cal"><h3>Phone calendar</h3><p class="muted">Downloads an .ics file. Open it on your phone to add every duty week and planner date to Google Calendar. Each duty week carries three reminders the day before.</p><div class="btn-row"><button class="btn" id="sync-mine">Sync my dates</button><a class="btn ghost" href="#/calendar">Open calendar</a></div></div></div></div>' +
      '<div id="sec-weeks"><div class="section-head"><h3 class="serif" style="margin:0;font-size:28px">Your weeks · ' + escapeHtml(activeTerm().label) + "</h3></div>" +
      emptyWeeks + "</div>";
  }

  function rotaView() {
    const t = todayISO();
    const rows = state.weeks.map((w) => {
      const live = w.start <= t && t <= w.end;
      return "<tr" + (live ? ' class="mine"' : "") + "><td><b>Week " + w.week + '</b><div class="muted">' + escapeHtml(w.label) + "</div>" + (live ? '<span class="chip live">This week</span>' : "") + "</td><td>" + chips(w.day, user.name) + "</td><td>" + chips(w.night, user.name) + "</td></tr>";
    }).join("");
    return '<div id="sec-rota"><div class="section-head"><div><h2 class="serif" style="margin:0">Duty rota · ' + escapeHtml(activeTerm().label) + '</h2><p class="muted">First name on each list is the duty head for that shift.</p></div><div class="btn-row no-print"><button class="btn gold" id="print-btn">Print / save PDF</button></div></div>' +
      '<div class="print-only" style="text-align:center;margin-bottom:12px"><img src="badge.jpg" width="72" alt=""><h2 style="margin:6px 0 0">' + SCHOOL.fullName + "</h2><div>DUTY ROTA FOR " + escapeHtml(activeTerm().label.toUpperCase()) + "</div><div>" + SCHOOL.motto + "</div></div>" +
      '<div class="table-wrap"><table><thead><tr><th>Date / week</th><th>Day duty</th><th>Night duty</th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<p class="hint" id="sec-live">Source rota for ' + escapeHtml(activeTerm().label) + " · Plus Two High School — Bushenyi. The live week is marked on the sheet.</p></div>";
  }

  function plannerView() {
    const rows = state.planner.map((p) =>
      "<tr><td>" + fmtLong(p.date) + "</td><td>" + escapeHtml(p.title) + '</td><td><span class="chip day">' + escapeHtml(p.kind) + '</span></td><td class="no-print"><a class="btn small ghost" target="_blank" href="' + googleUrl(p.title + " · " + SCHOOL.name, p.date, p.date, activeTerm().label) + '">Google</a>' +
      (isEditor(user) ? '<button class="btn small danger rm-plan" data-id="' + escapeHtml(p.id) + '" style="margin-left:6px">Remove</button>' : "") + "</td></tr>"
    ).join("");
    const adminForm = isEditor(user) ? '<form class="card" id="plan-form" style="margin-bottom:14px"><h3>Add or adjust an activity</h3><p class="hint">Type the date and title, or scan a printed planner below.</p><div class="grid three"><label class="field"><span>Date</span><input type="date" name="date" value="' + todayISO() + '"></label><label class="field"><span>Type</span><select name="kind"><option>admin</option><option>staff</option><option selected>academic</option><option>exam</option><option>uneb</option><option>students</option><option>house</option><option>celebration</option><option>prefects</option><option>ceremony</option><option>parents</option></select></label><label class="field"><span>Activity</span><input name="title" required></label></div><button class="btn" type="submit">Save activity</button></form>' +
      '<div class="card" style="margin-bottom:14px"><h3>Scan a printed planner</h3><p class="hint">Upload a photo or take one with the camera. The reader copies the words so you can correct them before saving. Photos stay on this phone and are not uploaded.</p><div class="scan-actions"><label class="btn ghost">Upload a photo<input type="file" id="plan-file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" hidden></label><label class="btn ghost">Take a photo<input type="file" id="plan-camera" accept="image/*" capture="environment" hidden></label></div><div id="plan-preview" class="scan-preview"' + (safeBlobUrl(window._planFileUrl) ? "" : " hidden") + ">" + (safeBlobUrl(window._planFileUrl) ? '<img src="' + safeBlobUrl(window._planFileUrl) + '" alt="Planner photo">' : "") + '</div><div class="btn-row" style="margin-top:8px"><button class="btn" id="plan-read" type="button">Read the photo</button></div><p class="hint" id="plan-scan-note"></p><textarea id="plan-text" class="scan-box" maxlength="20000" placeholder="One activity per line, for example: 2026-09-14 Reporting of students">' + escapeHtml(window._planScanText || "") + '</textarea><div class="btn-row" style="margin-top:8px"><button class="btn" id="plan-parse" type="button">Build activities from text</button></div></div>' +
      draftPlannerHtml() : "";
    return '<div id="sec-programme"><div class="banner-lead"><div class="card"><h3>Termly planner</h3><p class="muted">Official programme for ' + escapeHtml(activeTerm().label) + ". After login, sync these dates into Google Calendar so they sit next to your duty weeks.</p><div class=\"btn-row\"><button class=\"btn\" id=\"sync-all\">Sync planner + my duty</button><button class=\"btn ghost\" id=\"print-btn\">Print planner</button></div></div><div class=\"lead-photo\" title=\"School leadership\"></div></div>" +
      (adminForm ? '<div id="sec-add">' + adminForm + "</div>" : "") +
      '<div class="table-wrap"><table><thead><tr><th>Date</th><th>Activity</th><th>Type</th><th class="no-print"></th></tr></thead><tbody>' + rows + "</tbody></table></div>" +
      '<p class="hint">NB: Deadline for submission of marks is one week after the last day of every exam set.</p></div>';
  }

  function monthMatrix(year, month) {
    const first = new Date(year, month, 1);
    const cells = [];
    for (let i = 0; i < first.getDay(); i++) cells.push(null);
    const days = new Date(year, month + 1, 0).getDate();
    for (let d = 1; d <= days; d++) cells.push(d);
    while (cells.length % 7) cells.push(null);
    return cells;
  }

  function eventsOn(iso) {
    const names = aliases(user);
    const list = [];
    state.weeks.forEach((w) => {
      if (w.start <= iso && iso <= w.end) {
        const dayMine = names.some((n) => w.day.includes(n));
        const nightMine = names.some((n) => w.night.includes(n));
        list.push({ color: dayMine ? "gold" : "green", title: "Week " + w.week + " · Day duty", detail: "Head: " + (orderTeam(w.day)[0] || "—") + " · " + orderTeam(w.day).join(", ") });
        list.push({ color: nightMine ? "gold" : "navy", title: "Week " + w.week + " · Night duty", detail: "Head: " + (orderTeam(w.night)[0] || "—") + " · " + orderTeam(w.night).join(", ") });
      }
    });
    state.planner.forEach((p) => {
      if (p.date === iso) {
        const map = { exam: "rose", uneb: "rose", celebration: "gold", academic: "teal", staff: "green", admin: "navy", students: "teal", house: "gold", prefects: "teal", ceremony: "gold", parents: "green" };
        list.push({ color: map[p.kind] || "teal", title: p.title, detail: (p.kind || "event") + " · " + activeTerm().label });
      }
    });
    return list;
  }

  function calendarView() {
    const start = parseISO(state.weeks[0] ? state.weeks[0].start : "2026-09-01");
    const today = todayISO();
    if (!window._cal) window._cal = { y: start.getFullYear(), m: start.getMonth(), sel: today };
    const c = window._cal;
    const label = new Date(c.y, c.m, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    const cells = monthMatrix(c.y, c.m).map((d) => {
      if (!d) return '<div class="gday empty"></div>';
      const iso = c.y + "-" + pad(c.m + 1) + "-" + pad(d);
      const evs = eventsOn(iso);
      const colors = [];
      evs.forEach((e) => { if (colors.indexOf(e.color) === -1) colors.push(e.color); });
      const dots = colors.slice(0, 3).map((col) => '<i class="dot ' + col + '"></i>').join("");
      const cls = ["gday"];
      if (iso === today) cls.push("today");
      if (iso === c.sel) cls.push("selected");
      if (evs.length) cls.push("has-events");
      return '<button type="button" class="' + cls.join(" ") + '" data-iso="' + iso + '"><span class="n">' + d + '</span><span class="dots">' + dots + "</span></button>";
    }).join("");
    const selected = c.sel;
    const picked = selected ? eventsOn(selected) : [];
    const agenda = selected
      ? '<div class="agenda card"><h3>' + fmtLong(selected) + "</h3>" +
        (picked.length
          ? picked.map((e) => '<div class="agenda-item"><i class="dot ' + e.color + '"></i><div><b>' + escapeHtml(e.title) + "</b><p class=\"muted\">" + escapeHtml(e.detail) + "</p></div></div>").join("")
          : '<p class="muted">No duty or planner item on this day. Tap another date.</p>') +
        "</div>"
      : '<div class="agenda card"><p class="muted">Tap a day to see what is on.</p></div>';
    return '<div id="sec-month"><div class="section-head"><h2 class="serif" style="margin:0">' + label + '</h2><div class="btn-row"><button class="btn ghost" id="cal-prev">Prev</button><button class="btn ghost" id="cal-today">Today</button><button class="btn ghost" id="cal-next">Next</button></div></div>' +
      '<div class="gcal">' + ["S","M","T","W","T","F","S"].map((d) => '<div class="dow">' + d + "</div>").join("") + cells + "</div>" +
      '<p class="hint cal-legend"><i class="dot gold"></i> Your duty &nbsp;<i class="dot green"></i> Day duty &nbsp;<i class="dot navy"></i> Night duty &nbsp;<i class="dot teal"></i> Planner &nbsp;<i class="dot rose"></i> Exam / UNEB · three dots = a busy day</p></div>' +
      '<div id="sec-agenda">' + agenda + "</div>";
  }

  function adminView() {
    const t = activeTerm();
    if (!state.weeks.length) {
      state.weeks.push({ id: "w" + Date.now(), week: 1, start: todayISO(), end: addDays(todayISO(), 6), label: prettyRange(todayISO(), addDays(todayISO(), 6)), day: [], night: [] });
    }
    if (!window._weekId) window._weekId = state.weeks[0].id;
    const week = state.weeks.find((w) => w.id === window._weekId) || state.weeks[0];
    window._weekId = week.id;
    const names = staffNames();
    function col(shift, title) {
      return "<div><h3>" + title + " · head " + escapeHtml((week[shift][0] || "—")) + "</h3>" + names.map((n) => {
        const on = week[shift].includes(n);
        return '<div style="display:flex;gap:6px;margin-bottom:4px"><button class="btn small ' + (on ? "" : "ghost") + ' tog" data-shift="' + shift + '" data-name="' + escapeHtml(n) + '">' + escapeHtml(n) + "</button>" +
          (on ? '<button class="btn small gold headbtn" data-shift="' + shift + '" data-name="' + escapeHtml(n) + '">Head</button>' : "") + "</div>";
      }).join("") + "</div>";
    }
    const draft = window._scanText || "";
    return '<div id="sec-enter"><div class="section-head"><div><h2 class="serif" style="margin:0">Enter duty · ' + escapeHtml(t.label) + '</h2><p class="muted">Only Kenneth, the Headteacher and Teacher Arch can publish or change a rota. Type it, upload a photo, or take a photo with the camera.</p></div><div class="btn-row"><button class="btn ghost" id="new-week">New week</button><button class="btn gold" id="print-btn">Print rota</button></div></div>' +
      '<form class="card" id="new-term-form" style="margin-bottom:14px"><h3>Open another year or term</h3><p class="muted">Teachers keep the same logins. You pick the year and term, then type or scan that term’s sheet.</p><div class="grid three"><label class="field"><span>Year</span><input name="year" type="number" min="2024" max="2040" value="' + (t.year + (t.term === 3 ? 1 : 0)) + '" required></label><label class="field"><span>Term</span><select name="term"><option value="1">Term I</option><option value="2">Term II</option><option value="3">Term III</option></select></label><div class="field"><span>&nbsp;</span><button class="btn" type="submit">Create empty term</button></div></div></form>' +
      '<div class="grid two" style="margin-bottom:14px"><div class="card"><h3>Type the rota</h3><p class="hint">One week per block. First names on Day / Night become duty heads. You check the table before anything is saved.</p><textarea id="rota-text" class="scan-box" placeholder="Week 1 | 2027-01-12 | 2027-01-18&#10;Day: Atuhaire Joan, Tumwine Micheal&#10;Night: Barigye Denis, Ayebare Betty"></textarea><div class="btn-row"><button class="btn" id="parse-text">Build weeks from text</button></div><p class="hint" id="parse-note"></p></div>' +
      '<div class="card" id="sec-scan"><h3>Scan a printed sheet</h3><p class="hint">Upload a photo from the phone, or take one with the camera. The reader copies the words so you can correct names, then check the table before saving. Photos stay on this phone and are not uploaded.</p><div class="scan-actions"><label class="btn ghost">Upload a photo<input type="file" id="scan-file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/*" hidden></label><label class="btn ghost">Take a photo<input type="file" id="scan-camera" accept="image/*" capture="environment" hidden></label></div><div id="scan-preview" class="scan-preview"' + (safeBlobUrl(window._scanFileUrl) ? "" : " hidden") + ">" + (safeBlobUrl(window._scanFileUrl) ? '<img src="' + safeBlobUrl(window._scanFileUrl) + '" alt="Rota photo">' : "") + '</div><div class="btn-row" style="margin-top:8px"><button class="btn" id="scan-read">Read the photo</button></div><p class="hint" id="scan-note"></p><textarea id="scan-text" class="scan-box" maxlength="20000" placeholder="Words from the photo appear here.">' + escapeHtml(draft) + "</textarea></div></div>" +
      draftRotaHtml() +
      '<div class="grid two"><div class="card"><label class="field"><span>Week</span><select id="week-sel">' +
      state.weeks.map((w) => '<option value="' + escapeHtml(w.id) + '"' + (w.id === week.id ? " selected" : "") + ">Week " + w.week + " · " + escapeHtml(w.label) + "</option>").join("") +
      '</select></label><div class="grid two"><label class="field"><span>Start</span><input type="date" id="w-start" value="' + week.start + '"></label><label class="field"><span>End</span><input type="date" id="w-end" value="' + week.end + '"></label></div><div class="grid two">' + col("day", "Day") + col("night", "Night") + "</div></div>" +
      '<div class="card"><h3>Who may edit</h3><p>Kenneth, the Headteacher and Teacher Arch. Everyone else can view their weeks and the published rota for any year or term.</p><p class="muted">Signed in as ' + escapeHtml(user.name) + " · editing " + escapeHtml(t.label) + ".</p></div></div>" +
      '<div class="card" style="margin-top:14px"><h3>Teacher codes</h3><p class="hint">These codes match lessons on the published timetable. Admins can change a code at any time.</p><div class="table-wrap"><table><thead><tr><th>Name</th><th>Code</th></tr></thead><tbody>' +
      (state.staff || []).map((s) => "<tr><td>" + escapeHtml(s.name) + '</td><td><input class="tt-code-inp" data-id="' + escapeHtml(s.id) + '" maxlength="8" value="' + escapeHtml(s.teacherCode || "") + '" placeholder="code"></td></tr>').join("") +
      "</tbody></table></div></div></div>" + resetCardHtml();
  }

  function resetCardHtml() {
    const list = state.staff.filter((s) => s.id !== user.id).slice().sort((x, y) => x.name.localeCompare(y.name));
    return '<div class="card" id="reset-card" style="margin-top:14px"><h3>Reset a staff password</h3>' +
      '<p class="hint">For someone who has forgotten their password. You get a temporary password to give them privately. They must choose their own when they next sign in.</p>' +
      '<label class="field"><span>Staff member</span><input id="reset-who" list="reset-list" placeholder="Start typing a name" autocomplete="off" autocapitalize="words"></label>' +
      '<datalist id="reset-list">' + list.map((s) => '<option value="' + escapeHtml(s.name) + '"></option>').join("") + "</datalist>" +
      '<div class="btn-row"><button class="btn" id="reset-go" type="button">Reset password</button></div>' +
      '<p class="error" id="reset-err" role="alert" style="margin-top:8px"></p>' +
      '<div class="reset-result" id="reset-result" hidden></div></div>';
  }
  async function resetErrorText(error) {
    try {
      const j = await error.context.json();
      if (j && j.error) return j.error;
    } catch (e) {}
    return "Could not reset the password. Check your data connection and try again.";
  }
  function showTempPassword(name, pw) {
    const out = document.getElementById("reset-result");
    if (!out) return;
    out.hidden = false;
    out.innerHTML = '<p class="hint">Temporary password for <strong>' + escapeHtml(name) + '</strong>. Give it to them privately. It is shown once and disappears in 2 minutes.</p>' +
      '<div class="temp-pw" id="temp-pw">' + escapeHtml(pw) + '</div>' +
      '<div class="btn-row"><button class="btn small" id="temp-copy" type="button">Copy</button><button class="btn small ghost" id="temp-done" type="button">Done</button></div>';
    const clear = () => { out.innerHTML = ""; out.hidden = true; };
    document.getElementById("temp-done").onclick = clear;
    document.getElementById("temp-copy").onclick = () => {
      const b = document.getElementById("temp-copy");
      const ok = () => { if (b) b.textContent = "Copied"; };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(pw).then(ok, function () {});
      else { const r = document.createRange(); r.selectNodeContents(document.getElementById("temp-pw")); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
    };
    setTimeout(clear, 2 * 60 * 1000);
  }
  async function runReset() {
    const input = document.getElementById("reset-who");
    const err = document.getElementById("reset-err");
    const btn = document.getElementById("reset-go");
    const out = document.getElementById("reset-result");
    err.textContent = "";
    out.hidden = true;
    out.innerHTML = "";
    const q = input.value.trim().toLowerCase();
    const person = state.staff.find((s) => s.name.toLowerCase() === q || String(s.username).toLowerCase() === q);
    if (!person) { err.textContent = "Pick a name from the list."; return; }
    if (person.id === user.id) { err.textContent = "Use Change password in the menu for your own password."; return; }
    if (!confirm("Reset the password for " + person.name + "?\n\nThey will be signed out on every phone and must choose a new password when they next sign in.")) return;
    const sb = sbClient();
    if (!sb) { err.textContent = "The school server could not be reached. Check your data connection."; return; }
    btn.disabled = true;
    btn.textContent = "Resetting…";
    try {
      const res = await sb.functions.invoke(SERVER_FUNCTION, { body: { action: "reset_password", username: person.username } });
      if (res.error) { err.textContent = await resetErrorText(res.error); return; }
      const pw = res.data && res.data.temp_password;
      if (!pw) { err.textContent = "Could not reset the password. Try again."; return; }
      showTempPassword(person.name, pw);
      input.value = "";
    } catch (ex) {
      err.textContent = "Could not reset the password. Check your data connection and try again.";
    } finally {
      const b2 = document.getElementById("reset-go");
      if (b2) { b2.disabled = false; b2.textContent = "Reset password"; }
    }
  }

  function controlView() {
    const rows = state.staff.map((s) =>
      "<tr><td>" + escapeHtml(s.name) + "</td><td>" + escapeHtml(s.username) + '</td><td><input class="tt-code-inp" data-id="' + escapeHtml(s.id) + '" maxlength="8" value="' + escapeHtml(s.teacherCode || "") + '" placeholder="code"></td><td><select class="role-sel" data-id="' + escapeHtml(s.id) + '"><option value="teacher"' + (s.role === "teacher" ? " selected" : "") + '>teacher</option><option value="admin"' + (s.role === "admin" ? " selected" : "") + '>admin</option><option value="superadmin"' + (s.role === "superadmin" ? " selected" : "") + ">superadmin</option></select></td><td>" +
      (s.id !== user.id ? '<button class="btn small danger rm-staff" data-id="' + escapeHtml(s.id) + '">Remove</button>' : '<span class="chip head">you</span>') + "</td></tr>"
    ).join("");
    return '<div id="sec-staff"><div class="section-head"><div><h2 class="serif" style="margin:0">Full command of StaffDesk</h2><p class="muted">Manage the staff list and roles, export the official rota, or restore the stamped Term III 2026 sheet. Passwords are kept in Supabase only.</p></div></div>' +
      '<div class="grid two"><form class="card" id="staff-form"><h3>Add staff to the list</h3><label class="field"><span>Full name</span><input name="name" required></label><label class="field"><span>Username (optional)</span><input name="username" placeholder="auto from name"></label><label class="field"><span>First password</span><input name="password" type="password" minlength="10" required placeholder="At least 10 characters"></label><label class="field"><span>Role</span><select name="role"><option value="teacher">Teacher</option><option value="admin">Admin / duty office</option><option value="superadmin">Super Admin</option></select></label><button class="btn" type="submit">Add staff and sign-in</button><p class="hint">This creates their login and staff profile together. Give them the password privately. Use at least 10 characters, and do not use the username or a common password.</p><p class="ok" id="staff-note"></p><p class="error" id="staff-error" role="alert"></p></form>' +
      '<div class="card" id="sec-data"><h3>Dataset</h3><p class="muted">Passwords are kept only in Supabase and never shown here. Export JSON after you publish a new term so other devices can import it.</p><div class="btn-row"><button class="btn" id="export-json">Download JSON</button><label class="btn ghost">Import JSON<input type="file" id="import-json" accept="application/json" hidden></label><button class="btn danger" id="restore">Restore official rota</button></div></div></div>' +
      '<div class="table-wrap" style="margin-top:16px"><table><thead><tr><th>Name</th><th>Username</th><th>Teacher code</th><th>Role</th><th></th></tr></thead><tbody>' + rows + "</tbody></table></div></div>";
  }

  function closeSheets() {
    window._profileOpen = false;
    window._notesOpen = false;
    window._quickOpen = false;
    window._extraSheet = false;
  }
  async function saveAvatarFile(file) {
    const err = document.getElementById("avatar-error");
    const note = document.getElementById("avatar-note");
    if (err) err.textContent = "";
    if (!window._avatarReady) return;
    const sb = sbClient();
    if (!sb || !user || !user.authId) return;
    try {
      if (note) note.textContent = "Preparing photo…";
      const ready = await compressAvatar(file);
      const path = user.authId + "/" + newUuid() + ".jpg";
      const up = await sb.storage.from("avatars").upload(path, ready, { contentType: "image/jpeg", upsert: false });
      if (up.error) throw new Error("Could not upload the photo.");
      const rpc = await sb.rpc("set_own_avatar", { p_path: path });
      if (rpc.error) throw new Error(missingRpc(rpc.error) ? "Profile photos will save after the school server is updated." : (rpc.error.message || "Could not save the photo."));
      if (user.avatarPath) {
        try { await sb.storage.from("avatars").remove([user.avatarPath]); } catch (e) {}
      }
      user.avatarPath = path;
      const me = (state.staff || []).find((s) => s.authId === user.authId || s.username === user.username);
      if (me) me.avatarPath = path;
      window._avatarUrls = window._avatarUrls || {};
      window._avatarUrls[path] = URL.createObjectURL(ready);
      sessionStorage.setItem(SESSION, JSON.stringify(user));
      haptic(16);
      render();
    } catch (e) {
      if (err) err.textContent = (e && e.message) || "Could not save that photo.";
      if (note) note.textContent = "Optional. Photos are cropped on this phone and kept private to staff.";
    }
  }
  async function removeAvatar() {
    const sb = sbClient();
    if (!sb || !user) return;
    const old = user.avatarPath;
    const rpc = await sb.rpc("set_own_avatar", { p_path: null });
    if (rpc.error) {
      const err = document.getElementById("avatar-error");
      if (err) err.textContent = rpc.error.message || "Could not remove the photo.";
      return;
    }
    if (old) { try { await sb.storage.from("avatars").remove([old]); } catch (e) {} }
    user.avatarPath = "";
    const me = (state.staff || []).find((s) => s.authId === user.authId || s.username === user.username);
    if (me) me.avatarPath = "";
    sessionStorage.setItem(SESSION, JSON.stringify(user));
    render();
  }
  function bindPremiumChrome() {
    const profileOpen = document.getElementById("profile-open");
    if (profileOpen) profileOpen.onclick = () => { haptic(10); window._profileOpen = true; window._notesOpen = false; window._quickOpen = false; render(); };
    const closeProfile = () => { window._profileOpen = false; render(); };
    const profileClose = document.getElementById("profile-close");
    const profileScrim = document.getElementById("profile-scrim");
    if (profileClose) profileClose.onclick = closeProfile;
    if (profileScrim) profileScrim.onclick = closeProfile;
    const cam = document.getElementById("avatar-camera");
    const gal = document.getElementById("avatar-gallery");
    if (cam) cam.onchange = () => { if (cam.files && cam.files[0]) saveAvatarFile(cam.files[0]); };
    if (gal) gal.onchange = () => { if (gal.files && gal.files[0]) saveAvatarFile(gal.files[0]); };
    const rm = document.getElementById("avatar-remove");
    if (rm) rm.onclick = () => removeAvatar();
    const pw = document.getElementById("profile-password");
    if (pw) pw.onclick = () => { window._profileOpen = false; window._pwView = true; render(); };
    const remind = document.getElementById("lesson-remind-toggle");
    if (remind) remind.onclick = async () => {
      const next = !lessonRemindersOn();
      user.lessonReminders = next;
      const me = (state.staff || []).find((s) => s.authId === user.authId || s.username === user.username);
      if (me) me.lessonReminders = next;
      sessionStorage.setItem(SESSION, JSON.stringify(user));
      const sb = sbClient();
      if (sb) {
        const res = await sb.rpc("set_own_lesson_reminders", { p_on: next });
        if (res.error) {
          const upd = await sb.from("staff_profiles").update({ lesson_reminders: next }).eq("id", user.authId);
          if (upd.error) user.lessonReminders = !next;
        }
      }
      render();
    };
    const notesClose = document.getElementById("notes-close");
    const notesScrim = document.getElementById("notes-scrim");
    const closeNotes = () => { window._notesOpen = false; render(); };
    if (notesClose) notesClose.onclick = closeNotes;
    if (notesScrim) notesScrim.onclick = closeNotes;
    const notesBroadcast = document.getElementById("notes-broadcast");
    if (notesBroadcast) notesBroadcast.onclick = () => { window._notesOpen = false; window._newsFocus = "sec-compose"; go("/news"); };
    const dashNotes = document.getElementById("dash-notes");
    if (dashNotes) dashNotes.onclick = () => { window._notesOpen = true; loadBroadcasts().then(function () { render(); }).catch(function () { render(); }); };
    const quickClose = document.getElementById("quick-close");
    const quickScrim = document.getElementById("quick-scrim");
    const closeQuick = () => { window._quickOpen = false; render(); };
    if (quickClose) quickClose.onclick = closeQuick;
    if (quickScrim) quickScrim.onclick = closeQuick;
    const goQuick = (fn) => { window._quickOpen = false; fn(); };
    const qaBroadcast = document.getElementById("qa-broadcast");
    if (qaBroadcast) qaBroadcast.onclick = () => goQuick(() => { window._newsFocus = "sec-compose"; go("/news"); });
    const qaTt = document.getElementById("qa-timetable");
    if (qaTt) qaTt.onclick = () => goQuick(() => { window._ttTab = "publish"; go("/timetable"); });
    const qaRota = document.getElementById("qa-rota");
    if (qaRota) qaRota.onclick = () => goQuick(() => { go("/rota"); setTimeout(() => { const b = document.getElementById("publish-rota"); if (b) b.click(); else persist(); }, 40); });
    const qaStaff = document.getElementById("qa-staff");
    if (qaStaff) qaStaff.onclick = () => goQuick(() => go(isSuper(user) ? "/control" : "/admin"));
    const qaNote = document.getElementById("qa-note");
    if (qaNote) qaNote.onclick = () => goQuick(() => { window._logTab = "notes"; window._noteFormOpen = true; go("/log"); });
    const qaChat = document.getElementById("qa-chat");
    if (qaChat) qaChat.onclick = () => goQuick(() => { window._logTab = "chat"; go("/log"); });
    const qaMine = document.getElementById("qa-tt");
    if (qaMine) qaMine.onclick = () => goQuick(() => { window._ttTab = "mine"; go("/timetable"); });
    const qaExtra = document.getElementById("qa-extra");
    if (qaExtra) qaExtra.onclick = () => goQuick(() => { window._ttTab = "extra"; window._extraSheet = true; go("/timetable"); });
    const emptyPub = document.getElementById("empty-publish-tt");
    if (emptyPub) emptyPub.onclick = () => { window._ttTab = "publish"; render(); };
  }
  function bindPullRefresh() {
    const path = route();
    if (path !== "/" && path !== "/timetable" && path !== "/log") return;
    const scroller = document.getElementById("desk-scroll");
    const hint = document.getElementById("ptr-hint");
    if (!scroller) return;
    let startY = 0;
    let pulling = false;
    scroller.addEventListener("touchstart", (e) => {
      if (scroller.scrollTop > 0) return;
      startY = e.touches[0].clientY;
      pulling = true;
    }, { passive: true });
    scroller.addEventListener("touchmove", (e) => {
      if (!pulling) return;
      const dy = e.touches[0].clientY - startY;
      if (hint) hint.classList.toggle("show", dy > 56);
    }, { passive: true });
    scroller.addEventListener("touchend", async () => {
      if (!pulling) return;
      pulling = false;
      const show = hint && hint.classList.contains("show");
      if (hint) hint.classList.remove("show");
      if (!show) return;
      haptic(10);
      window._ttFetch = false;
      window._newsFetch = false;
      try {
        await Promise.all([pullCloud(), pullStaff(), loadBroadcasts(), path === "/timetable" || path === "/" ? loadTimetables() : Promise.resolve()]);
      } catch (e) {}
      render();
    });
  }
  function bind() {
    const loginForm = document.getElementById("login-form");
    function bindTheme() {
      const themeBtn = document.getElementById("theme-btn");
      if (!themeBtn) return;
      themeBtn.onclick = () => {
        localStorage.setItem(THEME, currentTheme() === "dark" ? "light" : "dark");
        applyTheme();
        render();
      };
    }
    bindTheme();
    const pwToggle = document.getElementById("pw-toggle");
    const pwInput = document.getElementById("login-pass");
    if (pwToggle && pwInput) {
      pwToggle.onclick = () => {
        const show = pwInput.type === "password";
        pwInput.type = show ? "text" : "password";
        const lbl = pwToggle.querySelector(".lg-eye-label");
        if (lbl) lbl.textContent = show ? "Hide" : "Show";
        pwToggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
        const ico = pwToggle.querySelector(".lg-eye-icon svg");
        if (ico) ico.innerHTML = show
          ? '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'
          : '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20 20 4"/>';
      };
    }
    const installBtn = document.getElementById("install-btn");
    if (installBtn) {
      installBtn.onclick = async () => {
        if (window._p2Install) {
          window._p2Install.prompt();
          try { await window._p2Install.userChoice; } catch (e) {}
          window._p2Install = null;
          return;
        }
        const err = document.getElementById("login-error");
        if (err) {
          err.hidden = false;
          err.textContent = "On this phone: open the browser menu and tap Add to Home screen (or Share → Add to Home Screen).";
        }
      };
    }
    if (loginForm) {
      loginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(loginForm);
        let username = String(fd.get("username") || "").trim().toLowerCase();
        if (username === "arch") username = "akampwera.arc";
        const password = String(fd.get("password") || "");
        const err = document.getElementById("login-error");
        const submitBtn = document.getElementById("login-submit");
        function readyBtn() {
          if (!submitBtn) return;
          submitBtn.disabled = false;
          const l = submitBtn.querySelector(".lg-submit-label");
          if (l) l.textContent = "Enter the staff desk";
        }
        function fail(msg) {
          err.textContent = msg;
          readyBtn();
        }
        if (!username || !password) {
          fail("Enter your username and password.");
          return;
        }
        const waitMs = loginWaitMs();
        if (waitMs > 0) {
          fail("Too many tries. Wait " + Math.ceil(waitMs / 1000) + " seconds and try again.");
          return;
        }
        if (submitBtn) {
          submitBtn.disabled = true;
          const l = submitBtn.querySelector(".lg-submit-label");
          if (l) l.textContent = "Signing in…";
        }
        const cfg = window.P2_SUPABASE;
        if (cfg && window.supabase && cfg.url && cfg.anonKey) {
          try {
            const sb = sbClient();
            const email = username + "@" + (cfg.emailDomain || "dutodesk.p2.internal");
            const { data, error } = await sb.auth.signInWithPassword({ email, password });
            if (error || !data.user) {
              const wait = noteLoginFailure();
              fail(wait ? "Too many tries. Wait " + Math.ceil(wait / 1000) + " seconds and try again." : loginErrorText(error));
              return;
            }
            clearLoginFailures();
            await completeSignIn(sb, data.user, username);
            return;
          } catch (ex) {
            fail(loginErrorText(ex) || "Could not reach the school server. Check data and try again.");
            return;
          }
        }
        fail("The school server could not be reached. Check your data connection and try again.");
      });
      const fpLogin = document.getElementById("fp-login");
      if (fpLogin) {
        fpLogin.onclick = () => { runFingerprintLogin(false); };
        fpAvailable().then((ok) => {
          if (!ok) {
            const f = document.getElementById("fp-login");
            if (f) { const nxt = f.nextElementSibling; f.remove(); if (nxt && nxt.classList.contains("lg-or-pw")) nxt.remove(); }
            const card = document.getElementById("login-form");
            if (card) card.classList.remove("fp-on");
          } else if (!window._fpAuto) {
            window._fpAuto = true;
            setTimeout(() => { if (document.getElementById("fp-login")) runFingerprintLogin(true); }, 450);
          }
        });
      }
      return;
    }
    if (window._deskPoll) {
      clearInterval(window._deskPoll);
      window._deskPoll = null;
    }
    if (route() === "/log") {
      const deskWeekSel = document.getElementById("desk-week");
      if (deskWeekSel) {
        deskWeekSel.onchange = () => {
          window._deskWeekId = deskWeekSel.value;
          window._reportOpen = false;
          render();
        };
      }
      const dayBtn = document.getElementById("shift-day");
      const nightBtn = document.getElementById("shift-night");
      if (dayBtn) dayBtn.onclick = () => { window._deskShift = "day"; window._reportOpen = false; render(); };
      if (nightBtn) nightBtn.onclick = () => { window._deskShift = "night"; window._reportOpen = false; render(); };

      function nearBottom(el) {
        if (!el) return true;
        return el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }
      function paintJump() {
        const chatEl = document.getElementById("chat-log");
        const jump = document.getElementById("chat-jump");
        if (!jump) return;
        jump.hidden = !chatEl || nearBottom(chatEl) || !window._deskHasNew;
      }
      async function fillSignedImages(rootEl) {
        const sb = sbClient();
        if (!sb || !rootEl) return;
        const imgs = rootEl.querySelectorAll("img[data-signed]");
        for (let i = 0; i < imgs.length; i++) {
          const img = imgs[i];
          const path = img.getAttribute("data-signed");
          if (!path) continue;
          window._signedUrls = window._signedUrls || {};
          if (!window._signedUrls[path]) {
            const signed = await sb.storage.from(ATTACH_BUCKET).createSignedUrl(path, 3600);
            if (signed && signed.data && signed.data.signedUrl) window._signedUrls[path] = signed.data.signedUrl;
          }
          const signedSrc = safeMediaUrl(window._signedUrls[path]);
          if (signedSrc) img.src = signedSrc;
        }
      }
      function placeChatLayer(layer, anchor) {
        const rect = anchor.getBoundingClientRect();
        const mine = layer.classList.contains("me");
        const width = Math.min(300, window.innerWidth - 24);
        let left = mine ? rect.right - width : rect.left;
        left = Math.max(12, Math.min(left, window.innerWidth - width - 12));
        layer.style.left = left + "px";
        layer.style.width = width + "px";
        const estimated = 220;
        let top = rect.top;
        if (top + estimated > window.innerHeight - 12) top = Math.max(12, window.innerHeight - estimated - 12);
        layer.style.top = top + "px";
      }
      function openChatMenu(msg, anchor) {
        if (!msg || !msg.id) return;
        const canEdit = canEditChat(msg);
        const canCopy = canCopyChat(msg);
        const canDelete = canDeleteChat(msg);
        if (!canEdit && !canCopy && !canDelete) return;
        closeChatOverlays();
        window._chatMenuId = msg.id;
        const group = anchor.closest(".dl-grp");
        if (group) group.classList.add("lp-target");
        const scrim = document.createElement("div");
        scrim.className = "chat-scrim";
        scrim.onclick = closeChatOverlays;
        const layer = document.createElement("div");
        layer.className = "lp-layer " + (isOwnChat(msg) ? "me" : "them");
        const bubble = msg.deleted_at
          ? deletedBubbleHtml(msg, "")
          : '<div class="dl-b">' + (msg.body ? formatChatHtml(msg.body) : escapeHtml(msg.attachment_name || "Attachment")) + "</div>";
        layer.innerHTML = '<div class="lp-msg">' + bubble + avatarHtml(msg.author_name, msg.author_username) + "</div>" +
          '<div class="lp-menu">' +
          (canEdit ? '<button type="button" class="lp-item" data-act="edit">' + ICON_EDIT + "<span>Edit</span></button>" : "") +
          (canCopy ? '<button type="button" class="lp-item" data-act="copy">' + ICON_COPY + "<span>Copy</span></button>" : "") +
          (canDelete ? '<button type="button" class="lp-item danger" data-act="delete">' + ICON_TRASH + "<span>Delete</span></button>" : "") +
          ((canEdit || canDelete) ? '<div class="lp-hint">' + ICON_CLOCK + "<span>Edit within 15 min · Delete any time</span></div>" : "") +
          "</div>";
        document.body.appendChild(scrim);
        document.body.appendChild(layer);
        placeChatLayer(layer, group || anchor);
        layer.querySelectorAll(".lp-item").forEach((btn) => {
          btn.onclick = () => {
            const act = btn.dataset.act;
            if (act === "copy") {
              closeChatOverlays();
              copyChatText(msg.body);
              return;
            }
            if (act === "edit") {
              closeChatOverlays();
              startChatEdit(msg);
              return;
            }
            if (act === "delete") openDeleteSheet(msg);
          };
        });
      }
      function copyChatText(text) {
        const value = String(text || "");
        if (!value) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(value).catch(function () {});
          return;
        }
        const box = document.createElement("textarea");
        box.value = value;
        document.body.appendChild(box);
        box.select();
        try { document.execCommand("copy"); } catch (e) {}
        box.remove();
      }
      function startChatEdit(msg) {
        if (!canEditChat(msg)) return;
        window._chatDraft = window._chatEdit ? window._chatDraft : String((document.getElementById("chat-body") || {}).value || "");
        window._chatEdit = { id: msg.id, original: msg.body || "", hasAttach: !!msg.attachment_path };
        render();
      }
      function cancelChatEdit() {
        const draft = window._chatDraft || "";
        window._chatEdit = null;
        window._chatDraft = "";
        render();
        const box = document.getElementById("chat-body");
        if (box) {
          box.value = draft;
          growChatBox();
        }
      }
      function openDeleteSheet(msg) {
        if (!canDeleteChat(msg)) return;
        closeChatOverlays();
        window._chatDeleteId = msg.id;
        const group = document.querySelector('.dl-b[data-id="' + msg.id + '"], .dl-thumb[data-id="' + msg.id + '"], .dl-file[data-id="' + msg.id + '"]');
        const wrap = group && group.closest(".dl-grp");
        if (wrap) wrap.classList.add("del-target");
        const scrim = document.createElement("div");
        scrim.className = "chat-scrim soft";
        scrim.onclick = closeChatOverlays;
        const sheet = document.createElement("div");
        sheet.className = "del-sheet";
        const own = isOwnChat(msg);
        sheet.innerHTML = '<div class="grab"></div><h3>Delete message?</h3>' +
          '<button type="button" class="del-opt red" data-del="everyone">' + ICON_TRASH + "<span>Delete for everyone</span></button>" +
          (own || !isAdmin(user) ? '<button type="button" class="del-opt" data-del="me">' + ICON_TRASH_ME + "<span>Delete for me</span></button>" : "") +
          '<button type="button" class="del-opt cancel" data-del="cancel">Cancel</button>' +
          '<p class="del-note">Delete any time, no time limit. Admins can delete anyone’s message.</p>';
        document.body.appendChild(scrim);
        document.body.appendChild(sheet);
        sheet.querySelectorAll("[data-del]").forEach((btn) => {
          btn.onclick = () => {
            const kind = btn.dataset.del;
            if (kind === "cancel") { closeChatOverlays(); return; }
            if (kind === "everyone") deleteChatEveryone(msg);
            if (kind === "me") hideChatForMe(msg);
          };
        });
      }
      async function deleteChatEveryone(msg) {
        const sb = sbClient();
        if (!sb || !msg || !msg.id) return;
        const path = msg.attachment_path || "";
        const res = await sb.rpc("duty_chat_delete", { p_id: msg.id });
        if (res.error) {
          if (missingRpc(res.error)) {
            window._deskChatMutateReady = false;
            closeChatOverlays();
            renderChat(window._deskChats || []);
            return;
          }
          alert(res.error.message || "Could not delete that message.");
          return;
        }
        if (path) {
          try { await sb.storage.from(ATTACH_BUCKET).remove([path]); } catch (e) {}
        }
        closeChatOverlays();
        await loadDesk();
      }
      async function hideChatForMe(msg) {
        const sb = sbClient();
        if (!msg || !msg.id) return;
        rememberHiddenId(msg.id);
        window._deskHiddenIds = (window._deskHiddenIds || []).concat([msg.id]);
        if (sb) {
          const rpc = await sb.rpc("duty_chat_hide", { p_id: msg.id });
          if (rpc.error) {
            const ins = await sb.from("duty_chat_hidden").insert({ user_id: user.authId, message_id: msg.id });
            if (ins.error && missingRpc(rpc.error) && missingSchema(ins.error)) {
              // Keep the local hide so this phone still drops the bubble.
            } else if (ins.error && String(ins.error.code || "") !== "23505") {
              alert("Could not hide that message on every phone. It is hidden on this phone.");
            }
          }
        }
        closeChatOverlays();
        renderChat(window._deskChats || []);
      }
      async function saveChatEdit(body) {
        const sb = sbClient();
        const edit = window._chatEdit;
        if (!sb || !edit) return;
        const res = await sb.rpc("duty_chat_edit", { p_id: edit.id, p_body: body });
        if (res.error) {
          if (missingRpc(res.error)) {
            window._deskChatMutateReady = false;
            window._chatEdit = null;
            render();
            return;
          }
          alert(res.error.message || "Could not save that edit.");
          return;
        }
        window._chatEdit = null;
        window._chatDraft = "";
        render();
        await loadDesk();
      }
      function bindChatMessageActions(chatEl) {
        if (!chatEl) return;
        let pressTimer = null;
        let pressTarget = null;
        function clearPress() {
          if (pressTimer) clearTimeout(pressTimer);
          pressTimer = null;
          pressTarget = null;
        }
        function targetMsg(node) {
          const hit = node && node.closest ? node.closest("[data-id]") : null;
          if (!hit || !chatEl.contains(hit)) return null;
          return findChatMsg(hit.getAttribute("data-id"));
        }
        chatEl.querySelectorAll("[data-id]").forEach((el) => {
          el.addEventListener("contextmenu", (e) => {
            const msg = targetMsg(el);
            if (!msg) return;
            e.preventDefault();
            openChatMenu(msg, el);
          });
        });
        chatEl.addEventListener("pointerdown", (e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          const msg = targetMsg(e.target);
          if (!msg) return;
          pressTarget = e.target.closest("[data-id]");
          pressTimer = setTimeout(() => {
            if (pressTarget) openChatMenu(msg, pressTarget);
            clearPress();
          }, 480);
        });
        chatEl.addEventListener("pointerup", clearPress);
        chatEl.addEventListener("pointercancel", clearPress);
        chatEl.addEventListener("pointermove", (e) => {
          if (!pressTarget) return;
          if (Math.abs(e.movementX) + Math.abs(e.movementY) > 8) clearPress();
        });
      }
      function seenPeople(msg) {
        const reads = window._deskReads || [];
        const stamp = msg && msg.created_at ? new Date(msg.created_at).getTime() : 0;
        return reads.filter((r) => r.user_id !== user.authId && new Date(r.last_read_at).getTime() >= stamp).map((r) => {
          const named = (window._deskReadNames || {})[r.user_id];
          return named || "Staff";
        });
      }
      function renderChat(chats) {
        const chatEl = document.getElementById("chat-log");
        if (!chatEl) return;
        const keepMenu = window._chatMenuId;
        const keepDelete = window._chatDeleteId;
        closeChatOverlays();
        const w = deskWeek();
        const shift = window._deskShift || "day";
        const team = shift === "night" ? (w && w.night) : (w && w.day);
        const stick = nearBottom(chatEl) || window._chatStick !== false;
        const pending = window._pendingChat || [];
        const hidden = hiddenChatIds();
        const rows = (chats || []).concat(pending).filter((m) => !m.id || !hidden[String(m.id)]);
        if (!rows.length) {
          chatEl.innerHTML = emptyStateHtml("No messages yet", "Say hello to the " + (shift === "night" ? "night" : "day") + " team. Messages stay in this week's duty room.");
          return;
        }
        let html = "";
        let lastDay = "";
        let i = 0;
        const mineLatest = rows.filter((m) => m.author_username === user.username && !m._pending && !m._failed && !m.deleted_at).slice(-1)[0];
        while (i < rows.length) {
          const first = rows[i];
          const day = kampalaDate(first.created_at);
          if (day !== lastDay) {
            html += '<div class="dl-day"><span>' + escapeHtml(dayChipLabel(day)) + "</span></div>";
            lastDay = day;
          }
          const mine = first.author_username === user.username;
          const group = [first];
          let j = i + 1;
          while (j < rows.length && rows[j].author_username === first.author_username && kampalaDate(rows[j].created_at) === day && !rows[j]._pending && !first._pending && !rows[j].deleted_at && !first.deleted_at) {
            group.push(rows[j]);
            j++;
          }
          const tag = mine ? "" : roleTagFor(first.author_name, first.author_username, team);
          const last = group[group.length - 1];
          const editing = window._chatEdit && group.some((m) => String(m.id) === String(window._chatEdit.id));
          html += '<div class="dl-grp' + (mine ? " me" : " them") + (editing ? " editing-src" : "") + '" data-group="' + escapeHtml(first.id || first._localId || "") + '">' +
            (mine ? "" : avatarHtml(first.author_name, first.author_username)) +
            '<div class="dl-col">' +
            (mine ? "" : '<div class="dl-nm">' + escapeHtml(first.author_name) + (tag ? " <small>" + escapeHtml(tag) + "</small>" : "") + "</div>") +
            group.map((m, idx) => {
              const mid = group.length > 1 && idx > 0 ? " mid" : "";
              const idAttr = m.id ? ' data-id="' + escapeHtml(m.id) + '"' : "";
              if (m.deleted_at) return deletedBubbleHtml(m, mid);
              const body = m.body ? '<div class="dl-b' + mid + '"' + idAttr + ">" + formatChatHtml(m.body) + "</div>" : "";
              const attach = attachChipHtml(m);
              const attachWrap = attach && m.id ? attach.replace("<button ", '<button data-id="' + escapeHtml(m.id) + '" ') : attach;
              return body + attachWrap;
            }).join("") +
            '<div class="dl-st">' + escapeHtml(fmtTime(last.created_at)) +
            (group.some((m) => m.edited_at && !m.deleted_at) ? ' <span class="edited-tag">Edited</span>' : "") +
            (last.deleted_at && deletedByAdmin(last) ? ' <span class="edited-tag">Removed by admin</span>' : "") +
            (first._pending ? " · Sending" : "") +
            (first._failed ? ' · <button type="button" class="dl-retry" data-retry="' + escapeHtml(first._localId) + '">Retry</button>' : "") +
            (mine && !first._pending && !first._failed && !last.deleted_at ? (window._deskReadsReady && mineLatest && last.id === mineLatest.id
              ? (function () {
                const who = seenPeople(mineLatest);
                const seen = who.length > 0;
                return ' <span class="dl-ticks' + (seen ? " seen" : "") + '">' + (seen ? "✓✓" : "✓") + "</span>" +
                  (seen ? ' · <button type="button" class="dl-seen" id="seen-btn">' + (who.length === 1 ? "Seen" : "Seen by " + who.length) + "</button>" : "");
              }())
              : ' <span class="dl-ticks">✓</span>') : "") +
            "</div></div>" +
            (mine ? avatarHtml(first.author_name, first.author_username) : "") +
            "</div>";
          i = j;
        }
        chatEl.innerHTML = html;
        fillSignedImages(chatEl).catch(function () {});
        chatEl.querySelectorAll(".dl-retry").forEach((btn) => {
          btn.onclick = () => retryPending(btn.dataset.retry);
        });
        chatEl.querySelectorAll(".dl-thumb").forEach((btn) => {
          btn.onclick = () => openAttach(btn.dataset.path, true);
        });
        chatEl.querySelectorAll(".dl-file").forEach((btn) => {
          btn.onclick = () => openAttach(btn.dataset.path, false);
        });
        bindChatMessageActions(chatEl);
        const seenBtn = document.getElementById("seen-btn");
        if (seenBtn && mineLatest) {
          seenBtn.onclick = () => {
            const pop = document.getElementById("seen-pop");
            const who = seenPeople(mineLatest);
            if (!pop) return;
            pop.hidden = false;
            pop.innerHTML = "<b>Seen by</b>" + who.map((n) => "<span>" + escapeHtml(n) + "</span>").join("") + '<button type="button" id="seen-close">Close</button>';
            const close = document.getElementById("seen-close");
            if (close) close.onclick = () => { pop.hidden = true; };
          };
        }
        if (stick) {
          chatEl.scrollTop = chatEl.scrollHeight;
          window._deskHasNew = false;
        } else {
          window._deskHasNew = true;
        }
        paintJump();
        if (keepMenu) {
          const again = findChatMsg(keepMenu);
          const el = again && chatEl.querySelector('[data-id="' + keepMenu + '"]');
          if (again && el) openChatMenu(again, el);
        } else if (keepDelete) {
          const againDel = findChatMsg(keepDelete);
          if (againDel) openDeleteSheet(againDel);
        }
      }
      function renderNotes(notes) {
        const notesEl = document.getElementById("notes-log");
        if (!notesEl) return;
        const days = [];
        (notes || []).forEach((n) => { if (days.indexOf(n.note_date) === -1) days.push(n.note_date); });
        days.sort();
        if (!days.length) {
          notesEl.innerHTML = emptyStateHtml("No notes this week yet", "Tap Add note to write the first record for this duty team.");
          return;
        }
        notesEl.innerHTML = days.map((iso) => {
          const hits = (notes || []).filter((n) => n.note_date === iso);
          return '<div class="dl-dayh"><b>' + escapeHtml(dayChipLabel(iso)) + "</b><span>" + hits.length + (hits.length === 1 ? " note" : " notes") + "</span></div>" +
            '<div class="dl-tl">' + hits.map((n) => {
              const parsed = parseNoteBody(n.body);
              const style = CAT_STYLE[parsed.cat] || CAT_STYLE.General;
              return '<article class="dl-note"><span class="dl-dot" style="background:' + style.dot + '"></span>' +
                '<div class="dl-nc"><div class="dl-top"><span class="dl-tag" style="color:' + style.color + ";background:" + style.bg + '">' + escapeHtml(parsed.cat) + '</span><span class="dl-tm">' + escapeHtml(fmtTime(n.created_at)) + "</span></div>" +
                "<p>" + formatChatHtml(parsed.text) + "</p>" + attachChipHtml(n) +
                '<div class="dl-au">' + avatarHtml(n.author_name, n.author_username, "sm") + "<span>" + escapeHtml(n.author_name) + "</span></div></div></article>";
            }).join("") + "</div>";
        }).join("");
        fillSignedImages(notesEl).catch(function () {});
        notesEl.querySelectorAll(".dl-thumb").forEach((btn) => { btn.onclick = () => openAttach(btn.dataset.path, true); });
        notesEl.querySelectorAll(".dl-file").forEach((btn) => { btn.onclick = () => openAttach(btn.dataset.path, false); });
      }
      async function probeDeskCaps(sb, chats, notes) {
        if (window._deskCapsProbed) return;
        window._deskCapsProbed = true;
        let sample = (chats && chats[0]) || (notes && notes[0]) || null;
        if (!sample) {
          const anyChat = await sb.from("duty_chat").select("*").limit(1);
          sample = (anyChat.data && anyChat.data[0]) || null;
        }
        if (!sample) {
          const anyNote = await sb.from("duty_notes").select("*").limit(1);
          sample = (anyNote.data && anyNote.data[0]) || null;
        }
        const attachProbe = await sb.from("duty_chat").select("attachment_path").limit(1);
        const colsReady = !attachProbe.error || !!(sample && Object.prototype.hasOwnProperty.call(sample, "attachment_path"));
        window._deskAttachReady = colsReady;
        window._deskReadsReady = false;
        window._deskBucketReady = false;
        const mutateProbe = await sb.from("duty_chat").select("edited_at, deleted_at, deleted_by").limit(1);
        window._deskChatMutateReady = !mutateProbe.error;
        if (window._deskChatMutateReady) {
          const hideProbe = await sb.from("duty_chat_hidden").select("message_id").limit(1);
          window._deskChatHideReady = !hideProbe.error;
        } else {
          window._deskChatHideReady = false;
        }
        if (!colsReady) return;
        const readProbe = await sb.from("duty_chat_reads").select("user_id").limit(1);
        window._deskReadsReady = !readProbe.error;
        try {
          const buck = await sb.storage.from(ATTACH_BUCKET).list("", { limit: 1 });
          window._deskBucketReady = !buck.error;
        } catch (e) {
          window._deskBucketReady = false;
        }
      }
      async function markChatRead(sb, w, shift) {
        if (!window._deskReadsReady || !sb || !w || !user.authId) return;
        await sb.from("duty_chat_reads").upsert({
          term_id: activeTerm().id,
          week_id: w.id,
          shift: shift,
          user_id: user.authId,
          last_read_at: new Date().toISOString()
        }, { onConflict: "term_id,week_id,shift,user_id" });
      }
      async function loadDesk() {
        const sb = sbClient();
        const w = deskWeek();
        const shift = window._deskShift || "day";
        const chatEl = document.getElementById("chat-log");
        if (!sb || !w) {
          if (chatEl) chatEl.innerHTML = "<p class=\"hint\">Sign in to the school server to use chat.</p>";
          return;
        }
        if (!canAccessDutyRoom(w, shift, user)) {
          if (chatEl) chatEl.innerHTML = "";
          return;
        }
        const attachBefore = window._deskAttachReady;
        const bucketBefore = window._deskBucketReady;
        const termId = activeTerm().id;
        let chatsRes = await sb.from("duty_chat").select("*").eq("term_id", termId).eq("week_id", w.id).eq("shift", shift).order("created_at", { ascending: true });
        let notesRes = await sb.from("duty_notes").select("*").eq("term_id", termId).eq("week_id", w.id).eq("shift", shift).order("note_date", { ascending: true }).order("created_at", { ascending: true });
        window._deskChats = chatsRes.data || [];
        window._deskNotes = notesRes.data || [];
        await probeDeskCaps(sb, window._deskChats, window._deskNotes);
        if (window._deskChatMutateReady == null && window._deskChats[0] && Object.prototype.hasOwnProperty.call(window._deskChats[0], "edited_at")) {
          window._deskChatMutateReady = true;
        }
        if (window._deskChatHideReady && user.authId) {
          const hidden = await sb.from("duty_chat_hidden").select("message_id").eq("user_id", user.authId);
          if (!hidden.error) window._deskHiddenIds = (hidden.data || []).map((r) => r.message_id);
        }
        if (attachBefore !== window._deskAttachReady || bucketBefore !== window._deskBucketReady) {
          render();
          return;
        }
        if (window._deskReadsReady) {
          const reads = await sb.from("duty_chat_reads").select("user_id, last_read_at").eq("term_id", termId).eq("week_id", w.id).eq("shift", shift);
          if (reads.error && missingSchema(reads.error)) window._deskReadsReady = false;
          else {
            window._deskReads = reads.data || [];
            const ids = window._deskReads.map((r) => r.user_id).filter(Boolean);
            window._deskReadNames = window._deskReadNames || {};
            if (ids.length) {
              const profs = await sb.from("staff_profiles").select("id, full_name").in("id", ids);
              (profs.data || []).forEach((p) => { window._deskReadNames[p.id] = p.full_name; });
            }
          }
          await markChatRead(sb, w, shift);
        }
        renderChat(window._deskChats);
        renderNotes(window._deskNotes);
        if (window._reportOpen) {
          const host = document.getElementById("sunday-report");
          if (host) host.outerHTML = sundayReportHtml(w, shift, window._deskNotes);
          bindReportButtons();
        }
      }
      async function openAttach(path, image) {
        const sb = sbClient();
        if (!sb || !path) return;
        window._signedUrls = window._signedUrls || {};
        if (!window._signedUrls[path]) {
          const signed = await sb.storage.from(ATTACH_BUCKET).createSignedUrl(path, 3600);
          if (signed && signed.data) window._signedUrls[path] = signed.data.signedUrl;
        }
        const url = safeMediaUrl(window._signedUrls[path]);
        if (!url) return;
        if (image) {
          const box = document.getElementById("attach-view");
          const img = document.getElementById("attach-full");
          if (box && img) { img.src = url; box.hidden = false; }
        } else {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      }
      function compressImage(file) {
        return new Promise((resolve) => {
          if (!file || !isImageType(file.type) || file.type === "image/gif" || file.size < 350000) {
            resolve(file);
            return;
          }
          const img = new Image();
          const url = URL.createObjectURL(file);
          img.onload = () => {
            const max = 1600;
            let w = img.width, h = img.height;
            if (w > max || h > max) {
              const s = Math.min(max / w, max / h);
              w = Math.round(w * s); h = Math.round(h * s);
            }
            const canvas = document.createElement("canvas");
            canvas.width = w; canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            canvas.toBlob((blob) => {
              URL.revokeObjectURL(url);
              if (!blob) { resolve(file); return; }
              resolve(new File([blob], (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" }));
            }, "image/jpeg", 0.82);
          };
          img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
          img.src = url;
        });
      }
      async function prepareAttach(file) {
        if (!file) return null;
        const type = String(file.type || "").toLowerCase();
        if (!ATTACH_MIME[type]) throw new Error("Use a photo (JPEG, PNG, WebP, GIF) or a PDF.");
        let ready = file;
        if (isImageType(type)) ready = await compressImage(file);
        if (ready.size > ATTACH_MAX) throw new Error("Keep attachments to 10 MB or smaller.");
        return ready;
      }
      async function uploadAttach(sb, w, shift, file) {
        const ext = ATTACH_MIME[file.type] || "bin";
        const path = activeTerm().id + "/" + w.id + "/" + shift + "/" + newUuid() + "." + ext;
        const up = await sb.storage.from(ATTACH_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
        if (up.error) throw new Error("Could not upload the attachment.");
        return { attachment_path: path, attachment_name: file.name || ("file." + ext), attachment_type: file.type, attachment_size: file.size };
      }
      async function sendChat(body, file, localId) {
        const sb = sbClient();
        const w = deskWeek();
        const shift = window._deskShift || "day";
        if (!sb || !w || !canOpenChat(w, shift, user)) return;
        const pending = {
          _localId: localId || newUuid(),
          _pending: true,
          author_username: user.username,
          author_name: user.name,
          body: body,
          created_at: new Date().toISOString()
        };
        window._pendingChat = (window._pendingChat || []).filter((m) => m._localId !== pending._localId).concat([pending]);
        window._chatStick = true;
        renderChat(window._deskChats || []);
        try {
          let attach = null;
          if (file) {
            const ready = await prepareAttach(file);
            attach = await uploadAttach(sb, w, shift, ready);
            pending.attachment_path = attach.attachment_path;
            pending.attachment_name = attach.attachment_name;
            pending.attachment_type = attach.attachment_type;
          }
          const row = { term_id: activeTerm().id, week_id: w.id, shift: shift, body: body || "" };
          if (attach && window._deskAttachReady !== false) Object.assign(row, attach);
          const ins = await sb.from("duty_chat").insert(row).select("id").single();
          if (ins.error) throw ins.error;
          window._pendingChat = (window._pendingChat || []).filter((m) => m._localId !== pending._localId);
          await loadDesk();
          if (ins.data && ins.data.id) {
            Promise.resolve(sb.functions.invoke(SERVER_FUNCTION, { body: { message_id: ins.data.id } })).catch(function () {});
          }
        } catch (err) {
          pending._pending = false;
          pending._failed = true;
          pending._file = file || null;
          renderChat(window._deskChats || []);
        }
      }
      function retryPending(id) {
        const hit = (window._pendingChat || []).find((m) => m._localId === id);
        if (!hit) return;
        sendChat(hit.body, hit._file, hit._localId);
      }
      function growChatBox() {
        const box = document.getElementById("chat-body");
        const send = document.getElementById("chat-send");
        if (!box) return;
        box.style.height = "auto";
        box.style.height = Math.min(120, box.scrollHeight) + "px";
        const hasFile = !!(window._chatFile);
        const editing = !!window._chatEdit;
        if (send) send.disabled = editing
          ? (!String(box.value || "").trim() && !(window._chatEdit && window._chatEdit.hasAttach))
          : (!String(box.value || "").trim() && !hasFile);
      }
      function liftComposer() {
        const page = document.querySelector(".log-page.is-chat");
        if (!page || !window.visualViewport) return;
        const vv = window.visualViewport;
        const gap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
        page.style.paddingBottom = gap ? gap + "px" : "";
      }

      loadDesk().catch(function () {});
      window._deskPoll = setInterval(function () {
        if (route() !== "/log") {
          clearInterval(window._deskPoll);
          window._deskPoll = null;
          return;
        }
        loadDesk().catch(function () {});
      }, 10000);
      const sbLive = sbClient();
      const liveWeek = deskWeek();
      if (sbLive && liveWeek && canAccessDutyRoom(liveWeek, window._deskShift || "day", user)) {
        try {
          if (window._deskChannel) sbLive.removeChannel(window._deskChannel);
          if (window._deskPresence) sbLive.removeChannel(window._deskPresence);
          const shiftLive = window._deskShift || "day";
          window._deskChannel = sbLive.channel("desk-" + activeTerm().id + "-" + liveWeek.id + "-" + shiftLive)
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "duty_chat" }, function () { loadDesk(); })
            .on("postgres_changes", { event: "UPDATE", schema: "public", table: "duty_chat" }, function () { loadDesk(); })
            .on("postgres_changes", { event: "INSERT", schema: "public", table: "duty_notes" }, function () { loadDesk(); })
            .on("postgres_changes", { event: "*", schema: "public", table: "duty_chat_reads" }, function () { loadDesk(); })
            .on("postgres_changes", { event: "*", schema: "public", table: "duty_chat_hidden" }, function () { loadDesk(); })
            .subscribe();
          window._deskPresence = sbLive.channel("duty-presence-" + activeTerm().id + "-" + liveWeek.id + "-" + shiftLive, { config: { presence: { key: user.authId || user.username } } });
          window._deskPresence.on("presence", { event: "sync" }, function () {
            const stateP = window._deskPresence.presenceState() || {};
            const online = [];
            Object.keys(stateP).forEach((k) => {
              const row = (stateP[k] && stateP[k][0]) || {};
              online.push({ username: row.username || k, name: row.name || row.username || "Staff" });
            });
            window._deskOnline = online;
            const head = document.querySelector(".dl-head-copy span");
            const wNow = deskWeek();
            const stNow = wNow ? logShiftState(wNow) : null;
            if (head && stNow) {
              const n = orderTeam(stNow.team).length;
              head.textContent = n + " member" + (n === 1 ? "" : "s") + (online.length ? " · " + online.length + " online" : "");
            }
            const avs = document.querySelector(".dl-avs");
            if (avs && online.length) {
              avs.innerHTML = online.slice(0, 3).map((p) => avatarHtml(p.name, p.username, "sm")).join("") +
                (online.length > 3 ? '<span class="dl-av sm more">+' + (online.length - 3) + "</span>" : "");
            }
          }).subscribe(async (status) => {
            if (status === "SUBSCRIBED") {
              try { await window._deskPresence.track({ username: user.username, name: user.name, online_at: new Date().toISOString() }); } catch (e) {}
            }
          });
        } catch (e) {}
      }

      const chatForm = document.getElementById("chat-form");
      const chatBody = document.getElementById("chat-body");
      const chatFile = document.getElementById("chat-file");
      if (chatBody) {
        if (window._chatEdit) {
          chatBody.value = window._chatEdit.original || "";
          setTimeout(() => { try { chatBody.focus(); } catch (e) {} }, 30);
        } else if (window._chatDraft) chatBody.value = window._chatDraft;
        chatBody.addEventListener("input", growChatBox);
        growChatBox();
      }
      const editCancel = document.getElementById("chat-edit-cancel");
      if (editCancel) editCancel.onclick = () => cancelChatEdit();
      if (chatFile) {
        chatFile.onchange = () => {
          window._chatFile = chatFile.files && chatFile.files[0] ? chatFile.files[0] : null;
          const label = document.getElementById("chat-attach-name");
          if (label) {
            label.hidden = !window._chatFile;
            label.textContent = window._chatFile ? window._chatFile.name : "";
          }
          growChatBox();
        };
      }
      if (chatForm) chatForm.onsubmit = async (e) => {
        e.preventDefault();
        const body = String((chatBody && chatBody.value) || "").trim();
        if (window._chatEdit) {
          if (!body && !(window._chatEdit && window._chatEdit.hasAttach)) return;
          if (body.length > 500) {
            alert("Keep the message to 500 characters or fewer.");
            return;
          }
          await saveChatEdit(body);
          return;
        }
        const file = window._chatFile || null;
        if (!body && !file) return;
        if (body.length > 500) {
          alert("Keep the message to 500 characters or fewer.");
          return;
        }
        if (chatBody) chatBody.value = "";
        window._chatFile = null;
        if (chatFile) chatFile.value = "";
        const label = document.getElementById("chat-attach-name");
        if (label) { label.hidden = true; label.textContent = ""; }
        growChatBox();
        await sendChat(body, file);
      };
      const chatLog = document.getElementById("chat-log");
      if (chatLog) chatLog.addEventListener("scroll", () => {
        window._chatStick = nearBottom(chatLog);
        if (window._chatStick) window._deskHasNew = false;
        paintJump();
      }, { passive: true });
      const jump = document.getElementById("chat-jump");
      if (jump) jump.onclick = () => {
        const el = document.getElementById("chat-log");
        if (el) el.scrollTop = el.scrollHeight;
        window._deskHasNew = false;
        window._chatStick = true;
        paintJump();
      };
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", liftComposer);
        window.visualViewport.addEventListener("scroll", liftComposer);
        liftComposer();
      }

      const addFab = document.getElementById("add-note-fab");
      if (addFab) addFab.onclick = () => { window._noteFormOpen = true; window._noteCat = window._noteCat || "Visitors"; render(); };
      document.querySelectorAll("#note-cats .dl-chip").forEach((btn) => {
        btn.onclick = () => {
          window._noteCat = btn.dataset.cat;
          document.querySelectorAll("#note-cats .dl-chip").forEach((b) => b.classList.toggle("on", b === btn));
        };
      });
      const noteForm = document.getElementById("note-form");
      if (noteForm) noteForm.onsubmit = async (e) => {
        e.preventDefault();
        const sb = sbClient();
        const w = deskWeek();
        const shift = window._deskShift || "day";
        const can = canAccessDutyRoom(w, shift, user);
        if (!sb || !w || !can) return;
        const fd = new FormData(noteForm);
        const text = String(fd.get("body") || "").trim();
        const date = String(fd.get("date") || todayISO());
        if (!text) return;
        const body = packNoteBody(window._noteCat || "General", text);
        if (body.length > 4000) {
          alert("Keep the daily record to 4000 characters or fewer.");
          return;
        }
        const row = { term_id: activeTerm().id, week_id: w.id, shift: shift, note_date: date, body: body };
        const noteFile = document.getElementById("note-file");
        try {
          if (noteFile && noteFile.files && noteFile.files[0] && window._deskAttachReady !== false && window._deskBucketReady !== false) {
            const ready = await prepareAttach(noteFile.files[0]);
            Object.assign(row, await uploadAttach(sb, w, shift, ready));
          }
        } catch (err) {
          const ok = document.getElementById("note-ok");
          if (ok) ok.textContent = (err && err.message) || "Could not attach that file.";
          return;
        }
        const { error } = await sb.from("duty_notes").insert(row);
        const ok = document.getElementById("note-ok");
        if (ok) ok.textContent = error ? "Could not save. Run the Duty log SQL in Supabase." : "Saved.";
        if (!error) {
          window._noteFormOpen = false;
          loadDesk().catch(function () {});
          render();
        }
      };

      function reportText() {
        const w = deskWeek();
        const shift = window._deskShift || "day";
        return { w, shift, text: compileDutyReport(w, shift, window._deskNotes || []), name: "Duty-report-W" + w.week + "-" + shift + "-" + activeTerm().id + ".txt" };
      }
      async function shareReport(text, name) {
        const file = new File([text], name, { type: "text/plain" });
        try {
          if (navigator.share) {
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
              await navigator.share({ title: "Week duty report", text: text, files: [file] });
              return;
            }
            await navigator.share({ title: "Week duty report", text: text });
            return;
          }
        } catch (e) {}
        window.open("https://wa.me/?text=" + encodeURIComponent(text.slice(0, 1800)), "_blank");
      }
      function bindReportButtons() {
        const printBtn = document.getElementById("print-report");
        if (printBtn) printBtn.onclick = () => { window.print(); };
        const shareBtn = document.getElementById("share-report");
        if (shareBtn) shareBtn.onclick = () => {
          const pack = reportText();
          shareReport(pack.text, pack.name);
        };
      }
      const compileBtn = document.getElementById("compile-report");
      if (compileBtn) compileBtn.onclick = () => {
        const pack = reportText();
        download(pack.name, pack.text, "text/plain;charset=utf-8");
        window._reportOpen = true;
        render();
      };
      bindReportButtons();
      const closeAttach = document.getElementById("attach-close");
      if (closeAttach) closeAttach.onclick = () => {
        const box = document.getElementById("attach-view");
        if (box) box.hidden = true;
      };
    }
    const fpMenu = document.getElementById("fp-menu");
    if (fpMenu) fpMenu.onclick = async () => {
      if (fpOn()) {
        if (!confirm("Turn off fingerprint sign-in on this phone?")) return;
        await fpDisable();
        paintFp();
      } else { window._menuOpen = false; window._fpView = true; render(); }
    };
    const fpOnBtn = document.getElementById("fp-on");
    if (fpOnBtn) fpOnBtn.onclick = () => { window._fpView = true; render(); };
    const fpHide = document.getElementById("fp-hide");
    if (fpHide) fpHide.onclick = () => { localStorage.setItem(FP_HIDE_KEY, "1"); paintFp(); };
    paintFp();
    const pushBtn = document.getElementById("push-btn");
    if (pushBtn) pushBtn.onclick = () => togglePush(pushBtn.dataset.state !== "on");
    const pushOn = document.getElementById("push-on");
    if (pushOn) pushOn.onclick = () => togglePush(true);
    if (user && window._pushSyncedFor !== user.id) { window._pushSyncedFor = user.id; pushSync().catch(function () {}); }
    paintPush();
    bindDeskMotion();
    bindPullRefresh();
    const bellBtn = document.getElementById("bell-btn");
    if (bellBtn) bellBtn.onclick = () => {
      haptic(10);
      window._notesOpen = true;
      window._profileOpen = false;
      window._quickOpen = false;
      Promise.all([loadBroadcasts(), loadStaffNotices()]).then(function () { render(); markBroadcastsRead().catch(function () {}); markStaffNoticesRead().catch(function () {}); }).catch(function () { render(); });
    };
    const tabFab = document.getElementById("tab-fab");
    if (tabFab) tabFab.onclick = () => {
      haptic(12);
      window._quickOpen = true;
      window._profileOpen = false;
      window._notesOpen = false;
      render();
    };
    bindPremiumChrome();
    const alertEnable = document.getElementById("alert-enable");
    if (alertEnable) alertEnable.onclick = async () => {
      await togglePush(true);
      const note = document.getElementById("alert-note");
      const st = window._pushState;
      if (note && st !== "on") note.textContent = ALERT_STATUS[st] || "Could not turn alerts on for this phone.";
    };
    const alertTest = document.getElementById("alert-test");
    if (alertTest) alertTest.onclick = () => sendTestAlert();
    const broadcastForm = document.getElementById("broadcast-form");
    if (broadcastForm) broadcastForm.onsubmit = async (e) => {
      e.preventDefault();
      const err = document.getElementById("broadcast-err");
      const ok = document.getElementById("broadcast-ok");
      if (err) err.textContent = "";
      if (ok) ok.textContent = "";
      if (!isEditor(user)) return;
      const fd = new FormData(broadcastForm);
      const title = String(fd.get("title") || "").trim();
      const body = String(fd.get("body") || "").trim();
      const category = String(fd.get("category") || "General");
      if (!title || !body) { if (err) err.textContent = "Write a title and a message."; return; }
      const sb = sbClient();
      if (!sb) { if (err) err.textContent = "The school server could not be reached. Check your data connection."; return; }
      const btn = broadcastForm.querySelector("button[type=submit]");
      if (btn) { btn.disabled = true; btn.textContent = "Sending…"; }
      try {
        const res = await sb.functions.invoke(BROADCAST_FUNCTION, { body: { action: "send", title: title, body: body, category: category } });
        if (res.error || !(res.data && res.data.ok)) {
          let text = "Staff broadcasts are not on the school server yet.";
          try {
            if (res.error && res.error.context) {
              const j = await res.error.context.json();
              const raw = String((j && (j.error || j.message)) || "");
              if (raw && !/not found|404|failed to send/i.test(raw)) text = raw;
            } else if (res.data && res.data.error && !/not found/i.test(res.data.error)) text = res.data.error;
          } catch (ex) {}
          if (err) err.textContent = text;
          return;
        }
        broadcastForm.reset();
        if (ok) ok.textContent = "Broadcast sent. Phones with alerts on: " + (res.data.sent || 0) + ".";
        await loadBroadcasts();
        render();
      } catch (ex) {
        if (err) err.textContent = "Staff broadcasts are not on the school server yet.";
      } finally {
        const b2 = broadcastForm.querySelector("button[type=submit]");
        if (b2) { b2.disabled = false; b2.textContent = "Send broadcast"; }
      }
    };
    document.querySelectorAll(".tt-code-inp").forEach((inp) => {
      inp.onchange = async () => {
        const sb = sbClient();
        const person = (state.staff || []).find((s) => s.id === inp.dataset.id);
        if (!sb || !person || !person.authId) return;
        const TT = window.P2_TT;
        const res = await sb.rpc("admin_set_teacher_code", { p_staff_id: person.authId, p_code: inp.value });
        if (res.error) {
          const msg = String((res.error && res.error.message) || "").toLowerCase();
          window._cloudMsg = (msg.indexOf("does not exist") !== -1 || msg.indexOf("schema cache") !== -1 || msg.indexOf("could not find") !== -1)
            ? "Teacher codes will save after the school server is updated."
            : (res.error.message || "Could not save that teacher code.");
          window._cloudKind = "warn";
          render();
        } else if (TT) {
          person.teacherCode = TT.normCode(inp.value);
        }
      };
    });
    const menuBtn = document.getElementById("menu-btn");
    if (menuBtn) menuBtn.onclick = () => { window._menuOpen = !window._menuOpen; window._termOpen = false; render(); };
    const menuScrim = document.getElementById("menu-scrim");
    if (menuScrim) menuScrim.onclick = () => { window._menuOpen = false; render(); };
    const menuClose = document.getElementById("menu-close");
    if (menuClose) menuClose.onclick = () => { window._menuOpen = false; render(); };
    const termOpen = document.getElementById("term-open");
    if (termOpen) termOpen.onclick = () => { window._termOpen = !window._termOpen; window._menuOpen = false; render(); };
    const logout = document.getElementById("logout");
    if (logout) logout.onclick = () => { signOutNow(); };
    const pwOpen = document.getElementById("pw-open");
    if (pwOpen) pwOpen.onclick = () => { window._menuOpen = false; window._pwView = true; render(); };
    const yearSel = document.getElementById("year-sel");
    const termSel = document.getElementById("term-sel");
    if (yearSel) yearSel.onchange = () => {
      const y = Number(yearSel.value);
      const termNo = Number((document.getElementById("term-sel") || {}).value || activeTerm().term || 1);
      const t = ensureTerm(y, termNo);
      switchTerm(t.id);
    };
    if (termSel) termSel.onchange = () => {
      const y = Number((document.getElementById("year-sel") || {}).value || activeTerm().year);
      const termNo = Number(termSel.value);
      const t = ensureTerm(y, termNo);
      switchTerm(t.id);
    };
    const newTermForm = document.getElementById("new-term-form");
    if (newTermForm) newTermForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!isEditor(user)) return;
      const fd = new FormData(newTermForm);
      const year = Number(fd.get("year"));
      const term = Number(fd.get("term"));
      const id = termId(year, term);
      const existing = (state.terms || []).find((x) => x.id === id);
      if (existing) { switchTerm(id); return; }
      const fresh = { id, year, term, label: termLabel(year, term), weeks: [], planner: [] };
      state.terms = [...(state.terms || []), fresh].sort((a, b) => a.year - b.year || a.term - b.term);
      switchTerm(id);
      persist();
    });
    const publishBtn = document.getElementById("publish-rota");
    if (publishBtn) publishBtn.onclick = () => {
      if (!isEditor(user)) return;
      persist();
    };
    function fillRotaDraft(text, note) {
      const built = parseRotaText(text);
      if (!built.length) {
        if (note) note.textContent = "No weeks found. Use: Week 1 | 2027-01-12 | 2027-01-18 then Day: names / Night: names.";
        return;
      }
      window._rotaDraft = built;
      if (note) note.textContent = "Check the " + built.length + " week(s) below, then save.";
      render();
    }
    const parseTextBtn = document.getElementById("parse-text");
    if (parseTextBtn) parseTextBtn.onclick = () => {
      if (!isEditor(user)) return;
      const raw = (document.getElementById("rota-text") || document.getElementById("scan-text") || {}).value || "";
      const scan = document.getElementById("scan-text");
      const text = raw.trim() || (scan ? scan.value : "");
      fillRotaDraft(text, document.getElementById("parse-note"));
    };
    bindPhotoInputs(["scan-file", "scan-camera"], "scan-preview", "_scanFile");
    const scanRead = document.getElementById("scan-read");
    if (scanRead) scanRead.onclick = async () => {
      if (!isEditor(user)) return;
      const note = document.getElementById("scan-note");
      const file = window._scanFile;
      const photoProblem = photoRejectReason(file);
      if (photoProblem) {
        if (note) note.textContent = photoProblem;
        return;
      }
      if (note) note.textContent = "Reading the photo… keep the page open.";
      try {
        const Tesseract = await loadTesseract();
        const result = await Tesseract.recognize(file, "eng");
        const text = (result && result.data && result.data.text) || "";
        window._scanText = text;
        const box = document.getElementById("scan-text");
        if (box) box.value = text;
        const rota = document.getElementById("rota-text");
        if (rota && !rota.value.trim()) rota.value = text;
        if (note) note.textContent = "Check the names, then tap Build weeks from text.";
        fillRotaDraft(text, note);
      } catch (err) {
        if (note) note.textContent = "Could not read that photo. Type the rota instead. The photo is still attached.";
      }
    };
    const rotaDraftSave = document.getElementById("rota-draft-save");
    if (rotaDraftSave) rotaDraftSave.onclick = () => {
      const built = readDraftRota();
      if (!built.length) return;
      state.weeks = built;
      window._weekId = built[0].id;
      window._rotaDraft = null;
      persist();
    };
    const rotaDraftCancel = document.getElementById("rota-draft-cancel");
    if (rotaDraftCancel) rotaDraftCancel.onclick = () => { window._rotaDraft = null; render(); };
    const printBtn = document.getElementById("print-btn");
    if (printBtn) printBtn.onclick = () => window.print();
    const syncMine = document.getElementById("sync-mine");
    if (syncMine) syncMine.onclick = () => download("StaffDesk-" + user.username + ".ics", buildIcs(user), "text/calendar;charset=utf-8");
    const syncAll = document.getElementById("sync-all");
    if (syncAll) syncAll.onclick = () => download("StaffDesk-planner-" + activeTerm().id + ".ics", buildIcs(user), "text/calendar;charset=utf-8");
    const planForm = document.getElementById("plan-form");
    if (planForm) planForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const fd = new FormData(planForm);
      state.planner.push({ id: "p" + Date.now(), date: fd.get("date"), title: String(fd.get("title")).trim(), kind: fd.get("kind") });
      state.planner.sort((a, b) => a.date.localeCompare(b.date));
      persist();
    });
    document.querySelectorAll(".rm-plan").forEach((b) => b.onclick = () => {
      state.planner = state.planner.filter((p) => p.id !== b.dataset.id);
      persist();
    });
    bindPhotoInputs(["plan-file", "plan-camera"], "plan-preview", "_planFile");
    const planRead = document.getElementById("plan-read");
    if (planRead) planRead.onclick = async () => {
      if (!isEditor(user)) return;
      const note = document.getElementById("plan-scan-note");
      const file = window._planFile;
      const photoProblem = photoRejectReason(file);
      if (photoProblem) {
        if (note) note.textContent = photoProblem;
        return;
      }
      if (note) note.textContent = "Reading the photo… keep the page open.";
      try {
        const Tesseract = await loadTesseract();
        const result = await Tesseract.recognize(file, "eng");
        const text = (result && result.data && result.data.text) || "";
        window._planScanText = text;
        const box = document.getElementById("plan-text");
        if (box) box.value = text;
        const built = parsePlannerText(text);
        if (!built.length) {
          if (note) note.textContent = "Could not find dates in that photo. Type the activities instead. The photo is still attached.";
          return;
        }
        window._planDraft = built;
        render();
      } catch (err) {
        if (note) note.textContent = "Could not read that photo. Type the planner instead. The photo is still attached.";
      }
    };
    const planParse = document.getElementById("plan-parse");
    if (planParse) planParse.onclick = () => {
      const text = ((document.getElementById("plan-text") || {}).value || "").trim();
      const built = parsePlannerText(text);
      const note = document.getElementById("plan-scan-note");
      if (!built.length) {
        if (note) note.textContent = "No dated activities found. Use one line per item, starting with the date.";
        return;
      }
      window._planDraft = built;
      render();
    };
    const planDraftSave = document.getElementById("plan-draft-save");
    if (planDraftSave) planDraftSave.onclick = () => {
      const built = readDraftPlanner();
      if (!built.length) return;
      const keep = (state.planner || []).filter((p) => !built.some((n) => n.date === p.date && n.title === p.title));
      state.planner = keep.concat(built).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      window._planDraft = null;
      persist();
    };
    const planDraftCancel = document.getElementById("plan-draft-cancel");
    if (planDraftCancel) planDraftCancel.onclick = () => { window._planDraft = null; render(); };
    const prev = document.getElementById("cal-prev");
    const next = document.getElementById("cal-next");
    if (prev) prev.onclick = () => { const d = new Date(window._cal.y, window._cal.m - 1, 1); window._cal = { y: d.getFullYear(), m: d.getMonth(), sel: window._cal.sel }; render(); };
    if (next) next.onclick = () => { const d = new Date(window._cal.y, window._cal.m + 1, 1); window._cal = { y: d.getFullYear(), m: d.getMonth(), sel: window._cal.sel }; render(); };
    const calToday = document.getElementById("cal-today");
    if (calToday) calToday.onclick = () => {
      const t = todayISO();
      const dt = parseISO(t);
      window._cal = { y: dt.getFullYear(), m: dt.getMonth(), sel: t };
      render();
    };
    document.querySelectorAll(".gday[data-iso]").forEach((b) => {
      b.onclick = () => { window._cal.sel = b.dataset.iso; render(); };
    });
    const weekSel = document.getElementById("week-sel");
    if (weekSel) weekSel.onchange = () => { window._weekId = weekSel.value; render(); };
    const wStart = document.getElementById("w-start");
    const wEnd = document.getElementById("w-end");
    function patchWeek(patch) {
      state.weeks = state.weeks.map((w) => w.id === window._weekId ? { ...w, ...patch, label: (patch.start || w.start) + " – " + (patch.end || w.end) } : w);
      persist();
    }
    if (wStart) wStart.onchange = () => patchWeek({ start: wStart.value });
    if (wEnd) wEnd.onchange = () => patchWeek({ end: wEnd.value });
    document.querySelectorAll(".tog").forEach((b) => b.onclick = () => {
      const w = state.weeks.find((x) => x.id === window._weekId);
      const list = [...w[b.dataset.shift]];
      const i = list.indexOf(b.dataset.name);
      if (i >= 0) list.splice(i, 1); else list.push(b.dataset.name);
      patchWeek({ [b.dataset.shift]: list });
    });
    document.querySelectorAll(".headbtn").forEach((b) => b.onclick = () => {
      const w = state.weeks.find((x) => x.id === window._weekId);
      const list = w[b.dataset.shift].filter((n) => n !== b.dataset.name);
      patchWeek({ [b.dataset.shift]: [b.dataset.name, ...list] });
    });
    const resetLink = document.getElementById("reset-link");
    if (resetLink) resetLink.addEventListener("click", () => { window._scrollReset = true; });
    if (window._scrollReset && document.getElementById("reset-card")) {
      window._scrollReset = false;
      setTimeout(() => { const rc = document.getElementById("reset-card"); if (rc) rc.scrollIntoView({ block: "start" }); }, 60);
    }
    const resetGo = document.getElementById("reset-go");
    if (resetGo) resetGo.onclick = () => { runReset(); };
    const newWeek = document.getElementById("new-week");
    if (newWeek) newWeek.onclick = () => {
      const last = state.weeks[state.weeks.length - 1];
      const start = last ? addDays(last.end, 1) : todayISO();
      const end = addDays(start, 6);
      const id = "w" + Date.now();
      state.weeks.push({ id, week: state.weeks.length + 1, start, end, label: prettyRange(start, end), day: [], night: [] });
      window._weekId = id;
      persist();
    };
    const staffForm = document.getElementById("staff-form");
    if (staffForm) staffForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(staffForm);
      const name = String(fd.get("name") || "").trim();
      const username = String(fd.get("username") || slugify(name)).toLowerCase();
      const password = String(fd.get("password") || "");
      const role = String(fd.get("role") || "teacher");
      const note = document.getElementById("staff-note");
      const err = document.getElementById("staff-error");
      if (note) note.textContent = "";
      if (err) err.textContent = "";
      if (!name) { if (err) err.textContent = "Enter the full name."; return; }
      if (name.length > 80) { if (err) err.textContent = "Keep the full name to 80 characters or fewer."; return; }
      const pwProblem = await newPasswordError(password, username);
      if (pwProblem) { if (err) err.textContent = pwProblem; return; }
      const sb = sbClient();
      if (!sb) { if (err) err.textContent = "The school server could not be reached. Check your data connection."; return; }
      const title = role === "superadmin" ? "Super Admin" : role === "admin" ? "Admin" : "Teacher";
      const res = await sb.rpc("p2_add_teacher", { p_username: username, p_full_name: name, p_password: password, p_role: role, p_title: title });
        if (res.error) {
        const msg = String((res.error && res.error.message) || "");
        if (err) err.textContent = /password/i.test(msg) ? msg.replace(/^.*Password/i, "Password") : "Could not add that staff member. Check the name, username and password, then try again.";
        return;
      }
      await pullStaff();
      if (note) note.textContent = "Added " + name + ". They can sign in as " + username + " with the password you set.";
      staffForm.reset();
      render();
    });
    document.querySelectorAll(".role-sel").forEach((s) => s.onchange = async () => {
      const person = state.staff.find((p) => p.id === s.dataset.id);
      const sb = sbClient();
      if (!person || !sb) return;
      const q = person.authId
        ? sb.from("staff_profiles").update({ role: s.value }).eq("id", person.authId)
        : sb.from("staff_profiles").update({ role: s.value }).eq("username", person.username);
      const res = await q;
      if (res.error) {
        window._cloudMsg = cloudErrorText(res.error, "Could not change that role.");
        window._cloudKind = "warn";
        render();
        return;
      }
      await pullStaff();
      render();
    });
    document.querySelectorAll(".rm-staff").forEach((b) => b.onclick = async () => {
      const person = state.staff.find((p) => p.id === b.dataset.id);
      const sb = sbClient();
      if (!person || !sb) return;
      if (!confirm("Remove " + person.name + " from the staff list?")) return;
      const q = person.authId
        ? sb.from("staff_profiles").delete().eq("id", person.authId)
        : sb.from("staff_profiles").delete().eq("username", person.username);
      const res = await q;
      if (res.error) {
        window._cloudMsg = cloudErrorText(res.error, "Could not remove that staff member.");
        window._cloudKind = "warn";
        render();
        return;
      }
      await pullStaff();
      render();
    });
    const exp = document.getElementById("export-json");
    if (exp) exp.onclick = () => download("p2-dutodesk-" + activeTerm().id + ".json", JSON.stringify(state, null, 2), "application/json");
    const imp = document.getElementById("import-json");
    if (imp) imp.onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) { alert("That file is larger than 2 MB."); return; }
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("bad");
          if (Object.prototype.hasOwnProperty.call(parsed, "__proto__") || Object.prototype.hasOwnProperty.call(parsed, "constructor") || Object.prototype.hasOwnProperty.call(parsed, "prototype")) throw new Error("bad");
          state = saveState(migrate(parsed));
          syncTermMirror();
          persist();
        } catch (err) { alert("Could not read that file."); }
      };
      reader.readAsText(file);
    };
    const restore = document.getElementById("restore");
    if (restore) restore.onclick = () => {
      if (confirm("Restore the official Term III 2026 rota? Other years and terms stay.")) {
        const fresh = seedTerm();
        const rest = (state.terms || []).filter((x) => x.id !== fresh.id);
        state.terms = [fresh, ...rest].sort((a, b) => a.year - b.year || a.term - b.term);
        switchTerm(fresh.id);
        persist();
      }
    };
  }

  // ---------- change / set password ----------
  async function signOutNow() {
    window._menuOpen = false;
    try { await pushLeave(); } catch (e) {}
    const sbo = sbClient();
    if (sbo) { try { await sbo.auth.signOut({ scope: "local" }); } catch (e) {} }
    window._pushSyncedFor = null;
    window._pushState = null;
    window._pwView = false;
    window._fpView = false;
    window._fpAuto = true; // no fingerprint prompt straight after signing out
    user = null;
    sessionStorage.removeItem(SESSION);
    sessionStorage.removeItem(MUST_KEY);
    render();
  }
  function passwordView(forced) {
    const svg = (size, body, extra) => '<svg viewBox="0 0 24 24" width="' + size + '" height="' + size + '" aria-hidden="true" focusable="false" ' + (extra || 'fill="currentColor"') + ">" + body + "</svg>";
    const lock = (size) => svg(size, '<path d="M7 10V7.5a5 5 0 0 1 10 0V10h.5A2.5 2.5 0 0 1 20 12.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 19.5v-7A2.5 2.5 0 0 1 6.5 10zm2.2 0h5.6V7.5a2.8 2.8 0 0 0-5.6 0z"/><circle cx="12" cy="16" r="1.6" fill="#fff" fill-opacity=".9"/>');
    const eyeOff = svg(22, '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 20 20 4"/>', 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"');
    const field = (label, id, auto, withEye) =>
      '<div class="lg-field"><label class="lg-label" for="' + id + '">' + lock(22) + "<span>" + label + "</span></label>" +
      '<div class="lg-input">' + lock(22) + '<input type="password" id="' + id + '" autocomplete="' + auto + '" autocapitalize="none" spellcheck="false">' +
      (withEye ? '<button type="button" class="lg-eye" id="pw-eye" aria-label="Show passwords"><span class="lg-eye-icon">' + eyeOff + '</span><span class="lg-eye-label">Show</span></button>' : "") +
      "</div></div>";
    return '<div class="lg-shell"><div class="lg-wrap">' +
      '<header class="lg-hero pw-hero"><img class="lg-badge" src="badge.jpg" alt="Plus Two High School badge"><div class="lg-hero-text"><h1>StaffDesk</h1><p class="lg-motto">Combine Efforts</p></div></header>' +
      '<div class="lg-frame"><span class="lg-glow" aria-hidden="true"><i></i></span><form class="lg-card" id="pw-form" novalidate>' +
        '<h2 class="lg-title">' + lock(34) + "<span>" + (forced ? "Set your own password" : "Change password") + "</span></h2>" +
        '<p class="lg-intro">' + (forced
          ? "For your security, choose a password only you know. Nobody, not even the developer, can see it."
          : "Enter your current password, then choose a new one. Other phones signed in as you will need to sign in again.") + "</p>" +
        (forced ? "" : field("Current password", "pw-cur", "current-password", false)) +
        field("New password", "pw-new", "new-password", true) +
        field("Confirm new password", "pw-conf", "new-password", false) +
        '<ul class="pw-rules" id="pw-rules"><li data-r="len">At least 10 characters</li><li data-r="mix">Letters and numbers</li><li data-r="match">Both passwords match</li></ul>' +
        '<p class="error lg-error" id="pw-error" role="alert"></p>' +
        '<button class="lg-submit" type="submit" id="pw-submit"><span class="lg-submit-label">Save new password</span></button>' +
        (forced ? '<button class="lg-theme" type="button" id="pw-signout"><span>Sign out</span></button>' : '<button class="lg-theme" type="button" id="pw-cancel"><span>Cancel</span></button>') +
      "</form></div></div></div>";
  }
  function pwFriendlyError(err) {
    const m = String((err && err.message) || "").toLowerCase();
    if (m.indexOf("different from the old") !== -1 || m.indexOf("same as") !== -1) return "Choose a password you have not used before.";
    if (m.indexOf("weak") !== -1 || m.indexOf("at least") !== -1 || m.indexOf("characters") !== -1) return "That password is too weak. Use at least 10 characters, with letters and numbers.";
    if (m.indexOf("rate") !== -1 || m.indexOf("too many") !== -1) return "Too many tries. Wait a minute and try again.";
    if (m.indexOf("session") !== -1 || m.indexOf("jwt") !== -1 || m.indexOf("not authenticated") !== -1) return "Your sign-in has expired. Sign out and sign in again.";
    return "Could not change the password. Check your data connection and try again.";
  }
  function bindPassword(forced) {
    const form = document.getElementById("pw-form");
    if (!form) return;
    const cur = document.getElementById("pw-cur");
    const nw = document.getElementById("pw-new");
    const cf = document.getElementById("pw-conf");
    const err = document.getElementById("pw-error");
    const btn = document.getElementById("pw-submit");
    const label = btn.querySelector(".lg-submit-label");
    function check() {
      const v = nw.value;
      const ok = { len: v.length >= 10, mix: /[A-Za-z]/.test(v) && /\d/.test(v), match: v.length > 0 && v === cf.value };
      document.querySelectorAll("#pw-rules li").forEach((li) => li.classList.toggle("ok", !!ok[li.dataset.r]));
      return ok;
    }
    nw.oninput = check;
    cf.oninput = check;
    const eye = document.getElementById("pw-eye");
    if (eye) eye.onclick = () => {
      const show = nw.type === "password";
      [cur, nw, cf].forEach((el) => { if (el) el.type = show ? "text" : "password"; });
      eye.querySelector(".lg-eye-label").textContent = show ? "Hide" : "Show";
      eye.setAttribute("aria-label", show ? "Hide passwords" : "Show passwords");
    };
    const cancel = document.getElementById("pw-cancel");
    if (cancel) cancel.onclick = () => { window._pwView = false; render(); };
    const so = document.getElementById("pw-signout");
    if (so) so.onclick = () => { signOutNow(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      err.textContent = "";
      const v = nw.value;
      const ok = check();
      if (!forced && !cur.value) { err.textContent = "Enter your current password."; return; }
      if (!ok.len || !ok.mix) { err.textContent = "Use at least 10 characters, with letters and numbers."; return; }
      if (!ok.match) { err.textContent = "The two new passwords do not match."; return; }
      const pwProblem = await newPasswordError(v, user.username);
      if (pwProblem) { err.textContent = pwProblem; return; }
      if (!forced && cur.value === v) { err.textContent = "Choose a password different from your current one."; return; }
      const sb = sbClient();
      if (!sb) { err.textContent = "The school server could not be reached. Check your data connection."; return; }
      btn.disabled = true;
      label.textContent = "Saving…";
      try {
        if (!forced) {
          const cfg = window.P2_SUPABASE || {};
          const email = String(user.username).toLowerCase() + "@" + (cfg.emailDomain || "dutodesk.p2.internal");
          const re = await sb.auth.signInWithPassword({ email, password: cur.value });
          if (re.error) { err.textContent = "Your current password is not correct."; return; }
        }
        const res = await sb.auth.updateUser({ password: v, data: { must_change_password: false } });
        if (res.error) { err.textContent = pwFriendlyError(res.error); return; }
        sessionStorage.removeItem(MUST_KEY);
        window._pwView = false;
        form.innerHTML = '<h2 class="lg-title"><span>Password saved</span></h2><p class="lg-intro lg-ok">Your new password is set. Use it the next time you sign in.</p><button class="lg-submit" type="button" id="pw-done"><span class="lg-submit-label">Continue</span></button>';
        document.getElementById("pw-done").onclick = () => { go("/"); render(); };
      } catch (ex) {
        err.textContent = pwFriendlyError(ex);
      } finally {
        const b2 = document.getElementById("pw-submit");
        if (b2) { b2.disabled = false; const l2 = b2.querySelector(".lg-submit-label"); if (l2) l2.textContent = "Save new password"; }
      }
    };
  }


  const TT = window.P2_TT;
  function ttMissing(error) {
    const msg = String((error && (error.message || error.code || error.details)) || "").toLowerCase();
    return msg.indexOf("schema cache") !== -1 || msg.indexOf("42p01") !== -1 || msg.indexOf("does not exist") !== -1 || msg.indexOf("could not find") !== -1 || msg.indexOf("teacher_code") !== -1;
  }
  function myTeacherCode() {
    const fromUser = user && (user.teacherCode || user.teacher_code);
    if (fromUser) return TT.normCode(fromUser);
    const me = (state.staff || []).find((s) => s.id === (user && user.id));
    return TT.normCode(me && me.teacherCode);
  }
  function staffByCode(code) {
    const c = TT.normCode(code);
    if (!c) return null;
    return (state.staff || []).find((s) => TT.normCode(s.teacherCode) === c) || null;
  }
  function teacherShown(code) {
    const c = TT.normCode(code);
    if (!c) return "";
    const person = staffByCode(c);
    return person ? person.name : ("Teacher code " + c);
  }
  function ttTab() {
    const t = window._ttTab || "mine";
    if (t === "publish" && !isEditor(user)) return "mine";
    return t;
  }
  async function loadTimetables() {
    const sb = sbClient();
    window._ttReady = false;
    window._ttMissing = false;
    window._ttCodeMissing = false;
    window._tt = window._tt || { olevel: null, alevel: null, exam: null, slots: [], papers: [], supervisors: {} };
    if (!sb || !user) return;
    const term = activeTerm().id;
    const list = await sb.from("timetables").select("id, term_id, kind, title, date_start, date_end, subtitle, note, published_at").eq("term_id", term);
    if (list.error) {
      window._ttMissing = ttMissing(list.error);
      window._ttReady = !window._ttMissing;
      return;
    }
    const pack = { olevel: null, alevel: null, exam: null, slots: [], papers: [], supervisors: {} };
    (list.data || []).forEach((row) => { pack[row.kind] = row; });
    const ids = (list.data || []).map((r) => r.id);
    if (ids.length) {
      const slots = await sb.from("timetable_slots").select("timetable_id, day, class_code, period, subject, teacher_code, subject_2, teacher_code_2, room, raw_text").in("timetable_id", ids);
      if (!slots.error) pack.slots = slots.data || [];
      const papers = await sb.from("exam_papers").select("id, timetable_id, exam_date, session, class_code, papers, sort_order").in("timetable_id", ids).order("exam_date").order("sort_order");
      if (!papers.error) pack.papers = papers.data || [];
      const paperIds = (pack.papers || []).map((p) => p.id);
      if (paperIds.length) {
        const sup = await sb.from("exam_paper_supervisors").select("paper_id, staff_id").in("paper_id", paperIds);
        const map = {};
        (sup.data || []).forEach((r) => {
          map[r.paper_id] = map[r.paper_id] || [];
          map[r.paper_id].push(r.staff_id);
        });
        pack.supervisors = map;
      }
    }
    window._tt = pack;
    window._ttReady = true;
    const codes = await sb.from("staff_profiles").select("id, teacher_code");
    if (codes.error) window._ttCodeMissing = ttMissing(codes.error);
    else {
      (codes.data || []).forEach((p) => {
        const person = (state.staff || []).find((s) => s.authId === p.id);
        if (person) person.teacherCode = p.teacher_code || "";
        if (user && user.authId === p.id) user.teacherCode = p.teacher_code || "";
      });
    }
  }
  function ttSlotsFor(kind) {
    const table = window._tt && window._tt[kind];
    if (!table) return [];
    return ((window._tt && window._tt.slots) || []).filter((s) => s.timetable_id === table.id);
  }
  function subjectTone(subject) {
    const key = String(TT.subjectName(subject) || subject || "").toLowerCase();
    const tones = {
      mathematics: ["#e7f4ec", "#075d35"], english: ["#eef3fb", "#1a4578"], biology: ["#e8f6ea", "#1d6b38"],
      chemistry: ["#f8efe4", "#8a4b12"], physics: ["#eeeaf8", "#4c3d8f"], geography: ["#eaf6f4", "#0f6b62"],
      history: ["#f8eee8", "#8a3d1d"], ict: ["#eef1f4", "#334155"], agriculture: ["#f3f6e4", "#4d6b12"],
      cre: ["#f7f0e4", "#6a4d08"], kiswahili: ["#f8ecec", "#8a2430"], "general paper": ["#eef6f0", "#075d35"]
    };
    return tones[key] || ["#eef5f0", "#075d35"];
  }
  function cellHtml(slot) {
    if (!slot || (!slot.subject && !slot.subject_2 && !slot.raw_text)) return '<span class="dot-empty" aria-hidden="true"></span>';
    const subj = TT.subjectName(slot.subject || slot.raw_text);
    const tone = subjectTone(slot.subject || slot.raw_text);
    const teacher = slot.subject_2
      ? [slot.teacher_code, slot.teacher_code_2].filter(Boolean).join(" · ")
      : (slot.teacher_code || "");
    const label = slot.subject_2 ? (subj + " / " + TT.subjectName(slot.subject_2)) : subj;
    return '<span class="subj-chip" style="background:' + tone[0] + ";color:" + tone[1] + '"><span class="s">' + escapeHtml(label) + "</span>" +
      (teacher ? '<span class="c">' + escapeHtml(teacher) + "</span>" : "") + "</span>";
  }
  function ttSegHtml() {
    const tab = ttTab();
    const four = isEditor(user);
    return '<div class="seg five' + (four ? " four" : "") + '">' +
      '<button type="button" data-tt="mine" class="' + (tab === "mine" ? "on" : "") + '">My lessons</button>' +
      '<button type="button" data-tt="school" class="' + (tab === "school" ? "on" : "") + '">Whole school</button>' +
      '<button type="button" data-tt="exams" class="' + (tab === "exams" ? "on" : "") + '">Exams</button>' +
      '<button type="button" data-tt="extra" class="' + (tab === "extra" ? "on" : "") + '">Extra</button>' +
      (four ? '<button type="button" data-tt="publish" class="' + (tab === "publish" ? "on" : "") + '">Publish</button>' : "") +
      "</div>";
  }
  function myLessonsHtml() {
    const now = TT.kampalaNow();
    const week = TT.weekDates(now.iso);
    const day = window._ttDay || now.day;
    const chosen = week.find((d) => d.n === day) || week[0];
    const code = myTeacherCode();
    const slots = ttSlotsFor("olevel").concat(ttSlotsFor("alevel")).filter((s) => TT.normCode(s.teacher_code) === code || TT.normCode(s.teacher_code_2) === code);
    const todaySlots = slots.filter((s) => s.day === day).sort((a, b) => TT.PERIODS.findIndex((p) => p.id === a.period) - TT.PERIODS.findIndex((p) => p.id === b.period));
    const lessons = todaySlots.filter((s) => s.period !== "night" && s.period !== "winter" || true);
    const first = lessons[0] ? TT.PERIODS.find((p) => p.id === lessons[0].period) : null;
    const last = lessons.length ? TT.PERIODS.find((p) => p.id === lessons[lessons.length - 1].period) : null;
    let nextId = "";
    if (day === now.day) {
      const upcoming = lessons.find((s) => {
        const p = TT.PERIODS.find((x) => x.id === s.period);
        return p && p.endMin > now.minutes;
      });
      if (upcoming) nextId = upcoming.period + upcoming.class_code;
    }
    const prompt = !code
      ? '<div class="card2 tt-code"><label>Your teacher code:</label><input id="tt-own-code" maxlength="8" placeholder="47" inputmode="text"><span>·</span><button type="button" id="tt-own-save">Save</button><p class="hint" id="tt-own-note" style="width:100%;margin:0"></p></div>'
      : "";
    const missing = window._ttMissing
      ? emptyStateHtml("Timetables will appear here", "The school server still needs the timetable update.")
      : "";
    if (!window._ttMissing && window._ttReady && !(window._tt && (window._tt.olevel || window._tt.alevel))) {
      return emptyStateHtml("No timetable published yet", "Admins can publish one from the + button.", isEditor(user) ? '<button type="button" class="btn" id="empty-publish-tt">Publish timetable</button>' : "");
    }
    const days = '<div class="days">' + week.map((d) => '<button type="button" data-day="' + d.n + '" class="' + (d.n === day ? "on" : "") + '">' + d.short + "<small>" + d.dateNum + "</small></button>").join("") + "</div>";
    const sum = '<div class="card2 sum"><div class="n"><b>' + lessons.length + '</b><span>LESSONS</span></div><div class="c"><b>' + escapeHtml(chosen.long + ", " + chosen.dateNum + " " + parseISO(chosen.iso).toLocaleDateString("en-GB", { month: "short" })) + "</b><span>" +
      (first ? ("First lesson " + first.start.replace(/^0/, "") + " · Last ends " + last.end.replace(/^0/, "")) : "No lessons on this day") +
      '</span></div>' + (code ? '<div class="code">Code ' + escapeHtml(code) + "</div>" : "") + "</div>";
    const byPeriod = {};
    lessons.forEach((s) => { byPeriod[s.period] = s; });
    let tl = '<div class="tl">';
    function lessonRow(period, slot) {
      const p = TT.PERIODS.find((x) => x.id === period);
      const isNext = slot && nextId === slot.period + slot.class_code;
      const done = day === now.day && p && p.endMin <= now.minutes;
      const mins = p ? Math.max(0, p.startMin - now.minutes) : 0;
      const subj = slot ? TT.subjectName(TT.normCode(slot.teacher_code) === code ? slot.subject : slot.subject_2 || slot.subject) : "";
      const cls = slot ? slot.class_code : "";
      if (!slot) {
        return '<div class="row slim free"><div class="t">' + escapeHtml(p.start.replace(/^0/, "")) + '</div><div class="dot"></div><div class="brk">FREE PERIOD<i style="background:#e1e7e3"></i><span class="tm">–' + escapeHtml(p.end.replace(/^0/, "")) + "</span></div></div>";
      }
      return '<div class="row' + (isNext ? " next" : "") + '"><div class="t">' + escapeHtml(p.start.replace(/^0/, "")) + "<br>" + escapeHtml(p.end.replace(/^0/, "")) + '</div><div class="dot"></div><div class="les' + (isNext ? " next" : "") + (done && !isNext ? " done" : "") + '"><div class="cls">' + escapeHtml(cls) + '</div><div class="m">' +
        (isNext ? '<span class="nx">Next in ' + mins + " min</span>" : "") +
        "<b>" + escapeHtml(subj || slot.raw_text) + "</b><span>" + escapeHtml(TT.seniorLabel(cls) + " · " + TT.levelOf(cls) + (period === "p3" ? " · double lesson" : "") + (period === "night" || period === "winter" ? " · Supervision" : "")) +
        '</span></div><div class="rm">Room<b>' + escapeHtml(slot.room || "—") + "</b></div></div></div>";
    }
    tl += lessonRow("p1", byPeriod.p1);
    tl += lessonRow("p2", byPeriod.p2);
    tl += '<div class="row slim"><div class="t">10:40</div><div class="dot"></div><div class="brk">BREAK<i style="background:#f5e600"></i><span class="tm">–11:10</span></div></div>';
    tl += lessonRow("p3", byPeriod.p3);
    tl += '<div class="row slim"><div class="t">1:00</div><div class="dot"></div><div class="brk">LUNCH<i style="background:#8fcf9c"></i><span class="tm">–2:00</span></div></div>';
    tl += lessonRow("p4", byPeriod.p4);
    tl += lessonRow("p5", byPeriod.p5);
    tl += '<div class="row slim"><div class="t">3:20</div><div class="dot"></div><div class="brk">SPORTS<i style="background:#9dbde6"></i><span class="tm">4:40</span></div></div>';
    if (byPeriod.night) tl += lessonRow("night", byPeriod.night);
    if (byPeriod.winter) tl += lessonRow("winter", byPeriod.winter);
    tl += "</div>";
    if (!code) tl = '<p class="hint tt-code-hint" id="tt-code-hint" style="margin:0 16px 12px">Link your teacher code so StaffDesk can show your lessons and remind you 10 minutes before each one.</p>' + tl;
    return prompt + missing + days + sum + (window._ttMissing ? "" : tl);
  }
  function schoolHtml() {
    const form = window._ttForm || "S5";
    const streams = TT.STREAMS[form] || TT.STREAMS.S5;
    const stream = streams.indexOf(window._ttStream) !== -1 ? window._ttStream : streams[streams.length - 1];
    window._ttStream = stream;
    const kind = form === "S5" || form === "S6" ? "alevel" : "olevel";
    const slots = ttSlotsFor(kind).filter((s) => s.class_code === stream);
    const now = TT.kampalaNow();
    const tap = window._ttTap;
    let grid = '<div class="gridwrap"><table class="g"><colgroup><col style="width:44px"><col style="width:78px"><col style="width:78px"><col style="width:12px"><col style="width:78px"><col style="width:12px"><col style="width:78px"><col style="width:78px"><col style="width:12px"><col style="width:78px"><col style="width:78px"></colgroup>';
    grid += '<tr><th class="d">Day</th><th>Period 1<small>8:00–9:20</small></th><th>Period 2<small>9:20–10:40</small></th><th class="sep dvbrk"></th><th>Period 3<small>11:10–1:00</small></th><th class="sep dvlun"></th><th>Period 4<small>2:00–3:20</small></th><th>Period 5<small>3:20–4:40</small></th><th class="sep dvspo"></th><th>Night prep</th><th>Winter prep</th></tr>';
    TT.DAYS.forEach((d) => {
      grid += '<tr class="' + (d.n === now.day ? "today" : "") + '"><td class="d">' + d.short + "</td>";
      function td(period, sep) {
        if (sep) return '<td class="sep ' + sep + '"></td>';
        const slot = slots.find((s) => s.day === d.n && s.period === period);
        const empty = !slot || (!slot.subject && !slot.raw_text);
        const on = tap && tap.day === d.n && tap.period === period;
        return '<td class="p' + (empty ? " empty" : "") + (on ? " tap" : "") + '" data-day="' + d.n + '" data-period="' + period + '">' + cellHtml(slot) + "</td>";
      }
      grid += td("p1") + td("p2") + td("", "dvbrk") + td("p3") + td("", "dvlun") + td("p4") + td("p5") + td("", "dvspo") + td("night") + td("winter") + "</tr>";
    });
    grid += "</table></div>";
    let detail = "";
    if (tap) {
      const slot = slots.find((s) => s.day === tap.day && s.period === tap.period);
      const p = TT.PERIODS.find((x) => x.id === tap.period);
      const day = TT.DAYS.find((x) => x.n === tap.day);
      const code = slot && slot.teacher_code;
      const person = staffByCode(code);
      detail = '<div class="card2 detail"><div class="k"><b>' + escapeHtml(stream) + "</b><span>" + escapeHtml(day ? day.short : "") + '</span></div><div class="m"><small>' +
        escapeHtml((p ? p.start.replace(/^0/, "") + " – " + p.end.replace(/^0/, "") + " · " + p.label : "")) + "</small><b>" +
        escapeHtml(slot ? TT.subjectName(slot.subject || slot.raw_text) : "Free") + "</b><span>" +
        (code ? '<span class="av">' + escapeHtml(person ? initials(person.name) : code) + "</span>" + escapeHtml(teacherShown(code)) : "No teacher on this cell") +
        (slot && slot.subject_2 ? "<br>" + escapeHtml(TT.subjectName(slot.subject_2) + " · " + teacherShown(slot.teacher_code_2)) : "") +
        "</span></div></div>";
    }
    const missing = window._ttMissing ? emptyStateHtml("Timetable tables are not ready", "The whole-school timetable will appear after the school server is updated.") : "";
    if (!window._ttMissing && !(window._tt && (window._tt.olevel || window._tt.alevel))) {
      return emptyStateHtml("No timetable published yet", "Admins can publish one from the + button.", isEditor(user) ? '<button type="button" class="btn" id="empty-publish-tt">Publish timetable</button>' : "");
    }
    return missing +
      '<div class="pick"><div class="lbl">Class</div><div class="chips">' + TT.FORMS.map((f) => '<button type="button" data-form="' + f + '" class="' + (f === form ? "on" : "") + '">' + f + "</button>").join("") + "</div></div>" +
      '<div class="pick"><div class="lbl">Stream</div><div class="chips st">' + streams.map((s) => '<button type="button" data-stream="' + s + '" class="' + (s === stream ? "on" : "") + '">' + s + "</button>").join("") + "</div></div>" +
      '<div class="gh"><b>' + escapeHtml(stream) + ' · Week view</b><span>Swipe for more ›</span></div>' +
      grid +
      '<div class="legend"><span><i style="background:#f5e600"></i>Break</span><span><i style="background:#bfe0c6"></i>Lunch</span><span><i style="background:#c3d7f0"></i>Sports</span><span><i style="background:#005c2d"></i>Tapped</span></div>' +
      detail;
  }
  function examsHtml() {
    const exam = window._tt && window._tt.exam;
    const papers = ((window._tt && window._tt.papers) || []).filter((p) => exam && p.timetable_id === exam.id);
    const onlyMine = !!window._ttMine;
    const form = window._ttExamForm || "";
    const myId = user && user.authId;
    const missing = window._ttMissing ? '<div class="card2 miss"><p class="muted">The exam timetable will appear after the school server is updated.</p></div>' : "";
    if (!exam) {
      return missing + emptyStateHtml("No exam timetable published yet", "Admins can publish exam papers from the + button.", isEditor(user) ? '<button type="button" class="btn" id="empty-publish-tt">Publish timetable</button>' : "");
    }
    const dates = [];
    papers.forEach((p) => { if (dates.indexOf(p.exam_date) === -1) dates.push(p.exam_date); });
    dates.sort();
    function supervisorsOf(paper) {
      const ids = ((window._tt && window._tt.supervisors) || {})[paper.id] || [];
      return ids.map((id) => (state.staff || []).find((s) => s.authId === id)).filter(Boolean);
    }
    function classMatch(code) {
      if (!form) return true;
      return code === form || TT.formOf(code) === form;
    }
    let html = missing +
      '<div class="card2 x-title"><div class="x-kicker">Exam timetable · S1–S6</div><h3>' + escapeHtml(exam.title || "Exam timetable") + "</h3><p>" +
      escapeHtml(TT.fmtRange(exam.date_start, exam.date_end)) + "</p>" +
      (exam.subtitle ? '<p class="x-sub">' + escapeHtml(exam.subtitle) + "</p>" : "") + "</div>" +
      '<div class="x-filters"><div class="x-filterline"><button type="button" data-examall="1" class="' + (!onlyMine && !form ? "on" : "") + '">All classes</button><button type="button" data-mine="1" class="' + (onlyMine ? "on" : "") + '">Only mine</button></div>' +
      '<div class="x-filterline classes">' + TT.FORMS.map((f) => '<button type="button" data-examform="' + f + '" class="' + (form === f ? "on" : "") + '">' + f + "</button>").join("") + "</div></div>";
    dates.forEach((iso) => {
      html += '<section class="card2 x-day"><div class="x-dayhead"><h3>' + escapeHtml(TT.fmtExamDate(iso)) + '</h3><span>3 sessions</span></div>';
      TT.SESSIONS.forEach((ses) => {
        html += '<div class="x-session"><div class="x-sh"><b>' + ses.label + '</b><span class="mono">' + ses.time + "</span></div>";
        const rows = papers.filter((p) => p.exam_date === iso && p.session === ses.id && classMatch(p.class_code));
        function paintExamRow(paper, cls) {
          if (!paper) {
            if (onlyMine) return;
            html += '<div class="x-row empty"><span class="x-cls">' + escapeHtml(cls) + '</span><div class="x-body"><div class="x-paper">– No paper</div></div></div>';
            return;
          }
          const sups = supervisorsOf(paper);
          const mine = !!(myId && sups.some((s) => s.authId === myId));
          if (onlyMine && !mine) return;
          html += '<div class="x-row' + (mine ? " mine" : "") + '"><span class="x-cls">' + escapeHtml(paper.class_code) + '</span><div class="x-body"><div class="x-paper"><span>' + escapeHtml(paper.papers) + "</span>" +
            (mine ? '<span class="x-you">You</span>' : "") + "</div>" +
            (sups.length ? '<div class="x-sup">Supervisors: <b>' + escapeHtml(sups.map((s) => s.name).join(", ")) + "</b></div>" : '<div class="x-sup unset">Supervisors: not set</div>') +
            "</div></div>";
        }
        if (rows.length) rows.forEach((paper) => paintExamRow(paper, paper.class_code));
        else if (!onlyMine) TT.FORMS.filter((cls) => !form || cls === form).forEach((cls) => paintExamRow(null, cls));
        html += "</div>";
      });
      html += "</section>";
    });
    if (exam.note) html += '<div class="card2 x-note"><h3>Notes</h3><p><b>NB:</b> ' + escapeHtml(exam.note.replace(/^NB:\s*/i, "")) + "</p></div>";
    return html;
  }
  function publishHtml() {
    const kind = window._ttPubKind || "olevel";
    const draft = window._ttDraft;
    const src = window._ttSource;
    let html = '<div class="card2 step"><h3><i>1</i>Add the timetable</h3><div class="two">' +
      '<label class="ub a"><input type="file" id="tt-camera" accept="image/*" capture="environment" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg><span>Take photo</span><small>Use the camera</small></label>' +
      '<label class="ub b"><input type="file" id="tt-file" accept="image/*,application/pdf" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg><span>Upload photo or PDF</span><small>From your phone</small></label></div>' +
      (src ? '<div class="src"><div class="m"><b>' + escapeHtml(src.name) + "</b><span>" + escapeHtml(src.note || "Ready to check") + '</span></div><span class="ok">' + escapeHtml(src.ok || "Added") + "</span></div>" : "") +
      '<p class="hint" id="tt-ocr-note">' + escapeHtml(window._ttOcrNote || "") + "</p>" +
      '<div class="btn-row" style="margin-top:8px"><button class="btn ghost" type="button" id="tt-manual">Enter by hand</button></div></div>';
    html += '<div class="card2 step"><h3><i>2</i>What is it?</h3><div class="types">' +
      '<button type="button" class="ty' + (kind === "olevel" ? " on" : "") + '" data-kind="olevel"><i></i>Teaching timetable · O level<small>S1 – S4</small></button>' +
      '<button type="button" class="ty' + (kind === "alevel" ? " on" : "") + '" data-kind="alevel"><i></i>Teaching timetable · A level<small>S5 – S6</small></button>' +
      '<button type="button" class="ty' + (kind === "exam" ? " on" : "") + '" data-kind="exam"><i></i>Exam timetable<small>Papers and supervisors</small></button></div></div>';
    html += '<div class="card2 step"><h3><i>3</i>Check before publishing<small>Tap a cell to fix it</small></h3>';
    if (kind === "exam") html += examDraftHtml(draft && draft.kind === "exam" ? draft : TT.emptyExamDraft());
    else html += teachingDraftHtml(draft && draft.kind === kind ? draft : TT.emptyTeachingDraft(kind));
    html += "</div>";
    html += '<button class="pub" type="button" id="tt-publish">Publish timetable</button><p class="pubnote">Staff are notified when it is published.</p><p class="error" id="tt-pub-err"></p><p class="ok" id="tt-pub-ok"></p>';
    if (window._ttMissing) html = '<div class="card2 miss"><p class="muted">Publishing will work after the timetable tables are applied on the school server. You can still read a photo and check the table.</p></div>' + html;
    return html;
  }
  function teachingDraftHtml(draft) {
    const edit = window._ttEdit;
    let unclear = 0;
    let table = '<div style="overflow:auto"><table class="pv"><tr><th>Day</th><th>Class</th><th>8:00–9:20</th><th>9:20–10:40</th><th>11:10–1:00</th><th>2:00–3:20</th><th>3:20–4:40</th><th>Night</th><th>Winter</th></tr>';
    TT.DAYS.forEach((d) => {
      const rows = draft.rows.filter((r) => r.day === d.n);
      rows.forEach((row, idx) => {
        table += "<tr>";
        if (idx === 0) table += '<td class="d" rowspan="' + rows.length + '">' + d.short + "</td>";
        table += '<td class="d">' + escapeHtml(row.class_code) + "</td>";
        TT.PERIODS.forEach((p) => {
          const cell = row.cells[p.id] || {};
          if (cell.unclear) unclear++;
          const text = cell.raw_text || [cell.subject, cell.teacher_code, cell.subject_2, cell.teacher_code_2].filter(Boolean).join(" ");
          table += '<td class="pickcell' + (cell.unclear ? " u" : "") + '" data-day="' + row.day + '" data-class="' + row.class_code + '" data-period="' + p.id + '">' + escapeHtml(text).replace(/\n/g, "<br>") + "</td>";
        });
        table += "</tr>";
      });
    });
    table += "</table></div>";
    table += '<div class="btn-row" style="margin-top:8px"><button class="btn small ghost" type="button" id="tt-add-row">Add a class row</button></div>';
    if (unclear) table += '<div class="pvnote"><span><b>' + unclear + " cells are unclear</b> and marked yellow. Check them against your photo before publishing.</span></div>";
    if (edit) {
      table += '<div class="edit-pop"><label>' + escapeHtml(edit.label) + '</label><input id="tt-edit-val" value="' + escapeHtml(edit.value) + '"><button type="button" id="tt-edit-save">Save</button></div>';
    }
    return table;
  }
  function examDraftHtml(draft) {
    let html = '<label class="field"><span>Title</span><input id="tt-exam-title" maxlength="120" value="' + escapeHtml(draft.title || "") + '"></label>' +
      '<div class="grid two"><label class="field"><span>From</span><input type="date" id="tt-exam-start" value="' + escapeHtml(draft.date_start || "") + '"></label>' +
      '<label class="field"><span>To</span><input type="date" id="tt-exam-end" value="' + escapeHtml(draft.date_end || "") + '"></label></div>' +
      '<label class="field"><span>NB note</span><textarea id="tt-exam-note" maxlength="500">' + escapeHtml(draft.note || "") + "</textarea></label>";
    html += '<div class="btn-row"><button class="btn small" type="button" id="tt-add-paper">Add a paper</button></div>';
    (draft.papers || []).forEach((p, i) => {
      html += '<div class="card" style="margin-top:8px;padding:10px"><div class="grid two"><label class="field"><span>Date</span><input type="date" data-pi="' + i + '" class="tt-p-date" value="' + escapeHtml(p.exam_date || "") + '"></label>' +
        '<label class="field"><span>Session</span><select data-pi="' + i + '" class="tt-p-ses"><option value="morning"' + (p.session === "morning" ? " selected" : "") + '>Morning 8 AM</option><option value="afternoon"' + (p.session === "afternoon" ? " selected" : "") + '>Afternoon 2 PM</option><option value="night"' + (p.session === "night" ? " selected" : "") + ">Night prep 7 PM</option></select></label></div>" +
        '<div class="grid two"><label class="field"><span>Class</span><select data-pi="' + i + '" class="tt-p-cls">' + TT.EXAM_CLASSES.map((c) => '<option' + (c === p.class_code ? " selected" : "") + ">" + c + "</option>").join("") + "</select></label>" +
        '<label class="field"><span>Paper(s)</span><input data-pi="' + i + '" class="tt-p-paper" maxlength="160" value="' + escapeHtml(p.papers || "") + '"></label></div>' +
        '<label class="field"><span>Supervisors</span><select multiple data-pi="' + i + '" class="tt-p-sup" size="4">' +
        (state.staff || []).map((s) => '<option value="' + escapeHtml(s.authId || "") + '"' + ((p.supervisors || []).indexOf(s.authId) !== -1 ? " selected" : "") + ">" + escapeHtml(s.name) + "</option>").join("") +
        '</select></label><button class="btn small danger tt-p-del" data-pi="' + i + '" type="button">Remove paper</button></div>';
    });
    return html;
  }
  function bindExtraLessons() {
    const form = document.getElementById("extra-form");
    const period = document.getElementById("extra-period");
    const time = document.getElementById("extra-time");
    if (period && time) {
      period.onchange = () => {
        window._extraPeriod = period.value;
        const next = window.P2_LESSONS ? window.P2_LESSONS.defaultTimeFor(period.value) : "";
        window._extraTime = next;
        if (next) time.value = next;
      };
    }
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const err = document.getElementById("extra-err");
      const ok = document.getElementById("extra-ok");
      if (err) err.textContent = "";
      if (ok) ok.textContent = "";
      const fd = new FormData(form);
      const payload = {
        lesson_date: String(fd.get("lesson_date") || ""),
        class_name: String(fd.get("class_name") || ""),
        period: String(fd.get("period") || ""),
        time_taught: String(fd.get("time_taught") || "").trim(),
        subject: String(fd.get("subject") || "").trim(),
        notes: String(fd.get("notes") || "").trim()
      };
      if (!payload.lesson_date || !payload.class_name || !payload.period || !payload.time_taught) {
        if (err) err.textContent = "Fill in the date, class, period and time taught.";
        return;
      }
      const sb = sbClient();
      if (!sb) { if (err) err.textContent = "The school server could not be reached."; return; }
      const btn = form.querySelector("button[type=submit]");
      if (btn) { btn.disabled = true; btn.textContent = "Saving…"; }
      const ins = await sb.from("extra_lessons").insert(payload).select("id, teacher_id, teacher_name, lesson_date, class_name, period, time_taught, subject, notes, created_at").single();
      if (ins.error || !ins.data) {
        if (btn) { btn.disabled = false; btn.textContent = "Save extra lesson"; }
        if (err) err.textContent = extraMissing(ins.error) ? "Extra lessons will save after the school server is updated." : ((ins.error && ins.error.message) || "Could not save that extra lesson.");
        return;
      }
      window._extraLessons = [ins.data].concat(window._extraLessons || []);
      try {
        const alerted = await sb.functions.invoke(DESK_ALERTS_FUNCTION, { body: { action: "extra_lesson", extra_lesson_id: ins.data.id } });
        window._lastExtraAlert = alerted && alerted.data;
      } catch (ex) {}
      if (ok) ok.textContent = "Extra lesson saved. Duty members and the DOS have been notified.";
      window._extraPeriod = payload.period;
      window._extraTime = payload.time_taught;
      await loadStaffNotices();
      render();
    };
    document.querySelectorAll("[data-extra-filter]").forEach((b) => b.onclick = () => {
      window._extraFilter = b.dataset.extraFilter;
      if (window._extraFilter !== "class") window._extraClassFilter = "";
      render();
    });
    document.querySelectorAll("[data-extra-class]").forEach((b) => b.onclick = () => {
      window._extraFilter = "class";
      window._extraClassFilter = b.dataset.extraClass;
      render();
    });
    const csv = document.getElementById("extra-csv");
    if (csv) csv.onclick = () => download("StaffDesk-extra-lessons.csv", extraCsv(), "text/csv;charset=utf-8");
    const printBtn = document.getElementById("extra-print");
    if (printBtn) printBtn.onclick = () => window.print();
  }
  function startLessonWatch() {
    if (window._lessonWatch) return;
    window._lessonWatch = setInterval(function () {
      if (!user) return;
      const hit = comingLesson();
      const key = hit ? (hit.slot.id || hit.slot.period + hit.classCode) + ":" + hit.until : "";
      if (key !== window._lessonWatchKey) {
        window._lessonWatchKey = key;
        if (hit && window._lessonLocalKey !== key) {
          window._lessonLocalKey = key;
          showLocalNotice("StaffDesk · Next lesson", TT.subjectName(hit.subject) + " · " + hit.classCode + " · " + hit.label + " · " + hit.start).catch(function () {});
        }
        render();
      }
    }, 30000);
  }
  function timetableView() {
    if (!TT) return '<p class="muted">Timetable helper failed to load.</p>';
    const tab = ttTab();
    let body = myLessonsHtml();
    if (tab === "school") body = schoolHtml();
    else if (tab === "exams") body = examsHtml();
    else if (tab === "extra") body = extraLessonsHtml();
    else if (tab === "publish") body = publishHtml();
    return '<div class="tt">' + ttSegHtml() + body + "</div>";
  }
  function bindTimetable() {
    if (route() !== "/timetable" || !TT) return;
    document.querySelectorAll(".tt .seg button").forEach((b) => b.onclick = () => {
      window._ttTab = b.dataset.tt;
      window._deskScrollTop = 0;
      if (window._ttTab === "extra") {
        loadExtraLessons().then(function () { render(); }).catch(function () { render(); });
        return;
      }
      render();
    });
    bindExtraLessons();
    document.querySelectorAll(".tt .days button").forEach((b) => b.onclick = () => { window._ttDay = Number(b.dataset.day); render(); });
    document.querySelectorAll(".tt .chips button[data-form]").forEach((b) => b.onclick = () => { window._ttForm = b.dataset.form; window._ttStream = (TT.STREAMS[b.dataset.form] || [])[0]; window._ttTap = null; render(); });
    document.querySelectorAll(".tt .chips button[data-stream]").forEach((b) => b.onclick = () => { window._ttStream = b.dataset.stream; window._ttTap = null; render(); });
    document.querySelectorAll(".tt table.g td.p").forEach((td) => td.onclick = () => { window._ttTap = { day: Number(td.dataset.day), period: td.dataset.period }; render(); });
    document.querySelectorAll("[data-examall]").forEach((b) => b.onclick = () => { window._ttMine = false; window._ttExamForm = ""; render(); });
    document.querySelectorAll("[data-mine]").forEach((b) => b.onclick = () => { window._ttMine = true; render(); });
    document.querySelectorAll("[data-examform]").forEach((b) => b.onclick = () => { window._ttExamForm = b.dataset.examform; window._ttMine = false; render(); });
    const ownSave = document.getElementById("tt-own-save");
    if (ownSave) ownSave.onclick = async () => {
      const note = document.getElementById("tt-own-note");
      const code = TT.normCode((document.getElementById("tt-own-code") || {}).value);
      const sb = sbClient();
      if (!code) { if (note) note.textContent = "Enter your teacher code."; return; }
      if (!sb) { if (note) note.textContent = "The school server could not be reached."; return; }
      const res = await sb.rpc("set_own_teacher_code", { p_code: code });
      if (res.error) {
        if (note) note.textContent = ttMissing(res.error) ? "Teacher codes will save after the school server is updated." : (res.error.message || "Could not save that code.");
        return;
      }
      user.teacherCode = code;
      const me = (state.staff || []).find((s) => s.id === user.id);
      if (me) me.teacherCode = code;
      render();
    };
    document.querySelectorAll(".tt .ty").forEach((b) => b.onclick = () => { window._ttPubKind = b.dataset.kind; window._ttDraft = null; render(); });
    const cam = document.getElementById("tt-camera");
    const file = document.getElementById("tt-file");
    async function takeFile(f) {
      if (!f) return;
      window._ttOcrNote = "Reading the page… keep this screen open.";
      window._ttSource = { name: f.name || "Photo", note: "Reading automatically", ok: "…" };
      render();
      try {
        const draft = await TT.readSource(f, window._ttPubKind || "olevel", (n, t) => {
          window._ttOcrNote = "Reading cell " + n + " of " + t + "…";
        });
        window._ttDraft = draft;
        window._ttSource = { name: f.name || "Photo", note: draft.sourceKind === "pdf" ? "PDF · read automatically" : "Photo · read automatically", ok: "Read" };
        window._ttOcrNote = "";
      } catch (err) {
        window._ttOcrNote = "Could not read that file. Enter the timetable by hand.";
        window._ttSource = { name: f.name || "Photo", note: "Could not read", ok: "Check" };
      }
      render();
    }
    if (cam) cam.onchange = () => takeFile(cam.files && cam.files[0]);
    if (file) file.onchange = () => takeFile(file.files && file.files[0]);
    const manual = document.getElementById("tt-manual");
    if (manual) manual.onclick = () => {
      const kind = window._ttPubKind || "olevel";
      window._ttDraft = kind === "exam" ? TT.emptyExamDraft() : TT.emptyTeachingDraft(kind);
      window._ttSource = { name: "Typed by hand", note: "No photo", ok: "Manual" };
      render();
    };
    document.querySelectorAll(".tt table.pv td.pickcell").forEach((td) => td.onclick = () => {
      window._ttEdit = { day: Number(td.dataset.day), class_code: td.dataset.class, period: td.dataset.period, label: td.dataset.class + " · " + td.dataset.period, value: td.textContent };
      render();
    });
    const editSave = document.getElementById("tt-edit-save");
    if (editSave) editSave.onclick = () => {
      const draft = window._ttDraft;
      const edit = window._ttEdit;
      if (!draft || !edit) return;
      const row = draft.rows.find((r) => r.day === edit.day && r.class_code === edit.class_code);
      if (row) {
        const parsed = TT.parseCell((document.getElementById("tt-edit-val") || {}).value || "");
        row.cells[edit.period] = { subject: parsed.subject, teacher_code: parsed.teacher_code, subject_2: parsed.subject_2, teacher_code_2: parsed.teacher_code_2, raw_text: parsed.raw_text, unclear: false };
      }
      window._ttEdit = null;
      render();
    };
    const addRow = document.getElementById("tt-add-row");
    if (addRow) addRow.onclick = () => {
      const kind = window._ttPubKind || "olevel";
      if (!window._ttDraft || window._ttDraft.kind !== kind) window._ttDraft = TT.emptyTeachingDraft(kind);
      const classes = TT.classesFor(kind);
      const cells = {};
      TT.PERIODS.forEach((p) => { cells[p.id] = { subject: "", teacher_code: "", subject_2: "", teacher_code_2: "", raw_text: "", unclear: false }; });
      window._ttDraft.rows.push({ day: 1, class_code: classes[0], cells: cells });
      render();
    };
    function syncExamDraft() {
      const draft = window._ttDraft && window._ttDraft.kind === "exam" ? window._ttDraft : TT.emptyExamDraft();
      draft.title = (document.getElementById("tt-exam-title") || {}).value || draft.title;
      draft.date_start = (document.getElementById("tt-exam-start") || {}).value || draft.date_start;
      draft.date_end = (document.getElementById("tt-exam-end") || {}).value || draft.date_end;
      draft.note = (document.getElementById("tt-exam-note") || {}).value || draft.note;
      document.querySelectorAll(".tt-p-date").forEach((el) => { if (draft.papers[el.dataset.pi]) draft.papers[el.dataset.pi].exam_date = el.value; });
      document.querySelectorAll(".tt-p-ses").forEach((el) => { if (draft.papers[el.dataset.pi]) draft.papers[el.dataset.pi].session = el.value; });
      document.querySelectorAll(".tt-p-cls").forEach((el) => { if (draft.papers[el.dataset.pi]) draft.papers[el.dataset.pi].class_code = el.value; });
      document.querySelectorAll(".tt-p-paper").forEach((el) => { if (draft.papers[el.dataset.pi]) draft.papers[el.dataset.pi].papers = el.value; });
      document.querySelectorAll(".tt-p-sup").forEach((el) => {
        if (!draft.papers[el.dataset.pi]) return;
        draft.papers[el.dataset.pi].supervisors = Array.from(el.selectedOptions).map((o) => o.value).filter(Boolean);
      });
      window._ttDraft = draft;
      return draft;
    }
    const addPaper = document.getElementById("tt-add-paper");
    if (addPaper) addPaper.onclick = () => {
      const draft = syncExamDraft();
      draft.papers.push({ exam_date: draft.date_start || todayISO(), session: "morning", class_code: "S1", papers: "", supervisors: [] });
      render();
    };
    document.querySelectorAll(".tt-p-del").forEach((b) => b.onclick = () => {
      const draft = syncExamDraft();
      draft.papers.splice(Number(b.dataset.pi), 1);
      render();
    });
    const pub = document.getElementById("tt-publish");
    if (pub) pub.onclick = async () => {
      const err = document.getElementById("tt-pub-err");
      const ok = document.getElementById("tt-pub-ok");
      if (err) err.textContent = "";
      if (ok) ok.textContent = "";
      if (!isEditor(user)) { if (err) err.textContent = "Only admins can publish a timetable."; return; }
      const kind = window._ttPubKind || "olevel";
      const sb = sbClient();
      if (!sb) { if (err) err.textContent = "The school server could not be reached."; return; }
      let payload;
      if (kind === "exam") {
        const draft = syncExamDraft();
        payload = {
          p_term_id: activeTerm().id, p_kind: "exam", p_title: draft.title || "Exam timetable",
          p_date_start: draft.date_start || null, p_date_end: draft.date_end || null,
          p_subtitle: draft.subtitle || "", p_note: draft.note || "", p_slots: [],
          p_papers: (draft.papers || []).filter((p) => p.papers).map((p, i) => ({
            exam_date: p.exam_date, session: p.session, class_code: p.class_code, papers: p.papers, sort_order: i, supervisors: p.supervisors || []
          }))
        };
      } else {
        const draft = window._ttDraft || TT.emptyTeachingDraft(kind);
        payload = {
          p_term_id: activeTerm().id, p_kind: kind,
          p_title: kind === "alevel" ? "A level teaching timetable" : "O level teaching timetable",
          p_date_start: null, p_date_end: null, p_subtitle: "", p_note: "",
          p_slots: TT.draftToSlots(draft), p_papers: []
        };
      }
      const res = await sb.rpc("publish_timetable", payload);
      if (res.error) {
        if (err) err.textContent = ttMissing(res.error) ? "The school server does not have timetable tables yet. Ask for the migration to be applied." : (res.error.message || "Could not publish.");
        return;
      }
      const title = kind === "exam" ? "New exam timetable published" : "New teaching timetable published";
      try {
        await sb.functions.invoke(BROADCAST_FUNCTION, { body: { action: "send", title: title, body: title + " for " + activeTerm().label + ".", category: "General" } });
      } catch (e) {}
      if (ok) ok.textContent = "Published. Staff have been notified.";
      await Promise.all([loadTimetables(), loadExtraLessons()]);
    };
    document.querySelectorAll(".tt-code-inp").forEach((inp) => {
      inp.onchange = async () => {
        const sb = sbClient();
        const person = (state.staff || []).find((s) => s.id === inp.dataset.id);
        if (!sb || !person || !person.authId) return;
        const res = await sb.rpc("admin_set_teacher_code", { p_staff_id: person.authId, p_code: inp.value });
        if (res.error) {
          window._cloudMsg = ttMissing(res.error) ? "Teacher codes will save after the school server is updated." : (res.error.message || "Could not save that teacher code.");
          window._cloudKind = "warn";
        } else {
          person.teacherCode = TT.normCode(inp.value);
        }
      };
    });
  }


  function render() {
    closeChatOverlays();
    if (!user) {
      root.innerHTML = loginView();
      bind();
      return;
    }
    const foundStaff = state.staff.find((s) => s.id === user.id);
    if (foundStaff) user = Object.assign({}, user, foundStaff, { authId: user.authId || foundStaff.authId, avatarPath: foundStaff.avatarPath || user.avatarPath || "" });
    if (sessionStorage.getItem(MUST_KEY) === "1" || window._pwView) {
      const forced = sessionStorage.getItem(MUST_KEY) === "1";
      root.innerHTML = passwordView(forced);
      bindPassword(forced);
      return;
    }
    if (window._fpView) {
      root.innerHTML = fingerprintView();
      bindFingerprint();
      return;
    }
    const path = route();
    let inner = homeView();
    if (path === "/rota") inner = rotaView();
    else if (path === "/planner") inner = plannerView();
    else if (path === "/calendar") inner = calendarView();
    else if (path === "/log") inner = logView();
    else if (path === "/admin") inner = isEditor(user) ? adminView() : homeView();
    else if (path === "/control") inner = isSuper(user) ? controlView() + resetCardHtml() : homeView();
    else if (path === "/news") inner = newsView();
    else if (path === "/timetable") inner = timetableView();
    if ((path === "/timetable" && !window._ttReady && !window._ttFetch) || (path === "/" && !window._ttReady && window._bootReady !== true)) {
      root.innerHTML = shell('<div class="skel skel-card"></div><div class="skel skel-card"></div><div class="skel skel-card"></div>');
      bind();
    } else {
      root.innerHTML = shell(inner);
      bind();
      bindTimetable();
    }
    hydrateAvatars().then(function () {
      if (!user) return;
      const btn = document.getElementById("profile-open");
      if (btn) btn.innerHTML = avatarInner(user.name, user.username);
      const menuAv = document.querySelector(".menu-avatar");
      if (menuAv) menuAv.innerHTML = avatarInner(user.name, user.username);
      const sheetAv = document.querySelector(".profile-hero .profile-avatar-btn");
      if (sheetAv) sheetAv.innerHTML = avatarInner(user.name, user.username);
      document.querySelectorAll(".dl-grp").forEach(function (grp) {
        const av = grp.querySelector(".dl-av");
        const nameEl = grp.querySelector(".dl-nm");
        if (!av) return;
        const mine = grp.classList.contains("me");
        const name = mine ? user.name : ((nameEl && nameEl.childNodes[0] && nameEl.childNodes[0].textContent) || "");
        const uname = mine ? user.username : ((staffByAny(name, "") || {}).username || "");
        av.innerHTML = avatarInner(name, uname);
      });
    }).catch(function () {});
    if (path === "/timetable" && !window._ttFetch) {
      window._ttFetch = true;
      Promise.all([loadTimetables(), window._ttTab === "extra" ? loadExtraLessons() : Promise.resolve()]).then(function () {
        if (route() !== "/timetable") return;
        const keep = window._deskScrollTop || 0;
        root.innerHTML = shell(timetableView());
        bind();
        bindTimetable();
        const scroller = document.getElementById("desk-scroll");
        if (scroller) scroller.scrollTop = keep;
      }).catch(function () {});
    }
    if (path === "/news" && !window._newsFetch) {
      window._newsFetch = true;
      loadBroadcasts().then(function () {
        if (route() !== "/news") return;
        const keep = window._deskScrollTop || 0;
        root.innerHTML = shell(newsView());
        bind();
        const scroller = document.getElementById("desk-scroll");
        if (scroller) scroller.scrollTop = keep;
        markBroadcastsRead().catch(function () {});
      }).catch(function () {});
    }
  }

  function bindDeskMotion() {
    const scroller = document.getElementById("desk-scroll");
    const carousel = document.getElementById("hero-carousel");
    const dotsEl = document.getElementById("hero-dots");
    const dots = dotsEl;
    const pills = document.getElementById("pill-row");
    if (!scroller) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (window._deskScrollRoute === route() && window._deskScrollTop) scroller.scrollTop = window._deskScrollTop;
    window._deskScrollRoute = route();
    let ticking = false;
    const paint = () => {
      ticking = false;
      const y = scroller.scrollTop;
      window._deskScrollTop = y;
      if (pills) pills.classList.toggle("is-stuck", y > 8);
    };
    scroller.addEventListener("scroll", () => {
      if (!ticking) { ticking = true; requestAnimationFrame(paint); }
    }, { passive: true });
    paint();
    if (pills) {
      pills.querySelectorAll(".pill").forEach((btn) => {
        btn.onclick = () => {
          if (route() === "/log") {
            window._logTab = btn.dataset.sec === "sec-notes" ? "notes" : "chat";
            window._deskScrollTop = 0;
            render();
            return;
          }
          pills.querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
          btn.classList.add("active");
          const target = document.getElementById(btn.dataset.sec);
          if (target) target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
        };
      });
    }
    if (carousel && dots) {
      const paintDots = () => {
        const i = Math.round(carousel.scrollLeft / Math.max(1, carousel.clientWidth - 18));
        dots.querySelectorAll("i").forEach((d, n) => d.classList.toggle("on", n === i));
      };
      carousel.addEventListener("scroll", () => { requestAnimationFrame(paintDots); }, { passive: true });
    }
    if (window._newsFocus) {
      const focusId = window._newsFocus;
      window._newsFocus = "";
      const target = document.getElementById(focusId);
      if (target) target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      if (pills) {
        pills.querySelectorAll(".pill").forEach((p) => p.classList.toggle("active", p.dataset.sec === focusId));
      }
    }
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    window._p2Install = e;
  });
  window.addEventListener("hashchange", function () {
    window._menuOpen = false;
    window._termOpen = false;
    closeSheets();
    window._deskScrollTop = 0;
    window._newsFetch = false;
    window._ttFetch = false;
    const sb = sbClient();
    if (sb && window._deskPresence) {
      try { window._deskPresence.untrack(); sb.removeChannel(window._deskPresence); } catch (e) {}
      window._deskPresence = null;
    }
    window._deskOnline = [];
    render();
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", function (event) {
      const data = event.data || {};
      if (data.type !== "p2-open" || !data.url) return;
      try {
        const next = new URL(data.url, location.origin);
        if (next.origin !== location.origin) return;
        if (next.hash) location.hash = next.hash;
      } catch (e) {}
    });
  }
  restoreAuth().then(function () {
    render();
    if (!user) return;
    return Promise.all([pullCloud(), pullStaff(), probeAvatars(), loadBroadcasts(), loadTimetables(), loadStaffNotices(), loadExtraLessons()]).catch(function () {
      window._cloudMsg = "Could not download the latest rota. Showing the copy on this phone.";
      window._cloudKind = "warn";
    }).then(function () { window._bootReady = true; startLessonWatch(); return hydrateAvatars(); }).then(function () { render(); });
  });
})();
