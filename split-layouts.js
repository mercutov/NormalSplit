"use strict";

// Crop percentages use the same full-frame coordinates as the existing layouts.
function boundary(value, gap) {
  const half = gap / 2;
  return Math.max(Math.max(5, half + 1), Math.min(Math.min(95, 99 - half), value));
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

module.exports = { buildHorizontalTriple, detectHorizontalTriple, inferHorizontalTriple };
