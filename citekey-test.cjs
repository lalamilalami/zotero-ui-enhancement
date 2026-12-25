const assert = require('node:assert/strict');
const prefs = new Map([['translators.better-bibtex.citekeyFormat','journal()']]);
const manager = {
  update(item) { item.setField('citationKey', 'key-' + item.getField('journalAbbreviation')); },
};
const original = manager.update;
global.journalCSV = 'title,abbr\nJournal,JA';
global.Zotero = {
  UIE: { windows:new Map(), tr:en=>en, get:()=>false },
  Prefs: { get:k=>prefs.get(k), set:(k,v)=>prefs.set(k,v) },
  ItemTypes: { getID:()=>1 },
  BetterBibTeX: { KeyManager:manager },
  Notifier: { registerObserver:()=>1, unregisterObserver(){} },
};
require('./src/content/scripts/journal-model.js');
require('./src/content/scripts/journal.js');
const j=Zotero.UIE.journal;
function article(id, libraryID=1) {
  const fields = {publicationTitle:'Journal',journalAbbreviation:'OLD',citationKey:'original'};
  return {id,libraryID,itemTypeID:1,key:'ABC',isEditable:()=>true,isRegularItem:()=>true,
    getField:k=>fields[k],setField:(k,v)=>fields[k]=v,saveTx:async()=>{},getBestAttachment:async()=>null};
}
(async()=>{
  j.start();
  const a=article(1), b=article(2,2);
  await j.apply(a,'OLD');
  assert(!j.pinned(a));
  a.saveTx=async()=>{throw Error('failed save')};
  await assert.rejects(j.apply(a,'JA'),/failed save/);
  assert(!j.pinned(a));
  assert.equal(a.getField('journalAbbreviation'),'OLD');
  a.saveTx=async()=>{};
  await j.apply(a,'JA');
  assert(j.pinned(a));
  assert(!j.pinned(b));
  await j.apply(a,'OTHER');
  manager.update(a,{replace:true});
  assert.equal(a.getField('citationKey'),'key-JA');
  prefs.set('uie.citePin.1.ABC',false);
  await j.apply(a,'OPEN');
  assert(!j.pinned(a));
  assert.equal(a.getField('citationKey'),'key-OPEN');
  j.stop();
  assert.equal(manager.update,original);
  console.log('PASS first change, save failure, library isolation, pin, unpin and shutdown');
})().catch(e=>{console.error(e);process.exitCode=1});
