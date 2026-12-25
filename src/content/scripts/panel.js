"use strict";
(() => {
  const ui = Zotero.UIE,
    { tr, get, set } = ui;
  ui.bind = (win) => {
    const doc = win.document,
      $ = (id) => doc.getElementById("uie-" + id);
    if (!$("panel") || $("tabs").childElementCount) return;
    const el = (parent, tag, text = "", cls = "") => {
      const n = doc.createElementNS("http://www.w3.org/1999/xhtml", tag);
      n.textContent = text;
      if (cls) n.className = cls;
      parent.append(n);
      return n;
    };
    function button(p, t, fn) {
      const n = el(p, "button", t, "uie-action");
      n.type = "button";
      n.addEventListener("click", fn);
      return n;
    }
    const help = (p, t) => el(p, "div", t, "uie-help");
    const section = (p) => el(p, "div", "", "uie-section");
    function banner(p, icon, title, desc) {
      const card = el(p, "div", "", "uie-callout");
      el(card, "div", icon, "uie-icon");
      const content = el(card, "div");
      el(content, "strong", title);
      help(content, desc);
    }
    function select(p, k, label, modes, initial, action) {
      const l = el(p, "label", "", "uie-control");
      el(l, "span", label);
      const n = el(l, "select");
      n.id = "uie-" + k;
      for (const [v, en, cn] of modes) {
        const opt = el(n, "option", tr(en, cn));
        opt.value = v;
      }
      n.value = initial;
      n.onchange = () => action(n.value);
      return n;
    }
    function toggle(p, k, label) {
      const l = el(p, "label", "", "uie-control");
      const check = el(l, "input");
      check.type = "checkbox";
      check.id = "uie-" + k;
      check.checked = get(k);
      el(l, "strong", label);
      check.onchange = () => set(k, check.checked);
    }
    function field(p, k, label) {
      const l = el(p, "label", "", "uie-control");
      el(l, "span", label);
      const input = el(l, "input");
      input.type = "text";
      input.id = "uie-" + k;
      input.value = get(k);
      input.title = input.value;
      input.onchange = () => {
        if (k !== "join" && !input.value.trim()) input.value = ui.defaults[k];
        input.title = input.value;
        set(k, input.value);
      };
      button(l, "↺", (e) => {
        e.preventDefault();
        input.value = ui.defaults[k];
        input.onchange();
      }).title = tr("Reset", "恢复默认");
    }
    const tabs = [
      ["columns", "Columns", "列设置"],
      ["display", "Display", "显示设置"],
      ["functions", "Functions", "功能"],
    ];
    function open(k) {
      for (const [id] of tabs) {
        $(id).toggleAttribute("hidden", id !== k);
        $("tab-" + id).setAttribute("aria-selected", String(id === k));
      }
      if (k === "functions") $("sort").value = get("sort");
    }
    for (const [id, en, cn] of tabs) {
      const b = button($("tabs"), tr(en, cn), () => open(id));
      b.className = "uie-tab";
      b.id = "uie-tab-" + id;
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", "uie-" + id);
      b.onkeydown = (e) => {
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        e.preventDefault();
        const next =
          tabs[
            (tabs.findIndex((t) => t[0] === id) +
              (e.key === "ArrowLeft" ? 2 : 1)) %
              3
          ][0];
        open(next);
        $("tab-" + next).focus();
      };
    }
    const cols = $("col-body");
    banner(
      cols,
      "▦",
      tr("Item columns", "自定义条目列"),
      tr(
        "Show Publication and Creator in View → Columns. Field order affects display only.",
        "在「视图 → 列」中显示出版物和作者。字段顺序仅影响列表显示。",
      ),
    );
    let group = section(cols);
    toggle(
      group,
      "publication",
      tr("Publication Column", "出版物列 · Publication"),
    );
    help(
      group,
      tr(
        "Use the first nonempty field, from left to right. Journal abbreviations come first by default.",
        "从左到右使用首个非空字段。默认优先显示期刊缩写。",
      ),
    );
    field(group, "fields", tr("Fields", "字段顺序"));
    const journal = ui.journal;
    group = section(cols);
    el(group, "strong", tr("New items", "新增条目"));
    toggle(
      group,
      "checkDOI",
      tr("Offer to merge identical DOIs", "发现相同 DOI 时询问是否合并"),
    );
    toggle(
      group,
      "autoAPA",
      tr("Apply APA sentence case to titles", "自动将标题改为 APA 句式大小写"),
    );
    toggle(
      group,
      "autoAbbr",
      tr("Match abbreviations on new items", "新增条目时自动匹配缩写"),
    );
    help(
      group,
      tr(
        "The first abbreviation change pins the citation key after updating it. Use Unpin in Info to allow later updates. Only the primary PDF is renamed.",
        "首次更改期刊缩写后自动固定引用键。可在条目信息中取消固定，允许后续更新。仅重命名主 PDF。",
      ),
    );
    group = section(cols);
    el(group, "strong", tr("Journal abbreviations", "期刊缩写"));
    const library =
      Zotero.getMainWindow()?.ZoteroPane?.getSelectedLibraryIDs?.()?.[0] ||
      Zotero.Libraries.userLibraryID;
    const fieldBox = (id, placeholder) => {
      const e = el(group, "input");
      e.type = "text";
      e.id = "uie-" + id;
      e.placeholder = placeholder;
      e.setAttribute("aria-label", placeholder);
      e.style.cssText =
        "display:block;box-sizing:border-box;width:100%;min-width:0;margin:5px 0;padding:5px 7px;font:inherit;color:inherit;background:var(--tint);border-radius:6px;border:1px solid var(--line)";
      return e;
    };
    const search = fieldBox(
      "abbr-find",
      tr("Search journal name or abbreviation", "搜索期刊全名或缩写"),
    );
    const choices = el(group, "select");
    choices.id = "uie-abbr-choices";
    choices.size = 6;
    choices.style.cssText =
      "width:100%;height:148px;display:block;font:inherit;color:inherit;box-sizing:border-box";
    const paging = el(group, "div", "", "uie-control");
    let page = 0;
    const prev = button(paging, "‹", () => {
      page--;
      list();
    });
    const position = el(paging, "small");
    const next = button(paging, "›", () => {
      page++;
      list();
    });
    const title = fieldBox("abbr-title", tr("Full journal title", "期刊全名")),
      abbr = fieldBox("abbr-value", tr("Abbreviation", "期刊缩写"));
    const ops = el(group, "div", "", "uie-control"),
      status = el(group, "div", "", "uie-help");
    let catalog = [],
      local = [];
    function list() {
      const term = search.value.trim().toLowerCase();
      const subset = catalog.filter((r) => !term || r.search.includes(term));
      choices.replaceChildren();
      const pages = Math.max(1, Math.ceil(subset.length / 160));
      page = Math.min(pages - 1, Math.max(0, page));
      prev.disabled = page === 0;
      next.disabled = page === pages - 1;
      position.textContent = page + 1 + " / " + pages;
      paging.style.display = pages > 1 ? "flex" : "none";
      for (const r of subset.slice(160 * page, 160 * (page + 1))) {
        const opt = el(
          choices,
          "option",
          (r.custom ? "★ " : "") +
            r.count +
            "  ·  " +
            r.abbr +
            "   —   " +
            r.title,
        );
        opt.title = opt.textContent;
        opt.row = r;
      }
      choices.selectedIndex = -1;
      status.textContent =
        tr("Matches ", "匹配 ") +
        subset.length +
        tr(
          " · Count in current library · ★ Custom",
          " · 按当前文库使用次数降序 · ★ 自定义",
        );
    }
    function rebuild() {
      const custom = journal.overrides(),
        data = new Map(),
        m = ui.journalModel;
      function add(title, abbr, n = 0) {
        const key = m.exact(title) + "\n" + abbr;
        const r = data.get(key) || {
          title,
          abbr,
          count: 0,
          search: (title + " " + abbr).toLowerCase(),
          custom: custom.get(m.exact(title))?.abbr === abbr,
        };
        r.count += n;
        data.set(key, r);
      }
      for (const [j, a] of journal.rows) if (!custom.has(m.exact(j))) add(j, a);
      for (const r of custom.values()) add(r.title, r.abbr);
      for (const [j, a, n] of local) if (m.norm(j) !== m.norm(a)) add(j, a, n);
      catalog = [...data.values()].sort(
        (a, b) => b.count - a.count || a.title.localeCompare(b.title),
      );
      list();
    }
    choices.onchange = () => {
      const r = choices.selectedOptions[0]?.row;
      if (r) {
        title.value = r.title;
        abbr.value = r.abbr;
      }
    };
    search.oninput = () => {
      page = 0;
      list();
    };
    function save(reset) {
      if (!title.value.trim() || (!reset && !abbr.value.trim())) {
        status.textContent = tr(
          "Enter a title and abbreviation.",
          "请填写期刊全名和缩写。",
        );
        return;
      }
      try {
        journal.change(title.value, reset ? "" : abbr.value);
        search.value = title.value;
        rebuild();
        if (reset)
          abbr.value =
            journal.dict.fixed.get(ui.journalModel.exact(title.value))?.abbr ||
            "";
        status.textContent = tr(
          "Dictionary saved locally. Existing items are unchanged.",
          "词表已保存在本机，现有文献未修改。",
        );
      } catch (e) {
        status.textContent = e.message;
      }
    }
    button(ops, tr("Add / save", "添加或保存"), () => save(false)).id =
      "uie-abbr-save";
    button(ops, tr("Restore default", "恢复默认"), () => save(true)).id =
      "uie-abbr-reset";
    button(ops, tr("New", "新增"), () => {
      title.value = abbr.value = search.value = "";
      list();
      title.focus();
    });
    help(
      group,
      tr(
        "Match uses your edits first, then the built-in list. For missing titles it uses the most frequent abbreviation from other papers if there is no tie.",
        "匹配优先采用本机修改，其次为内置词表。未收录时采用其他同刊文献中使用最多的缩写，并列则不自动选择。",
      ),
    );
    rebuild();
    journal
      .stats(library)
      .then((data) => {
        local = data;
        rebuild();
      })
      .catch((e) => Zotero.logError(e));

    group = section(cols);
    toggle(group, "creator", tr("Creator Column", "作者列 · Creator"));
    help(
      group,
      tr(
        "0:2 shows the first two creators. Use 0, -1 for the first and last, or : for all.",
        "0:2 显示前两位，0, -1 显示首尾两位，: 显示全部。",
      ),
    );
    field(group, "format", tr("Format", "格式"));
    field(group, "slices", tr("Slices", "作者范围"));
    field(group, "join", tr("Join", "分隔符"));
    help(group, "${lastName}   ·   ${firstName}   ·   ${firstCreator}");
    group = section($("display-body"));
    el(group, "strong", tr("Collection views", "分类视图"));
    toggle(group, "groupCovers", tr("Show BridgeFlow covers in Group", "在分组左侧显示 BridgeFlow 看板头图"));
    toggle(group, "keepView", tr("Keep view when switching collections", "切换分类时固定视图"));
    help(group, tr("Keep the last List, Group or Canvas view across collections and restarts.", "切换分类和重启后，沿用上次选择的列表、分组或画布视图。"));
    banner(
      $("display-body"),
      "Aa",
      tr("Titles and subtitles", "标题与副标题"),
      tr(
        "Brief Notes take priority over legacy remarks. Short titles use only the space they need.",
        "优先显示 BridgeFlow 简记，没有简记时显示原备注。短标题按实际内容安排高度。",
      ),
    );
    const funcs = $("functions-body");
    banner(
      funcs,
      "⇅",
      tr("Collections", "分类管理"),
      tr(
        "Right-click a collection or saved search to pin it. Use ⇅ above the collection list to change the order.",
        "右键分类或已保存的搜索即可置顶。点击左侧分类栏顶部的 ⇅ 可切换排序。",
      ),
    );
    toggle(funcs, "pins", tr("Collection Pin", "分类置顶"));
    select(
      funcs,
      "sort",
      tr("Collection Sort", "分类排序"),
      ui.modes,
      get("sort"),
      (v) => set("sort", v),
    );
    help(
      funcs,
      tr(
        "Name and count sorting override manual collection order. Item sorting is independent.",
        "按名称或数量排序时会暂停分类拖动排序，不影响条目手动排序。",
      ),
    );
    const m = $("migrate");
    m.style.marginTop = "18px";
    banner(
      m,
      "⇢",
      tr("Import into BridgeFlow", "迁移到 BridgeFlow"),
      tr(
        "Review each import before saving. Source data is kept. Existing records and conflicts are skipped.",
        "每一项都会先预览，再确认写入。保留源数据，跳过已有记录和冲突。",
      ),
    );
    const scope = select(
      m,
      "scope",
      tr("Scope", "迁移范围"),
      [
        ["selected", "Selected items", "选中条目"],
        ["collection", "Current collection only", "当前分类（不含子分类）"],
        ["library", "Current library", "当前文库"],
      ],
      "selected",
      () => {
        output.textContent = "";
      },
    );
    const actions = [];
    for (const [kind, en, cn] of [
      ["note", "Remark → Brief Note", "备注 → 简记"],
      ["time", "Reading time", "阅读时长"],
      ["rating", "Star rating", "星级评分"],
      ["status", "Reading status", "阅读状态"],
    ]) {
      const row = el(m, "div", "", "uie-row uie-section");
      row.style.display = "flex";
      const label = tr(en, cn);
      el(row, "span", label);
      const b = button(row, tr("Import…", "迁移…"), async () => {
        if (ui.busy) return;
        ui.busy = true;
        scope.disabled = true;
        actions.forEach((a) => (a.disabled = true));
        try {
          output.textContent = tr("Scanning…", "扫描中…");
          const plan = await ui.migration.plan(kind, scope.value),
            { stats, jobs, lib } = plan;
          let summary = [
            label +
              " · " +
              Zotero.Libraries.get(lib).name +
              " · " +
              scope.selectedOptions[0].textContent,
            tr("Scanned ", "已扫描 ") +
              stats.scanned +
              tr("   Ready ", "   待迁移 ") +
              jobs.length,
            tr("Existing ", "已有 ") +
              stats.existing +
              tr("   Conflict / too long ", "   冲突或超长 ") +
              stats.conflict +
              tr("   No source ", "   无源数据 ") +
              stats.missing,
          ].join("\n");
          if (kind === "status")
            summary +=
              "\n" +
              tr(
                "Registers these colored tags for the entire library. Restart Zotero afterward.",
                "以下彩色标签将在整个文库中注册为状态。迁移后请重启 Zotero。",
              ) +
              "\n" +
              jobs.map((x) => x.value).join(", ");
          if (kind === "time")
            summary +=
              "\n" +
              tr(
                "BridgeFlow displays durations from one minute. Shorter times are still saved.",
                "不足一分钟也会保存，BridgeFlow 时长文字从一分钟起显示。",
              );
          if (kind === "note")
            summary +=
              "\n" +
              tr(
                "BridgeFlow may sync notes to Extra according to its settings.",
                "BridgeFlow 可能按其设置将简记同步至 Extra。",
              );
          output.textContent = summary;
          if (!jobs.length) return;
          if (
            !win.confirm(summary + "\n\n" + tr("Import now?", "确认迁移？"))
          ) {
            output.textContent += tr("\nCancelled.", "\n已取消。");
            return;
          }
          const count = await ui.migration.apply(plan);
          output.textContent +=
            "\n" + tr("Saved and verified ", "已保存并核对 ") + count;
        } catch (e) {
          output.textContent =
            tr("Import stopped. ", "迁移已停止。") + e.message;
          Zotero.logError(e);
        } finally {
          output.scrollIntoView({ block: "nearest" });
          ui.busy = false;
          scope.disabled = false;
          actions.forEach((a) => (a.disabled = false));
        }
      });
      b.id = "uie-import-" + kind;
      actions.push(b);
    }
    const output = el(m, "div", "", "uie-log");
    output.id = "uie-result";
    output.setAttribute("role", "status");
    help(
      m,
      tr(
        "Requires BridgeFlow. Status registration applies to the library. Notes over 1,000 characters are skipped.",
        "需要启用 BridgeFlow。状态注册作用于整个文库，超过 1,000 字符的简记会跳过。",
      ),
    );
    open("columns");
  };
})();
