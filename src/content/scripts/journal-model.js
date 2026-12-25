"use strict";
(() => {
  const norm = (s) =>
    String(s || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  function usesAbbr(formula) {
    // Ignore quoted literal text. A plain BBT journal() uses abbrev+auto.
    const code = String(formula || "").replace(
      /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g,
      (l) => {
        const v = l.slice(1, -1).toLowerCase();
        return ["abbrev", "abbrev+auto", "journalabbreviation"].includes(v)
          ? "@" + v
          : "@literal";
      },
    );
    return /\bjournal\s*\(\s*(?:@abbrev(?:\+auto)?\s*)?\)|\bjournal\b(?!\s*\()|\bfield\s*\(\s*@journalabbreviation\s*\)|(?<!@)\bjournalabbreviation\b/i.test(
      code,
    );
  }
  function index(rows) {
    const out = new Map();
    for (const [title, abbr, count = 0] of rows) {
      const key = norm(title),
        name = abbr?.trim();
      if (
        !key ||
        !name ||
        !norm(name) ||
        key === norm(name) ||
        /[\r\n]/.test(name)
      )
        continue;
      if (!out.has(key)) out.set(key, new Map());
      const group = out.get(key);
      group.set(name, (group.get(name) || 0) + Number(count));
    }
    return out;
  }
  function rank(title, built, local) {
    const key = norm(title),
      fixed = built.get(key) || new Map(),
      seen = local.get(key) || new Map();
    return [...new Set([...fixed.keys(), ...seen.keys()])]
      .map((abbr) => ({
        abbr,
        count: seen.get(abbr) || 0,
        builtin: fixed.has(abbr),
      }))
      .sort(
        (a, b) =>
          b.count - a.count ||
          Number(b.builtin) - Number(a.builtin) ||
          a.abbr.localeCompare(b.abbr),
      );
  }
  function parseCSV(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/).slice(1)) {
      if (!line.trim()) continue;
      const fields = [];
      let f = "",
        quoted = false;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === '"') {
          if (quoted && line[i + 1] === '"') {
            f += '"';
            i++;
          } else quoted = !quoted;
        } else if (c === "," && !quoted) {
          fields.push(f.trim());
          f = "";
        } else f += c;
      }
      fields.push(f.trim());
      if (quoted || fields.length !== 2 || !fields.every(Boolean))
        throw Error("Invalid journal CSV");
      rows.push(fields);
    }
    return rows;
  }
  const exact = (v) =>
    String(v || "")
      .normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
  function dictionary(rows) {
    const fixed = new Map(),
      loose = new Map();
    for (const [title, abbr] of rows) {
      fixed.set(exact(title), { title, abbr });
      const k = norm(title);
      if (!loose.has(k)) loose.set(k, new Set());
      loose.get(k).add(abbr);
    }
    return { fixed, loose };
  }
  function match(title, dict, custom, local) {
    const key = exact(title),
      entry = custom.get(key) || dict.fixed.get(key);
    if (entry) return entry.abbr;
    const options = dict.loose.get(norm(title));
    if (options) return options.size === 1 ? [...options][0] : "";
    const ranked = rank(title, new Map(), local);
    return ranked.length && ranked[0].count > (ranked[1]?.count || 0)
      ? ranked[0].abbr
      : "";
  }
  function doi(value) {
    return String(value || "")
      .trim()
      .replace(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)/i, "")
      .trim()
      .toLowerCase();
  }
  function letters(n) {
    let out = "";
    while (n > 0) {
      n--;
      out = String.fromCharCode(97 + (n % 26)) + out;
      n = Math.floor(n / 26);
    }
    return out;
  }
  function apa(value, convert) {
    // Keep markup out of the capitalization pass, including attributes with colons.
    const originalTags = value.match(/<[^>]+>/g) || [];
    let index = 0;
    const text = convert(value).replace(
      /<[^>]+>/g,
      (tag) => originalTags[index++] || tag,
    );
    return text.replace(
      /((?:^|[:：—!?！？。]|\.\s+|\s–\s)(?:[\s"'“‘«(\[]|<[^>]+>)*)(\p{Ll})|<[^>]+>/gu,
      (part, prefix, letter) => (letter ? prefix + letter.toUpperCase() : part),
    );
  }
  Zotero.UIE.journalModel = {
    doi,
    letters,
    apa,
    norm,
    index,
    rank,
    usesAbbr,
    parseCSV,
    exact,
    dictionary,
    match,
  };
})();
