# dsh-session-trash


> 给 DSH Web GUI 的会话删除功能：**单步确认 + 批量删除 + 可恢复回收站**。
> DSH 本身只能归档会话，无法删除；本插件在不修改 DSH 源码的前提下补上这个能力。
>
> Adds the session deletion DSH does not ship: a single-step confirmation, batch
> selection with search, and a recoverable recycle bin — a deleted session can be
> restored until it is purged for good.

[English summary](#english-summary) · [功能规格](docs/SPEC.md) · [架构设计](docs/ARCHITECTURE.md) · [测试计划](docs/TEST-PLAN.md)

---

## 它解决什么问题

DSH 侧栏的会话菜单只有 **置顶 / 重命名 / 分叉 / 归档** 四项。归档只是把会话移出默认视图，**文件仍然留在磁盘上**，归档列表本身也会不断变长，而且无法真正移除敏感内容。

本插件新增：

- **删除会话**：菜单里的第五项，位置在归档之后，风格与其余四项一致。
- **一次点击即删除**：**只是还留在内存里的会话不再问你**——点菜单就直接删，结果用可撤销的提示条报告。会停下来问的只有两种：**真的还在跑**（这种情况主按钮叫 **强制删除**），和**有定时任务指向它**（这种情况按钮还是 **删除**，但会告诉你那些任务会一起消失）。点击后**删除必定完成**。
- **批量删除**：多选、搜索、全选，逐项报告成功与失败。
- **回收站**：删除是「移到回收站」而不是抹除，可随时恢复；侧栏「更多」菜单里有独立的回收站面板。
- **彻底删除**：确认弹窗里点 **确认彻底删除** 即执行，不再有额外的勾选步骤。
- **审计日志**：删除、恢复、彻底删除、以及每一次拒绝，都留痕。
- **会话总览**：会话头部右侧多一枚 **进行中** 按钮，点开是跨工作区的会话清单（按工作区分组、默认看最近 2 小时），点一条直接跳过去继续聊。列表是弹出式，不占正文。只读，不改任何会话状态。

---

## 仓库与运行形态

本插件**零运行时依赖、无构建步骤**：`lib/**` 既是源码，也是安装后实际运行的产物。
克隆下来即可直接运行，`npm install` 不是必需步骤。

DSH 自己的备份范围（`~/.dsh/profile-backups/`）只覆盖 profile 的**配置**：`cordis.yml`、
`package.json`、`pnpm-lock.yaml`、`compatibility.json`。它**不备份** `node_modules`，
也不备份任何插件源码 —— 源码的持久化由本仓库承担。

## 安装

### 前置条件

- DSH `>= 0.2.0-rc.1 <0.4.0-0`
- Node.js `>= 22.19`（DSH 自带运行时即满足）
- **无需联网**：插件零运行时依赖，宿主端只用 Node 内置模块，浏览器端只用 DSH 平台自带的模块

### 方式一：从 GitHub 安装（推荐）

```bash
dsh plugin --profile <profile> add github:chuilian/dsh-session-trash
```

也可以在 Web GUI 的插件管理器里填同一个来源。安装完成后刷新页面即可。

### 方式二：从源码目录安装（开发用）

把仓库克隆到本地，再让 profile 直连该目录：

```bash
git clone https://github.com/chuilian/dsh-session-trash.git
dsh plugin --profile <profile> add link:/absolute/path/to/dsh-session-trash
```

`link:` 方式的登记分散在四处，漏改任何一处都会在下次 `pnpm install` 时被顶掉 —— 必须一次改全：

| 位置 | 登记内容 |
| --- | --- |
| `~/.dsh/profiles/<profile>/package.json` → `dependencies` | `"dsh-session-trash": "link:/absolute/path/to/dsh-session-trash"` |
| `~/.dsh/profiles/<profile>/pnpm-lock.yaml` → `importers` 段 | `specifier: link:/absolute/path/to/dsh-session-trash` + `version: link:<相对 profile 的路径>` |
| `~/.dsh/profiles/<profile>/node_modules/dsh-session-trash` | 指向源码目录的**相对**软链 |
| `~/.dsh/profiles/<profile>/package.json` → `dsh.profile.bundles` | 包名 `dsh-session-trash`（纯包名，不含路径，通常不用改） |

改完按上表逐条核对，再重启 DSH。

> ⚠️ **装完之后不要在同一个 profile 里跑 `pnpm install`。**
> 它会按 lock 重算 `node_modules`，把 `link:` 软链顶回 registry 版本。
> 如果你的插件管理器报 `ERR_PNPM_RESOLUTION_POLICY_VIOLATIONS_UNHANDLED`
> （`minimumReleaseAge` 策略缺 `no handleResolutionPolicyViolations` 回调），
> 用上面的方式二手工登记即可绕过。


### 安装后验证

1. 刷新页面。
2. 侧栏的 **更多** 菜单里应出现 **回收站** 一行。
3. 任意会话行的 **「…」菜单** 中应出现 **删除会话** 与 **批量删除会话…**。
4. 打开任意会话后，头部右侧那一排图标里应多出 **进行中**（列表图标 + 文字）；点一下在下方弹出跨工作区的会话总览。

若页面显示 "Failed to load plugins"，请参见 [故障排查](#故障排查)。

### 卸载

```bash
dsh plugin remove dsh-session-trash
```

卸载**不会**删除回收站数据。若要一并清理：

```bash
rm -rf ~/.dsh/session-trash
```

---

## 使用流程

### 1. 删除单个会话

1. 在侧栏找到目标会话，鼠标悬停后点击行尾的 **「…」**。
2. 菜单底部点击 **删除会话**。
3. **只有两种情况会停下来问你**：这个会话真的还在跑，或者**有定时任务指向它**（删了会话，那些任务也跟着没了）。其余情况——包括会话已经聊完、只是还留在 DSH 内存里——**一点即删**，右下角提示 **会话已删除**（可撤销）。给「还留在内存里」点一次确认，是拿对话框替你决定一件你不关心的事。
4. 要问的时候，对话框会列出该会话（标题、`运行中`/`已归档`/`已置顶` 标签、**以及那条理由标签**）、回收站路径，并说明之后可随时恢复。点击主按钮，**一次点击即完成删除**：

   | 情况 | 按钮 | 对话框会说的话 |
   |---|---|---|
   | 有正在进行的工作 | **强制删除** | 「会先停止这些工作，被停止的工作不会自动继续」 |
   | 工作状态无法确认 | **强制删除** | 「会先尝试停止它们可能仍在进行的工作」 |
   | 有定时任务指向这个会话 | **删除** | 「删除会连带删掉这些定时任务，它们不会自动恢复」 |

   没有「下一步」这一步：弹窗就是确认，点一下即删除。**没有东西要停的时候，按钮不会叫「强制删除」**——有定时任务的那种情况就是普通删除，只是把代价写在旁边。
   - 删除完成后，结果提示条还会再写一行「已一并删掉 N 个投递到这些会话的定时任务（不会自动恢复）」。**撤销只恢复会话，不恢复定时任务**；要留着这些任务，先把任务的投递目标改到别的会话。
5. 会话立即从侧栏消失，右下角提示 **会话已删除**，并带 **撤销** 与 **查看回收站**。

> **关于「强制删除」**：点击之后删除一定会完成——插件会先停掉工作、把会话归档以让运行时放手、等待其释放；若运行时仍不肯放手，插件会**直接把会话从 DSH 的运行时里拿下**（活会话注册表自带的释放器），然后再搬文件。**它不会出现「工作被停了但会话没删掉」的情况，也不会出现「删完了侧栏还留一行灰的」。** 强制完成时，提示条、审计日志与回收站记录里都会标明 `forced`。
>
> **它只在「可能有东西被打断」时才有意义。** 会话只是还留在 DSH 内存里时不会弹框——删除时把它释放掉即可，不动任何工作。有定时任务指向时才弹框，但按钮是普通「删除」，因为要丢的是任务，不是正在跑的工作。
>
> **只有在连运行时都拿不下时（极少见），侧栏才会留一行。** 那种情况下这一行**保持归档**（默认视图下归档会话是隐藏的），**不会**被挪到别的工作区（所以它不会跑到「未分组」里），并且插件会明确告诉你两条出路：**把侧边栏视图切到「隐藏已归档」**，或**重启 DSH**（进程重启后内存里不再有它）。你在回收站里**恢复**它，一切照常。
>
> 如果侧栏出现了标着 **残留** 的行，它同样**可以勾选并删除**：没有文件可移动时，删除的含义就是「把它从列表里拿掉」（插件会尝试释放运行时；释放不了就保持归档，重启 DSH 后彻底消失）。
>
> **关于「当前打开的会话」**：会被删的会话如果正是你在看的那个，对话框会先标出「当前会话」并说明**删除会立刻结束这段对话**；插件随后把视图切到另一个会话（没有其他会话时就释放当前视图），这是为了让运行时能放开它。你不需要自己先切换。

### 2. 批量删除

1. 在**任意**会话的「…」菜单中点击 **批量删除会话…**（位于菜单最后，上方有分隔线）。
2. 对话框列出全部可删除的会话，**默认全不选**：
   - 顶部搜索框可按**标题或会话 id** 过滤；
   - **全选** / **取消选择** 一次性操作；
   - 右侧实时显示已选数量；
   - **列表按工作区分区**：每个分区是一段工作区路径（分区头显示目录名 + 完整路径 + 会话数量），点分区头的箭头**折叠 / 展开**，也可以「全部展开 / 全部折叠」。分区头的复选框**一次选中该分区的全部会话**，部分选中时显示「已选 3/12」。搜索时仍有命中的分区会自动展开——看不见的命中不算命中；
   - 空会话（未发过消息）与子代理会话不出现在列表中——它们不是你要删的「对话」；
   - **已经删掉的会话、已经归档的会话也不出现在列表中**。批量删除是「选一批还没删的会话去删」，把已经进过回收站的行列进来等于承诺一次早已发生过的删除，还会让「全选」扫进你从未在侧栏见过的行。判定由宿主预检给出，所以它和侧栏看到的始终一致；
   - 无法删除的会话仍会列出并标注原因（如 `目录无法确认`），但**任何会话都可以勾选**——能不能删由你决定，宿主只会逐项给出结果；列表里已经没有文件的会话会被**清出列表**（而不是被拒绝或被灰显挡掉）。
3. 勾选目标后点击 **删除**（或 **强制删除**）——同样是一次点击完成。
4. 结果逐项处理：**部分失败不会影响其余成功项**，提示条会说明失败数量与具体原因。

> **单会话入口不受批量规则影响**：你在某个会话的「…」菜单里点「删除会话」时，那一行一定会出现——哪怕它已经标着「已删除」。批量列表是让你挑目标，单会话入口是你点名问的那一行，两者的取舍不同。

单次**请求**上限默认 100 个（可配置，见[配置](#配置)）——但这只是请求层的护栏，不是你能选的上限：选了多少就删多少，插件会自己按上限切成多批发送。

> 会话很多时对话框**只让会话列表滚动**：标题、搜索框、批量按钮、已选数量与底部的 **取消 / 删除** 始终留在屏幕上，分区头在滚动时吸附在顶部。不用再担心列表太长看不到按钮或标题。

### 3. 从回收站恢复

**方式 A：用提示条撤销（最快）**

删除后提示条上的 **撤销** 即恢复刚删除的内容。

**方式 B：回收站面板**

1. 打开侧栏的 **更多** 菜单，点击 **回收站**。
2. 面板顶部显示条目数与占用空间；每条显示标题、删除时间（如 `12 分钟前`）、大小、原工作区路径。
3. 恢复方式：
   - 单条：点击该行右侧的 **恢复** 图标按钮；
   - 多条：勾选若干条后点击 **恢复选中**。
4. 恢复后会话回到**删除前的原始绝对路径**，内容逐字节一致，并重新出现在侧栏与会话列表中。
   若删除前该会话处于**已归档**或**已置顶**状态，恢复会一并还原这两个状态（删除时它们被移除了）——所以一个原本归档的会话恢复后会回到「显示已归档」视图里。
5. 恢复同时会把会话**挂回 DSH 运行时**（调用宿主公开的 `sessionController.resolveAgent`），所以恢复完就能直接接着聊，不需要重启。
   删除前正开着的那个会话会重新回到屏幕上。

> 如果复活失败（宿主没有该接口、resume 报错、resume 之后会话并没有真的回到运行时，或超时 8 秒），恢复**仍然算成功**——文件已经回来了——但提示条会变成警告并写明原因，出路是**重启 DSH**，启动时宿主会重新扫描会话目录。
>
> **为什么还要额外检查「会话真的回来了」**：DSH 的会话（Session）和它的 Agent 是两个注册表。强制删除只能拿下 Session，Agent 注册表里没有公开的「按 id 删掉」接口，于是它可能留成一条残影；之后再恢复时，`resolveAgent()` 会**把这条残影当成活会话还回来**，而残影写的是一个已经被移除的 Session——你一发消息就得到 `prompt rejected (session/agent-busy)`。所以恢复时会先把残影从 Agent 注册表里清掉（先 `cancel`，再走注册表自己的 `detachEntered`），再要求宿主重新 resume，并校验 resume 之后 Session 确实回到了运行时。

> **如果原路径已被占用**（例如删除后又创建了同名会话），该条目的恢复会被**拒绝**，并保留在回收站中——插件绝不覆盖或合并两个会话目录。你可以先把占用该路径的会话处理掉，再回来恢复。

### 4. 彻底删除（不可恢复）

1. 打开 **回收站** 面板。
2. 勾选要永久删除的条目，点击 **彻底删除**；或点击 **清空回收站**。
3. 弹窗说明将永久删除的数量与占用空间，并声明**此操作无法撤销，会话文件会被直接抹除**。
4. 点 **确认彻底删除** 即执行——弹窗本身就是最后一道确认，不再要求额外勾选。
5. 即使绕过界面直接调用接口，宿主端仍要求 `acknowledge: true`，否则拒绝（HTTP 428）。
6. 成功后提示释放的字节数。

> 保留期（默认 30 天）只用于在面板上标记「已超过保留期」并给出计数。**插件不会自动删除到期条目**——静默销毁数据不是可接受的行为。

### 5. 查看操作日志

回收站面板底部展开 **操作日志**，显示最近 50 条记录。完整日志在：

```
~/.dsh/session-trash/logs/trash-<YYYY-MM-DD>.ndjson
```

每行一条 JSON，包含时间、操作（`trash` / `restore` / `purge` / `delete`）、结果（`ok` / `refused` / `failed`）、会话 id、回收站 id、原因码与操作者标签。

---

### 6. 会话总览（跨工作区）

同时开着一堆会话、又散在不同工作区时，不用逐个去翻侧栏。

入口只有一个：**会话头部右侧的 `进行中` 按钮**（列表图标 + 文字，排在头像/更多那一排里）。点一下就在按钮下方弹出列表，正文留在原地；点其中一条直接跳到那个会话，列表自动收起。

- 把所有工作区里**正在进行**的会话列在一起，按工作区分组；组内先排「在等你的」，再排最近活跃的。
- 点某一行即跳到那个会话继续聊。列表不写入任何东西，也不改动会话状态。

「正在进行」按两层判定：

| 层 | 条件 | 是否一定进列表 |
|---|---|---|
| 硬信号 | 等你操作（待确认 / 待审阅 / 待回答）、运行中、有新回复 | 一定进，且排在前面 |
| 时间窗 | 最近一次消息时间落在窗口内，**默认 2 小时** | 点过的会话：窗口内才进 |
| 未读保护 | **你还没点开过这个会话** | 一定进，不受时间窗限制 |

- **没点过的会话不会自己消失**：即使早就过了 2 小时，只要你还没点开过它，它就一直挂在列表里——避免你还没处理它就悄悄不见了。一旦你点过它一次，它就回到普通的时间窗规则：之后超时且不再运行就会自动从列表消失。这个「点过」的标记保存在本地，重启 DSH 也不会丢。
- **「点开过」不限在「进行中」列表里点**：不管是从侧栏点、搜索结果点、恢复会话，还是从这个列表里点，只要这个会话被打开过一次就算点过——判定看的是「有没有被打开」这个事实，不是在哪里点。
- 列表顶部可切 **2 小时 / 今天 / 昨天**（默认 2 小时）。「昨天」的窗口从**前一天零点**起，也就是覆盖今天 + 昨天；更早的会话不再单列。任何档位都**不列**已归档会话、空白占位（还没聊过的新会话页）和子代理会话——与侧栏的可见性规则一致。
- 顶部搜索框按会话标题、工作区名或路径过滤。
- 面板视觉：顶部有「进行中 · N 个会话」标题与计数，档位与搜索之间有分隔线；分组头分两行（工作区名 + 条数胶囊，路径弱化为次级信息）；每行 14px，行首有状态圆点、行尾有带色标的徽标——**待确认**警示色、**运行中**绿色、**有新回复**强调色、**最近活跃**中性灰。字体、间距、配色都走宿主 `--dsw-*` 令牌，深浅主题自适应。
- 列表是只读的入口：唯一动作是切换会话，不会删除、归档、重命名任何东西。

---

## 配置

所有配置写在 profile 的 `cordis.patch.yml`：

```yaml
- id: session-trash
  name: 'dsh-session-trash'
  config:
    enabled: true
    root: ~/.dsh/session-trash
    retentionDays: 30
    maxBatch: 100
    quickDelete: true
    actor: session-menu
```

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后不注册任何路由（界面入口随之失效） |
| `root` | `<DSH_HOME>/session-trash` | 回收站根目录。**不要**放在 `<DSH_HOME>/sessions` 之内，否则会被会话定位器的扫描层看到（插件会就此告警）。**仅在插件挂载时读取一次**，改完需要重启 DSH 才生效（路由会就此告警一次） |
| `retentionDays` | `30` | 超期**标记**窗口。`0` 表示关闭该报告。**不会自动删除** |
| `maxBatch` | `100` | 单次**请求**的批量上限（硬上限 1000）；界面会自己切批，不作为「能选多少」的上限 |
| `quickDelete` | `true` | 安静的会话点菜单即删、不弹对话框。设为 `false` 则恢复「每次都要在对话框里点一次」的旧流程 |
| `actor` | `session-menu` | 审计日志中的操作者标签 |
| `trustedHosts` | `[]` | 额外的非回环受信 authority（会与 `ctx.get("connection").trustedHosts` 合并）。默认只允许本机访问 |

> 本版没有图形化设置页：这会引入一个运行时依赖，与「零依赖、安装即用」的目标冲突。配置改完需让 profile 生效（DSH 的配置 HMR 通常使其立即生效，否则重启）。唯一的例外是 `root`：回收站目录在插件挂载时就固定了，改动它必须重启 DSH。

---

## 数据与安全

### 删除到底做了什么

```
删除一个会话 =
  1. 把 <sessions>/<工作区key>/<会话id>/  整个目录
     移动到  <回收站>/items/<trashId>/payload/
  2. 写入 manifest.json（原路径、标题、工作区、删除时间、文件清单与字节数）
  3. 从 DSH 自己的记账中移除该 id（归档集合、置顶集合、工作区会话列表）
  4. 通知所有已打开页面把该行从列表移除
  5. 追加一条审计日志
```

**在第 1 步之前，插件会拒绝所有不该删的情况**，被拒绝的请求不会碰到文件系统。

### 会拒绝的情况

| 情况 | 结果 |
|---|---|
| 会话仍在运行（有进行中的工作） | 拒绝，列出具体工作；需明确选择「停止工作并删除」 |
| 有定时任务会投递到这个会话 | 同样拒绝（定时任务也归在「会话仍有待处理事项」里），并列出这些任务；同意后它们会被一并删掉 |
| 会话仍被当前页面打开/驻留内存 | 拒绝或先等待其释放；超时则提示先切换离开 |
| 会话目录不存在 | 拒绝，不会臆造路径 |
| — | 以上三条是**宿主接口**的拒绝：界面发请求时总会带上「可以释放/可以停」的许可（`stopActivity`/`force`），所以正常点删除不会撞上它们；只有在别处直接调这个接口、又没带许可时才会看到 |
| 会话目录是符号链接 | 拒绝（避免把链接指向的别处目录搬走） |
| 解析出的路径落在会话仓库之外（含符号链接指向外部） | 拒绝，返回 `unsafe-location` |
| 回收站条目没有 manifest（中断的删除） | 可彻底删除，但不可恢复（返回 `no-manifest`）；会作为「损坏项目」计数显示 |
| 回收站条目的 manifest 状态本版本不认识 | 同样作为「损坏项目」显示并可彻底删除——它的字节不会永远泄漏 |
| 会话 id / 回收站 id 不符合严格格式 | 拒绝 |
| 恢复时原路径已被占用 | 拒绝，回收站条目保留 |
| 彻底删除未显式确认 | 拒绝 |

### 崩溃安全性

移动会话目录使用 `rename(2)`（同一文件系统上原子）。manifest 会在移动**之前**先写入「从哪来」，移动成功后再补全文件清单。因此断电/崩溃后只可能处于两种可自愈状态：

- 会话**原封未动**；
- 会话**已在回收站**，回收站面板打开时会自动补全记录。

跨磁盘（回收站与会话仓库不在同一文件系统）时，先复制到 `payload.tmp` 再原子改名为 `payload`，最后才删除源目录——**永远不会出现「复制了一半」的 payload**。

`rename` 是**提交点**：在它之后，任何收尾失败（跨磁盘时源目录没删干净、某个子目录读不动导致清点失败）都只会记一条警告与审计，而**不会**让删除报失败——否则回滚就会删掉唯一一份完整副本。若源目录没能删干净，日志里会有 `sourceLeftover` 指向残留路径。

### 谁能调用删除接口

删除接口只接受三类调用者，规则与 DSH 自身的 `/api` 桥一致：

1. **本机**请求（`localhost` / `::1` / 整个 `127.0.0.0/8`）；
2. 本部署声明的**受信主机**（DSH 的 `trustedHosts`，可用本插件的 `trustedHosts` 追加）；
3. 且 `Sec-Fetch-Site` 不是 `cross-site`、`Origin` 缺省或同源。

这三道闸门分别挡住 DNS rebinding、其他站点的页面、以及跨源伪造。默认只允许本机访问。

### 审计

所有变更与拒绝都写入 NDJSON 日志。主机名只记录 SHA-256 前 12 位，避免日志本身泄漏机器标识。回收站目录权限 `0700`，manifest 与日志 `0600`。本插件不采集、不外发任何遥测。

日志只追加、从不轮转；`GET /session-trash/log?limit=N` 的 `N` 被夹在 `0–10000`，避免一次请求把整份历史读进内存（面板本身只取 50 条）。

### 明确不做的事

- **不做「安全擦除/加密粉碎」**。在 SSD/APFS 上这无法可靠实现，承诺它等于给出虚假的合规保证。本插件只保证文件被移除。
- **不自动清理过期条目**。
- **不删除工作区**（DSH 已内置该功能）。

---

## 故障排查

### 侧栏出现一行「已删除」的残留会话

这是**已经删掉**的会话。它的文件在回收站（或已经彻底不在），只是运行时在本次进程中还持有那个会话对象，DSH 就会继续把这一行列出来（DSH 没有「按 id 释放会话」的接口，插件无法强制它从内存消失）。

- 它**在单个会话的「删除会话」对话框里仍然显示**：没有文件时，删除的含义就是**把它从列表里拿掉**（宿主会把它归档隐藏、并通知各客户端这行已经离开）。提示条会如实说「只从列表里移除了」，不会谎称移入回收站；
- 它**不出现在「批量删除会话…」的列表里**。批量删除是用来挑还没删的会话的，把已经进过回收站的行列进去等于承诺一次早已发生过的删除；同理，已归档的会话也不在其中（侧栏默认也看不到它们）；
- 它已经被**归档隐藏**，默认视图里通常看不到；
- 想彻底清掉这一行：**重启 DSH**（内存里的对象随进程消失）；
- 想让它回来继续用：在回收站里点**恢复**，文件会回到原位。


**页面显示 "Failed to load plugins"，或侧栏/菜单里没有我的入口**

1. 确认包已启用：检查 profile 的 `package.json` 中 `dsh.profile.bundles` 是否包含 `dsh-session-trash`。
2. 若整页启动失败，通常是 bundle 未正确加载或某个 entry 未激活：
   - 查看浏览器控制台与宿主日志中的 `client-modules` / `web boot` 报错（`web boot: N entries did not activate …` 会点名是哪个 entry）；
   - 临时从 `dsh.profile.bundles` 中移除该包并重启，即可回到干净状态。
3. 本插件的客户端 `inject` 为空数组，服务全部在 `ctx.inject` 作用域内获取（这是硬要求：Cordis 会门禁未声明服务的属性访问，越界读取会让 entry FAILED 并拖垮整页启动）。

**菜单里没有「删除会话」**

- 该入口注册在 `sidebar.workspaces.session.menu.item` 槽位。刷新页面（客户端插件在页面刷新后加载）。
- 若 DSH 版本较新且改名了该槽位，入口会静默缺席而不会报错——此时请看浏览器控制台是否有槽位相关警告。

**侧栏「更多」里没有「回收站」**

- 回收站不在侧栏常驻行里，而是「更多」下拉菜单中的一行，注册在 `sidebar.panellist.actions` 槽位（优先级 −10，排在宿主的「浏览更多插件 / 创建你的插件」之上）。
- 该行是菜单组件，打开菜单时才会挂载；刷新页面后重新打开「更多」即可看到。
- 若整页启动失败或该行缺席，看浏览器控制台的槽位相关警告——宿主若改了槽位名，这一行会静默消失。

**删除被拒绝，提示"仍处于打开状态"**

- 该会话在当前页面仍是活动的。切换到另一个会话（或删掉别的会话）后重试；插件随后会等待它释放。
- 你正在查看的会话需要先失焦，这是为了避免运行中的会话在文件被移走后重建残缺日志。

**恢复后一发消息就报 `prompt rejected (session/agent-busy)`**

- 这是旧版本留下的残影：那条会话的 Session 已经被删除，但它的 Agent 还在当前进程的注册表里，恢复时被当成活会话还回来，消息于是写进了一个「已被移除」的日志。1.8.1 起恢复会先清掉这条残影；已经处在这个状态的会话，**重启一次 DSH** 即可恢复正常，之后反复删除/恢复不会再触发。

**恢复失败，提示原路径已占用**

- 删除后又在同一工作区创建了会话，占用了原目录。先处理占用方，再恢复；回收站条目不会因此丢失。

**回收站面板打不开**

- 面板依赖 `layout` 服务。缺少它时，菜单删除与会话撤销仍然可用（这是有意的降级设计）。

**删除被拒绝，提示某会话「无法删除」**

- 未找到会话目录（`not-found`）：这种情况**不会**再被拒绝——列表里已经没有文件的会话会被**清出列表**：插件会把 DSH 运行时里对该会话的持有释放掉，并清掉归档集 / 工作区槽位里的残留记账，行随之彻底消失（提示条会说「已从列表和 DSH 运行时中清除」）。若运行时仍不肯放手，该行会被**归档隐藏**，并明确告诉你「把侧边栏视图切到『隐藏已归档』就不会再显示，重启 DSH 后彻底消失」——而不是把它伪装成已删除。若你看到旧的拒绝信息，说明宿主进程还在跑旧代码，重启 DSH 即可。
- 提示 `unsafe-location`：会话存储报告了一个落在会话仓库之外的路径。这是包含性失败，出于安全考虑一律拒绝；请检查会话存储配置。

**日志**

```
~/.dsh/session-trash/logs/trash-*.ndjson   # 插件审计
```

---

## 开发

```bash
cd dsh-session-trash   # 克隆下来的仓库目录

# 全部测试（215 个，其中 210 个必测；无需 npm install；串行执行以保证确定性）
node --test --test-concurrency=1 "tests/host/*.test.js" "tests/client/*.test.js" "tests/integration/*.test.js"

# 仅宿主 / 仅客户端
node --test --test-concurrency=1 "tests/host/*.test.js"
node --test --test-concurrency=1 "tests/client/*.test.js"
```

**没有构建步骤**：`lib/**` 既是源码也是安装后实际运行的产物。宿主端是普通 ESM；客户端 `lib/client.js` 是手写的 DSH 懒 CJS 方言（`window.__ModuleLoader__.load({id, factory})`），只 `require` DSH 平台冻结模块表中的 `react`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-store`。

### 目录结构

```
dsh-session-trash/
├── package.json            # 双面插件清单（dsh.bundle.patch / dsh.client）
├── cordis.patch.yml        # bundle 补丁：插入插件行 + 配置示例
├── icon.svg
├── lib/
│   ├── index.js            # 宿主插件入口：宽容读取配置、装配、注册路由
│   ├── host/
│   │   ├── encode.js       # 逐字节复刻后端的 encodeSegment / projectKey
│   │   ├── locate.js       # 三层会话目录定位 + realpath 包含性校验
│   │   ├── trash-store.js  # 回收站：原子移动、manifest、自愈、审计日志
│   │   ├── service.js      # 安全守卫、记账清理、批次语义
│   │   ├── access.js       # loopback / 受信任主机访问控制
│   │   └── routes.js       # /session-trash HTTP 接口
│   └── client.js           # 浏览器端：菜单项、单步确认、批量、回收站面板、会话总览、样式
├── tests/
│   ├── host/               # 149 个（含 regressions.test.js：复核缺陷的回归测试）
│   ├── client/             # 58 个（含会话总览的派生逻辑与渲染）
│   └── integration/        # 5 个（真实 React：SSR 不抛 + 代真实点击驱动控件，需要时自动跳过）
└── docs/
    ├── SPEC.md             # 功能规格说明书
    ├── ARCHITECTURE.md     # 架构设计与技术方案
    └── TEST-PLAN.md        # 测试计划与执行结果
```

---

## English summary

DSH can archive a session but cannot delete one: the persistence seam exposes only
create/open/stat/list/flush, and no product package removes a stored session. This plugin
adds deletion without patching DSH.

- **Host half** (`lib/index.js`) registers one `/session-trash` HTTP prefix route and owns a
  crash-safe recycle bin: it *moves* a session's own directory into the bin with a manifest that
  makes the move reversible byte-for-byte, then drops the id from DSH's durable accounting.
- **Client half** (`lib/client.js`) adds a `删除会话` row (order 500) and a batch row (order 600) to
  the `sidebar.workspaces.session.menu.item` slot, a one-click confirmation dialog in
  `shell.overlay`, a `回收站` row in the sidebar's 更多 menu and its main panel, token-based CSS,
  and an undo flow. The dialog releases the view's reference to the target first, because a session
  a view still holds cannot be disposed by the host.
- **Session overview** (`lib/client.js`): a `进行中` button in the Session header's utility row that
  drops a list down over the conversation. It collects the Sessions running, waiting on the user, or
  updated inside the window (2 h / today / yesterday), across every Workspace and grouped
  like the sidebar. A Session the user has never opened is pinned regardless of age; opening it once
  returns it to the ordinary time window (the mark is kept in localStorage). A row opens its Session
  and closes the list; nothing else is written. The panel has a titled header with a count, a divider
  between scope chips and search, two-line workspace headers, and colour-coded status dots and badges
  (waiting / running / unread / recent) at 14px, all on host `--dsw-*` tokens.
- **Safety**: it refuses to move a directory a live writer may still own *unless the user has
  consented to stopping that work* — and once they have, the delete always completes (stop →
  archive to release → bounded wait → force, all recorded). It refuses symlinks and any path
  outside the session store, never overwrites on restore, requires an explicit acknowledgement to
  purge, audits every mutation and refusal to an append-only NDJSON log, and never stops a user's
  work and then refuses to delete.
- **Zero dependencies, no build step.** 215 tests run with `node --test` alone; the optional render
  layer (5 cases against real React 18) self-skips when React is absent, and all 215 pass with it.

## License

MIT
