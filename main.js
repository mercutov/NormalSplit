/*************************************************************************
 * Split Stack — Premiere Pro UXP panel
 * Stacked multicam clips + Crop + Transform
 **************************************************************************/

const ppro = require("premierepro");
const { getStackBandBounds, inferStackDivider, buildVerticalTriple, inferVerticalTriple, buildHorizontalTriple, detectHorizontalTriple, inferHorizontalTriple,
  getMultiLayout, buildMultiCrops, inferMultiCrops } = require("./split-layouts.js");

const GAP_PX_DEFAULT = 10;
const GAP_PX_MIN = 0;
const GAP_PX_MAX = 40;
const SETTINGS_KEY = "splitStack.settings.v2";
const CLIPBOARD_KEY = "splitStack.clipboard.v1";

let gapPx = GAP_PX_DEFAULT;
/** @type {null | { layout: string, gapPx: number, stackDividerPercent?: number, panels: Array<{ crop: object, transform: object|null }> }} */
let splitClipboard = null;

// Кандидаты; если не сработают — ищем через getMatchNames()/getDisplayNames()
const CROP_MATCH_CANDIDATES = [
  "AE.ADBE AECrop",
  "AE.ADBE Crop",
  "PR.ADBE Crop",
  "ADBE Crop",
];
const TRANSFORM_MATCH_CANDIDATES = [
  "AE.ADBE Geometry2",
  "AE.ADBE Geometry",
  "PR.ADBE Transform",
  "AE.ADBE Transform",
];

/** Встроенный Motion клипа — для стеков в вертикальном кадре */
const MOTION_MATCH_CANDIDATES = [
  "AE.ADBE Motion",
  "ADBE Motion",
  "PR.ADBE Motion",
];

const CROP_DISPLAY_HINTS = ["crop", "кадрир"];
const TRANSFORM_DISPLAY_HINTS = ["transform", "трансформ", "geometry", "геометр"];

let resolvedCropMatchName = null;
let resolvedTransformMatchName = null;
let knownMatchNames = null;
let knownDisplayNames = null;
let lastLayout = null;

const CROP_PARAM_ALIASES = {
  left: ["Left", "Слева", "Left (%)"],
  top: ["Top", "Сверху", "Top (%)"],
  right: ["Right", "Справа", "Right (%)"],
  bottom: ["Bottom", "Снизу", "Bottom (%)"],
};

const TRANSFORM_PARAM_ALIASES = {
  position: ["Position", "Положение", "Позиция"],
  scale: ["Scale", "Scale Height", "Масштаб", "Масштаб по высоте"],
  scaleWidth: ["Scale Width", "Масштаб по ширине", "Width"],
  uniform: ["Uniform Scale", "Одинаковый масштаб", "Uniform Scales"],
};

const statusEl = document.getElementById("status");
const gapTrack = document.getElementById("gapTrack");
const gapFill = document.getElementById("gapFill");
const gapThumb = document.getElementById("gapThumb");
const gapNum = document.getElementById("gapNum");
const gapValue = document.getElementById("gapValue");
const tabSplit = document.getElementById("tabSplit");
const tabSettings = document.getElementById("tabSettings");
const pageSplit = document.getElementById("pageSplit");
const pageSettings = document.getElementById("pageSettings");

const BAR_PERCENT_MIN = 5;
const BAR_PERCENT_MAX = 95;
const TF_POS_MIN = -2000;
const TF_POS_MAX = 2000;
// Чем меньше делитель — тем сильнее сдвиг на единицу слайдера (0.5±10 при ±2000)
const TF_POS_UNIT = 280;
// >1: больше трека на мелкие правки у центра, края всё ещё ±2000
const TF_POS_SLIDER_GAMMA = 2.8;
const TF_SCALE_MIN = 1;
// Стеки в вертикальном кадре (16:9 → 9:16) часто требуют ~300%+
const TF_SCALE_MAX = 400;

let activeCount = 2;
/** "landscape" = горизонт (бок о бок), "portrait" = вертикаль (стеки полос) */
let contentOrient = "landscape";
let bar2 = 50;
let barStack2 = 50;
let bar3V = 50;
let bar3H = 50;
let bar3Center = 100/3;
let layout3 = "triple";
const TRIPLE_LAYOUTS = ["triple","tripleLeft","tripleRight","tripleTop","tripleBottom"];
let bar4V = 50;
let bar4H = 50;
let bar4Center = 100/3;
let bar5V = 50;
let bar5H = 50;
let bar5TopCenter = 100/3;
let bar6H = 50;
let multiLayout4 = "quad";
let multiLayout5 = "fiveHeroLeft";
let multiLayout6 = "sixGrid";
let isDraggingGap = false;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (data && Number.isFinite(Number(data.gapPx))) {
      gapPx = clamp(Math.round(Number(data.gapPx)), GAP_PX_MIN, GAP_PX_MAX);
    }
    if (data && Number.isFinite(Number(data.activeCount))) {
      const c = Math.round(Number(data.activeCount));
      if (c >= 2 && c <= 6) activeCount = c;
    }
    if (data && (data.contentOrient === "landscape" || data.contentOrient === "portrait")) {
      contentOrient = data.contentOrient;
    }
    if (data && Number.isFinite(Number(data.bar2))) bar2 = Number(data.bar2);
    if (data && Number.isFinite(Number(data.barStack2))) barStack2 = clamp(Number(data.barStack2),5,95);
    if (data && Number.isFinite(Number(data.bar3V))) bar3V = Number(data.bar3V);
    else if (data && Number.isFinite(Number(data.bar3))) bar3V = Number(data.bar3);
    if (data && Number.isFinite(Number(data.bar3H))) bar3H = Number(data.bar3H);
    if (data && Number.isFinite(Number(data.bar3Center))) bar3Center = clamp(Number(data.bar3Center),5,95);
    if (data && TRIPLE_LAYOUTS.includes(data.layout3)) layout3 = data.layout3;
    if (data && Number.isFinite(Number(data.bar4V))) bar4V = Number(data.bar4V);
    if (data && Number.isFinite(Number(data.bar4H))) bar4H = Number(data.bar4H);
    if (data && Number.isFinite(Number(data.bar4Center))) bar4Center = clamp(Number(data.bar4Center),5,95);
    if (data && Number.isFinite(Number(data.bar5V))) bar5V = clamp(Number(data.bar5V),20,80);
    if (data && Number.isFinite(Number(data.bar5H))) bar5H = clamp(Number(data.bar5H),20,80);
    if (data && Number.isFinite(Number(data.bar5TopCenter))) bar5TopCenter = clamp(Number(data.bar5TopCenter),5,95);
    if (data && Number.isFinite(Number(data.bar6H))) bar6H = clamp(Number(data.bar6H),20,80);
    if (data && (data.multiLayout4 === "quad" || getMultiLayout(data.multiLayout4)?.count === 4)) multiLayout4 = data.multiLayout4;
    if (data && getMultiLayout(data.multiLayout5)?.count === 5) multiLayout5 = data.multiLayout5;
    if (data && getMultiLayout(data.multiLayout6)?.count === 6) multiLayout6 = data.multiLayout6;
  } catch (_) {
    /* ignore */
  }
}

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        gapPx,
        activeCount,
        contentOrient,
        bar2,
        barStack2,
        bar3V,
        bar3H,
        bar3Center, layout3,
        bar4V,
        bar4H,
        bar4Center,
        bar5V, bar5H, bar5TopCenter, bar6H, multiLayout4, multiLayout5, multiLayout6,
      })
    );
  } catch (_) {
    /* ignore */
  }
}

function syncGapLabels() {
  document.querySelectorAll(".gapLabel").forEach((el) => {
    el.textContent = `${gapPx} px`;
  });
  gapValue.textContent = String(gapPx);
  gapNum.value = String(gapPx);
}

function syncGapUi() {
  const t = (gapPx - GAP_PX_MIN) / (GAP_PX_MAX - GAP_PX_MIN || 1);
  const pct = clamp(t, 0, 1) * 100;
  gapFill.style.width = `${pct}%`;
  gapThumb.style.left = `${pct}%`;
  syncGapLabels();
  gapTrack.setAttribute("aria-valuenow", String(gapPx));
}

function setGapPx(value) {
  gapPx = clamp(Math.round(Number(value)), GAP_PX_MIN, GAP_PX_MAX);
  syncGapUi();
  saveSettings();
}

function showPage(page) {
  const isSplit = page === "split";
  tabSplit.classList.toggle("is-active", isSplit);
  tabSettings.classList.toggle("is-active", !isSplit);
  pageSplit.classList.toggle("is-active", isSplit);
  pageSettings.classList.toggle("is-active", !isSplit);
}

tabSplit.addEventListener("click", () => showPage("split"));
tabSettings.addEventListener("click", () => showPage("settings"));

function setActiveCount(count) {
  activeCount = count;
  document.querySelectorAll(".count-tab").forEach((btn) => {
    const c = Number(btn.getAttribute("data-count"));
    btn.classList.toggle("is-active", c === count);
  });
  document.querySelectorAll(".count-page").forEach((page) => {
    page.classList.toggle(
      "is-active",
      Number(page.getAttribute("data-count-page")) === count
    );
  });
  syncMultiLayoutUi();
  saveSettings();
}

function syncOrientationUi() {
  const isPortrait = contentOrient === "portrait";
  if (isPortrait && activeCount > 4) setActiveCount(4);
  document.body.classList.toggle("is-portrait", isPortrait);
  document.body.classList.toggle("is-landscape", !isPortrait);
  document.querySelectorAll(".orient-tab").forEach((btn) => {
    btn.classList.toggle(
      "is-active",
      btn.getAttribute("data-orient") === contentOrient
    );
  });
  const label2 = document.getElementById("barLabel2");
  const label4V = document.getElementById("barLabel4V");
  if (label2) label2.textContent = "Разделитель";
  syncTripleLayoutUi();
  if (label4V) label4V.textContent = "Вертикальный разделитель";
}

function setContentOrient(orient) {
  if (orient !== "landscape" && orient !== "portrait") return;
  contentOrient = orient;
  syncOrientationUi();
  saveSettings();
  try {
    fitPanelScroll();
  } catch (_) {
    /* ignore */
  }
}

document.querySelectorAll(".count-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    setActiveCount(Number(btn.getAttribute("data-count")));
  });
});

document.querySelectorAll(".orient-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    setContentOrient(btn.getAttribute("data-orient"));
  });
});

function createPercentSlider({
  trackEl,
  fillEl,
  thumbEl,
  numEl,
  valueEl,
  getValue,
  setValue,
  min = BAR_PERCENT_MIN,
  max = BAR_PERCENT_MAX,
}) {
  let dragging = false;

  const paint = () => {
    const v = getValue();
    const t = (v - min) / (max - min);
    const pct = clamp(t, 0, 1) * 100;
    fillEl.style.width = `${pct}%`;
    thumbEl.style.left = `${pct}%`;
    if (valueEl) valueEl.textContent = v.toFixed(1);
    if (numEl) numEl.value = v.toFixed(1);
    trackEl.setAttribute("aria-valuenow",String(v));
  };

  const fromEvent = (event) => {
    const rect = trackEl.getBoundingClientRect();
    if (!rect.width) return getValue();
    const t = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const raw = min + t * (max - min);
    return Math.round(raw * 10) / 10;
  };

  const commit = (v) => {
    setValue(clamp(v, min, max));
    paint();
    saveSettings();
  };

  trackEl.addEventListener("pointerdown", (event) => {
    dragging = true;
    trackEl.classList.add("is-dragging");
    commit(fromEvent(event));
    if (typeof trackEl.setPointerCapture === "function" && event.pointerId != null) {
      try {
        trackEl.setPointerCapture(event.pointerId);
      } catch (_) {
        /* ignore */
      }
    }
    event.preventDefault();
  });
  trackEl.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    commit(fromEvent(event));
  });
  const end = () => {
    dragging = false;
    trackEl.classList.remove("is-dragging");
  };
  trackEl.addEventListener("pointerup", end);
  trackEl.addEventListener("pointercancel", end);
  trackEl.addEventListener("mousedown", (event) => {
    dragging = true;
    trackEl.classList.add("is-dragging");
    commit(fromEvent(event));
  });
  window.addEventListener("mousemove", (event) => {
    if (!dragging) return;
    commit(fromEvent(event));
  });
  window.addEventListener("mouseup", end);

  if (numEl) {
    const applyBarNum = () => {
      const n = Number(String(numEl.value).replace(",", "."));
      if (Number.isFinite(n)) commit(n);
      else paint();
    };
    numEl.addEventListener("change", applyBarNum);
    numEl.addEventListener("blur", applyBarNum);
    numEl.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        applyBarNum();
        numEl.blur();
      }
    });
  }

  paint();
  return { paint };
}

const slider2 = createPercentSlider({
  trackEl: document.getElementById("barTrack2"),
  fillEl: document.getElementById("barFill2"),
  thumbEl: document.getElementById("barThumb2"),
  numEl: document.getElementById("barNum2"),
  valueEl: document.getElementById("barValue2"),
  getValue: () => bar2,
  setValue: (v) => {
    bar2 = v;
  },
});
const slider3V = createPercentSlider({
  trackEl: document.getElementById("barTrack3V"),
  fillEl: document.getElementById("barFill3V"),
  thumbEl: document.getElementById("barThumb3V"),
  numEl: document.getElementById("barNum3V"),
  valueEl: document.getElementById("barValue3V"),
  getValue: () => layout3==="triple"?bar3Center:bar3V,
  setValue: (v) => {
    if (layout3==="triple") bar3Center = v;
    else bar3V = v;
  },
});
const slider3H = createPercentSlider({
  trackEl: document.getElementById("barTrack3H"),
  fillEl: document.getElementById("barFill3H"),
  thumbEl: document.getElementById("barThumb3H"),
  numEl: document.getElementById("barNum3H"),
  valueEl: document.getElementById("barValue3H"),
  getValue: () => bar3H,
  setValue: (v) => {
    bar3H = v;
  },
});
const slider4V = createPercentSlider({
  trackEl: document.getElementById("barTrack4V"),
  fillEl: document.getElementById("barFill4V"),
  thumbEl: document.getElementById("barThumb4V"),
  numEl: document.getElementById("barNum4V"),
  valueEl: document.getElementById("barValue4V"),
  getValue: () => bar4V,
  setValue: (v) => {
    bar4V = v;
  },
});
const slider4H = createPercentSlider({
  trackEl: document.getElementById("barTrack4H"),
  fillEl: document.getElementById("barFill4H"),
  thumbEl: document.getElementById("barThumb4H"),
  numEl: document.getElementById("barNum4H"),
  valueEl: document.getElementById("barValue4H"),
  getValue: () => bar4H,
  setValue: (v) => {
    bar4H = v;
  },
});

function createMultiSlider(suffix,getValue,setValue,min=20,max=80) {
  return createPercentSlider({
    trackEl:document.getElementById(`barTrack${suffix}`),fillEl:document.getElementById(`barFill${suffix}`),
    thumbEl:document.getElementById(`barThumb${suffix}`),numEl:document.getElementById(`barNum${suffix}`),
    valueEl:document.getElementById(`barValue${suffix}`),getValue,setValue,min,max,
  });
}
const slider5V=createMultiSlider("5V",()=>bar5V,v=>{bar5V=v;});
const sliderStack2=createMultiSlider("Stack2",()=>barStack2,v=>{barStack2=v;},5,95);
const slider4Center=createMultiSlider("4Center",()=>bar4Center,v=>{bar4Center=v;},5,95);
const slider5H=createMultiSlider("5H",()=>bar5H,v=>{bar5H=v;});
const slider5TopCenter=createMultiSlider("5TopCenter",()=>bar5TopCenter,v=>{bar5TopCenter=v;},5,95);
const slider6H=createMultiSlider("6H",()=>bar6H,v=>{bar6H=v;});

function syncTripleLayoutUi() {
  const isTriple=layout3==="triple";
  const label=isTriple?"Ширина центрального окна":"Вертикальный разделитель";
  document.getElementById("barLabel3V").textContent=label;
  document.getElementById("barTrack3V").setAttribute("aria-label",label);
  document.getElementById("barNum3V").setAttribute("aria-label",`${label} в процентах`);
  document.getElementById("blockBar3H").style.display=isTriple?"none":"";
  document.getElementById("layout3Hint").textContent=isTriple?
    "Ширина центра — 5–95% от ширины без зазоров. Боковые окна равны; 33,3% — три равных окна.":
    "Вертикальный разделитель меняет ширину окон; горизонтальный — высоту пары.";
  const buttons={triple:"btnTriple",tripleLeft:"btnTripleLeft",tripleRight:"btnTripleRight",tripleTop:"btnTripleTop",tripleBottom:"btnTripleBottom"};
  for (const [layout,id]of Object.entries(buttons)) {
    const button=document.getElementById(id);
    button.classList.toggle("is-active",layout===layout3);
    button.setAttribute("aria-pressed",String(layout===layout3));
  }
  slider3V.paint();
}

function selectTripleLayout(layout) {
  if (!TRIPLE_LAYOUTS.includes(layout)) return;
  layout3=layout;
  syncTripleLayoutUi();
  saveSettings();
}

function syncMultiLayoutUi() {
  syncTripleLayoutUi();
  const four=getMultiLayout(multiLayout4);
  const fourWidthBlock=document.getElementById("blockBar4V");
  if (fourWidthBlock) fourWidthBlock.style.display=four?"none":"";
  document.getElementById("blockBar4Center").style.display=four?.tripleRow?"":"none";
  const centerLabel=four?.tripleRow==="bottom"?"Ширина нижнего центрального окна":"Ширина верхнего центрального окна";
  document.getElementById("barLabel4Center").textContent=centerLabel;
  document.getElementById("barTrack4Center").setAttribute("aria-label",centerLabel);
  document.getElementById("barNum4Center").setAttribute("aria-label",`${centerLabel} в процентах`);
  const fourHint=document.getElementById("layout4Hint");
  if (fourHint) fourHint.textContent=four?.tripleRow?
    "Клипы — по строкам слева направо, сначала верхний ряд. Горизонтальный разделитель меняет высоту рядов.":
    four?"Три равные колонки. 1 и 2 — высокие слева направо, 3 и 4 — сверху и снизу в разделённой колонке.":"Сетка 2×2. Порядок: сверху слева, сверху справа, снизу слева, снизу справа.";
  const quadButton=document.getElementById("btnQuad");
  quadButton.classList.toggle("is-active",!four);
  quadButton.setAttribute("aria-pressed",String(!four));
  const five=getMultiLayout(multiLayout5);
  const widthBlock=document.getElementById("blockBar5V");
  if (widthBlock) widthBlock.style.display=five.widthControl&&multiLayout5!=="fiveRows"?"":"none";
  document.getElementById("blockBar5TopCenter").style.display=multiLayout5==="fiveRows"?"":"none";
  const widthLabel=document.getElementById("barLabel5V");
  if (widthLabel) widthLabel.textContent=multiLayout5==="fiveHeroCenter"?"Ширина центрального кадра":"Ширина главного слева";
  document.querySelectorAll("[data-multi-layout]").forEach(button=>{
    const id=button.getAttribute("data-multi-layout");
    const active=id===multiLayout4 || id===multiLayout5 || id===multiLayout6;
    button.classList.toggle("is-active",active);
    button.setAttribute("aria-pressed",String(active));
  });
}

function selectMultiLayout(layout) {
  const definition=getMultiLayout(layout);
  if (layout==="quad" || definition?.count===4) multiLayout4=layout;
  else if (!definition) return;
  else if (definition.count===5) multiLayout5=layout;
  else multiLayout6=layout;
  syncMultiLayoutUi();
  saveSettings();
}

function gapPercentFromEvent(event) {
  const rect = gapTrack.getBoundingClientRect();
  if (!rect.width) return gapPx;
  const t = clamp((event.clientX - rect.left) / rect.width, 0, 1);
  return Math.round(GAP_PX_MIN + t * (GAP_PX_MAX - GAP_PX_MIN));
}

gapTrack.addEventListener("pointerdown", (event) => {
  isDraggingGap = true;
  gapTrack.classList.add("is-dragging");
  setGapPx(gapPercentFromEvent(event));
  if (typeof gapTrack.setPointerCapture === "function" && event.pointerId != null) {
    try {
      gapTrack.setPointerCapture(event.pointerId);
    } catch (_) {
      /* ignore */
    }
  }
  event.preventDefault();
});
gapTrack.addEventListener("pointermove", (event) => {
  if (!isDraggingGap) return;
  setGapPx(gapPercentFromEvent(event));
});
gapTrack.addEventListener("pointerup", () => {
  isDraggingGap = false;
  gapTrack.classList.remove("is-dragging");
});
gapTrack.addEventListener("pointercancel", () => {
  isDraggingGap = false;
  gapTrack.classList.remove("is-dragging");
});
gapTrack.addEventListener("mousedown", (event) => {
  isDraggingGap = true;
  gapTrack.classList.add("is-dragging");
  setGapPx(gapPercentFromEvent(event));
});
window.addEventListener("mousemove", (event) => {
  if (!isDraggingGap) return;
  setGapPx(gapPercentFromEvent(event));
});
window.addEventListener("mouseup", () => {
  if (!isDraggingGap) return;
  isDraggingGap = false;
  gapTrack.classList.remove("is-dragging");
});

document.getElementById("btnGapMinus").addEventListener("click", () => {
  setGapPx(gapPx - 1);
});
document.getElementById("btnGapPlus").addEventListener("click", () => {
  setGapPx(gapPx + 1);
});
gapNum.addEventListener("change", () => {
  const n = Number(String(gapNum.value).replace(",", "."));
  if (Number.isFinite(n)) setGapPx(n);
  else syncGapUi();
});
gapNum.addEventListener("blur", () => {
  const n = Number(String(gapNum.value).replace(",", "."));
  if (Number.isFinite(n)) setGapPx(n);
  else syncGapUi();
});
gapNum.addEventListener("keydown", (event) => {
  event.stopPropagation();
  if (event.key === "Enter") {
    event.preventDefault();
    const n = Number(String(gapNum.value).replace(",", "."));
    if (Number.isFinite(n)) setGapPx(n);
    else syncGapUi();
    gapNum.blur();
  }
});

function loadClipboard() {
  try {
    const raw = localStorage.getItem(CLIPBOARD_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (
      data &&
      Array.isArray(data.panels) &&
      data.panels.length >= 2 &&
      data.panels.length <= 6 &&
      data.panels.every((p) => p && p.crop)
    ) {
      splitClipboard = data;
    }
  } catch (_) {
    /* ignore */
  }
}

function saveClipboard() {
  try {
    if (!splitClipboard) {
      localStorage.removeItem(CLIPBOARD_KEY);
      return;
    }
    localStorage.setItem(CLIPBOARD_KEY, JSON.stringify(splitClipboard));
  } catch (_) {
    /* ignore */
  }
}

function syncPasteHint() {
  const hint = document.getElementById("pasteHint");
  const btn = document.getElementById("btnPasteSplit");
  if (!hint) return;
  if (!splitClipboard || !splitClipboard.panels || !splitClipboard.panels.length) {
    hint.textContent = "буфер пуст";
    if (btn) btn.classList.remove("btn-accent");
    return;
  }
  const n = splitClipboard.panels.length;
  const layoutName = describeLayout(splitClipboard.layout || "") || `${n} панели`;
  const withTf = splitClipboard.panels.filter((p) => p.transform).length;
  hint.textContent = `${layoutName} · ${n} клип. · TF ${withTf}/${n}`;
  if (btn) btn.classList.add("btn-accent");
}

loadSettings();
sliderStack2.paint();
slider3V.paint(); slider3H.paint();
slider4V.paint(); slider4H.paint(); slider4Center.paint();
slider5V.paint(); slider5H.paint(); slider5TopCenter.paint(); slider6H.paint();
loadClipboard();
syncGapUi();
setActiveCount(activeCount);
syncOrientationUi();
syncPasteHint();

function setStatus(message, kind = "info") {
  statusEl.textContent = message;
  statusEl.classList.remove("is-ok", "is-error");
  if (kind === "ok") statusEl.classList.add("is-ok");
  if (kind === "error") statusEl.classList.add("is-error");
}

document.getElementById("btnVertical").addEventListener("click", () => {
  applyLayout("vertical2").catch(handleError);
});
document.getElementById("btnHorizontal").addEventListener("click", () => {
  applyLayout("horizontal2").catch(handleError);
});
document.getElementById("btnTriple").addEventListener("click", () => {
  applyLayout("triple").catch(handleError);
});
document.getElementById("btnTripleLeft").addEventListener("click", () => {
  applyLayout("tripleLeft").catch(handleError);
});
document.getElementById("btnTripleRight").addEventListener("click", () => {
  applyLayout("tripleRight").catch(handleError);
});
document.getElementById("btnTripleTop").addEventListener("click", () => {
  applyLayout("tripleTop").catch(handleError);
});
document.getElementById("btnTripleBottom").addEventListener("click", () => {
  applyLayout("tripleBottom").catch(handleError);
});
document.getElementById("btnQuad").addEventListener("click", () => {
  applyLayout("quad").catch(handleError);
});
document.getElementById("btnStack2").addEventListener("click", () => {
  applyLayout("stack2").catch(handleError);
});
document.getElementById("btnStack3").addEventListener("click", () => {
  applyLayout("stack3").catch(handleError);
});
document.getElementById("btnStack4").addEventListener("click", () => {
  applyLayout("stack4").catch(handleError);
});
document.querySelectorAll("[data-multi-layout]").forEach(button=>{
  button.addEventListener("click",()=>applyLayout(button.getAttribute("data-multi-layout")).catch(handleError));
});
document.querySelectorAll(".btn-layout").forEach((el) => {
  el.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      el.click();
    }
  });
});
document.getElementById("btnUpdate").addEventListener("click", () => {
  updateSplit().catch(handleError);
});
document.getElementById("btnCopySplit").addEventListener("click", () => {
  copySplit().catch(handleError);
});
document.getElementById("btnPasteSplit").addEventListener("click", () => {
  pasteSplit().catch(handleError);
});
document.getElementById("btnClear").addEventListener("click", () => {
  clearSplit().catch(handleError);
});
document.getElementById("btnReloadTransform").addEventListener("click", () => {
  reloadTransformPanels().catch(handleError);
});

function handleError(err) {
  console.error(err);
  setStatus(`Ошибка: ${err && err.message ? err.message : err}`, "error");
}

function isVideoClipTrackItem(trackItem) {
  try {
    return trackItem instanceof ppro.VideoClipTrackItem;
  } catch (_) {
    return Boolean(trackItem && typeof trackItem.getComponentChain === "function");
  }
}

async function getSelectedVideoClips(sequence) {
  const selection = await sequence.getSelection();
  if (!selection) return [];
  const trackItems = await selection.getTrackItems();
  const videoItems = trackItems.filter(isVideoClipTrackItem);

  const decorated = [];
  for (const item of videoItems) {
    const trackIndex = await item.getTrackIndex();
    decorated.push({ item, trackIndex });
  }

  // Верхний трек → слева / сверху, дальше вниз по стеку слева направо
  decorated.sort((a, b) => b.trackIndex - a.trackIndex);
  return decorated.map((entry) => entry.item);
}

async function getSequenceSize(sequence) {
  if (typeof sequence.getFrameSize === "function") {
    const rect = await sequence.getFrameSize();
    if (rect && rect.width && rect.height) {
      return { width: rect.width, height: rect.height };
    }
  }

  const settings = await sequence.getSettings();
  const frameRect = await settings.getVideoFrameRect();
  return { width: frameRect.width, height: frameRect.height };
}

async function loadEffectCatalog() {
  if (knownMatchNames && knownDisplayNames) return;
  knownMatchNames = await ppro.VideoFilterFactory.getMatchNames();
  knownDisplayNames = await ppro.VideoFilterFactory.getDisplayNames();
}

function findMatchNameByHints(hints) {
  if (!knownMatchNames || !knownDisplayNames) return null;

  for (let i = 0; i < knownDisplayNames.length; i += 1) {
    const display = String(knownDisplayNames[i] || "").toLowerCase();
    if (hints.some((hint) => display.includes(hint))) {
      return knownMatchNames[i] || null;
    }
  }

  for (const matchName of knownMatchNames) {
    const lower = String(matchName || "").toLowerCase();
    if (hints.some((hint) => lower.includes(hint))) {
      return matchName;
    }
  }

  return null;
}

async function resolveEffectMatchName(kind) {
  if (kind === "crop" && resolvedCropMatchName) return resolvedCropMatchName;
  if (kind === "transform" && resolvedTransformMatchName) {
    return resolvedTransformMatchName;
  }

  const candidates =
    kind === "crop" ? CROP_MATCH_CANDIDATES : TRANSFORM_MATCH_CANDIDATES;
  const hints = kind === "crop" ? CROP_DISPLAY_HINTS : TRANSFORM_DISPLAY_HINTS;

  await loadEffectCatalog();

  const catalogHits = candidates.filter((name) =>
    knownMatchNames.includes(name)
  );
  const discovered = findMatchNameByHints(hints);
  const ordered = [...catalogHits];
  if (discovered && !ordered.includes(discovered)) ordered.push(discovered);
  for (const name of candidates) {
    if (!ordered.includes(name)) ordered.push(name);
  }

  if (!ordered.length) {
    throw new Error(`Пустой список кандидатов для эффекта ${kind}`);
  }

  // Берём первый кандидат из каталога / по подсказке; create проверит
  const chosen = ordered[0];
  if (kind === "crop") resolvedCropMatchName = chosen;
  else resolvedTransformMatchName = chosen;
  return chosen;
}

async function createEffectComponent(kind) {
  const tried = [];
  let lastError = null;

  // Попробуем выбранное имя и запасные
  const primary = await resolveEffectMatchName(kind);
  const candidates =
    kind === "crop" ? CROP_MATCH_CANDIDATES : TRANSFORM_MATCH_CANDIDATES;
  const hints = kind === "crop" ? CROP_DISPLAY_HINTS : TRANSFORM_DISPLAY_HINTS;
  const discovered = findMatchNameByHints(hints);

  const ordered = [primary];
  if (discovered && !ordered.includes(discovered)) ordered.push(discovered);
  for (const name of candidates) {
    if (!ordered.includes(name)) ordered.push(name);
  }
  for (const name of knownMatchNames || []) {
    const lower = String(name).toLowerCase();
    if (
      hints.some((hint) => lower.includes(hint)) &&
      !ordered.includes(name)
    ) {
      ordered.push(name);
    }
  }

  for (const matchName of ordered) {
    tried.push(matchName);
    try {
      const component = await ppro.VideoFilterFactory.createComponent(matchName);
      if (component) {
        if (kind === "crop") resolvedCropMatchName = matchName;
        else resolvedTransformMatchName = matchName;
        return { component, matchName };
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Не найден эффект ${kind}. Пробовали: ${tried.join(", ")}. ` +
      `Детали: ${lastError && lastError.message ? lastError.message : lastError}`
  );
}

function getParamCountSafe(component) {
  if (!component) return 0;
  if (typeof component.getParamCount === "function") {
    return component.getParamCount();
  }
  if (typeof component.getParamCount === "number") {
    return component.getParamCount;
  }
  return 0;
}

async function findComponentOnChain(chain, matchName) {
  const count = chain.getComponentCount();
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let current = "";
    try {
      current = await component.getMatchName();
    } catch (_) {
      current = "";
    }
    if (current === matchName) return component;
  }
  return null;
}

function setParamNumber(project, compoundAction, param, value) {
  if (!param) return;
  const keyframe = param.createKeyframe(Number(value));
  const action = param.createSetValueAction(keyframe, true);
  compoundAction.addAction(action);
}

async function removeManagedEffects(project, chain) {
  const toRemove = [];
  const count = chain.getComponentCount();

  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }

    if (
      matchName === resolvedCropMatchName ||
      matchName === resolvedTransformMatchName ||
      CROP_MATCH_CANDIDATES.includes(matchName) ||
      TRANSFORM_MATCH_CANDIDATES.includes(matchName) ||
      /crop|aecrop|geometry|transform|linear\s*wipe|linearwipe/i.test(matchName)
    ) {
      toRemove.push(component);
    }
  }

  if (!toRemove.length) return;

  project.lockedAccess(() => {
    project.executeTransaction((compoundAction) => {
      for (let i = toRemove.length - 1; i >= 0; i -= 1) {
        compoundAction.addAction(chain.createRemoveComponentAction(toRemove[i]));
      }
    }, "Split Stack: remove old Crop/Transform");
  });
}

function createInsertAtAction(chain, component, index) {
  if (typeof chain.createInsertComponentAction === "function") {
    return chain.createInsertComponentAction(component, index);
  }
  if (typeof chain.createAppendComponentAction === "function") {
    return chain.createAppendComponentAction(component);
  }
  throw new Error("Нет API для вставки эффекта в цепочку");
}

function isCropMatchName(matchName) {
  const m = String(matchName || "");
  return (
    m === resolvedCropMatchName ||
    CROP_MATCH_CANDIDATES.includes(m) ||
    /crop|aecrop/i.test(m)
  );
}

function isTransformMatchName(matchName) {
  const m = String(matchName || "");
  return (
    m === resolvedTransformMatchName ||
    TRANSFORM_MATCH_CANDIDATES.includes(m) ||
    /geometry|transform/i.test(m)
  );
}

function isMotionMatchName(matchName) {
  const m = String(matchName || "");
  if (MOTION_MATCH_CANDIDATES.includes(m)) return true;
  // Не путать с Transform / Geometry
  if (/geometry|transform|crop/i.test(m)) return false;
  return /motion|движение/i.test(m);
}

async function findMotionOnChain(chain) {
  const byName = await findComponentIndexOnChain(chain, isMotionMatchName);
  if (byName) return byName;

  // Fallback: Motion почти всегда среди первых компонентов (0…2)
  const count = Math.min(chain.getComponentCount(), 4);
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    let display = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }
    try {
      display = String(component.displayName || "");
    } catch (_) {
      display = "";
    }
    if (isMotionMatchName(matchName)) {
      return { index: i, component, matchName };
    }
    if (/^motion$|^движение$/i.test(display.trim())) {
      return { index: i, component, matchName: matchName || "Motion" };
    }
  }
  return null;
}

/**
 * Стеки: положение и масштаб во встроенном Motion, эффекты Crop → Transform.
 * Position Motion — нормализованный 0…1 (центр кадра = 0.5, 0.5).
 */
function findMotionScaleParams(component) {
  const count = getParamCountSafe(component);
  let positionParam = null;
  let scaleParam = null; // Uniform Scale value
  let scaleWidth = null;
  let scaleHeight = null;
  let uniformParam = null;

  for (let i = 0; i < count; i += 1) {
    const param = component.getParam(i);
    const name = String(param.displayName || "").trim().toLowerCase();
    if (!name) continue;
    if (!positionParam && /^(position|положение|позиция)$/i.test(name)) {
      positionParam = param;
      continue;
    }
    if (!uniformParam && /uniform|одинаков/i.test(name)) {
      uniformParam = param;
      continue;
    }
    // Точные имена — не цеплять «Scale Width» за alias «Scale»
    if (!scaleParam && /^(scale|масштаб)$/i.test(name)) {
      scaleParam = param;
      continue;
    }
    if (!scaleWidth && /scale\s*width|масштаб\s*по\s*ширин/i.test(name)) {
      scaleWidth = param;
      continue;
    }
    if (!scaleHeight && /scale\s*height|масштаб\s*по\s*высот/i.test(name)) {
      scaleHeight = param;
      continue;
    }
  }

  if (!positionParam && count > 0) {
    try {
      positionParam = component.getParam(0);
    } catch (_) {
      /* ignore */
    }
  }
  return { positionParam, scaleParam, scaleWidth, scaleHeight, uniformParam };
}

async function applyMotionLayout(project, trackItem, transformValues) {
  if (!transformValues) return;
  const chain = await trackItem.getComponentChain();
  const found = await findMotionOnChain(chain);
  if (!found) {
    throw new Error(
      "Не найден встроенный Motion на клипе (нужен для вертикального стека)."
    );
  }

  const {
    positionParam,
    scaleParam,
    scaleWidth,
    scaleHeight,
    uniformParam,
  } = findMotionScaleParams(found.component);
  if (!positionParam) {
    throw new Error(
      `У Motion нет Position. Параметры: ${
        listComponentParams(found.component).join(", ") || "нет"
      }`
    );
  }

  const nx = Number(transformValues.posX);
  const ny = Number(transformValues.posY);
  const scale = clamp(
    Number(transformValues.scale),
    TF_SCALE_MIN,
    TF_SCALE_MAX
  );

  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compoundAction) => {
      setParamPoint(project, compoundAction, positionParam, nx, ny);
      // Uniform Scale = true, если есть чекбокс
      if (uniformParam) {
        try {
          const kf = uniformParam.createKeyframe(true);
          compoundAction.addAction(uniformParam.createSetValueAction(kf, true));
        } catch (_) {
          try {
            setParamNumber(project, compoundAction, uniformParam, 1);
          } catch (__) {
            /* ignore */
          }
        }
      }
      if (scaleParam) {
        setParamNumber(project, compoundAction, scaleParam, scale);
      }
      // На всякий случай оба оси — если Uniform выключен / нет общего Scale
      if (scaleWidth) {
        setParamNumber(project, compoundAction, scaleWidth, scale);
      }
      if (scaleHeight) {
        setParamNumber(project, compoundAction, scaleHeight, scale);
      }
      if (!scaleParam && !scaleWidth && !scaleHeight && getParamCountSafe(found.component) > 1) {
        try {
          setParamNumber(
            project,
            compoundAction,
            found.component.getParam(1),
            scale
          );
        } catch (_) {
          /* ignore */
        }
      }
    }, "Split Stack: Motion layout");
  });

  if (!ok) {
    throw new Error("Не удалось записать Motion Position/Scale");
  }
}

async function resetMotionLayout(project, trackItem) {
  const chain = await trackItem.getComponentChain();
  const found = await findMotionOnChain(chain);
  if (!found) return false;

  const {
    positionParam,
    scaleParam,
    scaleWidth,
    scaleHeight,
    uniformParam,
  } = findMotionScaleParams(found.component);
  if (!positionParam && !scaleParam && !scaleWidth && !scaleHeight) {
    return false;
  }

  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compoundAction) => {
      if (positionParam) {
        setParamPoint(project, compoundAction, positionParam, 0.5, 0.5);
      }
      if (uniformParam) {
        try {
          const kf = uniformParam.createKeyframe(true);
          compoundAction.addAction(uniformParam.createSetValueAction(kf, true));
        } catch (_) {
          /* ignore */
        }
      }
      if (scaleParam) {
        setParamNumber(project, compoundAction, scaleParam, 100);
      }
      if (scaleWidth) {
        setParamNumber(project, compoundAction, scaleWidth, 100);
      }
      if (scaleHeight) {
        setParamNumber(project, compoundAction, scaleHeight, 100);
      }
    }, "Split Stack: reset Motion");
  });
  return Boolean(ok);
}

/** Записать Position/Scale на конкретный Transform (учитывая px vs 0…1). */
async function writeTransformLayoutOnComponent(
  project,
  sequence,
  component,
  transformValues,
  size
) {
  const params = findMotionScaleParams(component);
  const positionParam = params.positionParam;
  if (!positionParam) {
    throw new Error("У Transform нет Position");
  }

  let posX = Number(transformValues.posX);
  let posY = Number(transformValues.posY);
  const attempts = await collectParamReads(positionParam, project, sequence);
  const picked = pickBestPointRead(attempts);
  if (
    picked &&
    picked.xy &&
    (Math.abs(picked.xy.x) > 1.5 || Math.abs(picked.xy.y) > 1.5)
  ) {
    if (size && size.width && size.height) {
      posX = Number(transformValues.posX) * size.width;
      posY = Number(transformValues.posY) * size.height;
    }
  }

  const scale = clamp(
    Number(transformValues.scale),
    TF_SCALE_MIN,
    TF_SCALE_MAX
  );

  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compoundAction) => {
      setParamPoint(project, compoundAction, positionParam, posX, posY);
      if (params.uniformParam) {
        try {
          const kf = params.uniformParam.createKeyframe(true);
          compoundAction.addAction(
            params.uniformParam.createSetValueAction(kf, true)
          );
        } catch (_) {
          /* ignore */
        }
      }
      if (params.scaleParam) {
        setParamNumber(project, compoundAction, params.scaleParam, scale);
      }
      if (params.scaleWidth) {
        setParamNumber(project, compoundAction, params.scaleWidth, scale);
      }
      if (params.scaleHeight) {
        setParamNumber(project, compoundAction, params.scaleHeight, scale);
      }
    }, "Split Stack: TF layout values");
  });

  if (!ok) throw new Error("Не удалось записать Transform раскладки");
}

/**
 * Стек:
 * 1) Motion — Y = центр полосы, Scale = «стык в стык»
 * 2) Transform — дефолт (100 %, центр), выше Crop: зум/сдвиг внутри окна
 * 3) Crop — щели в % от кадра клипа; держит окно при любом Transform
 */
async function applyStackMotionTransformCrop(
  project,
  sequence,
  trackItem,
  layoutTf,
  cropValues,
  size
) {
  const chain0 = await trackItem.getComponentChain();
  await removeManagedEffects(project, chain0);

  const crop = await createEffectComponent("crop");
  const transform = await createEffectComponent("transform");

  // 2. Crop выше Transform (как в горизонте)
  const chain1 = await trackItem.getComponentChain();
  const cropAt = Math.max(2, chain1.getComponentCount());
  const okCrop = await insertComponentNow(
    project,
    chain1,
    crop.component,
    cropAt,
    "Split Stack: add Crop"
  );
  if (!okCrop) throw new Error("Не удалось добавить Crop");

  // 3. Transform под Crop
  const chain2 = await trackItem.getComponentChain();
  const cropPlace = await findComponentIndexOnChain(chain2, isCropMatchName);
  const transformAt = cropPlace
    ? cropPlace.index + 1
    : Math.max(2, chain2.getComponentCount());
  const okTf = await insertComponentNow(
    project,
    chain2,
    transform.component,
    transformAt,
    "Split Stack: add Transform under Crop"
  );
  if (!okTf) throw new Error("Не удалось добавить Transform");

  // Жёстко: Transform ниже Crop
  let chainAfter = await trackItem.getComponentChain();
  let order = await readEffectOrder(chainAfter);
  if (
    order.transform &&
    order.crop &&
    order.transform.index < order.crop.index
  ) {
    project.lockedAccess(() => {
      project.executeTransaction((compoundAction) => {
        compoundAction.addAction(
          chainAfter.createRemoveComponentAction(order.transform.component)
        );
      }, "Split Stack: reorder remove Transform");
    });
    const transformAgain = await createEffectComponent("transform");
    const chain3 = await trackItem.getComponentChain();
    const cropAgain = await findComponentIndexOnChain(chain3, isCropMatchName);
    const fixAt = cropAgain
      ? cropAgain.index + 1
      : Math.max(2, chain3.getComponentCount());
    const okFix = await insertComponentNow(
      project,
      chain3,
      transformAgain.component,
      fixAt,
      "Split Stack: Transform under Crop"
    );
    if (!okFix) throw new Error("Не удалось поставить Transform под Crop");
    chainAfter = await trackItem.getComponentChain();
    order = await readEffectOrder(chainAfter);
  }

  if (!order.transform || !order.crop) {
    throw new Error("Crop/Transform не найдены на клипе после вставки");
  }
  if (order.transform.index < order.crop.index) {
    throw new Error(
      `Transform всё ещё выше Crop (Crop@${order.crop.index}, TF@${order.transform.index})`
    );
  }

  // Реальный кадр клипа (учёт Scale to Frame Size) → Motion + Crop под него
  const band = await resolveStackBandForClip(
    chainAfter,
    project,
    sequence,
    size,
    layoutTf,
    cropValues
  );

  await applyMotionLayout(project, trackItem, {
    posX: band.motionPosX,
    posY: band.motionPosY,
    scale: band.motionScale,
  });

  // Crop: щели (в % от кадра клипа). Transform не трогаем — дефолт 100 % / центр.
  const cv = band.crop;
  const left = findParam(order.crop.component, CROP_PARAM_ALIASES.left);
  const top = findParam(order.crop.component, CROP_PARAM_ALIASES.top);
  const right = findParam(order.crop.component, CROP_PARAM_ALIASES.right);
  const bottom = findParam(order.crop.component, CROP_PARAM_ALIASES.bottom);
  if (!left || !top || !right || !bottom) {
    throw new Error("Не найдены параметры Crop");
  }
  let okCropVals = false;
  project.lockedAccess(() => {
    okCropVals = project.executeTransaction((compoundAction) => {
      setParamNumber(project, compoundAction, left, cv.left || 0);
      setParamNumber(project, compoundAction, top, cv.top || 0);
      setParamNumber(project, compoundAction, right, cv.right || 0);
      setParamNumber(project, compoundAction, bottom, cv.bottom || 0);
    }, "Split Stack: set Crop gaps");
  });
  if (!okCropVals) throw new Error("Не удалось выставить Crop");

  return {
    orderNote: `${band.layerNote} · Motion ${band.motionScale}% · Crop ${
      Math.round((cv.top || 0) * 100) / 100
    }/${Math.round((cv.bottom || 0) * 100) / 100}%`,
  };
}

/**
 * Параметры полосы для конкретного клипа: замеряем его кадр по Transform
 * (Scale to Frame Size вкл/выкл даёт разный кадр) и считаем Motion/Crop под него.
 */
async function resolveStackBandForClip(
  chain,
  project,
  sequence,
  size,
  layoutTf,
  cropValues
) {
  const n = Number(layoutTf.n) || 0;
  const index = Number(layoutTf.index) || 0;
  const gapPct = Number(layoutTf.gapPct) || 0;
  const fit = await resolveClipFittedHeight(chain, project, sequence, size);

  let layerNote = "кадр клипа: оценка 16:9";
  if (fit.layer) {
    layerNote = `кадр клипа ${fit.layer.width}×${fit.layer.height}${
      fit.measured ? "" : " (не принят, оценка)"
    }`;
  }

  if (n >= 2) {
    const band = computeStackBand(n, index, gapPct, fit.fittedH,layoutTf.dividerPercent,fit.fittedW);
    return { ...band, layerNote, fittedH: fit.fittedH };
  }
  // Запасной путь — значения из раскладки как есть
  return {
    motionPosX: layoutTf.motionPosX != null ? layoutTf.motionPosX : 0.5,
    motionPosY: layoutTf.motionPosY != null ? layoutTf.motionPosY : 0.5,
    motionScale: layoutTf.motionScale != null ? layoutTf.motionScale : 100,
    crop: cropValues || { left: 0, top: 0, right: 0, bottom: 0 },
    layerNote,
    fittedH: fit.fittedH,
  };
}

/** Обновление стека: только Motion + Crop, Transform (кадрирование) не трогаем. */
async function updateStackMotionCrop(
  project,
  sequence,
  trackItem,
  layoutTf,
  cropValues,
  size
) {
  const chain = await trackItem.getComponentChain();
  const found = await findManagedCropOnChain(chain);
  if (!found) return false;
  const band = await resolveStackBandForClip(
    chain,
    project,
    sequence,
    size,
    layoutTf,
    cropValues
  );
  await applyMotionLayout(project, trackItem, {
    posX: band.motionPosX,
    posY: band.motionPosY,
    scale: band.motionScale,
  });
  await setCropValuesOnClip(project, trackItem, band.crop);
  return true;
}

async function findComponentIndexOnChain(chain, predicate) {
  const count = chain.getComponentCount();
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }
    if (predicate(matchName)) return { index: i, component, matchName };
  }
  return null;
}

async function readEffectOrder(chain) {
  const transform = await findComponentIndexOnChain(chain, isTransformMatchName);
  const crop = await findComponentIndexOnChain(chain, isCropMatchName);
  return { transform, crop };
}

async function insertComponentNow(project, chain, component, index, label) {
  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compoundAction) => {
      compoundAction.addAction(createInsertAtAction(chain, component, index));
    }, label);
  });
  return ok;
}

async function applyCropAndTransform(project, trackItem, cropValues) {
  const chain = await trackItem.getComponentChain();
  await removeManagedEffects(project, chain);

  const transform = await createEffectComponent("transform");
  const crop = await createEffectComponent("crop");

  // В Premiere нужный визуальный/рабочий порядок сейчас: Crop выше, Transform ниже.
  // Две транзакции, чтобы второй эффект не перескакивал.
  const chain1 = await trackItem.getComponentChain();
  const cropAt = Math.max(2, chain1.getComponentCount());
  const okCrop = await insertComponentNow(
    project,
    chain1,
    crop.component,
    cropAt,
    "Split Stack: add Crop"
  );
  if (!okCrop) throw new Error("Не удалось добавить Crop");

  const chain2 = await trackItem.getComponentChain();
  const cropPlace = await findComponentIndexOnChain(chain2, isCropMatchName);
  const transformAt = cropPlace
    ? cropPlace.index + 1
    : Math.max(2, chain2.getComponentCount());
  const okTf = await insertComponentNow(
    project,
    chain2,
    transform.component,
    transformAt,
    "Split Stack: add Transform"
  );
  if (!okTf) throw new Error("Не удалось добавить Transform");

  // Если Transform оказался выше Crop — вынимаем Transform и ставим сразу под Crop
  let chainAfter = await trackItem.getComponentChain();
  let order = await readEffectOrder(chainAfter);
  if (
    order.transform &&
    order.crop &&
    order.transform.index < order.crop.index
  ) {
    project.lockedAccess(() => {
      project.executeTransaction((compoundAction) => {
        compoundAction.addAction(
          chainAfter.createRemoveComponentAction(order.transform.component)
        );
      }, "Split Stack: reorder remove Transform");
    });
    const transformAgain = await createEffectComponent("transform");
    const chain3 = await trackItem.getComponentChain();
    const cropAgain = await findComponentIndexOnChain(chain3, isCropMatchName);
    const fixAt = cropAgain
      ? cropAgain.index + 1
      : Math.max(2, chain3.getComponentCount());
    const okFix = await insertComponentNow(
      project,
      chain3,
      transformAgain.component,
      fixAt,
      "Split Stack: reorder add Transform"
    );
    if (!okFix) throw new Error("Не удалось поправить порядок Transform");
    chainAfter = await trackItem.getComponentChain();
    order = await readEffectOrder(chainAfter);
  }

  if (!order.transform || !order.crop) {
    throw new Error("Crop/Transform не найдены на клипе после вставки");
  }
  if (order.transform.index < order.crop.index) {
    throw new Error(
      `Порядок эффектов всё ещё неверный: Transform@${order.transform.index} выше Crop@${order.crop.index}`
    );
  }

  const cropOnClip = order.crop.component;
  const left = findParam(cropOnClip, CROP_PARAM_ALIASES.left);
  const top = findParam(cropOnClip, CROP_PARAM_ALIASES.top);
  const right = findParam(cropOnClip, CROP_PARAM_ALIASES.right);
  const bottom = findParam(cropOnClip, CROP_PARAM_ALIASES.bottom);

  if (!left || !top || !right || !bottom) {
    const names = [];
    const count = getParamCountSafe(cropOnClip);
    for (let i = 0; i < count; i += 1) {
      names.push(cropOnClip.getParam(i).displayName || `#${i}`);
    }
    throw new Error(
      `Не найдены параметры Crop (Left/Top/Right/Bottom). Доступны: ${
        names.join(", ") || "нет"
      }`
    );
  }

  let okValues = false;
  project.lockedAccess(() => {
    okValues = project.executeTransaction((compoundAction) => {
      setParamNumber(project, compoundAction, left, cropValues.left || 0);
      setParamNumber(project, compoundAction, top, cropValues.top || 0);
      setParamNumber(project, compoundAction, right, cropValues.right || 0);
      setParamNumber(project, compoundAction, bottom, cropValues.bottom || 0);
    }, "Split Stack: set Crop values");
  });

  if (!okValues) {
    throw new Error("Не удалось выставить значения Crop");
  }

  return {
    orderNote: `Crop@${order.crop.index} → Transform@${order.transform.index}`,
  };
}

function clampBarPosition(barPercent, gapPercent) {
  const halfGap = gapPercent / 2;
  const minBar = Math.max(BAR_PERCENT_MIN, halfGap + 1);
  const maxBar = Math.min(BAR_PERCENT_MAX, 100 - halfGap - 1);
  return clamp(barPercent, minBar, maxBar);
}

function buildVerticalCrops(barPercent, gapPercent) {
  const halfGap = gapPercent / 2;
  const bar = clampBarPosition(barPercent, gapPercent);
  const leftEnd = bar - halfGap;
  const rightStart = bar + halfGap;

  return [
    { left: 0, top: 0, right: 100 - leftEnd, bottom: 0 },
    { left: rightStart, top: 0, right: 0, bottom: 0 },
  ];
}

function buildHorizontalCrops(barPercent, gapPercent) {
  const halfGap = gapPercent / 2;
  const bar = clampBarPosition(barPercent, gapPercent);
  const topEnd = bar - halfGap;
  const bottomStart = bar + halfGap;

  // clips[0] = верхний трек = верхняя панель; clips[1] = нижняя панель
  return [
    { left: 0, top: 0, right: 0, bottom: 100 - topEnd },
    { left: 0, top: bottomStart, right: 0, bottom: 0 },
  ];
}

function buildTripleCrops(centerWidth, gapPercent) {
  return buildVerticalTriple(centerWidth,gapPercent);
}

/** 1 вертикаль слева + 2 горизонтали справа. Клипы: слева, справа-верх, справа-низ */
function buildTripleLeftCrops(barV, barH, gapW, gapH) {
  const halfW = gapW / 2;
  const halfH = gapH / 2;
  const v = clampBarPosition(barV, gapW);
  const h = clampBarPosition(barH, gapH);
  const x1 = v - halfW;
  const x2 = v + halfW;
  const y1 = h - halfH;
  const y2 = h + halfH;

  return [
    { left: 0, top: 0, right: 100 - x1, bottom: 0 },
    { left: x2, top: 0, right: 0, bottom: 100 - y1 },
    { left: x2, top: y2, right: 0, bottom: 0 },
  ];
}

/** 2 горизонтали слева + 1 вертикаль справа. Клипы: слева-верх, слева-низ, справа */
function buildTripleRightCrops(barV, barH, gapW, gapH) {
  const halfW = gapW / 2;
  const halfH = gapH / 2;
  const v = clampBarPosition(barV, gapW);
  const h = clampBarPosition(barH, gapH);
  const x1 = v - halfW;
  const x2 = v + halfW;
  const y1 = h - halfH;
  const y2 = h + halfH;

  return [
    { left: 0, top: 0, right: 100 - x1, bottom: 100 - y1 },
    { left: 0, top: y2, right: 100 - x1, bottom: 0 },
    { left: x2, top: 0, right: 0, bottom: 0 },
  ];
}

function buildQuadCrops(barV, barH, gapW, gapH) {
  const halfW = gapW / 2;
  const halfH = gapH / 2;
  const v = clampBarPosition(barV, gapW);
  const h = clampBarPosition(barH, gapH);
  const x1 = v - halfW;
  const x2 = v + halfW;
  const y1 = h - halfH;
  const y2 = h + halfH;

  // 0 TL, 1 TR, 2 BL, 3 BR (верхний трек → TL)
  return [
    { left: 0, top: 0, right: 100 - x1, bottom: 100 - y1 },
    { left: x2, top: 0, right: 0, bottom: 100 - y1 },
    { left: 0, top: y2, right: 100 - x1, bottom: 0 },
    { left: x2, top: y2, right: 0, bottom: 0 },
  ];
}

/**
 * Высота клипа при Scale 100% как доля кадра (contain).
 * В портретной секвенции типичный 16:9 после Scale to Frame Size занимает ~31% высоты —
 * один Crop даёт тонкие полоски и дырки. Стеки сажаем через Transform Scale+Position.
 */
function estimateContainHeightFrac(size) {
  if (!size || !size.width || !size.height) return 1;
  if (size.height <= size.width) return 1;
  const frameAspect = size.width / size.height;
  const srcAspect = 16 / 9;
  return Math.min(1, frameAspect / srcAspect);
}

/** Равные полосы + равные щели. */
function buildStackEqualHeights(n, gapPercent) {
  const gaps = Math.max(0, n - 1);
  const gapPct = Math.max(0, gapPercent);
  const usable = Math.max(0, 100 - gaps * gapPct);
  const h = n > 0 ? usable / n : 0;
  return Array.from({ length: n }, () => h);
}

/** Запас Motion Scale поверх «стык в стык», чтобы не было волосяных щелей. */
const STACK_MOTION_MARGIN = 0.4;

/**
 * Стек:
 *  - Motion: Y = центр полосы, Scale = «стык в стык» (+ запас);
 *  - Crop (в % от КАДРА КЛИПА): внутренние края = зазор/2 + нахлёст, внешние = 0;
 *  - Transform: дефолт (100 %, центр) — для ручного кадрирования.
 */
/**
 * Полоса i из n при известной высоте кадра клипа (fittedH — доля кадра секвенции
 * при Motion 100 %). fittedH зависит от Scale to Frame Size → считаем по клипу.
 */
function computeStackBand(n, i, gapPercent, fittedH, dividerPercent = 50, fittedW = 0) {
  const gapPct = Math.max(0, gapPercent);
  const fit = Math.max(0.05, Number(fittedH) || 0.05);
  // Шаг полосы (доля кадра) — зазор НЕ вычитаем, его делает Crop
  const bounds = getStackBandBounds(n, i, dividerPercent, gapPct);
  const pitch = bounds.height;
  // A short band must still span the frame width. Only the two-window mode
  // changes height; the existing equal 3/4-window stacks keep their geometry.
  const widthScale = n === 2 && Number.isFinite(fittedW) && fittedW > 0 ? 1 / fittedW : 0;
  const touchScale = Math.max(pitch / fit, widthScale) * 100;
  const motionScale = clamp(
    Math.ceil(touchScale * 10) / 10 + STACK_MOTION_MARGIN,
    TF_SCALE_MIN,
    TF_SCALE_MAX
  );
  // Высота клипа после Motion (доля кадра) и нахлёст на соседа
  const clipH = fit * (motionScale / 100);
  const overlapHalf = Math.max(0, (clipH - pitch) / 2);
  const gapHalf = gapPct / 100 / 2;
  const innerCrop = clipH > 0 ? ((gapHalf + overlapHalf) / clipH) * 100 : 0;
  const innerCropR = Math.round(innerCrop * 100) / 100;
  return {
    motionPosX: 0.5,
    motionPosY: bounds.center,
    motionScale: Math.round(motionScale * 10) / 10,
    crop: {
      left: 0,
      top: i > 0 ? innerCropR : 0,
      right: 0,
      bottom: i < n - 1 ? innerCropR : 0,
    },
  };
}

function buildStackLayout(n, gapPercent, size, dividerPercent = 50) {
  const gapPct = Math.max(0, gapPercent);
  const fittedH = Math.max(0.05, estimateContainHeightFrac(size));
  const frameH = size && size.height ? Number(size.height) : 0;
  const fittedW = size && size.width && size.height ? fittedH * (16 / 9) / (size.width / size.height) : 0;
  const gapPxEff = frameH > 0 ? Math.round((gapPct / 100) * frameH) : 0;

  const crops = [];
  const transforms = [];
  for (let i = 0; i < n; i += 1) {
    const band = computeStackBand(n, i, gapPct, fittedH, dividerPercent, fittedW);
    crops.push(band.crop);
    transforms.push({
      n,
      index: i,
      gapPct,
      dividerPercent: n === 2 ? getStackBandBounds(2, 0, dividerPercent, gapPct).bottom * 100 : 50,
      motionPosX: band.motionPosX,
      motionPosY: band.motionPosY,
      motionScale: band.motionScale,
    });
  }
  const first = computeStackBand(n, 1, gapPct, fittedH, dividerPercent, fittedW);
  return {
    crops,
    transforms,
    gapPxEff,
    motionScale: first.motionScale,
    innerCrop: first.crop.top,
  };
}

/**
 * Реальный кадр клипа (px) по Anchor Point у Transform.
 * Учитывает Scale to Frame Size: включён → конформленный размер (например 1080×607),
 * выключен → нативный (например 2560×1440). null — если прочитать не удалось.
 */
async function readLayerSizeFromTransform(component, project, sequence) {
  if (!component) return null;
  const anchor = findParam(component, ["Anchor Point", "Опорная точка", "Якорь"]);
  if (!anchor) return null;
  try {
    const attempts = await collectParamReads(anchor, project, sequence);
    const picked = pickBestPointRead(attempts);
    if (!picked || !picked.xy) return null;
    const x = Number(picked.xy.x);
    const y = Number(picked.xy.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (x <= 1.5 || y <= 1.5) return null; // нормализованное — бесполезно
    return { width: Math.round(x * 2), height: Math.round(y * 2) };
  } catch (_) {
    return null;
  }
}

/** Доля высоты кадра секвенции, которую занимает клип при Motion 100 %. */
async function resolveClipFittedHeight(chain, project, sequence, size) {
  const fallback = Math.max(0.05, estimateContainHeightFrac(size));
  const fallbackW=size&&size.width&&size.height?fallback*(16/9)/(size.width/size.height):0;
  const tfs = await listTransformComponentsOnChain(chain);
  if (!tfs.length || !size || !size.height) {
    return { fittedH: fallback, fittedW:fallbackW, layer: null, measured: false };
  }
  const layer = await readLayerSizeFromTransform(
    tfs[0].component,
    project,
    sequence
  );
  if (!layer || !layer.height) {
    return { fittedH: fallback, fittedW:fallbackW, layer: null, measured: false };
  }
  const frac = layer.height / Number(size.height);
  if (!Number.isFinite(frac) || frac < 0.02 || frac > 4) {
    return { fittedH: fallback, fittedW:fallbackW, layer, measured: false };
  }
  return { fittedH: frac, fittedW:layer.width/Number(size.width), layer, measured: true };
}

function isStackLayout(layout) {
  return layout === "stack2" || layout === "stack3" || layout === "stack4";
}

async function findManagedCropOnChain(chain) {
  const count = chain.getComponentCount();
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }
    if (
      matchName === resolvedCropMatchName ||
      CROP_MATCH_CANDIDATES.includes(matchName) ||
      /crop|aecrop/i.test(matchName)
    ) {
      return { component, matchName };
    }
  }
  return null;
}

function roundBar(v) {
  return Math.round(clamp(v, BAR_PERCENT_MIN, BAR_PERCENT_MAX) * 10) / 10;
}

function nearlyZero(v, eps) {
  return Math.abs(Number(v) || 0) <= (eps == null ? 1.5 : eps);
}

function isFullHeightCrop(c) {
  return c && nearlyZero(c.top) && nearlyZero(c.bottom);
}

function isFullWidthCrop(c) {
  return c && nearlyZero(c.left) && nearlyZero(c.right);
}

async function readCropParamNumber(param, project, sequence) {
  if (!param) return null;
  const attempts = await collectParamReads(param, project, sequence);
  return pickBestNumberRead(attempts);
}

async function readCropValues(trackItem, project, sequence) {
  const chain = await trackItem.getComponentChain();
  const found = await findManagedCropOnChain(chain);
  if (!found) return null;

  const component = found.component;
  const leftP = findParam(component, CROP_PARAM_ALIASES.left);
  const topP = findParam(component, CROP_PARAM_ALIASES.top);
  const rightP = findParam(component, CROP_PARAM_ALIASES.right);
  const bottomP = findParam(component, CROP_PARAM_ALIASES.bottom);

  const left = await readCropParamNumber(leftP, project, sequence);
  const top = await readCropParamNumber(topP, project, sequence);
  const right = await readCropParamNumber(rightP, project, sequence);
  const bottom = await readCropParamNumber(bottomP, project, sequence);

  if (
    left == null ||
    top == null ||
    right == null ||
    bottom == null ||
    ![left, top, right, bottom].every((n) => Number.isFinite(n))
  ) {
    return null;
  }

  return { left, top, right, bottom };
}

function cropEdgeSum(c) {
  if (!c) return 0;
  return (
    Math.abs(Number(c.left) || 0) +
    Math.abs(Number(c.top) || 0) +
    Math.abs(Number(c.right) || 0) +
    Math.abs(Number(c.bottom) || 0)
  );
}

/** Пустой Crop (0/0/0/0) — нельзя выводить раскладку/offset, иначе bar → 95. */
function cropsLookBlank(crops) {
  const list = (crops || []).filter(Boolean);
  if (!list.length) return true;
  return list.every((c) => cropEdgeSum(c) < 0.0001);
}

/** Горизонтальные полосы стека (верх/низ crop, left/right ≈ 0). */
function cropsLookLikeStack(crops) {
  const list = (crops || []).filter(Boolean);
  if (list.length < 2) return false;
  return list.every(
    (c) =>
      Math.abs(Number(c.left) || 0) < 0.5 &&
      Math.abs(Number(c.right) || 0) < 0.5 &&
      cropEdgeSum(c) > 0.0001
  );
}

function detectLayoutFromCrops(crops) {
  const list = (crops || []).filter(Boolean);
  if (!list.length) return null;
  // Стеки / пустой crop не принимать за «три в ряд» — иначе offset улетает в 95%
  if (cropsLookBlank(list)) return null;
  if (list.length === 5 || list.length === 6) return inferMultiCrops(list)?.layout || null;
  // A full-frame top/bottom split also has full-width crops, like Motion
  // stacks. Its non-overlapping bands distinguish it from clip-local masks.
  if (list.length===2 && list.every(isFullWidthCrop) &&
      nearlyZero(list[0].top,0.12) && nearlyZero(list[1].bottom,0.12) &&
      list[1].top-(100-list[0].bottom)>=-0.05) return "horizontal2";
  if (cropsLookLikeStack(list)) {
    if (list.length === 2) return "stack2";
    if (list.length === 3) return "stack3";
    if (list.length === 4) return "stack4";
  }
  if (list.length === 2) {
    const [a, b] = list;
    if (isFullHeightCrop(a) && isFullHeightCrop(b)) return "vertical2";
    if (isFullWidthCrop(a) && isFullWidthCrop(b)) return "horizontal2";
    const aH = 100 - a.top - a.bottom;
    const aW = 100 - a.left - a.right;
    return aH >= aW ? "vertical2" : "horizontal2";
  }
  if (list.length === 3) {
    const [a, b, c] = list;
    const horizontalTriple = detectHorizontalTriple(list);
    if (horizontalTriple) return horizontalTriple;
    if (isFullHeightCrop(a) && isFullHeightCrop(b) && isFullHeightCrop(c)) {
      return "triple";
    }
    if (isFullHeightCrop(a) && !isFullHeightCrop(b) && !isFullHeightCrop(c)) {
      return "tripleLeft";
    }
    if (!isFullHeightCrop(a) && !isFullHeightCrop(b) && isFullHeightCrop(c)) {
      return "tripleRight";
    }
    if (isFullHeightCrop(a)) return "tripleLeft";
    if (isFullHeightCrop(c)) return "tripleRight";
    return "triple";
  }
  if (list.length === 4) {
    const multi=inferMultiCrops(list);
    if (multi) return multi.layout;
    const [a,b,c,d]=list;
    const near=(x,y)=>Math.abs(x-y)<=0.12;
    // Four clips alone do not imply a 2×2 grid: verify every outer edge,
    // shared divider and gap before assigning the preset name.
    const quad=near(a.left,0)&&near(a.top,0)&&near(b.top,0)&&near(b.right,0)&&
      near(c.left,0)&&near(c.bottom,0)&&near(d.right,0)&&near(d.bottom,0)&&
      near(a.right,c.right)&&near(b.left,d.left)&&near(a.bottom,b.bottom)&&near(c.top,d.top)&&
      b.left-(100-a.right)>=-0.05&&c.top-(100-a.bottom)>=-0.05&&
      list.every(crop=>[crop.left,crop.top,crop.right,crop.bottom].every(Number.isFinite)&&
        crop.left+crop.right<100&&crop.top+crop.bottom<100);
    return quad?"quad":null;
  }
  return null;
}

function midGapBar(edgeA, edgeB) {
  if (!Number.isFinite(edgeA) || !Number.isFinite(edgeB)) return null;
  return (edgeA + edgeB) / 2;
}

function inferGapPxFromPercent(gapPercent, frameSize) {
  if (!Number.isFinite(gapPercent) || gapPercent < 0 || !frameSize) return null;
  const px = Math.round((gapPercent / 100) * frameSize);
  if (!Number.isFinite(px)) return null;
  return clamp(px, GAP_PX_MIN, GAP_PX_MAX);
}

function inferBarsFromCrops(layout, crops, size) {
  const c = (crops || []).filter(Boolean);
  if (!layout || !c.length) return null;
  const multi=getMultiLayout(layout);
  if (multi) {
    const inferred=inferMultiCrops(c);
    if (!inferred || inferred.layout!==layout) return null;
    const gapFromW=inferGapPxFromPercent(inferred.gapW,size && size.width);
    const gapFromH=inferGapPxFromPercent(inferred.gapH,size && size.height);
    const result={layout,gapPx:gapFromW!=null&&gapFromH!=null?Math.round((gapFromW+gapFromH)/2):gapFromW!=null?gapFromW:gapFromH,
      note:`${multi.name} · H ${roundBar(inferred.barH)}%`};
    if (multi.count===4) { result.bar4H=inferred.barH; if(inferred.barV!=null)result.bar4Center=inferred.barV; }
    else if (multi.count===5) {
      result.bar5H=inferred.barH;
      if(inferred.barV!=null) {
        if(layout==="fiveRows") result.bar5TopCenter=inferred.barV;
        else result.bar5V=inferred.barV;
      }
    }
    else result.bar6H=inferred.barH;
    return result;
  }

  if ((layout === "tripleTop" || layout === "tripleBottom") && c.length >= 3) {
    const inferred = inferHorizontalTriple(layout, c);
    const gapFromW = inferGapPxFromPercent(inferred.gapW, size && size.width);
    const gapFromH = inferGapPxFromPercent(inferred.gapH, size && size.height);
    return {
      layout, bar3V: inferred.barV, bar3H: inferred.barH,
      gapPx: gapFromW != null && gapFromH != null ? Math.round((gapFromW + gapFromH) / 2) : gapFromW != null ? gapFromW : gapFromH,
      note: `V ${roundBar(inferred.barV)}% · H ${roundBar(inferred.barH)}%`,
    };
  }

  if (layout === "vertical2" && c.length >= 2) {
    const leftEnd = 100 - c[0].right;
    const rightStart = c[1].left;
    const bar = midGapBar(leftEnd, rightStart);
    if (bar == null) return null;
    const gapPct = Math.max(0, rightStart - leftEnd);
    return {
      layout,
      bar2: bar,
      gapPx: inferGapPxFromPercent(gapPct, size && size.width),
      note: `V ${roundBar(bar)}%`,
    };
  }

  if (layout === "horizontal2" && c.length >= 2) {
    const topEnd = 100 - c[0].bottom;
    const bottomStart = c[1].top;
    const bar = midGapBar(topEnd, bottomStart);
    if (bar == null) return null;
    const gapPct = Math.max(0, bottomStart - topEnd);
    return {
      layout,
      bar2: bar,
      gapPx: inferGapPxFromPercent(gapPct, size && size.height),
      note: `H ${roundBar(bar)}%`,
    };
  }

  if (layout === "triple" && c.length === 3) {
    const inferred=inferVerticalTriple(c);
    if (!inferred) return null;
    return {
      layout,
      bar3Center: inferred.centerWidth,
      gapPx: inferGapPxFromPercent(inferred.gapW, size && size.width),
      note: `ширина центра ${roundBar(inferred.centerWidth)}%`,
    };
  }

  if (layout === "tripleLeft" && c.length >= 3) {
    const x1 = 100 - c[0].right;
    const x2 = c[1].left;
    const y1 = 100 - c[1].bottom;
    const y2 = c[2].top;
    const barV = midGapBar(x1, x2);
    const barH = midGapBar(y1, y2);
    if (barV == null || barH == null) return null;
    const gapW = Math.max(0, x2 - x1);
    const gapH = Math.max(0, y2 - y1);
    const gapFromW = inferGapPxFromPercent(gapW, size && size.width);
    const gapFromH = inferGapPxFromPercent(gapH, size && size.height);
    return {
      layout,
      bar3V: barV,
      bar3H: barH,
      gapPx:
        gapFromW != null && gapFromH != null
          ? Math.round((gapFromW + gapFromH) / 2)
          : gapFromW != null
            ? gapFromW
            : gapFromH,
      note: `V ${roundBar(barV)}% · H ${roundBar(barH)}%`,
    };
  }

  if (layout === "tripleRight" && c.length >= 3) {
    const x1 = 100 - c[0].right;
    const x2 = c[2].left;
    const y1 = 100 - c[0].bottom;
    const y2 = c[1].top;
    const barV = midGapBar(x1, x2);
    const barH = midGapBar(y1, y2);
    if (barV == null || barH == null) return null;
    const gapW = Math.max(0, x2 - x1);
    const gapH = Math.max(0, y2 - y1);
    const gapFromW = inferGapPxFromPercent(gapW, size && size.width);
    const gapFromH = inferGapPxFromPercent(gapH, size && size.height);
    return {
      layout,
      bar3V: barV,
      bar3H: barH,
      gapPx:
        gapFromW != null && gapFromH != null
          ? Math.round((gapFromW + gapFromH) / 2)
          : gapFromW != null
            ? gapFromW
            : gapFromH,
      note: `V ${roundBar(barV)}% · H ${roundBar(barH)}%`,
    };
  }

  if (layout === "quad" && c.length >= 4) {
    const x1 = 100 - c[0].right;
    const x2 = c[1].left;
    const y1 = 100 - c[0].bottom;
    const y2 = c[2].top;
    const barV = midGapBar(x1, x2);
    const barH = midGapBar(y1, y2);
    if (barV == null || barH == null) return null;
    const gapW = Math.max(0, x2 - x1);
    const gapH = Math.max(0, y2 - y1);
    const gapFromW = inferGapPxFromPercent(gapW, size && size.width);
    const gapFromH = inferGapPxFromPercent(gapH, size && size.height);
    return {
      layout,
      bar4V: barV,
      bar4H: barH,
      gapPx:
        gapFromW != null && gapFromH != null
          ? Math.round((gapFromW + gapFromH) / 2)
          : gapFromW != null
            ? gapFromW
            : gapFromH,
      note: `V ${roundBar(barV)}% · H ${roundBar(barH)}%`,
    };
  }

  return null;
}

async function readStackMotionState(clip, project, sequence, size) {
  const chain = await clip.getComponentChain();
  const motion = await findMotionOnChain(chain);
  if (!motion) return null;
  const params = findMotionScaleParams(motion.component);
  if (!params.positionParam) return null;
  const picked = pickBestPointRead(await collectParamReads(params.positionParam,project,sequence));
  if (!picked?.xy) return null;
  let {x,y} = picked.xy;
  if (Math.abs(x)>1.5 || Math.abs(y)>1.5) {
    x /= size.width;
    y /= size.height;
  }
  const scaleParam = params.scaleParam || params.scaleHeight;
  let scale = null;
  try {
    if (scaleParam) scale = pickBestNumberRead(await collectParamReads(scaleParam,project,sequence));
  } catch (_) { /* Position is sufficient to recover the divider. */ }
  return {x,y,scale,chain};
}

async function readStack2Geometry(clips, crops, project, sequence, size) {
  if (clips.length !== 2 || crops.length !== 2) return null;
  try {
    const motion = [];
    for (const clip of clips) motion.push(await readStackMotionState(clip,project,sequence,size));
    const dividerPercent = inferStackDivider(crops,motion);
    if (dividerPercent == null) return null;
    const info = {layout:"stack2", dividerPercent, note:`высота ${dividerPercent.toFixed(1)}%`};
    // Crop percentages alone cannot recover a stack's divider or pixel gap.
    // Only recover the gap if both clips expose their actual layer size.
    const heights = [];
    for (const state of motion) {
      let fit;
      try { fit = await resolveClipFittedHeight(state.chain,project,sequence,size); }
      catch (_) { return info; }
      if (!fit.measured || !Number.isFinite(state.scale) || state.scale<=0) return info;
      heights.push(fit.fittedH*state.scale/100);
    }
    const upperBottom = motion[0].y+heights[0]*(0.5-crops[0].bottom/100);
    const lowerTop = motion[1].y-heights[1]*(0.5-crops[1].top/100);
    const measuredGap = (lowerTop-upperBottom)*size.height;
    if (Number.isFinite(measuredGap) && measuredGap>=-0.5 && measuredGap<=GAP_PX_MAX+0.5) {
      info.gapPx = clamp(Math.round(measuredGap),GAP_PX_MIN,GAP_PX_MAX);
    }
    return info;
  } catch (_) {
    return null;
  }
}

function syncStack2Geometry(info) {
  barStack2 = clamp(info.dividerPercent,5,95);
  sliderStack2.paint();
  if (info.gapPx != null) setGapPx(info.gapPx);
  lastLayout = "stack2";
  if (contentOrient !== "portrait") setContentOrient("portrait");
  setActiveCount(2);
  saveSettings();
  return info;
}

function syncBarsFromCrops(crops, size) {
  if (!crops || !crops.length || crops.some((c) => !c)) return null;
  // Decide from the selected crops, never from a previous selection's layout.
  if (cropsLookBlank(crops)) return null;

  const layout = detectLayoutFromCrops(crops);
  if (!layout || isStackLayout(layout)) return null;
  const inferred = inferBarsFromCrops(layout, crops, size);
  if (!inferred) return null;
  selectTripleLayout(layout);

  if (inferred.bar2 != null) {
    bar2 = roundBar(inferred.bar2);
    slider2.paint();
  }
  if (inferred.bar3V != null) {
    bar3V = roundBar(inferred.bar3V);
    slider3V.paint();
  }
  if (inferred.bar3H != null) {
    bar3H = roundBar(inferred.bar3H);
    slider3H.paint();
  }
  if (inferred.bar3Center != null) {
    bar3Center = clamp(inferred.bar3Center,5,95);
    slider3V.paint();
  }
  if (inferred.bar4V != null) {
    bar4V = roundBar(inferred.bar4V);
    slider4V.paint();
  }
  if (inferred.bar4H != null) {
    bar4H = roundBar(inferred.bar4H);
    slider4H.paint();
  }
  if (inferred.bar4Center != null) { bar4Center=inferred.bar4Center; slider4Center.paint(); }
  if (inferred.bar5V != null) { bar5V=inferred.bar5V; slider5V.paint(); }
  if (inferred.bar5H != null) { bar5H=inferred.bar5H; slider5H.paint(); }
  if (inferred.bar5TopCenter != null) { bar5TopCenter=inferred.bar5TopCenter; slider5TopCenter.paint(); }
  if (inferred.bar6H != null) { bar6H=inferred.bar6H; slider6H.paint(); }
  selectMultiLayout(layout);
  if (inferred.gapPx != null && Number.isFinite(inferred.gapPx)) {
    setGapPx(inferred.gapPx);
  }

  lastLayout = layout;
  setActiveCount(layoutClipCount(layout));
  saveSettings();
  return inferred;
}

async function listTransformComponentsOnChain(chain) {
  const list = [];
  const count = chain.getComponentCount();
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }
    if (
      matchName === resolvedTransformMatchName ||
      TRANSFORM_MATCH_CANDIDATES.includes(matchName) ||
      /geometry|transform/i.test(matchName)
    ) {
      list.push({ index: i, component, matchName });
    }
  }
  return list;
}

/** Для UI — последний Transform (tweaks); первый — раскладка стека. */
async function findManagedTransformOnChain(chain) {
  const list = await listTransformComponentsOnChain(chain);
  if (list.length) {
    const last = list[list.length - 1];
    return { component: last.component, matchName: last.matchName };
  }
  const count = chain.getComponentCount();
  for (let i = 0; i < count; i += 1) {
    const component = chain.getComponentAtIndex(i);
    let matchName = "";
    try {
      matchName = await component.getMatchName();
    } catch (_) {
      matchName = "";
    }
    if (
      matchName === resolvedTransformMatchName ||
      TRANSFORM_MATCH_CANDIDATES.includes(matchName) ||
      /geometry|transform/i.test(matchName)
    ) {
      return { component, matchName };
    }
  }
  return null;
}

function createPointF(x, y) {
  // Важно: всегда явно ставить x/y — иначе Premiere пишет 32767
  let point;
  try {
    point = new ppro.PointF(Number(x), Number(y));
  } catch (_) {
    point = new ppro.PointF();
  }
  try {
    point.x = Number(x);
    point.y = Number(y);
  } catch (_) {
    /* ignore */
  }
  return point;
}

const transformValueCache = new Map(); // key → { posX, posY, scale, scaleIsPoint, positionIsNormalized }

async function clipCacheKey(trackItem) {
  let trackIndex = -1;
  let name = "";
  try {
    trackIndex = await trackItem.getTrackIndex();
  } catch (_) {
    /* ignore */
  }
  try {
    name = String(trackItem.name || "");
  } catch (_) {
    /* ignore */
  }
  return `v${trackIndex}:${name}`;
}

function cacheTransformValues(key, state) {
  if (!key) return;
  transformValueCache.set(key, {
    posX: state.posX,
    posY: state.posY,
    scale: state.scale,
    scaleIsPoint: state.scaleIsPoint,
    positionIsNormalized: state.positionIsNormalized,
    scaleWriteAsPercent: state.scaleWriteAsPercent,
  });
}

function asFiniteNumber(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function readXYFromObject(p) {
  if (p == null || typeof p !== "object") return null;

  const tryPair = (x, y) => {
    const nx = asFiniteNumber(x);
    const ny = asFiniteNumber(y);
    if (nx != null && ny != null) return { x: nx, y: ny };
    return null;
  };

  // Прямые поля PointF
  let hit = tryPair(p.x, p.y);
  if (hit) return hit;
  hit = tryPair(p.X, p.Y);
  if (hit) return hit;
  hit = tryPair(p._x, p._y);
  if (hit) return hit;

  try {
    hit = tryPair(Reflect.get(p, "x"), Reflect.get(p, "y"));
    if (hit) return hit;
  } catch (_) {
    /* ignore */
  }

  // Иногда координаты лежат в value / value.value
  try {
    if (p.value != null) {
      hit = readXYFromObject(p.value);
      if (hit) return hit;
      if (p.value.value != null) {
        hit = readXYFromObject(p.value.value);
        if (hit) return hit;
      }
    }
  } catch (_) {
    /* ignore */
  }

  // Редкий случай: строка "x, y" / массив
  try {
    if (typeof p.length === "number" && p.length >= 2) {
      hit = tryPair(p[0], p[1]);
      if (hit) return hit;
    }
  } catch (_) {
    /* ignore */
  }
  try {
    const s = String(p);
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,;x]\s*(-?\d+(?:\.\d+)?)/i);
    if (m) {
      hit = tryPair(m[1], m[2]);
      if (hit) return hit;
    }
  } catch (_) {
    /* ignore */
  }

  return null;
}

function readPointXY(raw) {
  if (raw == null) return { xy: null, dump: "null" };

  const dumpParts = [];
  try {
    dumpParts.push(`ctor=${raw.constructor && raw.constructor.name}`);
  } catch (_) {
    dumpParts.push("ctor=?");
  }

  // Кандидаты по документации Adobe:
  // Keyframe / PointKeyframe: .value.value → PointF
  // getValueAtTime: сразу PointF
  const candidates = [];
  const pushCandidate = (tag, getter) => {
    try {
      const p = getter();
      if (p != null) candidates.push({ tag, p });
    } catch (_) {
      dumpParts.push(`${tag}:err`);
    }
  };

  pushCandidate("vv", () => raw.value && raw.value.value);
  pushCandidate("v", () => raw.value);
  pushCandidate("raw", () => raw);

  for (const { tag, p } of candidates) {
    const xy = readXYFromObject(p);
    let xDump = "?";
    let yDump = "?";
    try {
      xDump = String(p && p.x);
      yDump = String(p && p.y);
    } catch (_) {
      xDump = "accessErr";
    }
    dumpParts.push(`${tag}:(${xDump},${yDump})`);
    if (xy) return { xy, dump: dumpParts.join(" | ") };
  }

  return { xy: null, dump: dumpParts.join(" | ") || "no-xy" };
}

function readScalarFromRaw(raw) {
  if (raw == null) return null;
  const direct = asFiniteNumber(raw);
  if (direct != null) return direct;

  try {
    // Keyframe: value.value = number
    if (raw.value != null) {
      const nested = asFiniteNumber(raw.value);
      if (nested != null) return nested;
      if (raw.value.value != null) {
        const deep = asFiniteNumber(raw.value.value);
        if (deep != null) return deep;
        const fromPoint = readXYFromObject(raw.value.value);
        if (fromPoint) return fromPoint.x;
      }
      const fromValuePoint = readXYFromObject(raw.value);
      if (fromValuePoint) return fromValuePoint.x;
    }
  } catch (_) {
    /* ignore */
  }

  const asPoint = readXYFromObject(raw);
  if (asPoint) return asPoint.x;
  return null;
}

async function collectParamReads(param, project, sequence) {
  if (!param) return [];

  const attempts = [];
  const pushAttempt = async (label, fn) => {
    try {
      const v = await fn();
      attempts.push({ label, v });
    } catch (err) {
      attempts.push({
        label,
        v: null,
        err: String(err && err.message ? err.message : err),
      });
    }
  };

  await pushAttempt("getStartValue", () => param.getStartValue());
  await pushAttempt("getValueAtTime(0s)", () =>
    param.getValueAtTime(ppro.TickTime.createWithSeconds(0))
  );

  // Время реального кейфрейма (если есть)
  try {
    if (typeof param.getKeyframeListAsTickTimes === "function") {
      const times = param.getKeyframeListAsTickTimes();
      if (times && times.length) {
        await pushAttempt("getValueAtTime(kf0)", () =>
          param.getValueAtTime(times[0])
        );
      }
    }
  } catch (_) {
    /* ignore */
  }

  if (sequence && typeof sequence.getPlayerPosition === "function") {
    try {
      const t = await sequence.getPlayerPosition();
      await pushAttempt("getValueAtTime(player)", () => param.getValueAtTime(t));
    } catch (_) {
      /* ignore */
    }
  }

  // Sync getKeyframePtr — и чтение x/y внутри lockedAccess
  if (project && typeof project.lockedAccess === "function") {
    try {
      let lockedXY = null;
      let lockedRaw = null;
      let lockedDump = "";
      project.lockedAccess(() => {
        try {
          if (typeof param.getKeyframePtr !== "function") return;
          const times = [];
          try {
            if (typeof param.getKeyframeListAsTickTimes === "function") {
              const list = param.getKeyframeListAsTickTimes();
              if (list && list.length) {
                for (let i = 0; i < list.length; i += 1) times.push(list[i]);
              }
            }
          } catch (_) {
            /* ignore */
          }
          if (!times.length) {
            times.push(ppro.TickTime.createWithSeconds(0));
          }
          for (let i = 0; i < times.length; i += 1) {
            const kf = param.getKeyframePtr(times[i]);
            if (!kf) continue;
            lockedRaw = kf;
            // Извлекаем x/y сразу, пока host-объект «живой»
            let point = null;
            try {
              point =
                kf.value && kf.value.value != null ? kf.value.value : kf.value;
            } catch (_) {
              point = null;
            }
            const xy = readXYFromObject(point) || readXYFromObject(kf);
            if (xy) {
              lockedXY = xy;
              lockedDump = `kf[${i}]=(${xy.x},${xy.y})`;
              break;
            }
          }
        } catch (err) {
          lockedDump = `lockedErr:${err && err.message ? err.message : err}`;
        }
      });
      if (lockedXY) {
        attempts.push({
          label: "lockedKeyframe",
          v: { x: lockedXY.x, y: lockedXY.y },
          dumpHint: lockedDump,
        });
      } else if (lockedRaw) {
        attempts.push({ label: "getKeyframePtr", v: lockedRaw, dumpHint: lockedDump });
      }
    } catch (_) {
      /* ignore */
    }
  }

  return attempts;
}

function pickBestPointRead(attempts) {
  const dumps = [];
  for (const attempt of attempts) {
    if (!attempt) continue;
    if (attempt.v == null) {
      dumps.push(`${attempt.label}:${attempt.err || "empty"}`);
      continue;
    }
    // Уже готовая пара из lockedAccess
    if (
      typeof attempt.v === "object" &&
      asFiniteNumber(attempt.v.x) != null &&
      asFiniteNumber(attempt.v.y) != null &&
      attempt.label === "lockedKeyframe"
    ) {
      dumps.push(`${attempt.label}:${attempt.dumpHint || "ok"}`);
      return {
        xy: { x: Number(attempt.v.x), y: Number(attempt.v.y) },
        dump: dumps.join(" || "),
      };
    }
    const { xy, dump } = readPointXY(attempt.v);
    dumps.push(`${attempt.label}:${attempt.dumpHint || dump}`);
    if (xy) return { xy, dump: dumps.join(" || ") };
  }
  return { xy: null, dump: dumps.join(" || ") };
}

function pickBestNumberRead(attempts) {
  for (const attempt of attempts) {
    if (!attempt || attempt.v == null) continue;
    const n = readScalarFromRaw(attempt.v);
    if (n != null) return n;
  }
  return null;
}

function listComponentParams(component) {
  const names = [];
  const count = getParamCountSafe(component);
  for (let i = 0; i < count; i += 1) {
    const param = component.getParam(i);
    names.push(`${i}:${param.displayName || "?"}`);
  }
  return names;
}

function findParam(component, aliases) {
  const count = getParamCountSafe(component);
  for (let i = 0; i < count; i += 1) {
    const param = component.getParam(i);
    const name = String(param.displayName || "").trim();
    if (aliases.some((alias) => name.toLowerCase() === alias.toLowerCase())) {
      return param;
    }
  }
  // частичное совпадение
  for (let i = 0; i < count; i += 1) {
    const param = component.getParam(i);
    const name = String(param.displayName || "").trim().toLowerCase();
    if (
      aliases.some(
        (alias) =>
          name.includes(String(alias).toLowerCase()) ||
          String(alias).toLowerCase().includes(name)
      )
    ) {
      return param;
    }
  }
  return null;
}

async function findPositionAndScaleParams(component, project, sequence) {
  let positionParam = findParam(component, TRANSFORM_PARAM_ALIASES.position);
  let scaleParam =
    findParam(component, TRANSFORM_PARAM_ALIASES.scale) ||
    findParam(component, TRANSFORM_PARAM_ALIASES.scaleWidth);

  // Fallback: первый point-like после Anchor — часто Position
  if (!positionParam) {
    const count = getParamCountSafe(component);
    for (let i = 0; i < count; i += 1) {
      const param = component.getParam(i);
      const name = String(param.displayName || "").toLowerCase();
      if (/anchor|опорн|якорь/.test(name)) continue;
      const attempts = await collectParamReads(param, project, sequence);
      if (pickBestPointRead(attempts).xy) {
        positionParam = param;
        break;
      }
    }
  }

  if (!scaleParam) {
    const count = getParamCountSafe(component);
    for (let i = 0; i < count; i += 1) {
      const param = component.getParam(i);
      const name = String(param.displayName || "").toLowerCase();
      if (!/scale|масштаб|height|ширин|высот/.test(name)) continue;
      scaleParam = param;
      break;
    }
  }

  return { positionParam, scaleParam };
}

function setParamPoint(project, compoundAction, param, x, y) {
  if (!param) return;
  const keyframe = param.createKeyframe(createPointF(x, y));
  compoundAction.addAction(param.createSetValueAction(keyframe, true));
}

function panelLabelsForLayout(layout, count) {
  const multi=getMultiLayout(layout);
  if (multi) return multi.labels.slice(0,count);
  if (layout === "horizontal2" || layout === "stack2") {
    return ["Верхняя", "Нижняя"].slice(0, count);
  }
  if (layout === "stack3") {
    return ["Верхняя", "Средняя", "Нижняя"].slice(0, count);
  }
  if (layout === "stack4") {
    return ["1 сверху", "2", "3", "4 снизу"].slice(0, count);
  }
  if (layout === "triple") return ["Слева", "Центр", "Справа"].slice(0, count);
  if (layout === "tripleLeft") {
    return ["Слева", "Справа верх", "Справа низ"].slice(0, count);
  }
  if (layout === "tripleRight") {
    return ["Слева верх", "Слева низ", "Справа"].slice(0, count);
  }
  if (layout === "tripleTop") return ["Сверху слева", "Сверху справа", "Снизу широкий"].slice(0, count);
  if (layout === "tripleBottom") return ["Сверху широкий", "Снизу слева", "Снизу справа"].slice(0, count);
  if (layout === "quad") return ["TL", "TR", "BL", "BR"].slice(0, count);
  if (layout === "vertical2") return ["Слева", "Справа"].slice(0, count);
  return Array.from({ length: count }, (_, i) => `Панель ${i + 1}`);
}

const transformPanelsEl = document.getElementById("transformPanels");
let transformWriteChain = Promise.resolve();
let activeTransformControls = [];

function enqueueTransformWrite(task) {
  transformWriteChain = transformWriteChain
    .then(task)
    .catch((err) => {
      console.error(err);
      setStatus(
        `Ошибка Transform: ${err && err.message ? err.message : err}`,
        "error"
      );
    });
  return transformWriteChain;
}

function prepareTransformState(state) {
  state.scaleWriteAsPercent = state.scale > 3 || state.scale === 0;
  if (!state.scaleWriteAsPercent && state.scale <= 3) {
    state.scale = state.scale * 100;
  }
  if (
    state.positionIsNormalized === false &&
    state.posX <= 100 &&
    state.posY <= 100
  ) {
    state.posModePercent = true;
  }
  const ui = posToUi(state);
  state.uiX = ui.x;
  state.uiY = ui.y;
  return state;
}

// Pure drag state: changing Ctrl rebases at the last pointer/value, so it never
// reinterprets the current pointer as an absolute value or loses fractional steps.
function createTransformSliderDrag({ min, max, step, gamma, fineFactor = 0.1 }) {
  const limit = (value, low, high) => Math.min(high, Math.max(low, value));
  const curve = gamma && gamma > 0 ? gamma : 1;
  const tidy = (value) => Number(value.toFixed(10));
  const valueToT = (value) => {
    const linear = limit((value - min) / (max - min || 1), 0, 1);
    if (curve === 1) return linear;
    const u = linear * 2 - 1;
    return (Math.sign(u) * Math.pow(Math.abs(u), 1 / curve) + 1) / 2;
  };
  const rawFromT = (t) => {
    // Extrapolate while dragging outside the track, then clamp the final value.
    // This lets a fine drag continue past the visible end of a short slider.
    const u = t * 2 - 1;
    const shaped = curve === 1 ? t : (Math.sign(u) * Math.pow(Math.abs(u), curve) + 1) / 2;
    return min + shaped * (max - min);
  };
  let state = null;
  const rebase = () => {
    state.anchorX = state.lastX;
    state.anchorValue = state.value;
    state.anchorT = valueToT(state.value);
  };
  const setFine = (fine) => {
    if (!state || state.fine === Boolean(fine)) return;
    state.fine = Boolean(fine);
    rebase();
  };
  return {
    valueToT,
    start({ clientX, left, width, value, fine }) {
      if (!Number.isFinite(width) || width <= 0) return value;
      const startValue = fine ? value : limit(Math.round(rawFromT(limit((clientX - left) / width, 0, 1)) / step) * step, min, max);
      state = { lastX: clientX, width, value: tidy(startValue), fine: Boolean(fine) };
      rebase();
      return state.value;
    },
    move(clientX, fine, width) {
      if (!state) return null;
      setFine(fine);
      if (Number.isFinite(width) && width > 0 && width !== state.width) {
        rebase();
        state.width = width;
      }
      if (clientX === state.lastX) return state.value;
      state.lastX = clientX;
      const ratio = state.fine ? fineFactor : 1;
      const quantum = step * ratio;
      const delta = (rawFromT(state.anchorT + (clientX - state.anchorX) / state.width) - state.anchorValue) * ratio;
      state.value = tidy(limit(state.anchorValue + Math.round(delta / quantum) * quantum, min, max));
      if (state.value === min || state.value === max) rebase();
      return state.value;
    },
    setFine,
    stop() { state = null; },
  };
}

function bindTfSliderControl({
  trackEl,
  fillEl,
  thumbEl,
  numEl,
  min,
  max,
  step,
  getValue,
  setValue,
  onChange,
  decimals,
  gamma,
}) {
  let dragging = false;
  let fineMode = false;
  let pointerMoveSeen = false;
  const drag = createTransformSliderDrag({ min, max, step, gamma });

  const paint = () => {
    const v = getValue();
    const pct = drag.valueToT(v) * 100;
    fillEl.style.width = `${pct}%`;
    thumbEl.style.left = `${pct}%`;
    const fractional = Math.abs(v - Math.round(v)) > 1e-8;
    numEl.value = String(Number(Number(v).toFixed(Math.max(decimals, fractional ? 4 : 0))));
  };

  // Live в Premiere + один финальный write на отпускании
  const preview = (v) => {
    setValue(v);
    paint();
    onChange(v);
  };

  const commit = (v) => {
    setValue(v);
    paint();
    onChange(v);
  };

  const startDrag = (event) => {
    // A native mouse drag can emit both pointerdown and compatibility mousedown.
    if (dragging) return;
    const rect = trackEl.getBoundingClientRect();
    if (!rect.width) return;
    dragging = true;
    pointerMoveSeen = false;
    fineMode = Boolean(event.ctrlKey);
    trackEl.classList.add("is-dragging");
    trackEl.classList.toggle("is-fine", fineMode);
    const value = drag.start({ clientX:event.clientX, left:rect.left, width:rect.width, value:getValue(), fine:fineMode });
    if (value !== getValue()) preview(value);
    window.addEventListener("keydown", onModifier, true);
    window.addEventListener("keyup", onModifier, true);
    window.addEventListener("blur", endDrag);
    window.addEventListener("pointermove", moveDrag);
    window.addEventListener("mousemove", moveDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    window.addEventListener("mouseup", endDrag);
    if (typeof trackEl.setPointerCapture === "function" && event.pointerId != null) {
      try {
        trackEl.setPointerCapture(event.pointerId);
      } catch (_) {
        /* ignore */
      }
    }
    if (event.preventDefault) event.preventDefault();
  };

  const moveDrag = (event) => {
    if (!dragging) return;
    if (event.type === "pointermove") pointerMoveSeen = true;
    else if (event.type === "mousemove" && pointerMoveSeen) return;
    if (typeof event.ctrlKey === "boolean") setFineMode(event.ctrlKey);
    const value = drag.move(event.clientX, fineMode, trackEl.getBoundingClientRect().width);
    if (value != null && value !== getValue()) preview(value);
  };

  const setFineMode = (enabled) => {
    fineMode = Boolean(enabled);
    drag.setFine(fineMode);
    trackEl.classList.toggle("is-fine", fineMode);
  };

  const onModifier = (event) => {
    if (!dragging) return;
    if (event.key === "Control") setFineMode(event.type === "keydown");
    else if (typeof event.ctrlKey === "boolean") setFineMode(event.ctrlKey);
  };

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    drag.stop();
    fineMode = false;
    trackEl.classList.remove("is-dragging");
    trackEl.classList.remove("is-fine");
    window.removeEventListener("keydown", onModifier, true);
    window.removeEventListener("keyup", onModifier, true);
    window.removeEventListener("blur", endDrag);
    window.removeEventListener("pointermove", moveDrag);
    window.removeEventListener("mousemove", moveDrag);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", endDrag);
    window.removeEventListener("mouseup", endDrag);
  };

  trackEl.addEventListener("pointerdown", startDrag);
  trackEl.addEventListener("pointermove", moveDrag);
  trackEl.addEventListener("pointerup", endDrag);
  trackEl.addEventListener("pointercancel", endDrag);
  trackEl.addEventListener("mousedown", startDrag);

  const applyNum = () => {
    const n = Number(String(numEl.value).replace(",", "."));
    if (Number.isFinite(n)) commit(clamp(n, min, max));
    else paint();
  };
  numEl.addEventListener("change", applyNum);
  numEl.addEventListener("blur", applyNum);
  numEl.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      applyNum();
      numEl.blur();
    }
  });

  paint();
}

function renderTransformEditor(project, state, label) {
  const editor = document.createElement("div");
  editor.className = "transform-editor";
  editor.innerHTML = `
    <div class="transform-editor-title">${label}</div>
    <div class="tf-control">
      <div class="tf-control-label">Pos X</div>
      <div class="tf-track" data-act="x">
        <div class="tf-fill"></div>
        <div class="tf-thumb"></div>
      </div>
      <input class="tf-num" data-act="x" type="text" inputmode="decimal" autocomplete="off" />
    </div>
    <div class="tf-control">
      <div class="tf-control-label">Pos Y</div>
      <div class="tf-track" data-act="y">
        <div class="tf-fill"></div>
        <div class="tf-thumb"></div>
      </div>
      <input class="tf-num" data-act="y" type="text" inputmode="decimal" autocomplete="off" />
    </div>
    <div class="tf-control">
      <div class="tf-control-label">Scale</div>
      <div class="tf-track" data-act="s">
        <div class="tf-fill"></div>
        <div class="tf-thumb"></div>
      </div>
      <input class="tf-num" data-act="s" type="text" inputmode="decimal" autocomplete="off" />
    </div>
    <p class="tf-hint">Pos ±2000, Scale 1–400%. Ctrl при перетаскивании — в 10 раз точнее, шаг 0,1. Порядок: Crop → Transform.</p>
  `;

  const pushLive = () => {
    enqueueTransformWrite(async () => {
      await writeTransformState(project, state);
    });
  };

  const bindAxis = (axis, min, max, step, decimals, getValue, setValue, gamma) => {
    const trackEl = editor.querySelector(`.tf-track[data-act="${axis}"]`);
    bindTfSliderControl({
      trackEl,
      fillEl: trackEl.querySelector(".tf-fill"),
      thumbEl: trackEl.querySelector(".tf-thumb"),
      numEl: editor.querySelector(`input.tf-num[data-act="${axis}"]`),
      min,
      max,
      step,
      decimals,
      gamma,
      getValue,
      setValue,
      onChange: pushLive,
    });
  };

  bindAxis("x", TF_POS_MIN, TF_POS_MAX, 1, 0, () => state.uiX, (v) => {
    state.uiX = v;
    uiToPos(state, state.uiX, state.uiY);
  }, TF_POS_SLIDER_GAMMA);
  bindAxis("y", TF_POS_MIN, TF_POS_MAX, 1, 0, () => state.uiY, (v) => {
    state.uiY = v;
    uiToPos(state, state.uiX, state.uiY);
  }, TF_POS_SLIDER_GAMMA);
  bindAxis("s", TF_SCALE_MIN, TF_SCALE_MAX, 1, 0, () => state.scale, (v) => {
    state.scale = v;
  }, 1);

  return editor;
}

function renderTransformPanels(project, states, layout) {
  if (!states.length) {
    clearTransformPanelsUi(
      "На выделенных клипах нет Transform. Сначала примени сплит."
    );
    return;
  }

  const labels = panelLabelsForLayout(layout || lastLayout, states.length);
  transformPanelsEl.innerHTML = "";
  activeTransformControls = states.map(prepareTransformState);

  const shell = document.createElement("div");
  shell.className = "transform-shell";

  const tabs = document.createElement("div");
  tabs.className = "transform-tabs";

  const editorHost = document.createElement("div");
  editorHost.style.flex = "1";
  editorHost.style.minWidth = "0";

  let activeIndex = 0;

  const showEditor = (index) => {
    activeIndex = index;
    Array.from(tabs.children).forEach((btn, i) => {
      if (i === index) btn.classList.add("is-active");
      else btn.classList.remove("is-active");
    });
    editorHost.innerHTML = "";
    editorHost.appendChild(
      renderTransformEditor(
        project,
        activeTransformControls[index],
        labels[index] || `Панель ${index + 1}`
      )
    );
  };

  activeTransformControls.forEach((state, index) => {
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "transform-tab";
    tab.textContent = labels[index] || `Панель ${index + 1}`;
    tab.addEventListener("click", () => showEditor(index));
    tabs.appendChild(tab);
  });

  shell.appendChild(tabs);
  shell.appendChild(editorHost);
  transformPanelsEl.appendChild(shell);
  showEditor(0);
}

async function readTransformState(trackItem, project, sequence) {
  const chain = await trackItem.getComponentChain();
  const found = await findManagedTransformOnChain(chain);
  if (!found) return null;

  const component = found.component;
  const { positionParam, scaleParam } = await findPositionAndScaleParams(
    component,
    project,
    sequence
  );

  let posX = 0.5;
  let posY = 0.5;
  let scale = 100;
  let scaleIsPoint = false;
  let positionIsNormalized = true;
  let readOk = false;
  let readSource = "";
  let rawPosDump = "";

  if (!positionParam) {
    throw new Error(
      `У Transform нет Position. Параметры: ${listComponentParams(component).join(", ") || "нет"}`
    );
  }

  const posAttempts = await collectParamReads(
    positionParam,
    project,
    sequence
  );
  const posPick = pickBestPointRead(posAttempts);
  rawPosDump = posPick.dump || "";

  if (posPick.xy) {
    posX = posPick.xy.x;
    posY = posPick.xy.y;
    readOk = true;
    readSource = "host";
    if (Math.abs(posX) > 2 || Math.abs(posY) > 2) {
      positionIsNormalized = false;
    }
  }

  if (scaleParam) {
    const scAttempts = await collectParamReads(scaleParam, project, sequence);
    const scXY = pickBestPointRead(scAttempts).xy;
    const scNum = pickBestNumberRead(scAttempts);
    if (scXY) {
      scale = scXY.x;
      scaleIsPoint = true;
      if (Math.abs(scale) <= 3) scale *= 100;
    } else if (scNum != null) {
      scale = scNum;
      scaleIsPoint = false;
      if (Math.abs(scale) <= 3) scale *= 100;
    }
  }

  // Fallback: последнее записанное нами значение (PointF из Premiere часто непрозрачен)
  if (!readOk) {
    const key = await clipCacheKey(trackItem);
    const cached = transformValueCache.get(key);
    if (cached) {
      posX = cached.posX;
      posY = cached.posY;
      scale = cached.scale;
      scaleIsPoint = cached.scaleIsPoint;
      positionIsNormalized = cached.positionIsNormalized;
      readOk = true;
      readSource = "cache";
      rawPosDump = `${rawPosDump || "host-fail"} || cache`;
    }
  }

  return {
    trackItem,
    matchName: found.matchName,
    positionParam,
    scaleParam,
    posX,
    posY,
    scale,
    scaleIsPoint,
    positionIsNormalized,
    readOk,
    readSource,
    rawPosDump,
    positionName: positionParam.displayName || "Position",
  };
}

async function writeTransformState(project, state) {
  if (!state || !state.positionParam) {
    throw new Error("Нет параметра Position у Transform");
  }

  let ok = false;
  project.lockedAccess(() => {
    ok = project.executeTransaction((compoundAction) => {
      setParamPoint(
        project,
        compoundAction,
        state.positionParam,
        state.posX,
        state.posY
      );

      if (state.scaleParam) {
        const scaleOut = state.scaleWriteAsPercent
          ? state.scale
          : state.scale / 100;
        if (state.scaleIsPoint) {
          setParamPoint(
            project,
            compoundAction,
            state.scaleParam,
            scaleOut,
            scaleOut
          );
        } else {
          setParamNumber(project, compoundAction, state.scaleParam, scaleOut);
        }
      }
    }, "Split Stack: Transform live");
  });

  if (!ok) throw new Error("Не удалось записать Transform");

  try {
    const key = await clipCacheKey(state.trackItem);
    cacheTransformValues(key, state);
  } catch (_) {
    /* ignore */
  }
}

/** Выставить Position/Scale после apply сплита (стеки в вертикальном кадре). */
async function applyLayoutTransform(
  project,
  sequence,
  trackItem,
  transformValues,
  size
) {
  if (!transformValues) return;
  const state = await readTransformState(trackItem, project, sequence);
  if (!state) {
    throw new Error("После вставки нет Transform для записи Position/Scale");
  }
  prepareTransformState(state);
  const nx = Number(transformValues.posX);
  const ny = Number(transformValues.posY);
  // Пишем в той системе, которую Premiere уже отдал на свежем Transform
  if (state.positionIsNormalized) {
    state.posX = nx;
    state.posY = ny;
  } else if (state.posModePercent || (state.posX <= 100 && state.posY <= 100)) {
    state.posModePercent = true;
    state.posX = nx * 100;
    state.posY = ny * 100;
  } else if (size && size.width && size.height) {
    state.posX = nx * size.width;
    state.posY = ny * size.height;
  } else {
    state.positionIsNormalized = true;
    state.posX = nx;
    state.posY = ny;
  }
  state.scale = clamp(Number(transformValues.scale), TF_SCALE_MIN, TF_SCALE_MAX);
  state.scaleWriteAsPercent = true;
  const ui = posToUi(state);
  state.uiX = ui.x;
  state.uiY = ui.y;
  await writeTransformState(project, state);
}

function clearTransformPanelsUi(message) {
  activeTransformControls = [];
  transformPanelsEl.innerHTML = `<p class="meta">${
    message || "Нет панелей Transform."
  }</p>`;
}

function posToUi(state) {
  // UI: −2000…2000, 0 = центр; единый делитель TF_POS_UNIT
  if (state.positionIsNormalized) {
    return {
      x: (state.posX - 0.5) * TF_POS_UNIT,
      y: (state.posY - 0.5) * TF_POS_UNIT,
    };
  }
  if (state.posX <= 100 && state.posY <= 100) {
    return {
      x: (state.posX - 50) * (TF_POS_UNIT / 100),
      y: (state.posY - 50) * (TF_POS_UNIT / 100),
    };
  }
  return { x: state.posX, y: state.posY };
}

function uiToPos(state, uiX, uiY) {
  if (state.positionIsNormalized) {
    state.posX = 0.5 + uiX / TF_POS_UNIT;
    state.posY = 0.5 + uiY / TF_POS_UNIT;
    return;
  }
  if (state.posModePercent) {
    state.posX = 50 + uiX / (TF_POS_UNIT / 100);
    state.posY = 50 + uiY / (TF_POS_UNIT / 100);
    return;
  }
  state.posX = uiX;
  state.posY = uiY;
}

async function reloadTransformPanels(expectedCount = null) {
  setStatus("Читаю Transform и разделители с выделения…");
  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;
  const selected = await getSelectedVideoClips(sequence);
  const clips = expectedCount == null ? selected : selected.slice(0,expectedCount);
  if (!clips.length) {
    clearTransformPanelsUi("Выдели клипы со сплитом.");
    setStatus("Нет выделенных клипов", "error");
    return;
  }

  const size = await getSequenceSize(sequence);
  const crops = [];
  for (let i = 0; i < clips.length; i += 1) {
    try {
      crops.push(await readCropValues(clips[i], project, sequence));
    } catch (_) {
      crops.push(null);
    }
  }

  const stackInfo = await readStack2Geometry(clips,crops,project,sequence,size);
  const barInfo = stackInfo ? syncStack2Geometry(stackInfo) : syncBarsFromCrops(crops, size);

  const states = [];
  const notes = [];
  if (barInfo) {
    notes.push(`Разделитель: ${barInfo.note}`);
  } else if (crops.some(Boolean)) {
    notes.push("Разделитель: не удалось восстановить из Crop");
  }

  for (let i = 0; i < clips.length; i += 1) {
    try {
      const state = await readTransformState(clips[i], project, sequence);
      if (state) {
        states.push(state);
        const ui = posToUi(state);
        const src =
          state.readSource === "cache"
            ? " [cache]"
            : state.readOk
              ? ""
              : " [read fail]";
        notes.push(
          `#${i + 1} ${state.positionName}: raw(${state.posX.toFixed(3)}, ${state.posY.toFixed(3)}) → UI(${ui.x.toFixed(0)}, ${ui.y.toFixed(0)}) scale ${state.scale.toFixed(0)}${src}`
        );
        if ((!state.readOk || state.readSource === "cache") && state.rawPosDump) {
          notes.push(`  dump: ${String(state.rawPosDump).slice(0, 220)}`);
        }
      } else {
        notes.push(`#${i + 1}: Transform не найден`);
      }
    } catch (err) {
      notes.push(`#${i + 1}: ${err && err.message ? err.message : err}`);
    }
  }

  const layout =
    (barInfo && barInfo.layout) ||
    resolveLayoutForClipCount(clips.length) ||
    lastLayout;
  renderTransformPanels(project, states, layout);
  setStatus(
    states.length || barInfo
      ? `Считано ${states.length} клип(ов).\n${notes.join("\n")}`
      : `Transform не прочитан.\n${notes.join("\n")}`,
    states.length || barInfo ? "ok" : "error"
  );
}

async function setCropValuesOnClip(project, trackItem, cropValues) {
  const chain = await trackItem.getComponentChain();
  const found = await findManagedCropOnChain(chain);
  if (!found) {
    throw new Error(
      "На клипе нет Crop. Сначала примени раскладку, потом «Обновить»."
    );
  }

  const cropOnClip = found.component;
  const left = findParam(cropOnClip, CROP_PARAM_ALIASES.left);
  const top = findParam(cropOnClip, CROP_PARAM_ALIASES.top);
  const right = findParam(cropOnClip, CROP_PARAM_ALIASES.right);
  const bottom = findParam(cropOnClip, CROP_PARAM_ALIASES.bottom);

  if (!left || !top || !right || !bottom) {
    throw new Error("Не найдены параметры Crop на клипе.");
  }

  let okValues = false;
  project.lockedAccess(() => {
    okValues = project.executeTransaction((compoundAction) => {
      setParamNumber(project, compoundAction, left, cropValues.left || 0);
      setParamNumber(project, compoundAction, top, cropValues.top || 0);
      setParamNumber(project, compoundAction, right, cropValues.right || 0);
      setParamNumber(project, compoundAction, bottom, cropValues.bottom || 0);
    }, "Split Stack: update Crop");
  });

  if (!okValues) {
    throw new Error("Не удалось обновить Crop");
  }
}

function describeLayout(layout) {
  const multi=getMultiLayout(layout);
  if (multi) return multi.name;
  const custom=/^custom([2-6])$/.exec(layout);
  if (custom) return "произвольная раскладка";
  if (layout === "vertical2") return "вертикальный сплит";
  if (layout === "horizontal2") return "горизонтальный сплит";
  if (layout === "stack2") return "стек 2 (верх/низ)";
  if (layout === "stack3") return "стек 3 полосы";
  if (layout === "stack4") return "стек 4 полосы";
  if (layout === "triple") return "три в ряд";
  if (layout === "tripleLeft") return "вертикаль слева (1+2)";
  if (layout === "tripleRight") return "вертикаль справа (2+1)";
  if (layout === "tripleTop") return "два сверху + широкий снизу";
  if (layout === "tripleBottom") return "широкий сверху + два снизу";
  if (layout === "quad") return "сетка 2×2";
  return layout;
}

function layoutClipCount(layout) {
  const multi=getMultiLayout(layout);
  if (multi) return multi.count;
  const custom=/^custom([2-6])$/.exec(layout);
  if (custom) return Number(custom[1]);
  if (
    layout === "triple" ||
    layout === "tripleLeft" ||
    layout === "tripleRight" ||
    layout === "tripleTop" ||
    layout === "tripleBottom" ||
    layout === "stack3"
  ) {
    return 3;
  }
  if (layout === "quad" || layout === "stack4") return 4;
  return 2;
}

function layoutFitsOrient(layout) {
  if (!layout) return false;
  if (contentOrient === "portrait") {
    return (
      layout === "stack2" ||
      layout === "stack3" ||
      layout === "stack4" ||
      layout === "horizontal2"
    );
  }
  return (
    layout !== "stack2" && layout !== "stack3" && layout !== "stack4"
  );
}

function resolveLayoutForClipCount(clipCount) {
  if (
    lastLayout &&
    layoutClipCount(lastLayout) === clipCount &&
    layoutFitsOrient(lastLayout)
  ) {
    return lastLayout;
  }
  if (contentOrient === "portrait") {
    if (clipCount === 2) return "stack2";
    if (clipCount === 3) return "stack3";
    if (clipCount === 4) return "stack4";
    return null;
  }
  if (clipCount === 2) return "vertical2";
  if (clipCount === 3) return layout3;
  if (clipCount === 4) return multiLayout4;
  if (clipCount === 5) return multiLayout5;
  if (clipCount === 6) return multiLayout6;
  return null;
}

function buildCropsForLayout(layout, size) {
  const gapW = (gapPx / size.width) * 100;
  const gapH = (gapPx / size.height) * 100;
  const multi=getMultiLayout(layout);
  if (multi) {
    const h=multi.count===4?bar4H:multi.count===5?bar5H:bar6H;
    const v=multi.tripleRow?bar4Center:layout==="fiveRows"?bar5TopCenter:bar5V;
    const widthName=multi.tripleRow?"ширина центра троицы":layout==="fiveRows"?"ширина верхнего центра":"ширина главного";
    return {crops:buildMultiCrops(layout,v,h,gapW,gapH),
      summary:`${multi.widthControl?`${widthName} ${v.toFixed(1)}% · `:""}H ${h.toFixed(1)}%`};
  }

  if (layout === "vertical2") {
    const bar = clampBarPosition(bar2, gapW);
    return {
      crops: buildVerticalCrops(bar, gapW),
      summary: `V ${bar.toFixed(1)}%`,
    };
  }
  if (layout === "horizontal2") {
    const bar = clampBarPosition(bar2, gapH);
    return {
      crops: buildHorizontalCrops(bar, gapH),
      summary: `H ${bar.toFixed(1)}%`,
    };
  }
  if (layout === "stack2" || layout === "stack3" || layout === "stack4") {
    const n = layout === "stack2" ? 2 : layout === "stack3" ? 3 : 4;
    const built = buildStackLayout(n, gapH, size,n===2?barStack2:50);
    return {
      crops: built.crops,
      transforms: built.transforms,
      summary: `${layout}${n===2?` · граница ${barStack2.toFixed(1)}%`:""} · щель ${built.gapPxEff}px · Motion/Crop по кадру каждого клипа`,
    };
  }
  if (layout === "triple") {
    return {
      crops: buildTripleCrops(bar3Center, gapW),
      summary: `ширина центра ${bar3Center.toFixed(1)}% · боковые равны`,
    };
  }
  if (layout === "tripleLeft") {
    return {
      crops: buildTripleLeftCrops(bar3V, bar3H, gapW, gapH),
      summary: `V ${bar3V.toFixed(1)}% · H ${bar3H.toFixed(1)}%`,
    };
  }
  if (layout === "tripleRight") {
    return {
      crops: buildTripleRightCrops(bar3V, bar3H, gapW, gapH),
      summary: `V ${bar3V.toFixed(1)}% · H ${bar3H.toFixed(1)}%`,
    };
  }
  if (layout === "quad") {
    return {
      crops: buildQuadCrops(bar4V, bar4H, gapW, gapH),
      summary: `V ${bar4V.toFixed(1)}% · H ${bar4H.toFixed(1)}%`,
    };
  }
  if (layout === "tripleTop" || layout === "tripleBottom") {
    return {
      crops: buildHorizontalTriple(layout, bar3V, bar3H, gapW, gapH),
      summary: `V ${bar3V.toFixed(1)}% · H ${bar3H.toFixed(1)}%`,
    };
  }
  throw new Error(`Неизвестная раскладка: ${layout}`);
}

async function getProjectContext() {
  const project = await ppro.Project.getActiveProject();
  if (!project) {
    setStatus("Нет активного проекта", "error");
    return null;
  }
  const sequence = await project.getActiveSequence();
  if (!sequence) {
    setStatus("Нет активной секвенции", "error");
    return null;
  }
  return { project, sequence };
}

async function applyLayout(layout) {
  setStatus("Применяю раскладку…");
  selectTripleLayout(layout);
  if (layout==="quad" || getMultiLayout(layout)) {
    selectMultiLayout(layout);
    setActiveCount(layoutClipCount(layout));
  }

  if (
    layout === "stack2" ||
    layout === "stack3" ||
    layout === "stack4"
  ) {
    if (contentOrient !== "portrait") setContentOrient("portrait");
  } else if (layout !== "horizontal2" && contentOrient !== "landscape") {
    setContentOrient("landscape");
  }

  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;

  const selected = await getSelectedVideoClips(sequence);
  const needed = layoutClipCount(layout);

  if (selected.length < needed) {
    setStatus(
      `Для этой раскладки нужно минимум ${needed} видеоклипа (сейчас: ${selected.length}).`,
      "error"
    );
    return;
  }

  // Верхние N треков; лишние в выделении игнорируем (часто выделяют всю стопку)
  const clips = selected.slice(0, needed);
  const extrasNote =
    selected.length > needed
      ? `\nВзял верхние ${needed} из ${selected.length} выделенных.`
      : "";

  const size = await getSequenceSize(sequence);
  const { crops, transforms, summary } = buildCropsForLayout(layout, size);
  const stackMode = isStackLayout(layout);

  const orderNotes = [];
  for (let i = 0; i < clips.length; i += 1) {
    if (stackMode && transforms && transforms[i]) {
      const result = await applyStackMotionTransformCrop(
        project,
        sequence,
        clips[i],
        transforms[i],
        crops[i],
        size
      );
      if (result && result.orderNote) {
        orderNotes.push(`#${i + 1} ${result.orderNote}`);
      }
    } else {
      const result = await applyCropAndTransform(project, clips[i], crops[i]);
      if (result && result.orderNote) {
        orderNotes.push(`#${i + 1} ${result.orderNote}`);
      }
    }
  }

  lastLayout = layout;
  setActiveCount(needed);
  await reloadTransformPanels(needed);
  const stackNote = stackMode
    ? "\nСтек: встроенный Motion + Crop → Transform (кадрирование)."
    : "";
  setStatus(
    `Готово: ${describeLayout(layout)}.\n${summary} · зазор ${gapPx}px.\nПорядок: ${orderNotes.join("; ") || "Crop → Transform"}.${stackNote}${extrasNote}\nCtrl+Z — кликни в Premiere.`,
    "ok"
  );
}

async function updateSplit() {
  setStatus("Обновляю сплит…");

  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;

  const selected = await getSelectedVideoClips(sequence);
  let layout = null;
  if (lastLayout && selected.length >= layoutClipCount(lastLayout)) {
    layout = lastLayout;
  } else {
    layout = resolveLayoutForClipCount(selected.length);
  }

  if (!layout) {
    setStatus(
      `Для обновления выдели от 2 до 6 клипов со сплитом (сейчас: ${selected.length}).`,
      "error"
    );
    return;
  }

  const needed = layoutClipCount(layout);
  if (selected.length < needed) {
    setStatus(
      `Для «${describeLayout(layout)}» нужно минимум ${needed} клипа (сейчас: ${selected.length}).`,
      "error"
    );
    return;
  }

  const clips = selected.slice(0, needed);
  const size = await getSequenceSize(sequence);
  const { crops, transforms, summary } = buildCropsForLayout(layout, size);

  const stackMode = isStackLayout(layout);
  for (let i = 0; i < clips.length; i += 1) {
    if (stackMode && transforms && transforms[i]) {
      const updated = await updateStackMotionCrop(
        project,
        sequence,
        clips[i],
        transforms[i],
        crops[i],
        size
      );
      if (!updated) {
        await applyStackMotionTransformCrop(
          project,
          sequence,
          clips[i],
          transforms[i],
          crops[i],
          size
        );
      }
    } else {
      await setCropValuesOnClip(project, clips[i], crops[i]);
    }
  }

  lastLayout = layout;
  setActiveCount(needed);
  await reloadTransformPanels(needed);
  const extrasNote =
    selected.length > needed
      ? `\nВзял верхние ${needed} из ${selected.length} выделенных.`
      : "";
  const tfNote = stackMode
    ? "Motion + Crop обновлены, Transform сохранён."
    : "Transform (кадр внутри) сохранён.";
  setStatus(
    `Обновлено: ${describeLayout(layout)}.\n${summary} · ${tfNote}${extrasNote}`,
    "ok"
  );
}

async function clearSplit() {
  setStatus("Очищаю сплит…");

  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;

  const clips = await getSelectedVideoClips(sequence);
  if (!clips.length) {
    setStatus("Выдели клипы, с которых снять Crop/Transform.", "error");
    return;
  }

  let removedOn = 0;
  for (const clip of clips) {
    await resetMotionLayout(project, clip);
    const chain = await clip.getComponentChain();
    const before = chain.getComponentCount();
    await removeManagedEffects(project, chain);
    const afterChain = await clip.getComponentChain();
    if (afterChain.getComponentCount() < before) removedOn += 1;
  }

  lastLayout = null;
  clearTransformPanelsUi("Сплит очищен. Примени раскладку снова.");
  setStatus(
    removedOn
      ? `Очищено: Motion сброшен, Crop/Transform сняты с ${removedOn} клип(ов).`
      : "Motion сброшен. Crop/Transform от Split Stack на клипах не нашлось.",
    "ok"
  );
}

function snapshotTransformForClipboard(state) {
  if (!state) return null;
  prepareTransformState(state);
  return {
    posX: Number(state.posX),
    posY: Number(state.posY),
    scale: Number(state.scale),
    positionIsNormalized: Boolean(state.positionIsNormalized),
    scaleIsPoint: Boolean(state.scaleIsPoint),
    scaleWriteAsPercent: state.scaleWriteAsPercent !== false,
    posModePercent: Boolean(state.posModePercent),
  };
}

async function copySplit() {
  setStatus("Копирую сплит…");

  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;

  const selected = await getSelectedVideoClips(sequence);
  if (selected.length < 2) {
    setStatus("Для копирования выдели минимум 2 клипа со сплитом.", "error");
    return;
  }

  const size = await getSequenceSize(sequence);
  const candidates=selected.slice(0,6);
  const crops = [];
  for (const clip of candidates) {
    try { crops.push(await readCropValues(clip,project,sequence)); }
    catch (_) { crops.push(null); }
  }
  // A complete 4/5/6-screen geometry identifies its own panel count, even
  // when lower extra clips are selected. Stale UI state must not truncate it.
  let detected=null;
  let take=candidates.length;
  for (let count=candidates.length;count>=4;count-=1) {
    const inferred=inferMultiCrops(crops.slice(0,count));
    if (inferred) { detected=inferred.layout; take=count; break; }
  }
  const stackInfo = !detected ? await readStack2Geometry(candidates.slice(0,2),crops.slice(0,2),project,sequence,size) : null;
  if (stackInfo) { detected="stack2"; take=2; }
  const clips=candidates.slice(0,take);
  const copiedCrops=crops.slice(0,take);
  const panels = [];

  for (let i = 0; i < clips.length; i += 1) {
    const crop = copiedCrops[i];
    if (!crop) {
      setStatus(
        `На клипе #${i + 1} нет Crop. Сначала примени раскладку, потом копируй.`,
        "error"
      );
      return;
    }
    let transform = null;
    try {
      const state = await readTransformState(clips[i], project, sequence);
      transform = snapshotTransformForClipboard(state);
    } catch (_) {
      transform = null;
    }
    panels.push({
      crop: {
        left: crop.left,
        top: crop.top,
        right: crop.right,
        bottom: crop.bottom,
      },
      transform,
    });
  }

  const layout=detected || detectLayoutFromCrops(copiedCrops);
  const clipboardLayout=layout || `custom${panels.length}`;

  if (stackInfo) syncStack2Geometry(stackInfo);
  else syncBarsFromCrops(copiedCrops, size);

  splitClipboard = {
    layout: clipboardLayout,
    gapPx,
    panels,
  };
  if (stackInfo) splitClipboard.stackDividerPercent = stackInfo.dividerPercent;
  saveClipboard();
  syncPasteHint();

  const withTf = panels.filter((p) => p.transform).length;
  lastLayout = layout;
  setActiveCount(panels.length);

  setStatus(
    `Скопировано: ${describeLayout(clipboardLayout)}.\n` +
      `${panels.length} клип(ов), Transform ${withTf}/${panels.length}.\n` +
      `Выдели другую стопку и нажми «Вставить сплит».`,
    "ok"
  );
}

async function pasteSplit() {
  if (!splitClipboard || !splitClipboard.panels || !splitClipboard.panels.length) {
    setStatus("Буфер пуст. Сначала «Копировать сплит».", "error");
    return;
  }

  setStatus("Вставляю сплит…");

  const ctx = await getProjectContext();
  if (!ctx) return;
  const { project, sequence } = ctx;

  const needed = splitClipboard.panels.length;
  const selected = await getSelectedVideoClips(sequence);
  if (selected.length < needed) {
    setStatus(
      `В буфере ${needed} панели — выдели минимум ${needed} клипа (сейчас: ${selected.length}).`,
      "error"
    );
    return;
  }

  const clips = selected.slice(0, needed);
  const extrasNote =
    selected.length > needed
      ? `\nВзял верхние ${needed} из ${selected.length} выделенных.`
      : "";

  // New stack snapshots store logical geometry. Rebuild Motion/Crop for the
  // destination frame; older snapshots retain their original paste behavior.
  let stack = null;
  let size = null;
  if (splitClipboard.stackDividerPercent !== undefined) {
    const divider = splitClipboard.stackDividerPercent;
    if (splitClipboard.layout !== "stack2" || needed !== 2 ||
        !Number.isFinite(divider) || divider<5 || divider>95) {
      throw new Error("В буфере некорректная высота разделения. Скопируй сплит заново.");
    }
    size = await getSequenceSize(sequence);
    const pasteGap = Number.isFinite(Number(splitClipboard.gapPx)) ?
      clamp(Math.round(Number(splitClipboard.gapPx)),GAP_PX_MIN,GAP_PX_MAX) : gapPx;
    stack = buildStackLayout(2,pasteGap/size.height*100,size,divider);
  }

  if (Number.isFinite(Number(splitClipboard.gapPx))) {
    setGapPx(splitClipboard.gapPx);
  }

  const orderNotes = [];
  for (let i = 0; i < clips.length; i += 1) {
    const panel = splitClipboard.panels[i];
    const result = stack ? await applyStackMotionTransformCrop(project,sequence,clips[i],stack.transforms[i],stack.crops[i],size) :
      await applyCropAndTransform(project, clips[i], panel.crop);
    if (result && result.orderNote) {
      orderNotes.push(`#${i + 1} ${result.orderNote}`);
    }

    if (panel.transform) {
      const state = await readTransformState(clips[i], project, sequence);
      if (!state) {
        throw new Error(`После вставки нет Transform на клипе #${i + 1}`);
      }
      state.posX = panel.transform.posX;
      state.posY = panel.transform.posY;
      state.scale = panel.transform.scale;
      state.positionIsNormalized = Boolean(panel.transform.positionIsNormalized);
      state.scaleIsPoint = Boolean(panel.transform.scaleIsPoint);
      state.scaleWriteAsPercent = panel.transform.scaleWriteAsPercent !== false;
      state.posModePercent = Boolean(panel.transform.posModePercent);
      await writeTransformState(project, state);
    }
  }

  const layout =
    splitClipboard.layout ||
    detectLayoutFromCrops(splitClipboard.panels.map((p) => p.crop)) ||
    resolveLayoutForClipCount(needed);
  lastLayout = layout;
  if (stack) syncStack2Geometry({dividerPercent:splitClipboard.stackDividerPercent});
  setActiveCount(needed);
  await reloadTransformPanels(needed);
  setStatus(
    `Вставлено: ${describeLayout(layout) || `${needed} панели`}.\n` +
      `Зазор ${gapPx}px · Transform перенесён.${extrasNote}\n` +
      `Порядок: ${orderNotes.join("; ") || "Crop → Transform"}.`,
    "ok"
  );
}

/*************************************************************************
 * UXP scroll + keyboard for inputs
 * Keep numeric-field keyboard events from reaching Premiere shortcuts.
 * Keep the native scroll view stable. Snapshot before pointer focus, which can
 * itself scroll in UXP; never switch overflow while editing a numeric field.
 **************************************************************************/
function fitPanelScroll() {
  try {
    const root = document.querySelector(".scroll-root");
    if (!root) return;
    document.documentElement.style.height = "100%";
    document.body.style.height = "100%";
    document.body.style.overflow = "hidden";
    root.style.position = "";
    root.style.top = "";
    root.style.left = "";
    root.style.right = "";
    root.style.bottom = "";
    root.style.height = "100%";
    root.style.maxHeight = "100%";
    root.style.overflowX = "hidden";
    if (root.style.overflowY !== "auto") root.style.overflowY = "auto";
  } catch (_) {
    /* ignore */
  }
}

function isEditableField(el) {
  if (!el || !el.tagName) return false;
  const tag = String(el.tagName).toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const t = String(el.type || "text").toLowerCase();
    return t === "text" || t === "number" || t === "search" || t === "";
  }
  return Boolean(el.isContentEditable);
}

let pendingFieldScroll = null;
let panelFocusScrollRevision = 0;
let panelPointerField = null;

function cancelPanelFocusScrollRestore() {
  pendingFieldScroll = null;
  panelFocusScrollRevision += 1;
}

function rememberPanelScrollBeforeFocus(event) {
  if (event.type==="mousedown" && panelPointerField===event.target) {
    panelPointerField=null;
    return;
  }
  panelPointerField=event.type==="pointerdown"?event.target:null;
  cancelPanelFocusScrollRestore();
  const root=document.querySelector(".scroll-root");
  const field=event.target;
  if (!root || !isEditableField(field) || !root.contains(field)) return;
  pendingFieldScroll={root,field,top:Number(root.scrollTop)||0};
}

function restorePanelScrollOnFocus(field) {
  const snapshot=pendingFieldScroll;
  pendingFieldScroll=null;
  const revision=++panelFocusScrollRevision;
  if (!snapshot || snapshot.field!==field) return;
  const {root,top}=snapshot;
  const restore = () => {
    if (revision!==panelFocusScrollRevision || document.querySelector(".scroll-root")!==root || document.activeElement!==field) return;
    if (Math.abs((Number(root.scrollTop)||0)-top)<0.5) return;
    try { root.scrollTo(0,top); }
    catch (_) { root.scrollTop=top; }
  };
  // Capture before the focus event, not after its native scroll-to-focus pass.
  // Revision checks let wheel input, Tab, page changes and blur cancel retries.
  restore();
  setTimeout(restore, 0);
  setTimeout(restore, 40);
  setTimeout(restore, 120);
}

document.addEventListener(
  "keydown",
  (event) => {
    if (isEditableField(event.target)) {
      if (event.key === "Tab") cancelPanelFocusScrollRestore();
      if (event.key === "Enter") {
        event.preventDefault();
        event.target.dispatchEvent(new Event("change"));
        event.target.blur();
      }
      event.stopPropagation();
    }
  },
  true
);
document.addEventListener(
  "keyup",
  (event) => {
    if (isEditableField(event.target)) {
      event.stopPropagation();
    }
  },
  true
);
document.addEventListener(
  "keypress",
  (event) => {
    if (isEditableField(event.target)) {
      event.stopPropagation();
    }
  },
  true
);

document.addEventListener("pointerdown", rememberPanelScrollBeforeFocus, true);
document.addEventListener("mousedown", rememberPanelScrollBeforeFocus, true);
document.addEventListener("wheel", cancelPanelFocusScrollRestore, true);
document.addEventListener("touchmove", cancelPanelFocusScrollRestore, true);
document.addEventListener("focusin", (event) => {
  if (isEditableField(event.target)) {
    restorePanelScrollOnFocus(event.target);
  } else cancelPanelFocusScrollRestore();
});
document.addEventListener("focusout", (event) => {
  if (!isEditableField(event.target)) return;
  // A pointerdown on the next field happens before the old field blurs.
  // Cancel old timers while retaining that next field's pre-focus snapshot.
  panelFocusScrollRevision += 1;
});

fitPanelScroll();
window.addEventListener("resize", () => { cancelPanelFocusScrollRestore(); fitPanelScroll(); });
setTimeout(fitPanelScroll, 50);
setTimeout(fitPanelScroll, 300);
require("./updater.js").initUpdater();
