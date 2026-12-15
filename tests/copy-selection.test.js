const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const geometry=require('../split-layouts.js');
const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8').replace(/\r\n/g,'\n');
const section=(start,end)=>{
  const first=main.indexOf(start),last=main.indexOf(end,first+start.length);
  assert.ok(first>=0&&last>first,`Missing source section: ${start}`);
  return main.slice(first,last);
};

async function copy(crops,previous){
  const context=vm.createContext({...geometry,
    lastLayout:previous,splitClipboard:null,gapPx:10,
    getProjectContext:async()=>({project:{},sequence:{}}),
    getSelectedVideoClips:async()=>crops.map(crop=>({crop})),
    getSequenceSize:async()=>({width:1920,height:1080}),
    readCropValues:async clip=>clip.crop,
    readTransformState:async()=>null,
    readStack2Geometry:async()=>null,
    setStatus(message,kind){this.resultStatus={message,kind};},
    saveClipboard(){},syncPasteHint(){},syncBarsFromCrops(){},setActiveCount(){},
    layoutClipCount:layout=>geometry.getMultiLayout(layout)?.count||({quad:4,stack4:4,stack3:3}[layout]||2),
    describeLayout:layout=>layout,
    resolveLayoutForClipCount:()=>previous,
  });
  vm.runInContext(section('function nearlyZero(', 'async function readCropParamNumber('),context);
  vm.runInContext(section('function cropEdgeSum(', 'function midGapBar('),context);
  vm.runInContext(section('function snapshotTransformForClipboard(', 'async function pasteSplit('),context);
  await vm.runInContext('copySplit()',context);
  return {clipboard:JSON.parse(JSON.stringify(context.splitClipboard)),status:context.resultStatus};
}

test('copying another selection ignores the previous preset panel count',async()=>{
  for(const previous of ['fourStackLeft','fiveHeroCenter','sixGrid','stack4',null]){
    for(const layout of Object.keys(geometry.MULTI_LAYOUTS)){
      const crops=geometry.buildMultiCrops(layout,50,43,10/1920*100,10/1080*100);
      const {clipboard}=await copy(crops,previous);
      assert.equal(clipboard?.layout,layout,`${previous} -> ${layout}`);
      assert.equal(clipboard.panels.length,crops.length,`${previous} -> ${layout}: panel count`);
      assert.deepEqual(clipboard.panels.map(p=>p.crop),crops);
    }
  }
});

test('copying a preset with extra clips identifies its own complete geometry',async()=>{
  for(const previous of ['fourStackCenter','fiveHeroLeft','sixRows',null]){
    for(const layout of Object.keys(geometry.MULTI_LAYOUTS)){
      const crops=geometry.buildMultiCrops(layout,50,43,10/1920*100,10/1080*100);
      for(const extra of [null,{left:0,top:0,right:0,bottom:0}]){
        const {clipboard}=await copy([...crops,extra],previous);
        assert.equal(clipboard?.layout,layout,`${previous} -> ${layout} + extra`);
        assert.equal(clipboard.panels.length,crops.length);
        assert.deepEqual(clipboard.panels.map(p=>p.crop),crops);
      }
    }
  }
});

test('legacy presets keep the current selection size after a multi-screen preset',async()=>{
  const rect=(l,t,r,b)=>({left:l,top:t,right:100-r,bottom:100-b});
  const presets={
    quad:[rect(0,0,49,42),rect(51,0,100,42),rect(0,44,49,100),rect(51,44,100,100)],
    vertical2:[rect(0,0,49,100),rect(51,0,100,100)],
    horizontal2:[rect(0,0,100,42),rect(0,44,100,100)],
    triple:geometry.buildVerticalTriple(62.5,1),
    tripleTop:geometry.buildHorizontalTriple('tripleTop',50,43,1,1),
    tripleBottom:geometry.buildHorizontalTriple('tripleBottom',50,43,1,1),
    stack2:[rect(0,0,100,99.5),rect(0,.5,100,100)],
    stack3:[rect(0,0,100,99.5),rect(0,.5,100,99.5),rect(0,.5,100,100)],
  };
  for(const previous of ['fourStackLeft','fiveHeroCenter','sixGrid']){
    for(const [layout,crops]of Object.entries(presets)){
      const {clipboard}=await copy(crops,previous);
      assert.equal(clipboard?.layout,layout,`${previous} -> ${layout}`);
      assert.equal(clipboard.panels.length,crops.length);
    }
  }
});

test('unrecognized masks retain their data without inheriting a stale preset name',async()=>{
  for(const layout of ['fourStackCenter','fiveHeroLeft','sixRows']){
    const crops=geometry.buildMultiCrops(layout,50,43,1,1);
    crops[crops.length-1].left+=3;
    const {clipboard}=await copy(crops,'fiveHeroCenter');
    assert.equal(clipboard.layout,`custom${crops.length}`);
    assert.deepEqual(clipboard.panels.map(p=>p.crop),crops);
  }
  assert.equal((await copy([null,...geometry.buildMultiCrops('fourStackRight',50,50,1,1)],'fourStackRight')).clipboard,null);
});
