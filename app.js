/* ============================================================
   바이크 핏 코치 — 실내자전거 실시간 자세 코칭
   100% 브라우저 로컬 처리. 영상은 어디에도 전송·저장되지 않습니다.
   ============================================================ */

const MP_VERSION = "1.5.0";
const MP_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + MP_VERSION + "/vision_bundle.mjs";
const MP_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + MP_VERSION + "/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

const SETTINGS_KEY = "bikeFitCoach.settings.v1";
const BDC_WINDOW_MS = 3000;   /* 하사점 추적 창 */
const BDC_HOLD_MS = 8000;     /* 페달을 멈춰도 최근 BDC를 유지하는 시간 */
const BDC_MIN_RANGE = 12;     /* 이만큼 각도가 변해야 '페달링 중'으로 판단 */

/* ── DOM ─────────────────────────────────────────────────── */
function $(id) { return document.getElementById(id); }
const el = {
  status: $("statusText"),
  timerText: $("timerText"),
  video: $("video"),
  canvas: $("canvas"),
  stageEmpty: $("stageEmpty"),
  stageLoading: $("stageLoading"),
  loadingText: $("loadingText"),
  chipSide: $("chipSide"),
  chipFps: $("chipFps"),
  coach: $("coach"),
  coachText: $("coachText"),
  btnCamera: $("btnCamera"),
  btnFlip: $("btnFlip"),
  btnDemo: $("btnDemo"),
  btnSnap: $("btnSnap"),
  btnHelp: $("btnHelp"),
  segSide: $("segSide"),
  segMode: $("segMode"),
  modeHint: $("modeHint"),
  tgMirror: $("tgMirror"),
  tgVoice: $("tgVoice"),
  tgSkeleton: $("tgSkeleton"),
  btnTimer: $("btnTimer"),
  btnReset: $("btnReset"),
  btnFinish: $("btnFinish"),
  cardKnee: $("cardKnee"), valKnee: $("valKnee"), pillKnee: $("pillKnee"), markKnee: $("markKnee"),
  cardBack: $("cardBack"), valBack: $("valBack"), pillBack: $("pillBack"), markBack: $("markBack"), meterBack: $("meterBack"),
  cardElbow: $("cardElbow"), valElbow: $("valElbow"), pillElbow: $("pillElbow"), markElbow: $("markElbow"),
  cardCad: $("cardCad"), valCad: $("valCad"), pillCad: $("pillCad"), markCad: $("markCad"),
  summaryModal: $("summaryModal"),
  summaryGrid: $("summaryGrid"),
  summaryNote: $("summaryNote"),
  btnCloseSummary: $("btnCloseSummary"),
  btnSummaryRestart: $("btnSummaryRestart"),
  btnSummarySnap: $("btnSummarySnap"),
  helpModal: $("helpModal"),
  btnCloseHelp: $("btnCloseHelp")
};

const ctx = el.canvas.getContext("2d");
let W = 1280, H = 720;

/* ── 상수 ────────────────────────────────────────────────── */
const P = {
  nose: 0,
  lShoulder: 11, rShoulder: 12,
  lElbow: 13, rElbow: 14,
  lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24,
  lKnee: 25, rKnee: 26,
  lAnkle: 27, rAnkle: 28,
  lHeel: 29, rHeel: 30,
  lFoot: 31, rFoot: 32
};

/* [어깨, 팔꿈치, 손목, 엉덩이, 무릎, 발목] */
const SIDE_POINTS = {
  left: [P.lShoulder, P.lElbow, P.lWrist, P.lHip, P.lKnee, P.lAnkle],
  right: [P.rShoulder, P.rElbow, P.rWrist, P.rHip, P.rKnee, P.rAnkle]
};
const SIDE_FOOT = { left: [P.lHeel, P.lFoot], right: [P.rHeel, P.rFoot] };

const MODES = {
  endurance: { label: "엔듀런스", min: 40, max: 55, hint: "드롭 자세 · 상체 40–55°" },
  race: { label: "레이스", min: 30, max: 45, hint: "공격적 자세 · 상체 30–45°" },
  recovery: { label: "리커버리", min: 50, max: 65, hint: "편안한 자세 · 상체 50–65°" }
};

const BAND_KNEE = { min: 140, max: 150, soft: 7 };
const BAND_ELBOW = { min: 150, max: 170, soft: 8 };
const BAND_CAD = { min: 75, max: 95, soft: 15 };

const COLORS = {
  ok: "#b8ff3d",
  warn: "#ffc53d",
  bad: "#ff4e64",
  none: "#7c8798"
};

/* ── 설정 ────────────────────────────────────────────────── */
const settings = (function () {
  const base = { side: "auto", mode: "endurance", mirror: true, voice: true, skeleton: true };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved && typeof saved === "object") {
        if (saved.side === "left" || saved.side === "right" || saved.side === "auto") base.side = saved.side;
        if (saved.mode && MODES[saved.mode]) base.mode = saved.mode;
        if (typeof saved.mirror === "boolean") base.mirror = saved.mirror;
        if (typeof saved.voice === "boolean") base.voice = saved.voice;
        if (typeof saved.skeleton === "boolean") base.skeleton = saved.skeleton;
      }
    }
  } catch (e) { /* 저장된 설정 없음/깨짐 → 기본값 */ }
  return base;
})();

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      side: settings.side, mode: settings.mode,
      mirror: settings.mirror, voice: settings.voice, skeleton: settings.skeleton
    }));
  } catch (e) { /* 사파리 프라이빗 모드 등 */ }
}

/* ── 런타임 상태 ─────────────────────────────────────────── */
const state = {
  cameraOn: false,
  demo: false,
  facing: "environment",
  loading: false,
  activeSide: "left",
  tracked: false,
  fps: 0,
  frameCount: 0,
  fpsAt: 0
};

let poseLandmarker = null;
let poseLoading = null;
let rafId = 0;
let lastVideoTime = -1;
let lastDetectAt = 0;
let currentLms = null;
let currentLmsAt = 0;
let lastPoseAt = 0;
let lastMetrics = emptyMetrics();
let uiAt = 0;
let lastBdc = null;
let lastBdcAt = 0;

function emptyMetrics() {
  return { knee: null, back: null, elbow: null, cad: null, bdc: null,
           lKnee: "none", lBack: "none", lElbow: "none", lCad: "none", advice: null };
}

const smooth = { knee: null, back: null, elbow: null };
const kneeWin = [];
const cad = { state: 0, lastCross: 0, revs: [], rpm: null };
const cadWin = [];

const ses = {
  running: false, startedAt: 0, accum: 0,
  nBack: 0, sBack: 0, nElbow: 0, sElbow: 0,
  maxKnee: 0, revs: 0, cadN: 0, cadS: 0, cadAt: 0
};

const voice = { lastAt: 0, lastKey: "", pendingKey: "", pendingSince: 0, lastGoodAt: 0 };
let demoStartedTimer = false;

/* ============================================================
   유틸
   ============================================================ */
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function fmtDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  function pad(n) { return n < 10 ? "0" + n : "" + n; }
  return h > 0 ? h + ":" + pad(m) + ":" + pad(s) : pad(m) + ":" + pad(s);
}

function setStatus(text) { el.status.textContent = text; }
function showLoading(text) { if (text) el.loadingText.textContent = text; el.stageLoading.hidden = false; }
function hideLoading() { el.stageLoading.hidden = true; }
function setCoach(text, level) {
  el.coachText.textContent = text;
  el.coach.dataset.level = level || "none";
}

/* ============================================================
   기하
   ============================================================ */
function toPx(p) { return { x: p.x * W, y: p.y * H, v: (p.visibility == null ? 1 : p.visibility) }; }
function visOf(p) { return p.visibility == null ? 1 : p.visibility; }

function angleAt(a, b, c) {
  const v1x = a.x - b.x, v1y = a.y - b.y;
  const v2x = c.x - b.x, v2y = c.y - b.y;
  const n1 = Math.sqrt(v1x * v1x + v1y * v1y);
  const n2 = Math.sqrt(v2x * v2x + v2y * v2y);
  if (n1 < 1e-6 || n2 < 1e-6) return null;
  let cs = (v1x * v2x + v1y * v2y) / (n1 * n2);
  cs = clamp(cs, -1, 1);
  return Math.acos(cs) * 180 / Math.PI;
}

/* 수평선 대비 엉덩이→어깨 기울기 (0=수평, 90=수직) */
function torsoAngle(hip, shoulder) {
  const dx = Math.abs(shoulder.x - hip.x);
  const dy = Math.abs(shoulder.y - hip.y);
  if (dx < 1e-6 && dy < 1e-6) return null;
  return Math.atan2(dy, dx) * 180 / Math.PI;
}

function lerpAngle(prev, next) {
  if (prev == null || !isFinite(prev)) return next;
  return prev + (next - prev) * 0.45;
}

/* ============================================================
   모델 로딩
   ============================================================ */
function initPose() {
  if (poseLandmarker) return Promise.resolve(poseLandmarker);
  if (poseLoading) return poseLoading;
  poseLoading = (async function () {
    const mp = await import(MP_URL);
    const fileset = await mp.FilesetResolver.forVisionTasks(MP_WASM);
    const base = {
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.55,
      minTrackingConfidence: 0.5
    };
    function create(delegate) {
      return mp.PoseLandmarker.createFromOptions(fileset, Object.assign({}, base, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: delegate }
      }));
    }
    let lm = null;
    try {
      lm = await create("GPU");
    } catch (errGpu) {
      console.warn("[bike-fit] GPU delegate 실패 → CPU로 재시도", errGpu);
      lm = await create("CPU");
    }
    poseLandmarker = lm;
    return lm;
  })();
  poseLoading.then(null, function () { poseLoading = null; });
  return poseLoading;
}

/* ============================================================
   카메라
   ============================================================ */
async function openStream(facing) {
  const budget = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
  const attempts = [
    Object.assign({ facingMode: { exact: facing } }, budget),
    Object.assign({ facingMode: { ideal: facing } }, budget),
    budget
  ];
  let stream = null;
  let lastErr = null;
  for (let i = 0; i < attempts.length; i++) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: attempts[i], audio: false });
      break;
    } catch (err) {
      lastErr = err;
      if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) break;
    }
  }
  if (!stream) throw (lastErr || new Error("camera-unavailable"));
  el.video.srcObject = stream;
  try { await el.video.play(); } catch (e) { /* 자동재생 차단은 무시 */ }
  return stream;
}

function stopStream() {
  const cur = el.video.srcObject;
  if (cur && cur.getTracks) {
    cur.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { } });
  }
  el.video.srcObject = null;
}

function cameraErrorText(err) {
  const name = err && err.name ? err.name : "";
  const msg = err && err.message ? err.message : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "카메라 권한이 차단됐어요. 주소창의 자물쇠(ⓘ) → 카메라 → 허용으로 바꾼 뒤 다시 시도해 주세요.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "사용할 수 있는 카메라를 찾지 못했어요. 다른 브라우저(Chrome·Safari)에서 열어 보세요.";
  }
  if (name === "NotReadableError") {
    return "카메라가 다른 앱에서 쓰이고 있어요. 화상회의·카메라 앱을 닫고 다시 시도해 주세요.";
  }
  if (!window.isSecureContext) {
    return "카메라는 HTTPS 주소에서만 열립니다. https:// 주소로 접속해 주세요.";
  }
  if (/permissions policy|disallowed/i.test(msg)) {
    return "이 창에서는 카메라가 막혀 있어요. 새 탭에서 주소를 직접 열어 다시 시도해 주세요.";
  }
  return "카메라를 열지 못했어요. 권한을 확인한 뒤 다시 시도해 주세요.";
}

/* ============================================================
   시작 / 중지
   ============================================================ */
async function startCamera() {
  if (state.cameraOn) { stopCamera(); return; }
  if (state.loading) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setCoach("이 브라우저는 카메라를 지원하지 않아요. 데모 버튼으로 화면을 미리 볼 수 있어요.", "warn");
    return;
  }
  primeVoice();           /* iOS: 사용자 제스처 안에서 음성 잠금 해제 */
  if (state.demo) stopDemo();
  state.loading = true;
  el.btnCamera.disabled = true;
  el.stageEmpty.hidden = true;
  showLoading("카메라를 켜는 중…");
  setStatus("카메라 준비 중…");

  try {
    await openStream(state.facing);
  } catch (err) {
    console.error("[bike-fit] 카메라 실패", err);
    hideLoading();
    state.loading = false;
    el.btnCamera.disabled = false;
    el.stageEmpty.hidden = false;
    stopStream();
    setStatus("대기 중");
    setCoach(cameraErrorText(err), "bad");
    return;
  }

  state.cameraOn = true;
  el.canvas.width = el.video.videoWidth || 1280;
  el.canvas.height = el.video.videoHeight || 720;
  W = el.canvas.width; H = el.canvas.height;
  el.btnFlip.disabled = false;
  el.btnSnap.disabled = false;
  el.btnCamera.classList.add("is-stop");
  el.btnCamera.innerHTML = '<span aria-hidden="true">⏹</span> 카메라 중지';
  el.chipSide.textContent = "카메라 연결됨";

  try {
    setStatus("자세 모델 불러오는 중…");
    showLoading("AI 자세 모델을 불러오는 중… (첫 1회만, 10MB 내외)");
    await initPose();
    hideLoading();
    setStatus("측정 중 · 영상은 이 기기에서만 처리됩니다");
    setCoach("페달을 돌리기 시작하면 각도와 코칭이 나옵니다.", "none");
    requestWakeLock();
  } catch (err) {
    console.error("[bike-fit] 모델 로딩 실패", err);
    hideLoading();
    setStatus("모델 로딩 실패");
    setCoach("AI 모델을 불러오지 못했어요. 네트워크 확인 후 다시 시도하거나, 데모로 화면을 확인해 주세요.", "bad");
  } finally {
    state.loading = false;
    el.btnCamera.disabled = false;
  }
}

function stopCamera() {
  stopStream();
  state.cameraOn = false;
  state.tracked = false;
  currentLms = null;
  resetTracking();
  el.btnFlip.disabled = true;
  el.btnCamera.classList.remove("is-stop");
  el.btnCamera.innerHTML = '<span aria-hidden="true">📷</span> 카메라 시작';
  el.chipSide.textContent = "대기 중";
  el.chipFps.textContent = "–";
  setStatus("대기 중");
  setCoach("카메라를 시작하면 실시간 코칭이 나옵니다.", "none");
  renderMetrics(emptyMetrics(), performance.now(), true);
  if (!state.demo) {
    el.stageEmpty.hidden = false;
    drawIdleCanvas();
  }
  releaseWakeLock();
}

async function flipCamera() {
  if (!state.cameraOn || state.loading) return;
  state.facing = state.facing === "environment" ? "user" : "environment";
  el.btnFlip.disabled = true;
  showLoading("카메라를 전환하는 중…");
  try {
    await openStream(state.facing);
    el.canvas.width = el.video.videoWidth || W;
    el.canvas.height = el.video.videoHeight || H;
    W = el.canvas.width; H = el.canvas.height;
    lastVideoTime = -1;
    resetTracking();
  } catch (err) {
    console.error("[bike-fit] 카메라 전환 실패", err);
    setCoach("카메라를 전환하지 못했어요. 잠시 후 다시 시도해 주세요.", "warn");
  } finally {
    hideLoading();
    el.btnFlip.disabled = false;
  }
}

/* ── 화면 꺼짐 방지 ─────────────────────────────────────── */
let wakeLock = null;
async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", function () { wakeLock = null; });
    }
  } catch (e) { /* 미지원 브라우저는 무시 */ }
}
function releaseWakeLock() {
  try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) { }
}

/* ============================================================
   포즈 처리
   ============================================================ */
function pickSide(lms) {
  if (settings.side === "left" || settings.side === "right") return settings.side;
  function score(side) {
    const idx = SIDE_POINTS[side];
    let s = 0;
    for (let i = 0; i < idx.length; i++) s += visOf(lms[idx[i]]);
    return s / idx.length;
  }
  const l = score("left");
  const r = score("right");
  if (state.activeSide === "left") return (r > l + 0.18 && r > 0.5) ? "right" : "left";
  if (state.activeSide === "right") return (l > r + 0.18 && l > 0.5) ? "left" : "right";
  return l >= r ? "left" : "right";
}

function processPose(lms, now) {
  state.frameCount++;
  if (now - state.fpsAt > 1000) {
    state.fps = Math.round(state.frameCount * 1000 / (now - state.fpsAt));
    state.frameCount = 0;
    state.fpsAt = now;
  }

  if (!lms) {
    if (now - lastPoseAt > 900) {
      state.tracked = false;
      resetTracking();
      if (!state.demo) setCoach("사람을 찾는 중… 자전거 옆에서 옆모습이 화면에 들어오게 해 주세요.", "none");
      renderMetrics(emptyMetrics(), now, true);
    }
    return;
  }

  state.tracked = true;
  lastPoseAt = now;
  currentLms = lms;
  currentLmsAt = now;

  const side = pickSide(lms);
  state.activeSide = side;
  const idx = SIDE_POINTS[side];
  const sh = lms[idx[0]], eb = lms[idx[1]], wr = lms[idx[2]];
  const hp = lms[idx[3]], kn = lms[idx[4]], an = lms[idx[5]];

  const m = emptyMetrics();

  const vKnee = Math.min(visOf(hp), visOf(kn), visOf(an));
  const vBack = Math.min(visOf(hp), visOf(sh));
  const vElbow = Math.min(visOf(sh), visOf(eb), visOf(wr));

  let rawKnee = null, rawBack = null, rawElbow = null;
  if (vKnee > 0.35) rawKnee = angleAt(toPx(hp), toPx(kn), toPx(an));
  if (vBack > 0.35) rawBack = torsoAngle(toPx(hp), toPx(sh));
  if (vElbow > 0.35) rawElbow = angleAt(toPx(sh), toPx(eb), toPx(wr));

  if (rawKnee != null) { smooth.knee = lerpAngle(smooth.knee, rawKnee); m.knee = smooth.knee; }
  else smooth.knee = null;
  if (rawBack != null) { smooth.back = lerpAngle(smooth.back, rawBack); m.back = smooth.back; }
  else smooth.back = null;
  if (rawElbow != null) { smooth.elbow = lerpAngle(smooth.elbow, rawElbow); m.elbow = smooth.elbow; }
  else smooth.elbow = null;

  /* 무릎 각도 → BDC(최근 3초 최대) + 케이던스
     BDC는 스무딩 전 원값으로 추적합니다(저프레임에서 스무딩이 최대값을 깎아내림). */
  if (rawKnee != null && rawKnee > 45 && rawKnee < 179) {
    kneeWin.push({ t: now, v: rawKnee });
    while (kneeWin.length && now - kneeWin[0].t > BDC_WINDOW_MS) kneeWin.shift();
    const st = windowStats(now);
    if (st.range >= BDC_MIN_RANGE) {
      m.bdc = st.max;
      lastBdc = st.max;
      lastBdcAt = now;
    } else if (lastBdc != null && now - lastBdcAt < BDC_HOLD_MS) {
      m.bdc = lastBdc;
    }
    m.cad = cad.rpm;
  }
  if (m.knee != null && m.knee > 45 && m.knee < 179) {
    if (feedCadence(now, m.knee) && ses.running) ses.revs++;
    m.cad = cad.rpm;
  }

  const mode = MODES[settings.mode];
  m.lKnee = grade(m.bdc, BAND_KNEE);
  m.lBack = grade(m.back, { min: mode.min, max: mode.max, soft: 6 });
  m.lElbow = grade(m.elbow, BAND_ELBOW);
  m.lCad = grade(m.cad, BAND_CAD);

  if (ses.running) {
    if (m.back != null) { ses.nBack++; ses.sBack += m.back; }
    if (m.elbow != null) { ses.nElbow++; ses.sElbow += m.elbow; }
    if (m.bdc != null && m.bdc > ses.maxKnee) ses.maxKnee = m.bdc;
    if (m.cad != null && now - ses.cadAt > 1200) {
      ses.cadN++; ses.cadS += m.cad; ses.cadAt = now;
    }
  }

  m.advice = buildAdvice(m);
  lastMetrics = m;
  renderMetrics(m, now, false);
}

function windowStats(now) {
  let mx = null, mn = null;
  for (let i = kneeWin.length - 1; i >= 0; i--) {
    const s = kneeWin[i];
    if (now - s.t > BDC_WINDOW_MS) break;
    if (mx == null || s.v > mx) mx = s.v;
    if (mn == null || s.v < mn) mn = s.v;
  }
  return { max: mx, min: mn, range: (mx != null && mn != null) ? (mx - mn) : 0 };
}

function resetTracking() {
  kneeWin.length = 0;
  smooth.knee = smooth.back = smooth.elbow = null;
  cad.state = 0; cad.lastCross = 0;
  cad.revs.length = 0; cad.rpm = null;
  cadWin.length = 0;
  lastBdc = null; lastBdcAt = 0;
  lastMetrics = emptyMetrics();
  voice.pendingKey = "";
}

/* ── 케이던스: 무릎 각도 파형의 히스테리시스 교차로 회전수 추정 ──
   3초 창의 최소/최대 사이 72%·28% 두 문턱을 오갈 때만 1회전으로 셉니다.
   노이즈나 프레임 저하에서 생기는 작은 흔들림으로는 문턱을 넘지 못합니다. */
function feedCadence(t, v) {
  cadWin.push({ t: t, v: v });
  while (cadWin.length && t - cadWin[0].t > 3000) cadWin.shift();
  if (cadWin.length < 6) return false;

  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < cadWin.length; i++) {
    if (cadWin[i].v < mn) mn = cadWin[i].v;
    if (cadWin[i].v > mx) mx = cadWin[i].v;
  }
  const range = mx - mn;
  if (range < 15) { cad.state = 0; return false; }

  const hi = mn + range * 0.72;
  const lo = mn + range * 0.28;
  let gotRev = false;

  if (cad.state === 0 && v >= hi) {
    cad.state = 1;
  } else if (cad.state === 1 && v <= lo) {
    cad.state = 0;
    if (cad.lastCross > 0) {
      const gap = t - cad.lastCross;
      if (gap > 250 && gap < 3000) {
        cad.revs.push(t);
        gotRev = true;
        if (cad.revs.length > 20) cad.revs.shift();
      }
    }
    cad.lastCross = t;
  }

  /* 최근 회전 간격의 중앙값 → RPM */
  const recent = [];
  for (let i = 0; i < cad.revs.length; i++) {
    if (t - cad.revs[i] <= 10000) recent.push(cad.revs[i]);
  }
  if (recent.length >= 3 && (t - recent[recent.length - 1]) < 2500) {
    const gaps = [];
    for (let i = 1; i < recent.length; i++) gaps.push(recent[i] - recent[i - 1]);
    gaps.sort(function (a, b) { return a - b; });
    const med = gaps[Math.floor(gaps.length / 2)];
    cad.rpm = (med > 340 && med < 2200) ? Math.round(60000 / med) : null;
  } else {
    cad.rpm = null;
  }
  return gotRev;
}

/* ── 등급 ────────────────────────────────────────────────── */
function grade(v, band) {
  if (v == null || !isFinite(v)) return "none";
  if (v >= band.min && v <= band.max) return "ok";
  const d = v < band.min ? band.min - v : v - band.max;
  return d <= band.soft ? "warn" : "bad";
}

/* ── 코칭 문구 ───────────────────────────────────────────── */
function buildAdvice(m) {
  const out = [];
  const mode = MODES[settings.mode];

  if (m.bdc != null) {
    if (m.bdc < 133) {
      out.push({ key: "knee-low", level: "bad", text: "안장이 많이 낮아요 · 1cm 정도 올려 보세요",
        say: "안장이 많이 낮아요. 무릎이 덜 펴지고 있어요. 안장을 올려 보세요." });
    } else if (m.bdc < 140) {
      out.push({ key: "knee-low-2", level: "warn", text: "안장이 조금 낮아요 · 5mm 올려 보세요",
        say: "안장이 조금 낮아요. 무릎이 덜 펴지고 있어요." });
    } else if (m.bdc > 158) {
      out.push({ key: "knee-high", level: "bad", text: "안장이 많이 높아요 · 골반이 흔들릴 수 있어요",
        say: "안장이 너무 높아요. 페달 아래에서 골반이 흔들릴 수 있어요." });
    } else if (m.bdc > 150) {
      out.push({ key: "knee-high-2", level: "warn", text: "안장이 조금 높아요 · 5mm 내려 보세요",
        say: "안장이 조금 높아요. 오 밀리 정도 내려 보세요." });
    }
  }

  if (m.back != null) {
    if (m.back > mode.max + 6) {
      out.push({ key: "back-high", level: "warn", text: "상체가 많이 세워졌어요 · 팔을 조금 더 뻗어요",
        say: "상체가 많이 세워져 있어요. 팔을 조금 더 뻗어 주세요." });
    } else if (m.back > mode.max) {
      out.push({ key: "back-high-2", level: "warn", text: "상체가 조금 세워졌어요",
        say: "상체를 조금만 낮춰 주세요." });
    } else if (m.back < mode.min - 6) {
      out.push({ key: "back-low", level: "warn", text: "상체가 너무 숙여졌어요 · 가슴을 조금 들어요",
        say: "상체가 많이 숙여져 있어요. 가슴을 조금 들어 주세요." });
    } else if (m.back < mode.min) {
      out.push({ key: "back-low-2", level: "warn", text: "상체가 조금 숙여졌어요 · 가슴을 펴요",
        say: "상체를 조금만 세워 주세요." });
    }
  }

  if (m.elbow != null) {
    if (m.elbow > 176) {
      out.push({ key: "elbow-lock", level: "bad", text: "팔을 끝까지 폈어요 · 팔꿈치 힘을 빼세요",
        say: "팔을 끝까지 펴서 잠갔어요. 팔꿈치 힘을 빼고 살짝 굽혀 주세요." });
    } else if (m.elbow > 170) {
      out.push({ key: "elbow-lock-2", level: "warn", text: "팔이 거의 펴졌어요 · 살짝 굽혀 주세요",
        say: "팔꿈치 힘을 조금 빼고 살짝 굽혀 주세요." });
    } else if (m.elbow < 138) {
      out.push({ key: "elbow-bent", level: "warn", text: "팔꿈치가 많이 굽었어요 · 팔을 더 뻗어요",
        say: "팔꿈치가 많이 굽어 있어요. 팔을 조금 더 뻗어 보세요." });
    } else if (m.elbow < 150) {
      out.push({ key: "elbow-bent-2", level: "warn", text: "팔꿈치를 조금 더 펴 주세요",
        say: "팔꿈치를 조금 더 펴 주세요." });
    }
  }

  if (out.length > 0) return out[0];

  const anyData = (m.bdc != null || m.back != null || m.elbow != null);
  if (!anyData) return null;
  return { key: "good", level: "ok", text: "자세 좋아요 · 그대로 유지하세요", say: "자세 좋아요. 그대로 유지하세요." };
}

/* ── 화면 반영 ───────────────────────────────────────────── */
function setMark(markEl, value) {
  const meter = markEl.parentElement;
  const sc = (meter.dataset.scale || "0,100").split(",").map(Number);
  const pct = clamp((value - sc[0]) / (sc[1] - sc[0]) * 100, 0, 100);
  markEl.style.left = pct + "%";
}

function setCard(card, valEl, pillEl, markEl, value, level, hintText) {
  card.dataset.level = level;
  pillEl.dataset.level = level;
  if (value == null || !isFinite(value)) {
    valEl.textContent = "--";
    markEl.style.opacity = "0";
  } else {
    valEl.textContent = String(Math.round(value));
    markEl.style.opacity = "1";
    setMark(markEl, value);
  }
  if (hintText != null) {
    const hintEl = card.querySelector(".card-hint");
    if (hintEl) hintEl.textContent = hintText;
  }
}

function renderMetrics(m, now, force) {
  if (!force && now - uiAt < 90) return;
  uiAt = now;

  const mode = MODES[settings.mode];

  setCard(el.cardKnee, el.valKnee, el.pillKnee, el.markKnee, m.bdc, m.lKnee, kneeHint(m.bdc));
  setCard(el.cardBack, el.valBack, el.pillBack, el.markBack, m.back, m.lBack,
    "수평선 대비 · " + mode.label + " " + mode.min + "–" + mode.max + "°");
  setCard(el.cardElbow, el.valElbow, el.pillElbow, el.markElbow, m.elbow, m.lElbow, elbowHint(m.elbow));
  setCard(el.cardCad, el.valCad, el.pillCad, el.markCad, m.cad, m.lCad, cadHint(m.cad));

  if (m.advice) {
    setCoach(m.advice.text, m.advice.level);
  } else if (!state.tracked) {
    setCoach("사람을 찾는 중… 자전거 옆에서 옆모습이 화면에 들어오게 해 주세요.", "none");
  }

  if (state.cameraOn || state.demo) {
    const sideName = state.activeSide === "right" ? "오른쪽 측면" : "왼쪽 측면";
    el.chipSide.textContent = (settings.side === "auto" ? "자동 · " : "") + sideName;
    if (state.tracked) el.chipSide.classList.add("is-live");
    else el.chipSide.classList.remove("is-live");
    el.chipFps.textContent = state.fps > 0 ? state.fps + " fps" : "–";
  }

  maybeSpeak(m.advice, now);
}

function kneeHint(v) {
  if (v == null) return "권장 140–150° · 최근 3초 최대 신전";
  if (v < 140) return "안장을 조금 올려 보세요 (권장 140–150°)";
  if (v > 150) return "안장을 조금 내려 보세요 (권장 140–150°)";
  return "좋아요 · 안장 높이 적정";
}
function elbowHint(v) {
  if (v == null) return "권장 150–170° · 팔을 잠그지 않게";
  if (v < 150) return "팔을 조금 더 뻗어 보세요";
  if (v > 170) return "팔꿈치 힘을 살짝 빼 보세요";
  return "좋아요 · 팔 힘이 적당해요";
}
function cadHint(v) {
  if (v == null) return "무릎 각도 주기로 추정 · 안정 75–95";
  if (v < 75) return "조금 더 가볍게 돌려 보세요";
  if (v > 95) return "케이던스 높아요 · 힘을 조금 빼요";
  return "좋아요 · 리듬 안정적";
}

/* ============================================================
   음성
   ============================================================ */
let koVoice = null;
function loadVoices() {
  try {
    const list = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
    koVoice = null;
    for (let i = 0; i < list.length; i++) {
      if (/ko[-_]?KR/i.test(list[i].lang)) { koVoice = list[i]; break; }
    }
    if (!koVoice) {
      for (let i = 0; i < list.length; i++) {
        if (/^ko/i.test(list[i].lang)) { koVoice = list[i]; break; }
      }
    }
  } catch (e) { koVoice = null; }
}

if (window.speechSynthesis) {
  loadVoices();
  window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
  setInterval(function () {
    try {
      if (window.speechSynthesis.speaking && window.speechSynthesis.paused) window.speechSynthesis.resume();
    } catch (e) { }
  }, 8000);
}

function speak(text) {
  if (!settings.voice || !window.speechSynthesis || !text) return false;
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "ko-KR";
    u.rate = 1.02;
    u.pitch = 1;
    u.volume = 0.95;
    if (koVoice) u.voice = koVoice;
    window.speechSynthesis.speak(u);
    return true;
  } catch (e) {
    return false;
  }
}

function primeVoice() {
  if (!settings.voice || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance("코칭을 시작합니다.");
    u.lang = "ko-KR";
    u.volume = 0.4;
    if (koVoice) u.voice = koVoice;
    window.speechSynthesis.speak(u);
  } catch (e) { }
}

function maybeSpeak(advice, now) {
  if (!settings.voice || !window.speechSynthesis) return;
  if (!advice || !advice.say) return;
  if (!ses.running && !state.demo) return;

  const key = advice.key;
  if (voice.pendingKey !== key) { voice.pendingKey = key; voice.pendingSince = now; return; }
  if (now - voice.pendingSince < 1500) return;
  if (key === "good" && now - voice.lastGoodAt < 60000) return;
  if (now - voice.lastAt < 11000) return;
  if (key === voice.lastKey && now - voice.lastAt < 30000) return;
  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) return;

  if (speak(advice.say)) {
    voice.lastAt = now;
    voice.lastKey = key;
    if (key === "good") voice.lastGoodAt = now;
  }
}

/* ============================================================
   그리기
   ============================================================ */
function ensureCanvasSize() {
  const w = el.video.videoWidth | 0;
  const h = el.video.videoHeight | 0;
  if (w > 0 && h > 0 && (el.canvas.width !== w || el.canvas.height !== h)) {
    el.canvas.width = w;
    el.canvas.height = h;
    W = w; H = h;
  }
}

function drawVideoFrame() {
  ctx.save();
  if (settings.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  try { ctx.drawImage(el.video, 0, 0, W, H); } catch (e) { /* 첫 프레임 전 */ }
  ctx.restore();
}

function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function drawSearchHint() {
  const s = Math.min(W, H) / 720;
  ctx.save();
  ctx.fillStyle = "rgba(6,9,14,.55)";
  const boxW = 430 * s, boxH = 80 * s;
  const bx = (W - boxW) / 2, by = (H - boxH) / 2;
  roundRect(ctx, bx, by, boxW, boxH, 16 * s);
  ctx.fill();
  ctx.fillStyle = "#cfd8e6";
  ctx.font = "800 " + Math.round(22 * s) + "px system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("사람을 찾는 중…", W / 2, H / 2 - 12 * s);
  ctx.font = "600 " + Math.round(14 * s) + "px system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.fillStyle = "#8b96a9";
  ctx.fillText("옆모습이 화면에 꽉 차게 서 주세요", W / 2, H / 2 + 18 * s);
  ctx.restore();
}

function levelColor(level) { return COLORS[level] || COLORS.none; }

function hexA(hex, alpha) {
  const h = hex.replace("#", "");
  const r = parseInt(h.substring(0, 2), 16);
  const g = parseInt(h.substring(2, 4), 16);
  const b = parseInt(h.substring(4, 6), 16);
  return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
}

function bone(a, b) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

function drawAngleFill(vertex, a, c, radius, color, lw) {
  const a1 = Math.atan2(a.y - vertex.y, a.x - vertex.x);
  const a2 = Math.atan2(c.y - vertex.y, c.x - vertex.x);
  let d = a2 - a1;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;

  ctx.beginPath();
  ctx.moveTo(vertex.x, vertex.y);
  ctx.arc(vertex.x, vertex.y, radius, a1, a1 + d, d < 0);
  ctx.closePath();
  ctx.fillStyle = hexA(color, 0.15);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(vertex.x, vertex.y, radius, a1, a1 + d, d < 0);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function drawLabel(x, y, text, color, s) {
  const px = settings.mirror ? (W - x) : x;
  ctx.save();
  ctx.font = "800 " + Math.round(19 * s) + "px system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const tw = ctx.measureText(text).width;
  const padX = 9 * s;
  const h = 30 * s;
  let bx = px - tw / 2 - padX;
  let by = y - h / 2;
  bx = clamp(bx, 6, Math.max(6, W - (tw + padX * 2) - 6));
  by = clamp(by, 6, Math.max(6, H - h - 6));
  roundRect(ctx, bx, by, tw + padX * 2, h, h / 2);
  ctx.fillStyle = "rgba(6,8,13,.78)";
  ctx.fill();
  ctx.strokeStyle = hexA(color, 0.85);
  ctx.lineWidth = 1.6 * s;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, bx + (tw + padX * 2) / 2, by + h / 2 + 0.5);
  ctx.restore();
}

function drawOverlay(lms, m) {
  const s = Math.min(W, H) / 720;
  const side = state.activeSide;
  const farSide = side === "left" ? "right" : "left";
  const idx = SIDE_POINTS[side];
  const fidx = SIDE_POINTS[farSide];
  const foot = SIDE_FOOT[side];
  const ffoot = SIDE_FOOT[farSide];

  const nSh = toPx(lms[idx[0]]), nEb = toPx(lms[idx[1]]), nWr = toPx(lms[idx[2]]);
  const nHp = toPx(lms[idx[3]]), nKn = toPx(lms[idx[4]]), nAn = toPx(lms[idx[5]]);
  const nHeel = toPx(lms[foot[0]]), nToe = toPx(lms[foot[1]]);
  const fSh = toPx(lms[fidx[0]]), fEb = toPx(lms[fidx[1]]), fWr = toPx(lms[fidx[2]]);
  const fHp = toPx(lms[fidx[3]]), fKn = toPx(lms[fidx[4]]), fAn = toPx(lms[fidx[5]]);
  const fHeel = toPx(lms[ffoot[0]]), fToe = toPx(lms[ffoot[1]]);
  const nose = toPx(lms[P.nose]);

  const showBones = settings.skeleton;

  ctx.save();
  if (settings.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (showBones) {
    /* 반대쪽 (흐리게) */
    ctx.strokeStyle = "rgba(220,240,255,.18)";
    ctx.lineWidth = 7 * s;
    bone(fHp, fSh); bone(fSh, fEb); bone(fEb, fWr);
    bone(fHp, fKn); bone(fKn, fAn);
    bone(fAn, fHeel); bone(fAn, fToe);

    /* 가까운 쪽 */
    ctx.shadowColor = "rgba(58,217,255,.45)";
    ctx.shadowBlur = 14 * s;
    ctx.strokeStyle = "rgba(223,243,255,.92)";
    ctx.lineWidth = 10 * s;
    bone(nHp, nSh);
    ctx.lineWidth = 8 * s;
    bone(nSh, nEb);
    bone(nEb, nWr);
    ctx.lineWidth = 11 * s;
    bone(nHp, nKn);
    bone(nKn, nAn);
    ctx.lineWidth = 7 * s;
    bone(nAn, nHeel);
    bone(nAn, nToe);
    ctx.shadowBlur = 0;

    /* 머리 */
    ctx.strokeStyle = "rgba(223,243,255,.45)";
    ctx.lineWidth = 3 * s;
    bone(nSh, nose);
    ctx.beginPath();
    ctx.arc(nose.x, nose.y + 6 * s, 20 * s, 0, Math.PI * 2);
    ctx.stroke();
  }

  /* 각도 호 */
  if (m.knee != null) drawAngleFill(nKn, nHp, nAn, 52 * s, levelColor(m.lKnee), 4 * s);
  if (m.elbow != null) drawAngleFill(nEb, nSh, nWr, 34 * s, levelColor(m.lElbow), 3.4 * s);
  if (m.back != null) {
    const c = levelColor(m.lBack);
    const dir = (nSh.x >= nHp.x) ? 1 : -1;
    const refPt = { x: nHp.x + 170 * s * dir, y: nHp.y };
    ctx.setLineDash([7 * s, 7 * s]);
    ctx.strokeStyle = "rgba(255,255,255,.28)";
    ctx.lineWidth = 2 * s;
    bone(nHp, refPt);
    ctx.setLineDash([]);
    drawAngleFill(nHp, refPt, nSh, 78 * s, c, 3.4 * s);
  }

  /* 관절 점 */
  if (showBones) {
    const pts = [nSh, nEb, nWr, nHp, nKn, nAn];
    for (let i = 0; i < pts.length; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 8.5 * s, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(58,217,255,.55)";
      ctx.lineWidth = 1.6 * s;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, 5 * s, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }
  }
  ctx.restore();

  /* 라벨 */
  if (m.knee != null) drawLabel(nKn.x + 34 * s, nKn.y + 40 * s, Math.round(m.knee) + "°", levelColor(m.lKnee), s);
  if (m.elbow != null) drawLabel(nEb.x - 40 * s, nEb.y - 26 * s, Math.round(m.elbow) + "°", levelColor(m.lElbow), s);
  if (m.back != null) {
    const mx = (nHp.x + nSh.x) / 2;
    const my = (nHp.y + nSh.y) / 2;
    drawLabel(mx + 52 * s, my - 8 * s, "상체 " + Math.round(m.back) + "°", levelColor(m.lBack), s);
  }
}

/* ============================================================
   데모 (카메라 없이 화면·코칭 미리보기)
   ============================================================ */
const demo = {
  t0: 0,
  hip: { x: 500, y: 284 }, bb: { x: 640, y: 572 }, R: 44,
  l1: 178, l2: 186, torso: 192, backDeg: 44
};

function ik2(a, target, l1, l2) {
  let dx = target.x - a.x;
  let dy = target.y - a.y;
  let d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-4) { dx = 1; dy = 0; d = 1; }
  const ux = dx / d, uy = dy / d;
  if (d > l1 + l2 - 0.5) d = l1 + l2 - 0.5;
  const baseA = Math.atan2(uy, ux);
  const cosA = clamp((d * d + l1 * l1 - l2 * l2) / (2 * d * l1), -1, 1);
  const ang = Math.acos(cosA);
  const c1 = { x: a.x + l1 * Math.cos(baseA + ang), y: a.y + l1 * Math.sin(baseA + ang) };
  const c2 = { x: a.x + l1 * Math.cos(baseA - ang), y: a.y + l1 * Math.sin(baseA - ang) };
  return c1.x > c2.x ? c1 : c2; /* 무릎은 앞쪽 해 */
}

function startDemo() {
  if (state.demo) { stopDemo(); return; }
  primeVoice();
  if (state.cameraOn) stopCamera();
  state.demo = true;
  el.canvas.width = 1280;
  el.canvas.height = 720;
  W = 1280; H = 720;
  el.stageEmpty.hidden = true;
  el.btnDemo.classList.add("is-on");
  el.btnDemo.innerHTML = '<span aria-hidden="true">⏹</span> 종료';
  el.btnSnap.disabled = false;
  el.chipSide.textContent = "데모";
  setStatus("데모 모드 · 가상 라이더");
  demo.t0 = 0;
  resetTracking();
  if (!ses.running) { startTimer(); demoStartedTimer = true; }
  requestWakeLock();
}

function stopDemo() {
  if (!state.demo) return;
  state.demo = false;
  el.btnDemo.classList.remove("is-on");
  el.btnDemo.innerHTML = '<span aria-hidden="true">🧪</span> 데모';
  if (demoStartedTimer) { pauseTimer(); demoStartedTimer = false; }
  resetTracking();
  if (!state.cameraOn) {
    el.stageEmpty.hidden = false;
    el.chipSide.textContent = "대기 중";
    el.chipSide.classList.remove("is-live");
    el.chipFps.textContent = "–";
    setStatus("대기 중");
    setCoach("카메라를 시작하면 실시간 코칭이 나옵니다.", "none");
    renderMetrics(emptyMetrics(), performance.now(), true);
    drawIdleCanvas();
    releaseWakeLock();
  }
}

function demoFrame(now) {
  if (!demo.t0) demo.t0 = now;
  const t = (now - demo.t0) / 1000;
  const cadence = 88 + Math.sin(t * 0.33) * 2;
  const th = (cadence / 60) * Math.PI * 2 * t;

  const bob = Math.sin(th * 2) * 2.2;
  const hip = { x: demo.hip.x, y: demo.hip.y + bob };
  const pedal = { x: demo.bb.x + demo.R * Math.cos(th), y: demo.bb.y + demo.R * Math.sin(th) };
  const ankle = { x: pedal.x + 6, y: pedal.y - 16 };
  const knee = ik2(hip, ankle, demo.l1, demo.l2);

  const backRad = demo.backDeg * Math.PI / 180;
  const shoulder = {
    x: hip.x + demo.torso * Math.cos(backRad) + Math.sin(th * 2) * 1.6,
    y: hip.y - demo.torso * Math.sin(backRad)
  };
  const nose = { x: shoulder.x + 30, y: shoulder.y - 54 };
  const elbow = { x: shoulder.x + 54, y: shoulder.y + 86 };
  const wrist = { x: elbow.x + 86, y: elbow.y + 60 };
  const heel = { x: ankle.x - 22, y: ankle.y + 14 };
  const toe = { x: ankle.x + 58, y: ankle.y + 18 };

  const lms = buildDemoLandmarks({ hip: hip, shoulder: shoulder, elbow: elbow, wrist: wrist,
    knee: knee, ankle: ankle, heel: heel, toe: toe, nose: nose });

  drawDemoBackground(pedal);
  processPose(lms, now);
  drawOverlay(lms, lastMetrics);
  drawDemoHud();
  updateTimerUI(now);
}

function buildDemoLandmarks(g) {
  const lms = [];
  for (let i = 0; i < 33; i++) lms.push({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 });

  function far(p) { return { x: p.x - 13, y: p.y + 8 }; }
  const nearSide = settings.side === "right" ? "right" : "left";
  const farSide = nearSide === "left" ? "right" : "left";

  function set(i, p, v) {
    lms[i] = { x: clamp(p.x / 1280, 0, 1), y: clamp(p.y / 720, 0, 1), z: 0, visibility: v };
  }

  const near = { sh: g.shoulder, eb: g.elbow, wr: g.wrist, hp: g.hip, kn: g.knee, an: g.ankle, he: g.heel, to: g.toe };
  const farP = { sh: far(g.shoulder), eb: far(g.elbow), wr: far(g.wrist), hp: far(g.hip),
    kn: far(g.knee), an: far(g.ankle), he: far(g.heel), to: far(g.toe) };

  const MAPS = {
    left: { sh: P.lShoulder, eb: P.lElbow, wr: P.lWrist, hp: P.lHip, kn: P.lKnee, an: P.lAnkle, he: P.lHeel, to: P.lFoot },
    right: { sh: P.rShoulder, eb: P.rElbow, wr: P.rWrist, hp: P.rHip, kn: P.rKnee, an: P.rAnkle, he: P.rHeel, to: P.rFoot }
  };
  const mapNear = MAPS[nearSide];
  const mapFar = MAPS[farSide];

  Object.keys(mapNear).forEach(function (k) { set(mapNear[k], near[k], 1); });
  Object.keys(mapFar).forEach(function (k) { set(mapFar[k], farP[k], 0.5); });

  set(P.nose, g.nose, 1);
  set(2, { x: g.nose.x - 4, y: g.nose.y - 8 }, 0.9);
  set(5, { x: g.nose.x + 2, y: g.nose.y + 2 }, 0.9);
  return lms;
}

function drawDemoBackground(pedal) {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#0c1320");
  g.addColorStop(0.55, "#080c14");
  g.addColorStop(1, "#05070b");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = "rgba(255,255,255,.04)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  ctx.fillStyle = "rgba(255,255,255,.045)";
  ctx.fillRect(0, H - 26, W, 26);

  const s = Math.min(W, H) / 720;

  ctx.save();
  if (settings.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
  ctx.strokeStyle = "rgba(120,160,200,.32)";
  ctx.lineWidth = 4 * s;
  /* 크랭크 원 */
  ctx.beginPath();
  ctx.arc(demo.bb.x, demo.bb.y, demo.R, 0, Math.PI * 2);
  ctx.stroke();
  /* 페달 암 */
  ctx.beginPath();
  ctx.moveTo(demo.bb.x, demo.bb.y);
  ctx.lineTo(pedal.x, pedal.y);
  ctx.stroke();
  /* 뒤바퀴 */
  ctx.beginPath();
  ctx.arc(demo.hip.x - 168, demo.bb.y + 6, 92, 0, Math.PI * 2);
  ctx.stroke();
  /* 안장 */
  ctx.strokeStyle = "rgba(120,160,200,.55)";
  ctx.beginPath();
  ctx.moveTo(demo.hip.x - 24, demo.hip.y - 4);
  ctx.lineTo(demo.hip.x - 84, demo.hip.y - 18);
  ctx.stroke();
  /* 스템/핸들바 */
  ctx.beginPath();
  ctx.moveTo(demo.hip.x + 288, demo.hip.y - 6);
  ctx.lineTo(demo.hip.x + 332, demo.hip.y + 74);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.font = "800 " + Math.round(13 * s) + "px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,.20)";
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText("DEMO · 가상 라이더", 16 * s, H - 34 * s);
  ctx.restore();
}

function drawDemoHud() {
  const s = Math.min(W, H) / 720;
  ctx.save();
  ctx.font = "800 " + Math.round(14 * s) + "px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,.4)";
  ctx.textAlign = "right";
  ctx.textBaseline = "top";
  ctx.fillText("카메라 없이 보는 화면 미리보기", W - 16 * s, 14 * s);
  ctx.restore();
}

/* ============================================================
   메인 루프
   ============================================================ */
function tick(now) {
  rafId = requestAnimationFrame(tick);

  if (state.demo) { demoFrame(now); return; }

  if (state.cameraOn && el.video.readyState >= 2) {
    ensureCanvasSize();
    if (poseLandmarker && el.video.currentTime !== lastVideoTime && now - lastDetectAt > 28) {
      lastVideoTime = el.video.currentTime;
      lastDetectAt = now;
      let res = null;
      try {
        res = poseLandmarker.detectForVideo(el.video, now);
      } catch (err) {
        console.warn("[bike-fit] detect 실패", err);
      }
      const lms = (res && res.landmarks && res.landmarks.length) ? res.landmarks[0] : null;
      processPose(lms, now);
    }
    drawVideoFrame();
    if (currentLms && (now - currentLmsAt) < 450) {
      drawOverlay(currentLms, lastMetrics);
    } else if (now - lastPoseAt > 1000) {
      drawSearchHint();
    }
  }

  updateTimerUI(now);
}

/* ============================================================
   타이머 / 세션
   ============================================================ */
function elapsedMs() {
  return ses.accum + (ses.running ? (performance.now() - ses.startedAt) : 0);
}

function startTimer() {
  if (ses.running) return;
  ses.running = true;
  ses.startedAt = performance.now();
  el.btnTimer.textContent = "일시정지";
  el.btnTimer.setAttribute("aria-pressed", "true");
  el.timerText.classList.add("is-running");
}
function pauseTimer() {
  if (!ses.running) return;
  ses.accum += performance.now() - ses.startedAt;
  ses.running = false;
  el.btnTimer.textContent = "시작";
  el.btnTimer.setAttribute("aria-pressed", "false");
  el.timerText.classList.remove("is-running");
}
function resetTimer() {
  ses.accum = 0;
  ses.startedAt = performance.now();
  resetSessionStats();
  lastTimerText = "";
  updateTimerUI(performance.now());
}

function resetSessionStats() {
  ses.nBack = 0; ses.sBack = 0;
  ses.nElbow = 0; ses.sElbow = 0;
  ses.maxKnee = 0; ses.revs = 0;
  ses.cadN = 0; ses.cadS = 0; ses.cadAt = 0;
}

let lastTimerText = "";
function updateTimerUI(now) {
  const txt = fmtDuration(elapsedMs());
  if (txt !== lastTimerText) {
    lastTimerText = txt;
    el.timerText.textContent = txt;
  }
}

/* ============================================================
   세션 요약
   ============================================================ */
function openSummary() {
  pauseTimer();
  const ms = elapsedMs();
  const avgBack = ses.nBack ? ses.sBack / ses.nBack : null;
  const avgElbow = ses.nElbow ? ses.sElbow / ses.nElbow : null;
  const avgCad = ses.cadN ? ses.cadS / ses.cadN : null;
  const maxKnee = ses.maxKnee > 0 ? ses.maxKnee : null;

  const rows = [
    { k: "운동 시간", v: fmtDuration(ms), u: "" },
    { k: "평균 상체 각도", v: avgBack == null ? "--" : String(Math.round(avgBack)), u: "°" },
    { k: "평균 팔꿈치", v: avgElbow == null ? "--" : String(Math.round(avgElbow)), u: "°" },
    { k: "최대 무릎 신전(BDC)", v: maxKnee == null ? "--" : String(Math.round(maxKnee)), u: "°" },
    { k: "평균 케이던스", v: avgCad == null ? "--" : String(Math.round(avgCad)), u: "rpm" },
    { k: "총 페달 회전", v: String(ses.revs), u: "회" }
  ];

  el.summaryGrid.innerHTML = rows.map(function (r) {
    return '<div class="summary-item"><span>' + r.k + '</span><strong>' + r.v +
      (r.u ? '<small>' + r.u + '</small>' : '') + '</strong></div>';
  }).join("");

  let note;
  if (maxKnee != null) {
    if (maxKnee < 140) note = "무릎 신전이 " + Math.round(maxKnee) + "°로 낮은 편이에요. 안장을 5~10mm 올려 보세요.";
    else if (maxKnee > 150) note = "무릎 신전이 " + Math.round(maxKnee) + "°로 높은 편이에요. 안장을 5mm 내려 보세요.";
    else note = "무릎 신전이 권장 범위(140–150°)에 들어왔어요. 안장 높이가 잘 맞습니다.";
  } else {
    note = "각도 데이터가 충분히 쌓이지 않았어요. 카메라에 옆모습이 크게 보이게 두고 다시 시도해 주세요.";
  }
  el.summaryNote.textContent = note;
  el.summaryModal.hidden = false;
}

/* ============================================================
   스냅샷
   ============================================================ */
function saveSnapshot() {
  if (!el.canvas.width) return;
  const pad = Math.round(el.canvas.height * 0.085);
  const out = document.createElement("canvas");
  out.width = el.canvas.width;
  out.height = el.canvas.height + pad;
  const c = out.getContext("2d");

  c.fillStyle = "#07080c";
  c.fillRect(0, 0, out.width, out.height);
  c.drawImage(el.canvas, 0, 0);

  const m = lastMetrics;
  const mode = MODES[settings.mode];
  const s = out.width / 1280;
  const barY = el.canvas.height;

  c.fillStyle = "#0d1119";
  c.fillRect(0, barY, out.width, pad);

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  const stamp = new Date();
  const dateStr = stamp.getFullYear() + "." + pad2(stamp.getMonth() + 1) + "." + pad2(stamp.getDate()) +
    " " + pad2(stamp.getHours()) + ":" + pad2(stamp.getMinutes());

  c.fillStyle = "#eef2f8";
  c.textAlign = "left";
  c.textBaseline = "middle";
  c.font = "800 " + Math.round(20 * s) + "px system-ui, -apple-system, sans-serif";
  c.fillText("바이크 핏 코치 · " + dateStr, 16 * s, barY + pad * 0.32);

  const items = [
    "무릎 " + (m.bdc == null ? "--" : Math.round(m.bdc) + "°"),
    "상체 " + (m.back == null ? "--" : Math.round(m.back) + "°"),
    "팔꿈치 " + (m.elbow == null ? "--" : Math.round(m.elbow) + "°"),
    "케이던스 " + (m.cad == null ? "--" : Math.round(m.cad) + "rpm"),
    mode.label
  ];
  c.fillStyle = "#8b95a8";
  c.font = "700 " + Math.round(17 * s) + "px system-ui, -apple-system, sans-serif";
  c.fillText(items.join("   ·   "), 16 * s, barY + pad * 0.72);

  out.toBlob(function (blob) {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bike-fit-" + stamp.getFullYear() + pad2(stamp.getMonth() + 1) + pad2(stamp.getDate()) +
      "-" + pad2(stamp.getHours()) + pad2(stamp.getMinutes()) + pad2(stamp.getSeconds()) + ".png";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }, "image/png");
}

/* ============================================================
   UI 배선
   ============================================================ */
function updateBand(meter) {
  const sc = (meter.dataset.scale || "0,100").split(",").map(Number);
  const bd = (meter.dataset.band || "0,100").split(",").map(Number);
  const bandEl = meter.querySelector(".meter-band");
  if (!bandEl) return;
  const left = clamp((bd[0] - sc[0]) / (sc[1] - sc[0]) * 100, 0, 100);
  const right = clamp((bd[1] - sc[0]) / (sc[1] - sc[0]) * 100, 0, 100);
  bandEl.style.left = left + "%";
  bandEl.style.width = Math.max(2, right - left) + "%";
}

function syncSegments() {
  const sideBtns = el.segSide.querySelectorAll("button");
  for (let i = 0; i < sideBtns.length; i++) {
    sideBtns[i].setAttribute("aria-pressed", sideBtns[i].dataset.side === settings.side ? "true" : "false");
  }
  const modeBtns = el.segMode.querySelectorAll("button");
  for (let i = 0; i < modeBtns.length; i++) {
    modeBtns[i].setAttribute("aria-pressed", modeBtns[i].dataset.mode === settings.mode ? "true" : "false");
  }
  el.modeHint.textContent = MODES[settings.mode].hint;
  el.tgMirror.checked = settings.mirror;
  el.tgVoice.checked = settings.voice;
  el.tgSkeleton.checked = settings.skeleton;
  if (!("speechSynthesis" in window)) el.tgVoice.disabled = true;

  const band = MODES[settings.mode];
  el.meterBack.dataset.band = band.min + "," + band.max;
  updateBand(el.meterBack);
}

function wireUI() {
  el.btnCamera.addEventListener("click", function () { startCamera(); });
  el.btnFlip.addEventListener("click", function () { flipCamera(); });
  el.btnDemo.addEventListener("click", function () { startDemo(); });
  el.btnSnap.addEventListener("click", function () { saveSnapshot(); });

  el.btnHelp.addEventListener("click", function () { el.helpModal.hidden = false; });
  el.btnCloseHelp.addEventListener("click", function () { el.helpModal.hidden = true; });
  el.helpModal.addEventListener("click", function (e) { if (e.target === el.helpModal) el.helpModal.hidden = true; });

  el.btnCloseSummary.addEventListener("click", function () { el.summaryModal.hidden = true; });
  el.summaryModal.addEventListener("click", function (e) { if (e.target === el.summaryModal) el.summaryModal.hidden = true; });
  el.btnSummaryRestart.addEventListener("click", function () {
    resetTimer();
    resetTracking();
    startTimer();
    el.summaryModal.hidden = true;
  });
  el.btnSummarySnap.addEventListener("click", function () { saveSnapshot(); });

  el.segSide.addEventListener("click", function (e) {
    const b = e.target.closest("button[data-side]");
    if (!b) return;
    settings.side = b.dataset.side;
    saveSettings();
    syncSegments();
    resetTracking();
  });

  el.segMode.addEventListener("click", function (e) {
    const b = e.target.closest("button[data-mode]");
    if (!b) return;
    settings.mode = b.dataset.mode;
    saveSettings();
    syncSegments();
  });

  el.tgMirror.addEventListener("change", function () {
    settings.mirror = el.tgMirror.checked;
    saveSettings();
  });
  el.tgVoice.addEventListener("change", function () {
    settings.voice = el.tgVoice.checked;
    saveSettings();
    if (!settings.voice && window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch (e) { }
    } else if (settings.voice) {
      primeVoice();
    }
  });
  el.tgSkeleton.addEventListener("change", function () {
    settings.skeleton = el.tgSkeleton.checked;
    saveSettings();
  });

  el.btnTimer.addEventListener("click", function () {
    if (ses.running) pauseTimer(); else startTimer();
  });
  el.btnReset.addEventListener("click", function () {
    if (elapsedMs() > 60000 && !window.confirm("타이머와 세션 기록을 초기화할까요?")) return;
    resetTimer();
    resetTracking();
  });
  el.btnFinish.addEventListener("click", function () { openSummary(); });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      el.helpModal.hidden = true;
      el.summaryModal.hidden = true;
    }
  });

  el.video.addEventListener("loadedmetadata", ensureCanvasSize);
}

/* ============================================================
   시작
   ============================================================ */
function drawIdleCanvas() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#0b111c");
  g.addColorStop(1, "#05070b");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "rgba(255,255,255,.035)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 80) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
  for (let y = 0; y <= H; y += 80) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
}

function boot() {
  wireUI();
  syncSegments();
  const meters = document.querySelectorAll(".meter");
  for (let i = 0; i < meters.length; i++) updateBand(meters[i]);

  el.canvas.width = 1280;
  el.canvas.height = 720;
  W = 1280; H = 720;
  drawIdleCanvas();
  setStatus("카메라를 시작하면 모델을 불러옵니다");

  if (!("speechSynthesis" in window)) {
    settings.voice = false;
    el.tgVoice.checked = false;
  }

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").catch(function () { /* 오프라인 캐시는 선택 사항 */ });
    });
  }

  rafId = requestAnimationFrame(tick);
}

boot();

/* 디버그(?debug=1): 내부 상태 확인용 — 일반 사용에는 영향 없음 */
if (location.search.indexOf("debug=1") > -1) {
  window.__bfc = { state: state, cad: cad, ses: ses, demo: demo,
    metrics: function () { return lastMetrics; },
    settings: settings };
  /* 모델 로딩만 따로 점검(카메라 없이) — ?debug=1 에서만 열립니다 */
  window.__bfc.modelState = "none";
  window.__bfc.loadModel = function () {
    window.__bfc.modelState = "loading";
    initPose().then(function () { window.__bfc.modelState = "ok"; },
      function (e) { window.__bfc.modelState = "fail: " + ((e && e.message) || e); });
  };
}
