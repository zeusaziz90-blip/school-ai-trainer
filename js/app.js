/* Teach a computer to recognize your school — client-side image classifier (TensorFlow.js + MobileNet features). */
(function () {
  "use strict";

  const MIN_IMAGES = 3;        // minimum images per class before training is allowed
  const RECOMMENDED = 8;       // guided-mode suggestion
  const EMBED_NODE = "module_apply_default/MobilenetV2/Logits/AvgPool";
  const MODEL_URL = "vendor/mobilenet/model.json";

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  const state = {
    lang: params.get("lang") === "en" ? "en" : "ar",
    mode: params.get("mode") === "clean" ? "clean" : "guided",
    classes: [],
    nextId: 1,
    mobilenet: null,
    mobilenetPromise: null,
    head: null,
    trainedClassIds: null,
    trainedSignature: null,
    history: [],
    epochsTotal: 0,
    training: false,
    trained: false,
    finalAcc: null,
    finalLoss: null,
    statusKey: null,       // {key, vars} so status re-renders on language change
    testStatusKey: null,
    prediction: null,      // {probs: number[], classIds: number[], previewUrl}
    tested: false,
    badFile: false,
  };

  const t = (key, vars) => {
    let s = window.I18N[state.lang][key];
    if (typeof s !== "string") return s;
    if (vars) for (const k of Object.keys(vars)) s = s.split("{" + k + "}").join(String(vars[k]));
    return s;
  };
  const guided = () => state.mode === "guided";
  const fmtPct = (x) => (state.lang === "ar" ? "" : "") + (Math.round(x * 1000) / 10).toFixed(1) + "%";
  const fmtNum = (x) => (Math.round(x * 1000) / 1000).toFixed(3);
  const className = (c) => (c.custom !== null ? c.custom : t("defaultClasses")[c.defIdx] ?? c.custom ?? "");
  const signature = () => state.classes.map((c) => c.id + ":" + c.images.length).join("|");

  // ---------- classes ----------
  function addClass(defIdx, custom) {
    state.classes.push({ id: state.nextId++, defIdx: defIdx ?? null, custom: custom ?? null, images: [] });
  }
  function initClasses() {
    for (let i = 0; i < 5; i++) addClass(i, null);
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type)) return reject(new Error("not image"));
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ url, img });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("decode")); };
      img.src = url;
    });
  }

  async function addFiles(cls, fileList) {
    const files = Array.from(fileList || []);
    let added = 0;
    for (const f of files) {
      try {
        const { url, img } = await loadImageFile(f);
        cls.images.push({ url, img });
        added++;
      } catch (e) { state.badFile = true; }
    }
    if (added) dataChanged();
    render();
  }

  function dataChanged() {
    state.prediction = null;
    state.tested = false;
  }

  function isStale() {
    return state.trained && state.trainedSignature !== signature();
  }

  // ---------- guardrails ----------
  function guardrail() {
    const withImages = state.classes.filter((c) => c.images.length > 0);
    if (state.classes.length < 2 || withImages.length < 2) return { ok: false, key: "guardNeedClasses" };
    const lacking = state.classes.filter((c) => c.images.length < MIN_IMAGES);
    if (lacking.length) return { ok: false, key: "guardNeedImages", lacking };
    return { ok: true, key: "guardOk" };
  }

  // ---------- model ----------
  async function ensureMobilenet() {
    if (state.mobilenet) return state.mobilenet;
    if (!state.mobilenetPromise) {
      state.mobilenetPromise = tf.loadGraphModel(MODEL_URL).then((m) => { state.mobilenet = m; return m; });
    }
    return state.mobilenetPromise;
  }

  function embed(imgEl) {
    return tf.tidy(() => {
      const px = tf.browser.fromPixels(imgEl).toFloat();
      const resized = tf.image.resizeBilinear(px, [224, 224], true);
      const norm = resized.div(255); // MobileNet v2 input range [0, 1]
      const input = norm.expandDims(0);
      const e = state.mobilenet.execute(input, EMBED_NODE);
      return e.squeeze([1, 2]).clone();
    });
  }

  async function train() {
    const g = guardrail();
    if (!g.ok || state.training) return;
    state.training = true;
    state.history = [];
    state.prediction = null;
    state.tested = false;
    const epochs = Math.max(5, Math.min(100, parseInt($("epochsInput").value, 10) || 20));
    $("epochsInput").value = epochs;
    state.epochsTotal = epochs;
    render();
    try {
      if (!state.mobilenet) { setStatus("loadingModel"); render(); await ensureMobilenet(); }
      const used = state.classes.slice();
      const total = used.reduce((s, c) => s + c.images.length, 0);
      const feats = [];
      const labels = [];
      let done = 0;
      for (let ci = 0; ci < used.length; ci++) {
        for (const im of used[ci].images) {
          const e = embed(im.img);
          feats.push(e);
          labels.push(ci);
          done++;
          setStatus("extracting", { done, total });
          setProgress(0.3 * done / total);
          render();
          await tf.nextFrame();
        }
      }
      const xs = tf.concat(feats, 0);
      feats.forEach((f) => f.dispose());
      const ys = tf.oneHot(tf.tensor1d(labels, "int32"), used.length);
      if (state.head) state.head.dispose();
      const head = tf.sequential();
      head.add(tf.layers.dense({ units: 100, activation: "relu", inputShape: [xs.shape[1]] }));
      head.add(tf.layers.dense({ units: used.length, activation: "softmax" }));
      head.compile({ optimizer: tf.train.adam(0.001), loss: "categoricalCrossentropy", metrics: ["accuracy"] });
      state.head = head;
      $("chartWrap").hidden = false;
      await head.fit(xs, ys, {
        epochs,
        batchSize: Math.min(16, Math.max(2, Math.floor(total / 2))),
        shuffle: true,
        callbacks: {
          onEpochEnd: async (epoch, logs) => {
            const acc = logs.acc !== undefined ? logs.acc : logs.accuracy;
            state.history.push({ loss: logs.loss, acc });
            state.finalAcc = acc; state.finalLoss = logs.loss;
            setStatus("epochStatus", { e: epoch + 1, total: epochs, loss: fmtNum(logs.loss), acc: fmtPct(acc) });
            setProgress(0.3 + 0.7 * (epoch + 1) / epochs);
            render();
            await tf.nextFrame();
          },
        },
      });
      xs.dispose(); ys.dispose();
      state.trained = true;
      state.trainedClassIds = used.map((c) => c.id);
      state.trainedSignature = signature();
      setStatus(guided() ? "trainDone" : "trainDoneClean", { acc: fmtPct(state.finalAcc) });
      setProgress(1);
    } catch (err) {
      console.error(err);
      setStatus("modelLoadError");
    } finally {
      state.training = false;
      render();
    }
  }

  async function classify(imgEl, previewUrl) {
    if (!state.trained) { state.testStatusKey = { key: "testNeedTrain" }; render(); return; }
    if (isStale()) { state.testStatusKey = { key: "testStale" }; render(); return; }
    state.testStatusKey = { key: "classifying" };
    render();
    await tf.nextFrame();
    const e = embed(imgEl);
    const out = state.head.predict(e);
    const probs = Array.from(await out.data());
    e.dispose(); out.dispose();
    state.prediction = { probs, classIds: state.trainedClassIds.slice(), previewUrl };
    state.tested = true;
    const best = probs.indexOf(Math.max(...probs));
    const cls = state.classes.find((c) => c.id === state.trainedClassIds[best]);
    state.testStatusKey = { key: "predictionTop", vars: { name: cls ? className(cls) : "?", p: fmtPct(probs[best]) } };
    render();
  }

  async function classifyFile(file) {
    try {
      const { url, img } = await loadImageFile(file);
      await classify(img, url);
    } catch (e) { state.badFile = true; render(); }
  }

  // ---------- webcam: consent is required every time ----------
  let camStream = null;
  let camTarget = null; // class object or "test"
  let camPhase = "closed"; // closed, consent, starting, active, fallback
  let camSession = 0;
  let camErrorKey = null;
  let camReturnFocus = null;
  let uploadNoticeVisible = false;

  function stopStream(stream) {
    if (stream) stream.getTracks().forEach((tr) => tr.stop());
  }

  function renderCamera() {
    const open = camPhase !== "closed";
    $("camModal").hidden = !open;
    const running = camPhase === "starting" || camPhase === "active";
    $("camTitle").textContent = t(camPhase === "consent" ? "camConsentTitle" : "camTitle");
    $("camPrivacy").textContent = t("camPrivacy");
    $("camHint").textContent = t("camHint");
    $("camHint").hidden = camPhase === "fallback";
    $("camAllow").textContent = t("camAllow");
    $("camDecline").textContent = t("camDecline");
    $("camOff").textContent = t("camOff");
    $("camStatus").textContent = running ? t(camPhase === "active" ? "camOn" : "camStarting") : "";
    $("camCapture").textContent = t("camCapture");
    $("camClose").textContent = t("camOff");
    $("camUpload").textContent = t("camUpload");
    $("camFallbackClose").textContent = t("camClose");
    $("camConsent").hidden = camPhase !== "consent";
    $("camActiveBar").hidden = !running;
    $("camActiveActions").hidden = !running;
    $("camVideo").hidden = !running;
    $("camCapture").disabled = camPhase !== "active";
    $("camFallbackActions").hidden = camPhase !== "fallback";
    $("camError").textContent = camErrorKey ? t(camErrorKey) : "";
    $("uploadNotice").textContent = uploadNoticeVisible ? t("camUseUpload") : "";
    $("uploadNotice").hidden = !uploadNoticeVisible;
  }

  function openCamera(target) {
    if (camPhase !== "closed") return;
    camTarget = target;
    camReturnFocus = document.activeElement;
    camSession++;
    camPhase = "consent";
    camErrorKey = null;
    uploadNoticeVisible = false;
    renderCamera();
    $("camTitle").focus();
  }

  function releaseCamera() {
    camSession++;
    stopStream(camStream);
    camStream = null;
    const v = $("camVideo");
    stopStream(v.srcObject);
    v.pause();
    v.srcObject = null;
  }

  async function startCamera() {
    if (camPhase !== "consent") return; // only the consent button can start here
    const session = ++camSession;
    camPhase = "starting";
    camErrorKey = null;
    renderCamera();
    $("camOff").focus();
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
        const err = new Error("camera unavailable");
        err.name = "NotFoundError";
        throw err;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      // The user may have cancelled while the browser permission prompt was open.
      if (session !== camSession || camPhase !== "starting") {
        stopStream(stream);
        return;
      }
      camStream = stream;
      camPhase = "active";
      stream.getTracks().forEach((tr) => {
        tr.addEventListener("ended", () => {
          if (camStream === stream) showCameraFallback("camMissing");
        });
      });
      renderCamera();
      $("camVideo").srcObject = stream;
      await $("camVideo").play().catch(() => {});
      if (session === camSession && camPhase === "active") $("camCapture").focus();
    } catch (e) {
      if (session !== camSession) return;
      const name = e && e.name;
      const key = (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError")
        ? "camDenied"
        : (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError")
          ? "camMissing" : "camError";
      showCameraFallback(key);
    }
  }

  function showCameraFallback(key) {
    releaseCamera();
    camPhase = "fallback";
    camErrorKey = key;
    renderCamera();
    $("camUpload").focus();
  }

  function closeCamera() {
    const wasOpen = camPhase !== "closed";
    releaseCamera();
    camPhase = "closed";
    camErrorKey = null;
    renderCamera();
    if (wasOpen) {
      let target = camReturnFocus;
      if (target && !target.isConnected && camTarget && camTarget !== "test") {
        const card = Array.from(document.querySelectorAll(".class-card")).find((el) => String(el.dataset.classId) === String(camTarget.id));
        target = card ? card.querySelector('[data-act="cam"]') : null;
      }
      if (target && target.isConnected) target.focus({ preventScroll: true });
    }
  }

  function chooseCameraUpload() {
    if (camPhase !== "consent" && camPhase !== "fallback") return;
    const target = camTarget;
    closeCamera();
    uploadNoticeVisible = true;
    renderCamera();
    const input = $("camFallbackFile");
    input.value = "";
    input.multiple = target !== "test";
    input.onchange = () => {
      const files = Array.from(input.files || []);
      input.value = "";
      if (!files.length) return;
      if (target === "test") classifyFile(files[0]);
      else if (target) addFiles(target, files);
    };
    // Called directly from the button click so mobile browsers allow the picker.
    input.click();
  }

  function capture() {
    const v = $("camVideo");
    if (!camStream || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0);
    const target = camTarget;
    closeCamera();
    c.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], "capture.jpg", { type: "image/jpeg" });
      if (target === "test") await classifyFile(file);
      else if (target) await addFiles(target, [file]);
    }, "image/jpeg", 0.92);
  }

  // ---------- status / progress ----------
  function setStatus(key, vars) { state.statusKey = { key, vars }; }
  function setProgress(frac) {
    const pct = Math.round(Math.max(0, Math.min(1, frac)) * 100);
    $("progressFill").style.width = pct + "%";
    $("progressBar").setAttribute("aria-valuenow", String(pct));
  }

  // ---------- tooltips (guided only) ----------
  function tipBtn(term) {
    if (!guided()) return "";
    const label = t("tipButton", { term: t("terms")[term] });
    return '<button type="button" class="tip-btn" data-tip="' + term + '" aria-label="' + escapeAttr(label) + '">?</button>';
  }
  function escapeAttr(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
  function escapeHtml(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  let tipOwner = null;
  let tipOpenedAt = 0;
  function showTip(btn) {
    const tip = $("tooltip");
    if (tipOwner !== btn || tip.hidden) tipOpenedAt = Date.now();
    tip.textContent = t("tips")[btn.dataset.tip];
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    const top = r.bottom + window.scrollY + 6;
    tip.style.top = top + "px";
    tip.style.left = "0px";
    const w = tip.offsetWidth;
    let left = r.left + window.scrollX + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, window.scrollX + document.documentElement.clientWidth - w - 8));
    tip.style.left = left + "px";
    tipOwner = btn;
  }
  function hideTip() { $("tooltip").hidden = true; tipOwner = null; }

  // ---------- chart ----------
  function drawChart() {
    const canvas = $("chart");
    const cssW = canvas.clientWidth || 640;
    const cssH = Math.round(cssW * (cssW < 480 ? 0.62 : 0.4));
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
    canvas.style.height = cssH + "px";
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const rtl = state.lang === "ar";
    const padL = 44, padR = 44, padT = 14, padB = 34;
    const W = cssW - padL - padR, H = cssH - padT - padB;
    const n = Math.max(state.epochsTotal, 2);
    const maxLoss = Math.max(1, ...state.history.map((h) => h.loss)) ;
    const xAt = (i) => { const f = i / (n - 1); return padL + (rtl ? (1 - f) * W : f * W); };
    const yLoss = (v) => padT + (1 - v / maxLoss) * H;
    const yAcc = (v) => padT + (1 - v) * H;
    ctx.strokeStyle = "#d9e0e7"; ctx.lineWidth = 1;
    ctx.fillStyle = "#5b6675"; ctx.font = "12px 'Noto Sans Arabic', Tahoma, sans-serif";
    for (let k = 0; k <= 4; k++) {
      const y = padT + (k / 4) * H;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + W, y); ctx.stroke();
      const lossV = maxLoss * (1 - k / 4), accV = 1 - k / 4;
      ctx.textAlign = rtl ? "left" : "right";
      ctx.fillStyle = "#1f5fbf";
      ctx.fillText(lossV.toFixed(1), rtl ? padL + W + 6 : padL - 6, y + 4);
      ctx.textAlign = rtl ? "right" : "left";
      ctx.fillStyle = "#0b6b43";
      ctx.fillText(Math.round(accV * 100) + "%", rtl ? padL - 6 : padL + W + 6, y + 4);
    }
    ctx.fillStyle = "#5b6675"; ctx.textAlign = "center";
    const ticks = Math.min(n - 1, 5);
    for (let k = 0; k <= ticks; k++) {
      const ep = Math.round(((n - 1) * k) / ticks);
      ctx.fillText(String(ep + (n > 1 ? 0 : 0)), xAt(ep), padT + H + 16);
    }
    ctx.fillText(t("axisEpoch"), padL + W / 2, padT + H + 31);
    const line = (getter, yfn, color) => {
      if (!state.history.length) return;
      ctx.strokeStyle = color; ctx.lineWidth = 2.5; ctx.beginPath();
      state.history.forEach((h, i) => { const x = xAt(i), y = yfn(getter(h)); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
      ctx.stroke();
      state.history.forEach((h, i) => { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(xAt(i), yfn(getter(h)), 2.5, 0, Math.PI * 2); ctx.fill(); });
    };
    line((h) => h.loss, yLoss, "#1f5fbf");
    line((h) => h.acc, yAcc, "#0b6b43");
    canvas.setAttribute("aria-label", t("chartTitle"));
  }

  // ---------- render ----------
  function currentStep() {
    if (state.tested) return 4;
    if (state.trained && !isStale()) return 4;
    if (guardrail().ok) return 3;
    if (state.classes.some((c) => c.images.length > 0)) return 2;
    return 1;
  }

  function renderSteps() {
    const panel = $("stepsPanel");
    if (!guided()) { panel.hidden = true; panel.innerHTML = ""; return; }
    panel.hidden = false;
    const cur = currentStep();
    let html = '<h2 id="stepsTitle">' + escapeHtml(t("stepsTitle")) + "</h2><ol>";
    for (let n = 1; n <= 4; n++) {
      const cls = n === cur ? " current" : n < cur ? " done" : "";
      const text = t("step" + n + "Text", { min: MIN_IMAGES });
      html += '<li class="step' + cls + '"' + (n === cur ? ' aria-current="step"' : "") + '><span class="badge">' + escapeHtml(t("stepLabel", { n })) + "</span>" +
        "<h3>" + escapeHtml(t("step" + n + "Title")) + "</h3><p>" + escapeHtml(text) + '</p><p class="why">' + escapeHtml(t("step" + n + "Why")) + "</p></li>";
    }
    panel.innerHTML = html + "</ol>";
  }

  function renderClasses() {
    const grid = $("classGrid");
    const active = document.activeElement;
    const focusId = active && active.dataset ? active.dataset.focus : null;
    grid.innerHTML = "";
    state.classes.forEach((c) => {
      const name = className(c);
      const card = document.createElement("div");
      card.className = "class-card";
      card.dataset.classId = c.id;
      card.innerHTML =
        '<div class="class-head">' +
          '<input type="text" value="' + escapeAttr(name) + '" aria-label="' + escapeAttr(t("renameLabel")) + '" data-focus="name-' + c.id + '" maxlength="60">' +
          tipBtn("class") +
          '<button type="button" class="icon-btn danger" data-act="del" aria-label="' + escapeAttr(t("deleteClass") + ": " + name) + '" title="' + escapeAttr(t("deleteClass")) + '">🗑</button>' +
        "</div>" +
        '<div class="class-meta"><span>' + escapeHtml(t("imageCount", { n: c.images.length })) + "</span>" + tipBtn("trainingData") + "</div>" +
        '<div class="class-actions">' +
          '<button type="button" class="btn primary small" data-act="cam" title="' + escapeAttr(t("cameraTip")) + '">' + escapeHtml(t("camera")) + "</button>" +
          '<label class="btn secondary small file-btn"><span>' + escapeHtml(t("uploadImages")) + '</span><input type="file" accept="image/*" multiple hidden data-act="files" aria-label="' + escapeAttr(t("uploadImages") + ": " + name) + '"></label>' +
        "</div>" +
        (guided() ? '<p class="drop-note">' + escapeHtml(t("dropHere")) + "</p>" : "") +
        '<div class="thumbs"></div>';
      const thumbs = card.querySelector(".thumbs");
      c.images.forEach((im, idx) => {
        const th = document.createElement("div");
        th.className = "thumb";
        const img = document.createElement("img");
        img.src = im.url; img.alt = t("thumbAlt", { name });
        const rm = document.createElement("button");
        rm.type = "button"; rm.textContent = "×"; rm.setAttribute("aria-label", t("removeImage"));
        rm.addEventListener("click", () => { URL.revokeObjectURL(im.url); c.images.splice(idx, 1); dataChanged(); render(); });
        th.append(img, rm);
        thumbs.appendChild(th);
      });
      const input = card.querySelector("input[type=text]");
      input.addEventListener("change", () => {
        const v = input.value.trim();
        if (!v) { input.value = className(c); return; }
        if (v !== className(c)) { c.custom = v; render(); }
      });
      card.querySelector('[data-act="del"]').addEventListener("click", () => {
        if (c.images.length && !confirm(t("confirmDeleteClass"))) return;
        c.images.forEach((im) => URL.revokeObjectURL(im.url));
        state.classes = state.classes.filter((x) => x.id !== c.id);
        dataChanged(); render();
      });
      card.querySelector('[data-act="files"]').addEventListener("change", (ev) => { addFiles(c, ev.target.files); ev.target.value = ""; });
      card.querySelector('[data-act="cam"]').addEventListener("click", () => openCamera(c));
      ["dragenter", "dragover"].forEach((evn) => card.addEventListener(evn, (ev) => { ev.preventDefault(); card.classList.add("dragover"); }));
      ["dragleave", "drop"].forEach((evn) => card.addEventListener(evn, (ev) => { ev.preventDefault(); card.classList.remove("dragover"); }));
      card.addEventListener("drop", (ev) => { if (ev.dataTransfer && ev.dataTransfer.files.length) addFiles(c, ev.dataTransfer.files); });
      grid.appendChild(card);
    });
    if (focusId) { const el = grid.querySelector('[data-focus="' + focusId + '"]'); if (el) el.focus(); }
  }

  function renderGuardrail() {
    const g = guardrail();
    const el = $("guardrail");
    if (state.badFile) { el.textContent = t("badFile"); el.className = "guardrail block"; return; }
    if (!g.ok && g.key === "guardNeedImages") {
      const list = g.lacking.map((c) => t("missingItem", { name: className(c), n: c.images.length, min: MIN_IMAGES })).join(t("listSep"));
      el.textContent = t("guardNeedImages", { min: MIN_IMAGES, list });
      el.className = "guardrail block";
    } else if (!g.ok) {
      el.textContent = t("guardNeedClasses"); el.className = "guardrail block";
    } else {
      const n = state.classes.reduce((s, c) => s + c.images.length, 0);
      el.textContent = t("guardOk", { c: state.classes.length, n }); el.className = "guardrail ok";
    }
  }

  function nudges() {
    const data = [], train = [], test = [];
    if (!guided()) return { data, train, test };
    const withImgs = state.classes.filter((c) => c.images.length > 0);
    for (const c of withImgs) {
      if (c.images.length < RECOMMENDED) data.push({ text: t("nudgeFew", { name: className(c), n: c.images.length, rec: RECOMMENDED }) });
    }
    if (withImgs.length >= 2) {
      const sorted = withImgs.slice().sort((a, b) => b.images.length - a.images.length);
      const big = sorted[0], small = sorted[sorted.length - 1];
      if (big.images.length >= 2 * small.images.length) data.push({ text: t("nudgeUnbalanced", { big: className(big), bn: big.images.length, small: className(small), sn: small.images.length }) });
    }
    if (withImgs.length) data.push({ text: t("nudgeVariety"), info: true });
    if (state.trained && isStale()) train.push({ text: t("nudgeStale") });
    else if (state.trained && !state.training && state.finalAcc !== null && state.finalAcc < 0.8) train.push({ text: t("nudgeLowTrainAcc", { acc: fmtPct(state.finalAcc) }) });
    if (!state.trained) test.push({ text: t("nudgeNoTrain"), info: true });
    if (state.prediction) {
      const top = Math.max(...state.prediction.probs);
      if (top < 0.7) test.push({ text: t("nudgeLowConf", { p: fmtPct(top) }) });
    }
    return { data, train, test };
  }
  function fillNudges(id, list) {
    const el = $(id);
    el.innerHTML = list.map((n) => '<div class="nudge' + (n.info ? " info" : "") + '">' + escapeHtml(n.text) + "</div>").join("");
  }

  function renderPrediction() {
    const box = $("testResult");
    if (!state.prediction) { box.hidden = true; return; }
    box.hidden = false;
    $("testPreview").src = state.prediction.previewUrl;
    $("testPreview").alt = t("testPreviewAlt");
    const p = state.prediction;
    const best = p.probs.indexOf(Math.max(...p.probs));
    $("bars").innerHTML = p.classIds.map((cid, i) => {
      const c = state.classes.find((x) => x.id === cid);
      const nm = c ? className(c) : "?";
      return '<div class="bar-row' + (i === best ? " top" : "") + '" data-class-id="' + cid + '"><div class="bar-head"><span class="nm">' + escapeHtml(nm) + '</span><span class="pct">' + fmtPct(p.probs[i]) + "</span></div>" +
        '<div class="bar" role="meter" aria-label="' + escapeAttr(t("confidenceLabel") + ": " + nm) + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(p.probs[i] * 100) + '"><div style="width:' + (p.probs[i] * 100).toFixed(1) + '%"></div></div></div>';
    }).join("");
  }

  function render() {
    const html = document.documentElement;
    html.lang = state.lang;
    html.dir = state.lang === "ar" ? "rtl" : "ltr";
    document.body.dataset.mode = state.mode;
    document.title = t("docTitle");
    $("appTitle").textContent = t("appTitle");
    $("appSubtitle").textContent = guided() ? t("subtitleGuided") : t("subtitleClean");
    $("modeSwitchLabel").innerHTML = escapeHtml(t("modeSwitchLabel")) + tipBtn("mode");
    $("modeGuided").textContent = t("modeGuided");
    $("modeClean").textContent = t("modeClean");
    $("modeGuided").setAttribute("aria-pressed", String(guided()));
    $("modeClean").setAttribute("aria-pressed", String(!guided()));
    $("langSwitchLabel").textContent = t("langSwitchLabel");
    $("langAr").setAttribute("aria-pressed", String(state.lang === "ar"));
    $("langEn").setAttribute("aria-pressed", String(state.lang === "en"));

    renderSteps();

    $("classesTitle").innerHTML = escapeHtml(guided() ? t("classesTitleGuided") : t("classesTitleClean"));
    $("addClassBtn").textContent = t("addClass");
    $("classesHint").textContent = t("classesHint");
    $("classesHint").hidden = !guided();
    renderClasses();

    $("trainTitle").innerHTML = escapeHtml(guided() ? t("trainTitleGuided") : t("trainTitleClean")) + tipBtn("epoch") + tipBtn("accuracy") + tipBtn("loss");
    $("trainHint").textContent = t("trainHint");
    $("trainHint").hidden = !guided();
    $("epochsLabel").innerHTML = escapeHtml(t("epochsLabel")) + tipBtn("epoch");
    const tb = $("trainBtn");
    tb.textContent = state.training ? t("trainingBtn") : state.trained ? t("retrainBtn") : t("trainBtn");
    tb.disabled = state.training || !guardrail().ok;
    renderGuardrail();

    const showProgress = state.training || state.trained || state.statusKey;
    $("progressWrap").hidden = !showProgress;
    if (state.statusKey) {
      const v = Object.assign({}, state.statusKey.vars || {});
      if (v.acc !== undefined && state.finalAcc !== null && /Done|epochStatus/.test(state.statusKey.key)) {
        if (state.statusKey.key !== "epochStatus") v.acc = fmtPct(state.finalAcc);
      }
      $("trainStatus").textContent = t(state.statusKey.key, state.statusKey.vars);
    }
    $("chartWrap").hidden = state.history.length === 0;
    $("chartTitle").innerHTML = escapeHtml(t("chartTitle")) + tipBtn("loss") + tipBtn("accuracy");
    $("chartLegend").innerHTML = '<span style="--c:#1f5fbf">' + escapeHtml(t("legendLoss")) + '</span><span style="--c:#0b6b43">' + escapeHtml(t("legendAcc")) + "</span>";
    if (state.history.length) {
      drawChart();
      $("finalMetrics").textContent = state.training ? "" : t("finalMetrics", { total: state.history.length, loss: fmtNum(state.finalLoss), acc: fmtPct(state.finalAcc) });
    }

    $("testTitle").innerHTML = escapeHtml(guided() ? t("testTitleGuided") : t("testTitleClean")) + tipBtn("confidence");
    $("testHint").textContent = t("testHint");
    $("testHint").hidden = !guided();
    $("testUploadText").textContent = t("testUpload");
    $("testCamBtn").textContent = t("camera");
    $("testCamBtn").title = t("cameraTip");
    $("testDrop").textContent = t("testDrop");
    const canTest = state.trained && !isStale();
    $("testFile").disabled = !canTest;
    $("testCamBtn").disabled = !canTest;
    $("testUploadLabel").style.opacity = canTest ? "" : ".55";
    if (!state.trained) $("testStatus").textContent = t("testNeedTrain");
    else if (isStale()) $("testStatus").textContent = t("testStale");
    else if (state.testStatusKey) $("testStatus").textContent = t(state.testStatusKey.key, state.testStatusKey.vars);
    else $("testStatus").textContent = "";
    renderPrediction();

    const nd = nudges();
    fillNudges("dataNudges", nd.data);
    fillNudges("trainNudges", nd.train);
    fillNudges("testNudges", nd.test);

    $("compTitle").textContent = t("compTitle");
    $("compList").innerHTML = [["comp1", "comp1Desc"], ["comp2", "comp2Desc"]].map(([c, d]) => "<li>" + escapeHtml(t(c)) + (guided() ? '<div class="small">' + escapeHtml(t(d)) + "</div>" : "") + "</li>").join("");
    $("compSource").textContent = t("compSource");
    $("privacyNote").textContent = t("privacyNote");
    renderCamera();
    hideTip();
  }

  function setMode(mode) {
    state.mode = mode === "clean" ? "clean" : "guided";
    updateUrl(); render();
  }
  function setLang(lang) {
    state.lang = lang === "en" ? "en" : "ar";
    // re-format status strings that embed numbers
    if (state.statusKey && state.statusKey.key !== "epochStatus" && state.finalAcc !== null && /^trainDone/.test(state.statusKey.key)) {
      state.statusKey = { key: guided() ? "trainDone" : "trainDoneClean", vars: { acc: fmtPct(state.finalAcc) } };
    }
    if (state.prediction && state.testStatusKey && state.testStatusKey.key === "predictionTop") {
      const p = state.prediction; const best = p.probs.indexOf(Math.max(...p.probs));
      const cls = state.classes.find((c) => c.id === p.classIds[best]);
      state.testStatusKey = { key: "predictionTop", vars: { name: cls ? className(cls) : "?", p: fmtPct(p.probs[best]) } };
    }
    updateUrl(); render();
  }
  function updateUrl() {
    const u = new URL(location.href);
    u.searchParams.set("mode", state.mode);
    u.searchParams.set("lang", state.lang);
    history.replaceState(null, "", u);
  }

  // ---------- events ----------
  $("modeGuided").addEventListener("click", () => setMode("guided"));
  $("modeClean").addEventListener("click", () => setMode("clean"));
  $("langAr").addEventListener("click", () => setLang("ar"));
  $("langEn").addEventListener("click", () => setLang("en"));
  $("addClassBtn").addEventListener("click", () => {
    addClass(null, t("newClassName", { n: state.classes.length + 1 }));
    dataChanged(); render();
  });
  $("trainBtn").addEventListener("click", train);
  $("testFile").addEventListener("change", (ev) => { if (ev.target.files[0]) classifyFile(ev.target.files[0]); ev.target.value = ""; });
  $("testCamBtn").addEventListener("click", () => openCamera("test"));
  $("camCapture").addEventListener("click", capture);
  $("camClose").addEventListener("click", closeCamera);
  $("camOff").addEventListener("click", closeCamera);
  $("camFallbackClose").addEventListener("click", closeCamera);
  $("camAllow").addEventListener("click", startCamera);
  $("camDecline").addEventListener("click", chooseCameraUpload);
  $("camUpload").addEventListener("click", chooseCameraUpload);
  window.addEventListener("pagehide", closeCamera);
  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Tab" || camPhase === "closed") return;
    const items = Array.from($("camModal").querySelectorAll("button")).filter((el) => !el.disabled && el.getClientRects().length);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (ev.shiftKey && (document.activeElement === first || !$("camModal").contains(document.activeElement) || document.activeElement === $("camTitle"))) {
      ev.preventDefault(); last.focus();
    } else if (!ev.shiftKey && (document.activeElement === last || !$("camModal").contains(document.activeElement))) {
      ev.preventDefault(); first.focus();
    }
  });
  const td = $("testDrop");
  ["dragenter", "dragover"].forEach((evn) => td.addEventListener(evn, (ev) => { ev.preventDefault(); td.classList.add("dragover"); }));
  ["dragleave", "drop"].forEach((evn) => td.addEventListener(evn, (ev) => { ev.preventDefault(); td.classList.remove("dragover"); }));
  td.addEventListener("drop", (ev) => {
    if (!state.trained || isStale()) { render(); return; }
    const f = ev.dataTransfer && ev.dataTransfer.files[0];
    if (f) classifyFile(f);
  });
  document.addEventListener("dragover", (ev) => ev.preventDefault());
  document.addEventListener("drop", (ev) => ev.preventDefault());

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest && ev.target.closest(".tip-btn");
    if (btn && guided()) {
      if (tipOwner === btn && Date.now() - tipOpenedAt > 400) hideTip(); else showTip(btn);
      ev.stopPropagation(); return;
    }
    if (tipOwner) hideTip();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") { hideTip(); if (!$("camModal").hidden) closeCamera(); }
  });
  document.addEventListener("mouseover", (ev) => {
    const btn = ev.target.closest && ev.target.closest(".tip-btn");
    if (btn && guided()) showTip(btn);
  });
  document.addEventListener("mouseout", (ev) => {
    const btn = ev.target.closest && ev.target.closest(".tip-btn");
    if (btn && tipOwner === btn && document.activeElement !== btn) hideTip();
  });
  document.addEventListener("focusin", (ev) => {
    const btn = ev.target.closest && ev.target.closest(".tip-btn");
    if (btn && guided()) showTip(btn);
  });
  window.addEventListener("resize", () => { if (state.history.length) drawChart(); hideTip(); });

  // Debug/testing hook (read-only snapshot).
  window.__schoolTrainer = {
    state,
    snapshot: () => ({
      lang: state.lang, mode: state.mode, trained: state.trained, training: state.training,
      history: state.history.slice(), finalAcc: state.finalAcc, finalLoss: state.finalLoss,
      classes: state.classes.map((c) => ({ id: c.id, name: className(c), n: c.images.length })),
      prediction: state.prediction ? { probs: state.prediction.probs, names: state.prediction.classIds.map((id) => { const c = state.classes.find((x) => x.id === id); return c ? className(c) : null; }) } : null,
    }),
  };

  initClasses();
  render();
  // Warm up the feature extractor in the background so training starts faster.
  ensureMobilenet().catch((e) => { console.error(e); });
})();
