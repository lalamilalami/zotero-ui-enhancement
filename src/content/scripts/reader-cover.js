"use strict";
(() => {
  const z = Zotero, ui = z.UIE, t = ui.tr;
  // Store only a bounded local thumbnail, scoped to the parent paper.
  function location(w, item) {
    if (!item?.libraryID || !/^[A-Z0-9]{8}$/i.test(item.key)) return;
    const dir = w.PathUtils.join(z.DataDirectory.dir, "uie-group-covers");
    return {dir, file: w.PathUtils.join(dir, item.libraryID + "-" + item.key + ".jpg.txt")};
  }
  async function read(w, item) {
    try {
      const {file} = location(w, item);
      if ((await w.IOUtils.stat(file)).size > 2097152) return;
      const url = await w.IOUtils.readUTF8(file);
      if (/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(url)) return url;
    } catch {} // Most items have no override.
  }
  function capture(image) {
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!(width > 0 && height > 0)) throw Error(t("Image still loading", "图片尚未加载完成"));
    const scale = Math.min(1, 960 / Math.max(width, height));
    const canvas = image.ownerDocument.createElementNS("http://www.w3.org/1999/xhtml","canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL("image/jpeg", 0.92);
    if (!result.startsWith("data:image/jpeg;base64,") || result.length > 2097152)
      throw Error(t("Could not save image", "无法保存头图"));
    return result;
  }
  async function save(w, item, image) {
    const {dir, file} = location(w, item);
    if (image) {
      const url = capture(image);
      await w.IOUtils.makeDirectory(dir, {ignoreExisting:true});
      await w.IOUtils.writeUTF8(file, url, {tmpPath:file+".tmp"});
    } else {
      await w.IOUtils.remove(file, {ignoreAbsent:true});
    }
    for (const s of ui.windows.values()) s.refreshCovers?.();
  }
  const attached = new Map();
  let enabled = false;
  function figure(target) {
    if (!target?.closest) return;
    const bf = target.closest(".zbf-fi-item, .zbf-fi-thumb");
    if (bf) return bf.querySelector("img, canvas");
    // Zotero One's "View images" panel. Do not claim the reader's page
    // thumbnails, annotations, main PDF canvas or other plugins' images.
    return target.closest("#ZoteroIF-viewButton-imagesView img.previewImg");
  }
  function attach({reader, doc}) {
    if (!enabled || !doc || !reader || attached.has(doc)) return;
    const w = reader._window || z.getMainWindow();
    if (!w?.document?.createXULElement) return;
    let popup;
    // BridgeFlow rebuilds cards on filtering and loads previews asynchronously.
    // Add a sibling to its bookmark control, outside the jump-to-page button.
    const selector = ".zbf-fi-card .zbf-fi-thumb :is(img,canvas)";
    const label = t("Set as cover", "设为头图");
    function addButton(image) {
      const card = image.closest(".zbf-fi-card");
      if (!card?.isConnected || card.querySelector(".uie-figure-cover")) return;
      const attachment = z.Items.get(reader.itemID);
      const item = attachment?.parentItemID && z.Items.get(attachment.parentItemID);
      if (!item?.isRegularItem?.() || item.deleted || attachment.deleted) return;
      const button = doc.createElementNS("http://www.w3.org/1999/xhtml", "button");
      button.type = "button";
      button.className = "uie-figure-cover";
      button.textContent = t("Cover", "设为头图");
      button.title = label;
      button.setAttribute("aria-label", label);
      button.style.cssText = `
        position:absolute;top:9px;inset-inline-end:42px;z-index:2;
        display:inline-flex;align-items:center;justify-content:center;
        appearance:none;height:28px;min-width:48px;padding:0 7px;margin:0;
        border-radius:8px;border:1px solid light-dark(#0f172a24,#fff3);
        background:light-dark(#fffffff2,#1e222aee);color:light-dark(#174ea6,#a4caff);
        font:500 12px system-ui;white-space:nowrap;cursor:pointer`;
      button.onclick = async (event) => {
        event.preventDefault();
        event.stopPropagation();
        const current = card.querySelector(".zbf-fi-thumb :is(img,canvas)");
        if (!enabled || !current?.isConnected || button.disabled || item.deleted ||
            attachment.deleted || reader.itemID !== attachment.id || attachment.parentItemID !== item.id) return;
        button.disabled = true;
        try {
          await save(w, item, current);
          button.textContent = t("✓ Set", "✓ 已设置");
          w.setTimeout(() => {
            button.disabled = false;
            button.textContent = t("Cover", "设为头图");
          }, 1300);
        } catch (err) {
          button.disabled = false;
          z.logError(err);
          w.alert(t("Could not update Group cover", "更新分组头图失败") + "\n" + err.message);
        }
      };
      card.append(button);
    }
    function scan(node) {
      if (node?.nodeType !== 1) return;
      if (node.matches(selector)) addButton(node);
      else node.querySelectorAll(selector).forEach(addButton);
    }
    const observer = new w.MutationObserver(records => {
      for (const record of records) record.addedNodes.forEach(scan);
    });
    observer.observe(doc, {childList:true, subtree:true});
    scan(doc.documentElement);
    function open(e) {
      const image = figure(e.target);
      if (!image || !image.isConnected || !(image.naturalWidth ?? image.width)) return;
      const attachment = z.Items.get(reader.itemID);
      const item = attachment?.parentItemID && z.Items.get(attachment.parentItemID);
      if (!item?.isRegularItem?.() || item.deleted || attachment.deleted) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      popup?.remove();
      const host = w.document;
      const box = popup = host.createXULElement("menupopup");
      box.id = "uie-reader-cover-menu";
      function entry(id, label, selected) {
        const command = host.createXULElement("menuitem");
        command.id = id;
        command.setAttribute("label",label);
        command.addEventListener("command", async () => {
          if (!enabled || item.deleted || attachment.deleted || attachment.parentItemID !== item.id ||
              reader.itemID !== attachment.id || (selected && !image.isConnected)) return;
          try { await save(w, item, selected); }
          catch (err) { z.logError(err); w.alert(t("Could not update Group cover", "更新分组头图失败") + "\n" + err.message); }
        });
        box.append(command);
        return command;
      }
      entry("uie-set-cover",t("Set as cover","设为头图"),image);
      const reset = entry("uie-reset-cover",t("Restore default cover","恢复默认头图"),null);
      reset.disabled = true;
      w.IOUtils.exists(location(w,item).file).then(found => {
        if (box.isConnected) reset.disabled = !found;
      }).catch(() => {});
      (host.getElementById("mainPopupSet") || host.documentElement).append(box);
      box.addEventListener("popuphidden", () => {
        box.remove();
        if (popup === box) popup = null;
      }, {once:true});
      box.openPopupAtScreen(e.screenX, e.screenY, true);
    }
    function remove() {
      observer.disconnect();
      doc.querySelectorAll(".uie-figure-cover").forEach(button => button.remove());
      doc.removeEventListener("contextmenu", open, true);
      doc.defaultView?.removeEventListener("pagehide", remove);
      popup?.remove();
      attached.delete(doc);
    }
    doc.addEventListener("contextmenu", open, true);
    doc.defaultView?.addEventListener("pagehide", remove);
    attached.set(doc,remove);
  }
  function start() {
    enabled = true;
    z.Reader?.registerEventListener?.("renderToolbar", attach);
    for (const reader of z.Reader?._readers || []) {
      try { attach({reader,doc:reader._iframeWindow?.document}); } catch (e) { z.logError(e); }
    }
  }
  function stop() {
    enabled = false;
    z.Reader?.unregisterEventListener?.("renderToolbar", attach);
    for (const remove of [...attached.values()]) {
      try { remove(); } catch {}
    }
    attached.clear();
  }
  ui.readerCover = {start, stop, read, save};
})();
