"use strict";
(() => {
  const ui = Zotero.UIE;
  const blank = (scope) => ({
    version: 1,
    scope,
    groups: [],
    links: [],
    zoom: 1,
    pan: [0, 0],
  });
  const fields = ["", "title", "journal", "note", "tag", "rating", "status"];
  function parse(text, scope) {
    const b = JSON.parse(text),
      num = Number.isFinite,
      str = (x) => typeof x === "string",
      ids = new Set();
    if (
      b?.version !== 1 ||
      b.scope !== scope ||
      !Array.isArray(b.groups) ||
      !Array.isArray(b.links) ||
      !num(b.zoom) ||
      b.zoom < 0.25 ||
      b.zoom > 2 ||
      !Array.isArray(b.pan) ||
      b.pan.length !== 2 ||
      !b.pan.every(num)
    )
      throw Error("Invalid board / 分类或格式不匹配");
    if (b.inbox) {
      const a = b.inbox;
      if (
        ![a.x, a.y, a.w, a.h].every(num) ||
        a.w < 220 ||
        a.h < 110 ||
        typeof a.closed !== "boolean" ||
        Object.keys(a).some((k) => !["x", "y", "w", "h", "closed"].includes(k))
      )
        throw Error("Invalid inbox");
    }
    for (const g of b.groups) {
      if (
        !g ||
        !str(g.id) ||
        !/^g\w+$/.test(g.id) ||
        ids.has(g.id) ||
        !str(g.name) ||
        !g.name.trim() ||
        !str(g.summary) ||
        !/^#[\da-f]{6}$/i.test(g.color) ||
        !fields.includes(g.field) ||
        !str(g.value) ||
        (g.field && !g.value.trim()) ||
        (g.field === "rating" && !/^[1-5]$/.test(g.value)) ||
        !Array.isArray(g.keys) ||
        !g.keys.every((k) => str(k) && /^[A-Z0-9]{8}$/.test(k)) ||
        new Set(g.keys).size !== g.keys.length ||
        ![g.x, g.y, g.w, g.h].every(num) ||
        g.w < 220 ||
        g.h < 110 ||
        typeof g.closed !== "boolean"
      )
        throw Error("Invalid topic / 主题格式错误");
      ids.add(g.id);
    }
    for (const l of b.links)
      if (
        !l ||
        !ids.has(l.from) ||
        !ids.has(l.to) ||
        l.from === l.to ||
        [l.fromSide, l.toSide].some(
          (s) =>
            s !== undefined && !["left", "right", "top", "bottom"].includes(s),
        ) ||
        !str(l.label)
      )
        throw Error("Invalid link / 无效连线");
    return b;
  }
  function match(g, p) {
    const term = g.value.trim().toLowerCase();
    switch (g.field) {
      case "journal":
        return [p.journal, p.full].some((v) => v?.toLowerCase().includes(term));
      case "rating":
        return p.rating >= Number(term);
      case "tag":
        return p.tags.some((t) => t.toLowerCase() === term);
      case "status":
        return p.status.toLowerCase() === term.replace(/^\//, "");
      default:
        return p[g.field].toLowerCase().includes(term);
    }
  }
  function contents(b, papers) {
    const map = new Map(papers.map((p) => [p.key, p])),
      used = new Set(),
      out = new Map();
    for (const g of b.groups) {
      const rows = g.field
        ? papers.filter((p) => match(g, p))
        : g.keys.map((k) => map.get(k)).filter(Boolean);
      out.set(g.id, rows);
      for (const p of rows) used.add(p.key);
    }
    out.set(
      "",
      papers.filter((p) => !used.has(p.key)),
    );
    return out;
  }
  function move(b, keys, src, dst, copy, before) {
    const from = b.groups.find((g) => g.id === src),
      to = b.groups.find((g) => g.id === dst),
      set = new Set(keys);
    if (
      to?.field ||
      (!to && dst) ||
      (!to && (!from || from.field)) ||
      (src === dst && set.has(before))
    )
      return false;
    if (from && !from.field && (!copy || !to))
      from.keys = from.keys.filter((k) => !set.has(k));
    if (to) {
      to.keys = to.keys.filter((k) => !set.has(k));
      const i = to.keys.indexOf(before);
      to.keys.splice(i < 0 ? to.keys.length : i, 0, ...set);
    }
    return true;
  }
  function remove(b, id) {
    b.groups = b.groups.filter((g) => g.id !== id);
    b.links = b.links.filter((l) => l.from !== id && l.to !== id);
  }
  // Map insertion order matches Group, including its final Unclassified section.
  function listOrder(board, papers) {
    const ids = new Set();
    for (const group of contents(board, papers).values())
      for (const p of group) ids.add(p.i.id);
    return [...ids];
  }
  function mergeListOrder(previous, ids) {
    const papers = new Set(ids);
    let n = 0;
    const result = previous.map((id) => (papers.has(id) ? ids[n++] : id));
    return n === ids.length && papers.size === ids.length ? result : null;
  }
  ui.boardModel = {
    listOrder,
    mergeListOrder,
    blank,
    fields,
    parse,
    contents,
    move,
    remove,
  };
})();
