"use strict";
(() => {
  const z = Zotero,
    ui = z.UIE,
    t = ui.tr,
    m = ui.journalModel;
  const rows = m.parseCSV(journalCSV);
  const dict = m.dictionary(rows),
    built = m.index(rows);
  const customKey = "uie.journalOverrides";
  function overrides() {
    return m.dictionary(JSON.parse(z.Prefs.get(customKey) || "[]")).fixed;
  }
  function change(title, abbr) {
    const map = overrides();
    title = title.trim();
    abbr = abbr.trim();
    if (
      !m.norm(title) ||
      (abbr && !m.norm(abbr)) ||
      /[\r\n]/.test(title + abbr)
    )
      throw Error(t("Invalid journal", "期刊名称无效"));
    if (abbr) map.set(m.exact(title), { title, abbr });
    else map.delete(m.exact(title));
    z.Prefs.set(
      customKey,
      JSON.stringify([...map.values()].map((r) => [r.title, r.abbr])),
    );
    for (const state of ui.windows.values()) state.refreshJournal?.();
  }
  let active = false,
    listener;
  const cache = new Map(),
    busy = new Map(),
    pending = new Map();
  function stats(libraryID) {
    if (!cache.has(libraryID)) {
      const task = z.DB.queryAsync(
        `SELECT j.value AS title,a.value AS abbr, COUNT(*) AS n
 FROM items i JOIN itemData jt ON jt.itemID=i.itemID AND jt.fieldID=?
 JOIN itemDataValues j ON jt.valueID=j.valueID
 JOIN itemData atb ON atb.itemID=i.itemID AND atb.fieldID=?
 JOIN itemDataValues a ON atb.valueID=a.valueID
 WHERE i.libraryID=? AND i.itemTypeID=? AND NOT EXISTS(SELECT 1 FROM deletedItems d WHERE d.itemID=i.itemID)
 GROUP BY j.value,a.value`,
        [
          z.ItemFields.getID("publicationTitle"),
          z.ItemFields.getID("journalAbbreviation"),
          libraryID,
          z.ItemTypes.getID("journalArticle"),
        ],
      )
        .then((result) => result.map((r) => [r.title, r.abbr, Number(r.n)]))
        .catch((e) => {
          cache.delete(libraryID);
          throw e;
        });
      cache.set(libraryID, task);
    }
    return cache.get(libraryID);
  }
  async function lookup(title, libraryID, exclude = "", snapshot) {
    const source = snapshot?.index || m.index(await stats(libraryID));
    const key = m.norm(title);
    const local = new Map([[key, new Map(source.get(key))]]);
    const custom = snapshot?.custom || overrides();
    const list = m.rank(title, built, local);
    const seen = local.get(m.norm(title));
    if (exclude && seen?.has(exclude)) {
      const n = seen.get(exclude) - 1;
      if (n) seen.set(exclude, n);
      else seen.delete(exclude);
    }
    const found = m.match(title, dict, custom, local);
    if (found && !list.some((r) => r.abbr === found))
      list.push({ abbr: found, count: 0, builtin: true });
    return { found, list };
  }
  function valid(i) {
    return (
      i &&
      !i.deleted &&
      !i.isFeedItem &&
      i.itemTypeID === z.ItemTypes.getID("journalArticle") &&
      i.isEditable()
    );
  }
  async function rename(i) {
    const a = await i.getBestAttachment();
    if (
      !a ||
      a.attachmentContentType !== "application/pdf" ||
      a.parentItemID !== i.id ||
      a.deleted
    )
      return "";
    if (
      !a.isEditable("edit") ||
      !z.Libraries.get(i.libraryID).filesEditable ||
      !(await a.fileExists())
    )
      return t("PDF unavailable", "主 PDF 不可写或未下载");
    const name = z.Attachments.getFileBaseNameFromItem(i, {
      attachmentTitle: a.getField("title"),
    });
    if (!name) return t("Empty file name", "文件名为空");
    const filename = name + ".pdf";
    if (a.attachmentFilename === filename) return "";
    if (!active || a.parentItemID !== i.id || a.deleted) return "";
    const result = await a.renameAttachmentFile(filename, {
      overwrite: false,
      unique: true,
    });
    if (result !== true)
      throw Error(t("PDF rename failed", "主 PDF 重命名失败"));
    return "";
  }
  // Unset means eligible for first-change pinning. False is a deliberate opt-out.
  const pinPref = i => "uie.citePin." + i.libraryID + "." + i.key;
  const pinState = i => i?.id && i.key ? z.Prefs.get(pinPref(i)) : undefined;
  const pinned = i => pinState(i) === true && !!i.getField("citationKey");
  function setPin(i, value) {
    if (!active || !regular(i) || (value && !i.getField("citationKey"))) return;
    z.Prefs.set(pinPref(i),value);
    for (const state of ui.windows.values()) state.refreshCitePin?.();
  }
  function firstPin(i) {
    if (pinState(i) == null && i.getField("citationKey")) setPin(i,true);
  }
  // BBT 9 uses the native citationKey field and no longer has per-item locks.
  // Guard its generator only. Explicit user edits to the field still work.
  let hooked, original, guard;
  function releaseGuard(){
    if(hooked && hooked.update === guard) hooked.update=original;
    hooked=original=guard=null;
  }
  function protectKeys(){
    const manager=z.BetterBibTeX?.KeyManager;
    if (!active || !manager?.update || manager===hooked) return;
    releaseGuard();
    const update=manager.update;
    const wrapped=function(i,...args){
      if(active && i?.isRegularItem?.() && pinned(i)){
        this.store?.(i,i.getField("citationKey"));
        return;
      }
      return update.call(this,i,...args);
    };
    try{manager.update=wrapped;hooked=manager;original=update;guard=wrapped}
    catch(e){z.logError(e)}
  }
  async function editedAbbr(i, value){
    if(!active || !valid(i) || busy.has(i.id) || pinState(i)!=null ||
      i.getField("journalAbbreviation")!==value) return;
    const manager=z.BetterBibTeX?.KeyManager;
    if(manager?.update && manager.started!==false &&
      m.usesAbbr(z.Prefs.get("translators.better-bibtex.citekeyFormat"))){
      const old=i.getField("citationKey");
      try {
        manager.update(i,{replace:true});
        if(old!==i.getField("citationKey"))await i.saveTx();
      }catch(e){
        i.setField("citationKey",old);
        manager.store?.(i,old);
        throw e;
      }
    }
    if(i.getField("journalAbbreviation")===value)firstPin(i);
  }
  function apply(i, choice = "", auto = false) {
    if (busy.has(i.id)) return busy.get(i.id);
    const job = (async () => {
      if (!valid(i)) return t("Read-only or invalid item", "只读或无效条目");
      const title = i.getField("publicationTitle");
      const found =
        choice ||
        (await lookup(title, i.libraryID, i.getField("journalAbbreviation")))
          .found;
      if (!found)
        return t(
          "No exact match. Add this journal in Settings → UI enhancement → Columns.",
          "没有明确匹配，请在设置 → UI enhancement → 列设置中添加该刊。",
        );
      if (
        !active ||
        !valid(i) ||
        title !== i.getField("publicationTitle") ||
        (auto && !ui.get("autoAbbr"))
      )
        return "";
      const before = i.getField("journalAbbreviation"),
        oldKey = i.getField("citationKey");
      const format = z.Prefs.get("translators.better-bibtex.citekeyFormat");
      const manager = z.BetterBibTeX?.KeyManager;
      let warning = "";
      if (found !== before) i.setField("journalAbbreviation", found);
      try {
        if (!pinned(i) && m.usesAbbr(format)) {
          if (manager?.update && manager.started !== false)
            manager.update(i, { replace: true });
          else
            warning = t(
              "Better BibTeX unavailable. Citation key unchanged.",
              "Better BibTeX 不可用，引用键未更新。",
            );
        }
        if (found !== before || oldKey !== i.getField("citationKey"))
          await i.saveTx();
      } catch (e) {
        i.setField("journalAbbreviation", before);
        if (oldKey !== i.getField("citationKey"))
          i.setField("citationKey", oldKey);
        manager?.store?.(i, oldKey);
        throw e;
      }
      cache.delete(i.libraryID);
      if(found!==before && !pinned(i)){
        if(auto)await uniqueKey(i);
        firstPin(i);
      }
      const pdfWarning = await rename(i);
      return [warning, pdfWarning].filter(Boolean).join(" · ");
    })().finally(() => busy.delete(i.id));
    busy.set(i.id, job);
    return job;
  }
  const regular = (i) =>
    i?.isRegularItem() && !i.deleted && !i.isFeedItem && i.isEditable();
  const apa = (value) => m.apa(value, (v) => z.Utilities.sentenceCase(v));
  async function write(i, field, value) {
    const before = i.getField(field);
    if (!active || !regular(i) || before === value) return;
    i.setField(field, value);
    try {
      await i.saveTx();
    } catch (e) {
      i.setField(field, before);
      throw e;
    }
  }
  async function fieldRows(i, field, earlier = false, needle = "") {
    return z.DB.queryAsync(
      `SELECT i.itemID AS id,v.value AS val FROM items i
      JOIN itemData d ON i.itemID=d.itemID JOIN itemDataValues v ON v.valueID=d.valueID
      WHERE i.libraryID=? AND d.fieldID=? AND i.itemID ${earlier ? "<" : "<>"} ?
      AND instr(lower(v.value),?) > 0
      AND NOT EXISTS(SELECT 1 FROM deletedItems t WHERE t.itemID=i.itemID)`,
      [i.libraryID, z.ItemFields.getID(field), i.id, needle],
    );
  }
  async function uniqueKey(i) {
    if(pinned(i))return;
    const old = i.getField("citationKey"),
      manager = z.BetterBibTeX?.KeyManager;
    if (
      old &&
      manager?.started &&
      manager.any &&
      !manager.any(
        (k) =>
          k.itemID !== i.id &&
          k.libraryID === i.libraryID &&
          k.citationKey?.toLowerCase() === old.toLowerCase(),
      )
    )
      return;
    const keys = new Set(
      (await fieldRows(i, "citationKey")).map((r) => r.val.toLowerCase()),
    );
    if (
      !active ||
      !regular(i) ||
      old !== i.getField("citationKey") ||
      (old && !keys.has(old.toLowerCase()))
    )
      return;
    let next = (manager?.started !== false && manager?.propose?.(i)) || old;
    if (!next) return;
    const base = next;
    for (let n = 1; keys.has(next.toLowerCase()); n++)
      next = base + m.letters(n);
    await write(i, "citationKey", next);
    manager?.store?.(i, next);
  }
  async function duplicate(i, rec) {
    const doi = m.doi(i.getField("DOI"));
    if (!/^10\.\d{4,9}\/\S+$/.test(doi) || rec.checked === doi) return false;
    const hits = (await fieldRows(i, "DOI", true, doi.split("/")[0])).filter(
      (r) => m.doi(r.val) === doi,
    );
    if (!active || !regular(i) || m.doi(i.getField("DOI")) !== doi)
      return false;
    // Defer the next question while a previous merge awaits the user's decision.
    if (hits.length && rec.win.ZoteroPane.itemPane.mode === "duplicates") {
      rec.again = true;
      return "waiting";
    }
    rec.checked = doi;
    if (!hits.length) return false;
    const others = (
      await z.Items.getAsync(hits.map((r) => Number(r.id)))
    ).filter((o) => regular(o) && m.doi(o.getField("DOI")) === doi);
    if (!others.length) return false;
    const ids = others
      .filter((o) => o.itemTypeID === i.itemTypeID)
      .map((o) => o.id);
    const w = rec.win,
      p = w.ZoteroPane;
    const msg =
      t("Duplicate DOI", "已有相同 DOI") +
      " · " +
      doi +
      "\n" +
      i.getField("title") +
      "\n" +
      others[0].getField("title");
    if (!ids.length)
      w.alert(
        msg +
          "\n" +
          t(
            "Zotero can only merge items of the same type.",
            "Zotero 只能合并同类型条目。",
          ),
      );
    else if (
      ui.journal.confirm(
        w,
        msg +
          "\n\n" +
          t("Open Zotero’s merge pane?", "是否打开 Zotero 合并面板？"),
      )
    ) {
      ids.push(i.id);
      await p.selectItems(ids, { inLibraryRoot: true });
      const selected = p.getSelectedItems().map((o) => o.id);
      if (
        active &&
        selected.length === ids.length &&
        ids.every((id) => selected.includes(id))
      ) {
        p.itemPane.collapsed = false;
        p.mergeSelectedItems();
      } else
        w.alert(
          t(
            "Could not select the matching items.",
            "未能选中对应条目，请手动合并。",
          ),
        );
      return true;
    }
    rec.declined = true;
    return false;
  }
  let queue = Promise.resolve();
  function enqueue(fn) {
    const task = queue.then(fn);
    queue = task.catch((e) => z.logError(e));
    return task;
  }
  async function processNew(id, rec) {
    if (!active || pending.get(id) !== rec) return;
    const i = await z.Items.getAsync(id);
    if (!regular(i)) {
      pending.delete(id);
      return;
    }
    rec.running = true;
    try {
      const decision = ui.get("checkDOI") && (await duplicate(i, rec));
      if (decision === "waiting") return;
      if (decision) {
        pending.delete(id);
        return;
      }
      if (ui.get("autoAPA") && !rec.cased && i.getField("title")) {
        await write(i, "title", apa(i.getField("title")));
        rec.cased = true;
      }
      if (ui.get("autoAbbr") && valid(i)) {
        if (!rec.matched && i.getField("publicationTitle")) {
          const { found } = await lookup(
            i.getField("publicationTitle"),
            i.libraryID,
            i.getField("journalAbbreviation"),
          );
          if (found) {
            const warning = await apply(i, found, true);
            if (warning) z.debug("[UI enhancement] " + warning);
            rec.matched = i.getField("journalAbbreviation") === found;
            if (rec.matched) rec.checkKey = true;
          }
        } else if (rec.matched && rec.attachment) await rename(i);
        rec.attachment = false;
      }
      if (rec.declined || rec.checkKey) {
        await uniqueKey(i);
        rec.declined = rec.checkKey = false;
      }
    } finally {
      rec.running = false;
      if (pending.get(id) === rec) {
        if (rec.again) {
          rec.again = false;
          schedule(id);
        } else
          rec.timer = rec.win.setTimeout(
            () => pending.delete(id),
            Math.max(0, rec.until - Date.now()),
          );
      }
    }
  }
  function schedule(id, attachment = false) {
    const win = z.getMainWindow();
    if (!win || !active) return;
    const rec = pending.get(id) || { win, until: Date.now() + 120000 };
    if (Date.now() > rec.until) {
      pending.delete(id);
      return;
    }
    pending.set(id, rec);
    if (attachment) rec.attachment = true;
    if (rec.running) {
      rec.again = true;
      return;
    }
    win.clearTimeout(rec.timer);
    rec.timer = win.setTimeout(
      () => enqueue(() => processNew(id, rec)),
      attachment ? 1000 : 750,
    );
  }
  function start() {
    active = true;
    protectKeys();
    listener = z.Notifier.registerObserver(
      {
        notify(action, type, ids, extra) {
          if (!active || !["add", "modify", "delete", "trash"].includes(action))
            return;
          cache.clear();
          protectKeys();
          if(action==="modify")for(const id of ids){
            const meta=extra?.[id],changes=meta?.changed;
            if(!changes||meta.fromSync||meta.skipAutoSync)continue;
            const i=z.Items.get(Number(id));
            if(!regular(i))continue;
            if("citationKey" in changes && !i.getField("citationKey") && pinState(i)===true)setPin(i,false);
            if(!("journalAbbreviation" in changes)||!valid(i)||busy.has(i.id)||pinState(i)!=null)continue;
            const value=i.getField("journalAbbreviation");
            if(value && value!==changes.journalAbbreviation)
              z.getMainWindow()?.setTimeout(()=>enqueue(()=>editedAbbr(i,value)),0);
          }
          if (
            !["add", "modify"].includes(action) ||
            !["checkDOI", "autoAPA", "autoAbbr"].some((k) => ui.get(k))
          )
            return;
          for (const id of ids) {
            const i = z.Items.get(Number(id));
            if (
              !i ||
              i.deleted ||
              extra?.[id]?.skipAutoSync ||
              extra?.[id]?.fromSync
            )
              continue;
            if (
              action === "add" &&
              regular(i) &&
              (ui.get("checkDOI") || ui.get("autoAPA") || valid(i))
            )
              schedule(i.id);
            else if (
              action === "modify" &&
              pending.has(i.id) &&
              !busy.has(i.id)
            )
              schedule(i.id);
            else if (
              action === "add" &&
              i.isAttachment() &&
              pending.has(i.parentItemID)
            )
              schedule(i.parentItemID, true);
          }
        },
      },
      ["item"],
    );
  }
  function stop() {
    active = false;
    releaseGuard();
    if (listener != null) z.Notifier.unregisterObserver(listener);
    for (const { win, timer } of pending.values()) win.clearTimeout(timer);
    pending.clear();
    cache.clear();
  }
  async function batch(win, items, abbr) {
    const plans = [],
      snapshots = new Map();
    for (const i of items.filter(abbr ? valid : regular)) {
      const field = abbr ? "journalAbbreviation" : "title",
        before = i.getField(field),
        title = i.getField("publicationTitle");
      if (abbr && !snapshots.has(i.libraryID))
        snapshots.set(i.libraryID, {
          index: m.index(await stats(i.libraryID)),
          custom: overrides(),
        });
      const value = abbr
        ? (await lookup(title, i.libraryID, before, snapshots.get(i.libraryID)))
            .found
        : apa(before);
      if (value !== before || (abbr && value))
        plans.push({ i, field, before, title, value });
    }
    if (!plans.length)
      return win.alert(t("No changes.", "没有需要修改的条目。"));
    const clears = plans.filter((r) => !r.value).length;
    const note = abbr
      ? t(
          "Match defaults and update applicable keys and primary PDFs? Unmatched values to clear: ",
          "按默认值匹配，并联动适用的引用键和主 PDF。将清空未匹配缩写数为 ",
        ) + clears
      : t("Apply APA sentence case?", "将标题改为 APA 句式大小写？");
    if (
      !ui.journal.confirm(
        win,
        plans.length +
          t(plans.length === 1 ? " item" : " items", " 条文献") +
          "\n" +
          note,
      )
    )
      return;
    const errors = [];
    for (const { i, field, before, title, value } of plans) {
      if (!active) return;
      try {
        if (
          !regular(i) ||
          before !== i.getField(field) ||
          (abbr && title !== i.getField("publicationTitle"))
        )
          throw Error(t("Item changed", "条目已更改"));
        if (abbr && value) {
          const warning = await apply(i, value);
          if (warning) errors.push(warning);
        } else await write(i, field, value);
      } catch (e) {
        errors.push(String(e));
        z.logError(e);
      }
    }
    if (errors.length)
      win.alert(
        errors.length + " · " + [...new Set(errors)].slice(0, 4).join("\n"),
      );
  }
  function attach(s) {
    const { win, doc } = s,
      p = win.ZoteroPane,
      details = doc.getElementById("zotero-item-details");
    const label = t("APA sentence case", "APA 句式大小写");
    const command = (name, fn) => {
      const item = doc.createXULElement("menuitem");
      item.setAttribute("label", name);
      item.addEventListener("command", fn);
      return item;
    };
    const old = p.buildFieldTransformMenu;
    function transform(options) {
      const popup = old.call(this, options),
        target = options.target;
      if (!active || target.getAttribute("fieldname") !== "title") return popup;
      const sentence = [...popup.children].find(
        (el) =>
          el.getAttribute("label") ===
          z.getString("zotero.item.textTransform.sentencecase"),
      );
      if (sentence) {
        const values = target.values.map(apa),
          item = command(label, () => options.onTransform(values));
        item.disabled = target.values.every((v, n) => v === values[n]);
        sentence.replaceWith(item);
      }
      return popup;
    }
    if (old) p.buildFieldTransformMenu = transform;
    const menu = doc.getElementById("zotero-itemmenu");
    const bulk = [doc.createXULElement("menuseparator")];
    const run = (fn) => enqueue(fn).catch((e) => win.alert(String(e)));
    let selected = [];
    for (const isAbbr of [true, false]) {
      const item = command(
        isAbbr
          ? t("Match Journal Abbr (default)", "匹配期刊缩写（默认）")
          : label,
        () => {
          const items = selected.slice();
          run(() => batch(win, items, isAbbr));
        },
      );
      item.id = isAbbr ? "uie-batch-abbr" : "uie-batch-apa";
      bulk.push(item);
    }
    function show(e) {
      if (e.target !== menu) return;
      selected = p.getSelectedItems().filter(regular);
      bulk[0].hidden = bulk[2].hidden = !selected.length;
      bulk[1].hidden = !selected.some(valid);
      menu.append(...bulk);
    }
    menu?.addEventListener("popupshowing", show);
    s.clean.push(() => {
      if (p.buildFieldTransformMenu === transform)
        p.buildFieldTransformMenu = old;
      menu?.removeEventListener("popupshowing", show);
      bulk.forEach((el) => el.remove());
    });
    if (!details) return;
    let btn, timer, popup, pinButton;
    function paintPin(){
      protectKeys();
      const i=details.item;
      const row=details.querySelector('.meta-row[data-custom-row-id$="better-bibtex-citation-key"] .meta-data') ||
        details.querySelector('.meta-label-citationKey')?.parentElement?.querySelector('.meta-data');
      if(!row || !details.editable || !regular(i) || p.getSelectedItems().length!==1){
        pinButton?.remove();pinButton=null;return;
      }
      if(pinButton?.parentNode!==row){
        pinButton?.remove();
        const button=pinButton=doc.createElementNS("http://www.w3.org/1999/xhtml","button");
        button.id="uie-cite-pin";
        button.type="button";
        button.style.cssText="appearance:none;flex:none;align-self:center;cursor:pointer;font:inherit;font-size:0.9em;padding:1px 5px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);border-radius:5px;margin-inline-start:4px";
        button.onmousedown=e=>{e.stopPropagation()};
        button.onclick=e=>{
          e.stopPropagation();e.preventDefault();
          const item=details.item;
          if(regular(item)&&String(item.id)===button.dataset.item && item.getField("citationKey"))
            setPin(item,!pinned(item));
        };
        row.append(button);
      }
      const on=pinned(i),label=on?t("Unpin","取消固定"):t("Pin","固定");
      pinButton.dataset.item=String(i.id);
      pinButton.disabled=!i.getField("citationKey");
      pinButton.title=pinButton.disabled?t("No citation key","当前没有引用键"):on?t("Unpin citation key","取消固定引用键"):t("Pin citation key","固定引用键");
      pinButton.setAttribute("aria-pressed",String(on));
      pinButton.style.color=on?"var(--accent-blue, AccentColor)":"inherit";
      pinButton.style.background=on?"color-mix(in srgb,currentColor 12%,transparent)":"transparent";
      if(pinButton.textContent!==label)pinButton.textContent=label;
    }
    s.refreshCitePin=paintPin;
    function paint() {
      paintPin();
      const row = details
        .querySelector(".meta-label-journalAbbreviation")
        ?.parentElement?.querySelector(".meta-data");
      if (
        !row ||
        !details.editable ||
        !valid(details.item) ||
        p.getSelectedItems().length !== 1
      ) {
        btn?.remove();
        btn = null;
        return;
      }
      if (btn?.parentNode === row) return;
      btn?.remove();
      btn = doc.createXULElement("toolbarbutton");
      btn.id = "uie-journal-match";
      btn.className = "zotero-clicky zotero-clicky-options show-on-hover";
      btn.setAttribute("data-l10n-id", "itembox-button-options");
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const i = details.item,
          anchor = e.currentTarget,
          title = i.getField("publicationTitle");
        try {
          const { found, list } = await lookup(
            title,
            i.libraryID,
            i.getField("journalAbbreviation"),
          );
          if (
            !active ||
            anchor !== btn ||
            details.item !== i ||
            title !== i.getField("publicationTitle")
          )
            return;
          popup?.remove();
          const box = doc.createXULElement("menupopup");
          popup = box;
          box.id = "uie-journal-popup";
          const add = (name, abbr) => {
            const entry = command(name, () =>
              run(async () => {
                if (
                  !active ||
                  details.item !== i ||
                  title !== i.getField("publicationTitle")
                )
                  return;
                const warning = await apply(i, abbr);
                if (warning) win.alert(warning);
              }),
            );
            entry.disabled = !abbr;
            box.append(entry);
          };
          add(
            t("Default", "默认") + " · " + (found || t("No match", "无匹配")),
            found,
          );
          const other = list.filter((r) => r.abbr !== found);
          if (other.length) box.append(doc.createXULElement("menuseparator"));
          other.forEach((r, n) =>
            add(
              m.letters(n + 1).toUpperCase() +
                " · " +
                r.abbr +
                " (" +
                r.count +
                ")",
              r.abbr,
            ),
          );
          (
            details.querySelector("#info-box > popupset") || doc.documentElement
          ).append(box);
          anchor.classList.add("show-without-hover");
          box.addEventListener(
            "popuphidden",
            () => {
              anchor.classList.remove("show-without-hover");
              box.remove();
            },
            { once: true },
          );
          box.openPopup(anchor, "after_start");
        } catch (err) {
          z.logError(err);
          win.alert(String(err));
        }
      });
      row.append(btn);
    }
    const observer = new win.MutationObserver(() => {
      if (!timer)
        timer = win.setTimeout(() => {
          timer = null;
          paint();
        }, 60);
    });
    observer.observe(details, { childList: true, subtree: true });
    paint();
    s.clean.push(() => {
      observer.disconnect();
      delete s.refreshCitePin;
      pinButton?.remove();
      win.clearTimeout(timer);
      btn?.remove();
      popup?.remove();
    });
  }
  ui.journal = {
    pinned,
    rows,
    dict,
    overrides,
    change,
    lookup,
    stats,
    apply,
    attach,
    start,
    stop,
    batch,
    apa,
    confirm: (w, msg) => w.confirm(msg),
  };
})();
