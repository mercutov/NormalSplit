const test=require('node:test');
const assert=require('node:assert/strict');
const {buildVerticalTriple,inferVerticalTriple}=require('../split-layouts.js');
const near=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);

test('central width changes symmetrically with exact pixel gaps and full coverage',()=>{
  for(const [width,height]of [[320,240],[1920,1080],[3840,2160]]){
    for(const gap of [0,10,40])for(const center of [5,17.5,100/3,50,62.5,95]){
      const crops=buildVerticalTriple(center,gap/width*100);
      const boxes=crops.map(c=>({x:c.left/100*width,w:(100-c.left-c.right)/100*width,h:(100-c.top-c.bottom)/100*height}));
      boxes.forEach(b=>assert.ok(b.w>0&&b.x>=0&&b.x+b.w<=width+1e-7&&b.h===height));
      near(boxes[0].w,boxes[2].w);
      near(boxes[1].x+boxes[1].w/2,width/2);
      near(boxes[1].w,(width-2*gap)*center/100);
      near(boxes[1].x-boxes[0].w,gap);
      near(boxes[2].x-boxes[1].x-boxes[1].w,gap);
      near(boxes.reduce((sum,b)=>sum+b.w,0)+2*gap,width);
      const read=inferVerticalTriple(crops);
      near(read.centerWidth,center);near(read.gapW/100*width,gap);
      if(center===100/3)near(boxes[0].w,boxes[1].w);
      const rounded=crops.map(c=>Object.fromEntries(Object.entries(c).map(([k,v])=>[k,Math.round(v*100)/100])));
      near(inferVerticalTriple(rounded).centerWidth,center,.04);
    }
  }
});

test('legacy asymmetric triples read their actual central width without rewriting masks',()=>{
  const crops=[{left:0,top:0,right:60,bottom:0},{left:41,top:0,right:29,bottom:0},{left:72,top:0,right:0,bottom:0}];
  const original=structuredClone(crops);
  const read=inferVerticalTriple(crops);
  near(read.gapW,1);near(read.centerWidth,30/98*100);
  assert.deepEqual(crops,original);
});

test('central width clamps and invalid geometry is rejected',()=>{
  assert.deepEqual(buildVerticalTriple(-10,1),buildVerticalTriple(5,1));
  assert.deepEqual(buildVerticalTriple(110,1),buildVerticalTriple(95,1));
  for(const gap of [-1,50,NaN])assert.throws(()=>buildVerticalTriple(50,gap));
  assert.throws(()=>buildVerticalTriple(NaN,1));
  assert.equal(inferVerticalTriple([null,null,null]),null);
  const crops=buildVerticalTriple(50,1);crops[2].left+=2;
  assert.equal(inferVerticalTriple(crops),null);
});
