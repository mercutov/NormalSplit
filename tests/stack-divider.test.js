const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const geometry = require('../split-layouts.js');
const main = fs.readFileSync(path.join(__dirname,'../main.js'),'utf8').replace(/\r\n/g,'\n');
const section = (start,end) => {
  const first=main.indexOf(start), last=main.indexOf(end,first+start.length);
  assert.ok(first>=0 && last>first,`Missing source section: ${start}`);
  return main.slice(first,last);
};
const near = (actual,expected,tolerance=1e-8) => assert.ok(Math.abs(actual-expected)<=tolerance,`${actual} != ${expected}`);
const context = vm.createContext({
  ...geometry, STACK_MOTION_MARGIN:0.4, TF_SCALE_MIN:1, TF_SCALE_MAX:400,
  GAP_PX_MIN:0, GAP_PX_MAX:40,
  clamp:(v,min,max)=>Math.min(max,Math.max(min,v)),
  estimateContainHeightFrac:size=>Math.min(1,(size.width/size.height)/(16/9)),
  findMotionOnChain:async chain=>chain.motion ? {component:chain.motion} : null,
  findMotionScaleParams:component=>({positionParam:component.position,scaleParam:component.scale}),
  collectParamReads:async param=>param,
  pickBestPointRead:value=>({xy:value}), pickBestNumberRead:value=>value,
  resolveClipFittedHeight:async chain=>chain.fit,
});
vm.runInContext(section('function computeStackBand(', 'async function readLayerSizeFromTransform('),context);
vm.runInContext(section('async function readStackMotionState(', 'function syncBarsFromCrops('),context);

test('stack divider bounds clamp safely and leave 3/4 equal bands unchanged',()=>{
  for (const percent of [5,17.5,30,50,72.3,95]) {
    const upper=geometry.getStackBandBounds(2,0,percent);
    const lower=geometry.getStackBandBounds(2,1,percent);
    near(upper.height,percent/100); near(lower.height,1-percent/100);
    near(upper.bottom,lower.top); near(upper.center,percent/200);
    near(lower.center,(1+percent/100)/2);
  }
  assert.deepEqual(geometry.getStackBandBounds(2,0,-10),geometry.getStackBandBounds(2,0,5));
  assert.deepEqual(geometry.getStackBandBounds(2,1,110),geometry.getStackBandBounds(2,1,95));
  for (const n of [3,4]) for(let i=0;i<n;i++) {
    near(geometry.getStackBandBounds(n,i,5).height,1/n);
    near(geometry.getStackBandBounds(n,i,95).center,(i+0.5)/n);
  }
  for (const args of [[1,0],[2,2],[2,-1],[2,0,NaN],[2,0,50,-1],[2,0,50,100]]) {
    assert.throws(()=>geometry.getStackBandBounds(...args));
  }
});

test('actual Motion/Crop calculations move the seam, retain the pixel gap and fill the width',()=>{
  for (const height of [568,1920,3840]) for (const percent of [5,17.5,30,50,72.3,95]) {
    for (const gap of [0,10,40]) for(const [fitH,fitW] of [[0.31640625,1],[1.125,3.5555556],[1,1],[0.5625,1]]) {
      const bands=[0,1].map(i=>context.computeStackBand(2,i,gap/height*100,fitH,percent,fitW));
      const bounds=geometry.getStackBandBounds(2,0,percent,gap/height*100);
      const seam=bounds.bottom;
      const visible=bands.map(b=>{
        const h=fitH*b.motionScale/100;
        assert.ok(fitW*b.motionScale/100>=1);
        return {top:b.motionPosY-h/2+b.crop.top*h/100,bottom:b.motionPosY+h/2-b.crop.bottom*h/100};
      });
      // Host Crop precision is 0.01%; tolerate only its subpixel rounding.
      near(visible[0].bottom*height,seam*height-gap/2,0.45);
      near(visible[1].top*height,seam*height+gap/2,0.45);
      near((visible[1].top-visible[0].bottom)*height,gap,0.45);
      assert.ok(visible[0].top<=1e-8 && visible[1].bottom>=1-1e-8);
      near(geometry.inferStackDivider(bands.map(b=>b.crop),bands.map(b=>({x:b.motionPosX,y:b.motionPosY}))),seam*100);
    }
  }
  const defaultLayout=context.buildStackLayout(2,10/1920*100,{width:1080,height:1920});
  assert.equal(defaultLayout.transforms[0].dividerPercent,50);
  near(defaultLayout.transforms[0].motionPosY,0.25);
  near(defaultLayout.transforms[1].motionPosY,0.75);
});

function fixture(percent,size,pixels=false,measured=true) {
  return [0,1].map((i)=>{
    const fitH=[0.31640625,1.125][i],fitW=[1,3.5555556][i];
    const band=context.computeStackBand(2,i,10/size.height*100,fitH,percent,fitW);
    const chain={
      motion:{position:{x:band.motionPosX*(pixels?size.width:1),y:band.motionPosY*(pixels?size.height:1)},scale:band.motionScale},
      fit:{fittedH:fitH,fittedW:fitW,measured},
    };
    return {crop:band.crop,getComponentChain:async()=>chain};
  });
}

test('read-back uses both Motion centers in pixels or normalized units, with independent clip sizes',async()=>{
  const size={width:1080,height:1920};
  for (const pixels of [false,true]) for(const percent of [5,30,50,72.3,95]) {
    const clips=fixture(percent,size,pixels);
    const info=await context.readStack2Geometry(clips,clips.map(c=>c.crop),{},{},size);
    near(info.dividerPercent,percent); assert.equal(info.gapPx,10);
  }
  const unmeasured=fixture(30,size,false,false);
  const info=await context.readStack2Geometry(unmeasured,unmeasured.map(c=>c.crop),{},{},size);
  near(info.dividerPercent,30); assert.equal(info.gapPx,undefined);
  assert.equal(await context.readStack2Geometry([{},{}],[{},{}],{},{},size),null);
  const crops=fixture(30,size).map(c=>c.crop);
  assert.equal(geometry.inferStackDivider(crops,[{x:.5,y:.5},{x:.5,y:.5}]),null);
  assert.equal(geometry.inferStackDivider(crops,[{x:.5,y:.15},{x:.5,y:.75}]),null);
  assert.equal(geometry.inferStackDivider(crops,[{x:.6,y:.15},{x:.5,y:.65}]),null);
  assert.equal(geometry.inferStackDivider([null,null],[{x:.5,y:.15},{x:.5,y:.65}]),null);
});

test('copy retains the logical stack divider and ignores lower extras after a different preset',async()=>{
  const size={width:1080,height:1920};
  const clips=fixture(72.3,size);
  const sandbox=vm.createContext({...geometry,
    lastLayout:'sixRows',splitClipboard:null,gapPx:10,
    getProjectContext:async()=>({project:{},sequence:{}}),
    getSelectedVideoClips:async()=>[...clips,{crop:null}],getSequenceSize:async()=>size,
    readCropValues:async clip=>clip.crop,readTransformState:async()=>null,
    readStack2Geometry:(...args)=>context.readStack2Geometry(...args),
    syncStack2Geometry(){},syncBarsFromCrops(){},setStatus(){},saveClipboard(){},syncPasteHint(){},setActiveCount(){},
    describeLayout:layout=>layout,
  });
  vm.runInContext(section('function nearlyZero(', 'async function readCropParamNumber('),sandbox);
  vm.runInContext(section('function cropEdgeSum(', 'function midGapBar('),sandbox);
  vm.runInContext(section('function snapshotTransformForClipboard(', 'async function pasteSplit('),sandbox);
  await vm.runInContext('copySplit()',sandbox);
  assert.equal(sandbox.splitClipboard.layout,'stack2');
  near(sandbox.splitClipboard.stackDividerPercent,72.3);
  assert.equal(sandbox.splitClipboard.panels.length,2);
});

test('paste rebuilds stack Motion for the destination frame and validates before writing',async()=>{
  const sourceSize={width:1080,height:1920}, destinationSize={width:720,height:1280};
  const source=fixture(72.3,sourceSize);
  const clipboard={layout:'stack2',stackDividerPercent:72.3,gapPx:10,panels:source.map((clip,i)=>({
    crop:clip.crop,
    transform:{posX:.6+i*.01,posY:.5,scale:123+i,positionIsNormalized:true,scaleIsPoint:false,scaleWriteAsPercent:true,posModePercent:false},
  }))};
  const clips=[{},{},{}], writes=[];
  const sandbox=vm.createContext({splitClipboard:clipboard,gapPx:37,lastLayout:'sixRows',
    GAP_PX_MIN:0,GAP_PX_MAX:40,clamp:context.clamp,
    getProjectContext:async()=>({project:{},sequence:{}}),
    getSelectedVideoClips:async()=>clips,getSequenceSize:async()=>destinationSize,
    buildStackLayout:context.buildStackLayout,
    setGapPx(value){sandbox.gapPx=value;},
    applyStackMotionTransformCrop:async(project,sequence,clip,tf,crop,size)=>{writes.push({clip,tf,crop,size});},
    applyCropAndTransform:async()=>assert.fail('A logical stack must rebuild Motion'),
    readTransformState:async clip=>({clip}),
    writeTransformState:async(project,state)=>{state.clip.transform=state;},
    syncStack2Geometry(){},setActiveCount(){},reloadTransformPanels:async()=>{},setStatus(){},
    describeLayout:layout=>layout,
  });
  vm.runInContext(section('async function pasteSplit(', '/*************************************************************************\n * UXP scroll'),sandbox);
  for(const divider of [NaN,null,'30',-1,100]) {
    clipboard.stackDividerPercent=divider;
    await assert.rejects(vm.runInContext('pasteSplit()',sandbox),/некорректная высота/);
    assert.equal(writes.length,0); assert.equal(sandbox.gapPx,37);
  }
  clipboard.stackDividerPercent=72.3;
  await vm.runInContext('pasteSplit()',sandbox);
  assert.equal(writes.length,2); assert.equal(sandbox.gapPx,10);
  assert.equal(sandbox.lastLayout,'stack2');
  assert.deepEqual(clips[2],{});
  for(let i=0;i<2;i++) {
    assert.equal(writes[i].size,destinationSize);
    near(writes[i].tf.dividerPercent,72.3);
    near(writes[i].tf.motionPosY,i===0?.3615:.8615);
    near(writes[i].tf.gapPct,10/1280*100);
    assert.notDeepEqual(writes[i].crop,clipboard.panels[i].crop);
    for(const key of Object.keys(clipboard.panels[i].transform)) {
      assert.equal(clips[i].transform[key],clipboard.panels[i].transform[key]);
    }
  }
});
