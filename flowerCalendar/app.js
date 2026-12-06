(() => {
  "use strict";

  const STORAGE_KEY = "petal_calendar_state_v1";
  const INNER_MAX = 12;
  const OUTER_MAX = 16;
  const MAX_VISIBLE_PETALS = INNER_MAX + OUTER_MAX; // 二周構成: 内周12 + 外周16 = 28枚
  const WEEKDAYS_JA = ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"];

  // DOM要素
  const el = {
    stage: document.getElementById("stage"),
    camera: document.getElementById("flower-camera"),
    svg: document.getElementById("flower-svg"),
    pluckedMarksLayer: document.getElementById("plucked-marks-layer"),
    outerLayer: document.getElementById("outer-petals-layer"),
    innerLayer: document.getElementById("inner-petals-layer"),
    activeLayer: document.getElementById("active-petal-layer"),
    centerGroup: document.getElementById("flower-center-group"),
    overflowBadge: document.getElementById("overflow-badge-text"),
    fallingLayer: document.getElementById("falling-layer"),
    stageHint: document.getElementById("stage-hint"),
    eventPill: document.getElementById("event-pill"),
    eventPillName: document.getElementById("event-pill-name"),
    eventPillCount: document.getElementById("event-pill-count"),
    eventDayBanner: document.getElementById("event-day-banner"),
    eventDayMessage: document.getElementById("event-day-message"),
    eventDayDate: document.getElementById("event-day-date"),
    viewToggleBtn: document.getElementById("view-toggle-btn"),
    iconZoomOut: document.getElementById("icon-zoom-out"),
    iconZoomIn: document.getElementById("icon-zoom-in"),
    openSetupBtn: document.getElementById("open-setup-btn"),
    setupOverlay: document.getElementById("setup-overlay"),
    setupForm: document.getElementById("setup-form"),
    setupCancelBtn: document.getElementById("setup-cancel-btn"),
    inputEventName: document.getElementById("input-event-name"),
    inputDeadline: document.getElementById("input-deadline"),
    inputMorningNotif: document.getElementById("input-morning-notif"),
    previewDaysHint: document.getElementById("preview-days-hint"),
    devPanel: document.getElementById("dev-panel"),
    devCloseBtn: document.getElementById("dev-close-btn"),
    devFreeTear: document.getElementById("dev-free-tear"),
    devPrevDay: document.getElementById("dev-prev-day"),
    devNextDay: document.getElementById("dev-next-day"),
    devResetTears: document.getElementById("dev-reset-tears"),
    devTestNotif: document.getElementById("dev-test-notif"),
    morningBanner: document.getElementById("morning-banner"),
    morningBannerText: document.getElementById("morning-banner-text"),
    morningBannerClose: document.getElementById("morning-banner-close"),
    toast: document.getElementById("toast"),
  };

  // アプリ状態
  let state = {
    eventName: "",
    startDate: "",
    deadlineDate: "",
    tornCount: 0,
    lastTornDate: "",
    morningNotifEnabled: true,
    lastNotifiedDate: "",
    viewMode: "zoom", // "zoom" (1枚拡大) | "overview" (花全体)
    devMode: false,
    freeTear: true,
  };

  let cameraRotationDeg = 0;
  let toastTimer = null;
  let centerTapTimes = [];
  let isTearing = false;

  // ========== 日付ユーティリティ ==========
  function toDateStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function todayStr() {
    return toDateStr(new Date());
  }

  function parseDateStr(str) {
    const [y, m, d] = str.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function addDaysStr(str, days) {
    const dt = parseDateStr(str);
    dt.setDate(dt.getDate() + days);
    return toDateStr(dt);
  }

  function diffDays(startStr, endStr) {
    const a = parseDateStr(startStr);
    const b = parseDateStr(endStr);
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function formatJpDate(str) {
    const dt = parseDateStr(str);
    return {
      md: `${dt.getMonth() + 1}月${dt.getDate()}日`,
      dow: WEEKDAYS_JA[dt.getDay()],
    };
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function normalizeAngleDelta(target, current) {
    let delta = ((target - current + 180) % 360 + 360) % 360 - 180;
    return current + delta;
  }

  // ========== 永続化 ==========
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.eventName || !parsed.startDate || !parsed.deadlineDate) {
        return false;
      }
      state = { ...state, ...parsed };
      return true;
    } catch {
      return false;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // localStorageが使えない環境は無視
    }
  }

  // ========== 計算ロジック ==========
  function getTotalDays() {
    if (!state.startDate || !state.deadlineDate) return 1;
    return Math.max(1, diffDays(state.startDate, state.deadlineDate) + 1);
  }

  function syncCalendarProgressIfNeeded() {
    if (!state.startDate || !state.deadlineDate) return;
    if (state.devMode && state.freeTear) return;

    const total = getTotalDays();
    const today = todayStr();
    const daysElapsed = clamp(diffDays(state.startDate, today), 0, total - 1);
    if (state.tornCount < daysElapsed) {
      state.tornCount = daysElapsed;
      saveState();
    }
  }

  function getActiveDateStr() {
    const total = getTotalDays();
    const idx = clamp(state.tornCount, 0, total - 1);
    return addDaysStr(state.startDate, idx);
  }

  function getRemainingPetalsCount() {
    return Math.max(1, getTotalDays() - state.tornCount);
  }

  function canTearCurrentPetal() {
    const remaining = getRemainingPetalsCount();
    if (remaining <= 1) return false; // 当日は最後の1枚（ビックリマーク）
    if (state.devMode && state.freeTear) return true;
    return state.lastTornDate !== todayStr();
  }

  /**
   * 残り枚数に応じた花びら配置を計算する（時計回り・最後が真上0度・最大2周28枚）
   * @returns {Array<{indexOffset:number, ring:'inner'|'outer', angleDeg:number, isActive:boolean, isEventDay:boolean}>}
   */
  function computeVisiblePetals() {
    const remaining = getRemainingPetalsCount();
    const visibleCount = Math.min(remaining, MAX_VISIBLE_PETALS);
    const innerCount = Math.min(visibleCount, INNER_MAX);
    const outerCount = Math.max(0, visibleCount - INNER_MAX);

    const petals = [];

    // 1. 外周リング（2周目・奥側）: まず外周から時計回りに減る
    for (let i = 0; i < outerCount; i++) {
      const idxFromEndOfOuter = outerCount - 1 - i;
      const angleDeg = -idxFromEndOfOuter * 22.5 - 15;
      petals.push({
        indexOffset: i,
        ring: "outer",
        angleDeg,
        isActive: i === 0,
        isEventDay: false,
      });
    }

    // 2. 内周リング（1周目・手前側）: 最後は必ず真上(0度)が残るように時計回り配置
    for (let j = 0; j < innerCount; j++) {
      const globalIdx = outerCount + j;
      const idxFromFinal = innerCount - 1 - j;
      const angleDeg = -idxFromFinal * 30;
      petals.push({
        indexOffset: globalIdx,
        ring: "inner",
        angleDeg,
        isActive: globalIdx === 0,
        isEventDay: remaining === 1 && globalIdx === 0,
      });
    }

    return petals;
  }

  // ========== SVG描画ヘルパー ==========
  function createSvgEl(tag, attrs = {}) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    return node;
  }

  /**
   * ガーベラ・ピンクデイジー系の柔らかい涙型花びらパス
   * 中心(0,0)から上方向(-y)へ伸びる。イベント当日は「!」になるよう少し浮かせて細身の丸い先端にする。
   */
  function buildPetalPath(ring, isEventDay) {
    if (isEventDay) {
      // ビックリマーク「!」の上部パーツとして美しいシルエット
      return [
        "M 0 -54",
        "C 14 -54, 29 -118, 29 -162",
        "C 29 -188, 16 -202, 0 -202",
        "C -16 -202, -29 -188, -29 -162",
        "C -29 -118, -14 -54, 0 -54 Z",
      ].join(" ");
    }

    if (ring === "outer") {
      return [
        "M 0 -34",
        "C 16 -46, 31 -124, 30 -168",
        "C 29 -193, 15 -204, 0 -204",
        "C -15 -204, -29 -193, -30 -168",
        "C -31 -124, -16 -46, 0 -34 Z",
      ].join(" ");
    }

    return [
      "M 0 -26",
      "C 15 -38, 30 -112, 29 -152",
      "C 28 -175, 14 -186, 0 -186",
      "C -14 -186, -28 -175, -29 -152",
      "C -30 -112, -15 -38, 0 -26 Z",
    ].join(" ");
  }

  function createPetalGroup(petal, activeDateLabel) {
    const g = createSvgEl("g", {
      class: `petal-group ${petal.isActive ? "petal-active-group" : ""} ${petal.isEventDay ? "petal-event-bang" : ""}`,
      transform: `rotate(${petal.angleDeg})`,
    });

    let fillUrl = petal.ring === "outer" ? "url(#petalOuterGrad)" : "url(#petalInnerGrad)";
    if (petal.isActive) fillUrl = "url(#petalActiveGrad)";
    if (petal.isEventDay) fillUrl = "url(#petalEventGrad)";

    const path = createSvgEl("path", {
      d: buildPetalPath(petal.ring, petal.isEventDay),
      fill: fillUrl,
      class: "petal-outline",
      filter: petal.isActive ? "url(#activeShadow)" : "url(#softShadow)",
    });
    g.appendChild(path);

    // 優しい花びらの葉脈（スジ）
    const veinTop = petal.isEventDay ? -180 : petal.ring === "outer" ? -182 : -166;
    const veinBot = petal.isEventDay ? -70 : -52;
    const vein1 = createSvgEl("path", {
      d: `M 0 ${veinBot} Q 0 ${(veinBot + veinTop) / 2} 0 ${veinTop}`,
      class: "petal-vein",
      opacity: petal.isActive ? "0.35" : "0.55",
    });
    const vein2 = createSvgEl("path", {
      d: `M -5 ${veinBot - 10} Q -11 ${(veinBot + veinTop) / 2} -12 ${veinTop + 18}`,
      class: "petal-vein",
      opacity: "0.35",
    });
    const vein3 = createSvgEl("path", {
      d: `M 5 ${veinBot - 10} Q 11 ${(veinBot + veinTop) / 2} 12 ${veinTop + 18}`,
      class: "petal-vein",
      opacity: "0.35",
    });
    g.appendChild(vein1);
    g.appendChild(vein2);
    g.appendChild(vein3);

    // 今日の日付テキスト（アクティブな花びらに表示）
    if (petal.isActive) {
      const textY = petal.isEventDay ? -136 : petal.ring === "outer" ? -134 : -118;
      const textGroup = createSvgEl("g", {
        class: "petal-date-group",
        id: "active-petal-date-group",
      });

      const mdText = createSvgEl("text", {
        x: "0",
        y: String(textY),
        "text-anchor": "middle",
        class: "petal-date-md",
      });
      mdText.textContent = activeDateLabel.md;

      const dowText = createSvgEl("text", {
        x: "0",
        y: String(textY + 18),
        "text-anchor": "middle",
        class: "petal-date-dow",
      });
      dowText.textContent = activeDateLabel.dow;

      textGroup.appendChild(mdText);
      textGroup.appendChild(dowText);

      if (!petal.isEventDay && canTearCurrentPetal()) {
        const subText = createSvgEl("text", {
          x: "0",
          y: String(textY - 24),
          "text-anchor": "middle",
          class: "petal-date-sub",
        });
        subText.textContent = "ひっぱる";
        textGroup.appendChild(subText);
      }

      g.appendChild(textGroup);
    }

    return g;
  }

  function renderPluckedMarks(petals) {
    el.pluckedMarksLayer.innerHTML = "";
    const remaining = getRemainingPetalsCount();
    if (remaining <= 1) return; // 当日は「!」をくっきり見せるため名残マークを出さない

    // すでに12時位置以外がちぎられている場合、ちぎれた名残の小さながくをそっと表示
    const occupied = new Set(petals.filter((p) => p.ring === "inner").map((p) => ((p.angleDeg % 360) + 360) % 360));
    for (let deg = 0; deg < 360; deg += 30) {
      if (!occupied.has(deg) && state.tornCount > 0) {
        const mark = createSvgEl("ellipse", {
          cx: "0",
          cy: "-41",
          rx: "5.5",
          ry: "3",
          fill: "#f1bacb",
          opacity: "0.45",
          transform: `rotate(${deg})`,
        });
        el.pluckedMarksLayer.appendChild(mark);
      }
    }
  }

  function renderFlower() {
    if (!state.eventName) return;

    syncCalendarProgressIfNeeded();

    const total = getTotalDays();
    const remaining = getRemainingPetalsCount();
    const isEventDay = remaining === 1;
    const activeDate = getActiveDateStr();
    const activeDateLabel = formatJpDate(activeDate);
    const petals = computeVisiblePetals();
    const activePetal = petals.find((p) => p.isActive) || petals[0];

    // 上部ピル更新
    el.eventPill.classList.remove("hidden");
    el.eventPillName.textContent = state.eventName;
    el.eventPillCount.textContent = isEventDay ? "今日が当日！" : `あと${remaining - 1}日`;

    // ステージ状態クラス
    el.stage.classList.toggle("event-day-mode", isEventDay);
    el.eventDayBanner.classList.toggle("hidden", !isEventDay);

    if (isEventDay) {
      el.eventDayMessage.textContent = `今日は「${state.eventName}」`;
      el.eventDayDate.textContent = `${activeDateLabel.md}（${activeDateLabel.dow}）`;
    }

    // 28日超の場合の補足表示
    if (remaining > MAX_VISIBLE_PETALS) {
      el.overflowBadge.textContent = `+${remaining - MAX_VISIBLE_PETALS}`;
    } else {
      el.overflowBadge.textContent = "";
    }

    // レイヤー描画
    el.outerLayer.innerHTML = "";
    el.innerLayer.innerHTML = "";
    el.activeLayer.innerHTML = "";
    renderPluckedMarks(petals);

    for (const p of petals) {
      if (p.isActive) continue;
      const node = createPetalGroup(p, activeDateLabel);
      if (p.ring === "outer") {
        el.outerLayer.appendChild(node);
      } else {
        el.innerLayer.appendChild(node);
      }
    }

    const activeNode = createPetalGroup(activePetal, activeDateLabel);
    if (!canTearCurrentPetal() && !isEventDay) {
      activeNode.classList.add("locked");
    }
    if (state.viewMode === "overview" && activePetal.ring === "outer") {
      el.outerLayer.appendChild(activeNode);
    } else {
      el.activeLayer.appendChild(activeNode);
    }

    // アクティブ花びらのドラッグ設定（拡大表示中または全体表示中でも引けるように）
    if (!isEventDay) {
      attachActivePetalDrag(activeNode, activePetal);
    }

    // カメラ位置（寄り / 引き / 当日ビックリマーク）
    updateCamera(activePetal.angleDeg, isEventDay);

    // 全体表示中は花びらの文字が小さいので薄く隠す（寄り＆当日時ははっきり表示）
    const dateGroup = document.getElementById("active-petal-date-group");
    if (dateGroup) {
      dateGroup.style.opacity = state.viewMode === "overview" && !isEventDay ? "0" : "1";
    }

    // 切り替えボタンのアイコン更新
    const showOverviewIcon = state.viewMode === "zoom";
    el.iconZoomOut.classList.toggle("hidden", !showOverviewIcon);
    el.iconZoomIn.classList.toggle("hidden", showOverviewIcon);

    // 下部ヒント文
    updateHintText(isEventDay, activeDateLabel, total);
  }

  function updateCamera(activeAngleDeg, isEventDay) {
    if (isEventDay) {
      // 当日は「!」全体がしっかり画面中央に収まるフレーミング
      cameraRotationDeg = normalizeAngleDelta(0, cameraRotationDeg);
      const scale = state.viewMode === "zoom" ? 1.24 : 1.02;
      const ty = state.viewMode === "zoom" ? 56 : 22;
      el.camera.style.transform = `translateY(${ty}px) scale(${scale})`;
      el.svg.style.transform = `rotate(${cameraRotationDeg}deg)`;
      return;
    }

    if (state.viewMode === "overview") {
      // 引き（花全体）: 真上を0度に戻す
      cameraRotationDeg = normalizeAngleDelta(0, cameraRotationDeg);
      el.camera.style.transform = "translateY(0px) scale(1)";
      el.svg.style.transform = `rotate(${cameraRotationDeg}deg)`;
    } else {
      // 寄り（アクティブな1枚が常に上中央に大きく映る）
      const targetRot = -activeAngleDeg;
      cameraRotationDeg = normalizeAngleDelta(targetRot, cameraRotationDeg);
      el.camera.style.transform = "translateY(112px) scale(1.74)";
      el.svg.style.transform = `rotate(${cameraRotationDeg}deg)`;
    }
  }

  function updateHintText(isEventDay, activeDateLabel, totalDays) {
    if (isEventDay) {
      el.stageHint.innerHTML = "";
      return;
    }

    if (state.viewMode === "overview") {
      el.stageHint.innerHTML = `<span class="stage-hint-badge">全体表示中（全${totalDays}日） ・ 右下ボタンまたは花びらタップで拡大</span>`;
      return;
    }

    if (canTearCurrentPetal()) {
      el.stageHint.innerHTML = `<span class="stage-hint-badge">花びらをドラッグしてちぎると次の日へ進みます</span>`;
    } else {
      el.stageHint.innerHTML = `<span class="stage-hint-badge">今日はちぎりました ・ ${activeDateLabel.md}にめくれます</span>`;
    }
  }

  // ========== ドラッグでちぎる＆ハラハラ落ちるアニメーション ==========
  function attachActivePetalDrag(activeNode, petalInfo) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let lastTime = 0;
    let velX = 0;
    let velY = 0;
    let moved = false;

    const baseTransform = `rotate(${petalInfo.angleDeg})`;

    const onPointerDown = (e) => {
      if (isTearing) return;
      if (e.button !== undefined && e.button !== 0) return;

      // 全体表示時にアクティブ花びらをタップ/クリックしたら拡大へ
      if (state.viewMode === "overview") {
        startX = e.clientX;
        startY = e.clientY;
        moved = false;
        dragging = true;
        activeNode.setPointerCapture(e.pointerId);
        return;
      }

      if (!canTearCurrentPetal()) {
        activeNode.classList.remove("locked-shake");
        void activeNode.offsetWidth;
        activeNode.classList.add("locked-shake");
        showToast("今日の花びらはちぎりました（また明日）");
        return;
      }

      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      lastTime = performance.now();
      velX = 0;
      velY = 0;

      activeNode.classList.add("dragging");
      activeNode.style.transition = "none";
      activeNode.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e) => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const dist = Math.hypot(dx, dy);
      if (dist > 6) moved = true;

      if (state.viewMode === "overview") return;

      const now = performance.now();
      const dt = Math.max(8, now - lastTime);
      velX = (e.clientX - lastX) / dt;
      velY = (e.clientY - lastY) / dt;
      lastX = e.clientX;
      lastY = e.clientY;
      lastTime = now;

      // 花の中心回転を差し引いたローカル方向の引っ張り感
      const pullX = clamp(dx * 0.32, -52, 52);
      const pullY = clamp(dy * 0.32, -62, 52);
      const tilt = clamp(dx * 0.14, -22, 22);
      const stretch = 1 + Math.min(dist, 130) / 720;

      activeNode.setAttribute(
        "transform",
        `${baseTransform} translate(${pullX.toFixed(1)}, ${pullY.toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(1, ${stretch.toFixed(3)})`
      );

      // 大きく引っ張ったら即ちぎれる
      if (dist > 125) {
        finishDrag(e, true, dx, dy, tilt);
      }
    };

    const finishDrag = (e, forceTear, dx, dy, tilt) => {
      if (!dragging) return;
      dragging = false;
      activeNode.classList.remove("dragging");

      try {
        activeNode.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      if (state.viewMode === "overview") {
        if (!moved) {
          state.viewMode = "zoom";
          saveState();
          renderFlower();
        }
        return;
      }

      const dist = Math.hypot(dx, dy);
      const speed = Math.hypot(velX, velY);
      const shouldTear = forceTear || dist > 68 || (dist > 34 && speed > 0.55);

      if (shouldTear) {
        performTear(activeNode, petalInfo, dx, dy, tilt, velX, velY);
      } else {
        // スプリングで元に戻る
        activeNode.style.transition = "transform 0.34s cubic-bezier(0.22, 1.35, 0.36, 1)";
        activeNode.setAttribute("transform", baseTransform);
      }
    };

    activeNode.addEventListener("pointerdown", onPointerDown);
    activeNode.addEventListener("pointermove", onPointerMove);
    activeNode.addEventListener("pointerup", (e) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const tilt = clamp(dx * 0.14, -22, 22);
      finishDrag(e, false, dx, dy, tilt);
    });
    activeNode.addEventListener("pointercancel", (e) => {
      finishDrag(e, false, 0, 0, 0);
    });
  }

  function performTear(activeNode, petalInfo, dx, dy, tilt, velX, velY) {
    if (isTearing) return;
    isTearing = true;

    // 画面上の現在位置を取得して落下アニメーションを生成
    const rect = activeNode.getBoundingClientRect();
    const stageRect = el.stage.getBoundingClientRect();
    const centerX = rect.left - stageRect.left + rect.width / 2;
    const centerY = rect.top - stageRect.top + rect.height / 2;

    spawnFallingPetal(centerX, centerY, rect.width, rect.height, petalInfo.ring, tilt, dx, dy, velX, velY);

    // 本体の花びらはすぐ消す
    activeNode.style.opacity = "0";
    activeNode.style.pointerEvents = "none";

    // 状態を次の日へ進める
    state.tornCount = Math.min(getTotalDays() - 1, state.tornCount + 1);
    if (!(state.devMode && state.freeTear)) {
      state.lastTornDate = todayStr();
    }
    saveState();

    // 余韻を残してから次の花びらへ滑らかに遷移
    setTimeout(() => {
      isTearing = false;
      renderFlower();
    }, 340);
  }

  /**
   * 画面座標でハラハラ舞い落ちるアニメーション
   */
  function spawnFallingPetal(x, y, width, height, ring, initialTilt, dx, dy, velX, velY) {
    const svg = createSvgEl("svg", {
      viewBox: "-42 -212 84 196",
      class: "falling-petal",
    });

    const pWidth = clamp(width * 0.92, 54, 118);
    const pHeight = clamp(height * 0.96, 130, 260);
    svg.style.width = `${pWidth}px`;
    svg.style.height = `${pHeight}px`;

    const fill = ring === "outer" ? "#F7B3C7" : "#FFC2D4";
    const path = createSvgEl("path", {
      d: buildPetalPath(ring, false),
      fill,
      stroke: "rgba(232, 138, 168, 0.55)",
      "stroke-width": "1.2",
    });
    svg.appendChild(path);
    el.fallingLayer.appendChild(svg);

    let px = x - pWidth / 2;
    let py = y - pHeight / 2;
    let vx = clamp(velX * 11 + dx * 0.025, -4.5, 4.5);
    let vy = clamp(velY * 8 + dy * 0.015, -2.5, 2.5);
    let rotZ = initialTilt;
    let rotSpeed = (dx >= 0 ? 1 : -1) * (0.9 + Math.random() * 1.1);
    let age = 0;
    const swayPhase = Math.random() * Math.PI * 2;
    const flutterSpeed = 0.085 + Math.random() * 0.035;
    const stageH = el.stage.clientHeight || 720;

    function tick() {
      age += 1;
      vy = Math.min(vy + 0.085, 3.2); // ふんわりした落下速度
      vx *= 0.985;
      const swayX = Math.sin(age * 0.065 + swayPhase) * 1.35;
      px += vx + swayX;
      py += vy;
      rotZ += rotSpeed + Math.cos(age * 0.07 + swayPhase) * 0.7;

      const flipX = 0.42 + 0.58 * Math.abs(Math.cos(age * flutterSpeed));
      const tiltX = Math.sin(age * flutterSpeed * 0.8) * 18;
      const progress = clamp((py - (stageH - 220)) / 180, 0, 1);
      const opacity = 1 - progress;

      svg.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) rotate(${rotZ.toFixed(1)}deg) scaleX(${flipX.toFixed(3)}) skewY(${(tiltX * 0.25).toFixed(1)}deg)`;
      svg.style.opacity = opacity.toFixed(3);

      if (py < stageH + 140 && opacity > 0.02) {
        requestAnimationFrame(tick);
      } else {
        svg.remove();
      }
    }

    requestAnimationFrame(tick);
  }

  // ========== 開発者モード（花の中心を5回連続タップ） ==========
  function handleCenterTap() {
    el.centerGroup.classList.add("tap-pulse");
    setTimeout(() => el.centerGroup.classList.remove("tap-pulse"), 140);

    const now = Date.now();
    centerTapTimes = centerTapTimes.filter((t) => now - t < 1800);
    centerTapTimes.push(now);

    if (centerTapTimes.length >= 5) {
      centerTapTimes = [];
      state.devMode = !state.devMode;
      if (state.devMode) {
        state.freeTear = true;
      }
      saveState();
      syncDevPanel();
      renderFlower();
      showToast(state.devMode ? "開発者モードをONにしました" : "開発者モードをOFFにしました");
    }
  }

  function syncDevPanel() {
    el.devPanel.classList.toggle("hidden", !state.devMode);
    el.devFreeTear.checked = Boolean(state.freeTear);
  }

  // ========== 朝の通知 ==========
  function buildMorningNotificationText() {
    if (!state.eventName) return "おはようございます。今日も花びらを1枚めくりましょう。";
    const remaining = getRemainingPetalsCount();
    const activeLabel = formatJpDate(getActiveDateStr());
    if (remaining <= 1) {
      return `おはようございます！今日は「${state.eventName}」の日です（${activeLabel.md} ${activeLabel.dow}）`;
    }
    return `おはようございます！「${state.eventName}」まであと${remaining - 1}日（${activeLabel.md} ${activeLabel.dow}）`;
  }

  async function triggerMorningNotification({ isTest = false } = {}) {
    const message = buildMorningNotificationText();

    // 1. 画面内バナー通知（環境に関わらず必ず見られる）
    el.morningBannerText.textContent = message;
    el.morningBanner.classList.remove("hidden");

    // 2. ブラウザWeb通知（許可されていればOS通知も発火）
    if ("Notification" in window) {
      try {
        if (Notification.permission === "default") {
          await Notification.requestPermission();
        }
        if (Notification.permission === "granted") {
          new Notification("花びら日めくりカレンダー", {
            body: message,
            tag: isTest ? `petal-test-${Date.now()}` : `petal-morning-${todayStr()}`,
          });
        }
      } catch {
        // file:// などで通知APIが制限されている場合は画面内バナーのみで動作
      }
    }
  }

  function checkScheduledMorningNotification() {
    if (!state.eventName || !state.morningNotifEnabled) return;
    const now = new Date();
    const today = todayStr();
    // 朝8時以降かつ当日未通知なら1日1回通知
    if (now.getHours() >= 8 && state.lastNotifiedDate !== today) {
      state.lastNotifiedDate = today;
      saveState();
      triggerMorningNotification({ isTest: false });
    }
  }

  // ========== セットアップ画面 ==========
  function updateSetupPreviewHint() {
    const deadline = el.inputDeadline.value;
    if (!deadline) {
      el.previewDaysHint.textContent = "";
      return;
    }
    const diff = diffDays(todayStr(), deadline);
    if (diff < 0) {
      el.previewDaysHint.textContent = "今日以降の日付を選んでください";
    } else if (diff === 0) {
      el.previewDaysHint.textContent = "今日が当日（花びら1枚・ビックリマーク）になります";
    } else {
      const petals = diff + 1;
      const ringNote = petals > 12 ? "（二周構成の花が咲きます）" : "";
      el.previewDaysHint.textContent = `今日から当日まで ${petals}枚 の花びらが咲きます${ringNote}`;
    }
  }

  function openSetup(canCancel) {
    const today = todayStr();
    el.inputDeadline.min = today;
    el.inputEventName.value = state.eventName || "";
    el.inputDeadline.value = state.deadlineDate && state.deadlineDate >= today
      ? state.deadlineDate
      : addDaysStr(today, 5);
    el.inputMorningNotif.checked = state.morningNotifEnabled !== false;
    el.setupCancelBtn.classList.toggle("hidden", !canCancel);
    updateSetupPreviewHint();
    el.setupOverlay.classList.remove("hidden");
  }

  function closeSetup() {
    el.setupOverlay.classList.add("hidden");
  }

  // ========== トースト ==========
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.classList.add("hidden");
    }, 2200);
  }

  // ========== イベント登録 ==========
  function bindEvents() {
    el.viewToggleBtn.addEventListener("click", () => {
      state.viewMode = state.viewMode === "zoom" ? "overview" : "zoom";
      saveState();
      renderFlower();
    });

    el.openSetupBtn.addEventListener("click", () => {
      openSetup(Boolean(state.eventName));
    });

    el.setupCancelBtn.addEventListener("click", () => {
      closeSetup();
    });

    el.inputDeadline.addEventListener("input", updateSetupPreviewHint);

    el.setupForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = el.inputEventName.value.trim();
      const deadline = el.inputDeadline.value;
      if (!name || !deadline) return;

      const today = todayStr();
      if (diffDays(today, deadline) < 0) {
        showToast("今日以降の日付を選んでください");
        return;
      }

      state.eventName = name;
      state.startDate = today;
      state.deadlineDate = deadline;
      state.tornCount = 0;
      state.lastTornDate = "";
      state.morningNotifEnabled = el.inputMorningNotif.checked;
      state.viewMode = "zoom";
      cameraRotationDeg = 0;
      saveState();

      if (state.morningNotifEnabled && "Notification" in window && Notification.permission === "default") {
        try {
          await Notification.requestPermission();
        } catch {
          // ignore
        }
      }

      closeSetup();
      renderFlower();
    });

    // 花芯5回タップで開発者モード
    el.centerGroup.addEventListener("click", handleCenterTap);
    el.centerGroup.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handleCenterTap();
      }
    });

    // 開発者モードUI
    el.devCloseBtn.addEventListener("click", () => {
      state.devMode = false;
      saveState();
      syncDevPanel();
      renderFlower();
    });

    el.devFreeTear.addEventListener("change", () => {
      state.freeTear = el.devFreeTear.checked;
      saveState();
      renderFlower();
    });

    el.devPrevDay.addEventListener("click", () => {
      if (state.tornCount > 0) {
        state.tornCount -= 1;
        saveState();
        renderFlower();
      } else {
        showToast("最初の日です");
      }
    });

    el.devNextDay.addEventListener("click", () => {
      const maxTorn = getTotalDays() - 1;
      if (state.tornCount < maxTorn) {
        state.tornCount += 1;
        saveState();
        renderFlower();
      } else {
        showToast("すでに当日です");
      }
    });

    el.devResetTears.addEventListener("click", () => {
      state.tornCount = 0;
      state.lastTornDate = "";
      saveState();
      renderFlower();
      showToast("最初の花びらに戻しました");
    });

    el.devTestNotif.addEventListener("click", () => {
      triggerMorningNotification({ isTest: true });
    });

    el.morningBannerClose.addEventListener("click", () => {
      el.morningBanner.classList.add("hidden");
    });
  }

  // ========== 初期化 ==========
  function init() {
    bindEvents();
    const hasSaved = loadState();
    syncDevPanel();

    if (hasSaved) {
      renderFlower();
      checkScheduledMorningNotification();
    } else {
      openSetup(false);
    }

    setInterval(checkScheduledMorningNotification, 60000);
  }

  init();
})();
