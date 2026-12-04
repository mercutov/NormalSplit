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
        if(definition.tripleRow){
          const tripleHeight=definition.tripleRow==="top"?h-gh/2:100-h-gh/2;
          expected=10000-gh*100-2*gw*tripleHeight;
          const triple=definition.tripleRow==="top"?boxes.slice(0,3):boxes.slice(1);
          const wide=definition.tripleRow==="top"?boxes[3]:boxes[0];
          near(triple[0].w,triple[2].w);
          near(triple[1].x+triple[1].w/2,50);
          near(triple[1].w,(100-2*gw)*v/100);
          near(wide.x,0);near(wide.w,100);
        }else if(definition.splitColumn!=null){
          const columnWidth=(100-2*gw)/3;
          expected=10000-2*gw*100-gh*columnWidth;
          boxes.forEach(b=>near(b.w,columnWidth));
          near(boxes[0].y,0);near(boxes[0].h,100);
          near(boxes[1].y,0);near(boxes[1].h,100);
          assert.ok(boxes[0].x<boxes[1].x);
          near(boxes[2].x,definition.splitColumn*(columnWidth+gw));
          near(boxes[3].x,boxes[2].x);
          near(boxes[2].y,0);near(boxes[3].y+boxes[3].h,100);
          near(boxes[3].y-boxes[2].h,gh);
        }else if(layout==="fiveHeroLeft"){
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

test("four-screen columns: full divider range, track order and custom-mask rejection",()=>{
  for(const layout of ["fourStackRight","fourStackLeft","fourStackCenter"]){
    for(const h of [5,17.3,50,82.7,95]){
      const crops=buildMultiCrops(layout,50,h,40/1920*100,40/1080*100);
      near(inferMultiCrops(crops).barH,h);
      const changed=crops.map(c=>({...c}));
      changed[3].left+=1;
      assert.equal(inferMultiCrops(changed),null);
      assert.equal(inferMultiCrops([crops[2],crops[3],crops[0],crops[1]]),null);
    }
  }
  assert.throws(()=>buildMultiCrops("fourStackRight",50,50,50,1));
  // Existing 2×2 and four horizontal strips must keep their own detection paths.
  const rect=(l,t,r,b)=>({left:l,top:t,right:100-r,bottom:100-b});
  assert.equal(inferMultiCrops([rect(0,0,49,49),rect(51,0,100,49),rect(0,51,49,100),rect(51,51,100,100)]),null);
  assert.equal(inferMultiCrops([0,25,50,75].map(y=>rect(0,y,100,y+25))),null);
});

test("fiveRows: upper center width changes symmetrically and keeps the lower row fixed",()=>{
  for(const [width,height]of [[320,240],[1920,1080],[3840,2160]]){
    for(const gap of [0,10,40])for(const center of [5,17.5,100/3,50,62.5,95])for(const h of [20,43,80]){
      const gw=gap/width*100,gh=gap/height*100;
      const crops=buildMultiCrops("fiveRows",center,h,gw,gh),boxes=crops.map(box);
      near(boxes[0].w,boxes[2].w);
      near(boxes[1].x+boxes[1].w/2,50);
      near(boxes[1].w,(100-2*gw)*center/100);
      near(boxes[1].x-boxes[0].w,gw);
      near(boxes[2].x-boxes[1].x-boxes[1].w,gw);
      boxes.slice(0,3).forEach(b=>{near(b.y,0);near(b.h,h-gh/2);});
      near(boxes[3].x,0);near(boxes[4].x,(100+gw)/2);
      boxes.slice(3).forEach(b=>{near(b.y,h+gh/2);near(b.w,(100-gw)/2);near(b.h,100-h-gh/2);});
      const read=inferMultiCrops(crops);
      assert.equal(read.layout,"fiveRows");near(read.barV,center);near(read.barH,h);near(read.gapW,gw);near(read.gapH,gh);
      const rounded=crops.map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Math.round(v*100)/100])));
      const roundedRead=inferMultiCrops(rounded);
      assert.equal(roundedRead?.layout,"fiveRows");assert.ok(Math.abs(roundedRead.barV-center)<.05);
      if(center===100/3)near(boxes[0].w,boxes[1].w);
    }
  }
  const asymmetric=buildMultiCrops("fiveRows",50,50,1,1);
  asymmetric[0].right+=1;asymmetric[1].left-=1;
  assert.equal(inferMultiCrops(asymmetric),null);
});

test("four-screen row presets: center/height ranges, row order and fixed wide window",()=>{
  for(const layout of ["fourTripleTop","fourTripleBottom"]){
    const top=layout==="fourTripleTop";
    for(const gap of [0,10,40])for(const center of [5,17.5,100/3,62.5,95])for(const h of [5,43,50,95]){
      const gw=gap/1920*100,gh=gap/1080*100;
      const crops=buildMultiCrops(layout,center,h,gw,gh),boxes=crops.map(box);
      const triple=top?boxes.slice(0,3):boxes.slice(1),wide=boxes[top?3:0];
      near(triple[0].w,triple[2].w);near(triple[1].w,(100-2*gw)*center/100);
      near(triple[1].x-triple[0].w,gw);near(triple[2].x-triple[1].x-triple[1].w,gw);
      triple.forEach(b=>{near(b.y,top?0:h+gh/2);near(b.h,top?h-gh/2:100-h-gh/2);});
      near(wide.x,0);near(wide.w,100);near(wide.y,top?h+gh/2:0);near(wide.h,top?100-h-gh/2:h-gh/2);
      const read=inferMultiCrops(crops);
      assert.equal(read.layout,layout);near(read.barV,center);near(read.barH,h);near(read.gapW,gw);near(read.gapH,gh);
      const custom=crops.map(c=>({...c}));custom[top?1:2].left+=1;
      assert.equal(inferMultiCrops(custom),null);
    }
  }
});
