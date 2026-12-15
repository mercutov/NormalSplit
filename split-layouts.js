"use strict";

// Crop percentages use the same full-frame coordinates as the existing layouts.
function boundary(value, gap) {
  const half = gap / 2;
  return Math.max(Math.max(5, half + 1), Math.min(Math.min(95, 99 - half), value));
}

function getStackBandBounds(count,index,dividerPercent=50,gapPercent=0) {
  if (![2,3,4].includes(count) || !Number.isInteger(index) || index<0 || index>=count ||
      !Number.isFinite(dividerPercent) || !Number.isFinite(gapPercent) || gapPercent<0 || gapPercent>=100) {
    throw new Error("Некорректные параметры вертикального сплита");
  }
  if (count===2) {
    const seam=boundary(dividerPercent,gapPercent)/100;
    const top=index===0?0:seam,bottom=index===0?seam:1;
    return {top,bottom,height:bottom-top,center:(top+bottom)/2};
  }
  const height=1/count;
  return {top:index*height,bottom:(index+1)*height,height,center:(index+.5)*height};
}

// Width is a share of the usable frame after subtracting both vertical gaps.
// One third keeps all three windows equal, independently of resolution/gap.
function buildVerticalTriple(centerWidth, gapW) {
  if (![centerWidth,gapW].every(Number.isFinite) || gapW < 0 || gapW >= 50) throw new Error("Некорректные параметры трёх вертикальных окон");
  const usable=100-2*gapW;
  const middle=usable*Math.max(5,Math.min(95,centerWidth))/100;
  const side=(usable-middle)/2;
  return [cropRect(0,0,side,100),cropRect(side+gapW,0,side+gapW+middle,100),cropRect(100-side,0,100,100)];
}

function inferVerticalTriple(crops) {
  if (!Array.isArray(crops) || crops.length!==3 || crops.some(c=>!c || ![c.left,c.top,c.right,c.bottom].every(Number.isFinite))) return null;
  const near=(a,b)=>Math.abs(a-b)<=0.12;
  const [a,b,c]=crops;
  if (!crops.every(c=>near(c.top,0)&&near(c.bottom,0)&&c.left>=-0.05&&c.right>=-0.05&&c.left+c.right<100) || !near(a.left,0) || !near(c.right,0)) return null;
  const firstGap=b.left-(100-a.right);
  const secondGap=c.left-(100-b.right);
  if (firstGap < -0.05 || secondGap < -0.05 || !near(firstGap,secondGap)) return null;
  const gapW=Math.max(0,(firstGap+secondGap)/2);
  const usable=100-2*gapW;
  if (usable<=0) return null;
  // Read legacy asymmetric triples as well; copying retains their exact masks.
  return {centerWidth:(100-b.left-b.right)/usable*100,gapW};
}

function buildHorizontalTriple(layout, barV, barH, gapW, gapH) {
  if (layout !== "tripleTop" && layout !== "tripleBottom") {
    throw new Error(`Unknown horizontal triple: ${layout}`);
  }
  const v = boundary(barV, gapW);
  const h = boundary(barH, gapH);
  const leftEnd = v - gapW / 2;
  const rightStart = v + gapW / 2;
  const topEnd = h - gapH / 2;
  const bottomStart = h + gapH / 2;
  const topLeft = { left: 0, top: 0, right: 100 - leftEnd, bottom: 100 - topEnd };
  const topRight = { left: rightStart, top: 0, right: 0, bottom: 100 - topEnd };
  if (layout === "tripleTop") {
    // Read order: top left, top right, wide bottom.
    return [topLeft, topRight, { left: 0, top: bottomStart, right: 0, bottom: 0 }];
  }
  // Read order: wide top, bottom left, bottom right.
  return [
    { left: 0, top: 0, right: 0, bottom: 100 - topEnd },
    { left: 0, top: bottomStart, right: 100 - leftEnd, bottom: 0 },
    { left: rightStart, top: bottomStart, right: 0, bottom: 0 },
  ];
}

function detectHorizontalTriple(crops) {
  if (!crops || crops.length !== 3 || crops.some((c) => !c)) return null;
  const fullWidth = (c) => Math.abs(c.left) < 0.5 && Math.abs(c.right) < 0.5;
  const [a, b, c] = crops;
  // A pair always has a substantial side crop, even with zero gap.
  if (!fullWidth(a) && !fullWidth(b) && fullWidth(c) && c.top > 0.75) return "tripleTop";
  if (fullWidth(a) && !fullWidth(b) && !fullWidth(c) && a.bottom > 0.75) return "tripleBottom";
  return null;
}

function inferHorizontalTriple(layout, crops) {
  if (layout !== "tripleTop" && layout !== "tripleBottom") return null;
  const [a, b, c] = crops;
  const left = layout === "tripleTop" ? a : b;
  const right = layout === "tripleTop" ? b : c;
  const top = a;
  const bottom = layout === "tripleTop" ? c : b;
  const x1 = 100 - left.right;
  const x2 = right.left;
  const y1 = 100 - top.bottom;
  const y2 = bottom.top;
  return { barV: (x1 + x2) / 2, barH: (y1 + y2) / 2, gapW: Math.max(0, x2 - x1), gapH: Math.max(0, y2 - y1) };
}

const MULTI_LAYOUTS = Object.freeze({
  fourStackRight: { count:4, name:"два высоких + пара справа", widthControl:false, splitColumn:2,
    labels:["Высокий слева", "Высокий по центру", "Справа сверху", "Справа снизу"] },
  fourStackLeft: { count:4, name:"пара слева + два высоких", widthControl:false, splitColumn:0,
    labels:["Высокий по центру", "Высокий справа", "Слева сверху", "Слева снизу"] },
  fourStackCenter: { count:4, name:"высокие по краям + пара по центру", widthControl:false, splitColumn:1,
    labels:["Высокий слева", "Высокий справа", "По центру сверху", "По центру снизу"] },
  fourTripleTop: { count:4, name:"3 сверху + широкий снизу", widthControl:true, tripleRow:"top",
    labels:["Сверху слева", "Сверху центр", "Сверху справа", "Снизу широкий"] },
  fourTripleBottom: { count:4, name:"широкий сверху + 3 снизу", widthControl:true, tripleRow:"bottom",
    labels:["Сверху широкий", "Снизу слева", "Снизу центр", "Снизу справа"] },
  fiveHeroLeft: { count:5, name:"главный слева + 4", widthControl:true,
    labels:["Главный слева", "Справа верх слева", "Справа верх справа", "Справа низ слева", "Справа низ справа"] },
  fiveHeroCenter: { count:5, name:"главный по центру + 4", widthControl:true,
    labels:["Главный по центру", "Слева сверху", "Справа сверху", "Слева снизу", "Справа снизу"] },
  fiveRows: { count:5, name:"3 сверху + 2 снизу", widthControl:true,
    labels:["Сверху слева", "Сверху центр", "Сверху справа", "Снизу слева", "Снизу справа"] },
  sixGrid: { count:6, name:"сетка 3×2", widthControl:false,
    labels:["Сверху слева", "Сверху центр", "Сверху справа", "Снизу слева", "Снизу центр", "Снизу справа"] },
  sixRows: { count:6, name:"2 сверху + 4 снизу", widthControl:false,
    labels:["Сверху слева", "Сверху справа", "Снизу 1", "Снизу 2", "Снизу 3", "Снизу 4"] },
});

function getMultiLayout(layout) {
  return Object.prototype.hasOwnProperty.call(MULTI_LAYOUTS, layout) ? MULTI_LAYOUTS[layout] : null;
}

function cropRect(left, top, right, bottom) {
  if (right <= left || bottom <= top) throw new Error("Кадр слишком мал для выбранного зазора");
  return { left, top, right:100-right, bottom:100-bottom };
}

function equalRow(count, left, right, top, bottom, gapW) {
  const width = (right-left-(count-1)*gapW)/count;
  if (width <= 0) throw new Error("Уменьшите зазор: для этой раскладки не хватает ширины кадра");
  return Array.from({length:count}, (_,i) => {
    const x = left+i*(width+gapW);
    return cropRect(x,top,x+width,bottom);
  });
}

function buildMultiCrops(layout, barV, barH, gapW, gapH) {
  const definition = getMultiLayout(layout);
  if (!definition) throw new Error(`Unknown multi-screen layout: ${layout}`);
  if (![barV,barH,gapW,gapH].every(Number.isFinite) || gapW < 0 || gapH < 0) throw new Error("Некорректные параметры раскладки");
  const v = Math.max(20,Math.min(80,barV));
  const h = definition.count === 4 ? boundary(barH,gapH) : Math.max(20,Math.min(80,barH));
  const topEnd = h-gapH/2;
  const bottomStart = h+gapH/2;
  if (definition.tripleRow) {
    const triple=buildVerticalTriple(barV,gapW);
    return definition.tripleRow==="top"?
      [...triple.map(crop=>({...crop,bottom:100-topEnd})),cropRect(0,bottomStart,100,100)]:
      [cropRect(0,0,100,topEnd),...triple.map(crop=>({...crop,top:bottomStart}))];
  }
  if (definition.splitColumn != null) {
    const columns=equalRow(3,0,100,0,100,gapW);
    const split=columns[definition.splitColumn];
    // Sources 1 and 2 stay full height, left to right. Sources 3 and 4
    // are always the top and bottom of the split column, in every variant.
    return [...columns.filter((_,i)=>i!==definition.splitColumn),
      cropRect(split.left,0,100-split.right,topEnd),
      cropRect(split.left,bottomStart,100-split.right,100)];
  }
  if (layout === "fiveHeroLeft") {
    const rightStart=v+gapW/2;
    return [cropRect(0,0,v-gapW/2,100),
      ...equalRow(2,rightStart,100,0,topEnd,gapW),
      ...equalRow(2,rightStart,100,bottomStart,100,gapW)];
  }
  if (layout === "fiveHeroCenter") {
    const leftSeam=(100-v)/2;
    const rightSeam=(100+v)/2;
    return [cropRect(leftSeam+gapW/2,0,rightSeam-gapW/2,100),
      cropRect(0,0,leftSeam-gapW/2,topEnd),
      cropRect(rightSeam+gapW/2,0,100,topEnd),
      cropRect(0,bottomStart,leftSeam-gapW/2,100),
      cropRect(rightSeam+gapW/2,bottomStart,100,100)];
  }
  if (layout === "fiveRows") {
    const top=buildVerticalTriple(barV,gapW).map(crop=>({...crop,bottom:100-topEnd}));
    return [...top,...equalRow(2,0,100,bottomStart,100,gapW)];
  }
  const topCount=layout === "sixRows" ? 2 : 3;
  const bottomCount=layout === "sixRows" ? 4 : 3;
  return [...equalRow(topCount,0,100,0,topEnd,gapW), ...equalRow(bottomCount,0,100,bottomStart,100,gapW)];
}

// Infer parameters, then validate the complete geometry. Custom masks must not be
// silently reinterpreted as a preset when the user reads a selection.
function inferMultiCrops(crops) {
  if (!Array.isArray(crops) || ![4,5,6].includes(crops.length) || crops.some(c=>!c || ![c.left,c.top,c.right,c.bottom].every(Number.isFinite))) return null;
  const endX=i=>100-crops[i].right;
  const endY=i=>100-crops[i].bottom;
  const row=(top,bottom)=>({barH:(endY(top)+crops[bottom].top)/2, gapH:crops[bottom].top-endY(top)});
  const tripleAt=start=>inferVerticalTriple(crops.slice(start,start+3).map(crop=>({...crop,top:0,bottom:0})));
  const topTriple=tripleAt(0);
  const bottomTriple=crops.length===4?tripleAt(1):null;
  const columns=crops.length===4 ? crops.slice(0,3).sort((a,b)=>a.left-b.left) : null;
  const candidates=crops.length===4 ? [...["fourStackRight","fourStackLeft","fourStackCenter"].map(layout=>({
    layout,barV:null,gapW:columns[1].left-(100-columns[0].right),...row(2,3),
  })),
    {layout:"fourTripleTop",barV:topTriple?topTriple.centerWidth:NaN,gapW:topTriple?topTriple.gapW:NaN,...row(0,3)},
    {layout:"fourTripleBottom",barV:bottomTriple?bottomTriple.centerWidth:NaN,gapW:bottomTriple?bottomTriple.gapW:NaN,...row(0,1)},
  ] : crops.length===5 ? [
    {layout:"fiveHeroLeft",barV:(endX(0)+crops[1].left)/2,gapW:crops[1].left-endX(0),...row(1,3)},
    {layout:"fiveHeroCenter",
      barV:(endX(0)+crops[2].left-endX(1)-crops[0].left)/2,
      gapW:(crops[0].left-endX(1)+crops[2].left-endX(0))/2,...row(1,3)},
    {layout:"fiveRows",barV:topTriple?topTriple.centerWidth:NaN,gapW:topTriple?topTriple.gapW:NaN,...row(0,3)},
  ] : [
    {layout:"sixGrid",barV:null,gapW:crops[1].left-endX(0),...row(0,3)},
    {layout:"sixRows",barV:null,gapW:crops[1].left-endX(0),...row(0,2)},
  ];
  for (const candidate of candidates) {
    if (candidate.gapW < -0.05 || candidate.gapH < -0.05) continue;
    candidate.gapW=Math.max(0,candidate.gapW);
    candidate.gapH=Math.max(0,candidate.gapH);
    let expected;
    try { expected=buildMultiCrops(candidate.layout,candidate.barV==null?50:candidate.barV,candidate.barH,candidate.gapW,candidate.gapH); } catch (_) { continue; }
    if (expected.every((crop,i)=>["left","top","right","bottom"].every(edge=>Math.abs(crop[edge]-crops[i][edge])<=0.12))) return candidate;
  }
  return null;
}

// Motion centers identify an upper/lower stack independently of clip-local Crop.
function inferStackDivider(crops, positions) {
  if (crops?.length !== 2 || positions?.length !== 2) return null;
  const near = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 0.001;
  if (!crops.every(c => c && [c.left,c.top,c.right,c.bottom].every(Number.isFinite) &&
      near(c.left,0) && near(c.right,0) && c.top >= 0 && c.bottom >= 0 && c.top+c.bottom < 100) ||
      !near(crops[0].top,0) || !near(crops[1].bottom,0) ||
      !positions.every(p => p && near(p.x,0.5) && Number.isFinite(p.y))) return null;
  const fromTop = positions[0].y * 200;
  const fromBottom = positions[1].y * 200 - 100;
  if (Math.abs(fromTop-fromBottom) > 0.1) return null;
  const divider = (fromTop+fromBottom)/2;
  return divider >= 5-1e-6 && divider <= 95+1e-6 ? Math.max(5,Math.min(95,divider)) : null;
}

module.exports = { getStackBandBounds, inferStackDivider, buildVerticalTriple, inferVerticalTriple, buildHorizontalTriple, detectHorizontalTriple, inferHorizontalTriple,
  MULTI_LAYOUTS, getMultiLayout, buildMultiCrops, inferMultiCrops };
