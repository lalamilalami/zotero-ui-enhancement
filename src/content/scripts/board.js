"use strict";
(() => {
  const z = Zotero,
    ui = z.UIE,
    { tr: t, boardModel: m } = ui;
  ui.board = (s) => {
    const { win: w, doc: d, tree } = s,
      p = w.ZoteroPane,
      host = d.getElementById("zotero-items-pane");
    if (!host) return;
    function el(parent, tag, cls = "", text = "") {
      const e = d.createElementNS("http://www.w3.org/1999/xhtml", tag);
      e.className = cls;
      e.textContent = text;
      parent.append(e);
      return e;
    }
    function btn(parent, text, run, title = text) {
      const e = el(parent, "button", "", text);
      e.title = title;
      e.onclick = run;
      return e;
    }
    const css = el(d.documentElement, "link");
    css.rel = "stylesheet";
    css.href = "chrome://dualtitle/content/board.css?v=157";
    const old = host.style.position;
    host.style.position = "relative";
    const nav = el(host.parentElement, "div", "uieBoard");
    host.before(nav);
    nav.id = "uie-views";
    const root = el(host, "div", "uieBoard");
    root.id = "uie-board";
    let dropMarker;
    let scope = "",
      collection,
      b,
      mode = "list",
      raw = "",
      drag,
      selection = new Set(),
      source = "",
      filter = "",
      dirty = false,
      editing = false,
      stopGesture,
      broken = false;
    const pref = () => "uie.board." + scope,
      read = () => z.Prefs.get(pref()) || "";
    const modes = [
      ["list", t("List", "列表")],
      ["group", t("Group", "分组")],
      ["canvas", t("Canvas", "画布")],
    ];
    const tabs = modes.map(([id, label]) => {
      const a = btn(nav, label, () => switchTo(id, true));
      a.removeAttribute("title");
      a.dataset.mode = id;
      return a;
    });
    // One preference for the view only. Board data stays scoped to the collection.
    const pinKey = "uie.pinnedBoardView";
    function pinnedView() {
      const saved = z.Prefs.get(pinKey);
      return modes.some(([id]) => id === saved) ? saved : "";
    }
    s.boardMode = () => mode;
    s.refreshCovers = () => { if (mode === "group") dirty = true; };
    const count = el(nav, "small", "space");
    count.style.textAlign = "end";
    const bar = el(root, "div", "row"),
      notice = el(root, "div", "error"),
      area = el(root, "div", "area");
    const covers = ui.groupCovers(s, area);
    let selectedEdge = null,
      zoomTimer;
    area.tabIndex = -1;
    function deselectEdge() {
      selectedEdge = null;
      area
        .querySelectorAll(".edgeSelected")
        .forEach((n) => n.classList.remove("edgeSelected"));
    }
    area.addEventListener(
      "mousedown",
      (e) => {
        if (!e.target.closest(".edgeHit,.edgeCaption,.arrowEnd"))
          deselectEdge();
      },
      true,
    );
    function edgeKeys(e) {
      if (
        mode !== "canvas" ||
        !selectedEdge ||
        editing ||
        stopGesture ||
        d.activeElement !== area ||
        e.target !== area
      )
        return;
      if (!["Backspace", "Delete", "Escape"].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const i = b.links.indexOf(selectedEdge);
      deselectEdge();
      if (i >= 0 && e.key !== "Escape") {
        b.links.splice(i, 1);
        commit();
      }
    }
    w.addEventListener("keydown", edgeKeys, true);
    function flushZoom() {
      if (zoomTimer) {
        w.clearTimeout(zoomTimer);
        zoomTimer = null;
        commit(false);
      }
    }
    function scaleCanvas(e) {
      if (mode !== "canvas" || editing || stopGesture || drag) return;
      const wheel = e.type === "wheel";
      if (wheel && !e.ctrlKey && !e.metaKey && e.target.closest(".topic"))
        return;
      const delta = wheel
        ? -e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 200 : 1)
        : e.delta;
      if (!Number.isFinite(delta) || !delta) return;
      e.preventDefault();
      e.stopPropagation();
      const r = area.getBoundingClientRect(),
        prev = b.zoom;
      const center = [e.clientX - r.left, e.clientY - r.top];
      b.zoom = Math.min(
        2,
        Math.max(
          0.25,
          prev *
            Math.exp(delta * (wheel ? (e.ctrlKey ? 0.009 : 0.0025) : 0.01)),
        ),
      );
      b.pan = b.pan.map(
        (v, i) => center[i] + ((v - center[i]) * b.zoom) / prev,
      );
      area.querySelector(".world").style.transform =
        "translate(" +
        b.pan[0] +
        "px," +
        b.pan[1] +
        "px) scale(" +
        b.zoom +
        ")";
      bar.querySelector(".zoomValue").textContent =
        Math.round(b.zoom * 100) + "%";
      w.clearTimeout(zoomTimer);
      zoomTimer = w.setTimeout(flushZoom, 160);
    }
    for (const event of [
      "wheel",
      "MozMagnifyGestureStart",
      "MozMagnifyGestureUpdate",
    ])
      area.addEventListener(event, scaleCanvas, {
        capture: true,
        passive: false,
      });
    function clear() {
      removeMarker();
      deselectEdge();
      selection.clear();
      source = "";
      drag = null;
    }
    function load() {
      raw = read();
      broken = false;
      notice.textContent = "";
      try {
        b = raw ? m.parse(raw, scope) : m.blank(scope);
      } catch (e) {
        broken = true;
        b = m.blank(scope);
        notice.textContent = String(e);
      }
    }
    function commit(redraw = true) {
      try {
        if (
          broken ||
          !scope ||
          current()?.id !== collection.id ||
          read() !== raw
        )
          throw Error(
            t(
              "Board changed. Reopen this view.",
              "分类或布局已变化，请重新打开视图。",
            ),
          );
        const text = JSON.stringify(b);
        m.parse(text, scope);
        if (text.length > 240000)
          throw Error(t("Board too large", "布局数据过大"));
        z.Prefs.set(pref(), text);
        raw = text;
        notice.textContent = "";
      } catch (e) {
        load();
        notice.textContent = String(e);
        draw();
        return false;
      }
      if (redraw) draw();
      return true;
    }
    function current() {
      try {
        return (
          (tree.getSelectedRows().length === 1 &&
            tree.getSelectedCollection()) ||
          null
        );
      } catch {
        return null;
      }
    }
    function check() {
      const c = current(),
        id = c ? c.libraryID + "." + c.key : "";
      if (id === scope) return;
      if (zoomTimer) {
        w.clearTimeout(zoomTimer);
        zoomTimer = null;
      }
      scope = id;
      collection = c;
      nav.hidden = !c;
      filter = "";
      const saved = pinnedView();
      // Library roots, searches and multi-selection always use the native list.
      switchTo(c && saved ? saved : "list");
    }
    // Keep the virtual list mounted and measured, but exclude its whole
    // stacking context (including the focused row) from inactive views.
    let parked = null;
    function showList(visible) {
      const list = d.getElementById("zotero-items-tree");
      if (parked && (visible || parked.list !== list)) {
        parked.list.removeAttribute("data-uie-parked");
        if (!parked.wasInert) parked.list.removeAttribute("inert");
        parked = null;
      }
      if (!visible && !parked && list && host.contains(list)) {
        parked = { list, wasInert: list.hasAttribute("inert") };
        list.setAttribute("data-uie-parked", "");
        list.setAttribute("inert", "");
      }
    }
    function switchTo(id, userAction = false) {
      flushZoom();
      stopGesture?.();
      const field = area.querySelector(".edgeEdit");
      if (field) {
        field.onblur = null;
        field.remove();
      }
      root.querySelector(".editor")?.remove();
      root.querySelector(".actions")?.remove();
      editing = false;
      if (userAction && scope && pinnedView()) z.Prefs.set(pinKey, id);
      covers.reset();
      mode = id;
      clear();
      root.hidden = id === "list";
      showList(root.hidden);
      if (userAction) {
        if (root.hidden) p.itemsView?.tree?.focus?.();
        else
          tabs
            .find((a) => a.dataset.mode === id)
            ?.focus({ preventScroll: true });
      }
      count.textContent = "";
      tabs.forEach((a) =>
        a.setAttribute("aria-pressed", String(a.dataset.mode === id)),
      );
      if (!root.hidden) {
        load();
        area.replaceChildren();
        draw();
        area.scrollTop = 0;
        area.scrollLeft = 0;
      } else {
        area.replaceChildren();
        bar.replaceChildren();
      }
    }
    nav.hidden = true;
    root.hidden = true;
    check();
    function paper(i) {
      const bf = z.zoterobridgeflow,
        cols = bf?.visualNotes?.statusRatingColumns,
        extra = i.getField("extra") || "",
        tags = i.getTags().map((a) => a.tag);
      let note = "",
        rating = "",
        status = "";
      try {
        note = bf?.workspace?.store?.getItemRemark?.(i.id) || "";
        rating = cols?.getRatingDisplay?.(i) || "";
        status = cols?.getStatusDisplay?.(i) || "";
      } catch {}
      note =
        note ||
        extra.match(/^BridgeFlow-Remark:\s*(.+)$/im)?.[1] ||
        extra.match(/^Remark:\s*(.+)$/im)?.[1] ||
        "";
      const journal = ui.publication(i) || i.getField("publicationTitle") || "";
      return {
        i,
        key: i.key,
        title: i.getField("title") || i.getDisplayTitle(),
        note,
        journal,
        full: i.getField("publicationTitle") || "",
        tags,
        rating:
          Number(rating) ||
          Number(extra.match(/^(?:Rate|Rating):\s*([1-5])/im)?.[1]) ||
          0,
        status: String(
          status ||
            tags.find((a) => /^\/(unread|reading|done)$/i.test(a)) ||
            "",
        ).replace(/^\//, ""),
        by: [
          i.firstCreator || i.getField("firstCreator"),
          i.getField("year"),
          journal,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }
    function input(parent, value, hint, tag = "input") {
      const e = el(parent, tag);
      e.value = value;
      e.placeholder = hint;
      e.setAttribute("aria-label", hint);
      return e;
    }
    function pick(parent, opts, val) {
      const e = el(parent, "select");
      for (const [k, n] of opts) el(e, "option", "", n).value = k;
      e.value = val;
      return e;
    }
    function editor(title) {
      editing = true;
      const box = el(root, "div", "editor");
      el(box, "strong", "", title);
      const close = () => {
        box.remove();
        editing = false;
        draw();
      };
      const end = (fn, label = t("Save", "保存")) => {
        const row = el(box, "div", "row");
        btn(row, label, () => {
          try {
            if (fn() !== false) close();
          } catch (e) {
            err.textContent = String(e);
          }
        });
        btn(row, t("Cancel", "取消"), close);
        const err = el(box, "div", "error");
        box.onkeydown = (e) => {
          if (e.key === "Escape") close();
        };
        return row;
      };
      return { box, close, end };
    }
    function edit(g) {
      const { box, close, end } = editor(
        g ? t("Edit topic", "编辑主题") : t("New topic", "新建主题"),
      );
      const name = input(box, g?.name || "", t("Topic name", "主题名称"));
      name.maxLength = 100;
      const summary = input(
        box,
        g?.summary || "",
        t("Summary or research question", "主题总结或研究问题"),
        "textarea",
      );
      const colors = el(box, "div", "row");
      el(colors, "span", "", t("Color", "颜色"));
      const color = input(
        colors,
        g?.color ||
          ["#448cee", "#2eaa86", "#e09544", "#a481db", "#da708a"][
            b.groups.length % 5
          ],
        t("Color", "颜色"),
      );
      color.type = "color";
      color.style.cssText = "appearance:auto;width:55px;height:30px";
      const field = pick(
        box,
        m.fields.map((f, j) => [
          f,
          t(
            [
              "Manual",
              "Title contains",
              "Publication contains",
              "Brief note contains",
              "Tag equals",
              "Rating ≥",
              "Status equals",
            ][j],
            [
              "手动分组",
              "标题包含",
              "期刊包含",
              "简记包含",
              "标签等于",
              "评分 ≥",
              "阅读状态等于",
            ][j],
          ),
        ]),
        g?.field || "",
      );
      field.disabled = !!g && !g.field && !!g.keys.length;
      const value = input(box, g?.value || "", t("Match value", "匹配值"));
      field.onchange = () => {
        value.hidden = !field.value;
        value.placeholder =
          field.value === "rating"
            ? "1–5"
            : field.value === "status"
              ? "unread / reading / done"
              : t("Match value", "匹配值");
      };
      field.onchange();
      const row = end(() => {
        if (
          !name.value.trim() ||
          (field.value && !value.value.trim()) ||
          (field.value === "rating" && !/^[1-5]$/.test(value.value.trim()))
        )
          throw Error(t("Check name and rule value", "请检查名称及规则值"));
        const n = b.groups.length + 1,
          cols = Math.max(2, Math.floor(area.clientWidth / 350));
        const item = g || {
          id: "g" + Date.now(),
          keys: [],
          closed: false,
          x: 16 + (n % cols) * 350,
          y: 16 + Math.floor(n / cols) * 320,
          w: 288,
          h: 254,
        };
        if (!g) {
          const occupied = [
            b.inbox || { x: 16, y: 16, w: 288, h: 254 },
            ...b.groups,
          ];
          while (
            occupied.some(
              (a) => Math.abs(a.x - item.x) < 1 && Math.abs(a.y - item.y) < 1,
            )
          )
            item.y += 320;
          b.groups.push(item);
        }
        Object.assign(item, {
          name: name.value.trim(),
          summary: summary.value,
          color: color.value,
          field: field.value,
          value: value.value.trim(),
        });
        if (mode === "canvas" && !g) {
          b.pan = [16 - item.x * b.zoom, 16 - item.y * b.zoom];
        }
        clear();
        commit();
      });
      if (g)
        btn(row, t("Delete topic", "删除主题"), () => {
          if (
            w.confirm(
              t(
                "Remove topic and links? Papers are kept.",
                "删除主题和相关连线？文献会保留。",
              ),
            )
          ) {
            m.remove(b, g.id);
            clear();
            commit();
            close();
          }
        });
      name.focus();
    }
    function links(link) {
      const { box, end, close } = editor(t("Topic connections", "主题连线")),
        opts = b.groups.map((g) => [g.id, g.name]);
      const a = pick(box, opts, link?.from || opts[0][0]),
        label = input(box, link?.label || "", t("Relationship", "关系说明")),
        to = pick(box, opts, link?.to || opts[1][0]);
      const row = end(() => {
        if (a.value === to.value)
          throw Error(t("Choose two topics", "请选择不同主题"));
        const l = link || {};
        if (l.from !== a.value || l.to !== to.value) {
          delete l.fromSide;
          delete l.toSide;
        }
        Object.assign(l, { from: a.value, to: to.value, label: label.value });
        if (!link) b.links.push(l);
        commit();
      });
      if (link)
        btn(row, t("Remove link", "删除连线"), () => {
          b.links.splice(b.links.indexOf(link), 1);
          commit();
          close();
        });
      else
        for (const l of b.links) {
          const name = (id) => b.groups.find((g) => g.id === id).name;
          btn(box, name(l.from) + " → " + name(l.to) + " · " + l.label, () => {
            close();
            links(l);
          });
        }
    }
    function exchange() {
      const { box, end } = editor(
        t(
          "Board JSON · Copy to export or paste to import",
          "布局 JSON · 复制导出，粘贴导入",
        ),
      );
      const x = input(box, JSON.stringify(b, null, 2), "JSON", "textarea");
      x.style.height = "55%";
      end(
        () => {
          const next = m.parse(x.value, scope);
          if (!w.confirm(t("Replace the current layout?", "替换当前布局？")))
            return false;
          b = next;
          clear();
          commit();
        },
        t("Import", "导入"),
      );
      x.focus();
      x.select();
    }
    function act(dst, copy, before) {
      if (m.move(b, [...selection], source, dst, copy, before)) {
        clear();
        commit();
      }
    }
    function boardPapers() {
      return collection
        .getChildItems()
        .filter((i) => i.isRegularItem() && !i.deleted)
        .map(paper);
    }
    function syncList() {
      const controller = z.UIEnhancementSort?.controller;
      const target = collection,
        version = raw;
      const prefKey = "extensions.zotero.dualtitle.enableManualSorting";
      const enabled = () => !!z.Prefs.get(prefKey, true);
      const snapshot = () => {
        if (
          !controller ||
          broken ||
          current()?.id !== target.id ||
          collection !== target ||
          raw !== version ||
          read() !== version ||
          controller.collectionID(p.itemsView) !== target.id
        )
          throw Error(
            t(
              "Collection changed. Reopen Group.",
              "分类或分组已变化，请重新打开分组视图。",
            ),
          );
        if (
          filter.trim() ||
          !controller.canReorder({ win: w, tree: p.itemsView })
        )
          throw Error(
            t(
              "Use an editable collection. Clear searches and filters and turn off recursive collections.",
              "请使用可编辑的分类，清空搜索和筛选，并关闭递归显示子分类。",
            ),
          );
        const papers = boardPapers();
        if (!b.groups.length || !papers.length)
          throw Error(
            t("Add a topic and papers first.", "请先添加主题和文献。"),
          );
        return m.listOrder(b, papers);
      };
      const { box, close } = editor(
        t("Sync Group to List", "将分组顺序同步到列表"),
      );
      let ids;
      try {
        ids = snapshot();
      } catch (e) {
        el(box, "div", "error", e.message);
        btn(box, t("Close", "关闭"), close).focus();
        return;
      }
      el(
        box,
        "strong",
        "",
        target.name + " · " + ids.length + t(" papers", " 篇文献"),
      );
      el(
        box,
        "div",
        "",
        t(
          "Replace this collection’s manual List order, top to bottom, including collapsed and smart topics. The first occurrence wins. Unclassified papers come last. Notes and attachments keep their positions.",
          "将按分组从上到下覆盖当前分类的手动顺序，包括折叠组和智能组。重复文献按首次出现的位置排列，未分组文献排在最后。笔记和附件保留原位置。",
        ),
      );
      const enable = !enabled();
      if (enable)
        el(
          box,
          "div",
          "",
          t(
            "This will also enable manual sorting for collections and items in Settings.",
            "本次操作还会在设置中开启分类和条目的手动排序。",
          ),
        );
      const row = el(box, "div", "row"),
        err = el(box, "div", "error");
      const changed = t(
        "Items or order changed. Close and retry.",
        "条目或顺序已变化，请关闭后重试。",
      );
      const confirm = btn(
        row,
        enable ? t("Enable & sync", "开启并同步") : t("Sync now", "确认同步"),
        async () => {
          confirm.disabled = cancel.disabled = true;
          let saved = false;
          try {
            const previous = await controller.store.load(target.id);
            const verify = () => {
              if (
                !box.isConnected ||
                (!enable && !enabled()) ||
                JSON.stringify(snapshot()) !== JSON.stringify(ids)
              )
                throw Error(changed);
            };
            verify();
            const next = m.mergeListOrder(previous, ids);
            if (!next) throw Error(changed);
            await controller.store.save(target.id, next, async (actual) => {
              verify();
              if (
                actual.length !== previous.length ||
                actual.some((id, i) => id !== previous[i])
              )
                throw Error(changed);
            });
            saved = true;
            if (enable && !enabled()) z.Prefs.set(prefKey, true, true);
            for (const [win, patch] of controller.patches) {
              if (controller.collectionID(patch.tree) === target.id)
                await controller.restoreManualOrder(win);
            }
            if (box.isConnected && current()?.id === target.id) {
              close();
              switchTo("list", true);
            }
          } catch (e) {
            err.textContent = saved
              ? t(
                  "Saved. Reopen the collection to refresh List.",
                  "已保存，请重新进入分类刷新列表。",
                )
              : e.message;
            cancel.disabled = false;
            confirm.disabled = saved;
          }
        },
      );
      const cancel = btn(row, t("Cancel", "取消"), close);
      box.onkeydown = (e) => {
        if (e.key === "Escape" && !cancel.disabled) close();
      };
      cancel.focus();
    }
    function toolbar() {
      bar.replaceChildren();
      btn(bar, t("+ Topic", "＋ 主题"), () => edit());
      if (mode === "group")
        btn(bar, t("Sync to List", "同步到 List"), syncList).id =
          "uie-sync-list";
      if (mode === "canvas") {
        const zoom = (n) => {
          const prev = b.zoom;
          b.zoom = Math.min(2, Math.max(0.25, prev + n));
          b.pan = b.pan.map((v, i) => {
            const center = (i ? area.clientHeight : area.clientWidth) / 2;
            return center + ((v - center) * b.zoom) / prev;
          });
          commit();
        };
        btn(bar, "−", () => zoom(-0.125));
        btn(
          bar,
          Math.round(b.zoom * 100) + "%",
          () => {
            b.zoom = 1;
            b.pan = [0, 0];
            commit();
          },
          t("Reset view", "重置视图"),
        ).className = "zoomValue";
        btn(bar, "＋", () => zoom(0.125));
        btn(bar, t("Fit", "全览"), () => {
          const all = [
            b.inbox || { x: 16, y: 16, w: 288, h: 254 },
            ...b.groups,
          ];
          const x = Math.min(...all.map((g) => g.x)),
            y = Math.min(...all.map((g) => g.y)),
            width = Math.max(...all.map((g) => g.x + g.w)) - x,
            height = Math.max(...all.map((g) => g.y + g.h)) - y;
          b.zoom = Math.max(
            0.25,
            Math.min(
              1,
              (area.clientWidth - 24) / width,
              (area.clientHeight - 24) / height,
            ),
          );
          b.pan = [12 - x * b.zoom, 12 - y * b.zoom];
          commit();
        });
        if (b.groups.length > 1) btn(bar, t("↗ Link", "↗ 连线"), () => links());
      }
      btn(
        bar,
        "JSON",
        exchange,
        t("Export or import layout", "导出或导入布局"),
      );
      const search = input(bar, filter, t("Find papers", "搜索文献"));
      search.className = "space";
      search.style.minWidth = "72px";
      search.type = "search";
      search.oninput = () => {
        filter = search.value;
        clear();
        draw(true);
      };
      actions();
    }
    function actions() {
      root.querySelector(".actions")?.remove();
      if (!selection.size) return;
      const row = el(root, "div", "actions row");
      el(row, "span", "", String(selection.size));
      const opts = b.groups
        .filter((g) => !g.field && g.id !== source)
        .map((g) => [g.id, g.name]);
      if (opts.length) {
        const to = pick(row, opts, opts[0][0]);
        to.style.maxWidth = "145px";
        const rule = b.groups.find((g) => g.id === source)?.field;
        if (!rule) btn(row, t("Move", "移动"), () => act(to.value, false));
        btn(row, t("Also add", "同时加入"), () => act(to.value, true));
      }
      if (source && !b.groups.find((g) => g.id === source)?.field)
        btn(row, t("Remove here", "移出本组"), () => act("", false));
      btn(row, "×", () => {
        clear();
        highlight();
      });
    }
    function highlight() {
      for (const e of area.querySelectorAll(".paper"))
        e.setAttribute(
          "aria-pressed",
          String(e.dataset.group === source && selection.has(e.dataset.key)),
        );
      actions();
    }
    function gesture(e, fn, tap) {
      if (e.button !== 0 || e.target.closest("button,input,select")) return;
      e.preventDefault();
      e.stopPropagation();
      let moved = false;
      const move = (v) => {
        const dx = v.clientX - e.clientX,
          dy = v.clientY - e.clientY;
        if (!moved && Math.hypot(dx, dy) < 3) return;
        moved = true;
        fn(dx, dy);
      };
      function stop() {
        w.removeEventListener("mousemove", move, true);
        w.removeEventListener("mouseup", up, true);
        w.removeEventListener("blur", up);
        stopGesture = null;
      }
      function up(event) {
        stop();
        if (moved) commit();
        else if (event.type === "mouseup") tap?.();
      }
      stopGesture = stop;
      w.addEventListener("mousemove", move, true);
      w.addEventListener("mouseup", up, true);
      w.addEventListener("blur", up);
    }
    function draw(keep = false) {
      if (root.hidden || !collection) return;
      selectedEdge = null;
      dirty = false;
      covers.reset();
      const showCovers = mode === "group" && ui.get("groupCovers");
      const canvas = mode === "canvas",
        scroll = area.scrollTop,
        offsets = new Map(
          [...area.querySelectorAll(".topic")].map((a) => [
            a.dataset.id,
            a.lastChild?.scrollTop || a.querySelector(".cards")?.scrollTop || 0,
          ]),
        );
      if (!keep) toolbar();
      else actions();
      area.replaceChildren();
      area.className = "area" + (canvas ? " canvas" : "");
      const papers = boardPapers();
      count.textContent = papers.length + t(" papers", " 篇");
      const sets = m.contents(b, papers),
        world = canvas ? el(area, "div", "world") : area;
      const apply = () =>
        (world.style.transform =
          "translate(" +
          b.pan[0] +
          "px," +
          b.pan[1] +
          "px) scale(" +
          b.zoom +
          ")");
      area.onmousedown = null;
      if (canvas) {
        apply();
        area.onmousedown = (e) => {
          if (e.target !== area) return;
          const [x, y] = b.pan;
          gesture(e, (dx, dy) => {
            b.pan = [x + dx, y + dy];
            apply();
          });
        };
      }
      const inbox = {
        id: "",
        name: t("Unclassified", "未分组"),
        color: "#89919e",
        x: 16,
        y: 16,
        w: 288,
        h: 254,
        ...b.inbox,
      };
      const nodes = new Map();
      const sides = {
        left: [-1, 0],
        right: [1, 0],
        top: [0, -1],
        bottom: [0, 1],
      };
      const svg = (parent, tag, attrs) => {
        const e = d.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        parent.append(e);
        return e;
      };
      function point(node, side) {
        const [nx, ny] = sides[side];
        return [
          node.offsetLeft + (node.offsetWidth * (1 + nx)) / 2,
          node.offsetTop + (node.offsetHeight * (1 + ny)) / 2,
          nx,
          ny,
        ];
      }
      function curve(layer, start, end) {
        const [x, y, nx, ny] = start,
          [u, v, mx, my] = end;
        const len = Math.max(
          22,
          Math.min(170, Math.hypot(u - x, v - y) * 0.42),
        );
        const a = x + nx * len,
          c = y + ny * len,
          r = u + mx * len,
          h = v + my * len;
        const path =
          "M " +
          x +
          " " +
          y +
          " C " +
          a +
          " " +
          c +
          " " +
          r +
          " " +
          h +
          " " +
          u +
          " " +
          v;
        svg(layer, "path", {
          d: path,
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 2,
        });
        svg(layer, "path", {
          d: "M0 0 L-11 -5 L-11 5 Z",
          fill: "currentColor",
          transform:
            "translate(" +
            u +
            " " +
            v +
            ") rotate(" +
            (Math.atan2(-my, -mx) * 180) / Math.PI +
            ")",
        });
        return {
          path,
          x: (x + 3 * a + 3 * r + u) / 8,
          y: (y + 3 * c + 3 * h + v) / 8,
        };
      }
      function editCaption(link, x, y) {
        if (editing || stopGesture) return;
        editing = true;
        deselectEdge();
        const field = input(
          area,
          link.label,
          t("Relationship tag", "关系标签"),
        );
        field.className = "edgeEdit";
        const width = Math.min(area.clientWidth - 16, 204);
        Object.assign(field.style, {
          width: width + "px",
          left:
            Math.max(
              8,
              Math.min(
                area.clientWidth - width - 8,
                x * b.zoom + b.pan[0] - width / 2,
              ),
            ) + "px",
          top:
            Math.max(
              6,
              Math.min(area.clientHeight - 40, y * b.zoom + b.pan[1] - 16),
            ) + "px",
        });
        const finish = () => {
          if (!field.isConnected || !area.contains(field)) return;
          field.onblur = null;
          field.remove();
          editing = false;
          link.label = field.value.trim();
          if (commit(false)) wires();
        };
        field.onkeydown = (e) => {
          e.stopPropagation();
          if (!e.isComposing && ["Enter", "Escape"].includes(e.key)) {
            e.preventDefault();
            finish();
          }
        };
        field.onblur = finish;
        field.onmousedown = (e) => e.stopPropagation();
        field.focus();
        field.select();
      }
      function wires(newLink) {
        if (!canvas) return;
        world
          .querySelectorAll(".wire,.edgeCaption,.arrowEnd")
          .forEach((e) => e.remove());
        if (!b.links.length) return;
        const layer = svg(world, "svg", { class: "wire" });
        world.prepend(layer);
        for (const l of b.links) {
          const src = nodes.get(l.from),
            dest = nodes.get(l.to);
          const dx =
            dest.offsetLeft +
            dest.offsetWidth / 2 -
            src.offsetLeft -
            src.offsetWidth / 2;
          const dy =
            dest.offsetTop +
            dest.offsetHeight / 2 -
            src.offsetTop -
            src.offsetHeight / 2;
          const horizontal = Math.abs(dx) >= Math.abs(dy);
          const from =
            l.fromSide ||
            (horizontal
              ? dx >= 0
                ? "right"
                : "left"
              : dy >= 0
                ? "bottom"
                : "top");
          const to =
            l.toSide ||
            (horizontal
              ? dx >= 0
                ? "left"
                : "right"
              : dy >= 0
                ? "top"
                : "bottom");
          const start = point(src, from),
            end = point(dest, to);
          const { path, x, y } = curve(layer, start, end);
          const short =
            Math.hypot(start[0] - end[0], start[1] - end[1]) <
            Math.min(210, 30 + Array.from(l.label).length * 11) + 34;
          const horizontalGap =
            Math.abs(end[0] - start[0]) >= Math.abs(end[1] - start[1]);
          const labelX =
            x +
            (short && !horizontalGap
              ? Math.min(105, 15 + Array.from(l.label).length * 6) + 8
              : 0);
          const labelY = y - (short && horizontalGap ? 25 : 0);
          const hit = svg(layer, "path", {
            class: "edgeHit",
            d: path,
            fill: "none",
            stroke: "transparent",
            "stroke-width": 16,
          });
          const rename = () => editCaption(l, x, y);
          function selectLine(e) {
            e.preventDefault();
            e.stopPropagation();
            if (editing || stopGesture) return;
            deselectEdge();
            selectedEdge = l;
            hit.classList.add("edgeSelected");
            label.classList.add("edgeSelected");
            arrow.classList.add("edgeSelected");
            area.focus({ preventScroll: true });
          }
          hit.onclick = selectLine;
          hit.ondblclick = rename;
          hit.oncontextmenu = (e) => {
            e.preventDefault();
            links(l);
          };
          const label = btn(
            world,
            l.label || "＋",
            rename,
            l.label || t("Add relationship tag", "添加关系标签"),
          );
          label.className = "edgeCaption";
          label.style.setProperty(
            "min-width",
            Math.min(210, Math.max(30, 22 + Array.from(l.label).length * 11)) +
              "px",
            "important",
          );
          label.style.left = labelX + "px";
          label.style.top = labelY + "px";
          label.oncontextmenu = hit.oncontextmenu;
          label.onclick = selectLine;
          label.ondblclick = rename;
          const arrow = el(world, "span", "arrowEnd");
          arrow.style.left = end[0] + end[2] * 7 + "px";
          arrow.style.top = end[1] + end[3] * 7 + "px";
          arrow.title = t("Drag the arrow to reconnect", "拖动箭头重新连接");
          arrow.onmousedown = (e) => {
            selectLine(e);
            connect(e, src, from, l);
          };
          arrow.ondblclick = rename;
          const hover = (on) => {
            for (const n of [label, arrow, hit])
              n.classList.toggle("edgeHover", on);
          };
          for (const n of [label, arrow, hit]) {
            n.onmouseenter = () => hover(true);
            n.onmouseleave = () => hover(false);
          }
          if (!l.label) {
            label.classList.add("emptyTag");
            label.onclick = rename;
          }
          if (l === newLink) rename();
        }
      }
      function connect(e, src, fromSide, reconnect = null) {
        if (e.button !== 0 || stopGesture) return;
        e.preventDefault();
        e.stopPropagation();
        area.querySelector(".edgeEdit")?.blur();
        let moved = false;
        const start = point(src, fromSide);
        const layer = svg(world, "svg", { class: "wire draft" });
        let target, side;
        function move(v) {
          if (
            reconnect &&
            !moved &&
            Math.hypot(v.clientX - e.clientX, v.clientY - e.clientY) < 3
          )
            return;
          moved = true;
          const rect = area.getBoundingClientRect();
          const x = (v.clientX - rect.left - b.pan[0]) / b.zoom,
            y = (v.clientY - rect.top - b.pan[1]) / b.zoom;
          target?.classList.remove("edgeTarget");
          target = null;
          let min = Infinity;
          for (const [id, node] of nodes) {
            if (!id || node === src) continue;
            const r = node.getBoundingClientRect();
            if (
              v.clientX < r.left - 8 ||
              v.clientX > r.right + 8 ||
              v.clientY < r.top - 8 ||
              v.clientY > r.bottom + 8
            )
              continue;
            for (const s of Object.keys(sides)) {
              const [a, c] = point(node, s),
                distance = Math.hypot(x - a, y - c);
              if (distance < min) {
                target = node;
                side = s;
                min = distance;
              }
            }
          }
          target?.classList.add("edgeTarget");
          const dist = Math.hypot(x - start[0], y - start[1]) || 1;
          layer.replaceChildren();
          curve(
            layer,
            start,
            target
              ? point(target, side)
              : [x, y, (start[0] - x) / dist, (start[1] - y) / dist],
          );
        }
        function cancel() {
          for (const [type, fn] of events)
            w.removeEventListener(type, fn, true);
          target?.classList.remove("edgeTarget");
          layer.remove();
          stopGesture = null;
          area.classList.remove("connecting");
        }
        function up(v) {
          move(v);
          cancel();
          if (!target || current()?.id !== collection.id) return;
          const link = {
            from: src.dataset.id,
            to: target.dataset.id,
            fromSide,
            toSide: side,
            label: "",
          };
          const existing = b.links.find(
            (l) =>
              l.from === link.from &&
              l.to === link.to &&
              l.fromSide === fromSide &&
              l.toSide === side,
          );
          if (reconnect) {
            if (existing && existing !== reconnect) return;
            Object.assign(reconnect, { fromSide, to: link.to, toSide: side });
            deselectEdge();
            if (commit(false)) wires();
            return;
          }
          if (existing) {
            wires(existing);
            return;
          }
          b.links.push(link);
          if (commit(false)) wires(link);
        }
        function key(v) {
          if (v.key === "Escape") {
            v.preventDefault();
            v.stopPropagation();
            cancel();
          }
        }
        const events = [
          ["mousemove", move],
          ["mouseup", up],
          ["keydown", key],
          [
            "blur",
            (v) => {
              if (v.target === w) cancel();
            },
          ],
        ];
        for (const [type, fn] of events) w.addEventListener(type, fn, true);
        stopGesture = cancel;
        area.classList.add("connecting");
        move(e);
      }
      for (const g of canvas ? [inbox, ...b.groups] : [...b.groups, inbox]) {
        const rows = sets
          .get(g.id)
          .filter((a) =>
            [a.title, a.by, a.note, a.full]
              .join(" ")
              .toLowerCase()
              .includes(filter.toLowerCase()),
          );
        const section = el(world, "div", "topic");
        nodes.set(g.id, section);
        section.dataset.id = g.id;
        section.style.setProperty("--tone", g.color);
        const head = el(section, "div", "head row");
        const store = () => {
          if (!g.id)
            b.inbox = { x: g.x, y: g.y, w: g.w, h: g.h, closed: !!g.closed };
        };
        btn(
          head,
          g.closed ? "▸" : "▾",
          () => {
            g.closed = !g.closed;
            store();
            commit();
          },
          t("Collapse / expand", "折叠或展开"),
        );
        const title = el(
          head,
          "span",
          "space",
          (g.field ? "⚡ " : "") + g.name,
        );
        title.title = g.name;
        function renameTopic() {
          if (!g.id || editing || !title.isConnected) return;
          editing = true;
          const field = input(head, g.name, t("Topic name", "主题名称"));
          field.className = "space renameTopic";
          field.maxLength = 100;
          title.before(field);
          title.hidden = true;
          function finish(save) {
            if (!field.isConnected) return;
            field.onblur = null;
            const name = field.value.trim();
            field.remove();
            title.hidden = false;
            editing = false;
            if (save && name && name !== g.name) {
              g.name = name;
              title.textContent = (g.field ? "⚡ " : "") + name;
              title.title = name;
              commit(false);
            }
          }
          field.onkeydown = (e) => {
            e.stopPropagation();
            if (!e.isComposing && ["Escape", "Enter"].includes(e.key)) {
              e.preventDefault();
              finish(e.key === "Enter");
            }
          };
          field.onblur = () => finish(true);
          field.focus();
          field.select();
        }
        if (g.id) {
          title.classList.add("topicName");
          if (!canvas) title.onclick = renameTopic;
          title.title = t("Click to rename", "点击重命名");
        }
        el(head, "small", "", String(rows.length));
        if (g.id) {
          if (!canvas)
            for (const step of [-1, 1]) {
              const i = b.groups.indexOf(g),
                j = i + step;
              if (b.groups[j])
                btn(head, step < 0 ? "↑" : "↓", () => {
                  [b.groups[i], b.groups[j]] = [b.groups[j], b.groups[i]];
                  commit();
                });
            }
          btn(head, "•••", () => edit(g), t("Edit topic", "编辑主题"));
        }
        if (canvas) {
          const pos = () => {
            Object.assign(section.style, {
              left: g.x + "px",
              top: g.y + "px",
              width: g.w + "px",
              height: g.closed ? "auto" : g.h + "px",
            });
          };
          pos();
          if (g.id)
            for (const side of Object.keys(sides)) {
              const port = el(section, "span", "port " + side);
              port.title = t(
                "Drag to another topic to connect",
                "拖到另一个主题建立连线",
              );
              port.onmousedown = (e) => connect(e, section, side);
            }
          head.onmousedown = (e) => {
            const x = g.x,
              y = g.y;
            gesture(
              e,
              (dx, dy) => {
                g.x = x + dx / b.zoom;
                g.y = y + dy / b.zoom;
                store();
                pos();
                wires();
              },
              e.target === title ? renameTopic : null,
            );
          };
          if (!g.closed) {
            const grip = el(section, "div", "grip", "◢");
            grip.onmousedown = (e) => {
              const width = g.w,
                height = g.h;
              gesture(e, (dx, dy) => {
                g.w = Math.max(220, width + dx / b.zoom);
                g.h = Math.max(110, height + dy / b.zoom);
                store();
                pos();
                wires();
              });
            };
          }
        }
        if (!g.field) {
          const reset = () => {
            section.classList.remove("over");
            section.querySelector(".before")?.classList.remove("before");
          };
          section.ondragover = (e) => {
            if (!drag || drag !== scope) return;
            e.preventDefault();
            e.stopPropagation();
            reset();
            section.classList.add("over");
            e.target.closest(".paper")?.classList.add("before");
            e.dataTransfer.dropEffect = e.altKey ? "copy" : "move";
          };
          section.ondragleave = reset;
          section.ondrop = (e) => {
            if (!drag || drag !== scope) return;
            e.preventDefault();
            e.stopPropagation();
            reset();
            act(
              g.id,
              e.altKey || dragCopy,
              e.target.closest(".paper")?.dataset.key,
            );
          };
        }
        if (g.closed) continue;
        if (g.summary) el(section, "div", "summary", g.summary);
        const cards = el(section, "div", "cards");
        if (!rows.length)
          el(
            cards,
            "small",
            "summary",
            g.field
              ? t("No matches", "暂无匹配")
              : t("Drop papers here", "拖动文献到这里"),
          );
        for (const a of rows) {
          const card = btn(
            cards,
            a.title,
            (e) => {
              if (e.detail > 1) return;
              if (source !== g.id || !(e.metaKey || e.ctrlKey || e.shiftKey))
                selection.clear();
              source = g.id;
              if (selection.has(a.key)) selection.delete(a.key);
              else selection.add(a.key);
              highlight();
              if (current()?.id === collection.id) {
                Promise.resolve(p.itemsView.selectItems([a.i.id], true, true))
                  .then((n) => {
                    if (!card.isConnected) return;
                    notice.textContent =
                      !n && !p.itemsView.getSelectedItems(true).includes(a.i.id)
                        ? t(
                            "Clear List filters to show this item.",
                            "请清除列表筛选以显示该文献。",
                          )
                        : "";
                  })
                  .catch((e) => z.logError(e));
              }
            },
            a.title + " · " + a.by,
          );
          card.className = "paper";
          card.dataset.group = g.id;
          card.dataset.key = a.key;
          card.draggable = true;
          card.setAttribute(
            "aria-pressed",
            String(source === g.id && selection.has(a.key)),
          );
          let body = card;
          if (showCovers) {
            card.textContent = "";
            body = el(card, "span", "paperBody", a.title);
            covers.watch(card, a.i);
          }
          el(body, "small", "", a.by);
          if (a.note) el(body, "small", "", a.note);
          card.ondblclick = () => p.viewItems([a.i]);
          card.oncontextmenu = (e) => {
            if (editing) return;
            e.preventDefault();
            e.stopPropagation();
            if (source !== g.id || !selection.has(a.key)) {
              source = g.id;
              selection = new Set([a.key]);
            }
            highlight();
            const { box, close } = editor(a.title);
            for (const dest of b.groups.filter(
              (v) => !v.field && v.id !== source,
            )) {
              if (!g.field)
                btn(box, t("Move to ", "移动到 ") + dest.name, () => {
                  act(dest.id, false);
                  close();
                });
              btn(box, t("Also add to ", "同时加入 ") + dest.name, () => {
                act(dest.id, true);
                close();
              });
            }
            if (g.id && !g.field)
              btn(box, t("Remove from this topic", "移出本组"), () => {
                act("", false);
                close();
              });
            btn(box, t("Close", "关闭"), close).focus();
            box.onkeydown = (e) => {
              if (e.key === "Escape") close();
            };
          };
          card.onmousedown = (e) => {
            if (e.button === 2) card.oncontextmenu(e);
          };
          card.ondragstart = (e) => {
            if (source !== g.id || !selection.has(a.key)) {
              source = g.id;
              selection = new Set([a.key]);
            }
            drag = scope;
            dragCopy = e.altKey;
            e.dataTransfer.effectAllowed = "copyMove";
            e.dataTransfer.setData("application/x-uie-board", a.key);
            e.stopPropagation();
          };
          card.ondragend = () => {
            removeMarker();
            drag = null;
            highlight();
          };
        }
        cards.scrollTop = offsets.get(g.id) || 0;
      }
      wires();
      area.scrollTop = scroll;
    }
    let dragCopy = false;

    function removeMarker() {
      dropMarker?.classList.remove("uie-copy-target");
      dropMarker = null;
    }
    // Handle only our own Group drags. Keep the native tree's attachment,
    // collection and item drag paths untouched.
    function onCollectionDrag(e) {
      if (!drag || drag !== scope || mode !== "group" ||
          !Array.from(e.dataTransfer?.types || []).includes("application/x-uie-board")) return;
      e.stopImmediatePropagation();
      removeMarker();
      if (e.type === "dragleave") return;
      const node = e.target.closest?.('[id^="collection-tree-row-"]');
      const index = node?.id.match(/^collection-tree-row-(\d+)$/)?.[1];
      const row = index != null && tree.getRow(Number(index));
      const dest = row?.isCollection?.() && row.ref;
      if (!dest || dest.deleted || dest.libraryID !== collection.libraryID ||
          dest.id === collection.id || !row.editable || current()?.id !== collection.id) {
        e.dataTransfer.dropEffect = "none";
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (e.type === "dragover") {
        dropMarker = node;
        node.classList.add("uie-copy-target");
        return;
      }
      const origin = collection, keys = new Set(selection);
      drag = null;
      z.DB.executeTransaction(async () => {
        if (origin.deleted || dest.deleted || !dest.isEditable() ||
            origin.libraryID !== dest.libraryID) throw Error(t("Collection unavailable", "目标分类不可写"));
        const ids = origin.getChildItems().filter(i =>
          keys.has(i.key) && i.isRegularItem() && !i.deleted &&
          i.libraryID === dest.libraryID && !i.inCollection(dest.id)).map(i => i.id);
        if (!ids.length) return 0;
        await dest.addItems(ids);
        z.UndoHistory?.stageAction?.("undo-action-add-to-collection", {count:ids.length});
        return ids.length;
      }).then(n => {
        if (collection !== origin || mode !== "group") return;
        notice.textContent = n ? t("Added to ", "已加入 ")+dest.name+" ("+n+")"
          : t("Already in collection", "文献已在目标分类中");
      }).catch(error => { z.logError(error); if (collection === origin) notice.textContent = String(error); });
    }
    const dragEvents = ["dragover", "dragleave", "drop"];
    for (const name of dragEvents) tree.domEl.addEventListener(name, onCollectionDrag, true);
    s.clean.push(() => {
      removeMarker();
      for (const name of dragEvents) tree.domEl.removeEventListener(name, onCollectionDrag, true);
      delete s.boardMode;
      delete s.refreshCovers;
    });
    const shield = (e) => {
      e.stopPropagation();
      if (e.type === "keydown" && e.key === "Escape" && !editing) {
        clear();
        highlight();
      }
    };
    for (const name of [
      "keydown",
      "keypress",
      "keyup",
      "drop",
      "dragover",
      "mousedown",
      "click",
    ])
      root.addEventListener(name, shield);
    const observer = z.Notifier.registerObserver(
      {
        notify() {
          if (!root.hidden) dirty = true;
        },
      },
      ["item", "collection-item", "item-tag", "collection"],
    );
    const timer = w.setInterval(() => {
      check();
      if (!root.hidden) showList(false);
      if (!root.hidden && !editing && !drag && !stopGesture) {
        if (raw !== read()) {
          load();
          clear();
          dirty = true;
        }
        if (dirty) draw(true);
      }
    }, 250);
    s.clean.push(() => {
      stopGesture?.();
      w.removeEventListener("keydown", edgeKeys, true);
      flushZoom();
      w.clearInterval(timer);
      z.Notifier.unregisterObserver(observer);
      showList(true);
      nav.remove();
      root.remove();
      css.remove();
      host.style.position = old;
    });
  };
})();
