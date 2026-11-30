"use strict";
const {test}=require('node:test'),assert=require('node:assert/strict');
const {create,bind,storageKey}=require('../static/audio-settings.js');
function target(){const listeners=new Map();return {addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},emit(name,event){for(const fn of listeners.get(name)||[])fn(event);}};}
function host(initial){const values=new Map(initial===undefined?[]:[[storageKey,initial]]),writes=[];return Object.assign(target(),{values,writes,localStorage:{getItem:key=>values.get(key)??null,setItem(key,value){values.set(key,value);writes.push([key,value]);}}});}
test('audio starts off and restores only an explicit preference', () => {
  const h=host(), p=create(h);
  assert.equal(p.isEnabled(),false);
  assert.equal(create(host('invalid')).isEnabled(),false);
  assert.deepEqual(h.writes,[]);
  p.setEnabled(true);
  assert.equal(create(h).isEnabled(),true);
  p.setEnabled('false');
  assert.equal(p.isEnabled(),true);
  p.setEnabled(false);
  assert.equal(create(h).isEnabled(),false);
  assert.deepEqual(h.writes,[[storageKey,'true'],[storageKey,'false']]);
});
test('storage denial keeps audio off until enabled in the current window', () => {
  const h=host();
  Object.defineProperty(h,'localStorage',{get(){throw Error('Blocked');}});
  const p=create(h);
  assert.equal(p.isEnabled(),false);
  p.setEnabled(true);
  assert.equal(p.isEnabled(),true);
  p.setEnabled(false);
  assert.equal(p.isEnabled(),false);
});
test('cross-window updates apply explicit choices and clearing storage restores silence', () => {
  const h=host(), p=create(h), events=[];
  const unsubscribe=p.subscribe(value=>events.push(value));
  h.emit('storage',{key:'another',newValue:'true'});
  h.emit('storage',{key:storageKey,newValue:'true',storageArea:{}});
  assert.equal(p.isEnabled(),false);
  h.emit('storage',{key:storageKey,newValue:'true',storageArea:h.localStorage});
  assert.equal(p.isEnabled(),true);
  h.emit('storage',{key:storageKey,newValue:'true'});
  h.emit('storage',{key:storageKey,newValue:null});
  assert.equal(p.isEnabled(),false);
  h.emit('storage',{key:storageKey,newValue:'true'});
  h.emit('storage',{key:null,newValue:null,storageArea:h.localStorage});
  assert.equal(p.isEnabled(),false);
  assert.deepEqual(events,[true,false,true,false]);
  unsubscribe(); p.setEnabled(true); p.close();
  h.emit('storage',{key:null,newValue:null});
  assert.equal(p.isEnabled(),true);
  assert.deepEqual(events,[true,false,true,false]);
});
test('checkbox and accessible status follow persisted choice and cross-window updates',()=>{const h=host('false'),p=create(h),control=Object.assign(target(),{checked:true}),status={textContent:''};const unbind=bind(control,status,p,h);assert.equal(control.checked,false);assert.equal(status.textContent,'Audio disabled');control.checked=true;control.emit('change');assert.equal(p.isEnabled(),true);assert.equal(status.textContent,'Audio enabled');p.setEnabled(false);assert.equal(control.checked,false);unbind();p.setEnabled(true);assert.equal(control.checked,false);});
