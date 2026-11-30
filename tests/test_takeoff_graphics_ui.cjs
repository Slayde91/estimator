"use strict";
const englishI18n = require("./english_i18n_fixture.cjs");
const { test } = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const source = path.resolve(__dirname, "../static/takeoff-graphics-ui.js");
const code = fs.readFileSync(source, "utf8");
const X = require("../static/takeoff-graphics.js"), G = require("../static/takeoff-geometry.js");
function dom(tag="div",className="",text="") {
  return {tagName:tag.toUpperCase(),className,textContent:text,children:[],attributes:{},listeners:new Map(),classList:{add(){}},append(...children){this.children.push(...children);},replaceWith(){},replaceChildren(...children){this.children=children;},setAttribute(name,value){this.attributes[name]=String(value);},addEventListener(name,fn){this.listeners.set(name,fn);},focus(){}};
}

// Only the bridge runs: fonts are controlled promises and the host contains no
// network, browser, storage, calculator, or persisted Takeoff implementation.
function fixture(initial = {}, commandOverride) {
  const fonts = [], calls = { cancel: 0, render: 0, command: 0, messages: [], ask:0, answer:{stamp_type:"text",text:"APPROVED"} };
  const clock={now:1000}, listeners=new Map(), listenerOptions=new Map();
  const element={addEventListener(name,fn,capture=false){listeners.set(name,fn);listenerOptions.set(name,capture);},removeEventListener(name,fn,capture=false){if(listeners.get(name)===fn&&listenerOptions.get(name)===capture){listeners.delete(name);listenerOptions.delete(name);}},setPointerCapture(){},hasPointerCapture(){return false;},focus(){calls.focus=(calls.focus||0)+1;}};
  const state = { active: true, busy: false, modal: false, navigationBusy: false,
    viewport: { transform: [1,0,0,-1,0,800] }, document: "document-A", page: 1, mode: "wall", physicalScope: "defect_reports",
    tool: "select", points: [], selected: new Set(), countSelection: new Set(), physicalSelected: new Set(),
    annotationSelected: null, signatureSelected: null, graphicSelected: null, legendSelected: null,
    formDirty: false, settingsDirty: false, settingsOpen: false, settingsEditor: null, stampTemplate:null,
    physicalPlacing: false, gesture: null, pendingViewport: null,
    session: { session_id: "session-A", revision: 7 }, ...initial };
  // DOM methods are not application draft data and cannot be structured-cloned.
  state.graphicIds = state.graphicSelected ? [state.graphicSelected] : [];
  Object.defineProperty(state,"graphicSelected",{
    enumerable:true,
    get() { return this.graphicIds.length === 1 ? this.graphicIds[0] : null; },
    set(id) { this.graphicIds = id ? [id] : []; },
  });
  Object.defineProperty(state,"ui",{value:{viewport:element},enumerable:false});
  const originals = [{id:"document-A",sha256:"a".repeat(64)}, {id:"document-B",sha256:"b".repeat(64)}];
  const snapshot = { graphics: { version:1, records:[] }, items:[], calibrations:[], transfers:[] };
  const document = { fonts: { load() { let resolve, reject; const promise = new Promise((yes,no) => { resolve=yes; reject=no; }); fonts.push({promise,resolve,reject}); return promise; } },
    createElement(tag) { assert.equal(tag,"canvas"); return { getContext() { return {measureText:text=>({width:text.length*5})}; } }; } };
  const context = { window: {crypto:require("node:crypto"),CeasefireTakeoffAnnotations:{text:value=>value.blocks.map(block=>block.runs.map(run=>run.text).join("")).join("\n"),richEditor(){return {read:()=>structuredClone(calls.richContent || {version:1,blocks:[{kind:"paragraph",runs:[{text:"TEXT"}]}]}),wrap:dom(),editor:dom()};}}}, document, Date:{now:()=>clock.now}, setTimeout, clearTimeout }; context.window.CeasefireI18n = englishI18n(); vm.createContext(context); vm.runInContext(code, context, {filename:source});
  const host = { state, X, G, clone:structuredClone,
    snapshot:()=>snapshot, documents:()=>originals, currentDocument:()=>originals.find(v=>v.id===state.document),
    pageDisplayKey:()=>JSON.stringify([state.session?.session_id,state.document,state.page,state.mode]),
    signatureMode:()=>state.mode==="physical"?state.physicalScope:state.mode,
    signatureInWorkspace:value=>value.mode===(state.mode==="physical"?state.physicalScope:state.mode),
    selectedSignature:()=>null, selectedAnnotation:()=>null,
    flushSettings:async()=>{ if(calls.flushPromise) await calls.flushPromise; }, requireFinishedEdits() {
      if(state.formDirty||state.settingsDirty||state.gesture||state.points.length||state.pendingViewport||state.physicalPlacing||state.physicalUI?.hasUnfinishedChanges()) throw new Error("Finish the newer edit first.");
    }, cancelTrace() { calls.cancel++; ui.cancel(true); state.points=[]; state.tool="select"; },
    setTool(tool) { if(calls.setToolError) throw calls.setToolError; if(state.busy||state.modal||state.navigationBusy) throw new Error("Finish the current operation first."); state.tool=tool; },
    command(...args) { calls.command++; if(commandOverride) return commandOverride(...args); throw new Error("Activation must not issue a persisted command."); },
    pageMetadata:()=>({view:[0,0,600,800],rotation:0,user_unit:1}),drawingPoint:event=>event.pdf,drawingClickOpensSettings:()=>false,
    activePageCalibrations:()=>snapshot.calibrations,displayRotation:()=>state.viewport?.rotation || 0,
    node:dom,svg:(tag,attrs)=>Object.assign(dom(tag),{attributes:attrs}),button:(text,action)=>Object.assign(dom("button","",text),{action}),
    formField:(definition,value)=>{const wrapper=dom("label"),control=dom(Array.isArray(definition[2])?"select":"input");control.name=definition[0];control.value=value;wrapper.append(control);return {wrapper,control,definition,read:()=>control.value};},
    appearanceField:(definition,value)=>{const wrapper=dom("label"),control=dom("input");control.name=definition[0];control.value=value;wrapper.append(control);return {wrapper,control,read:()=>control.value};},
    appendAppearanceFields:(container,fields)=>container.append(...fields.map(field=>field.wrapper)),
    bindSetting(){},currentVisibilityControl:()=>Object.assign(dom("button"),{refresh(){}}),toggleSettings(){},
    renderPhysicalDetails(){},renderViewportPanel(){},
    ask:async(title,fields,helper,action,setup)=>{calls.ask++;let controls;if(title==="Textbox"&&setup){controls=[{wrapper:dom(),control:dom("textarea")}];setup(controls,ready=>{calls.ready=ready;});}const answer=calls.answerPromise?await calls.answerPromise:calls.answer;return answer&&controls?{...answer,text:controls[0].read()}:answer;},
    safely:async fn=>{try{return await fn();}catch(error){calls.error=error;throw error;}},
    renderOverlay(){calls.render++;},renderSelection() { calls.render++; }, message(value) { calls.messages.push(value); } };
  const ui = context.window.CeasefireTakeoffGraphicsUI(host);
  async function start(kind="rectangle") {
    const before = fonts.length, pending = ui.activate(kind); pending.catch(()=>{});
    for(let attempt=0;attempt<12&&fonts.length===before;attempt++) await Promise.resolve();
    const loads=fonts.slice(before);
    assert.equal(loads.length,4,"Activation waits for regular, bold, italic and bold italic drawing fonts");
    return { pending, complete() { loads.forEach(value=>value.resolve([])); }, fail() { loads[0].reject(new Error("Drawing font unavailable")); loads.slice(1).forEach(value=>value.resolve([])); } };
  }
  return {state,calls,snapshot,start,ui,listeners,listenerOptions,clock,fonts};
}

test("Unchanged graphic activation waits for fonts and only arms a drawing tool", async()=>{
  const f=fixture(), unchanged=structuredClone(f.snapshot), activation=await f.start();
  assert.equal(f.state.tool,"select"); assert.equal(f.calls.cancel,0);
  activation.complete(); await activation.pending;
  assert.equal(f.state.tool,"graphic-rectangle"); assert.equal(f.calls.cancel,1); assert.equal(f.calls.render,1);
  assert.equal(f.calls.command,0); assert.deepEqual(f.snapshot,unchanged);
});

test("Rendered handles resize retained boxes and move every non-box vertex",()=>{
  const resize=X.boxes;
  for(const kind of X.kinds) {
    const f=fixture({graphicSelected:kind}), box=X.boxes.has(kind);
    f.snapshot.graphics.records.push({id:kind,version:1,kind,mode:"wall",document_id:"document-A",page:1,
      text:"Fixture",appearance:X.defaults(),geometry:box?{quad_pdf:[[20,20],[120,20],[120,80],[20,80]]}:{points:[[20,20],[120,20],[120,80]],exclusions:kind==="area"?[{id:"hole",points:[[70,30],[90,30],[90,40]]}]:[],lengths_m:[1,2,3]}});
    const overlay=dom("svg");f.ui.paint(overlay);
    const handles=overlay.children[0].children.filter(node=>node.attributes?.["data-cursor-role"]);
    assert.ok(handles.length,kind+" renders its actual editing hit targets");
    for(const handle of handles) {
      assert.equal(handle.attributes["data-cursor-role"],resize.has(kind)?"resize-nwse":"move",kind);
      if(!resize.has(kind))assert.notEqual(handle.attributes["aria-label"],"Resize markup",kind);
    }
    if(kind==="area")assert.ok(handles.some(handle=>handle.attributes["data-graphic-part"].startsWith("hole:")),"Area exclusion vertices have their own move hit targets");
    assert.equal(f.calls.command,0,"Paint and cursor feedback never update drawing data");
  }
});

const transitions = [
  ["source PDF", state=>state.document="document-B"],
  ["page", state=>state.page=2],
  ["workspace", state=>state.mode="duct"],
  ["session", state=>state.session={session_id:"session-B",revision:7}],
  ["session revision", state=>state.session.revision++],
  ["drawing tool", state=>state.tool="pan"],
  ["measured selection", state=>state.selected.add("retained-item")],
  ["free Call-out selection", state=>state.annotationSelected="retained-callout"],
  ["signature selection", state=>state.signatureSelected="retained-signature"],
  ["physical selection", state=>state.physicalSelected.add("retained-barrier")],
  ["graphic selection", state=>state.graphicSelected="retained-graphic"],
  ["new polygon point", state=>{state.tool="polygon";state.points=[[10,20]];}],
  ["new item edit", state=>state.formDirty=true],
  ["new appearance edit", state=>state.settingsDirty=true],
  ["busy operation", state=>state.busy=true],
  ["open review dialog", state=>state.modal=true],
  ["workspace navigation", state=>state.navigationBusy=true],
];
for(const [name,transition] of transitions) test(`Late font completion retains a newer ${name}`, async()=>{
  const f=fixture(name==="physical selection"?{mode:"physical"}:{}), activation=await f.start(); transition(f.state); const retained=structuredClone(f.state);
  activation.complete(); await activation.pending.catch(()=>{});
  assert.deepEqual(f.state,retained,"Late activation cannot clear newer selection, source, tool, or draft points");
  assert.equal(f.calls.cancel,0); assert.equal(f.calls.command,0);
});
test("Late font completion retains a changed physical workspace scope", async()=>{
  const f=fixture({mode:"physical"}), activation=await f.start(); f.state.physicalScope="service_plans";
  const retained=structuredClone(f.state); activation.complete(); await activation.pending.catch(()=>{});
  assert.deepEqual(f.state,retained); assert.equal(f.calls.cancel,0); assert.equal(f.calls.command,0);
});

for(const latestFirst of [false,true]) test(`Only the latest activation arms its tool when ${latestFirst?"newer":"older"} fonts finish first`, async()=>{
  const f=fixture(), older=await f.start("rectangle"), newer=await f.start("circle");
  if(latestFirst) { newer.complete(); await newer.pending; older.complete(); await older.pending.catch(()=>{}); }
  else { older.complete(); await older.pending.catch(()=>{}); assert.equal(f.state.tool,"select"); assert.equal(f.calls.cancel,0); newer.complete(); await newer.pending; }
  assert.equal(f.state.tool,"graphic-circle"); assert.equal(f.calls.cancel,1); assert.equal(f.calls.command,0);
});
test("A rejected font load preserves the current drawing and selection", async()=>{
  const f=fixture({annotationSelected:"retained-callout"}), activation=await f.start(), retained=structuredClone(f.state);
  activation.fail(); await assert.rejects(activation.pending,/font unavailable/);
  assert.deepEqual(f.state,retained); assert.equal(f.calls.cancel,0); assert.equal(f.calls.command,0);
});

test("Textbox formatting edited during a queued update remains atomic and keeps the next draft", async()=>{
  let release, first=true; const held=new Promise(resolve=>{release=resolve;}), writes=[];
  const f=fixture({graphicSelected:"textbox",settingsDirty:true,queue:Promise.resolve()},async(op,body,guard)=>{
    assert.equal(op,"update_graphic"); assert.equal(guard(),true); writes.push(structuredClone(body));
    if(first){first=false;await held;} return {revision:++f.state.session.revision};
  });
  f.snapshot.graphics.records.push({id:"textbox",mode:"wall",document_id:"document-A",page:1,appearance:{}});
  let content={version:1,blocks:[{kind:"paragraph",runs:[{text:"literal",bold:true}]}]};
  const editor={kind:"graphic",id:"textbox",sessionId:"session-A",key:JSON.stringify([JSON.stringify(["session-A","document-A",1,"wall"]),"wall","textbox"]),appearance:[],touched:new Map([["text",1]]),rich:{read:()=>structuredClone(content)}};
  f.state.settingsEditor=editor;
  const pending=f.ui.apply(editor);for(let i=0;i<12;i++)await Promise.resolve();
  assert.equal(writes.length,1);content.blocks[0].runs[0].italic=true;editor.touched.set("text",2);release();await pending;
  assert.equal(writes.length,2);assert.equal(writes[0].changes.text,"literal");assert.equal(writes[0].changes.text_content.blocks[0].runs[0].italic,undefined);assert.equal(writes[1].changes.text_content.blocks[0].runs[0].italic,true);assert.equal(f.state.settingsDirty,false);
});

const pointer=(pdf,extra={})=>({button:0,detail:1,pdf,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},pointerId:11,clientX:pdf[0],clientY:pdf[1],...extra});
test("Explicit Rectangle activation accepts its first fresh point before the inherited Select deadline",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500}), retained=structuredClone(f.snapshot), activation=await f.start();
  activation.complete();await activation.pending;const event=pointer([100,200]);await f.ui.point(event);
  assert.equal(f.clock.now,1000,"No delay or deadline expiry makes the first click work");
  assert.deepEqual(Array.from(f.state.points,point=>Array.from(point)),[[100,200]]);
  assert.equal(event.prevented,true);assert.equal(event.stopped,true);assert.equal(f.calls.command,0);assert.deepEqual(f.snapshot,retained);
});
test("A failed drawing-font load preserves the inherited Select deadline",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500}), retained=structuredClone(f.state), activation=await f.start();
  activation.fail();await assert.rejects(activation.pending,/Drawing font unavailable/);
  assert.deepEqual(f.state,retained);assert.equal(f.calls.cancel,0);assert.equal(f.calls.command,0);
});
test("A failed host tool switch preserves the inherited Select deadline",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500}), activation=await f.start();f.calls.setToolError=new Error("Tool switch rejected");
  activation.complete();await assert.rejects(activation.pending,/Tool switch rejected/);
  assert.equal(f.state.suppressSelectionClickUntil,1500);assert.equal(f.state.tool,"select");assert.equal(f.calls.command,0);
});
test("A stale source during drawing-font loading preserves the inherited Select deadline",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500}), activation=await f.start();f.state.document="document-B";const retained=structuredClone(f.state);
  activation.complete();await assert.rejects(activation.pending,/drawing changed/);
  assert.deepEqual(f.state,retained);assert.equal(f.calls.cancel,0);assert.equal(f.calls.command,0);
});
test("A newer Select deadline created during settings flush still rejects a fresh graphic point",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500});let release;f.calls.flushPromise=new Promise(resolve=>{release=resolve;});
  const pending=f.ui.activate("rectangle");pending.catch(()=>{});await Promise.resolve();assert.equal(f.fonts.length,0);
  f.state.suppressSelectionClickUntil=1600;release();for(let i=0;i<12&&!f.fonts.length;i++)await Promise.resolve();
  assert.equal(f.fonts.length,4);f.fonts.forEach(value=>value.resolve([]));await pending;await f.ui.point(pointer([100,200]));
  assert.equal(f.state.tool,"graphic-rectangle");assert.equal(f.state.suppressSelectionClickUntil,1600);assert.equal(f.state.points.length,0);assert.equal(f.calls.command,0);assert.equal(f.clock.now,1000);
});
test("A newer Select deadline created during drawing-font loading is not retired",async()=>{
  const f=fixture({suppressSelectionClickUntil:1500}), activation=await f.start();f.state.suppressSelectionClickUntil=1600;
  activation.complete();await activation.pending;await f.ui.point(pointer([100,200]));
  assert.equal(f.state.tool,"graphic-rectangle");assert.equal(f.state.suppressSelectionClickUntil,1600);assert.equal(f.state.points.length,0);assert.equal(f.calls.command,0);
});
test("Toggling an already active graphic tool off retains its Select deadline",async()=>{
  const f=fixture({tool:"graphic-rectangle",suppressSelectionClickUntil:1500});await f.ui.activate("rectangle");
  assert.equal(f.state.tool,"select");assert.equal(f.state.suppressSelectionClickUntil,1500);assert.equal(f.fonts.length,0);assert.equal(f.calls.command,0);
});
test("Unfinished Settings prevent activation and retain the inherited Select deadline",async()=>{
  const f=fixture({settingsDirty:true,suppressSelectionClickUntil:1500}), retained=structuredClone(f.state);
  await assert.rejects(f.ui.activate("rectangle"),/Finish the newer edit/);
  assert.deepEqual(f.state,retained);assert.equal(f.fonts.length,0);assert.equal(f.calls.cancel,0);assert.equal(f.calls.command,0);
});
test("Editing one graphic appearance field sends only that field, retaining other pages' fitted font sizes and untouched precision",async()=>{
  const writes=[],f=fixture({graphicSelected:"textbox",settingsDirty:true,queue:Promise.resolve()},async(op,body,guard)=>{assert.equal(op,"update_graphic");assert.equal(guard(),true);writes.push(structuredClone(body));return{revision:++f.state.session.revision};});
  f.snapshot.graphics.records.push({id:"textbox",mode:"wall",document_id:"document-A",page:1,appearance:{...X.defaults(),font_size:11.54321,opacity:.756789123}});
  const editor={kind:"graphic",id:"textbox",sessionId:"session-A",key:JSON.stringify([JSON.stringify(["session-A","document-A",1,"wall"]),"wall","textbox"]),appearance:[{control:{name:"font_color"},read:()=>"#112233"},{control:{name:"font_size"},read:()=>{throw new Error("Untouched font size must not be read");}}],touched:new Map([["appearance:font_color",1]])};f.state.settingsEditor=editor;
  await f.ui.apply(editor);assert.deepEqual(writes[0].changes,{appearance:{font_color:"#112233"}});assert.equal(f.state.settingsDirty,false);
});
function stampFixture(initial={}) {
  const writes=[];let f;
  f=fixture(initial,async(op,body,guard)=>{
    if(!guard())return null;
    assert.ok(["create_graphic","create_stamp"].includes(op));writes.push(structuredClone(body));
    const graphic=op==="create_stamp"?{mode:body.stamp.mode,document_id:body.stamp.document_id,source_sha256:body.stamp.source_sha256,page:body.stamp.page,kind:"stamp",text:body.stamp.text,appearance:body.stamp.appearance,geometry:{quad_pdf:[[60,220],[140,220],[140,180],[60,180]]}}:body.graphic;
    const id=`stamp-${writes.length}`;f.snapshot.graphics.records.push({id,version:1,...structuredClone(graphic)});f.state.session.revision++;
    return {created_graphic_id:id};
  });
  return {...f,writes};
}
async function configureTextStamp(f) {
  const activation=await f.start("stamp");activation.complete();await activation.pending;
  await f.ui.point(pointer([100,200]));
}
test("Continue Stamp uses the current saved size, text, image and appearance without carrying linked identities",async()=>{
  for(const image of [false,true]) {
    const f=stampFixture({graphicSelected:"existing"}), original={id:"existing",version:4,mode:"wall",document_id:"document-A",source_sha256:"a".repeat(64),page:1,kind:"stamp",geometry:{quad_pdf:[[40,50],[160,50],[160,90],[40,90]]},text:image?"":"LATEST",appearance:{...X.defaults(),opacity:.61,font_color:"#123456"},initial_pages:{version:1,group_id:"group",role:"text"},...(image?{stamp_image:{version:1,mime_type:"image/png",width:1,height:1,data_base64:"canonical"}}:{})};
    f.snapshot.graphics.records.push(original);
    const pending=f.ui.continueStamp(original.id);for(let i=0;i<12;i++)await Promise.resolve();f.fonts.forEach(value=>value.resolve([]));await pending;
    assert.equal(f.calls.command,0,"Resuming only arms the tool");assert.equal(f.state.tool,"graphic-stamp");
    await f.ui.point(pointer([300,400]));await f.ui.point(pointer([400,500]));
    assert.equal(f.writes.length,2);for(const {graphic}of f.writes){assert.equal(graphic.text,original.text);assert.deepEqual(graphic.appearance,original.appearance);assert.equal(graphic.initial_pages,undefined);assert.equal(graphic.id,undefined);if(image)assert.deepEqual(graphic.stamp_image,original.stamp_image);}
    assert.deepEqual(original.geometry,{quad_pdf:[[40,50],[160,50],[160,90],[40,90]]});
  }
});
test("Continue Stamp cannot replace a newer selection while its fonts load",async()=>{
  const f=fixture({graphicSelected:"existing"});f.snapshot.graphics.records.push({id:"existing",version:1,mode:"wall",document_id:"document-A",page:1,kind:"stamp",geometry:{quad_pdf:[[40,50],[160,50],[160,90],[40,90]]},text:"ST",appearance:X.defaults()});
  const pending=f.ui.continueStamp("existing");for(let i=0;i<12;i++)await Promise.resolve();f.state.graphicSelected="newer";const retained=structuredClone(f.state);f.fonts.forEach(value=>value.resolve([]));await assert.rejects(pending,/drawing changed/);assert.deepEqual(f.state,retained);assert.equal(f.calls.command,0);
});
async function capturedClick(f,pdf,extra={}) {
  const event=pointer(pdf,{type:'click',...extra});f.listeners.get('click')?.(event);
  event.captureSuppressed=event.stopped===true;
  if(!event.captureSuppressed)await f.ui.point(event);
  return event;
}
async function freshClick(f,pdf,extra={}) {
  f.listeners.get('pointerdown')?.(pointer(pdf,{type:'pointerdown',...extra}));
  return capturedClick(f,pdf,extra);
}
test("First Stamp configures once and left clicks create independent same-size PDF-only copies",async()=>{
  const f=stampFixture(), baseline=structuredClone(f.snapshot);await configureTextStamp(f);
  assert.equal(f.state.tool,"graphic-stamp");assert.equal(f.state.graphicSelected,null);assert.equal(f.state.settingsOpen,false);assert.equal(f.calls.ask,1);assert.equal(f.ui.hasStampTemplate(),true);
  const first=structuredClone(f.snapshot.graphics.records[0]);
  assert.deepEqual(f.writes[0].stamp.anchor_pdf,[100,200]);assert.equal(f.writes[0].stamp.geometry,undefined);assert.equal(f.writes[0].stamp.display_rotation,0);
  for(const p of [[300,400],[450,600]])await f.ui.point(pointer(p));
  assert.equal(f.writes.length,3);assert.equal(f.calls.ask,1);assert.equal(new Set(f.snapshot.graphics.records.map(v=>v.id)).size,3);assert.equal(f.state.tool,"graphic-stamp");
  for(const value of f.writes.slice(1).map(v=>v.graphic)){
    for(const key of ['mode','document_id','source_sha256','page','kind','text','appearance'])assert.deepEqual(value[key],first[key]);
    const quad=value.geometry.quad_pdf, original=first.geometry.quad_pdf;for(const i of [1,2,3])for(const axis of [0,1])assert.ok(Math.abs(quad[i][axis]-quad[0][axis]-original[i][axis]+original[0][axis])<1e-10);
  }
  for(const key of ['items','calibrations','transfers'])assert.deepEqual(f.snapshot[key],baseline[key]);
  await assert.rejects(f.ui.point(pointer([1,1])),/whole stamp/);assert.equal(f.writes.length,3);
});
test("Stamp cancellation forgets its template, and reactivation requires a new configuration",async()=>{
  const f=stampFixture();await configureTextStamp(f);f.ui.cancel(true);f.state.tool="select";
  assert.equal(f.ui.hasStampTemplate(),false);await f.ui.point(pointer([300,400]));assert.equal(f.writes.length,1);
  await configureTextStamp(f);assert.equal(f.calls.ask,2);assert.equal(f.writes.length,2);
  const priorCancel=f.calls.cancel;await f.ui.activate("stamp");assert.equal(f.state.tool,"select");assert.equal(f.calls.cancel,priorCancel+1);assert.equal(f.ui.hasStampTemplate(),false);assert.equal(f.writes.length,2);
});
for(const[name,transition]of[["page",s=>s.page=2],["source",s=>s.document="document-B"],["session",s=>s.session={session_id:"new-session",revision:7}],["workspace",s=>s.mode="duct"],["physical scope",s=>{s.mode="physical";s.physicalScope="service_plans";}]])test(`A Stamp template cannot cross a changed ${name}`,async()=>{
  const f=stampFixture();await configureTextStamp(f);transition(f.state);assert.equal(f.ui.hasStampTemplate(),false);assert.equal(f.state.stampTemplate,null);assert.equal(f.writes.length,1);
});
test("Repeated image Stamp submits only the same canonical embedded payload",async()=>{
  const image={version:1,mime_type:"image/png",content_base64:"AQID",width:1,height:1,sha256:"c".repeat(64)}, f=stampFixture({tool:"graphic-stamp"});
  f.state.stampTemplate={key:JSON.stringify(['session-A','document-A','a'.repeat(64),1,'wall']),geometry:{quad_pdf:[[100,200],[220,200],[220,260],[100,260]]},text:"",appearance:X.defaults(),stamp_image:structuredClone(image)};
  await f.ui.point(pointer([300,400]));await f.ui.point(pointer([450,600]));assert.equal(f.writes.length,2);assert.equal(f.calls.ask,0);
  for(const v of f.writes){assert.deepEqual(v.graphic.stamp_image,image);assert.equal(v.graphic.text,"");assert.equal(v.graphic.kind,"stamp");assert.equal(v.graphic.source_sha256,'a'.repeat(64));}
  assert.deepEqual(f.state.stampTemplate.stamp_image,image);
});
for(const[name,transition]of[["page",s=>{s.page=2;s.points=[[9,9]];}],["session",s=>s.session={session_id:"new-session",revision:20}],["drawing tool",s=>s.tool="pan"]])test(`Late Stamp dialog completion preserves the newer ${name}`,async()=>{
  const f=stampFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);
  const activation=await f.start('stamp');activation.complete();await activation.pending;f.state.points=[[100,200],[220,260]];
  const pending=f.ui.finish();pending.catch(()=>{});await Promise.resolve();transition(f.state);const retained=structuredClone(f.state);release({stamp_type:"text",text:"old request"});
  await assert.rejects(pending,/drawing changed/);assert.deepEqual(f.state,retained);assert.equal(f.writes.length,0);
});
test("Cancelling a stale Stamp dialog cannot clear a newer drawing",async()=>{
  const f=stampFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);
  const activation=await f.start('stamp');activation.complete();await activation.pending;f.state.points=[[100,200],[220,260]];
  const pending=f.ui.finish();await Promise.resolve();f.state.page=2;f.state.tool="polygon";f.state.points=[[9,9]];const retained=structuredClone(f.state);release(null);await pending;
  assert.deepEqual(f.state,retained);assert.equal(f.writes.length,0);
});
test("Single-click Stamp starts its dialog without capturing a drag or manufacturing geometry",async()=>{
  const f=stampFixture({tool:"graphic-stamp"});assert.equal(f.ui.beginStampBox(pointer([100,200])),false);assert.equal(f.listeners.size,0);
  await f.ui.point(pointer([100,200]));assert.equal(f.calls.ask,1);assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0].stamp.anchor_pdf,[100,200]);assert.equal(f.writes[0].stamp.geometry,undefined);
  assert.deepEqual(f.state.stampTemplate.geometry,f.snapshot.graphics.records[0].geometry,"Repeats use the authoritative server box");
  await freshClick(f,[300,400]);assert.equal(f.writes.length,2);assert.equal(f.listeners.size,0);f.ui.cancel();assert.equal(f.ui.hasStampTemplate(),false);
});
test("A Stamp single click preserves an unrelated selection-gesture time guard",async()=>{
  const f=stampFixture({tool:"graphic-stamp",suppressSelectionClickUntil:1500});await freshClick(f,[100,200]);assert.equal(f.writes.length,0);assert.equal(f.calls.ask,0);
  f.clock.now=1500;await freshClick(f,[100,200]);assert.equal(f.writes.length,1);assert.equal(f.state.suppressSelectionClickUntil,1500);
});
test("A late repeated Stamp result cannot clear a newer page draft",async()=>{
  let release;const held=new Promise(resolve=>release=resolve);
  const f=fixture({tool:"graphic-stamp"},async(op,body,guard)=>{assert.equal(guard(),true);await held;return {created_graphic_id:"accepted-old-stamp"};});
  f.state.stampTemplate={key:JSON.stringify(['session-A','document-A','a'.repeat(64),1,'wall']),geometry:{quad_pdf:[[100,200],[220,200],[220,260],[100,260]]},text:"REVIEWED",appearance:X.defaults()};
  const pending=f.ui.point(pointer([300,400]));await Promise.resolve();f.state.page=2;f.state.tool="polygon";f.state.points=[[9,9]];const retained=structuredClone(f.state);release();await pending;
  assert.deepEqual(f.state,retained);assert.equal(f.calls.render,0);assert.equal(f.calls.command,1);
});

function drawingFixture(initial={}) {
  const writes=[];let f;
  f=fixture(initial,async(op,body,guard)=>{
    if(!guard())return null;
    writes.push({op,body:structuredClone(body)});
    const id=`graphic-${writes.length}`, graphic=op==="create_textbox"?{...body.textbox,kind:"textbox",geometry:{quad_pdf:[[100,200],[160,200],[160,170],[100,170]]}}:body.graphic;
    f.snapshot.graphics.records.push({id,version:1,...structuredClone(graphic)});f.state.session.revision++;
    return {created_graphic_id:id};
  });
  return {...f,writes};
}
test("One Textbox point opens the rich dialog and sends only the exact source anchor to atomic PDF sizing",async()=>{
  const f=drawingFixture();f.state.viewport.rotation=90;f.calls.answer={text:"ignored form placeholder"};
  f.calls.richContent={version:1,blocks:[{kind:"bullet",runs:[{text:"RICH",bold:true,italic:true,underline:true}]},{kind:"number",runs:[{text:"NOTE"}]}]};
  const before=structuredClone(f.snapshot), activation=await f.start("textbox");activation.complete();await activation.pending;
  await f.ui.point(pointer([100,200]));assert.equal(f.calls.ask,1);assert.equal(f.writes.length,1);
  const sent=f.writes[0];assert.equal(sent.op,"create_textbox");assert.deepEqual(sent.body.textbox,{mode:"wall",document_id:"document-A",source_sha256:"a".repeat(64),page:1,anchor_pdf:[100,200],display_rotation:90,text:"RICH\nNOTE",text_content:f.calls.richContent,appearance:X.defaults()});
  assert.equal(sent.body.textbox.geometry,undefined,"Browser never fabricates the PDF text box");assert.equal(f.state.tool,"select");assert.equal(f.state.graphicSelected,"graphic-1");
  for(const key of ["items","calibrations","transfers"])assert.deepEqual(f.snapshot[key],before[key]);
});
for(const[name,transition]of[["page",s=>{s.page=2;s.points=[[9,9]];}],["source",s=>s.document="document-B"],["revision",s=>s.session.revision++],["physical scope",s=>{s.mode="physical";s.physicalScope="service_plans";}],["new drawing",s=>{s.tool="graphic-circle";s.points=[[9,9]];}]])test(`A late one-click Textbox dialog cannot write or clear a newer ${name}`,async()=>{
  const f=drawingFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);
  const activation=await f.start("textbox");activation.complete();await activation.pending;const pending=f.ui.point(pointer([100,200]));pending.catch(()=>{});await Promise.resolve();transition(f.state);const retained=structuredClone(f.state);release({text:"old"});
  await assert.rejects(pending,/drawing changed/);assert.deepEqual(f.state,retained);assert.equal(f.writes.length,0);
});
test("Cancelling a stale one-click Textbox dialog preserves a newer draft",async()=>{
  const f=drawingFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);
  const activation=await f.start("textbox");activation.complete();await activation.pending;const pending=f.ui.point(pointer([100,200]));await Promise.resolve();f.state.page=2;f.state.tool="polygon";f.state.points=[[9,9]];const retained=structuredClone(f.state);release(null);await pending;assert.deepEqual(f.state,retained);assert.equal(f.writes.length,0);
});
test("A late accepted Textbox response cannot select or cancel a newer drawing",async()=>{
  let release;const held=new Promise(resolve=>release=resolve),f=fixture({},async(op,body,guard)=>{assert.equal(op,"create_textbox");assert.equal(guard(),true);await held;return{created_graphic_id:"old"};});
  const activation=await f.start("textbox");activation.complete();await activation.pending;const pending=f.ui.point(pointer([100,200]));for(let i=0;i<12&&f.calls.command===0;i++)await Promise.resolve();assert.equal(f.calls.command,1);f.state.page=2;f.state.tool="polygon";f.state.points=[[9,9]];const retained=structuredClone(f.state);release();await pending;assert.deepEqual(f.state,retained);
});
test("Measure requires a current calibration before arming and preserves all records on rejection",async()=>{
  const f=fixture(),retained=structuredClone(f.state);await assert.rejects(f.ui.activate("measure"),/current drawing calibration/);assert.deepEqual(f.state,retained);assert.equal(f.fonts.length,0);assert.equal(f.calls.command,0);
});
test("Measure calibration changes during font loading cannot arm a stale source basis",async()=>{
  const f=fixture({calibration:"scale-A"});f.snapshot.calibrations.push({id:"scale-A"},{id:"scale-B"});const activation=await f.start("measure");f.state.calibration="scale-B";const retained=structuredClone(f.state);activation.complete();await assert.rejects(activation.pending,/calibration changed/);assert.deepEqual(f.state,retained);assert.equal(f.calls.command,0);
});
test("Measure creates a PDF graphic with original multi-point geometry and calibration, without any item or quantity command",async()=>{
  const f=drawingFixture({calibration:"scale-A"});f.snapshot.calibrations.push({id:"scale-A"});const before=structuredClone(f.snapshot),activation=await f.start("measure");activation.complete();await activation.pending;
  for(const p of [[100,200],[220,260],[300,400]])await f.ui.point(pointer(p));assert.equal(f.writes.length,0);await f.ui.finish();assert.equal(f.writes.length,1);const sent=f.writes[0];assert.equal(sent.op,"create_graphic");assert.equal(sent.body.graphic.kind,"measure");assert.equal(sent.body.graphic.text,"");assert.equal(sent.body.graphic.calibration_id,"scale-A");assert.deepEqual(sent.body.graphic.geometry.points,[[100,200],[220,260],[300,400]]);assert.equal(sent.body.graphic.quantity,undefined);
  for(const key of ["items","calibrations","transfers"])assert.deepEqual(f.snapshot[key],before[key]);
});
function pointFixture(points=[[100,200],[220,260],[300,400]]) {
  const writes=[];let f;
  f=fixture({graphicSelected:"measure"},async(op,body,guard)=>{assert.equal(guard(),true);writes.push(structuredClone(body));assert.equal(op,"update_graphic");const value=f.snapshot.graphics.records[0];value.geometry=structuredClone(body.changes.geometry);value.version++;f.state.session.revision++;return {revision:f.state.session.revision};});
  f.snapshot.graphics.records.push({id:"measure",version:1,kind:"measure",mode:"wall",document_id:"document-A",page:1,geometry:{points},appearance:X.defaults(),text:"",calibration_id:"scale-A"});return {...f,writes};
}
test("Measure point deletion and midpoint insertion preserve record identity and issue geometry-only guarded edits",async()=>{
  const f=pointFixture(),before=structuredClone(f.snapshot.graphics.records[0]);f.ui.selectMeasurePoint("measure",1);await f.ui.editMeasurePoint();assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0],{graphic_id:"measure",changes:{geometry:{points:[[100,200],[300,400]]}}});
  f.ui.selectMeasurePoint("measure",0);await f.ui.editMeasurePoint(true);assert.deepEqual(f.writes[1].changes.geometry.points,[[100,200],[200,300],[300,400]]);const final=f.snapshot.graphics.records[0];for(const key of ["id","kind","mode","document_id","page","text","calibration_id","appearance"])assert.deepEqual(final[key],before[key]);
});
test("Measure point deletion fails closed at the two-point minimum",async()=>{
  const f=pointFixture([[100,200],[300,400]]);f.ui.selectMeasurePoint("measure",0);const before=structuredClone(f.snapshot);await assert.rejects(f.ui.editMeasurePoint(),/at least two/);assert.deepEqual(f.snapshot,before);assert.equal(f.writes.length,0);
});
test("A stale Measure control point cannot edit a revised record",async()=>{
  const f=pointFixture();f.ui.selectMeasurePoint("measure",1);f.snapshot.graphics.records[0].version++;const before=structuredClone(f.snapshot);await assert.rejects(f.ui.editMeasurePoint(),/current Measure/);assert.deepEqual(f.snapshot,before);assert.equal(f.writes.length,0);
});
function pressMeasureHandle(f,index=1){
  const overlay=dom("svg");f.ui.paint(overlay);const group=overlay.children.find(n=>n.attributes?.["data-graphic-id"]==="measure");assert.ok(group);
  group.listeners.get("pointerdown")({button:0,pointerId:42,pdf:[220,260],clientX:220,clientY:260,target:{dataset:{graphicPart:String(index)}},stopPropagation(){},preventDefault(){}});
}
test("Stationary captured Measure handle release selects its point for real Ctrl+Z without whole-record Undo",async()=>{
  const f=pointFixture();pressMeasureHandle(f);assert.equal(f.state.gesture.kind,"graphic");f.listeners.get("pointerup")({pointerId:42,pdf:[220,260],clientX:220,clientY:260});for(let i=0;i<12;i++)await Promise.resolve();assert.equal(f.state.gesture,null);assert.equal(f.writes.length,0);assert.equal(f.calls.focus,1);
  const event={key:"z",ctrlKey:true,target:{closest:()=>false},preventDefault(){},stopPropagation(){}};assert.equal(f.ui.handleKeydown(event),true);for(let i=0;i<12&&!f.writes.length;i++)await Promise.resolve();assert.equal(f.writes.length,1);assert.deepEqual(f.writes[0].changes.geometry.points,[[100,200],[300,400]]);
});
test("A changed source during a captured Measure handle press cannot select or edit that old point",async()=>{
  const f=pointFixture();pressMeasureHandle(f);f.state.page=2;f.listeners.get("pointerup")({pointerId:42,pdf:[220,260],clientX:220,clientY:260});for(let i=0;i<12;i++)await Promise.resolve();assert.equal(f.state.gesture,null);assert.equal(f.calls.focus,undefined);assert.equal(f.writes.length,0);assert.equal(f.ui.handleKeydown({key:"z",ctrlKey:true,target:{closest:()=>false}}),false);
});
test("Measure point shortcuts ignore Alt, repeated and composing key events",async()=>{
  const f=pointFixture();f.ui.selectMeasurePoint("measure",1);
  for(const guard of ["altKey","repeat","isComposing"]){const event={key:"z",ctrlKey:true,[guard]:true,target:{closest:()=>false},preventDefault(){throw new Error("Excluded key must remain native");},stopPropagation(){}};assert.equal(f.ui.handleKeydown(event),false);}
  assert.equal(f.writes.length,0);
});
test("Measure Ctrl+Z handles only an active control point and ignores native text editing",async()=>{
  const f=pointFixture();const event={key:"z",ctrlKey:true,target:{closest:()=>true},preventDefault(){this.prevented=true;},stopPropagation(){}};assert.equal(f.ui.handleKeydown(event),false);f.ui.selectMeasurePoint("measure",1);assert.equal(f.ui.handleKeydown(event),false);event.target.closest=()=>false;assert.equal(f.ui.handleKeydown(event),true);for(let i=0;i<12&&!f.writes.length;i++)await Promise.resolve();assert.equal(f.writes.length,1);assert.equal(event.prevented,true);
});
test("Measure labels render only a current result for the exact record version",()=>{
  const value={kind:"measure",version:4,geometry:{points:[[10,20],[30,40]]},appearance:X.defaults()};
  const make=(tag,attrs)=>Object.assign(dom(tag),{attributes:attrs});
  const draw=result=>X.paint(value,p=>p,1,make,{},result);
  for(const result of [null,{status:"needs_review",version:4,length_m:12.345},{status:"current",version:3,length_m:12.345},{status:"current",version:4,length_m:null}])assert.equal(draw(result).children.length,1,"Unreviewed or mismatched results never display a numeric length");
  const current=draw({status:"current",version:4,length_m:12.345});assert.equal(current.children.length,2);assert.equal(current.children[1].textContent,"12.35 m");assert.equal(value.length_m,undefined);
});
test("Measure point edit rechecks retained version after delayed Settings flush",async()=>{
  const f=pointFixture();f.ui.selectMeasurePoint("measure",1);let release;f.calls.flushPromise=new Promise(resolve=>release=resolve);const pending=f.ui.editMeasurePoint();pending.catch(()=>{});await Promise.resolve();f.snapshot.graphics.records[0].version++;const retained=structuredClone(f.snapshot);release();await assert.rejects(pending,/Measure changed/);assert.deepEqual(f.snapshot,retained);assert.equal(f.writes.length,0);
});
test("A cancelled old Textbox dialog cannot clear a newly armed same-page Textbox draft",async()=>{
  const f=drawingFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);const activation=await f.start("textbox");activation.complete();await activation.pending;const pending=f.ui.point(pointer([100,200]));await Promise.resolve();f.ui.cancel();f.state.points=[[100,200]];const retained=structuredClone(f.state);release(null);await pending;assert.deepEqual(f.state,retained);assert.equal(f.writes.length,0);
});

for(const mode of ["steel","duct","wall","slab","defect_reports","service_plans"])test(`PDF-only Area creates a graphic and no item or quantity in ${mode}`,async()=>{
  const initial=["defect_reports","service_plans"].includes(mode)?{mode:"physical",physicalScope:mode}:{mode};
  const f=drawingFixture({...initial,calibration:"scale-A"});f.snapshot.calibrations.push({id:"scale-A",uniform_scale:true});const before=structuredClone(f.snapshot),activation=await f.start("area");activation.complete();await activation.pending;
  await f.ui.point(pointer([100,200]));await f.ui.point(pointer([300,200]));await assert.rejects(f.ui.finish(),/three vertices/);assert.equal(f.writes.length,0);
  await f.ui.point(pointer([300,400]));await f.ui.point(pointer([100,400]));await f.ui.finish();assert.equal(f.writes.length,1);
  const sent=f.writes[0];assert.equal(sent.op,"create_graphic");assert.equal(sent.body.graphic.kind,"area");assert.equal(sent.body.graphic.mode,mode);assert.equal(sent.body.graphic.calibration_id,"scale-A");assert.equal(sent.body.graphic.quantity,undefined);assert.equal(sent.body.graphic.fields,undefined);
  assert.deepEqual(sent.body.graphic.geometry,{points:[[100,200],[300,200],[300,400],[100,400]],exclusions:[]});
  for(const key of ["items","calibrations","transfers"])assert.deepEqual(f.snapshot[key],before[key]);assert.equal(f.state.graphicSelected,"graphic-1");assert.equal(f.state.tool,"select");
});

test("Area requires a current uniform source calibration before loading fonts",async()=>{
  for(const scale of [null,{id:"scale-A",uniform_scale:false}]){const f=fixture({calibration:"scale-A"});if(scale)f.snapshot.calibrations.push(scale);const before=structuredClone(f.state);await assert.rejects(f.ui.activate("area"),/drawing calibration/);assert.deepEqual(f.state,before);assert.equal(f.fonts.length,0);assert.equal(f.calls.command,0);}
});

function areaFixture(initial={}) {
  const writes=[];let f;
  f=fixture({calibration:"other-scale",graphicSelected:"area",...initial},async(op,body,guard)=>{
    if(!guard())return null;
    assert.equal(op,"update_graphic");writes.push(structuredClone(body));const area=f.snapshot.graphics.records[0];area.geometry=structuredClone(body.changes.geometry);area.version++;f.state.session.revision++;
    f.state.session.pdf_measure_results=[{id:area.id,version:area.version,status:"current",gross_area_m2:100,excluded_area_m2:5,net_area_m2:95,label_point_pdf:[150,250]}];return {revision:f.state.session.revision};
  });
  f.snapshot.calibrations.push({id:"scale-A",uniform_scale:true},{id:"other-scale",uniform_scale:true});
  f.snapshot.graphics.records.push({id:"area",version:3,kind:"area",mode:f.state.mode==="physical"?f.state.physicalScope:f.state.mode,document_id:"document-A",source_sha256:"a".repeat(64),page:1,text:"",appearance:X.defaults(),calibration_id:"scale-A",geometry:{points:[[100,200],[300,200],[300,400],[100,400]],exclusions:[{id:"hole",points:[[150,250],[200,250],[200,300],[150,300]],note:"Existing opening"}]}});
  f.state.session.pdf_measure_results=[{id:"area",version:3,status:"current",gross_area_m2:100,excluded_area_m2:5,net_area_m2:95,label_point_pdf:[150,250]}];return {...f,writes};
}

test("Area exclusion edits only the selected graphic and inherits its own scale, preserving all authorities",async()=>{
  const f=areaFixture(),before=structuredClone(f.snapshot),activation=await f.start("area-exclusion");activation.complete();await activation.pending;
  assert.equal(f.state.tool,"graphic-area-exclusion");assert.equal(f.state.graphicSelected,"area");assert.equal(f.calls.command,0);
  for(const point of [[220,320],[240,320],[240,340]])await f.ui.point(pointer(point));await f.ui.finish();assert.equal(f.writes.length,1);const update=f.writes[0];assert.equal(update.graphic_id,"area");assert.deepEqual(update.changes.geometry.points,before.graphics.records[0].geometry.points);assert.equal(update.changes.geometry.exclusions.length,2);
  const hole=update.changes.geometry.exclusions[1];assert.match(hole.id,/^[0-9a-f-]{36}$/);assert.deepEqual(hole.points,[[220,320],[240,320],[240,340]]);assert.equal(hole.note,"");assert.equal(f.snapshot.graphics.records[0].calibration_id,"scale-A");assert.equal(f.calls.ask,0);
  for(const key of ["items","calibrations","transfers"])assert.deepEqual(f.snapshot[key],before[key]);assert.equal(f.snapshot.graphics.records.length,1);assert.equal(f.state.tool,"select");
});

test("An exclusion cannot be armed without a current selected Area or against a retired basis",async()=>{
  for(const change of [f=>f.state.graphicSelected=null,f=>f.snapshot.graphics.records[0].kind="polygon",f=>f.state.session.pdf_measure_results[0].status="needs_review",f=>f.state.session.pdf_measure_results[0].version=2,f=>f.snapshot.calibrations=[]]){
    const f=areaFixture();change(f);const before=structuredClone(f.state);await assert.rejects(f.ui.activateExclusion(),/current calibrated PDF Area/);assert.deepEqual(f.state,before);assert.equal(f.fonts.length,0);assert.equal(f.writes.length,0);
  }
});

test("Area exclusion rechecks selected identity and version after drawing fonts finish",async()=>{
  const f=areaFixture(),activation=await f.start("area-exclusion");f.snapshot.graphics.records[0].version++;const before=structuredClone(f.state);activation.complete();await assert.rejects(activation.pending,/Area changed/);assert.deepEqual(f.state,before);assert.equal(f.writes.length,0);
});

test("Changed Area or calibration rejects a pending exclusion without clearing the points",async()=>{
  for(const change of [f=>f.snapshot.graphics.records[0].version++,f=>f.snapshot.calibrations=[]]){
    const f=areaFixture(),activation=await f.start("area-exclusion");activation.complete();await activation.pending;for(const point of [[220,320],[240,320],[240,340]])await f.ui.point(pointer(point));change(f);const before=structuredClone(f.state);await assert.rejects(f.ui.finish(),/Area or calibration changed/);assert.deepEqual(f.state,before);assert.equal(f.writes.length,0);
  }
});

test("Cancelling an exclusion forgets the original Area association",async()=>{
  const f=areaFixture(),activation=await f.start("area-exclusion");activation.complete();await activation.pending;f.ui.cancel();f.state.points=[[220,320],[240,320],[240,340]];await assert.rejects(f.ui.finish(),/Area or calibration changed/);assert.equal(f.writes.length,0);
});

test("Area vertex deletion and closing-edge insertion keep exclusions intact, and holes have the same guarded controls",async()=>{
  const f=areaFixture(),original=structuredClone(f.snapshot.graphics.records[0]);f.ui.selectMeasurePoint("area",3);await f.ui.editMeasurePoint(true);
  assert.deepEqual(f.writes[0].changes.geometry.points,[[100,200],[300,200],[300,400],[100,400],[100,300]]);assert.deepEqual(f.writes[0].changes.geometry.exclusions,original.geometry.exclusions);
  f.ui.selectMeasurePoint("area",4);await f.ui.editMeasurePoint();assert.deepEqual(f.snapshot.graphics.records[0].geometry.points,original.geometry.points);
  f.ui.selectMeasurePoint("area",1,false,"hole");await f.ui.editMeasurePoint();assert.equal(f.snapshot.graphics.records[0].geometry.exclusions[0].points.length,3);assert.equal(f.snapshot.graphics.records[0].geometry.exclusions[0].id,"hole");assert.equal(f.snapshot.graphics.records[0].geometry.exclusions[0].note,"Existing opening");
  f.ui.selectMeasurePoint("area",0,false,"hole");await assert.rejects(f.ui.editMeasurePoint(),/at least three/);assert.equal(f.writes.length,3);
});

function pressAreaPart(f,part,point){
  const overlay=dom("svg");f.ui.paint(overlay);const group=overlay.children.find(n=>n.attributes?.["data-graphic-id"]==="area");assert.ok(group);
  group.listeners.get("pointerdown")({button:0,pointerId:42,pdf:point,clientX:point[0],clientY:point[1],target:{dataset:{graphicPart:part}},stopPropagation(){},preventDefault(){}});
}
async function dragAreaPart(f,part,start,end){
  pressAreaPart(f,part,start);f.listeners.get("pointermove")({pointerId:42,pdf:end,clientX:end[0],clientY:end[1],preventDefault(){}});f.listeners.get("pointerup")({pointerId:42,pdf:end,clientX:end[0],clientY:end[1]});for(let i=0;i<12;i++)await Promise.resolve();
}
test("Moving a PDF Area translates its exclusions together without changing identities or calculated authority",async()=>{
  const f=areaFixture(),before=structuredClone(f.snapshot.graphics.records[0]);await dragAreaPart(f,"move",[100,200],[120,230]);assert.equal(f.writes.length,1);const after=f.snapshot.graphics.records[0];
  for(const ring of ["points"]){assert.deepEqual(after.geometry[ring],before.geometry[ring].map(([x,y])=>[x+20,y+30]));}
  assert.deepEqual(after.geometry.exclusions[0].points,before.geometry.exclusions[0].points.map(([x,y])=>[x+20,y+30]));assert.equal(after.geometry.exclusions[0].id,before.geometry.exclusions[0].id);assert.equal(after.id,before.id);
  assert.deepEqual(f.snapshot.items,[]);assert.deepEqual(f.snapshot.transfers,[]);
});
test("An Area exclusion handle edits one hole vertex and retains the outer ring and other hole fields",async()=>{
  const f=areaFixture(),before=structuredClone(f.snapshot.graphics.records[0]);await dragAreaPart(f,"hole:hole:1",[200,250],[210,255]);assert.equal(f.writes.length,1);
  assert.deepEqual(f.snapshot.graphics.records[0].geometry.points,before.geometry.points);assert.deepEqual(f.snapshot.graphics.records[0].geometry.exclusions[0],{...before.geometry.exclusions[0],points:[[150,250],[210,255],[200,300],[150,300]]});
});
test("Removing and editing an exclusion uses only a guarded geometry command",async()=>{
  const f=areaFixture(),before=structuredClone(f.snapshot.graphics.records[0]);f.calls.answer={note:"Revised opening"};await f.ui.editExclusion("hole");assert.equal(f.snapshot.graphics.records[0].geometry.exclusions[0].note,"Revised opening");assert.deepEqual(f.snapshot.graphics.records[0].geometry.points,before.geometry.points);
  await f.ui.editExclusion("hole",true);assert.deepEqual(f.snapshot.graphics.records[0].geometry.exclusions,[]);assert.equal(f.writes.length,2);assert.equal(f.snapshot.graphics.records.length,1);
});
test("A late exclusion note dialog cannot overwrite a newer area",async()=>{
  const f=areaFixture();let release;f.calls.answerPromise=new Promise(resolve=>release=resolve);const pending=f.ui.editExclusion("hole");pending.catch(()=>{});for(let i=0;i<12&&!f.calls.ask;i++)await Promise.resolve();assert.equal(f.calls.ask,1);f.snapshot.graphics.records[0].version++;const before=structuredClone(f.snapshot);release({note:"Old dialog"});await assert.rejects(pending,/Area changed/);assert.deepEqual(f.snapshot,before);assert.equal(f.writes.length,0);
});
test("Area settings show gross, excluded and net quantities read-only to two decimals",()=>{
  const f=areaFixture(),panel=dom("aside");f.state.session.pdf_measure_results[0].net_area_m2=95.12345678;f.ui.settings(panel);
  const fields=panel.children[1].children.filter(value=>value.tagName==="LABEL").flatMap(wrapper=>wrapper.children).filter(value=>value.name);
  for(const name of ["gross_area_m2","excluded_area_m2","net_area_m2"]){const field=fields.find(value=>value.name===name);assert.ok(field);assert.equal(field.readOnly,true);assert.match(String(field.value),/^\d+\.\d{2}$/);}
  assert.equal(fields.find(value=>value.name==="net_area_m2").value,"95.12");assert.equal(f.state.session.pdf_measure_results[0].net_area_m2,95.12345678);
});
