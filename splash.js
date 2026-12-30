(function () {
  const splash = document.getElementById("p2-splash");
  if (!splash) return;

  const HOLD_MS = 2300;
  const FADE_MS = 480;
  const back = document.getElementById("p2-splash-back");
  const front = document.getElementById("p2-splash-front");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const coarsePointer = window.matchMedia("(pointer: coarse)").matches;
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

  function canvasDpr() {
    return Math.min(window.devicePixelRatio || 1, 1.5);
  }

  function resizeCanvas(canvas) {
    if (!canvas) return null;
    const dpr = canvasDpr();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) {
      canvas.width = bw;
      canvas.height = bh;
    }
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";
    const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true }) || canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    return ctx;
  }

  function makeTermites(w, h) {
    const cx = w * 0.5;
    const cy = h * 0.42;
    return [
      { layer: "back", scale: 0.7, speed: 0.07, phase: 0.08, gait: 7.2, alpha: 0.56,
        path: [-0.12 * w, 0.18 * h, 0.28 * w, 0.08 * h, 0.62 * w, 0.34 * h, 1.12 * w, 0.22 * h] },
      { layer: "back", scale: 0.62, speed: 0.062, phase: 0.42, gait: 6.7, alpha: 0.5,
        path: [1.1 * w, 0.58 * h, 0.72 * w, 0.46 * h, 0.38 * w, 0.62 * h, -0.1 * w, 0.5 * h] },
      { layer: "back", scale: 0.66, speed: 0.068, phase: 0.71, gait: 7.0, alpha: 0.52,
        path: [0.18 * w, 1.08 * h, 0.34 * w, 0.7 * h, 0.58 * w, 0.48 * h, 0.86 * w, -0.08 * h] },

      { layer: "mid", scale: 1.12, speed: 0.088, phase: 0.04, gait: 8.0, alpha: 0.96,
        path: [-0.1 * w, 0.12 * h, 0.18 * w, 0.06 * h, 0.42 * w, 0.1 * h, 1.1 * w, 0.08 * h] },
      { layer: "mid", scale: 1.0, speed: 0.082, phase: 0.33, gait: 7.6, alpha: 0.94,
        path: [1.1 * w, 0.28 * h, 0.92 * w, 0.46 * h, 0.9 * w, 0.7 * h, 1.08 * w, 0.92 * h] },
      { layer: "mid", scale: 0.98, speed: 0.08, phase: 0.61, gait: 7.8, alpha: 0.93,
        path: [-0.08 * w, 0.78 * h, 0.08 * w, 0.56 * h, 0.1 * w, 0.32 * h, -0.06 * w, 0.1 * h] },

      { layer: "front", scale: 1.7, speed: 0.068, phase: 0.12, gait: 6.5, alpha: 0.94,
        path: [-0.16 * w, 0.9 * h, 0.08 * w, 0.78 * h, 0.18 * w, 0.62 * h, 0.02 * w, 0.42 * h] },
      { layer: "front", scale: 1.6, speed: 0.064, phase: 0.58, gait: 6.3, alpha: 0.92,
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

    ctx.strokeStyle = "#c98432";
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
  }

  const SPRITE_FRAMES = 8;
  const SPRITE_W = 112;
  const SPRITE_H = 76;
  const SPRITE_SCALE = 1.5;
  let sharpSprites = null;
  let softSprites = null;

  function drawTermiteBody(ctx, gait) {
    ctx.save();
    ctx.translate(40, 38);

    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "rgba(3, 10, 6, 0.72)";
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

    for (let i = 0; i < 7; i++) {
      const t = i / 6;
      const x = -12.2 + i * 1.9;
      const rx = 2.7 - t * 0.16;
      const ry = 3.75 - t * 0.52;
      ctx.fillStyle = "rgba(92, 42, 10, 0.55)";
      ctx.beginPath();
      ctx.ellipse(x + 0.35, 0.45, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = i % 2 ? "#e0a84a" : "#d09234";
      ctx.beginPath();
      ctx.ellipse(x, Math.sin(gait * 0.5 + i) * 0.12, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = "rgba(255, 226, 160, 0.38)";
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.ellipse(x - 0.15, -ry * 0.28, rx * 0.72, ry * 0.28, 0, Math.PI, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = "rgba(255, 244, 210, 0.28)";
      ctx.beginPath();
      ctx.ellipse(x - 0.7, -ry * 0.38, rx * 0.38, ry * 0.18, -0.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = "rgba(92, 42, 10, 0.5)";
    ctx.beginPath();
    ctx.ellipse(4.5, 0.4, 3.4, 2.75, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#e0a040";
    ctx.beginPath();
    ctx.ellipse(4.3, 0, 3.35, 2.75, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255, 244, 210, 0.34)";
    ctx.beginPath();
    ctx.ellipse(3.5, -0.9, 1.4, 0.7, -0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(90, 32, 8, 0.5)";
    ctx.beginPath();
    ctx.ellipse(9.4, 0.35, 3.2, 2.5, 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#d6702a";
    ctx.beginPath();
    ctx.ellipse(9.2, 0, 3.2, 2.5, 0.08, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(255, 236, 190, 0.42)";
    ctx.beginPath();
    ctx.ellipse(8.5, -0.85, 1.35, 0.68, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#8a3a14";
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

    ctx.strokeStyle = "#c98432";
    ctx.lineWidth = 0.58;
    ctx.beginPath();
    ctx.moveTo(10.6, -1.3);
    ctx.quadraticCurveTo(13.2, -3.4, 16.6, -4.6);
    ctx.moveTo(10.6, 1.3);
    ctx.quadraticCurveTo(13.2, 3.4, 16.6, 4.6);
    ctx.stroke();
    ctx.fillStyle = "#f0d090";
    ctx.beginPath();
    ctx.arc(16.6, -4.6, 0.4, 0, Math.PI * 2);
    ctx.arc(16.6, 4.6, 0.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function bakeSpriteSet(soft) {
    const frames = [];
    for (let i = 0; i < SPRITE_FRAMES; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(SPRITE_W * SPRITE_SCALE);
      canvas.height = Math.round(SPRITE_H * SPRITE_SCALE);
      const ctx = canvas.getContext("2d");
      ctx.scale(SPRITE_SCALE, SPRITE_SCALE);
      const gait = (i / SPRITE_FRAMES) * Math.PI * 2;
      drawTermiteBody(ctx, gait);
      if (soft) {
        const blur = document.createElement("canvas");
        blur.width = Math.max(1, Math.round(canvas.width * 0.55));
        blur.height = Math.max(1, Math.round(canvas.height * 0.55));
        const bctx = blur.getContext("2d");
        bctx.drawImage(canvas, 0, 0, blur.width, blur.height);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(blur, 0, 0, canvas.width, canvas.height);
      }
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
      for (let i = 0; i < termites.length; i++) {
        if (termites[i].layer !== "front") drawTermite(backCtx, termites[i], time);
      }
    }
    if (frontCtx) {
      frontCtx.clearRect(0, 0, w, h);
      for (let i = 0; i < termites.length; i++) {
        if (termites[i].layer === "front") drawTermite(frontCtx, termites[i], time);
      }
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
    document.removeEventListener("visibilitychange", onVisibility);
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
    if (reduceMotion || coarsePointer || state.dismissed) return;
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

  function onVisibility() {
    if (state.dismissed || reduceMotion) return;
    if (document.hidden) {
      stopAnimation();
    } else if (!splash.classList.contains("is-leaving")) {
      state.running = true;
      state.raf = window.requestAnimationFrame(paint);
    }
  }

  splash.addEventListener("pointerdown", skip);
  if (!coarsePointer) splash.addEventListener("pointermove", onPointerMove);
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
    document.addEventListener("visibilitychange", onVisibility);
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
