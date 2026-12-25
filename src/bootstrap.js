/* eslint-disable no-undef */

var chromeHandle, sortObserver, sorting;
var sortKey = "extensions.zotero.dualtitle.enableManualSorting";

function syncSorting() {
  const controller = sorting.controller;
  const auto = Zotero.UIE.get("sort") !== "off";
  if (Zotero.Prefs.get(sortKey, true)) {
    controller.start();
  } else if (controller.started) {
    const views = [...controller.patches.values()];
    const collections = [...controller.collectionTreeSorter.patches.values()];
    controller.stop();
    for (const {tree, manualActive} of views) {
      if (manualActive) Promise.resolve(tree.sort()).catch(e => Zotero.logError(e));
    }
    if (!auto) for (const {tree} of collections) {
      restoreCollections(tree).catch(e => Zotero.logError(e));
    }
  }
  const sorter=controller.collectionTreeSorter;
  if (auto) sorter.start();
  else if (!controller.started) sorter.stop();
}
function changeCollectionSort(){
  syncSorting();
  for(const win of Zotero.getMainWindows()){
    const tree=win.ZoteroPane?.collectionsView;
    if(!tree)continue;
    if(Zotero.UIE.get("sort")==="off")restoreCollections(tree).catch(e=>Zotero.logError(e));
    else Zotero.UIE.resort(tree);
  }
}
async function restoreCollections(tree) {
  const selected = tree.getSelectedRows?.() ?? [];
  if (selected.length > 1 || !tree.reload || !tree.selection) return;
  const id = selected[0]?.id ?? tree.getRow(tree.selection.focused)?.id;
  if (!id) return;
  const suppressed = tree.selection.selectEventsSuppressed;
  try {
    await tree.reload();
    await tree.selectByID(id, false);
  } finally {
    tree.selection.selectEventsSuppressed = suppressed;
  }
}

function install(data, reason) {}

async function startup({ id, version, resourceURI, rootURI }, reason) {
  if (!rootURI) {
    rootURI = resourceURI.spec;
  }

  var aomStartup = Components.classes[
    "@mozilla.org/addons/addon-manager-startup;1"
  ].getService(Components.interfaces.amIAddonManagerStartup);
  var manifestURI = Services.io.newURI(rootURI + "manifest.json");
  chromeHandle = aomStartup.registerChrome(manifestURI, [
    ["content", "dualtitle", rootURI + "content/"],
  ]);

  // 加载 prefs.js — 注册默认偏好值
  // 必须在加载主脚本前完成，以便偏好面板的 preference 绑定能读到默认值
  try {
    const prefsCtx = {
      pref: (key, value) => {
        // prefs.js 中 pref("enableDualTitle", true) 使用短名
        // Zotero 期望完整 key：extensions.zotero.<addonRef>.<key>
        const fullKey = key.startsWith("extensions.zotero.")
          ? key
          : `extensions.zotero.dualtitle.${key}`;
        // 仅当未设置时写入默认值，避免覆盖用户已有设置
        try {
          const existing = Zotero.Prefs.get(fullKey, true);
          if (existing === undefined || existing === null) {
            Zotero.Prefs.set(fullKey, value, true);
          }
        } catch (e) {
          Zotero.Prefs.set(fullKey, value, true);
        }
      },
    };
    prefsCtx._globalThis = prefsCtx;
    Services.scriptloader.loadSubScript(`${rootURI}prefs.js`, prefsCtx);

    // 修复：如果 rowHeightMultiplier 之前被存储为 INT 类型（旧版本），
    // 清除旧值并以 STRING 类型重新设置，避免 setIntPref 截断小数
    try {
      const rhmKey = `extensions.zotero.dualtitle.rowHeightMultiplier`;
      const prefType = Services.prefs.getPrefType(rhmKey);
      if (prefType === Services.prefs.PREF_INT) {
        // 旧版本存储为 INT，读取旧值并转换为 STRING
        let oldVal = "1";
        try { oldVal = String(Services.prefs.getIntPref(rhmKey)); } catch (e) {}
        Services.prefs.clearUserPref(rhmKey);
        Services.prefs.setStringPref(rhmKey, oldVal);
        Zotero.log("[DualTitle] Migrated rowHeightMultiplier from INT to STRING: " + oldVal);
      } else if (prefType === 0) {
        // 未设置，创建为 STRING
        Services.prefs.setStringPref(rhmKey, "1");
        Zotero.log("[DualTitle] Created rowHeightMultiplier as STRING: 1");
      }
    } catch (e) {
      Zotero.log("[DualTitle] rowHeightMultiplier migration failed: " + e);
    }
  } catch (e) {
    Zotero.log("[DualTitle] prefs.js load failed: " + e);
  }

  const csvURL = "chrome://dualtitle/content/journals.csv";
  const journalCSV = Zotero.File.getResourceAsync
    ? await Zotero.File.getResourceAsync(csvURL)
    : Zotero.File.getContentsFromURL(csvURL);
  for (const name of ["features", "journal-model", "journal", "migration", "panel", "board-model", "reader-cover", "group-covers", "board"]) {
    const scope = name === "journal" ? { Zotero, journalCSV } : { Zotero };
    Services.scriptloader.loadSubScript(rootURI + "content/scripts/" + name + ".js", scope);
  }
  const ctx = {
    rootURI,
  };
  ctx._globalThis = ctx;

  Services.scriptloader.loadSubScript(
    `${rootURI}content/scripts/dualtitle.js`,
    ctx,
  );
  Zotero.UIEnhancementTitle.hooks.onStartup().catch(e => Zotero.logError(e));
  const sortCtx = { rootURI };
  sortCtx._globalThis = sortCtx;
  Services.scriptloader.loadSubScript(rootURI + "content/scripts/manualsort.js", sortCtx);
  sorting = sortCtx.addon;
  for (const win of Zotero.getMainWindows()) sorting.controller.watchWindow(win);
  Zotero.UIE.start(changeCollectionSort);
  sortObserver = Zotero.Prefs.registerObserver(sortKey, syncSorting, true);
  syncSorting();
}

async function onMainWindowLoad({ window }, reason) {
  Zotero.UIE?.attach(window);
  sorting?.controller.watchWindow(window);
  if (sorting?.controller.started) sorting.controller.registerWindow(window);
  Zotero.UIEnhancementTitle?.hooks.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
  Zotero.UIE?.detach(window);
  sorting?.controller.unregisterWindow(window);
  sorting?.controller.unwatchWindow(window);
  Zotero.UIEnhancementTitle?.hooks.onMainWindowUnload(window);
}

function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }

  if (typeof Zotero === "undefined") {
    Zotero = Components.classes["@zotero.org/Zotero;1"].getService(
      Components.interfaces.nsISupports,
    ).wrappedJSObject;
  }
  if (sortObserver != null) Zotero.Prefs.unregisterObserver(sortObserver);
  Zotero.UIE?.stop();
  sorting?.hooks.onShutdown();
  if (sorting) {
    const c = sorting.controller;
    for (const win of [...c.nativeRoutes.keys(), ...c.routeTimers.keys()]) c.unwatchWindow(win);
  }
  sorting = null;
  Zotero.UIEnhancementTitle?.hooks.onShutdown();
  delete Zotero.UIE;
  for (const win of Zotero.getMainWindows()) win.document.getElementById("dualtitle-styles")?.remove();

  Cc["@mozilla.org/intl/stringbundle;1"]
    .getService(Components.interfaces.nsIStringBundleService)
    .flushBundles();



  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

function uninstall(data, reason) {}
