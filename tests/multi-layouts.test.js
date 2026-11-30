const test=require("node:test");
const assert=require("node:assert/strict");
const {MULTI_LAYOUTS,buildMultiCrops,inferMultiCrops,getMultiLayout}=require("../split-layouts.js");
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const box=c=>({x:c.left,y:c.top,w:100-c.left-c.right,h:100-c.top-c.bottom});

for(const [layout,definition] of Object.entries(MULTI_LAYOUTS)){
  test(`${layout}: bounds, no overlap, exact gap area and round-trip`,()=>{
    for(const [width,height] of [[320,240],[1920,1080],[3840,2160],[1080,1920]]){
      for(const gap of [0,10,40])for(const v of [20,37,50,80])for(const h of [20,43,50,80]){
        const gw=gap/width*100, gh=gap/height*100;
        const crops=buildMultiCrops(layout,v,h,gw,gh);
        assert.equal(crops.length,definition.count);
        const boxes=crops.map(box);
        boxes.forEach(b=>assert.ok(b.w>0&&b.h>0&&b.x>=-1e-9&&b.y>=-1e-9&&b.x+b.w<=100+1e-9&&b.y+b.h<=100+1e-9));
        for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
          const a=boxes[i],b=boxes[j];
          assert.ok(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)<=1e-9||Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)<=1e-9);
        }
        // Independent area budgets: subtract each continuous seam and count its intersections once.
        let expected;
        if(layout==="fiveHeroLeft"){
          const rightWidth=100-v-gw/2;
          expected=10000-gw*100-gh*rightWidth-gw*(100-gh);
        }else if(layout==="fiveHeroCenter"){
          const sideWidth=(100-v)/2-gw/2;
          expected=10000-2*gw*100-2*gh*sideWidth;
          near(boxes[0].x+boxes[0].w/2,50);
          near(boxes[1].w,boxes[2].w);
        }else{
          const topCount=layout==="sixRows"?2:3;
          const bottomCount=layout==="fiveRows"?2:layout==="sixRows"?4:3;
          expected=10000-gh*100-(topCount-1)*gw*(h-gh/2)-(bottomCount-1)*gw*(100-h-gh/2);
        }
        near(boxes.reduce((sum,b)=>sum+b.w*b.h,0),expected);
        const inferred=inferMultiCrops(crops);
        assert.equal(inferred?.layout,layout);
        near(inferred.gapW,gw);near(inferred.gapH,gh);near(inferred.barH,h);
        if(definition.widthControl)near(inferred.barV,v);
        // Host readbacks can round each Crop percentage to two decimals.
        const rounded=crops.map(c=>Object.fromEntries(Object.entries(c).map(([k,n])=>[k,Math.round(n*100)/100])));
        assert.equal(inferMultiCrops(rounded)?.layout,layout);
      }
    }
  });
}
test("invalid geometry and custom masks do not become presets",()=>{
  assert.equal(getMultiLayout("__proto__"),null);
  assert.throws(()=>buildMultiCrops("other",50,50,1,1));
  assert.throws(()=>buildMultiCrops("fiveHeroLeft",50,50,-1,1));
  assert.throws(()=>buildMultiCrops("fiveHeroLeft",80,50,20,1));
  assert.equal(inferMultiCrops(Array(5).fill(null)),null);
  const custom=buildMultiCrops("fiveHeroCenter",50,50,1,1);
  custom[3].left+=3;
  assert.equal(inferMultiCrops(custom),null);
});
