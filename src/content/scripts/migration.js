"use strict";
(() => {
  const z = Zotero,
    ui = z.UIE,
    { tr } = ui;
  const preset = new Set([
    "/待读",
    "/在读",
    "/精读",
    "/核心",
    "/已读",
    "/unread",
    "/reading",
    "/deepread",
    "/core",
    "/done",
  ]);
  const ownership = "visualNotes.statusOwnership";
  const fail = (en, cn) => {
    throw new Error(tr(en, cn));
  };
  function bridge(kind) {
    const bf = z.zoterobridgeflow,
      store = bf?.workspace?.store,
      ratings = bf?.services?.ratings;
    if (
      !store ||
      !bf.kernel?.prefs ||
      store.readOnlyGuard ||
      store.legacyMigrationPending
    )
      fail(
        "Enable BridgeFlow and wait for its workspace to load.",
        "请启用 BridgeFlow，并等待工作区完成加载。",
      );
    const cache = {
      note: store.notesCache,
      time: store.readingCache,
      rating: ratings,
    }[kind];
    if (
      kind !== "status" &&
      (!cache?.flushNow ||
        cache.lastError ||
        !store.state ||
        (kind === "rating" && !ratings.initialized))
    )
      fail(
        "BridgeFlow storage is unavailable or reported an error.",
        "BridgeFlow 存储尚未就绪或存在错误，已停止。",
      );
    const raw = bf.kernel.prefs.get(ownership) || "[]",
      records = JSON.parse(raw);
    if (!Array.isArray(records))
      fail("Invalid status registry.", "状态注册表格式异常。");
    return { bf, store, ratings, cache, records, raw };
  }
  async function readingSource() {
    const result = new Map(),
      live = z.ZoteroStyle?.api?.storage;
    if (live?.readingTimes) {
      for (const [k, v] of live.readingTimes()) result.set(k, v);
      return result;
    }
    if (z.Prefs.get("zoterostyle.storage.in") === "file") {
      const file = z.Prefs.get("zoterostyle.storage.filename");
      if (!file)
        fail("No Style data file configured.", "未找到 Style 数据文件路径。");
      const data = JSON.parse(await z.File.getContentsAsync(file));
      for (const [k, v] of Object.entries(data))
        if (v?.readingTime) result.set(k, v.readingTime);
    } else {
      const key = z.Prefs.get("Zotero.AddonItem.key");
      const parent =
        key &&
        (await z.Items.getByLibraryAndKeyAsync(z.Libraries.userLibraryID, key));
      if (!parent)
        fail(
          "Style data not found. Enable Style once for this import.",
          "未找到 Style 存储笔记，请临时启用 Style 再迁移时长。",
        );
      for (const id of parent.getNotes()) {
        const note = z.Items.get(id);
        if (!note || note.deleted) continue;
        const text = z.Utilities.unescapeHTML(
          note.getNote().replace(/<[^>]*>/g, ""),
        ).trim();
        const match = /^([A-Z0-9]{8})\s*(\{[\s\S]*\})$/.exec(text);
        if (match && !result.has(match[1])) {
          try {
            const time = JSON.parse(match[2]).readingTime;
            if (time) result.set(match[1], time);
          } catch {}
        }
      }
    }
    return result;
  }
  function duration(rec) {
    if (!rec || typeof rec !== "object") return null;
    const pageSeconds = {};
    let total = 0;
    for (const [idx, val] of Object.entries(rec.data || {})) {
      if (
        !/^(0|[1-9]\d*)$/.test(idx) ||
        !Number.isSafeInteger(+idx) ||
        !Number.isFinite(val) ||
        val <= 0
      )
        continue;
      total += val;
      if (Math.round(val) > 0) pageSeconds[+idx + 1] = Math.round(val);
    }
    if (Number.isFinite(rec.snapshotSeconds) && rec.snapshotSeconds > 0)
      total += rec.snapshotSeconds;
    if (!Number.isSafeInteger(Math.round(total)) || Math.round(total) < 1)
      return null;
    const data = { readSeconds: Math.round(total) };
    if (Number.isSafeInteger(rec.page) && rec.page > 0)
      data.totalPages = rec.page;
    if (Object.keys(pageSeconds).length) data.pageSeconds = pageSeconds;
    return data;
  }
  function noteText(i) {
    const values = [
      ...i.getField("extra").matchAll(/^remark[ \t]*:[ \t]*(.+)$/gim),
    ]
      .map((m) => m[1].trim())
      .filter(Boolean);
    if (!values.length)
      for (const id of i.getNotes()) {
        const n = z.Items.get(id);
        if (!n || n.deleted || !n.getTags().some((t) => t.tag === "remark"))
          continue;
        const text = z.Utilities.unescapeHTML(
          n
            .getNote()
            .replace(/<br\s*\/?\s*>|<\/p>/gi, "\n")
            .replace(/<[^>]+>/g, ""),
        ).trim();
        if (text) values.push(text);
      }
    return values;
  }
  const tags = (i) => i.getTags().map((t) => t.tag);
  const children = (i) =>
    i
      .getAttachments()
      .map((id) => z.Items.get(id))
      .filter((a) => a && !a.deleted);
  function occupied(ctx, kind, i) {
    if (kind === "note")
      return [i, ...children(i)].some(
        (x) =>
          ctx.store.getItemRemark(x.id) ||
          /^BridgeFlow-Remark:\s*\S/im.test(x.getField("extra") || ""),
      );
    if (kind === "rating")
      return (
        ctx.ratings.hasEntry(i) || /^Rating\s*:/im.test(i.getField("extra"))
      );
    if (kind === "time")
      return [i, ...children(i)].some((x) =>
        ctx.store.getReadingProgress(x.id),
      );
    return false;
  }
  async function plan(kind, scope) {
    const p = z.getMainWindow().ZoteroPane,
      ctx = bridge(kind);
    const libs = p.collectionsView.getSelectedLibraryIDs();
    if (libs.length !== 1)
      fail("Select a single library.", "请先选择一个文库。");
    const lib = libs[0];
    let items;
    if (scope === "library") items = await z.Items.getAll(lib, true, false);
    else if (scope === "collection") {
      const c = p.collectionsView.getSelectedCollection();
      if (!c) fail("Select one collection.", "请先选中一个普通分类。");
      items = c.getChildItems(false, false);
    } else items = p.itemsView.getSelectedItems();
    items = [
      ...new Set(
        items.filter(
          (i) => i && !i.deleted && i.libraryID === lib && i.isRegularItem(),
        ),
      ),
    ];
    if (!items.length)
      fail("No regular items in this scope.", "范围内没有普通文献条目。");
    const times = kind === "time" ? await readingSource() : null;
    const otherLibs = times
      ? z.Libraries.getAll().filter((l) => l.libraryID !== lib)
      : [];
    const jobs = [],
      stats = { scanned: items.length, existing: 0, conflict: 0, missing: 0 };
    const excluded = (
      ctx.bf.kernel.prefs.get("wordCite.citationTags.text") || "/Citations"
    ).toLowerCase();
    const known = new Set(
      ctx.records
        .filter((r) => r.libraryID === lib && r.managed)
        .map((r) => r.tag),
    );
    const seen = new Set();
    for (const i of items) {
      let value,
        target = i,
        values = [];
      if (kind === "note") values = noteText(i);
      else if (kind === "time") {
        const atts = children(i),
          sources = [i, ...atts].filter((x) => times.has(x.key));
        if (sources.length === 1) {
          const src = sources[0];
          // Style indexes by item key without library ID. Reject ambiguous keys.
          if (
            otherLibs.some((l) =>
              z.Items.getIDFromLibraryAndKey(l.libraryID, src.key),
            )
          ) {
            stats.conflict++;
            continue;
          }
          const pdfs = atts.filter((a) => a.isPDFAttachment?.());
          target = src !== i ? src : pdfs.length === 1 ? pdfs[0] : i;
          const rec = duration(times.get(src.key));
          if (rec) values = [rec];
        } else if (sources.length > 1) {
          stats.conflict++;
          continue;
        }
      } else if (kind === "rating") {
        const stars = tags(i)
          .filter((t) => /^[⭐★]{1,5}$/u.test(t) && !z.Tags.getColor(lib, t))
          .map((t) => Array.from(t).length);
        const rates = [
          ...i
            .getField("extra")
            .matchAll(/^rate[ \t]*:[ \t]*([1-5])[ \t]*$/gim),
        ].map((m) => Number(m[1]));
        if (
          tags(i).some(
            (t) =>
              /^[⭐★]{1,5}$/u.test(t) &&
              z.Tags.getColor(lib, t) &&
              rates.length &&
              Array.from(t).length !== rates[0],
          )
        ) {
          stats.conflict++;
          continue;
        }
        if (rates.length && stars.length && stars.some((n) => n !== rates[0])) {
          stats.conflict++;
          continue;
        }
        values = [...new Set([...rates, ...stars])];
      } else if (kind === "status") {
        const candidates = tags(i).filter(
          (t) =>
            t.startsWith("/") && t.length > 1 && t.toLowerCase() !== excluded,
        );
        values = candidates.filter((t) => z.Tags.getColor(lib, t));
        if (
          candidates.some((t) => known.has(t) || preset.has(t.toLowerCase()))
        ) {
          stats.existing++;
          continue;
        }
      } else throw Error("Unknown migration");
      if (!values.length) {
        stats.missing++;
        continue;
      }
      value = values[0];
      if (values.length !== 1 || (kind === "note" && value.length > 1000)) {
        stats.conflict++;
        continue;
      }
      if (occupied(ctx, kind, i)) {
        stats.existing++;
        continue;
      }
      if (kind === "status") {
        if (seen.has(value)) continue;
        seen.add(value);
      }
      jobs.push({ i, target, value, sourceVersion: i.dateModified });
    }
    return { jobs, kind, ctx, lib, stats, scope };
  }
  async function apply({ jobs, kind, ctx, lib }) {
    const fresh = bridge(kind);
    if (
      fresh.store !== ctx.store ||
      ctx.raw !== fresh.raw ||
      fresh.cache !== ctx.cache
    )
      fail("Data changed. Preview again.", "数据已变化，请重新预览。");
    if (!jobs.length) return 0;
    for (const { i, target, sourceVersion } of jobs) {
      if (
        i.dateModified !== sourceVersion ||
        i.deleted ||
        target.deleted ||
        i.libraryID !== lib ||
        occupied(ctx, kind, i) ||
        (target !== i && target.parentItemID !== i.id)
      )
        fail(
          "Destination changed. Preview again.",
          "目标数据已变化，请重新预览。",
        );
    }
    const { store, ratings, cache, bf, records } = ctx;
    if (kind === "status") {
      for (const { value } of jobs) {
        let entry = records.find((r) => r.libraryID === lib && r.tag === value);
        if (!entry) {
          entry = { libraryID: lib, tag: value };
          records.push(entry);
        }
        entry.managed = true;
        entry.color ||= z.Tags.getColor(lib, value)?.color;
      }
      bf.kernel.prefs.set(ownership, JSON.stringify(records));
      if (bf.kernel.prefs.get(ownership) !== JSON.stringify(records))
        throw Error("Status save failed");
    } else {
      for (const { i, target, value } of jobs) {
        if (kind === "note") store.setItemRemark(i.id, value, true);
        if (kind === "rating") ratings.setRating(i, value);
        if (kind === "time")
          store.state.readingProgress["item:" + target.id] = value;
      }
      const ok = await (kind === "rating"
        ? ratings.flushNow()
        : cache.flushNow(store.state));
      if (!ok)
        fail(
          "Save could not be confirmed. Check BridgeFlow storage before retrying.",
          "无法确认保存，请先检查 BridgeFlow 存储，原数据仍保留。",
        );
      if (kind === "note") store.emitChange("notes");
      if (kind === "time") store.emitChange("reading");
      const disk = JSON.parse(
        await z.File.getContentsAsync(cache.getFilePath()),
      );
      for (const { i, target, value } of jobs) {
        const valid =
          kind === "note"
            ? disk.state.remarks["item:" + i.id] ===
                store.getItemRemark(i.id) && !!store.getItemRemark(i.id)
            : kind === "rating"
              ? disk.ratings[lib + ":" + i.key] === value
              : disk.state.readingProgress["item:" + target.id]?.readSeconds ===
                value.readSeconds;
        if (!valid)
          fail(
            "Disk verification failed. Check BridgeFlow before retrying.",
            "写入回读不一致，请先检查 BridgeFlow。",
          );
      }
    }
    if (kind === "rating")
      bf.visualNotes?.statusRatingColumns?.refreshColumns?.(
        jobs.map((j) => j.i.id),
      );
    if (kind === "time") bf.visualNotes?.readingColumns?.refreshColumns?.();
    for (const s of ui.windows.values()) s.view?.tree?.invalidate?.();
    try {
      z.ItemTreeManager.refreshColumns();
    } catch {}
    return jobs.length;
  }
  ui.migration = { plan, apply, duration };
})();
