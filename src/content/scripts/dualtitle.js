"use strict";
(() => {
  // package.json
  var config = {
    addonName: "UI enhancement",
    addonID: "ui-enhancement@local.zotero",
    addonRef: "dualtitle",
    addonInstance: "UIEnhancementTitle",
    prefsPrefix: "extensions.zotero.dualtitle"
  };

  // src/utils/locale.ts
  var _l10n = null;
  function initLocale() {
    try {
      _l10n = new Localization([`${config.addonRef}-addon.ftl`], true);
      addon.data.locale = { current: _l10n };
    } catch {
      try {
        const L10n = Zotero[Symbol.for("Localization")] || Localization;
        _l10n = new L10n([`${config.addonRef}-addon.ftl`], true);
        addon.data.locale = { current: _l10n };
      } catch {
      }
    }
  }

  // src/utils/prefs.ts
  var PREFS_PREFIX = config.prefsPrefix;
  var DEFAULT_VALUES = {
    enableDualTitle: true,
    displayMode: "original-translated",
    titleOrder: "original-first",
    subtitleFontWeight: "normal",
    translationFontSize: 12,
    translationColor: "#6b6b6b",
    translationColorDark: "#b9b9b9",
    translationGap: 2,
    rowHeightMultiplier: "1",
    maxTitleLines: 2, maxSubtitleLines: 2,
    childRowHeightMode: "keep",
    autoTranslate: true
  };
  function getPref(key) {
    const fullKey = `${PREFS_PREFIX}.${key}`;
    const val = Zotero.Prefs.get(fullKey, true);
    if (val === void 0 || val === null) {
      return DEFAULT_VALUES[key];
    }
    return val;
  }

  // src/modules/itemTreePatch.ts
  let layout = null, retry = null;
  function setDocument() {}
  function patch() {
    const win = Zotero.getMainWindow();
    const view = win?.ZoteroPane?.itemsView, tree = view?.tree;
    if (!tree?._jsWindow || !tree.updateCustomRowHeights) {
      if (!retry && addon.data.alive) retry = setTimeout(() => { retry = null; patch(); }, 400);
      return;
    }
    if (layout?.tree === tree) return;
    unpatch();
    const list = tree._jsWindow, render = tree._renderItem;
    const state = layout = {win, view, tree, list, render, sizes:new Map(), frame:0};
    // Recompute from text in the actual column, never from a previously enlarged row.
    const base = tree._getRowHeight?.() || tree._rowHeight;
    tree._rowHeight = base;
    function schedule() {
      if (layout !== state || state.frame) return;
      state.frame = win.requestAnimationFrame(() => {
        state.frame = 0;
        if (layout !== state || list !== tree._jsWindow) return;
        try { measure(state); } catch (e) { Zotero.logError(e); }
      });
    }
    state.schedule = schedule;
    state.wrapper = function(index, old) {
      const node = render.call(this,index,old);
      const item = view.getRow(index)?.ref;
      const active = getPref("enableDualTitle") !== false && !!item?.isRegularItem?.();
      node.classList.remove("dual-row-item");
      node.classList.toggle("uie-title",active);
      if (active) {
        try { injectTranslation(node,item); } catch(e) { Zotero.logError(e); }
      }
      schedule();
      return node;
    };
    tree._renderItem = state.wrapper;
    list.update({itemHeight:base,renderItem:state.wrapper.bind(tree)});
    state.resize = new win.ResizeObserver(schedule);
    state.resize.observe(list.targetElement);
    refresh();
  }
  function limit(key) {
    return Math.min(10,Math.max(1,parseInt(getPref(key),10)||1));
  }
  function measure(s) {
    const {tree,view,list,sizes}=s, base=tree._rowHeight;
    const rows=list._renderedRows;
    const active=getPref("enableDualTitle") !== false;
    const first=[...rows.values()].find(n=>n.classList.contains("uie-title"))?.querySelector(".cell.primary");
    if(first!==s.column){
      if(s.column) s.resize.unobserve(s.column);
      if(first) s.resize.observe(first);
      s.column=first;
    }
    const width=first?.clientWidth;
    if(width && s.width!==width){sizes.clear();s.width=width;}
    const mult=Math.min(5,Math.max(0.5,Number(getPref("rowHeightMultiplier"))||1));
    const minimum=Math.round(mult*base);
    const gap=Math.max(0,Math.min(40,Number(getPref("translationGap"))||0));
    const follow=getPref("childRowHeightMode")==="follow";
    const measured=[];
    for(const [i,node] of rows){
      const row=view.getRow(i);
      if(!row) continue;
      const text=node.querySelector(".cell.primary .cell-text");
      const sub=node.querySelector(".dual-row-translation");
      let height=base;
      if(active && text && node.classList.contains("uie-title")){
        const main=Math.max(16,text.getBoundingClientRect().height);
        height=Math.max(minimum, Math.ceil(main+(sub?sub.getBoundingClientRect().height+gap:0))+4);
      }
      measured.push([i,row,height]);
    }
    for(const [i,row,height] of measured) {
      if(height===base) sizes.delete(i); else sizes.set(i,{row,height});
    }
    const custom=new Map(tree.props.customRowHeights??[]);
    for(const [i,info] of sizes) {
      if(i>=view.rowCount || view.getRow(i)!==info.row){sizes.delete(i);continue;}
      custom.set(i,info.height);
      if(active && follow && info.row.isContainerOpen?.()){
        for(let j=i+1;j<view.rowCount && view.getLevel(j)>0;j++) custom.set(j,info.height);
      }
    }
    const entries=Array.from(custom).sort((a,b)=>a[0]-b[0]);
    const old=list.customRowHeights;
    if(old?.length===entries.length && entries.every(([i,h],k)=>old[k][0]===i && old[k][1]===h)) return;
    tree.updateCustomRowHeights(entries);
    // WindowedList calculates total height before rebuilding its offsets.
    list.update();
    list.invalidate();
  }
  function setRowHeight(){layout?.schedule();}
  function refresh(){
    if(!layout)return;
    const {list,sizes}=layout;
    sizes.clear();
    list.innerElem.style.setProperty("--uie-title-lines",String(limit("maxTitleLines")));
    list.innerElem.style.setProperty("--uie-sub-lines",String(limit("maxSubtitleLines")));
    list.invalidate();
    layout.schedule();
  }
  function unpatch(){
    if(retry){clearTimeout(retry);retry=null;}
    if(!layout)return;
    const {win,tree,list,render,wrapper,resize,frame}=layout;
    layout=null;
    resize.disconnect();
    if(frame)win.cancelAnimationFrame(frame);
    if(tree._renderItem===wrapper)tree._renderItem=render;
    if(tree._jsWindow!==list)return;
    list.update({renderItem:tree._renderItem.bind(tree)});
    tree.updateCustomRowHeights(tree.props.customRowHeights??[]);
    list.update();
    for(const n of list._renderedRows.values()) n.classList.remove("dual-row-item","uie-title");
    list.invalidate();
  }
  function updateCellText(ct, text) {
    let textNode = null;
    let removedCount = 0;
    for (const child of Array.from(ct.childNodes)) {
      if (child.nodeType === 3 && !textNode) {
        textNode = child;
        textNode.textContent = text;
      } else if (child.nodeType === 3 && textNode) {
        ct.removeChild(child);
        removedCount++;
      }
    }
    if (!textNode) {
      ct.insertBefore(ct.ownerDocument.createTextNode(text), ct.firstChild);
      const children = Array.from(ct.childNodes);
      for (let i = 1; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType !== 3 && child.textContent) {
          child.textContent = "";
        }
      }
    }
  }
  function cleanupDualRowClasses(div, primaryCell, item) {
    div.classList.remove("dual-row-item");
    primaryCell.classList.remove("dual-row-primary", "has-translation", "translation-first");
    const oldTrans = primaryCell.querySelector(".dual-row-translation");
    if (oldTrans) oldTrans.remove();
    const ct = primaryCell.querySelector(".cell-text");
    if (ct) {
      if (item) {
        let realTitle = item.getField("title");
        try {
          const trans = getTranslation(item);
          const cleaned = stripAppendedTranslation(realTitle, trans);
          if (cleaned && cleaned !== realTitle) {
            Zotero.log(`[DualTitle-DEBUG] cleanup \u6E05\u7406\u62FC\u63A5\u6C61\u67D3: len=${realTitle.length}->${cleaned.length}`);
            realTitle = cleaned;
          }
        } catch (e) {
        }
        if (realTitle) updateCellText(ct, realTitle);
      } else if (ct.dataset.dualTitleOriginal) {
        updateCellText(ct, ct.dataset.dualTitleOriginal);
      }
      if (ct.dataset.dualTitleOriginal) delete ct.dataset.dualTitleOriginal;
    }
  }
  function calcCellTextOffset(firstLine) {
    let offset = 0;
    const indent = firstLine.querySelector(":scope > .cell-indent");
    if (indent) {
      const ps = indent.style.paddingInlineStart;
      offset += ps ? parseFloat(ps) || 0 : 0;
    }
    if (firstLine.querySelector(":scope > .twisty")) offset += 20;
    if (firstLine.querySelector(":scope > .cell-icon, :scope > .icon-item-type")) offset += 20;
    offset += 4;
    return Math.round(offset);
  }
  function injectTranslation(div, item) {
    const primaryCell = div.querySelector(".cell.primary");
    if (!primaryCell) return;
    const enableDual = getPref("enableDualTitle") !== false;
    if (!enableDual) {
      if (div.classList.contains("dual-row-item")) cleanupDualRowClasses(div, primaryCell, item);
      return;
    }
    const translation = getTranslation(item);
    const remark = getRemark(item);
    const dm = String(getPref("displayMode") || "original-translated");
    const titleOrder = String(getPref("titleOrder") || "original-first");
    const showOriginalOnly = dm === "original";
    const showTranslatedOnly = dm === "translated";
    const isRemarkMode = dm === "original-remark";
    const secondLineContent = isRemarkMode ? remark : translation;
    const secondLineFirst = titleOrder === "subtitle-first";
    const hasSecondLine = !!secondLineContent;

    if (!hasSecondLine && !div.classList.contains("dual-row-item")) return;
    const doc = div.ownerDocument || Zotero.getMainWindow()?.document;
    if (!doc) return;
    if (showOriginalOnly || !hasSecondLine) {
      cleanupDualRowClasses(div, primaryCell, item);
      return;
    }
    if (showTranslatedOnly) {
      cleanupDualRowClasses(div, primaryCell, item);
      const cellText = primaryCell.querySelector(".cell-text");
      if (cellText) updateCellText(cellText, translation || "");
      return;
    }
    div.classList.add("dual-row-item");
    primaryCell.classList.add("dual-row-primary");
    primaryCell.classList.toggle("has-translation", true);
    primaryCell.classList.toggle("translation-first", secondLineFirst);
    let originalTitle = item.getField("title");
    if (originalTitle && secondLineContent && originalTitle.length > secondLineContent.length * 2) {
      const transNormalized = getTranslation(item) || "";
      const cleaned = stripAppendedTranslation(originalTitle, transNormalized);
      if (cleaned && cleaned !== originalTitle) {
        Zotero.log(`[DualTitle-DEBUG] \u6E05\u7406\u62FC\u63A5\u6C61\u67D3: len=${originalTitle.length}->${cleaned.length} "${cleaned.substring(0, 30)}..."`);
        originalTitle = cleaned;
      }
    }
    const ct = Array.from(primaryCell.children).find((el) => el.classList.contains("cell-text"));
    if (ct && originalTitle) {
      updateCellText(ct, originalTitle);
    }
    const oldCellTextInFirst = primaryCell.querySelector(".dual-row-first-line .cell-text");
    if (oldCellTextInFirst && oldCellTextInFirst !== ct) {
      oldCellTextInFirst.remove();
    }
    if (ct?.dataset.dualTitleOriginal) delete ct.dataset.dualTitleOriginal;
    let firstLine = primaryCell.querySelector(".dual-row-first-line");
    if (!firstLine) {
      firstLine = doc.createElement("span");
      firstLine.className = "dual-row-first-line";
      primaryCell.insertBefore(firstLine, primaryCell.firstChild);
    }
    const firstLineElements = [];
    const indent = primaryCell.querySelector(".cell-indent");
    if (indent) firstLineElements.push(indent);
    const twisty = primaryCell.querySelector(".twisty, .spacer-twisty");
    if (twisty) firstLineElements.push(twisty);
    const cellIcon = primaryCell.querySelector(".cell-icon, .icon-item-type");
    if (cellIcon) firstLineElements.push(cellIcon);
    const colorSwatch = primaryCell.querySelector(".colored-tag-swatches");
    if (colorSwatch) firstLineElements.push(colorSwatch);
    const emojiSwatches = Array.from(primaryCell.children).filter(
      (el) => !!el.classList && el.classList.contains("tag-swatch") && el.classList.contains("emoji")
    );
    for (const es of emojiSwatches) firstLineElements.push(es);
    const cellTextEl = Array.from(primaryCell.children).find((el) => el.classList.contains("cell-text"));
    if (cellTextEl) {
      firstLineElements.push(cellTextEl);
      cellTextEl.style.position = "relative";
    }
    while (firstLine.firstChild) firstLine.removeChild(firstLine.firstChild);
    for (const el of firstLineElements) {
      firstLine.appendChild(el);
    }
    const alignPadding = calcCellTextOffset(firstLine);
    let transSpan = primaryCell.querySelector(".dual-row-translation");
    if (!transSpan) {
      transSpan = doc.createElement("span");
      transSpan.className = "dual-row-translation";
      primaryCell.appendChild(transSpan);
    }
    transSpan.textContent = secondLineContent || "";
    transSpan.style.paddingLeft = `${alignPadding}px`;
    let fontSize = parseFloat(String(getPref("translationFontSize") || "12"));
    if (isNaN(fontSize) || fontSize < 6 || fontSize > 32) fontSize = 12;
    transSpan.style.fontSize = `${fontSize}px`;
    const color = String(getPref("translationColor") || "");
    if (color) {
      transSpan.style.color = color;
    } else {
      transSpan.style.color = "";
    }
    const darkColor = String(getPref("translationColorDark") || "");
    if (darkColor) {
      transSpan.style.setProperty("--dual-title-dark-color", darkColor);
    } else {
      transSpan.style.removeProperty("--dual-title-dark-color");
    }
    const fontWeight = String(getPref("subtitleFontWeight") || "normal");
    transSpan.style.fontWeight = fontWeight;
    let gap = parseInt(String(getPref("translationGap") ?? "2"), 10);
    if (isNaN(gap) || gap < 0 || gap > 40) gap = 2;
    if (secondLineFirst) {
      transSpan.style.marginTop = "0";
      transSpan.style.marginBottom = `${gap}px`;
    } else {
      transSpan.style.marginTop = `${gap}px`;
      transSpan.style.marginBottom = "0";
    }
  }
  function getTranslation(item) {
    return getFieldFromExtra(item, ["title-translation", "dual-row-translation"]);
  }
  function getRemark(item) {
    const brief=Zotero.zoterobridgeflow?.workspace?.store?.getItemRemark?.(item.id);
    return brief || getFieldFromExtra(item, ["bridge-flow-remark", "bridgeflow-remark"])?.replace(/ ⏎ /g," · ") || getFieldFromExtra(item, ["remark"]);
  }
  function stripAppendedTranslation(title, translation) {
    if (!title || !translation) return null;
    if (title.length <= translation.length) return null;
    if (/[\u4e00-\u9FFF\u3400-\u4DBF]/.test(title)) return null;
    let matchLen = 0;
    let minStart = title.length;
    const segments = translation.match(/[\u4e00-\u9FFF\u3400-\u4DBF\u3000-\u303F\uff00-\uffef]+[\u4e00-\u9FFF\u3400-\u4DBF]*/g) || [];
    for (const seg of segments) {
      if (seg.length < 3) continue;
      const pos = title.lastIndexOf(seg);
      if (pos !== -1 && pos > title.length / 2) {
        if (pos < minStart) {
          minStart = pos;
          matchLen = Math.max(matchLen, seg.length);
        }
      }
    }
    if (minStart < title.length && matchLen >= 3) {
      const cleaned = title.substring(0, minStart).trim();
      if (cleaned && cleaned.length > translation.length / 2) {
        return cleaned;
      }
    }
    return null;
  }
  function getFieldFromExtra(item, keys) {
    const extra = item.getField("extra");
    if (!extra) return null;
    const normalizedKeys = keys.map(
      (k) => k.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-")
    );
    const lines = extra.split("\n");
    for (const line of lines) {
      const match = line.match(/^([a-zA-Z][a-zA-Z -_]+):\s*(.+)$/);
      if (!match) continue;
      const key = match[1].trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
      if (normalizedKeys.includes(key)) {
        return match[2].trim();
      }
    }
    return null;
  }

  // src/modules/translate.ts
  function detectSource() {
    if (hasPDFTranslate()) return "pdf-translate";
    return "none";
  }
  function hasPDFTranslate() {
    return typeof Zotero.PDFTranslate?.api?.translate === "function";
  }
  function setExtraTranslation(item, key, value) {
    const existingExtra = item.getField("extra") || "";
    const lines = existingExtra ? existingExtra.split("\n") : [];
    const normalizedKey = key.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
    let found = false;
    const newLines = lines.map((line) => {
      const match = line.match(/^([a-zA-Z][a-zA-Z -_]+):(.+)$/);
      if (match) {
        const lineKey = match[1].trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
        if (lineKey === normalizedKey) {
          found = true;
          return match[1].trim() + ": " + value;
        }
      }
      return line;
    });
    if (!found) {
      const displayKey = key;
      newLines.push(displayKey + ": " + value);
    }
    item.setField("extra", newLines.join("\n"));
  }
  function getExtraTranslation(item, key) {
    try {
      const fields = Zotero.Utilities.Internal.extractExtraFields(item.getField("extra"));
      if (fields?.fields) {
        for (const entry of fields.fields) {
          if (Array.isArray(entry) && entry.length >= 2) {
            const k = String(entry[0]);
            const v = String(entry[1] || "");
            const nk = k.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
            const nKey = key.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
            if (nk === nKey) return v;
          }
        }
      }
    } catch {
    }
    const extra = item.getField("extra");
    if (!extra) return null;
    const lines = extra.split("\n");
    const normalizedKey = key.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
    for (const line of lines) {
      const match = line.match(/^([a-zA-Z][a-zA-Z -_]+):\s*(.+)$/);
      if (!match) continue;
      const lineKey = match[1].trim().replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase().replace(/[\s_]+/g, "-");
      if (lineKey === normalizedKey) return match[2].trim();
    }
    return null;
  }
  async function translateTitle(item) {
    if (!item.isRegularItem()) return null;
    const title = item.getField("title");
    if (!title) return null;
    const existing = getTranslationFromExtra(item);
    if (existing) return existing;
    const source = detectSource();
    if (source === "none") return null;
    let result = null;
    try {
      if (source === "pdf-translate") {
        result = await translateViaPDFT(item, title);
      }
    } catch (e) {
      Zotero.logError(new Error("[DualTitle] Translation failed: " + String(e?.message || e)));
      return null;
    }
    if (result) {
      setExtraTranslation(item, "titleTranslation", result);
      await item.saveTx();
    }
    return result;
  }
  async function translateViaPDFT(item, title) {
    const task = await Zotero.PDFTranslate.api.translate(title, {
      pluginID: "ui-enhancement@local.zotero",
      itemID: item.id
    });
    return task?.status === "success" ? task.result : null;
  }
  function getTranslationFromExtra(item) {
    let trans = getExtraTranslation(item, "titleTranslation");
    if (trans) return trans;
    trans = getExtraTranslation(item, "dualRowTranslation");
    if (trans) return trans;
    return null;
  }
  function isChinese(text) {
    const cjkChars = text.match(/[\u4e00-\u9FFF\u3400-\u4DBF]/g);
    if (!cjkChars) return false;
    return cjkChars.length / text.length > 0.3;
  }

  // src/hooks.ts
  var DEFAULT_PREFS = {
    enableDualTitle: true,
    displayMode: "original-translated",
    titleOrder: "original-first",
    subtitleFontWeight: "normal",
    translationFontSize: 12,
    translationGap: 2,
    rowHeightMultiplier: "1",
    maxTitleLines: 2, maxSubtitleLines: 2,
    autoTranslate: true,
    translationColor: "#6b6b6b",
    translationColorDark: "#b9b9b9"
  };
  var _prefObserverRegistered = false;
  var _prefObserverRefs = [];
  async function onStartup() {
    Zotero.log("[DualTitle] onStartup: initializing...");
    try {
      initLocale();
    } catch (e) {
      Zotero.log("[DualTitle] Locale init failed: " + e);
    }
    ensureDefaultPrefs();
    migrateLegacyDisplayMode();
    registerNotifier();
    registerPrefObserver();
    try {
      await Promise.all([
        Zotero.initializationPromise,
        Zotero.unlockPromise,
        Zotero.uiReadyPromise
      ]);
    } catch (e) {
    }
    const win = Zotero.getMainWindow();
    if (win) {
      registerStyleSheet(win);
      setDocument(win.document);
    }
    try {
      Zotero.PreferencePanes.register({
        pluginID: addon.data.config.addonID,
        src: `chrome://${addon.data.config.addonRef}/content/preferences.xhtml`,
        label: "UI enhancement"
      });
      Zotero.log("[DualTitle] Preferences registered");
    } catch (e) {
      Zotero.log("[DualTitle] Prefs registration failed: " + e);
    }
    try {
      patch();
    } catch (e) {
      Zotero.log("[DualTitle] Patch failed: " + e);
    }
    Zotero.log("[DualTitle] Startup complete");
  }
  function ensureDefaultPrefs() {
    const prefix = addon.data.config.prefsPrefix;
    for (const [key, value] of Object.entries(DEFAULT_PREFS)) {
      const fullKey = `${prefix}.${key}`;
      try {
        const existing = Zotero.Prefs.get(fullKey, true);
        if (existing === void 0 || existing === null) {
          Zotero.Prefs.set(fullKey, value, true);
        }
      } catch (e) {
      }
    }
    const colorDefaults = [
      ["translationColor", "#6b6b6b"],
      ["translationColorDark", "#b9b9b9"]
    ];
    for (const [key, def] of colorDefaults) {
      try {
        const fullKey = `${prefix}.${key}`;
        if (Zotero.Prefs.get(fullKey, true) === "") {
          Zotero.Prefs.set(fullKey, def, true);
        }
      } catch (e) {
      }
    }
  }
  function migrateLegacyDisplayMode() {
    const prefix = addon.data.config.prefsPrefix;
    try {
      const dm = String(Zotero.Prefs.get(`${prefix}.displayMode`, true) ?? "");
      if (dm === "translated-original" || dm === "remark-original") {
        const newDm = dm === "translated-original" ? "original-translated" : "original-remark";
        Zotero.Prefs.set(`${prefix}.displayMode`, newDm, true);
        Zotero.Prefs.set(`${prefix}.titleOrder`, "subtitle-first", true);
        Zotero.log(
          `[DualTitle] Migrated displayMode: ${dm} \u2192 ${newDm} + titleOrder=subtitle-first`
        );
      }
    } catch (e) {
      Zotero.log("[DualTitle] migrateLegacyDisplayMode error: " + e);
    }
  }
  function registerPrefObserver() {
    if (_prefObserverRegistered) return;
    _prefObserverRegistered = true;
    const prefix = addon.data.config.prefsPrefix;
    const watchedKeys = [
      "enableDualTitle",
      "displayMode",
      "titleOrder",
      "subtitleFontWeight",
      "translationFontSize",
      "translationColor",
      "translationColorDark",
      "translationGap",
      "rowHeightMultiplier", "maxTitleLines", "maxSubtitleLines",
      "childRowHeightMode"
    ];
    for (const key of watchedKeys) {
      try {
        const ref = Zotero.Prefs.registerObserver(
          `${prefix}.${key}`,
          () => {
            try {
              setRowHeight();
            } catch (e) {
            }
            try {
              refresh();
            } catch (e) {
            }
          },
          true
        );
        if (ref) _prefObserverRefs.push(ref);
      } catch (e) {
        Zotero.log("[DualTitle] Pref observer register failed for " + key + ": " + e);
      }
    }
  }
  function unregisterPrefObserver() {
    for (const ref of _prefObserverRefs) {
      try {
        Zotero.Prefs.unregisterObserver(ref);
      } catch (e) {
      }
    }
    _prefObserverRefs = [];
    _prefObserverRegistered = false;
  }
  function registerStyleSheet(win) {
    try {
      const doc = win.document;
      if (doc.getElementById("dualtitle-styles")) return;
      const link = doc.createElement("link");
      link.id = "dualtitle-styles";
      link.type = "text/css";
      link.rel = "stylesheet";
      link.href = `chrome://${addon.data.config.addonRef}/content/zoteroPane.css`;
      doc.documentElement?.appendChild(link);
    } catch (e) {
      Zotero.log("[DualTitle] CSS injection failed: " + e);
    }
  }
  async function onMainWindowLoad(win) {
    setDocument(win.document);
    registerStyleSheet(win);
    try {
      win.MozXULElement.insertFTLIfNeeded(
        `${addon.data.config.addonRef}-mainWindow.ftl`
      );
    } catch (e) {
      Zotero.log("[DualTitle] FTL loading failed: " + e);
    }
    try {
      patch();
    } catch (e) {
    }
    Zotero.log("[DualTitle] Main window loaded");
  }
  async function onMainWindowUnload(win) {
    if(layout?.win===win)unpatch();
  }
  function onShutdown() {
    unregisterPrefObserver();
    unregisterNotifier();
    unpatch();
    addon.data.alive = false;
    delete Zotero[addon.data.config.addonInstance];
    Zotero.log("[DualTitle] Shutdown complete");
  }
  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  async function onNotify(event, type, ids, extraData) {
    if (event === "add" && type === "item") {
      try {
        const autoTranslate = Zotero.Prefs.get(
          `${addon.data.config.prefsPrefix}.autoTranslate`,
          true
        );
        if (autoTranslate === false) return;
        for (const id of ids) {
          const item = Zotero.Items.get(id);
          if (!item || !item.isRegularItem()) continue;
          const title = item.getField("title");
          if (!title || isChinese(title)) continue;
          if (getTranslationFromExtra(item)) continue;
          delay(500).then(() => {
            translateTitle(item).catch(
              (e) => Zotero.log("[DualTitle] translateTitle failed: " + e)
            );
          });
        }
      } catch (e) {
        Zotero.log("[DualTitle] autoTranslate error: " + e);
      }
    }
  }
  function onPrefsEvent(type, data) {
    if (type === "load") {
      bindPrefPaneUI(data.window);
      return;
    }
    try {
      setRowHeight();
      refresh();
    } catch (e) {
    }
  }
  function bindPrefPaneUI(win) {
    if (!win?.document) return;
    const doc = win.document;
    const prefix = addon.data.config.prefsPrefix;
    const ref = addon.data.config.addonRef;
    Zotero.UIE.bind(win);
    const checkboxBindings = [
      { id: `zotero-prefpane-${ref}-enableDualTitle`, key: "enableDualTitle" },
      { id: `zotero-prefpane-${ref}-autoTranslate`, key: "autoTranslate" }
    ];
    for (const { id, key } of checkboxBindings) {
      const cb = doc.getElementById(id);
      if (!cb) continue;
      cb.addEventListener("command", () => {
        if (key === "enableDualTitle") {
          try {
            setRowHeight();
          } catch (e) {
          }
          try {
            refresh();
          } catch (e) {
          }
        }
      });
    }
    const menulistBindings = [
      { id: `zotero-prefpane-${ref}-displayMode`, key: "displayMode" },
      { id: `zotero-prefpane-${ref}-titleOrder`, key: "titleOrder" },
      { id: `zotero-prefpane-${ref}-subtitleFontWeight`, key: "subtitleFontWeight" },
      { id: `zotero-prefpane-${ref}-childRowHeightMode`, key: "childRowHeightMode" }
    ];
    for (const { id, key } of menulistBindings) {
      const sel = doc.getElementById(id);
      if (!sel) continue;
      const fullKey = `${prefix}.${key}`;
      try {
        const val = String(Zotero.Prefs.get(fullKey, true));
        sel.value = val;
      } catch (e) {
      }
      sel.addEventListener("command", () => {
        try {
          Zotero.Prefs.set(fullKey, sel.value, true);
          try {
            setRowHeight();
          } catch (e) {
          }
          try {
            refresh();
          } catch (e) {
          }
        } catch (e) {
        }
      });
    }
    const inputBindings = [
      { id: `zotero-prefpane-${ref}-maxTitleLines`, key: "maxTitleLines" },
      { id: `zotero-prefpane-${ref}-maxSubtitleLines`, key: "maxSubtitleLines" },
      { id: `zotero-prefpane-${ref}-translationFontSize`, key: "translationFontSize" },
      { id: `zotero-prefpane-${ref}-translationGap`, key: "translationGap" },
      { id: `zotero-prefpane-${ref}-rowHeightMultiplier`, key: "rowHeightMultiplier" }
    ];
    for (const { id, key } of inputBindings) {
      const inp = doc.getElementById(id);
      if (!inp) continue;
      const fullKey = `${prefix}.${key}`;
      inp.value = String(getPref(key));
      inp.addEventListener("change", () => {
        try {
          const raw = inp.valueAsNumber;
          const bounded = Math.max(Number(inp.min),Math.min(Number(inp.max),Number.isFinite(raw)?raw:Number(getPref(key))));
          const value = key === "rowHeightMultiplier" ? bounded.toFixed(1) : Math.round(bounded);
          inp.value=String(value);
          Zotero.Prefs.set(fullKey,value,true);
          Zotero.log("[DualTitle] Pref " + key + " = " + inp.value);
          try {
            setRowHeight();
          } catch (e) {
          }
          try {
            refresh();
          } catch (e) {
          }
        } catch (e) {
          Zotero.log("[DualTitle] input handler error: " + e);
        }
      });
    }
    bindColorRow(doc, ref, prefix, "translationColor", "#6b6b6b");
    bindColorRow(doc, ref, prefix, "translationColorDark", "#b9b9b9");
  }
  function bindColorRow(doc, ref, prefix, suffix, defaultColor) {
    const picker = doc.getElementById(`zotero-prefpane-${ref}-${suffix}`);
    const hexInput = doc.getElementById(`zotero-prefpane-${ref}-${suffix}Hex`);
    const resetBtn = doc.getElementById(`zotero-prefpane-${ref}-${suffix}Reset`);
    if (!picker) return;
    const fullKey = `${prefix}.${suffix}`;
    const syncFromPref = () => {
      let stored = "";
      try {
        stored = String(Zotero.Prefs.get(fullKey, true) ?? "");
      } catch (e) {
      }
      const m = stored.trim().match(/^#?([0-9a-fA-F]{6})$/);
      if (m) {
        const hex = "#" + m[1].toLowerCase();
        picker.value = hex;
        if (hexInput) hexInput.value = hex;
      } else {
        if (!stored.trim()) {
          try {
            Zotero.Prefs.set(fullKey, defaultColor, true);
          } catch (e) {
          }
        }
        picker.value = defaultColor;
        if (hexInput) hexInput.value = defaultColor;
      }
    };
    const syncToPref = () => {
      const raw = String(hexInput?.value ?? "").trim();
      const m = raw.match(/^#?([0-9a-fA-F]{6})$/);
      if (m) {
        const hex = "#" + m[1].toLowerCase();
        picker.value = hex;
        if (hexInput && hexInput.value !== hex) hexInput.value = hex;
        try {
          Zotero.Prefs.set(fullKey, hex, true);
        } catch (e) {
        }
      } else {
        syncFromPref();
      }
      try {
        setRowHeight();
      } catch (e) {
      }
      try {
        refresh();
      } catch (e) {
      }
    };
    syncFromPref();
    const onPickerChange = () => {
      const hex = picker.value || defaultColor;
      if (hexInput) hexInput.value = hex;
      try {
        Zotero.Prefs.set(fullKey, hex, true);
      } catch (e) {
      }
      try {
        setRowHeight();
      } catch (e) {
      }
      try {
        refresh();
      } catch (e) {
      }
    };
    picker.addEventListener("input", onPickerChange);
    picker.addEventListener("change", onPickerChange);
    if (hexInput) {
      hexInput.addEventListener("input", syncToPref);
      hexInput.addEventListener("change", syncToPref);
    }
    if (resetBtn) {
      resetBtn.addEventListener("click", () => {
        try {
          Zotero.Prefs.set(fullKey, defaultColor, true);
        } catch (e) {
        }
        picker.value = defaultColor;
        if (hexInput) hexInput.value = defaultColor;
        Zotero.log(`[DualTitle] ${suffix} reset to ${defaultColor}`);
        try {
          setRowHeight();
        } catch (e) {
        }
        try {
          refresh();
        } catch (e) {
        }
      });
    }
  }
  function onShortcuts(type) {
    if (type === "translate") {
      const items = Zotero.getMainWindow()?.ZoteroPane?.getSelectedItems();
      if (items?.length) {
        for (const item of items) translateTitle(item);
      }
    }
  }
  var _notifierID = null;
  function registerNotifier() {
    if (_notifierID) return;
    const callback = {
      notify: async (event, type, ids, extraData) => {
        if (!addon?.data?.alive) {
          unregisterNotifier();
          return;
        }
        await onNotify(event, type, ids, extraData);
      }
    };
    _notifierID = Zotero.Notifier.registerObserver(callback, ["item"]);
  }
  function unregisterNotifier() {
    if (_notifierID) {
      try {
        Zotero.Notifier.unregisterObserver(_notifierID);
      } catch (e) {
      }
      _notifierID = null;
    }
  }
  var hooks_default = {
    onStartup,
    onShutdown,
    onMainWindowLoad,
    onMainWindowUnload,
    onNotify,
    onPrefsEvent,
    onShortcuts
  };

  // src/addon.ts
  var Addon = class {
    data;
    hooks;
    api;
    constructor() {
      this.data = {
        alive: true,
        config,
        env: "production"
      };
      this.hooks = hooks_default;
      this.api = {};
    }
  };
  var addon_default = Addon;

  // src/index.ts
  if (!Zotero[config.addonInstance]) {
    _globalThis.addon = new addon_default();
    Zotero[config.addonInstance] = addon;
  }
})();
