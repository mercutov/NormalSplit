const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Test the exact pure controller used by the UXP binding without loading a host.
const main = fs.readFileSync(path.join(__dirname,"../main.js"),"utf8");
const start = main.indexOf("function createTransformSliderDrag(");
const end = main.indexOf("\nfunction bindTfSliderControl(",start);
assert.ok(start >= 0 && end > start);
const make = vm.runInNewContext(main.slice(start,end)+"; createTransformSliderDrag;");
const scale = () => make({min:1,max:400,step:1,gamma:1});
const near = (a,b,tolerance=1e-8) => assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);

test("Ctrl scale drag is ten times slower and does not jump to the clicked point",()=>{
  const normal=scale(), fine=scale();
  normal.start({clientX:99,left:0,width:399,value:100,fine:false});
  fine.start({clientX:300,left:0,width:399,value:100,fine:true});
  near(normal.move(109,false),110);
  near(fine.move(310,true),101);
});

test("Ctrl press/release rebases a live drag without discarding the fractional value",()=>{
  const drag=scale();
  near(drag.start({clientX:99,left:0,width:399,value:100,fine:false}),100);
  near(drag.move(109,false),110);
  drag.setFine(true);
  near(drag.move(109,true),110);
  near(drag.move(112,true),110.3);
  drag.setFine(false);
  near(drag.move(112,false),110.3);
  near(drag.move(122,false),120.3);
});

test("mouse-event modifier fallback works without separate keyboard events",()=>{
  const drag=scale();
  drag.start({clientX:99,left:0,width:399,value:100,fine:false});
  near(drag.move(109,true),101);
  near(drag.move(119,false),111);
});

test("fractional motion accumulates and duplicate pointer/mouse moves do not double it",()=>{
  const drag=scale();
  drag.start({clientX:99,left:0,width:399,value:100,fine:true});
  for(let i=1;i<=10;i++){
    const value=drag.move(99+i*.1,true);
    near(drag.move(99+i*.1,true),value);
  }
  near(drag.move(100,true),100.1);
});

test("nonlinear position curve retains its shape while Ctrl scales the movement",()=>{
  for(const initial of [-1200,0,1200]){
    const options={min:-2000,max:2000,step:1,gamma:2.8};
    const normal=make(options), fine=make(options);
    const x=normal.valueToT(initial)*200;
    normal.start({clientX:x,left:0,width:200,value:initial,fine:false});
    fine.start({clientX:x,left:0,width:200,value:initial,fine:true});
    const distance=initial>0?-20:20; // Compare away from the bounds, where neither drag clamps.
    const normalDelta=normal.move(x+distance,false)-initial;
    const fineDelta=fine.move(x+distance,true)-initial;
    near(fineDelta,normalDelta*.1,.11);
  }
});

test("fine drags can leave the track, clamp safely, and reverse immediately at a bound",()=>{
  const drag=scale();
  drag.start({clientX:50,left:0,width:399,value:390,fine:true});
  near(drag.move(1050,true),400);
  near(drag.move(1040,true),399);
  near(drag.move(-5000,true),1);
  near(drag.move(-4990,true),2);
  drag.stop();
  assert.equal(drag.move(100,false),null);
});

test("normal clicks keep the old absolute behavior and a width change does not jump",()=>{
  const drag=scale();
  near(drag.start({clientX:150,left:0,width:200,value:100,fine:false}),300);
  near(drag.move(150,false,400),300);
  near(drag.move(160,false,400),310);
});
