/* Next-lesson reminders and extra-lesson helpers for Duty Desk. Loaded before app.js. */
(function (root) {
  const REMIND_MINUTES = 10;
  const EXTRA_PERIODS = [
    { id: "Period 1", time: "8:00–9:20 AM" },
    { id: "Period 2", time: "9:20–10:40 AM" },
    { id: "Period 3", time: "11:10 AM–1:00 PM" },
    { id: "Period 4", time: "2:00–3:20 PM" },
    { id: "Period 5", time: "3:20–4:40 PM" },
    { id: "Night prep", time: "7:00–9:00 PM" },
    { id: "Winter prep", time: "9:00–10:00 PM" },
    { id: "Break", time: "10:40–11:10 AM" },
    { id: "Lunch", time: "1:00–2:00 PM" },
    { id: "Weekend", time: "" },
    { id: "Custom", time: "" }
  ];
  const EXTRA_CLASSES = [
    "S1", "S2", "S3", "S4", "S5", "S6",
    "1S", "1H", "2S", "2H", "3S", "3H", "4S", "4H",
    "5A", "5M", "5E1", "5E2", "6A", "6M", "6E1", "6E2"
  ];

  function kampalaNow(date) {
    const now = date || new Date();
    const kampala = new Date(now.getTime() + (now.getTimezoneOffset() + 180) * 60000);
    return {
      iso: kampala.toISOString().slice(0, 10),
      day: ((kampala.getDay() + 6) % 7) + 1,
      minutes: kampala.getHours() * 60 + kampala.getMinutes()
    };
  }

  function slugName(name) {
    return String(name || "").toLowerCase().replace(/[^a-z\s]/g, "").trim().replace(/\s+/g, ".");
  }

  function sameName(a, b) {
    const x = String(a || "").trim().toLowerCase();
    const y = String(b || "").trim().toLowerCase();
    return x.length > 0 && y.length > 0 && (x === y || x.indexOf(y) !== -1 || y.indexOf(x) !== -1);
  }

  function isDos(person) {
    if (!person) return false;
    if (person.isDos || person.is_dos) return true;
    if (String(person.username || "").toLowerCase() === "mukasa.james") return true;
    return String(person.title || "").trim().toUpperCase() === "DOS";
  }

  function weekOn(weeks, iso) {
    return (weeks || []).find(function (w) {
      const start = w.start || w.start_date;
      const end = w.end || w.end_date;
      return start && end && start <= iso && iso <= end;
    }) || null;
  }

  function dutyNames(week) {
    if (!week) return [];
    const day = week.day || week.day_names || [];
    const night = week.night || week.night_names || [];
    return day.concat(night).filter(Boolean);
  }

  function onDuty(person, names) {
    if (!person) return false;
    const full = person.full_name || person.name || "";
    const uname = String(person.username || "").toLowerCase();
    return (names || []).some(function (n) {
      if (sameName(full, n) || slugName(n) === uname) return true;
      if (uname === "kenneth" && /katende kenneth/i.test(n)) return true;
      if ((uname === "arch" || uname === "akampwera.arc") && /akampwera arc/i.test(n)) return true;
      return false;
    });
  }

  function extraLessonRecipients(staff, weeks, iso) {
    const week = weekOn(weeks, iso);
    const names = dutyNames(week);
    const seen = {};
    const out = [];
    function add(person, reason) {
      const id = person && (person.id || person.authId);
      if (!id || seen[id]) return;
      seen[id] = true;
      out.push({
        id: id,
        username: person.username,
        name: person.full_name || person.name,
        reason: reason
      });
    }
    (staff || []).forEach(function (person) {
      if (isDos(person)) add(person, "dos");
    });
    (staff || []).forEach(function (person) {
      if (onDuty(person, names)) add(person, seen[person.id || person.authId] ? "dos+duty" : "duty");
    });
    return out;
  }

  function periodById(periods, id) {
    return (periods || []).find(function (p) { return p.id === id; }) || null;
  }

  function upcomingLesson(slots, teacherCode, periods, now) {
    const code = String(teacherCode || "").trim().toUpperCase();
    if (!code) return null;
    const clock = now || kampalaNow();
    const mine = (slots || []).filter(function (s) {
      return s.day === clock.day && (
        String(s.teacher_code || "").toUpperCase() === code ||
        String(s.teacher_code_2 || "").toUpperCase() === code
      );
    }).sort(function (a, b) {
      const pa = periodById(periods, a.period);
      const pb = periodById(periods, b.period);
      return ((pa && pa.startMin) || 0) - ((pb && pb.startMin) || 0);
    });
    for (let i = 0; i < mine.length; i++) {
      const slot = mine[i];
      const period = periodById(periods, slot.period);
      if (!period) continue;
      const until = period.startMin - clock.minutes;
      if (until > 0 && until <= REMIND_MINUTES) {
        const useSecond = String(slot.teacher_code_2 || "").toUpperCase() === code && String(slot.teacher_code || "").toUpperCase() !== code;
        return {
          slot: slot,
          period: period,
          until: until,
          subject: useSecond ? (slot.subject_2 || slot.subject) : (slot.subject || slot.raw_text),
          classCode: slot.class_code,
          start: period.start,
          label: period.label
        };
      }
    }
    return null;
  }

  function extraNoticeText(row) {
    const teacher = row.teacher_name || row.teacherName || "A teacher";
    return teacher + " taught an extra lesson: " +
      (row.class_name || row.className || "") + " · " +
      (row.period || "") + " · " +
      (row.time_taught || row.timeTaught || "") + " · " +
      (row.lesson_date || row.lessonDate || "");
  }

  function defaultTimeFor(period) {
    const hit = EXTRA_PERIODS.find(function (p) { return p.id === period; });
    return hit ? hit.time : "";
  }

  root.P2_LESSONS = {
    REMIND_MINUTES: REMIND_MINUTES,
    EXTRA_PERIODS: EXTRA_PERIODS,
    EXTRA_CLASSES: EXTRA_CLASSES,
    kampalaNow: kampalaNow,
    isDos: isDos,
    extraLessonRecipients: extraLessonRecipients,
    upcomingLesson: upcomingLesson,
    extraNoticeText: extraNoticeText,
    defaultTimeFor: defaultTimeFor
  };
})(window);
