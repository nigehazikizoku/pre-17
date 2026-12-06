// 「！引き抜き」最小プロトタイプ
// ページ内のテキストの「！」「!」を <span class="excl-pull"> に置き換え、
// バネ物理で掴んで引っ張れるようにする。
// - 少し引っ張って離す  -> ぷるるんと揺れて元の位置に戻る（減衰の小さいバネ）
// - 120px以上引っ張って離す -> 「引き抜けた」状態になり、その場でぷるるんして留まる
// - Escキー or 引き抜いた「！」をダブルクリック -> リセット
(() => {
  if (window.__exclPullLoaded) return;
  window.__exclPullLoaded = true;

  const PULL_THRESHOLD = 120; // px。これ以上引っ張って離すと引き抜ける
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "NOSCRIPT", "CODE", "PRE"]);

  // ---------- バネで動く「！」1個分の状態 ----------
  function makeSpringMark(el) {
    const s = {
      el,
      x: 0, y: 0,          // 現在の変位
      vx: 0, vy: 0,        // 速度
      tx: 0, ty: 0,        // バネの目標位置
      dragging: false,
      pulled: false,
      startX: 0, startY: 0,       // ドラッグ開始時のマウス座標
      baseX: 0, baseY: 0,         // ドラッグ開始時の変位
      raf: null,
    };

    function step() {
      // ドラッグ中は硬めのバネで追従、離した後は弱い減衰でぷるるん
      const stiffness = s.dragging ? 0.35 : 0.09;
      const damping = s.dragging ? 0.55 : 0.86; // 1に近いほど揺れが長く続く
      s.vx = (s.vx + (s.tx - s.x) * stiffness) * damping;
      s.vy = (s.vy + (s.ty - s.y) * stiffness) * damping;
      s.x += s.vx;
      s.y += s.vy;

      // 引っ張り量に応じて潰し・伸ばし・傾けを付ける
      const stretch = Math.hypot(s.x, s.y);
      const angle = Math.atan2(s.y, s.x);
      const amount = Math.min(stretch / 220, 0.45);
      const scaleAlong = 1 + amount;        // 引っ張る方向に伸びる
      const scaleAcross = 1 - amount * 0.55; // 直交方向は細くなる
      el.style.transform =
        `translate(${s.x}px, ${s.y}px) rotate(${angle}rad) ` +
        `scale(${scaleAlong}, ${scaleAcross}) rotate(${-angle}rad)`;

      const moving = Math.abs(s.vx) + Math.abs(s.vy) > 0.05;
      const away = Math.hypot(s.tx - s.x, s.ty - s.y) > 0.5;
      if (s.dragging || moving || away) {
        s.raf = requestAnimationFrame(step);
      } else {
        s.raf = null;
        if (!s.pulled) el.style.transform = "";
      }
    }
    function kick() {
      if (!s.raf) s.raf = requestAnimationFrame(step);
    }
    s.kick = kick;

    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      s.dragging = true;
      s.startX = e.clientX;
      s.startY = e.clientY;
      s.baseX = s.tx;
      s.baseY = s.ty;
      kick();
    });

    el.addEventListener("pointermove", (e) => {
      if (!s.dragging) return;
      s.tx = s.baseX + (e.clientX - s.startX);
      s.ty = s.baseY + (e.clientY - s.startY);
    });

    function release() {
      if (!s.dragging) return;
      s.dragging = false;
      const dist = Math.hypot(s.tx, s.ty);
      if (!s.pulled && dist >= PULL_THRESHOLD) {
        // 引き抜けた：目標位置を今の場所に固定し、赤くする
        s.pulled = true;
        el.classList.add("excl-pulled");
      } else if (!s.pulled) {
        // 抜けなかった：元の位置へぷるるんと戻る
        s.tx = 0;
        s.ty = 0;
      }
      kick();
    }
    el.addEventListener("pointerup", release);
    el.addEventListener("pointercancel", release);

    el.addEventListener("dblclick", (e) => {
      e.preventDefault();
      s.reset();
    });

    s.reset = () => {
      s.pulled = false;
      el.classList.remove("excl-pulled");
      s.tx = 0;
      s.ty = 0;
      kick();
    };
    return s;
  }

  // ---------- テキスト内の「！」を置き換える ----------
  const marks = [];
  function wrapTextNode(node) {
    const text = node.nodeValue;
    if (!/[!！]/.test(text)) return;
    const frag = document.createDocumentFragment();
    text.split(/([!！])/).forEach((part) => {
      if (part === "!" || part === "！") {
        const span = document.createElement("span");
        span.className = "excl-pull";
        span.textContent = part;
        span.title = "ドラッグで引っ張れます。ダブルクリックで戻ります";
        frag.appendChild(span);
        marks.push(makeSpringMark(span));
      } else if (part) {
        frag.appendChild(document.createTextNode(part));
      }
    });
    node.parentNode.replaceChild(frag, node);
  }

  function scan(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || SKIP_TAGS.has(p.tagName) || p.isContentEditable) return NodeFilter.FILTER_REJECT;
        if (p.closest(".excl-pull")) return NodeFilter.FILTER_REJECT;
        return /[!！]/.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(wrapTextNode);
  }

  scan(document.body);

  // Escで全部リセット
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") marks.forEach((m) => m.reset());
  });

  console.log(`[excl-pull] ${marks.length} 個の「！」を掴めるようにしました`);
})();
