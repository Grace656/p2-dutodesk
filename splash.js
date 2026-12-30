(function () {
  const splash = document.getElementById("p2-splash");
  if (!splash) return;

  const HOLD_MS = 2500;
  const FADE_MS = 520;
  const back = document.getElementById("p2-splash-back");
  const front = document.getElementById("p2-splash-front");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const state = {
    running: false,
    dismissed: false,
    frames: 0,
    raf: 0,
    holdTimer: 0,
    fadeTimer: 0,
    startedAt: 0,
    holdArmed: false
  };

  window.__p2Splash = state;
  document.body.classList.add("p2-splash-open");

  function bezier(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  }

  function bezierTangent(p0, p1, p2, p3, t) {
    const u = 1 - t;
    return 3 * u * u * (p1 - p0) + 6 * u * t * (p2 - p1) + 3 * t * t * (p3 - p2);
  }

  function resizeCanvas(canvas) {
    if (!canvas) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function makeTermites(w, h) {
    const cx = w * 0.5;
    const cy = h * 0.42;
    return [
      { layer: "back", scale: 0.72, speed: 0.072, phase: 0.08, gait: 7.4, alpha: 0.58,
        path: [-0.12 * w, 0.18 * h, 0.28 * w, 0.08 * h, 0.62 * w, 0.34 * h, 1.12 * w, 0.22 * h] },
      { layer: "back", scale: 0.64, speed: 0.064, phase: 0.42, gait: 6.8, alpha: 0.5,
        path: [1.1 * w, 0.58 * h, 0.72 * w, 0.46 * h, 0.38 * w, 0.62 * h, -0.1 * w, 0.5 * h] },
      { layer: "back", scale: 0.68, speed: 0.07, phase: 0.71, gait: 7.1, alpha: 0.54,
        path: [0.18 * w, 1.08 * h, 0.34 * w, 0.7 * h, 0.58 * w, 0.48 * h, 0.86 * w, -0.08 * h] },
      { layer: "back", scale: 0.6, speed: 0.06, phase: 0.19, gait: 6.5, alpha: 0.48,
        path: [0.92 * w, -0.08 * h, 0.7 * w, 0.28 * h, 0.42 * w, 0.4 * h, 0.08 * w, 0.78 * h] },
      { layer: "back", scale: 0.66, speed: 0.066, phase: 0.55, gait: 7.0, alpha: 0.52,
        path: [-0.08 * w, 0.72 * h, 0.22 * w, 0.52 * h, 0.7 * w, 0.36 * h, 1.08 * w, 0.64 * h] },

      { layer: "mid", scale: 1.18, speed: 0.09, phase: 0.04, gait: 8.2, alpha: 0.96,
        path: [-0.1 * w, 0.12 * h, 0.18 * w, 0.06 * h, 0.42 * w, 0.1 * h, 1.1 * w, 0.08 * h] },
      { layer: "mid", scale: 1.02, speed: 0.084, phase: 0.33, gait: 7.8, alpha: 0.94,
        path: [1.1 * w, 0.28 * h, 0.92 * w, 0.46 * h, 0.9 * w, 0.7 * h, 1.08 * w, 0.92 * h] },
      { layer: "mid", scale: 1.04, speed: 0.088, phase: 0.61, gait: 8.0, alpha: 0.94,
        path: [1.08 * w, 0.9 * h, 0.7 * w, 0.94 * h, 0.32 * w, 0.9 * h, -0.1 * w, 0.86 * h] },
      { layer: "mid", scale: 0.98, speed: 0.08, phase: 0.81, gait: 7.6, alpha: 0.92,
        path: [-0.08 * w, 0.78 * h, 0.08 * w, 0.56 * h, 0.1 * w, 0.32 * h, -0.06 * w, 0.1 * h] },
      { layer: "mid", scale: 0.96, speed: 0.076, phase: 0.22, gait: 7.4, alpha: 0.9,
        path: [0.08 * w, 1.08 * h, 0.12 * w, 0.78 * h, 0.06 * w, 0.48 * h, 0.14 * w, -0.06 * h] },

      { layer: "front", scale: 1.78, speed: 0.07, phase: 0.12, gait: 6.6, alpha: 0.94,
        path: [-0.16 * w, 0.9 * h, 0.08 * w, 0.78 * h, 0.18 * w, 0.62 * h, 0.02 * w, 0.42 * h] },
      { layer: "front", scale: 1.68, speed: 0.066, phase: 0.58, gait: 6.4, alpha: 0.92,
        path: [1.16 * w, 0.16 * h, 0.94 * w, 0.22 * h, 0.88 * w, 0.38 * h, 1.12 * w, 0.52 * h] }
    ].map(function (t) {
      t.cx = cx;
      t.cy = cy;
      return t;
    });
  }

  function poseOnPath(termite, time) {
    const u = (termite.phase + time * termite.speed) % 1;
    const p = termite.path;
    const x = bezier(p[0], p[2], p[4], p[6], u);
    const y = bezier(p[1], p[3], p[5], p[7], u);
    const tx = bezierTangent(p[0], p[2], p[4], p[6], u);
    const ty = bezierTangent(p[1], p[3], p[5], p[7], u);
    const wobble = Math.sin(time * 5.2 + termite.phase * 12) * 0.045;
    return { x: x, y: y, angle: Math.atan2(ty, tx) + wobble, u: u };
  }

  function drawShadedLeg(ctx, hipX, hipY, side, base, swing, lift, reach) {
    const femur = reach * 0.46;
    const tibia = reach * 0.42;
    const tarsus = reach * 0.28;
    const hipAng = base + swing * 0.38;
    const kneeAng = hipAng + side * (0.72 + lift * 0.18);
    const footAng = kneeAng + side * (0.38 - lift * 0.12);
    const kx = hipX + Math.cos(hipAng) * femur;
    const ky = hipY + Math.sin(hipAng) * femur - lift * 1.8;
    const ax = kx + Math.cos(kneeAng) * tibia;
    const ay = ky + Math.sin(kneeAng) * tibia - lift * 1.2;
    const fx = ax + Math.cos(footAng) * tarsus;
    const fy = ay + Math.sin(footAng) * tarsus;

    ctx.strokeStyle = "rgba(62, 28, 8, 0.55)";
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY + 0.4);
    ctx.quadraticCurveTo((hipX + kx) / 2, (hipY + ky) / 2 + side * 0.4, kx, ky + 0.3);
    ctx.quadraticCurveTo((kx + ax) / 2, (ky + ay) / 2, ax, ay + 0.2);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    const legGrad = ctx.createLinearGradient(hipX, hipY - 1, fx, fy + 1);
    legGrad.addColorStop(0, "#f0c56a");
    legGrad.addColorStop(0.45, "#c98432");
    legGrad.addColorStop(1, "#7a4214");
    ctx.strokeStyle = legGrad;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(hipX, hipY);
    ctx.quadraticCurveTo((hipX + kx) / 2, (hipY + ky) / 2 + side * 0.4, kx, ky);
    ctx.quadraticCurveTo((kx + ax) / 2, (ky + ay) / 2, ax, ay);
    ctx.lineTo(fx, fy);
    ctx.stroke();

    ctx.fillStyle = "#e8b45a";
    ctx.beginPath();
    ctx.arc(kx, ky, 0.62, 0, Math.PI * 2);
    ctx.arc(ax, ay, 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 232, 180, 0.55)";
    ctx.beginPath();
    ctx.arc(kx - 0.15, ky - 0.18, 0.28, 0, Math.PI * 2);
    ctx.fill();
  }

  const SPRITE_FRAMES = 12;
  const SPRITE_W = 112;
  const SPRITE_H = 76;
  let sharpSprites = null;
  let softSprites = null;

  function drawTermiteBody(ctx, gait, time, phase) {
    ctx.save();
    ctx.translate(40, 38);

    // Directional ground shadow, cast down-right from the key light.
    ctx.save();
    ctx.globalAlpha = 0.34;
    const shadow = ctx.createRadialGradient(2.6, 6.2, 1, 3.4, 6.8, 16);
    shadow.addColorStop(0, "rgba(3, 10, 6, 0.85)");
    shadow.addColorStop(1, "rgba(3, 10, 6, 0)");
    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.ellipse(2.8, 6.4, 15.2, 4.8, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const legs = [
      { x: 6.4, y: -2.1, side: -1, base: -0.95, reach: 8.6, group: 0 },
      { x: 6.4, y: 2.1, side: 1, base: 0.95, reach: 8.6, group: 1 },
      { x: 3.2, y: -2.5, side: -1, base: -1.55, reach: 9.2, group: 1 },
      { x: 3.2, y: 2.5, side: 1, base: 1.55, reach: 9.2, group: 0 },
      { x: 0.2, y: -2.2, side: -1, base: -2.2, reach: 8.8, group: 0 },
      { x: 0.2, y: 2.2, side: 1, base: 2.2, reach: 8.8, group: 1 }
    ];

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    legs.forEach(function (leg) {
      const swing = Math.sin(gait + leg.group * Math.PI);
      const lift = Math.max(0, Math.sin(gait + leg.group * Math.PI));
      drawShadedLeg(ctx, leg.x, leg.y, leg.side, leg.base, swing, lift, leg.reach);
    });

    // Volumetric abdomen: cylindrical shading, translucent bands, ridge highlights.
    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const x = -12.2 + i * 1.9;
      const rx = 2.7 - t * 0.16;
      const ry = 3.75 - t * 0.52;
      ctx.fillStyle = "rgba(92, 42, 10, 0.55)";
      ctx.beginPath();
      ctx.ellipse(x + 0.35, 0.45, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      const shade = ctx.createRadialGradient(x - 0.9, -1.15, 0.3, x + 0.2, 0.3, rx + 1.8);
      shade.addColorStop(0, i % 2 ? "rgba(255, 226, 150, 0.98)" : "rgba(246, 196, 96, 0.96)");
      shade.addColorStop(0.38, i % 2 ? "#e0a84a" : "#d09234");
      shade.addColorStop(0.78, "#a8641c");
      shade.addColorStop(1, "#6a340e");
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.ellipse(x, Math.sin(gait * 0.5 + i) * 0.12, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 226, 160, 0.38)";
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.ellipse(x - 0.15, -ry * 0.28, rx * 0.72, ry * 0.28, 0, Math.PI, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = "rgba(78, 36, 8, 0.42)";
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.ellipse(x + 0.75, 0.1, rx * 0.26, ry * 0.9, 0, -1.15, 1.15);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 244, 210, 0.28)";
      ctx.beginPath();
      ctx.ellipse(x - 0.7, -ry * 0.38, rx * 0.38, ry * 0.18, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Thorax with glossy chitin.
    ctx.fillStyle = "rgba(92, 42, 10, 0.5)";
    ctx.beginPath();
    ctx.ellipse(4.5, 0.4, 3.4, 2.75, 0, 0, Math.PI * 2);
    ctx.fill();
    const thorax = ctx.createRadialGradient(3.4, -1.2, 0.3, 4.4, 0.2, 4.4);
    thorax.addColorStop(0, "#ffe2a0");
    thorax.addColorStop(0.4, "#e0a040");
    thorax.addColorStop(0.78, "#b56c1e");
    thorax.addColorStop(1, "#6e3810");
    ctx.fillStyle = thorax;
    ctx.beginPath();
    ctx.ellipse(4.3, 0, 3.35, 2.75, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 244, 210, 0.34)";
    ctx.beginPath();
    ctx.ellipse(3.5, -0.9, 1.4, 0.7, -0.3, 0, Math.PI * 2);
    ctx.fill();

    // Glossy reddish-amber head and mandibles.
    ctx.fillStyle = "rgba(90, 32, 8, 0.5)";
    ctx.beginPath();
    ctx.ellipse(9.4, 0.35, 3.2, 2.5, 0.08, 0, Math.PI * 2);
    ctx.fill();
    const head = ctx.createRadialGradient(8.3, -1.05, 0.25, 9.2, 0.15, 3.6);
    head.addColorStop(0, "rgba(255, 214, 150, 0.98)");
    head.addColorStop(0.4, "rgba(214, 112, 42, 0.96)");
    head.addColorStop(0.78, "rgba(156, 62, 18, 0.96)");
    head.addColorStop(1, "rgba(92, 32, 10, 0.96)");
    ctx.fillStyle = head;
    ctx.beginPath();
    ctx.ellipse(9.2, 0, 3.2, 2.5, 0.08, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 236, 190, 0.42)";
    ctx.beginPath();
    ctx.ellipse(8.5, -0.85, 1.35, 0.68, -0.35, 0, Math.PI * 2);
    ctx.fill();

    const mandible = ctx.createLinearGradient(11.4, -1.4, 14.2, 1.4);
    mandible.addColorStop(0, "#c45a22");
    mandible.addColorStop(1, "#5a220c");
    ctx.strokeStyle = mandible;
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(11.6, -0.7);
    ctx.quadraticCurveTo(13.5, -1.6, 14.0, -0.32);
    ctx.moveTo(11.6, 0.7);
    ctx.quadraticCurveTo(13.5, 1.6, 14.0, 0.32);
    ctx.stroke();

    ctx.fillStyle = "#2a1206";
    ctx.beginPath();
    ctx.ellipse(10.15, -1.18, 0.46, 0.34, 0, 0, Math.PI * 2);
    ctx.ellipse(10.15, 1.18, 0.46, 0.34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 220, 150, 0.45)";
    ctx.beginPath();
    ctx.arc(10.02, -1.28, 0.14, 0, Math.PI * 2);
    ctx.arc(10.02, 1.08, 0.14, 0, Math.PI * 2);
    ctx.fill();

    const waveA = Math.sin(time * 9.4 + phase * 10);
    const waveB = Math.sin(time * 8.7 + phase * 10 + 1.1);
    ctx.strokeStyle = "rgba(90, 42, 10, 0.45)";
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(10.6, -1.2);
    ctx.quadraticCurveTo(13.3, -3.3 + waveA * 1.1, 16.8, -4.7 + waveA * 1.8);
    ctx.moveTo(10.6, 1.4);
    ctx.quadraticCurveTo(13.3, 3.5 + waveB * 1.1, 16.8, 4.9 + waveB * 1.8);
    ctx.stroke();
    const antenna = ctx.createLinearGradient(10.6, -1.3, 16.8, -4.6);
    antenna.addColorStop(0, "#f0c56a");
    antenna.addColorStop(1, "#a8641c");
    ctx.strokeStyle = antenna;
    ctx.lineWidth = 0.58;
    ctx.beginPath();
    ctx.moveTo(10.6, -1.3);
    ctx.quadraticCurveTo(13.2, -3.4 + waveA * 1.1, 16.6, -4.6 + waveA * 1.8);
    ctx.moveTo(10.6, 1.3);
    ctx.quadraticCurveTo(13.2, 3.4 + waveB * 1.1, 16.6, 4.6 + waveB * 1.8);
    ctx.stroke();
    ctx.fillStyle = "#f0d090";
    ctx.beginPath();
    ctx.arc(16.6, -4.6 + waveA * 1.8, 0.4, 0, Math.PI * 2);
    ctx.arc(16.6, 4.6 + waveB * 1.8, 0.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function bakeSpriteSet(soft) {
    const frames = [];
    for (let i = 0; i < SPRITE_FRAMES; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = SPRITE_W * 2;
      canvas.height = SPRITE_H * 2;
      const ctx = canvas.getContext("2d");
      ctx.scale(2, 2);
      if (soft) ctx.filter = "blur(0.7px)";
      const gait = (i / SPRITE_FRAMES) * Math.PI * 2;
      drawTermiteBody(ctx, gait, i / 6, 0.2);
      frames.push(canvas);
    }
    return frames;
  }

  function drawTermite(ctx, termite, time) {
    const pose = poseOnPath(termite, time);
    const gait = time * termite.gait + termite.phase * 8;
    const set = termite.layer === "back" ? softSprites : sharpSprites;
    const frame = set[Math.abs(Math.floor((gait / (Math.PI * 2)) * SPRITE_FRAMES)) % SPRITE_FRAMES];
    const depthScale = termite.layer === "front" ? 1.04 : termite.layer === "back" ? 0.96 : 1;
    ctx.save();
    ctx.translate(pose.x, pose.y);
    ctx.rotate(pose.angle);
    ctx.scale(termite.scale * depthScale, termite.scale * depthScale);
    ctx.globalAlpha = termite.alpha;
    ctx.drawImage(frame, -40, -38, SPRITE_W, SPRITE_H);
    ctx.restore();
  }

  let backCtx = null;
  let frontCtx = null;
  let termites = [];

  function paint(now) {
    if (!state.running) return;
    const time = (now - state.startedAt) / 1000;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (backCtx) {
      backCtx.clearRect(0, 0, w, h);
      termites.forEach(function (termite) {
        if (termite.layer === "back") drawTermite(backCtx, termite, time);
      });
      termites.forEach(function (termite) {
        if (termite.layer === "mid") drawTermite(backCtx, termite, time);
      });
    }
    if (frontCtx) {
      frontCtx.clearRect(0, 0, w, h);
      termites.forEach(function (termite) {
        if (termite.layer === "front") drawTermite(frontCtx, termite, time);
      });
    }
    state.frames += 1;
    state.raf = window.requestAnimationFrame(paint);
  }

  function stopAnimation() {
    state.running = false;
    if (state.raf) {
      window.cancelAnimationFrame(state.raf);
      state.raf = 0;
    }
  }

  function finishDismiss() {
    stopAnimation();
    splash.hidden = true;
    splash.setAttribute("aria-hidden", "true");
    document.body.classList.remove("p2-splash-open");
    state.dismissed = true;
    window.removeEventListener("resize", onResize);
    splash.removeEventListener("pointerdown", skip);
    splash.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("keydown", onKey);
  }

  function dismiss() {
    if (state.dismissed || splash.classList.contains("is-leaving")) return;
    if (state.holdTimer) {
      window.clearTimeout(state.holdTimer);
      state.holdTimer = 0;
    }
    splash.classList.add("is-leaving");
    splash.setAttribute("aria-busy", "false");
    state.fadeTimer = window.setTimeout(finishDismiss, FADE_MS);
  }

  function skip(event) {
    if (event) event.preventDefault();
    dismiss();
  }

  function onKey(event) {
    if (event.key === "Escape" || event.key === "Enter" || event.key === " ") skip(event);
  }

  function onPointerMove(event) {
    if (reduceMotion || state.dismissed) return;
    const nx = (event.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
    const ny = (event.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    splash.style.setProperty("--px", nx.toFixed(3));
    splash.style.setProperty("--py", ny.toFixed(3));
  }

  function onResize() {
    if (!state.running) return;
    backCtx = resizeCanvas(back);
    frontCtx = resizeCanvas(front);
    termites = makeTermites(window.innerWidth, window.innerHeight);
  }

  splash.addEventListener("pointerdown", skip);
  splash.addEventListener("pointermove", onPointerMove);
  document.addEventListener("keydown", onKey);

  if (!reduceMotion && back && front) {
    backCtx = resizeCanvas(back);
    frontCtx = resizeCanvas(front);
    sharpSprites = bakeSpriteSet(false);
    softSprites = bakeSpriteSet(true);
    termites = makeTermites(window.innerWidth, window.innerHeight);
    state.running = true;
    state.startedAt = performance.now();
    window.addEventListener("resize", onResize);
    state.raf = window.requestAnimationFrame(paint);
  } else {
    splash.classList.add("is-reduced");
    if (back) back.hidden = true;
    if (front) front.hidden = true;
  }

  function armHold() {
    if (state.dismissed || state.holdArmed) return;
    state.holdArmed = true;
    state.holdTimer = window.setTimeout(dismiss, HOLD_MS);
  }

  if (document.readyState === "complete") armHold();
  else window.addEventListener("load", armHold, { once: true });
})();
