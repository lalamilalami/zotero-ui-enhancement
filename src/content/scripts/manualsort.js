"use strict";
(() => {
  // package.json
  var config = {
    addonName: "UI enhancement",
    addonID: "ui-enhancement@local.zotero",
    addonRef: "manualsort",
    addonInstance: "UIEnhancementSort"
  };

  // src/hooks.ts
  async function onStartup() {
    addon.controller.start();
  }
  async function onMainWindowLoad(win) {
    addon.controller.registerWindow(win);
  }
  async function onMainWindowUnload(win) {
    addon.controller.unregisterWindow(win);
  }
  async function onShutdown() {
    addon.controller.stop();
    addon.alive = false;
    delete Zotero.UIEnhancementSort;
  }
  var hooks_default = { onStartup, onMainWindowLoad, onMainWindowUnload, onShutdown };

  // src/core/reorder.ts
  function reorderByDrop(currentOrder, draggedIDs, targetID, placement) {
    const current = uniqueIntegers(currentOrder);
    return reorderValuesByDrop(current, uniqueIntegers(draggedIDs), targetID, placement);
  }
  function reorderValuesByDrop(currentOrder, draggedValues, targetValue, placement) {
    const current = [...new Set(currentOrder)];
    const currentSet = new Set(current);
    const dragged = [...new Set(draggedValues)].filter((value) => currentSet.has(value));
    if (!dragged.length) return current;
    const draggedSet = new Set(dragged);
    if (targetValue !== null && draggedSet.has(targetValue)) return current;
    const remaining = current.filter((value) => !draggedSet.has(value));
    let insertionIndex = remaining.length;
    if (targetValue !== null && placement !== "end") {
      const targetIndex = remaining.indexOf(targetValue);
      if (targetIndex >= 0) {
        insertionIndex = targetIndex + (placement === "after" ? 1 : 0);
      }
    }
    return [
      ...remaining.slice(0, insertionIndex),
      ...dragged,
      ...remaining.slice(insertionIndex)
    ];
  }
  function topLevelItemIDs(rows) {
    return rows.filter((row) => row.level === 0 && Number.isInteger(row.ref?.id)).map((row) => row.ref.id);
  }
  function orderTreeRowGroups(rows, orderedItemIDs) {
    if (!rows.length) return [];
    const groups = [];
    for (const row of rows) {
      if (row.level === 0 || !groups.length) {
        groups.push([row]);
      } else {
        groups[groups.length - 1].push(row);
      }
    }
    const rank = new Map(uniqueIntegers(orderedItemIDs).map((id, index) => [id, index]));
    return groups.map((group, originalIndex) => ({
      group,
      originalIndex,
      rank: rank.get(group[0].ref?.id ?? -1) ?? Number.MAX_SAFE_INTEGER
    })).sort((a, b) => a.rank - b.rank || a.originalIndex - b.originalIndex).flatMap(({ group }) => group);
  }
  function uniqueIntegers(values) {
    return [...new Set(values.filter((value) => Number.isInteger(value) && value > 0))];
  }

  // src/zotero/collection-order-store.ts
  var CollectionOrderStore = class {
    constructor(db) {
      this.db = db;
    }
    async load(collectionID) {
      requirePositiveInteger(collectionID, "collectionID");
      const result = await this.db.queryAsync(
        "SELECT itemID FROM collectionItems WHERE collectionID=? ORDER BY orderIndex, itemID",
        [collectionID]
      );
      if (!Array.isArray(result)) return [];
      return result.map((row) => itemIDFromRow(row)).filter(
        (id) => typeof id === "number" && Number.isInteger(id) && id > 0
      );
    }
    async save(collectionID, orderedItemIDs, validate) {
      requirePositiveInteger(collectionID, "collectionID");
      const unique = [...new Set(orderedItemIDs)];
      if (unique.length !== orderedItemIDs.length || unique.some((itemID) => !Number.isInteger(itemID) || itemID <= 0)) {
        throw new Error("orderedItemIDs must contain unique positive integers");
      }
      await this.db.executeTransaction(async () => {
        if (validate) await validate(await this.load(collectionID));
        for (let orderIndex = 0; orderIndex < unique.length; orderIndex += 1) {
          await this.db.queryAsync(
            "UPDATE collectionItems SET orderIndex=? WHERE collectionID=? AND itemID=?",
            [orderIndex, collectionID, unique[orderIndex]]
          );
        }
      });
    }
  };
  function itemIDFromRow(row) {
    if (typeof row === "number") return row;
    if (!row || typeof row !== "object") return void 0;
    const value = row.itemID;
    return typeof value === "number" ? value : Number(value);
  }
  function requirePositiveInteger(value, name) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer`);
    }
  }

  // src/core/collection-tree-order.ts
  function directCollectionKeys(rows, parentIndex) {
    return directCollectionSubtrees(rows, parentIndex).map((group) => group.key);
  }
  function reorderDirectCollectionSubtrees(rows, parentIndex, orderedKeys) {
    const groups = directCollectionSubtrees(rows, parentIndex);
    if (groups.length < 2) return [...rows];
    const rank = new Map(
      [...new Set(orderedKeys.filter(Boolean))].map((key, index) => [key, index])
    );
    const sorted = [...groups].sort(
      (a, b) => (rank.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.key) ?? Number.MAX_SAFE_INTEGER) || a.originalIndex - b.originalIndex
    );
    const byStart = new Map(groups.map((group) => [group.start, group]));
    const result = [];
    let sortedIndex = 0;
    for (let index = 0; index < rows.length; ) {
      const group = byStart.get(index);
      if (!group) {
        result.push(rows[index]);
        index++;
        continue;
      }
      result.push(...sorted[sortedIndex++].rows);
      index = group.end;
    }
    return result;
  }
  function directCollectionSubtrees(rows, parentIndex) {
    const parent = rows[parentIndex];
    if (!parent || !Number.isInteger(parent.level)) return [];
    const childLevel = parent.level + 1;
    const groups = [];
    for (let index = parentIndex + 1; index < rows.length; ) {
      const row = rows[index];
      if (row.level <= parent.level) break;
      if (row.level !== childLevel || !row.isCollection?.() || !row.ref?.key) {
        index++;
        continue;
      }
      let end = index + 1;
      while (end < rows.length && rows[end].level > childLevel) end++;
      groups.push({
        start: index,
        end,
        key: row.ref.key,
        rows: rows.slice(index, end),
        originalIndex: groups.length
      });
      index = end;
    }
    return groups;
  }

  // src/zotero/collection-tree-order-store.ts
  var PREF_KEY = "extensions.zotero.manualsort.collectionOrders";
  var CollectionTreeOrderStore = class {
    constructor(prefs) {
      this.prefs = prefs;
    }
    cache;
    load(libraryID, parentKey) {
      const value = this.readAll()[scopeKey(libraryID, parentKey)];
      return Array.isArray(value) ? uniqueKeys(value) : [];
    }
    save(libraryID, parentKey, keys) {
      const all = this.readAll();
      all[scopeKey(libraryID, parentKey)] = uniqueKeys(keys);
      this.writeAll(all);
    }
    clear(libraryID, parentKey) {
      const all = this.readAll();
      delete all[scopeKey(libraryID, parentKey)];
      this.writeAll(all);
    }
    readAll() {
      if (this.cache) return this.cache;
      const raw = this.prefs?.get?.(PREF_KEY, true);
      if (!raw || typeof raw !== "string") return this.cache = {};
      try {
        const parsed = JSON.parse(raw);
        return this.cache = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return this.cache = {};
      }
    }
    writeAll(value) {
      this.cache = value;
      this.prefs?.set?.(PREF_KEY, JSON.stringify(value), true);
    }
  };
  function scopeKey(libraryID, parentKey) {
    return `${libraryID}:${parentKey || "ROOT"}`;
  }
  function uniqueKeys(values) {
    return [...new Set(values.filter((value) => typeof value === "string" && !!value))];
  }

  // src/zotero/collection-tree-sorter.ts
  var CollectionTreeSorter = class {
    constructor(ports = {}) {
      this.ports = ports;
      this.store = ports.collectionTreeStore ?? new CollectionTreeOrderStore(this.zotero?.Prefs);
    }
    started = false;
    patches = /* @__PURE__ */ new Map();
    pendingTimers = /* @__PURE__ */ new Map();
    store;
    start() {
      if (this.started) return;
      this.started = true;
      for (const win of this.zotero?.getMainWindows?.() ?? []) this.registerWindow(win);
    }
    stop() {
      this.started = false;
      for (const win of [...this.patches.keys(), ...this.pendingTimers.keys()]) {
        this.unregisterWindow(win);
      }
    }
    registerWindow(win) {
      if (!win?.document || this.patches.has(win) || this.pendingTimers.has(win)) return;
      if (this.tryInstall(win)) return;
      this.scheduleInstall(win, 0);
    }
    unregisterWindow(win) {
      const timer = this.pendingTimers.get(win);
      if (timer !== void 0) {
        win?.clearTimeout?.(timer);
        this.pendingTimers.delete(win);
      }
      const patch = this.patches.get(win);
      if (!patch) return;
      patch.tree._expandRow = patch.original.expandRow;
      if (patch.original.addSortedRow) patch.tree._addSortedRow = patch.original.addSortedRow;
      patch.tree.onDragStart = patch.original.onDragStart;
      patch.tree.onDragOver = patch.original.onDragOver;
      patch.tree.onDrop = patch.original.onDrop;
      patch.tree.onDragEnd = patch.original.onDragEnd;
      this.removeDropMarkers(win.document);
      this.patches.delete(win);
    }
    tryInstall(win) {
      const tree = win?.ZoteroPane?.collectionsView;
      if (!tree || !tree.domEl || typeof tree._expandRow !== "function" || typeof tree.onDragStart !== "function" || typeof tree.onDragOver !== "function" || typeof tree.onDrop !== "function") {
        return false;
      }
      const patch = {
        win,
        tree,
        original: {
          expandRow: tree._expandRow,
          addSortedRow: typeof tree._addSortedRow === "function" ? tree._addSortedRow : void 0,
          onDragStart: tree.onDragStart,
          onDragOver: tree.onDragOver,
          onDrop: tree.onDrop,
          onDragEnd: tree.onDragEnd
        }
      };
      tree._expandRow = async (...args) => {
        const result = await patch.original.expandRow.apply(tree, args);
        const rows = args[0] ?? tree._rows;
        const parentIndex = Number.isInteger(args[1]) ? args[1] : -1;
        if (parentIndex >= 0) this.applyOrderToParent(rows, parentIndex);
        return result;
      };
      if (patch.original.addSortedRow) {
        tree._addSortedRow = async (...args) => {
          const result = await patch.original.addSortedRow.apply(tree, args);
          if (args[0] === "collection") {
            const rowIndex = this.rowIndexByID(tree, `C${args[1]}`);
            const row = rowIndex >= 0 ? tree.getRow?.(rowIndex) : null;
            if (row?.isCollection?.()) {
              const parentID = integerOrNull(row.ref?.parentID);
              const parentIndex = this.rowIndexByID(
                tree,
                parentID === null ? `L${row.ref.libraryID}` : `C${parentID}`
              );
              if (parentIndex >= 0) {
                if (this.applyOrderToParent(tree._rows, parentIndex)) {
                  tree._refreshRowMap?.();
                  tree.tree?.invalidate?.();
                }
              }
            }
          }
          return result;
        };
      }
      tree.onDragStart = (event, index) => {
        const result = patch.original.onDragStart.call(tree, event, index);
        patch.drag = void 0;
        const row = tree.getRow?.(index);
        if (!this.canDragCollection(tree, row)) return result;
        const ref = row.ref;
        patch.drag = {
          sourceID: ref.id,
          sourceKey: ref.key,
          sourceRowID: String(row.id ?? `C${ref.id}`),
          libraryID: ref.libraryID,
          parentID: integerOrNull(ref.parentID),
          parentKey: stringOrNull(ref.parentKey)
        };
        return result;
      };
      tree.onDragOver = (event, index) => {
        const target = this.manualDropTarget(patch, event, index);
        if (!target) {
          if (patch.drag) {
            patch.drag.targetID = void 0;
            patch.drag.placement = void 0;
          }
          this.removeDropMarkers(win.document);
          return patch.original.onDragOver.call(tree, event, index);
        }
        patch.drag.targetID = target.row.ref.id;
        patch.drag.placement = target.placement;
        this.consumeDragEvent(event);
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        this.showDropMarker(event, target.placement);
        return false;
      };
      tree.onDrop = async (event, index) => {
        const target = this.manualDropTarget(patch, event, index);
        if (!target || patch.drag?.targetID !== target.row.ref.id || patch.drag?.placement !== target.placement) {
          return patch.original.onDrop.call(tree, event, index);
        }
        const drag = { ...patch.drag };
        this.consumeDragEvent(event);
        this.removeDropMarkers(win.document);
        patch.drag = void 0;
        const parentIndex = this.parentRowIndex(tree, drag);
        if (parentIndex < 0) {
          this.clearZoteroDragState();
          return false;
        }
        const current = directCollectionKeys(tree._rows ?? [], parentIndex);
        const reordered = reorderValuesByDrop(
          current,
          [drag.sourceKey],
          target.row.ref.key,
          target.placement
        );
        try {
          this.store.save(drag.libraryID, drag.parentKey, reordered);
        } catch (error) {
          this.logError("Could not save collection order", error);
          win?.alert?.(`\u4FDD\u5B58\u5206\u7C7B\u624B\u52A8\u987A\u5E8F\u5931\u8D25\uFF1A${errorMessage(error)}`);
          this.clearZoteroDragState();
          return false;
        }
        try {
          this.applyOrderToParent(tree._rows, parentIndex);
          tree._refreshRowMap?.();
          tree.tree?.invalidate?.();
        } catch (error) {
          this.logError("Collection order was saved but the tree could not be refreshed", error);
        }
        try {
          this.restoreSelection(tree, drag.sourceRowID);
        } catch (error) {
          this.logError("Collection order was saved but selection could not be restored", error);
        }
        this.clearZoteroDragState();
        return false;
      };
      tree.onDragEnd = (...args) => {
        patch.drag = void 0;
        this.removeDropMarkers(win.document);
        return patch.original.onDragEnd.apply(tree, args);
      };
      this.patches.set(win, patch);
      const selected = tree.getSelectedRows?.() ?? [];
      const focused = tree.selection?.focused >= 0 ? tree.getRow(tree.selection.focused)?.id : null;
      if (selected.length <= 1) this.applyAllOrders(tree);
      if (selected.length <= 1 && focused) this.restoreSelection(tree, focused);
      return true;
    }
    scheduleInstall(win, attempt) {
      if (!this.started || attempt >= 40 || typeof win?.setTimeout !== "function") return;
      const timer = win.setTimeout(() => {
        this.pendingTimers.delete(win);
        if (!this.tryInstall(win)) this.scheduleInstall(win, attempt + 1);
      }, 100);
      this.pendingTimers.set(win, timer);
    }
    applyAllOrders(tree) {
      const rows = tree._rows;
      if (!Array.isArray(rows)) return;
      let changed = false;
      for (let index = 0; index < rows.length; index++) {
        if (this.parentScope(rows[index]) && this.applyOrderToParent(rows, index)) {
          changed = true;
        }
      }
      if (changed) {
        tree._refreshRowMap?.();
        tree.tree?.invalidate?.();
      }
    }
    applyOrderToParent(rows, parentIndex) {
      const scope = this.parentScope(rows[parentIndex]);
      if (!scope) return false;
      const mode=this.zotero.UIE?.get("sort")||"off";
      let stored;
      if(mode==="off")stored=this.store.load(scope.libraryID, scope.parentKey);
      else {
        const entries=directCollectionSubtrees(rows,parentIndex).map(g=>g.rows[0].ref);
        const count=c=>{try{return c.getChildItems(true,false).length}catch{return 0}};
        const byName=(a,b)=>String(a.name).localeCompare(String(b.name),undefined,{numeric:true,sensitivity:"base"});
        const counts=new Map();
        if(mode==="few"||mode==="many")for(const c of entries)counts.set(c.key,count(c));
        stored=entries.sort((a,b)=>counts.size?
         ((counts.get(a.key)-counts.get(b.key))*(mode==="few"?1:-1)||byName(a,b)):
         byName(a,b)*(mode==="za"?-1:1)).map(c=>c.key);
      }
      if (!stored.length) return false;
      const reordered = reorderDirectCollectionSubtrees(rows, parentIndex, stored);
      if (reordered.every((row, index) => row === rows[index])) return false;
      rows.splice(0, rows.length, ...reordered);
      return true;
    }
    parentScope(row) {
      if (row?.isCollection?.()) {
        return {
          libraryID: Number(row.ref?.libraryID),
          parentKey: stringOrNull(row.ref?.key)
        };
      }
      if (row?.isLibrary?.(true)) {
        return { libraryID: Number(row.ref?.libraryID), parentKey: null };
      }
      return null;
    }
    canDragCollection(tree, row) {
      if ((this.zotero.UIE?.get("sort")||"off")!=="off") return false;
      return !!row?.isCollection?.() && row.editable !== false && Number.isInteger(row.ref?.id) && typeof row.ref?.key === "string" && Number.isInteger(row.ref?.libraryID) && (typeof tree._isFilterEmpty !== "function" || tree._isFilterEmpty());
    }
    manualDropTarget(patch, event, index) {
      const drag = patch.drag;
      const row = patch.tree.getRow?.(index);
      const placement = this.collectionDropPlacement(event);
      if (!drag || !placement || !this.canDragCollection(patch.tree, row)) return null;
      if (row.ref.id === drag.sourceID || row.ref.libraryID !== drag.libraryID) return null;
      if (integerOrNull(row.ref.parentID) !== drag.parentID) return null;
      if (stringOrNull(row.ref.parentKey) !== drag.parentKey) return null;
      return { row, placement };
    }
    collectionDropPlacement(event) {
      const target = event.currentTarget;
      const rect = target?.getBoundingClientRect?.();
      if (!rect || !rect.height) return null;
      const offset = event.clientY - rect.top;
      if (offset < rect.height / 3) return "before";
      if (offset > rect.height * 2 / 3) return "after";
      return null;
    }
    parentRowIndex(tree, drag) {
      const parentRowID = drag.parentID === null ? `L${drag.libraryID}` : `C${drag.parentID}`;
      return this.rowIndexByID(tree, parentRowID);
    }
    rowIndexByID(tree, rowID) {
      const mapped = tree._rowMap?.[rowID] ?? tree._rowMap?.get?.(rowID);
      if (Number.isInteger(mapped)) return mapped;
      return (tree._rows ?? []).findIndex((row) => String(row.id) === rowID);
    }
    restoreSelection(tree, rowID) {
      const selectedIndex = this.rowIndexByID(tree, rowID);
      if (selectedIndex < 0) return;
      const selection = tree.selection;
      if (typeof selection?.select === "function") {
        const wasSuppressed = selection.selectEventsSuppressed;
        try {
          selection.selectEventsSuppressed = true;
          selection.select(selectedIndex);
        } finally {
          selection.selectEventsSuppressed = wasSuppressed;
        }
      }
      tree.ensureRowIsVisible?.(selectedIndex);
    }
    consumeDragEvent(event) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    }
    showDropMarker(event, placement) {
      const target = event.currentTarget;
      const doc = target?.ownerDocument;
      if (!doc || !target?.appendChild) return;
      this.removeDropMarkers(doc);
      const marker = doc.createElement("span");
      marker.className = `zms-collection-drop-marker drop-${placement}`;
      marker.setAttribute("aria-hidden", "true");
      marker.setAttribute(
        "style",
        `position:absolute;left:8px;right:4px;${placement === "before" ? "top" : "bottom"}:-1px;height:2px;background:var(--accent-blue,#0060df);pointer-events:none;z-index:10;`
      );
      target.appendChild(marker);
    }
    removeDropMarkers(doc) {
      doc.querySelectorAll?.(".zms-collection-drop-marker").forEach((node) => node.remove());
    }
    clearZoteroDragState() {
      if (!this.zotero?.DragDrop) return;
      this.zotero.DragDrop.currentDragSource = null;
      this.zotero.DragDrop.currentOrientation = 0;
    }
    logError(message, error) {
      this.zotero?.debug?.(`[Manual Sort] ${message}: ${errorMessage(error)}`);
    }
    get zotero() {
      return this.ports.zotero ?? globalThis.Zotero;
    }
  };
  function integerOrNull(value) {
    return Number.isInteger(value) ? value : null;
  }
  function stringOrNull(value) {
    return typeof value === "string" && value ? value : null;
  }
  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  // src/zotero/manual-sort-controller.ts
  var ManualSortController = class {
    constructor(ports = {}) {
      this.ports = ports;
      const db = ports.db ?? this.zotero?.DB;
      this.store = ports.store ?? new CollectionOrderStore(db);
      this.collectionTreeSorter = ports.collectionTreeSorter ?? new CollectionTreeSorter(ports);
    }
    // Measure the full row even with sorting disabled. Nested title spans
    // are much smaller than the row and give ambiguous drag orientations.
    nativeRoutes = new Map();
    routeTimers = new Map();
    watchWindow(win,attempt=0) {
      const view=win?.ZoteroPane?.itemsView;
      if(!view?.onDragOver || !view.domEl){
        if(win?.setTimeout && attempt<80 && !this.routeTimers.has(win)){
          this.routeTimers.set(win,win.setTimeout(()=>{
            this.routeTimers.delete(win);
            this.watchWindow(win,attempt+1);
          },125));
        }
        return;
      }
      if(this.nativeRoutes.get(win)?.view===view)return;
      this.unwatchWindow(win);
      const original=view.onDragOver;
      const wrapped=(event,index)=>{
        const target=event.currentTarget;
        if(index<0 || !target?.getBoundingClientRect) return original.call(view,event,index);
        const box=target.getBoundingClientRect();
        if(!box.height)return original.call(view,event,index);
        const offset=event.clientY-box.top;
        const edge=Math.min(7,box.height/6);
        const atEdge=offset<=edge || offset>=box.height-edge;
        const transfer=event.dataTransfer;
        const types=Array.from(transfer?.types??[]);
        const internal=types.includes("zotero/item");
        const file=types.includes("application/x-moz-file") || types.includes("Files");
        if(!internal && !file)return original.call(view,event,index);
        let children=false;
        if(internal && atEdge) {
          try {
            const data=this.zotero.DragDrop.getDataFromDataTransfer(transfer);
            const items=data?.dataType==="zotero/item" ? this.zotero.Items.get(data.data) : [];
            children=items.length>0 && items.every(i=>i.parentItemID && (i.isAttachment()||i.isNote()));
          } catch(e) { /* Native validation handles unreadable drags. */ }
        }
        // Route a child dragged to a row boundary through Zotero's own
        // blank-space handler, including its library and type checks.
        const detach=children && view.collectionTreeRows?.length===1 &&
          (view.collectionTreeRows[0].isCollection?.() || view.collectionTreeRows[0].isLibrary?.(true));
        const y=box.top+(atEdge ? (offset<=edge ? 0 : box.height) : box.height/2);
        const hit=new Proxy(event,{get(source,key){
          if(key==="target")return target;
          if(key==="clientY")return y;
          const v=Reflect.get(source,key,source);
          return typeof v==="function"?v.bind(source):v;
        }});
        const result=original.call(view,hit,detach?-1:index);
        if(detach && this.zotero.DragDrop.currentDropEffect==="move")view._setDropRow?.(index);
        return result;
      };
      this.nativeRoutes.set(win,{view,original,wrapped});
      view.onDragOver=wrapped;
    }
    unwatchWindow(win){
      const route=this.nativeRoutes.get(win);
      if(route && route.view.onDragOver===route.wrapped)route.view.onDragOver=route.original;
      this.nativeRoutes.delete(win);
      if(this.routeTimers.has(win))win.clearTimeout(this.routeTimers.get(win));
      this.routeTimers.delete(win);
    }
    started = false;
    patches = /* @__PURE__ */ new Map();
    pendingTimers = /* @__PURE__ */ new Map();
    store;
    collectionTreeSorter;
    start() {
      if (this.started) return;
      this.started = true;
      this.collectionTreeSorter.start();
      for (const win of this.zotero?.getMainWindows?.() ?? []) {
        this.registerWindow(win);
      }
    }
    stop() {
      this.started = false;
      this.collectionTreeSorter.stop();
      for (const win of [...this.patches.keys(), ...this.pendingTimers.keys()]) {
        this.unregisterWindow(win);
      }
    }
    registerWindow(win) {
      this.collectionTreeSorter.registerWindow(win);
      if (!win?.document || this.patches.has(win) || this.pendingTimers.has(win)) return;
      if (this.tryInstall(win)) return;
      this.scheduleInstall(win, 0);
    }
    unregisterWindow(win) {
      this.collectionTreeSorter.unregisterWindow(win);
      const timer = this.pendingTimers.get(win);
      if (timer !== void 0) {
        win?.clearTimeout?.(timer);
        this.pendingTimers.delete(win);
      }
      const patch = this.patches.get(win);
      if (!patch) return;
      const { tree, original } = patch;
      patch.disposed = true;
      if (patch.provider && patch.provider._sort === patch.wrappedSort) {
        patch.provider._sort = patch.nativeSort;
      }
      tree.sort = original.sort;
      tree[patch.viewChangeMethod] = original.viewChange;
      tree.onDragStart = original.onDragStart;
      tree.onDragOver = original.onDragOver;
      tree.onDrop = original.onDrop;
      tree.onDragEnd = original.onDragEnd;
      win.removeEventListener?.("dragend", patch.clearDrag, true);
      tree.domEl?.removeEventListener?.("click", patch.onHeaderClick, true);
      this.removeDropMarkers(win.document);
      this.removeMenu(patch.menu);
      this.patches.delete(win);
    }
    async restoreManualOrder(win) {
      const patch = this.patches.get(win);
      if (!patch || !this.canShowManualOrder(patch)) return;
      patch.manualActive = true;
      await this.applyManualOrder(patch);
    }
    async saveCurrentOrder(win) {
      const patch = this.patches.get(win);
      if (!patch || !this.canReorder(patch)) return;
      const collectionID = this.collectionID(patch.tree);
      const ids = topLevelItemIDs(this.itemRows(patch.tree));
      await this.store.save(collectionID, ids);
      patch.manualActive = true;
      await this.applyManualOrder(patch);
      this.showProgress(win, "\u5DF2\u4FDD\u5B58\u5F53\u524D\u663E\u793A\u987A\u5E8F");
    }
    tryInstall(win) {
      const tree = win?.ZoteroPane?.itemsView;
      if (!tree || typeof tree.sort !== "function" || !tree.domEl) return false;
      this.watchWindow(win);
      const viewChangeMethod = typeof tree.changeCollectionTreeRows === "function" ? "changeCollectionTreeRows" : "changeCollectionTreeRow";
      if (typeof tree[viewChangeMethod] !== "function") return false;
      const patch = {
        win,
        tree,
        manualActive: this.isCollectionView(tree),
        viewChangeMethod,
        original: {
          sort: tree.sort,
          viewChange: tree[viewChangeMethod],
          onDragStart: tree.onDragStart,
          onDragOver: tree.onDragOver,
          onDrop: tree.onDrop,
          onDragEnd: tree.onDragEnd
        },
        onHeaderClick: () => void 0
      };
      // Zotero 10 refreshes edited items synchronously inside the row provider.
      // Restore groups before Zotero remaps the selection and emits its update.
      const provider = tree.rowProvider ?? tree;
      if (typeof provider._sort === "function") {
        patch.provider = provider;
        patch.nativeSort = provider._sort;
        patch.wrappedSort = function (...args) {
          const result = patch.nativeSort.apply(this, args);
          if (!patch.disposed && patch.manualActive && patch.order &&
              patch.order.collectionID === controller.collectionID(tree) &&
              controller.canShowManualOrder(patch)) {
            controller.restoreGroups(tree, patch.order.ids);
          }
          return result;
        };
        const controller = this;
        provider._sort = patch.wrappedSort;
      }
      tree.sort = async (...args) => {
        if (patch.manualActive && this.canShowManualOrder(patch)) {
          await this.applyManualOrder(patch);
          return;
        }
        return patch.original.sort.apply(tree, args);
      };
      tree[viewChangeMethod] = async (...args) => {
        patch.manualActive = false;
        patch.order = null;
        patch.drag = void 0;
        const result = await patch.original.viewChange.apply(tree, args);
        if (patch.disposed) return result;
        patch.manualActive = this.isCollectionView(tree);
        if (patch.manualActive) await this.applyManualOrder(patch);
        return result;
      };
      tree.onDragStart = (event, index) => {
        const result = patch.original.onDragStart.call(tree, event, index);
        patch.drag = void 0;
        if (!this.canReorder(patch) || tree.getLevel?.(index) !== 0) return result;
        const draggedIDs = this.selectedTopLevelIDs(tree);
        if (!draggedIDs.length) return result;
        const selected = tree.getSelectedItems?.() ?? [];
        if (selected.length && selected.length !== draggedIDs.length) return result;
        const canAttach = selected.length > 0 && selected.every(
          item => item.isAttachment?.() || item.isNote?.()
        );
        patch.drag = {
          collectionID: this.collectionID(tree),
          draggedIDs, canAttach,
          placement: "after"
        };
        return result;
      };
      tree.onDragOver = (event, row) => {
        if (!this.isManualDrag(patch, row, event)) {
          this.removeDropMarkers(win.document);
          return patch.original.onDragOver.call(tree, event, row);
        }
        tree._clearDropIndicator?.();
        patch.drag.placement = row < 0 ? "end" : this.dropPlacement(event);
        this.consumeDragEvent(event);
        if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
        this.showDropMarker(event, patch.drag.placement);
        return false;
      };
      tree.onDrop = async (event, row) => {
        if (!this.isManualDrag(patch, row, event)) {
          this.removeDropMarkers(win.document);
          patch.drag = void 0;
          return patch.original.onDrop.call(tree, event, row);
        }
        const drag = { ...patch.drag, draggedIDs: [...patch.drag.draggedIDs] };
        this.consumeDragEvent(event);
        this.removeDropMarkers(win.document);
        patch.drag = void 0;
        patch.manualActive = true;
        try {
          const current = topLevelItemIDs(this.itemRows(tree));
          const targetID = row < 0 ? null : this.rowItemID(tree, row);
          const reordered = reorderByDrop(current, drag.draggedIDs, targetID, drag.placement);
          await this.store.save(drag.collectionID, reordered);
          await this.applyManualOrder(patch);
          await tree.selectItems?.(drag.draggedIDs, false, true);
          this.clearZoteroDragState();
        } catch (error) {
          this.logError("Could not save manual order", error);
          win?.alert?.(`\u4FDD\u5B58\u624B\u52A8\u987A\u5E8F\u5931\u8D25\uFF1A${errorMessage2(error)}`);
        }
        return false;
      };
      tree.onDragEnd = (...args) => {
        patch.drag = void 0;
        this.removeDropMarkers(win.document);
        return patch.original.onDragEnd.apply(tree, args);
      };
      patch.onHeaderClick = (event) => {
        const target = event.target;
        if (target?.closest?.(".virtualized-table-header")) {
          patch.manualActive = false;
        }
      };
      patch.clearDrag = () => { patch.drag = void 0; this.removeDropMarkers(win.document); };
      win.addEventListener?.("dragend", patch.clearDrag, true);
      tree.domEl.addEventListener("click", patch.onHeaderClick, true);
      patch.menu = this.installCollectionMenu(win);
      this.patches.set(win, patch);
      if (patch.manualActive) void this.applyManualOrder(patch);
      return true;
    }
    scheduleInstall(win, attempt) {
      if (!this.started || attempt >= 40 || typeof win?.setTimeout !== "function") return;
      const timer = win.setTimeout(() => {
        this.pendingTimers.delete(win);
        if (!this.tryInstall(win)) this.scheduleInstall(win, attempt + 1);
      }, 100);
      this.pendingTimers.set(win, timer);
    }
    async applyManualOrder(patch) {
      if (patch.disposed || !this.canShowManualOrder(patch)) return;
      const collectionID = this.collectionID(patch.tree);
      const request = patch.request = (patch.request ?? 0) + 1;
      const orderedIDs = await this.store.load(collectionID);
      if (patch.disposed || request !== patch.request || !patch.manualActive ||
          !this.canShowManualOrder(patch) || collectionID !== this.collectionID(patch.tree)) return;
      patch.order = { collectionID, ids: orderedIDs };
      const selected = patch.tree.getSelectedItems?.(true) ?? [];
      if (!this.restoreGroups(patch.tree, orderedIDs)) return;
      if (selected.length) await patch.tree.selectItems?.(selected, true, true);
      if (typeof patch.tree.invalidateRowCache === "function") {
        patch.tree.invalidateRowCache(true);
      } else {
        patch.tree._rowCache = {};
      }
      patch.tree.tree?.invalidate?.();
    }
    restoreGroups(tree, ids) {
      const rows = this.itemRows(tree);
      const sorted = orderTreeRowGroups(rows, ids);
      if (sorted.every((row, i) => row === rows[i])) return false;
      for (let i = 0; i < rows.length; i++) rows[i] = sorted[i];
      if (tree.rowProvider?.refreshRowMap) tree.rowProvider.refreshRowMap();
      else tree._refreshRowMap?.();
      return true;
    }
    selectedTopLevelIDs(tree) {
      return this.itemRows(tree).map((row, index) => ({ row, index })).filter(({ row, index }) => row.level === 0 && tree.selection?.isSelected?.(index)).map(({ row }) => row.ref?.id).filter((id) => Number.isInteger(id));
    }
    isManualDrag(patch, row, event) {
      const types = Array.from(event.dataTransfer?.types ?? []);
      if (types.length && !types.includes("zotero/item")) return false;
      if (!patch.drag) return false;
      const data = event.dataTransfer?.getData?.("zotero/item");
      if (data && data.split(",").some(id => !patch.drag.draggedIDs.includes(Number(id)))) return false;
      // The center of a regular item belongs to Zotero's
      // native attachment/note handler. Edges still allow reordering.
      if (patch.drag?.canAttach && row >= 0 && patch.tree.getRow(row)?.ref?.isRegularItem?.()) {
        const rect = event.currentTarget?.getBoundingClientRect?.();
        if (!rect?.height || !Number.isFinite(event.clientY)) return false;
        const edge = Math.min(7, rect.height / 6);
        const offset = event.clientY - rect.top;
        if (offset > edge && offset < rect.height-edge) return false;
      }
      if (!patch.drag || !this.canReorder(patch)) return false;
      if (patch.drag.collectionID !== this.collectionID(patch.tree)) return false;
      return row < 0 || patch.tree.getLevel?.(row) === 0;
    }
    isCollectionView(tree) {
      return !!this.activeCollectionTreeRow(tree)?.isCollection?.();
    }
    canShowManualOrder(patch) {
      if (!this.isCollectionView(patch.tree)) return false;
      return !this.zotero?.Prefs?.get?.("recursiveCollections");
    }
    canReorder(patch) {
      if (!this.canShowManualOrder(patch)) return false;
      if (this.activeCollectionTreeRow(patch.tree)?.editable === false) return false;
      const scope = this.activeCollectionTreeRow(patch.tree);
      if (scope?.tags?.size || scope?.advancedSearch) return false;
      return !this.quickSearchValue(patch.win, patch.tree);
    }
    collectionID(tree) {
      return Number(this.activeCollectionTreeRow(tree)?.ref?.id ?? 0);
    }
    quickSearchValue(win, tree) {
      const search = win?.document?.getElementById?.("zotero-tb-search");
      const textboxValue = String(search?.value ?? search?.searchTextbox?.value ?? "").trim();
      return textboxValue || String(this.activeCollectionTreeRow(tree)?.searchText ?? "").trim();
    }
    itemRows(tree) {
      const rows = tree?.rowProvider?.rows ?? tree?._rows;
      return Array.isArray(rows) ? rows : [];
    }
    activeCollectionTreeRow(tree) {
      const rows = tree?.collectionTreeRows;
      if (Array.isArray(rows)) return rows.length === 1 ? rows[0] : null;
      return tree?.collectionTreeRow ?? null;
    }
    rowItemID(tree, row) {
      const value = tree.getRow?.(row)?.ref?.id;
      return Number.isInteger(value) ? value : null;
    }
    dropPlacement(event) {
      const target = event.currentTarget;
      const rect = target?.getBoundingClientRect?.();
      if (!rect || !rect.height) return "after";
      return event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    }
    consumeDragEvent(event) {
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
    }
    showDropMarker(event, placement) {
      const doc = event.currentTarget?.ownerDocument;
      if (!doc) return;
      this.removeDropMarkers(doc);
      if (placement === "end") return;
      const target = event.currentTarget;
      if (!target?.appendChild) return;
      const marker = doc.createElement("span");
      marker.className = `zms-drop-marker ${placement === "before" ? "drop-before" : "drop-after"}`;
      marker.setAttribute("aria-hidden", "true");
      target.appendChild(marker);
    }
    removeDropMarkers(doc) {
      doc.querySelectorAll?.(".zms-drop-marker").forEach((node) => node.remove());
    }
    clearZoteroDragState() {
      if (!this.zotero?.DragDrop) return;
      this.zotero.DragDrop.currentDragSource = null;
      this.zotero.DragDrop.currentOrientation = 0;
    }
    installCollectionMenu(win) {
      const doc = win.document;
      const menu = doc.getElementById?.("zotero-collectionmenu");
      if (!menu) return void 0;
      doc.querySelectorAll("#zms-restore-manual-order,#zms-save-current-order").forEach((node) => node.remove());
      const restore = this.createMenuItem(doc, "zms-restore-manual-order", "\u6309\u624B\u52A8\u987A\u5E8F\u663E\u793A");
      const saveCurrent = this.createMenuItem(doc, "zms-save-current-order", "\u5C06\u5F53\u524D\u663E\u793A\u987A\u5E8F\u4FDD\u5B58\u4E3A\u624B\u52A8\u987A\u5E8F");
      const onPopupShowing = () => {
        const patch = this.patches.get(win);
        const visible = !!patch && this.canShowManualOrder(patch);
        setHidden(restore, !visible);
        setHidden(saveCurrent, !visible);
        saveCurrent.toggleAttribute("disabled", !patch || !this.canReorder(patch));
      };
      const onRestore = () => void this.runMenuAction(win, () => this.restoreManualOrder(win));
      const onSaveCurrent = () => void this.runMenuAction(win, () => this.saveCurrentOrder(win));
      restore.addEventListener("command", onRestore);
      saveCurrent.addEventListener("command", onSaveCurrent);
      menu.addEventListener("popupshowing", onPopupShowing);
      menu.appendChild(restore);
      menu.appendChild(saveCurrent);
      return { menu, restore, saveCurrent, onPopupShowing, onRestore, onSaveCurrent };
    }
    removeMenu(menu) {
      if (!menu) return;
      menu.menu.removeEventListener("popupshowing", menu.onPopupShowing);
      menu.restore.removeEventListener("command", menu.onRestore);
      menu.saveCurrent.removeEventListener("command", menu.onSaveCurrent);
      menu.restore.remove();
      menu.saveCurrent.remove();
    }
    createMenuItem(doc, id, label) {
      const createXul = doc.createXULElement;
      const item = createXul ? createXul.call(doc, "menuitem") : doc.createElement("menuitem");
      item.id = id;
      item.textContent = label;
      item.setAttribute("label", label);
      return item;
    }
    showProgress(win, message) {
      const ProgressWindow = this.zotero?.ProgressWindow;
      if (typeof ProgressWindow !== "function") return;
      try {
        const progress = new ProgressWindow({ window: win });
        progress.changeHeadline("UI enhancement");
        progress.addDescription(message);
        progress.show();
        progress.startCloseTimer(1800);
      } catch (error) {
        this.logError("Could not show progress window", error);
      }
    }
    async runMenuAction(win, action) {
      try {
        await action();
      } catch (error) {
        this.logError("Collection menu command failed", error);
        win?.alert?.(`\u624B\u52A8\u6392\u5E8F\u64CD\u4F5C\u5931\u8D25\uFF1A${errorMessage2(error)}`);
      }
    }
    logError(message, error) {
      this.zotero?.debug?.(`[Manual Sort] ${message}: ${errorMessage2(error)}`);
    }
    get zotero() {
      return this.ports.zotero ?? globalThis.Zotero;
    }
  };
  function setHidden(item, hidden) {
    item.hidden = hidden;
    item.toggleAttribute("hidden", hidden);
  }
  function errorMessage2(error) {
    return error instanceof Error ? error.message : String(error);
  }

  // src/addon.ts
  var Addon = class {
    controller;
    hooks = hooks_default;
    alive = true;
    constructor() {
      this.controller = new ManualSortController();
    }
  };

  // src/index.ts
  var instance = new Addon();
  _globalThis.addon = instance;
  Zotero[config.addonInstance] = instance;
})();
