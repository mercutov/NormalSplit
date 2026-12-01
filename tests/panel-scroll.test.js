const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const main=fs.readFileSync(path.join(__dirname,"../main.js"),"utf8").replace(/\r\n/g,"\n");
const start=main.indexOf("let typingScrollState = null;");
const end=main.indexOf('\ndocument.addEventListener(\n  "keydown",',start);
assert.ok(start>=0&&end>start);

function setup(top=400){
  const timers=[];
  let time=0, sequence=0, currentTop=top, overflow="auto";
  const writes=[];
  const root={dataset:{},get scrollTop(){return currentTop;},set scrollTop(value){currentTop=value;}};
  const schedule=(fn,delay=0)=>timers.push({fn,at:time+delay,sequence:sequence++});
  root.style={get overflowY(){return overflow;},set overflowY(value){
    writes.push(value);overflow=value;
    root.scrollTop=0; // Reproduce a UXP native-scroll-view reset, now and on next layout.
    schedule(()=>{root.scrollTop=0;});
  }};
  const document={root,querySelector(){return this.root;}};
  const context=vm.createContext({document,setTimeout:schedule});
  vm.runInContext(main.slice(start,end),context);
  return {root,document,writes,pause:()=>vm.runInContext("pauseScrollForTyping()",context),
    resume:()=>vm.runInContext("resumeScrollAfterTyping()",context),
    flush(){while(timers.length){timers.sort((a,b)=>a.at-b.at||a.sequence-b.sequence);const timer=timers.shift();time=timer.at;timer.fn();}}};
}

test("focus and blur retain position despite immediate and deferred overflow resets",()=>{
  const ui=setup(420);
  ui.pause();assert.equal(ui.root.scrollTop,420);assert.equal(ui.root.style.overflowY,"hidden");
  ui.flush();assert.equal(ui.root.scrollTop,420);
  ui.resume();assert.equal(ui.root.scrollTop,420);assert.equal(ui.root.style.overflowY,"auto");
  ui.flush();assert.equal(ui.root.scrollTop,420);assert.equal(ui.root.dataset.scrollPaused,"0");
});

test("moving between fields does not rewrite overflow and respects a new visible position",()=>{
  const ui=setup(300);ui.pause();ui.flush();
  ui.root.scrollTop=360;ui.pause();ui.flush();
  assert.deepEqual(ui.writes,["hidden"]);assert.equal(ui.root.scrollTop,360);
  ui.resume();ui.flush();assert.equal(ui.root.scrollTop,360);
});

test("old focus timers cannot rewind a later focus/scroll transition",()=>{
  const ui=setup(100);ui.pause();ui.resume();
  ui.root.scrollTop=650;ui.pause();ui.flush();
  assert.equal(ui.root.scrollTop,650);
  ui.resume();ui.flush();assert.equal(ui.root.scrollTop,650);
});

test("resuming a second time is inert and a replaced root is never scrolled",()=>{
  const ui=setup(250);ui.pause();ui.flush();ui.resume();ui.resume();ui.flush();
  assert.equal(ui.root.scrollTop,250);
  const writes=ui.writes.length;
  ui.resume();ui.flush();assert.equal(ui.writes.length,writes);
  ui.pause();const replacement={scrollTop:75};ui.document.root=replacement;
  ui.flush();ui.resume();assert.equal(replacement.scrollTop,75);
});
