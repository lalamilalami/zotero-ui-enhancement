# UI enhancement 1.1.0

[下载 UI enhancement 1.1.0 安装包](https://github.com/lalamilalami/zotero-ui-enhancement/raw/refs/heads/main/UI-enhancement-1.1.0.xpi)

在 Zotero 条目列表中显示多行标题、译文或备注，支持手动拖动分类和条目排序。此版本支持 Zotero 9 至 10.0.x，已在 Zotero 10.0.11 上测试。插件使用独立 ID，需手动更新。

## 行高与换行

在「UI enhancement → 条目行高」中，原标题和副标题分别可以设置 1 至 10 行，默认各 2 行。副标题包括译文或备注。限制为 1 时禁止换行。没有副标题不预留空间。最小行高以 Zotero 原生行高为单位，允许 0.5 至 5 倍，文字所需空间会优先保留。标题间距只在有副标题时生效，允许 0 px。

升级后建议重启 Zotero 清除旧版渲染逻辑。如果希望列表紧凑，建议最小行高 0.6 至 1 倍、标题间距 0 至 2 px、下属条目行高选「保持不变」。原有自定义设置会保留。

## 安装和使用

1. 在 Zotero 的插件管理器中停用原来的 Dual Title 和 Manual Sort，再从文件安装 UI-enhancement-1.1.0.xpi，重启 Zotero。
2. 在「设置 → UI enhancement → 通用」勾选「启用手动排序（分类和条目）」。默认关闭。原双标题显示和翻译设置仍可单独调整。自动翻译沿用原来的 PDF Translate 依赖。
3. 拖动同级分类到另一分类上、下边缘调整次序。拖到中央沿用 Zotero 的层级移动。普通分类内可拖动一个或多个顶层条目排序。独立附件或笔记拖到普通文献行中央可归入该文献，拖到行最上方或最下方可调整次序。外部 PDF 拖到文献行中央由 Zotero 导入。展开文献，将子附件拖到条目列表空白处或行边缘可移出，拖到另一篇文献中央可更换父条目。移入、移出不要求启用手动排序，沿用 Zotero 对附件类型和文库的限制。
4. 单击表头可临时按字段排序。右键分类可选「按手动顺序显示」或「将当前显示顺序保存为手动顺序」。搜索、标签过滤、只读分类、递归显示子分类等情况下不接管条目排序。
5. 保留双标题偏好、原分类排序键和 collectionItems.orderIndex。关闭开关不会清除已保存的顺序。多选分类时开关不会立即重排左栏，以免改变选区，重新展开或重启后按新设置显示。

## 从源码构建

安装 Python 3 和 Node.js，在仓库根目录执行 `python3 build.py`。脚本检查 JavaScript 语法、设置页 XML 和中英文翻译键，再将 `src/` 打包为 XPI。

## 来源与许可

本项目是独立维护的合并版，基于 [Dual Title 0.1.8](https://github.com/SHANGKAIJIE/zotero-dual-title) 和 [Manual Sort 0.3.0](https://github.com/XiaoDuComrade/zotero-manual-sort) 的发布包。改动包括合并设置页、按文字内容调整行高、修复编辑后的排序和附件拖放。

合并版按 [AGPL-3.0-or-later](LICENSE) 提供。Manual Sort 原有代码保留 [MIT 许可及版权声明](src/LICENSE-Manual-Sort.txt)。详见 [来源说明](src/NOTICE.txt)。
