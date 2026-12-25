"use strict";
(() => {
  const z = Zotero,
    zh = /^zh/i.test(z.locale || ""),
    tr = (en, cn) => (zh ? cn : en);
  const windows = new Map(),
    defaults = {
      publication: true,
      groupCovers: true,
      autoAbbr: false,
      checkDOI: false,
      autoAPA: false,
      fields:
        "journalAbbreviation, publicationTitle, proceedingsTitle, conferenceName, university, publisher",
      creator: false,
      format: "${lastName}",
      slices: "0:2",
      join: ", ",
      pins: true,
      favorites: "[]",
      sort: "off",
      collapsed: false,
    };
  const legacy = {
    fields: "publicationColumn.fields",
    format: "creatorColumn.format",
    slices: "creatorColumn.slices",
    join: "creatorColumn.join",
    favorites: "collectionItem.favoriteKeys",
  };
  const modes = [
    ["off", "Default / manual", "默认或手动排序"],
    ["az", "Name (A–Z)", "名称升序"],
    ["za", "Name (Z–A)", "名称降序"],
    ["few", "Item count (low to high)", "条目数从少到多"],
    ["many", "Item count (high to low)", "条目数从多到少"],
  ];
  function get(k) {
    if (k === "keepView") return ["list","group","canvas"].includes(z.Prefs.get("uie.pinnedBoardView"));
    return z.Prefs.get("uie." + k) ?? defaults[k];
  }
  function set(k, v) {
    if (k === "keepView") {
      const state = windows.get(z.getMainWindow());
      z.Prefs.set("uie.pinnedBoardView", v ? state?.boardMode?.() || "list" : "");
      return;
    }
    z.Prefs.set("uie." + k, v);
    if (k === "sort") configSort();
    for (const s of windows.values()) {
      if (k === "groupCovers") s.refreshCovers?.();
      else if (k === "sort")
        s.sortButton?.setAttribute(
          "tooltiptext",
          tr("Collection sort", "分类排序") +
            " · " +
            tr(...modes.find((m) => m[0] === v).slice(1)),
        );
      else if (["pins", "favorites", "collapsed"].includes(k)) drawPins(s);
      else s.view?.tree?.invalidate?.();
    }
  }
  function creator(item) {
    const all = item.getCreators(),
      chosen = new Set();
    for (const segment of get("slices").split(",")) {
      const part = segment.trim();
      if (!/^(?:-?\d+|(?:-?\d+)?:(?:-?\d+)?)$/.test(part)) return "";
      if (part.includes(":")) {
        const [a, b] = part.split(":");
        for (const c of all.slice(a ? +a : 0, b ? +b : undefined))
          chosen.add(c);
      } else if (all.at(+part)) chosen.add(all.at(+part));
    }
    return [...chosen]
      .map((c) =>
        get("format")
          .replace(/\$\{(firstName|lastName|firstCreator)\}/g, (_, key) =>
            key === "firstCreator" ? item.firstCreator || "" : c[key] || "",
          )
          .trim(),
      )
      .filter(Boolean)
      .join(get("join"));
  }
  function publication(item) {
    for (const key of get("fields")
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean)) {
      try {
        const v = item.getField(key);
        if (typeof v === "string" && v.trim()) return v.trim();
      } catch {}
    }
    return "";
  }
  // Zotero rebuilds the flex layout on collection changes. Its resize handler
  // saves only the adjacent pair and subtracts padding from their border boxes.
  // Persist one consistent set of measured bases in the native view's prefs.
  function installColumnWidths(s) {
    const table = s.view.tree;
    const stop = table._handleResizerDragStop;
    if (typeof stop !== "function" || !table._getVisibleColumns ||
        !table.props?.storeColumnPrefs || !table.props.getColumnPrefs) return;
    function finish(...args) {
      const result = stop.apply(this, args);
      try {
        const header = s.doc.getElementById(table.props.id)
          ?.querySelector(".virtualized-table-header");
        if (!header || !header.clientWidth) return result;
        const prefs = { ...table.props.getColumnPrefs() };
        const measured = [];
        for (const col of table._getVisibleColumns()) {
          if (col.fixedWidth || col.staticWidth || col.disabled) continue;
          const cell = header.querySelector(".cell." + s.win.CSS.escape(col.dataKey));
          const width = cell?.getBoundingClientRect().width;
          if (!Number.isFinite(width) || width <= 0) return result;
          measured.push([col, width]);
        }
        if (!measured.some(([col]) => col.dataKey === "title")) return result;
        for (const [col, width] of measured) {
          col.width = width;
          prefs[col.dataKey] = { ...prefs[col.dataKey], width };
        }
        table.props.storeColumnPrefs(prefs);
      } catch (error) {
        z.logError(error);
      }
      return result;
    }
    table._handleResizerDragStop = finish;
    table.forceUpdate?.();
    s.clean.push(() => {
      if (table._handleResizerDragStop === finish) {
        table._handleResizerDragStop = stop;
        table.forceUpdate?.();
      }
    });
  }
  function installColumns(s) {
    const v = s.view,
      host = v._renderCtx?.renderCell ? v._renderCtx : v,
      method = host === v ? "_renderCell" : "renderCell";
    const old = host[method];
    if (typeof old !== "function") return;
    const picker = v.buildColumnPickerMenu;
    if (typeof picker === "function") {
      const extended = function (menu, ...args) {
        const result = picker.call(this, menu, ...args);
        menu.querySelector(".uie-configure")?.remove();
        const command = s.doc.createXULElement("menuitem");
        command.className = "uie-configure";
        command.setAttribute(
          "label",
          tr("Publication and Creator settings…", "出版物和作者列设置…"),
        );
        command.addEventListener("command", () => {
          const pane = z.PreferencePanes.pluginPanes.find(
            (p) => p.pluginID === "ui-enhancement@local.zotero",
          );
          if (pane) {
            const dialog = z.Utilities.Internal.openPreferences(pane.id);
            dialog?.document?.getElementById("uie-tab-columns")?.click();
          }
        });
        menu.append(command);
        return result;
      };
      v.buildColumnPickerMenu = extended;
      s.clean.push(() => {
        if (v.buildColumnPickerMenu === extended)
          v.buildColumnPickerMenu = picker;
      });
    }
    const wrapper = function (...args) {
      const cell = old.apply(this, args),
        key = args[2]?.dataKey;
      if (
        !cell ||
        !(
          (key === "publicationTitle" && get("publication")) ||
          (key === "firstCreator" && get("creator"))
        )
      )
        return cell;
      try {
        const item = v.getRow(args[0])?.ref;
        if (!item?.isRegularItem?.()) return cell;
        const txt =
          key === "publicationTitle" ? publication(item) : creator(item);
        if (txt) {
          const label = cell.querySelector(".cell-text") || cell;
          label.textContent = txt;
          label.title = txt;
        }
      } catch (e) {
        z.logError(e);
      }
      return cell;
    };
    host[method] = wrapper;
    s.clean.push(() => {
      if (host[method] === wrapper) host[method] = old;
      v.tree?.invalidate?.();
    });
    v.tree?.invalidate?.();
  }
  function favorites() {
    try {
      return JSON.parse(get("favorites")).filter((p) => p?.key && p.libraryID);
    } catch {
      return [];
    }
  }
  function pinKey(p) {
    return [p.libraryID, p.type === "search" ? "S" : "C", p.key].join(":");
  }
  function current(s) {
    const rows = s.tree.getSelectedRows?.() || [];
    if (rows.length !== 1) return;
    const r = rows[0];
    if (!r.isCollection?.() && !r.isSearch?.()) return;
    return {
      libraryID: r.ref.libraryID,
      key: r.ref.key,
      type: r.isSearch?.() ? "search" : "collection",
    };
  }
  function togglePin(p) {
    if (!p) return;
    const all = favorites(),
      next = all.filter((x) => pinKey(x) !== pinKey(p));
    if (next.length === all.length) next.push(p);
    set("favorites", JSON.stringify(next));
  }
  function html(doc, tag, text = "") {
    const el = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
    el.textContent = text;
    return el;
  }
  function drawPins(s) {
    const { doc, tree } = s;
    s.box?.remove();
    s.box = null;
    const before = doc.getElementById("zotero-collections-tree-container"),
      all = favorites();
    if (!before || !all.length || !get("pins")) return;
    const box = (s.box = html(doc, "div"));
    box.id = "uie-pinned";
    box.style.cssText =
      "padding:4px 8px;max-height:30vh;overflow:auto;border-bottom:1px solid var(--fill-quinary,#8884);flex:none";
    before.before(box);
    const button = (text, action, parent = box) => {
      const b = html(doc, "button", text);
      b.type = "button";
      b.style.cssText =
        "appearance:none;background:transparent;color:inherit;font:inherit;text-align:start;border:0;border-radius:5px;cursor:pointer;padding:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0";
      b.onmouseenter = () => (b.style.background = "var(--fill-quinary,#8883)");
      b.onmouseleave = () => (b.style.background = "transparent");
      b.onclick = action;
      parent.append(b);
      return b;
    };
    const collapsed = get("collapsed");
    button(
      (collapsed ? "▸ " : "▾ ") + tr("Pinned", "已置顶") + " · " + all.length,
      () => set("collapsed", !collapsed),
    ).style.fontWeight = "600";
    if (collapsed) return;
    all.forEach((p, i) => {
      let obj;
      try {
        obj = (
          p.type === "search" ? z.Searches : z.Collections
        ).getByLibraryAndKey(p.libraryID, p.key);
      } catch {}
      const row = html(doc, "div");
      row.style.cssText = "display:flex;align-items:center";
      box.append(row);
      const valid = obj && !obj.deleted;
      const b = button(
        (p.type === "search" ? "⌕ " : "★ ") +
          (valid ? obj.name : tr("Unavailable", "不可用")) +
          (valid && p.type !== "search"
            ? "  ·  " + obj.getChildItems(true, false).length
            : ""),
        () => tree.selectByID((p.type === "search" ? "S" : "C") + obj.id),
        row,
      );
      b.style.flex = "1";
      b.disabled = !valid;
      if (valid) {
        const path = [obj.name];
        let parent = obj.parentID;
        while (parent && path.length < 50) {
          const c = z.Collections.get(parent);
          if (!c) break;
          path.unshift(c.name);
          parent = c.parentID;
        }
        b.title = [z.Libraries.get(p.libraryID).name, ...path].join(" / ");
      }
      const shift = (d) => {
        [all[i], all[i + d]] = [all[i + d], all[i]];
        set("favorites", JSON.stringify(all));
      };
      if (i) button("↑", () => shift(-1), row).title = tr("Move up", "上移");
      if (i + 1 < all.length)
        button("↓", () => shift(1), row).title = tr("Move down", "下移");
      button("×", () => togglePin(p), row).title = tr("Unpin", "取消置顶");
    });
  }
  function installTree(s) {
    const { doc } = s,
      menu = doc.getElementById("zotero-collectionmenu");
    if (menu) {
      const pin = doc.createXULElement("menuitem");
      pin.id = "uie-pin";
      menu.append(pin);
      const show = () => {
        const p = current(s);
        pin.hidden = !get("pins") || !p;
        if (p)
          pin.setAttribute(
            "label",
            favorites().some((x) => pinKey(x) === pinKey(p))
              ? tr("Unpin from sidebar", "取消置顶")
              : tr("Pin to sidebar", "置顶到分类栏"),
          );
      };
      menu.addEventListener("popupshowing", show);
      pin.addEventListener("command", () => togglePin(current(s)));
      s.clean.push(() => {
        menu.removeEventListener("popupshowing", show);
        pin.remove();
      });
    }
    const toolbar = doc.getElementById("zotero-collections-toolbar");
    if (toolbar) {
      const btn = (s.sortButton = doc.createXULElement("toolbarbutton"));
      btn.id = "uie-sort";
      btn.setAttribute("label", "⇅");
      btn.setAttribute("tooltiptext", tr("Collection sort", "分类排序"));
      btn.style.cssText = "font-size:16px;min-width:26px;cursor:pointer";
      btn.setAttribute("type", "menu");
      const popup = doc.createXULElement("menupopup");
      btn.append(popup);
      for (const [mode, en, cn] of modes) {
        const item = doc.createXULElement("menuitem");
        item.setAttribute("label", tr(en, cn));
        item.setAttribute("type", "radio");
        item.setAttribute("name", "uie-order");
        item.addEventListener("command", () => set("sort", mode));
        popup.addEventListener("popupshowing", () =>
          item.setAttribute("checked", String(mode === get("sort"))),
        );
        popup.append(item);
      }
      toolbar.insertBefore(btn, toolbar.querySelector(":scope > spacer"));
      s.clean.push(() => btn.remove());
    }
    drawPins(s);
  }
  function attach(win) {
    if (!win?.document || windows.has(win)) return;
    const s = { win, doc: win.document, clean: [] };
    windows.set(win, s);
    let attempts = 0;
    function ready() {
      if (!windows.has(win)) return;
      const p = win.ZoteroPane;
      if (!p?.itemsView?.tree || !p?.collectionsView?.tree) {
        if (win.setTimeout && attempts++ < 120)
          s.timer = win.setTimeout(ready, 200);
        return;
      }
      s.view = p.itemsView;
      s.tree = p.collectionsView;
      installColumnWidths(s);
      installColumns(s);
      z.UIE.journal?.attach(s);
      installTree(s);
      z.UIE.board?.(s);
      const sorter = z.UIEnhancementSort?.controller.collectionTreeSorter;
      if (sorter?.started) sorter.registerWindow(win);
    }
    ready();
  }
  function detach(win) {
    const s = windows.get(win);
    if (!s) return;
    windows.delete(win);
    if (s.timer) win.clearTimeout(s.timer);
    if (s.changeTimer) win.clearTimeout(s.changeTimer);
    s.box?.remove();
    for (const fn of s.clean)
      try {
        fn();
      } catch (e) {
        z.logError(e);
      }
  }
  let observer, finishSort;
  function configSort() {
    finishSort?.();
  }
  function start(sync) {
    finishSort = sync;
    z.UIE.journal?.start();
    z.UIE.readerCover?.start();
    for (const [key, old] of Object.entries(legacy)) {
      const value = z.Prefs.get("zoterostyle." + old);
      if (z.Prefs.get("uie." + key) == null && typeof value === "string")
        z.Prefs.set("uie." + key, value);
    }
    for (const win of z.getMainWindows()) attach(win);
    observer = z.Notifier.registerObserver(
      {
        notify(_action, type) {
          for (const s of windows.values()) {
            if (!s.tree) continue;
            if (s.changeTimer) s.win.clearTimeout(s.changeTimer);
            s.changeTimer = s.win.setTimeout(() => {
              if (!windows.has(s.win)) return;
              drawPins(s);
              if (get("sort") !== "off") resort(s.tree);
            }, 160);
          }
        },
      },
      ["collection", "collection-item", "search"],
    );
  }
  function resort(tree) {
    const sorter = z.UIEnhancementSort?.controller.collectionTreeSorter;
    if (
      !sorter?.started ||
      !tree?.selection ||
      tree.getSelectedRows?.().length > 1
    )
      return;
    const id =
      tree.selection.focused >= 0
        ? tree.getRow(tree.selection.focused)?.id
        : null;
    sorter.applyAllOrders(tree);
    if (id) sorter.restoreSelection(tree, id);
  }
  function stop() {
    z.UIE.readerCover?.stop();
    z.UIE.journal?.stop();
    if (observer != null) z.Notifier.unregisterObserver(observer);
    for (const w of [...windows.keys()]) detach(w);
  }
  z.UIE = {
    tr,
    get,
    set,
    modes,
    creator,
    publication,
    start,
    stop,
    attach,
    detach,
    resort,
    togglePin,
    defaults,
    drawPins,
    windows,
  };
})();
