const fs = require("node:fs");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
global.Zotero = { UIE: {} };
require("./src/content/scripts/journal-model.js");
const m = Zotero.UIE.journalModel;
const rows = m.parseCSV(fs.readFileSync("src/content/journals.csv", "utf8"));
const dict = m.dictionary(rows);
assert.equal(rows.length, 3518);
assert.equal(dict.fixed.size, 3516);
assert.deepEqual(m.parseCSV('name,abbr\n"Research, ""Design""",RD'), [
  ['Research, "Design"', "RD"],
]);
const title = "Academy of Management Journal";
const local = m.index([
  [title, "AMJ", 149],
  [title, "Other", 26],
  [title, title, 3],
  ["Journal A", "JA", 3],
  ["Journal A", "J.A.", 3],
]);
const map = new Map();
assert.equal(m.match(title, dict, map, local), "AMJ");
assert.equal(
  m.match("  ACADEMY  OF management JOURNAL ", dict, map, local),
  "AMJ",
);
assert.equal(m.match("Journal A", m.dictionary([]), map, local), "");
assert.equal(m.match("Unknown", dict, map, local), "");
assert.equal(
  m.match(
    "test & data",
    m.dictionary([
      ["test and data", "TD"],
      ["test-and-data", "TA"],
    ]),
    map,
    local,
  ),
  "",
);
assert.equal(
  m.match(title, dict, m.dictionary([[title, "CUSTOM"]]).fixed, local),
  "CUSTOM",
);
assert.deepEqual(
  m.rank(title, m.index(rows), local).map((r) => r.count),
  [149, 26],
);
for (const formula of [
  'journal("abbrev+auto").lower',
  "journal('abbrev')",
  "journal()",
  "journal.lower",
  "journalAbbreviation",
  'field("journalAbbreviation")',
])
  assert(m.usesAbbr(formula), formula);
for (const formula of [
  "auth.lower + year",
  'journal("full")',
  'journal("off")',
  'journal("auto")',
  '"journal"',
  '"journalAbbreviation"',
  "journaltitle",
])
  assert(!m.usesAbbr(formula), formula);
const manifest = require("./src/manifest.json"),
  app = manifest.applications.zotero;
const [u] = require("./updates.json").addons[app.id].updates;
assert.equal(u.version, manifest.version);
const file = "UI-enhancement-" + manifest.version + ".xpi";
assert.equal(new URL(file, app.update_url).href, u.update_link);
assert.equal(
  u.update_hash,
  "sha256:" +
    crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
);
console.log(
  "PASS journal CSV, frequency, overrides, ambiguity, template detection, update URL and SHA-256",
);

for (const [text, expected] of [
  ["why voice: a theory—new evidence", "Why voice: A theory—New evidence"],
  ["work-family conflict: “what now?”", "Work-family conflict: “What now?”"],
  ["<i>work</i> – <b>more</b> HRM", "<i>Work</i> – <b>More</b> HRM"],
  ["APA: <i>an</i> example? yes! still", "APA: <i>An</i> example? Yes! Still"],
  ["研究：theory—practice", "研究：Theory—Practice"],
  ["A 1:2 ratio and 2010–2015", "A 1:2 ratio and 2010–2015"],
  ["", ""],
]) {
  const converted = m.apa(text, (x) => x);
  assert.equal(converted, expected);
  assert.equal(
    m.apa(converted, (x) => x),
    converted,
  );
}
assert.equal(
  m.doi(" https://doi.org/10.1234/TEST "),
  m.doi("doi: 10.1234/test"),
);
assert.notEqual(m.doi("10.1234/a"), m.doi("10.1234/ab"));
assert.deepEqual([1, 2, 3, 26, 27, 28, 52, 53].map(m.letters), [
  "a",
  "b",
  "c",
  "z",
  "aa",
  "ab",
  "az",
  "ba",
]);
console.log(
  "PASS APA punctuation, markup, DOI normalization and alphabetic suffixes",
);
