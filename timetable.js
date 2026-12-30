/* Timetable helpers and photo reader for StaffDesk. Loaded before app.js. */
(function (root) {
  const DAYS = [
    { n: 1, short: "Mon", long: "Monday" },
    { n: 2, short: "Tue", long: "Tuesday" },
    { n: 3, short: "Wed", long: "Wednesday" },
    { n: 4, short: "Thu", long: "Thursday" },
    { n: 5, short: "Fri", long: "Friday" },
    { n: 6, short: "Sat", long: "Saturday" },
    { n: 7, short: "Sun", long: "Sunday" }
  ];
  const PERIODS = [
    { id: "p1", label: "Period 1", short: "8:00–9:20", start: "08:00", end: "09:20", startMin: 8 * 60, endMin: 9 * 60 + 20 },
    { id: "p2", label: "Period 2", short: "9:20–10:40", start: "09:20", end: "10:40", startMin: 9 * 60 + 20, endMin: 10 * 60 + 40 },
    { id: "p3", label: "Period 3", short: "11:10–1:00", start: "11:10", end: "13:00", startMin: 11 * 60 + 10, endMin: 13 * 60 },
    { id: "p4", label: "Period 4", short: "2:00–3:20", start: "14:00", end: "15:20", startMin: 14 * 60, endMin: 15 * 60 + 20 },
    { id: "p5", label: "Period 5", short: "3:20–4:40", start: "15:20", end: "16:40", startMin: 15 * 60 + 20, endMin: 16 * 60 + 40 },
    { id: "night", label: "Night prep", short: "Night prep", start: "19:00", end: "21:00", startMin: 19 * 60, endMin: 21 * 60 },
    { id: "winter", label: "Winter prep", short: "Winter prep", start: "21:00", end: "22:00", startMin: 21 * 60, endMin: 22 * 60 }
  ];
  const BREAKS = [
    { id: "break", label: "BREAK", start: "10:40", end: "11:10", startMin: 10 * 60 + 40, endMin: 11 * 60 + 10, color: "#f5e600" },
    { id: "lunch", label: "LUNCH", start: "13:00", end: "14:00", startMin: 13 * 60, endMin: 14 * 60, color: "#8fcf9c" },
    { id: "sports", label: "SPORTS", start: "16:40", end: "17:30", startMin: 16 * 60 + 40, endMin: 17 * 60 + 30, color: "#9dbde6" }
  ];
  const OLEVEL = ["1S", "1H", "2S", "2H", "3S", "3H", "4S", "4H"];
  const ALEVEL = ["5A", "5M", "5E1", "5E2", "6A", "6M", "6E1", "6E2"];
  const FORMS = ["S1", "S2", "S3", "S4", "S5", "S6"];
  const STREAMS = { S1: ["1S", "1H"], S2: ["2S", "2H"], S3: ["3S", "3H"], S4: ["4S", "4H"], S5: ["5A", "5M", "5E1", "5E2"], S6: ["6A", "6M", "6E1", "6E2"] };
  const EXAM_CLASSES = ["S1", "S2", "S3", "S4", "S5", "S6", "1S", "1H", "2S", "2H", "3S", "3H", "4S", "4H", "5A", "5M", "5E1", "5E2", "6A", "6M", "6E1", "6E2"];
  const SESSIONS = [
    { id: "morning", label: "Morning", time: "8 AM" },
    { id: "afternoon", label: "Afternoon", time: "2 PM" },
    { id: "night", label: "Night prep", time: "7 PM" }
  ];
  const SUBJECTS = {
    ict: "ICT", geo: "Geography", "geo*": "Geography", agric: "Agriculture", agri: "Agriculture",
    chem: "Chemistry", phy: "Physics", bio: "Biology", mtc: "Mathematics", math: "Mathematics",
    maths: "Mathematics", eng: "English", cre: "CRE", his: "History", hist: "History",
    hispol: "History", gp: "General Paper", ent: "Entrepreneurship", lit: "Literature",
    kisw: "Kiswahili", kis: "Kiswahili", pe: "PE", fa: "Fine Art", "f/a": "Fine Art",
    div: "Divinity", rr: "RR", econ: "Economics", sub: "Subsidiary", s: "S",
    "s/m": "S/M", td: "TD", art: "Art", agricu: "Agriculture"
  };

  function classesFor(kind) {
    return kind === "alevel" ? ALEVEL.slice() : OLEVEL.slice();
  }
  function formOf(code) {
    const c = String(code || "").toUpperCase();
    if (/^S[1-6]$/.test(c)) return c;
    if (c[0] >= "1" && c[0] <= "6") return "S" + c[0];
    return "";
  }
  function levelOf(code) {
    const f = formOf(code);
    return f === "S5" || f === "S6" ? "A level" : "O level";
  }
  function seniorLabel(code) {
    const f = formOf(code);
    return f ? ("Senior " + f.slice(1)) : String(code || "");
  }
  function normCode(code) {
    const v = String(code || "").trim().toUpperCase();
    return v || "";
  }
  function subjectName(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    const key = s.toLowerCase().replace(/\s+/g, "");
    return SUBJECTS[key] || s;
  }
  function parseLessonToken(text) {
    const raw = String(text || "").replace(/\s+/g, " ").trim();
    if (!raw || raw === "-" || raw === "–") return { subject: "", teacher_code: "", raw: raw };
    const m = raw.match(/^([A-Za-z][A-Za-z.*\/]{0,12})\s*([A-Za-z]?\d{1,3}|[A-Za-z]{1,4})?$/);
    if (m) {
      return { subject: m[1], teacher_code: m[2] ? m[2].toUpperCase() : "", raw: raw };
    }
    const m2 = raw.match(/^(.+?)\s+([A-Za-z]?\d{1,3}|[A-Z]{2,4})$/);
    if (m2) return { subject: m2[1].trim(), teacher_code: m2[2].toUpperCase(), raw: raw };
    return { subject: raw, teacher_code: "", raw: raw };
  }
  function parseCell(text) {
    const raw = String(text || "").replace(/\r/g, "\n").trim();
    const lines = raw.split(/\n+/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    const bits = [];
    lines.forEach((line) => {
      const parts = line.split(/\s{2,}|\s*[·|,;]\s*/).filter(Boolean);
      if (parts.length > 1) parts.forEach((p) => bits.push(p));
      else {
        const two = line.match(/^([A-Za-z*][A-Za-z.*\/]*\s+[A-Za-z]?\d{1,3}|[A-Za-z*][A-Za-z.*\/]*\s+[A-Z]{2,4})\s+([A-Za-z*][A-Za-z.*\/]*\s+[A-Za-z]?\d{1,3}|[A-Za-z*][A-Za-z.*\/]*\s+[A-Z]{2,4})$/);
        if (two) { bits.push(two[1]); bits.push(two[2]); }
        else bits.push(line);
      }
    });
    const a = parseLessonToken(bits[0] || "");
    const b = parseLessonToken(bits[1] || "");
    return {
      subject: a.subject,
      teacher_code: a.teacher_code,
      subject_2: b.subject,
      teacher_code_2: b.teacher_code,
      raw_text: raw.slice(0, 80)
    };
  }
  function cellUnclear(parsed, confidence) {
    if (!parsed) return true;
    const raw = String(parsed.raw_text || "");
    if (!raw) return false;
    if (confidence != null && confidence < 55) return true;
    if (/[?]/.test(raw)) return true;
    if (parsed.subject && !parsed.teacher_code && raw.length > 14) return true;
    if (/[^A-Za-z0-9*\/.\-\s]/.test(raw)) return true;
    return false;
  }
  function emptyTeachingDraft(kind) {
    const classes = classesFor(kind);
    const rows = [];
    DAYS.forEach((d) => {
      classes.forEach((cls) => {
        const cells = {};
        PERIODS.forEach((p) => {
          cells[p.id] = { subject: "", teacher_code: "", subject_2: "", teacher_code_2: "", raw_text: "", unclear: false };
        });
        rows.push({ day: d.n, class_code: cls, cells: cells });
      });
    });
    return { kind: kind, rows: rows, unclear: 0, sourceName: "", sourceKind: "manual" };
  }
  function emptyExamDraft() {
    return {
      kind: "exam",
      title: "",
      date_start: "",
      date_end: "",
      subtitle: "",
      note: "",
      papers: [],
      sourceName: "",
      sourceKind: "manual"
    };
  }
  function draftToSlots(draft) {
    const slots = [];
    (draft.rows || []).forEach((row) => {
      PERIODS.forEach((p) => {
        const cell = (row.cells && row.cells[p.id]) || {};
        if (!cell.subject && !cell.subject_2 && !cell.raw_text) return;
        slots.push({
          day: row.day,
          class_code: row.class_code,
          period: p.id,
          subject: cell.subject || "",
          teacher_code: cell.teacher_code || "",
          subject_2: cell.subject_2 || "",
          teacher_code_2: cell.teacher_code_2 || "",
          room: cell.room || "",
          raw_text: cell.raw_text || [cell.subject, cell.teacher_code].filter(Boolean).join(" ")
        });
      });
    });
    return slots;
  }
  function slotsToDraft(kind, slots) {
    const draft = emptyTeachingDraft(kind);
    const map = {};
    draft.rows.forEach((r) => { map[r.day + "|" + r.class_code] = r; });
    (slots || []).forEach((s) => {
      const row = map[s.day + "|" + s.class_code];
      if (!row || !row.cells[s.period]) return;
      row.cells[s.period] = {
        subject: s.subject || "",
        teacher_code: s.teacher_code || "",
        subject_2: s.subject_2 || "",
        teacher_code_2: s.teacher_code_2 || "",
        raw_text: s.raw_text || "",
        room: s.room || "",
        unclear: false
      };
    });
    return draft;
  }
  function kampalaNow() {
    const now = new Date();
    const kampala = new Date(now.getTime() + (now.getTimezoneOffset() + 180) * 60000);
    return {
      iso: kampala.toISOString().slice(0, 10),
      day: ((kampala.getDay() + 6) % 7) + 1,
      minutes: kampala.getHours() * 60 + kampala.getMinutes()
    };
  }
  function weekDates(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    const date = new Date(y, m - 1, d);
    const dow = (date.getDay() + 6) % 7;
    const monday = new Date(date);
    monday.setDate(date.getDate() - dow);
    return DAYS.map((day, i) => {
      const x = new Date(monday);
      x.setDate(monday.getDate() + i);
      return {
        n: day.n,
        short: day.short,
        long: day.long,
        iso: x.getFullYear() + "-" + String(x.getMonth() + 1).padStart(2, "0") + "-" + String(x.getDate()).padStart(2, "0"),
        dateNum: x.getDate()
      };
    });
  }
  function fmtExamDate(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const day = DAYS[(dt.getDay() + 6) % 7];
    return day.long + " " + String(d).padStart(2, "0") + "/" + String(m).padStart(2, "0") + "/" + y;
  }
  function fmtRange(a, b) {
    function one(iso) {
      if (!iso) return "";
      const [y, m, d] = iso.split("-");
      return d + "/" + m + "/" + y;
    }
    if (a && b) return one(a) + " – " + one(b);
    return one(a || b);
  }

  function loadScript(src, integrity) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      if (integrity) s.integrity = integrity;
      s.crossOrigin = "anonymous";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Could not load " + src));
      document.head.appendChild(s);
    });
  }
  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    return loadScript(
      "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
      "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F"
    ).then(() => root.Tesseract);
  }
  function loadPdfJs() {
    if (root.pdfjsLib) return Promise.resolve(root.pdfjsLib);
    return loadScript(
      "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
      "sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e"
    ).then(() => {
      root.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
      return root.pdfjsLib;
    });
  }

  function fileToCanvas(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const maxW = 1800;
        const scale = img.width > maxW ? maxW / img.width : 1;
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not read that picture."));
      };
      img.src = url;
    });
  }
  async function pdfToCanvases(file) {
    const pdfjs = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: buf }).promise;
    const pages = [];
    const limit = Math.min(pdf.numPages, 4);
    for (let i = 1; i <= limit; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: viewport }).promise;
      pages.push(canvas);
    }
    return pages;
  }
  async function sourceToCanvases(file) {
    if (!file) throw new Error("Choose a photo or PDF first.");
    if (file.size > 10 * 1024 * 1024) throw new Error("Keep timetable files to 10 MB or smaller.");
    const type = String(file.type || "").toLowerCase();
    const name = String(file.name || "").toLowerCase();
    const pdf = type === "application/pdf" || name.endsWith(".pdf");
    const image = type.indexOf("image/") === 0 || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/.test(name);
    if (!pdf && !image) throw new Error("Use a photo (JPEG, PNG, WebP or HEIC) or a PDF.");
    if (pdf) return pdfToCanvases(file);
    return [await fileToCanvas(file)];
  }

  function grayData(canvas) {
    const ctx = canvas.getContext("2d");
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const g = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < img.data.length; i += 4, p++) {
      g[p] = (img.data[i] * 0.3 + img.data[i + 1] * 0.59 + img.data[i + 2] * 0.11) | 0;
    }
    return g;
  }
  function contentBox(gray, w, h) {
    let top = 0, bottom = h - 1, left = 0, right = w - 1;
    function rowDark(y) {
      let d = 0;
      for (let x = 0; x < w; x++) if (gray[y * w + x] < 70) d++;
      return d / w;
    }
    function colDark(x) {
      let d = 0;
      for (let y = 0; y < h; y++) if (gray[y * w + x] < 70) d++;
      return d / h;
    }
    while (top < h - 10 && rowDark(top) > 0.55) top++;
    while (bottom > top + 10 && rowDark(bottom) > 0.55) bottom--;
    while (left < w - 10 && colDark(left) > 0.55) left++;
    while (right > left + 10 && colDark(right) > 0.55) right--;
    return { left: left, top: top, right: right, bottom: bottom };
  }
  function isGridInk(v) {
    return v >= 85 && v <= 170;
  }
  function findLines(gray, w, h, box, axis) {
    const scores = [];
    if (axis === "h") {
      for (let y = box.top; y <= box.bottom; y++) {
        let dark = 0, n = 0;
        for (let x = box.left; x <= box.right; x++) {
          n++;
          if (isGridInk(gray[y * w + x])) dark++;
        }
        scores.push({ i: y, v: dark / n });
      }
    } else {
      for (let x = box.left; x <= box.right; x++) {
        let dark = 0, n = 0;
        for (let y = box.top; y <= box.bottom; y++) {
          n++;
          if (isGridInk(gray[y * w + x])) dark++;
        }
        scores.push({ i: x, v: dark / n });
      }
    }
    const thresh = axis === "h" ? 0.38 : 0.18;
    const lines = [];
    let run = null;
    scores.forEach((s) => {
      if (s.v >= thresh) {
        if (!run) run = { a: s.i, b: s.i, v: s.v };
        else { run.b = s.i; run.v = Math.max(run.v, s.v); }
      } else if (run) {
        lines.push({ i: Math.round((run.a + run.b) / 2), v: run.v });
        run = null;
      }
    });
    if (run) lines.push({ i: Math.round((run.a + run.b) / 2), v: run.v });
    const cleaned = [];
    lines.forEach((n) => {
      if (!cleaned.length || n.i - cleaned[cleaned.length - 1].i > 12) cleaned.push(n);
      else if (n.v > cleaned[cleaned.length - 1].v) cleaned[cleaned.length - 1] = n;
    });
    return cleaned.map((n) => n.i);
  }
  function keepStrongLines(lines, want) {
    if (lines.length <= want) return lines;
    return lines.slice();
  }
  function upscaleCanvas(src, factor) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(src.width * factor);
    canvas.height = Math.round(src.height * factor);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function cropCanvas(src, box) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, box.right - box.left + 1);
    canvas.height = Math.max(1, box.bottom - box.top + 1);
    canvas.getContext("2d").drawImage(src, box.left, box.top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function cellInk(gray, w, x0, y0, x1, y1) {
    let dark = 0, n = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        n++;
        if (gray[y * w + x] < 140) dark++;
      }
    }
    return n ? dark / n : 0;
  }
  function prepCellCanvas(src, x0, y0, x1, y1) {
    const pad = 5;
    const sx = Math.max(0, x0 + pad);
    const sy = Math.max(0, y0 + pad);
    const sw = Math.max(4, x1 - x0 - pad * 2);
    const sh = Math.max(4, y1 - y0 - pad * 2);
    const scale = Math.max(2, Math.ceil(48 / sh));
    const canvas = document.createElement("canvas");
    canvas.width = sw * scale;
    canvas.height = sh * scale;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = img.data[i] * 0.3 + img.data[i + 1] * 0.59 + img.data[i + 2] * 0.11;
      const b = v < 140 ? 0 : 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = b;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function nearestClass(text, allowed) {
    const t = String(text || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!t) return "";
    if (allowed.indexOf(t) !== -1) return t;
    const map = {
      S1: "1S", S2: "2S", S3: "3S", S4: "4S", S5: "5A", S6: "6A", "5E": "5E1", "6E": "6E1",
      "15": "1S", "18": "1S", IS: "1S", TH: "1H", IH: "1H", "1N": "1H",
      "25": "2S", ZH: "2H", "2N": "2H", "35": "3S", BH: "3H", "3N": "3H",
      "45": "4S", "4N": "4H", "5S": "5A", "6S": "6A"
    };
    if (map[t] && allowed.indexOf(map[t]) !== -1) return map[t];
    const hit = allowed.find((c) => t.indexOf(c) !== -1);
    return hit || "";
  }
  function nearestDay(text) {
    const t = String(text || "").toLowerCase();
    const found = DAYS.find((d) => t.indexOf(d.long.toLowerCase()) !== -1 || t.indexOf(d.short.toLowerCase()) !== -1);
    return found ? found.n : 0;
  }

  async function ocrCanvas(worker, canvas) {
    const result = await worker.recognize(canvas);
    const text = ((result && result.data && result.data.text) || "").replace(/[|]/g, " ").trim();
    const conf = result && result.data && typeof result.data.confidence === "number" ? result.data.confidence : 0;
    return { text: text, confidence: conf };
  }

  function darkLines(gray, w, h, axis, box, threshCount) {
    const hits = [];
    if (axis === "h") {
      for (let y = box.top; y <= box.bottom; y++) {
        let n = 0;
        for (let x = box.left; x <= box.right; x++) if (gray[y * w + x] < 180) n++;
        if (n >= threshCount) hits.push(y);
      }
    } else {
      for (let x = box.left; x <= box.right; x++) {
        let n = 0;
        for (let y = box.top; y <= box.bottom; y++) if (gray[y * w + x] < 180) n++;
        if (n >= threshCount) hits.push(x);
      }
    }
    const clustered = [];
    hits.forEach((n) => {
      if (!clustered.length || n - clustered[clustered.length - 1] > 6) clustered.push(n);
    });
    return clustered;
  }
  function fillWideGaps(lines) {
    if (lines.length < 3) return lines;
    const gaps = [];
    for (let i = 1; i < lines.length; i++) gaps.push(lines[i] - lines[i - 1]);
    const sorted = gaps.slice().sort((a, b) => a - b);
    const mid = sorted[Math.floor(sorted.length / 2)] || 40;
    const out = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const gap = lines[i] - lines[i - 1];
      if (gap > mid * 1.55) {
        const parts = Math.round(gap / mid);
        for (let p = 1; p < parts; p++) out.push(Math.round(lines[i - 1] + (gap * p) / parts));
      }
      out.push(lines[i]);
    }
    return out;
  }
  function scaleLines(lines, factor) {
    return lines.map((n) => Math.round(n * factor));
  }

  async function readTeachingCanvas(canvas, kind, onProgress) {
    const draft = emptyTeachingDraft(kind);
    const allowed = classesFor(kind);
    const gray0 = grayData(canvas);
    const box0 = contentBox(gray0, canvas.width, canvas.height);
    const tableH = Math.max(20, box0.bottom - box0.top);
    const tableW = Math.max(20, box0.right - box0.left);
    let hs0 = darkLines(gray0, canvas.width, canvas.height, "h", box0, Math.round(tableW * 0.45));
    let vs0 = darkLines(gray0, canvas.width, canvas.height, "v", box0, Math.round(tableH * 0.35));
    vs0 = fillWideGaps(vs0);
    const factor = canvas.width < 1400 ? Math.max(2, Math.ceil(1400 / canvas.width)) : 1;
    const work = factor === 1 ? canvas : upscaleCanvas(canvas, factor);
    const cropped = work;
    const g2 = grayData(cropped);
    let hs = scaleLines(hs0, factor);
    let vs = scaleLines(vs0, factor);
    if (hs.length < 6 || vs.length < 6) {
      hs = [];
      vs = [];
    }
    const Tesseract = await loadTesseract();
    const worker = await Tesseract.createWorker("eng");
    try {
      await worker.setParameters({ tessedit_pageseg_mode: "6" });
      if (onProgress) onProgress(1, 3);
      const full = await worker.recognize(cropped);
      const words = ((full && full.data && full.data.words) || []).filter((w) => w && w.text && String(w.text).trim() && w.text !== "|");
      if (hs.length >= 6 && vs.length >= 6) {
        let currentDay = 0;
        let classGuess = 0;
        let started = false;
        const sortedWords = words.slice().sort((a, b) => ((a.bbox.y0 + a.bbox.y1) / 2) - ((b.bbox.y0 + b.bbox.y1) / 2));
        const clusters = [];
        sortedWords.forEach((w) => {
          const y = (w.bbox.y0 + w.bbox.y1) / 2;
          const last = clusters[clusters.length - 1];
          if (!last || Math.abs(y - last.y) > 16) clusters.push({ y: y, words: [w] });
          else {
            last.words.push(w);
            last.y = (last.y * (last.words.length - 1) + y) / last.words.length;
          }
        });
        const body = clusters.filter((c) => {
          const text = c.words.map((w) => w.text).join(" ");
          return !/days|clas|prep|10:40|8:00|11:10|timetable|school/i.test(text);
        });
        body.forEach((band, i) => {
          if (onProgress) onProgress(i + 1, body.length);
          const rowWords = band.words.slice().sort((a, b) => a.bbox.x0 - b.bbox.x0);
          const colText = vs.slice(0, -1).map((x0, c) => {
            const x1 = vs[c + 1];
            const hit = rowWords.filter((w) => {
              const x = (w.bbox.x0 + w.bbox.x1) / 2;
              return x >= x0 - 4 && x <= x1 + 4;
            });
            const conf = hit.length ? hit.reduce((s, w) => s + (w.confidence || 0), 0) / hit.length : 0;
            return { text: hit.map((w) => w.text).join(" ").trim(), confidence: conf };
          });
          const dayHit = nearestDay(colText.map((c) => c.text).join(" "));
          if (dayHit) { currentDay = dayHit; started = true; }
          let cls = nearestClass((colText[1] && colText[1].text) || "", allowed) || nearestClass((colText[0] && colText[0].text) || "", allowed);
          if (!started && !cls) return;
          if (!cls) {
            if (!started) return;
            cls = allowed[classGuess % allowed.length];
            classGuess++;
          } else {
            started = true;
            if (!currentDay) currentDay = 1;
            classGuess = allowed.indexOf(cls) + 1;
          }
          const row = draft.rows.find((r) => r.day === currentDay && r.class_code === cls);
          if (!row) return;
          const periodCols = colText.length >= 9 ? colText.slice(2, 9) : colText.slice(Math.max(0, colText.length - 7));
          PERIODS.forEach((p, pi) => {
            const got = periodCols[pi] || { text: "", confidence: 0 };
            if (!got.text) return;
            const parsed = parseCell(got.text);
            const unclear = cellUnclear(parsed, got.confidence);
            row.cells[p.id] = {
              subject: parsed.subject,
              teacher_code: parsed.teacher_code,
              subject_2: parsed.subject_2,
              teacher_code_2: parsed.teacher_code_2,
              raw_text: parsed.raw_text || got.text,
              unclear: unclear
            };
            if (unclear) draft.unclear++;
          });
        });
      } else {
        parseTeachingText((full && full.data && full.data.text) || "", draft, allowed);
      }
    } finally {
      await worker.terminate();
    }
    return draft;
  }

  function parseTeachingText(text, draft, allowed) {
    const lines = String(text || "").split(/\n+/);
    let day = 1;
    lines.forEach((line) => {
      const d = nearestDay(line);
      if (d) day = d;
      const cls = nearestClass(line, allowed);
      if (!cls) return;
      const row = draft.rows.find((r) => r.day === day && r.class_code === cls);
      if (!row) return;
      const rest = line.replace(new RegExp(cls, "i"), " ");
      const chunks = rest.split(/\s{2,}/).map((s) => s.trim()).filter(Boolean);
      PERIODS.forEach((p, i) => {
        if (!chunks[i]) return;
        const parsed = parseCell(chunks[i]);
        row.cells[p.id] = {
          subject: parsed.subject,
          teacher_code: parsed.teacher_code,
          subject_2: parsed.subject_2,
          teacher_code_2: parsed.teacher_code_2,
          raw_text: parsed.raw_text,
          unclear: cellUnclear(parsed, 60)
        };
        if (row.cells[p.id].unclear) draft.unclear++;
      });
    });
  }

  function parseExamDate(text, fallbackYear) {
    const t = String(text || "");
    const m = t.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (!m) return "";
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    const d = String(m[1]).padStart(2, "0");
    const mo = String(m[2]).padStart(2, "0");
    return y + "-" + mo + "-" + d;
  }
  function parseExamClass(text) {
    const t = String(text || "").toUpperCase().replace(/\s+/g, "");
    const m = t.match(/S\.?([1-6])/) || t.match(/^([1-6][A-Z0-9]{1,2})$/);
    if (!m) return nearestClass(t, EXAM_CLASSES);
    if (m[0].indexOf("S") === 0 || t.indexOf("S") !== -1) return "S" + m[1];
    return nearestClass(t, EXAM_CLASSES);
  }

  async function readExamCanvas(canvas, onProgress) {
    const draft = emptyExamDraft();
    let work = canvas;
    if (work.width < 1000) work = upscaleCanvas(work, Math.ceil(1000 / work.width));
    const Tesseract = await loadTesseract();
    const worker = await Tesseract.createWorker("eng");
    try {
      if (onProgress) onProgress(1, 2);
      const full = await worker.recognize(work);
      const text = (full && full.data && full.data.text) || "";
      const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      const titleLine = lines.find((l) => /exam|timetable|mock/i.test(l)) || lines[0] || "Exam timetable";
      draft.title = titleLine.replace(/\s+/g, " ").slice(0, 120);
      const nb = lines.find((l) => /^nb\b/i.test(l) || /nb:/i.test(l));
      if (nb) draft.note = nb.slice(0, 500);
      let currentDate = "";
      const dates = [];
      lines.forEach((line) => {
        const iso = parseExamDate(line);
        if (iso) {
          currentDate = iso;
          if (dates.indexOf(iso) === -1) dates.push(iso);
        }
        const cls = parseExamClass(line);
        if (!cls || !currentDate) return;
        const rest = line.replace(/S\.?\s*[1-6]/i, " ").replace(cls, " ");
        const parts = rest.split(/\s{2,}|\t/).map((s) => s.trim()).filter(Boolean);
        const papers = parts.length >= 3 ? parts : [rest.trim(), "", ""];
        ["morning", "afternoon", "night"].forEach((session, i) => {
          const paper = (papers[i] || "").replace(/^cls$/i, "").trim();
          if (!paper || paper === "-" ) return;
          draft.papers.push({
            exam_date: currentDate,
            session: session,
            class_code: cls,
            papers: paper.slice(0, 160),
            supervisors: [],
            unclear: paper.length < 2
          });
        });
      });
      dates.sort();
      draft.date_start = dates[0] || "";
      draft.date_end = dates[dates.length - 1] || "";
      if (onProgress) onProgress(2, 2);
    } finally {
      await worker.terminate();
    }
    return draft;
  }

  async function readSource(file, kind, onProgress) {
    const canvases = await sourceToCanvases(file);
    if (kind === "exam") {
      const draft = await readExamCanvas(canvases[0], onProgress);
      draft.sourceName = file.name || "Exam photo";
      draft.sourceKind = (file.type || "").indexOf("pdf") !== -1 ? "pdf" : "photo";
      return draft;
    }
    let merged = emptyTeachingDraft(kind);
    for (let i = 0; i < canvases.length; i++) {
      const part = await readTeachingCanvas(canvases[i], kind, onProgress);
      part.rows.forEach((row) => {
        const dest = merged.rows.find((r) => r.day === row.day && r.class_code === row.class_code);
        if (!dest) return;
        PERIODS.forEach((p) => {
          const cell = row.cells[p.id];
          if (cell && (cell.subject || cell.raw_text) && !(dest.cells[p.id].subject || dest.cells[p.id].raw_text)) {
            dest.cells[p.id] = cell;
            if (cell.unclear) merged.unclear++;
          }
        });
      });
    }
    merged.sourceName = file.name || "Timetable photo";
    merged.sourceKind = (file.type || "").indexOf("pdf") !== -1 ? "pdf" : "photo";
    return merged;
  }

  root.P2_TT = {
    DAYS: DAYS,
    PERIODS: PERIODS,
    BREAKS: BREAKS,
    OLEVEL: OLEVEL,
    ALEVEL: ALEVEL,
    FORMS: FORMS,
    STREAMS: STREAMS,
    EXAM_CLASSES: EXAM_CLASSES,
    SESSIONS: SESSIONS,
    classesFor: classesFor,
    formOf: formOf,
    levelOf: levelOf,
    seniorLabel: seniorLabel,
    normCode: normCode,
    subjectName: subjectName,
    parseCell: parseCell,
    emptyTeachingDraft: emptyTeachingDraft,
    emptyExamDraft: emptyExamDraft,
    draftToSlots: draftToSlots,
    slotsToDraft: slotsToDraft,
    kampalaNow: kampalaNow,
    weekDates: weekDates,
    fmtExamDate: fmtExamDate,
    fmtRange: fmtRange,
    readSource: readSource,
    loadTesseract: loadTesseract
  };
})(window);
