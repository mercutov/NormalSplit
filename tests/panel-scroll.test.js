const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const main=fs.readFileSync(path.join(__dirname,'../main.js'),'utf8').replace(/\r\n/g,'\n');
const start=main.indexOf('let pendingFieldScroll = null;');
const end=main.indexOf('\ndocument.addEventListener(\n  "keydown",',start);
assert.ok(start>=0&&end>start);

function setup(top=400){
  const timers=[],writes=[];
  const field={tagName:'INPUT'},next={tagName:'INPUT'};
  const root={scrollTop:top,contains:el=>el===field||el===next,scrollTo(x,y){this.scrollTop=y;}};
  root.style={get overflowY(){return 'auto';},set overflowY(value){writes.push(value);throw new Error('Focus must not rebuild native scroll view');}};
  const document={root,activeElement:null,querySelector(){return this.root;}};
  const context=vm.createContext({document,setTimeout:(fn,delay)=>timers.push({fn,delay}),isEditableField:el=>el?.tagName==='INPUT'});
  vm.runInContext(main.slice(start,end),context);
  const call=(name,...args)=>context[name](...args);
  return {root,document,field,next,writes,
    remember:(target=field,type='pointerdown')=>call('rememberPanelScrollBeforeFocus',{target,type}),
    focus:(target=field)=>{document.activeElement=target;call('restorePanelScrollOnFocus',target);},
    blur:()=>{document.activeElement=null;vm.runInContext('panelFocusScrollRevision += 1',context);},
    cancel:()=>call('cancelPanelFocusScrollRestore'),
    flush(){while(timers.length){timers.sort((a,b)=>a.delay-b.delay);timers.shift().fn();}},
  };
}

test('snapshot before native focus preserves position without changing overflow',()=>{
  for(const nativeScrollTo of [true,false]){
    const ui=setup(420);if(!nativeScrollTo)ui.root.scrollTo=undefined;
    ui.remember();ui.root.scrollTop=0;ui.focus();
    assert.equal(ui.root.scrollTop,420);
    ui.root.scrollTop=0;ui.flush();assert.equal(ui.root.scrollTop,420);
    assert.deepEqual(ui.writes,[]);
  }
});

test('duplicate mousedown after pointer focus cannot discard pending repairs',()=>{
  const ui=setup(300);ui.remember();ui.root.scrollTop=0;ui.focus();
  ui.remember(ui.field,'mousedown');ui.root.scrollTop=0;ui.flush();
  assert.equal(ui.root.scrollTop,300);
});

test('clicking the next field survives old-field blur without rewinding to the old position',()=>{
  const ui=setup(300);ui.remember();ui.focus();
  ui.root.scrollTop=360;ui.remember(ui.next);ui.blur();
  ui.root.scrollTop=0;ui.focus(ui.next);ui.flush();
  assert.equal(ui.root.scrollTop,360);
});

test('Tab, wheel and page navigation cancel old repairs; keyboard focus may scroll into view',()=>{
  const ui=setup(100);ui.remember();ui.focus();ui.cancel();
  ui.root.scrollTop=650;ui.focus(ui.next);ui.flush();
  assert.equal(ui.root.scrollTop,650);
  ui.remember();ui.focus();ui.cancel();ui.root.scrollTop=720;ui.flush();
  assert.equal(ui.root.scrollTop,720);
});

test('blur and replacement of the scroll root prevent stale timer writes',()=>{
  const ui=setup(250);ui.remember();ui.focus();ui.blur();
  ui.root.scrollTop=75;ui.flush();assert.equal(ui.root.scrollTop,75);
  ui.remember();ui.focus();const replacement={scrollTop:90};ui.document.root=replacement;
  ui.flush();assert.equal(replacement.scrollTop,90);
});
