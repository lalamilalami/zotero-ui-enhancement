const assert = require("node:assert/strict");
global.Zotero = { UIE: {} };
require("./src/content/scripts/board-model.js");
const m = Zotero.UIE.boardModel,
  b = m.blank("1.COLLECTION");
const papers = ["AAAAAAAA", "BBBBBBBB", "CCCCCCCC"].map((key, i) => ({
  key,
  title: "Title " + i,
  note: "Brief " + i,
  rating: i + 3,
  full: "Journal " + i,
  journal: "AMJ",
  status: i === 1 ? "reading" : "done",
  tags: ["T" + i],
}));
const [a, c, d] = papers.map((p) => p.key);
function topic(id, keys = [], field = "", value = "") {
  return {
    name: id,
    id,
    summary: "",
    closed: false,
    keys,
    field,
    value,
    color: "#abc123",
    x: 0,
    y: 0,
    w: 280,
    h: 200,
  };
}
b.groups = [topic("g1", [a, c]), topic("g2")];
const ids = (k) =>
  m
    .contents(b, papers)
    .get(k)
    .map((p) => p.key);
assert.deepEqual(ids(""), [d]);
m.move(b, [a, c], "g1", "g2", true);
m.move(b, [a, c], "g1", "g2", true);
assert.deepEqual(ids("g2"), [a, c]);
assert.deepEqual(ids("g1"), [a, c]);
m.move(b, [c], "g2", "g2", false, a);
assert.deepEqual(ids("g2"), [c, a]);
m.move(b, [a], "g2", "", false);
assert.deepEqual(ids("g2"), [c]);
assert.deepEqual(ids(""), [d]);
for (const [field, value] of Object.entries({
  title: "Title 1",
  note: "brief 1",
  journal: "journal 1",
  status: "/Reading",
  tag: "t1",
  rating: "4",
})) {
  b.groups[2] = topic("g3", [], field, value);
  assert.deepEqual(ids("g3"), field === "rating" ? [c, d] : [c]);
  assert.equal(m.move(b, [a], "g1", "g3"), false);
}
b.links = [{ from: "g1", to: "g2", label: "test" }];
assert.deepEqual(m.parse(JSON.stringify(b), b.scope), b);
b.links.push({
  from: "g1",
  to: "g2",
  fromSide: "right",
  toSide: "left",
  label: "边界条件",
});
assert.deepEqual(m.parse(JSON.stringify(b), b.scope), b);
for (const bad of [
  { links: [{ ...b.links[1], fromSide: "unknown" }] },
  { links: [{ ...b.links[1], to: "g1" }] },
  { scope: "2.COLLECTION" },
  { zoom: 0 },
  { groups: [b.groups[0], b.groups[0]] },
  { links: [{ from: "g1", to: "g9", label: "broken" }] },
  { inbox: { id: "g1" } },
])
  assert.throws(() => m.parse(JSON.stringify({ ...b, ...bad }), b.scope));
m.remove(b, "g1");
assert.deepEqual(b.links, []);
assert.deepEqual(ids(""), [a]);
console.log(
  "PASS memberships, multiselect, copy, deduplication, order, six rules, scope, layout validation and delete",
);
const refs = papers.map((p, i) => ({ ...p, i: { id: 10 + i } }));
const example = {
  groups: [
    { ...topic("g1", [d, a, "MISSING1"]), closed: true },
    topic("g2", [a, d]),
  ],
};
assert.deepEqual(m.listOrder(example, refs), [12, 10, 11]);
example.groups.unshift(topic("g3", [], "tag", "T1"));
assert.deepEqual(m.listOrder(example, refs), [11, 12, 10]);
assert.deepEqual(
  m.mergeListOrder([10, 91, 11, 12, 92], [11, 12, 10]),
  [11, 91, 12, 10, 92],
);
assert.equal(m.mergeListOrder([10, 11], [10, 12]), null);
assert.equal(m.mergeListOrder([10, 11], [11, 11]), null);
console.log(
  "PASS Group to List, smart, collapsed, duplicate, missing, unclassified and independent slots",
);
