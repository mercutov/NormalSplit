const test = require("node:test");
const assert = require("node:assert/strict");
const { buildHorizontalTriple, detectHorizontalTriple, inferHorizontalTriple } = require("../split-layouts.js");
const { compareVersions, readRelease } = require("../release-info.js");
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);

for (const layout of ["tripleTop", "tripleBottom"]) {
  test(`${layout}: gaps, coverage, track order and read-back across resolutions`, () => {
    for (const [width, height] of [[1920,1080], [3840,2160], [1080,1920]]) {
      for (const gap of [0,10,40]) for (const v of [5,37,50,95]) for (const h of [5,46,50,95]) {
        const crops = buildHorizontalTriple(layout, v, h, gap / width * 100, gap / height * 100);
        const boxes = crops.map(c => ({ x:c.left / 100 * width, y:c.top / 100 * height,
          w:(100 - c.left - c.right) / 100 * width, h:(100 - c.top - c.bottom) / 100 * height }));
        boxes.forEach(b => { assert.ok(b.w > 0 && b.h > 0 && b.x >= 0 && b.y >= 0); assert.ok(b.x+b.w <= width+1e-8 && b.y+b.h <= height+1e-8); });
        for (let i=0; i<3; i++) for(let j=i+1;j<3;j++) {
          const a=boxes[i], b=boxes[j];
          assert.ok(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x) <= 1e-8 || Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y) <= 1e-8);
        }
        const [left, right, wide] = layout === "tripleTop" ? boxes : [boxes[1],boxes[2],boxes[0]];
        close(right.x - left.x - left.w, gap);
        close(layout === "tripleTop" ? wide.y - left.y - left.h : left.y - wide.y - wide.h, gap);
        close(wide.w, width);
        close(boxes.reduce((sum,b)=>sum+b.w*b.h,0), width*height - width*gap - left.h*gap);
        assert.equal(detectHorizontalTriple(crops), layout);
        const read = inferHorizontalTriple(layout,crops);
        close(read.barV,v); close(read.barH,h);
        close(read.gapW / 100 * width,gap); close(read.gapH / 100 * height,gap);
      }
    }
  });
}
test("existing side layouts and stacks are not detected as new layouts", () => {
  assert.equal(detectHorizontalTriple([{left:0,right:67,top:0,bottom:0},{left:34,right:34,top:0,bottom:0},{left:67,right:0,top:0,bottom:0}]), null);
  assert.equal(detectHorizontalTriple([{left:0,right:51,top:0,bottom:0},{left:51,right:0,top:0,bottom:51},{left:51,right:0,top:51,bottom:0}]), null);
  assert.equal(detectHorizontalTriple([{left:0,right:0,top:10,bottom:10},{left:0,right:0,top:10,bottom:10},{left:0,right:0,top:10,bottom:10}]), null);
});
test("numeric versions, stable releases and repository asset URLs", () => {
  assert.equal(compareVersions("0.6.10","0.6.9"),1);
  assert.equal(compareVersions("0.6.0","v0.6.0"),0);
  assert.throws(()=>compareVersions("0.6.0-beta","0.5.18"));
  const release={ tag_name:"v0.6.0", assets:[{name:"normal-split-v0.6.0-windows.zip",browser_download_url:"https://github.com/mercutov/NormalSplit/releases/download/v0.6.0/normal-split-v0.6.0-windows.zip"}] };
  assert.equal(readRelease(release,"0.5.18").newer,true);
  assert.equal(readRelease(release,"0.6.0").newer,false);
  assert.throws(()=>readRelease({...release,prerelease:true},"0.5.18"));
  assert.throws(()=>readRelease({...release,assets:[{...release.assets[0],browser_download_url:"https://example.com/payload.zip"}]},"0.5.18"));
});
