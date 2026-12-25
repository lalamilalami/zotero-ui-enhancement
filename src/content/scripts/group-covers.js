"use strict";
(() => {
  const z = Zotero;
  // BridgeFlow 4.7 stores JPEG envelopes by library, attachment key and variant.
  // Only read local covers. Never trigger a download or write to its cache.
  function variants(mode, choice) {
    const names = [];
    if (/^[a-z0-9]{1,40}$/.test(choice || "")) names.push("_pick_" + choice);
    if (mode === "toc") names.push("_toc", "_toc_only", "_figure");
    if (mode === "tocOnly") names.push("_toc_only");
    if (mode === "figure") names.push("_figure");
    return [...names, ""];
  }
  function validCover(data, stamp) {
    return data?.version === 2 && typeof data.revision === "string" &&
      (data.stamp ? data.stamp === stamp : !!data.revision) &&
      typeof data.url === "string" && data.url.length <= 4194304 &&
      data.url.startsWith("data:image/jpeg;base64,");
  }
  z.UIE.groupCovers = (s, area) => {
    const { win: w, doc } = s, io = w.IOUtils, path = w.PathUtils;
    const queue = new Map(), pages = new Map();
    let running = 0, observer, generation = 0, pdf;
    function pref(name, fallback) {
      try {
        return z.zoterobridgeflow?.kernel?.prefs?.get(name) ?? fallback;
      } catch { return fallback; }
    }
    async function pdfImage(file, size, key, alive, entry, enlarge) {
      if (!enlarge && pages.has(key)) return pages.get(key);
      if (!size || size > 80 * 1024 * 1024 || !alive()) return;
      const base = "resource://zotero/reader/pdf/";
      if (!pdf) {
        const load = name => w.ChromeUtils.importESModule(base + "build/" + name, {global:"current"});
        const worker = load("pdf.worker.mjs");
        if (!w.pdfjsWorker) w.pdfjsWorker = worker;
        pdf = load("pdf.mjs");
      }
      const data = await io.read(file);
      if (!alive()) return;
      const task = pdf.getDocument({
        data: new w.Uint8Array(data), ownerDocument: doc, isEvalSupported: false,
        useWorkerFetch: false, cMapPacked: true, cMapUrl: base + "web/cmaps/",
        standardFontDataUrl: base + "web/standard_fonts/",
      });
      try {
        const page = await (await task.promise).getPage(entry?.pageNumber || 1);
        if (!alive()) return;
        const bounds = page.getViewport({scale:1});
        const [x,y,u,v] = entry ? bounds.convertToViewportRectangle(entry.rect) : [0,0,bounds.width,bounds.height];
        const width = Math.abs(u-x), height = Math.abs(v-y);
        if (!(width > 0 && height > 0)) return;
        const scale = (enlarge ? 1600 : 220) / Math.max(width,height);
        const viewport = page.getViewport({scale,offsetX:-Math.min(x,u)*scale,offsetY:-Math.min(y,v)*scale});
        const canvas = doc.createElementNS("http://www.w3.org/1999/xhtml","canvas");
        canvas.width = Math.ceil(width*scale);
        canvas.height = Math.ceil(height*scale);
        await page.render({canvasContext: canvas.getContext("2d"), viewport}).promise;
        const url = canvas.toDataURL("image/jpeg", 0.85);
        if (enlarge) return url;
        if (pages.size >= 80) pages.delete(pages.keys().next().value);
        pages.set(key, url);
        return url;
      } finally { await task.destroy(); }
    }
    async function readCover(dir, name, stamp, sources) {
      try {
        const location = path.join(dir, "covers", name + ".json");
        if ((await io.stat(location)).size > 4202496) return;
        const data = JSON.parse(await io.readUTF8(location));
        if (sources && (data.stamp !== stamp || !sources.includes(data.revision))) return;
        if (validCover(data, stamp)) return data.url;
      } catch {} // Missing, expired or malformed cache entries are optional.
    }
    async function resolve(item, alive, enlarge = false) {
      if (!io || !path) return;
      const override = await z.UIE.readerCover?.read(w, item);
      if (override || !alive()) return override;
      const attachments = item.getAttachments().map(id => z.Items.get(id)).filter(a => a && !a.deleted);
      const att = attachments.find(a => a.isPDFAttachment?.() || a.attachmentContentType === "application/pdf");
      const mode = pref("visualNotes.gallery.coverSource", "toc");
      const dir = String(pref("inspector.lookup.cacheDirectory", "")).trim() ||
        path.join(z.DataDirectory.dir, "bridgeflow-cache");
      const file = att && await att.getFilePathAsync().catch(() => false);
      const stat = file && await io.stat(file).catch(() => null);
      if (!alive()) return;
      const stamp = stat && JSON.stringify([stat.lastModified, stat.size]);
      const key = att && att.libraryID + "-" + encodeURIComponent(att.key);
      let choice, entry;
      if (stamp && pref("visualNotes.gallery.customCovers", true)) {
        try {
          const raw = z.Prefs.get("extensions.zotero.bridgeflow.coverChoice." + att.libraryID + "." + att.key, true);
          const pick = raw && JSON.parse(raw);
          if (pick?.stamp === stamp && /^[a-z0-9]{1,40}$/.test(pick.token)) {
            choice = pick.token;
            const rect = pick.entry?.rect;
            if (Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite)
                && Number.isSafeInteger(pick.entry.pageNumber) && pick.entry.pageNumber > 0) entry = pick.entry;
          }
        } catch {}
      }
      const requests = stamp ? variants(mode, choice).map(name =>
        [key + name + "-480", stamp]) : [];
      if (["toc", "tocOnly"].includes(mode) && pref("visualNotes.gallery.tocCache", true)) {
        const doi = [item.getField("DOI"), item.getField("url")].map(z.UIE.journalModel.doi)
          .find(v => /^10\.\d{4,9}\/\S+$/.test(v)) || "";
        const snapshots = attachments.filter(a => a.attachmentContentType === "text/html").map(a => a.id);
        const prefix = item.libraryID + "-" + item.key;
        const extra = [];
        if (snapshots.length && pref("visualNotes.gallery.tocSnapshots", true)) {
          extra.push([prefix + "_tocsnap-720", JSON.stringify([doi, snapshots]), ["snapshot"]]);
        }
        const online = pref("visualNotes.gallery.tocOnline", false);
        if (online && doi) {
          const sources = pref("visualNotes.gallery.tocPublisher", false) ? ["pmc", "publisher"] : ["pmc"];
          extra.push([prefix + "_tocweb-720", JSON.stringify([doi, null]), sources]);
        }
        const webFirst = online && pref("visualNotes.gallery.tocPreferWeb", false);
        const position = webFirst ? 0 : requests.findIndex(([name]) =>
          name.endsWith("_figure-480") || name === key + "-480");
        if (!choice) requests.splice(Math.max(0, position), 0, ...(webFirst ? extra.reverse() : extra));
      }
      for (const request of requests) {
        if (!alive()) return;
        const url = await readCover(dir, ...request);
        const manual = entry && request[0] === key + "_pick_" + choice + "-480";
        if ((manual && (!url || enlarge)) || (enlarge && request[0] === key + "-480")) {
          const rendered = await pdfImage(file,stat.size,key+stamp+(manual ? choice : ""),alive,
            manual ? entry : null,enlarge).catch(() => null);
          if (rendered) return rendered;
        }
        if (url) return url;
      }
      if (stamp) return pdfImage(file, stat.size, key + stamp, alive, null, enlarge);
    }
    const t = z.UIE.tr;
    const make = tag => doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    let closePreview;
    // BridgeFlow 4.7 exposes its picker through gallery cards only. Give its
    // renderer an independent one-paper viewport, never the user's gallery.
    function choose(item, done) {
      const gallery = z.zoterobridgeflow?.visualNotes?.galleryBoard;
      if (!gallery?.renderPanel || !gallery.disposeViewport ||
          !pref("visualNotes.gallery.customCovers", true))
        throw Error(t("Enable BridgeFlow and custom gallery covers to choose a figure.", "请启用 BridgeFlow 及其画廊自定义封面功能。"));
      const panel = make("div");
      panel.className = "zbf-gal-panel";
      panel.setAttribute("aria-hidden","true");
      panel.style.cssText = "position:fixed!important;inset:0 auto auto -900px!important;width:600px;height:500px;visibility:hidden;pointer-events:none";
      const state = {
        win:{document:doc,ZoteroPane:{itemsView:{rowCount:1,getRow:()=>({ref:item})}}},
        panel, open:true, contentTab:"items", mode:"gallery", query:"",
        groupBy:gallery.defaultGroupBy(), sortField:gallery.defaultSort(),
        selectedIDs:new Set(), columnOrders:new Map(), measurements:new Map()
      };
      let picker, monitor, finished = false, same = false;
      function dispose() {
        if (finished) return;
        finished = true;
        monitor?.disconnect();
        state.open = false;
        gallery.disposeViewport(state);
        panel.remove();
      }
      try {
        doc.documentElement.append(panel);
        gallery.renderPanel(state);
        const edit = panel.querySelector(".zbf-cover-edit");
        const att = z.Items.get(Number(edit?.closest("[data-pdf-att-id]")?.dataset.pdfAttId) || 0);
        if (!edit || !att || att.parentItemID !== item.id)
          throw Error(t("No compatible PDF cover picker available.", "未找到可用的 PDF 封面选择器。"));
        const choice = () => z.Prefs.get("extensions.zotero.bridgeflow.coverChoice." + att.libraryID + "." + att.key, true);
        const before = choice();
        const existing = new Set(doc.querySelectorAll(".zbf-cover-dialog"));
        edit.click();
        picker = Array.from(doc.querySelectorAll(".zbf-cover-dialog")).find(n => !existing.has(n));
        if (!picker) throw Error(t("Could not open BridgeFlow.", "无法打开 BridgeFlow 选图窗口。"));
        picker.addEventListener("click", e => {
          same = !!e.target.closest?.('.zbf-cover-tile[aria-pressed="true"]');
        }, true);
        monitor = new w.MutationObserver(() => {
          if (picker.isConnected) return;
          const changed = before !== choice() || same;
          dispose();
          done(changed);
        });
        monitor.observe(picker.parentNode,{childList:true});
        return dispose;
      } catch (err) { dispose(); throw err; }
    }
    function preview(img, item) {
      closePreview?.();
      const dialog = make("dialog"), title = make("strong"), large = make("img");
      const bar = make("div"), status = make("span");
      dialog.className = "uie-cover-view";
      title.textContent = item.getField("title");
      dialog.setAttribute("aria-label", title.textContent || img.alt);
      large.src = img.src;
      large.alt = img.alt;
      status.setAttribute("role","status");
      dialog.append(title, large, status, bar);
      let release;
      const close = closePreview = () => {
        if (closePreview !== close) return;
        closePreview = null;
        release?.();
        dialog.close();
        dialog.remove();
        if (img.isConnected) img.closest(".paper")?.focus({preventScroll:true});
      };
      function action(text, fn) {
        const button = make("button");
        button.type = "button";
        button.textContent = text;
        button.onclick = () => {
          status.textContent = "";
          try { fn(); } catch (err) { status.textContent = err.message; }
        };
        bar.append(button);
        return button;
      }
      async function finish(clear) {
        if (!clear) return;
        try {
          if (!item.deleted) await z.UIE.readerCover.save(w,item,null);
          close();
        } catch (err) { status.textContent = err.message; }
      }
      action(t("Choose cover", "选择封面"), () => {
        release = choose(item, finish);
      });
      const reset = action(t("Remove local override", "恢复 BridgeFlow 头图"), () => finish(true));
      reset.hidden = true;
      z.UIE.readerCover.read(w,item).then(url => { reset.hidden = !url; });
      action(t("Close", "关闭"), close);
      dialog.onclose = close;
      dialog.onclick = e => { if (e.target === dialog || e.target === large) close(); };
      doc.documentElement.append(dialog);
      dialog.showModal();
      const alive = () => closePreview === close;
      resolve(item, alive, true).then(url => {
        if (alive() && url) large.src = url;
      }).catch(() => {}); // Retain the thumbnail when a high-resolution render fails.
    }
    function pump() {
      while (running < 2 && queue.size) {
        const [card, item] = queue.entries().next().value;
        queue.delete(card);
        const epoch = generation, alive = () => epoch === generation && card.isConnected;
        if (!alive()) continue;
        running++;
        resolve(item, alive).then(url => {
          if (!url || !alive()) return;
          const img = doc.createElementNS("http://www.w3.org/1999/xhtml","img");
          img.title = img.alt = t("Enlarge or choose cover", "放大或选择封面");
          img.onclick = e => { e.stopPropagation(); e.preventDefault(); if (alive()) preview(img,item); };
          img.ondblclick = e => e.stopPropagation();
          img.draggable = false;
          img.className = "groupCover";
          img.onload = () => {
            if (alive()) {
              card.prepend(img);
              card.classList.add("withCover");
            }
          };
          img.src = url;
        }).catch(() => {}).finally(() => { running--; pump(); });
      }
    }
    const entries = new WeakMap();
    function watch(card,item) {
      if (!w.IntersectionObserver) { queue.set(card,item); pump(); return; }
      if (!observer) observer = new w.IntersectionObserver(changes => {
        for (const change of changes) {
          const card = change.target;
          if (!change.isIntersecting || !card.isConnected) {queue.delete(card);continue;}
          observer.unobserve(card);
          queue.set(card,entries.get(card));
        }
        pump();
      }, {root:area,rootMargin:"180px"});
      entries.set(card,item);
      observer.observe(card);
    }
    function reset() {
      closePreview?.();
      generation++;
      observer?.disconnect();
      queue.clear();
    }
    // A choice may be saved while Group is behind another tab.
    let refreshTimer;
    const changed = () => {
      w.clearTimeout(refreshTimer);
      refreshTimer = w.setTimeout(() => s.refreshCovers?.(), 450);
    };
    const branches = ["extensions.zotero.bridgeflow.coverChoice.", "extensions.zotero.bridgeflow.visualNotes.gallery."];
    for (const branch of branches) w.Services?.prefs.addObserver(branch, changed);
    s.clean.push(() => {
      for (const branch of branches) w.Services?.prefs.removeObserver(branch, changed);
      w.clearTimeout(refreshTimer);
      reset();
      pages.clear();
    });
    return {watch,reset};
  };
  z.UIE.groupCoverModel = {variants,validCover};
})();
