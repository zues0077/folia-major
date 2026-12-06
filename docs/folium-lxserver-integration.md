# PC 端 Folia 集成：融合显示层与防双音频（阶段4）

> 落点说明：本文放在 **folia-fork 的 docs/**（Folia 线，AGPL 隔离，永不进 repo 的 main）。它描述的是"Folia 独立桌面版 + 轻量桥接"的集成约束，属于 Folia fork 的自用文档，不放进 lxserver 仓库。
>
> 这条集成分四个阶段：阶段1 拉起 Folia 并推歌词验证链路；阶段2 自用 mod 程序化切视觉模式；阶段3 音源模组读 lxserver 曲库；阶段4（本文）定死"谁出声、谁只显示"。

## 1. 先说结论（大白话）

Folia 有两个独立"会出声"的入口，lxserver 网页播放器是第三个。双音频不是某个音效 bug，而是**同一首歌被两个互不通信的进程各自解码、各自送进声卡**。根子在没有"唯一出声者"的仲裁。

定死两条互斥的工作模式，同一时刻只能选一条：

| 模式 | 谁出声 | Folia 干什么 | 走哪条链路 |
| --- | --- | --- | --- |
| **显示器模式**（display） | lxserver 网页播放器（浏览器 `<audio>`） | 只画歌词 + 视觉，绝不出声 | Stage API `/stage/lyrics` + `/stage/lyrics/clock`；永不调 `player/play` |
| **播放器模式**（player） | Folia 主播放器（audio element → AudioContext → 声卡） | 音源模组读 lxserver 曲库并自己放 | 阶段3 `lxserver-source` 音源点播；lxserver 网页端不重复放 |

切换靠一个配置项 `mode`（见 §4），并由一个自用 mod `lxserver-audio-guard` 在 Folia 侧做**事前拦截 + 兜底静音**，保证显示器模式下 Folia 即使被误触发点播也出不了声。

## 2. 数据流：谁 spawn、谁 decode、谁进声卡、谁只画画

### 2.1 三条数据路，音频归属完全不同

1. **显示器模式（推荐默认）——Folia 只画画**
   - 外部（PC 端桥接）spawn Folia 桌面版 → 读连接文件里的 `{port, token}`（`electron/stageApi.cjs:275-281`）→ `POST /stage/lyrics` 推歌词对象 + `POST /stage/lyrics/clock` 推时钟。
   - `/stage/lyrics` 在 Folia 里只做 `stageLyricsSession = next`、`stageMediaSession = null`、`stageActiveEntryKind = 'lyrics'`（`electron/stageApi.cjs:2149-2157`），渲染侧 `setAudioSrc(null)`（`useStagePlaybackController.ts:730`）。**没有 audio、没有 decode、没有进声卡。**
   - 音频由 lxserver 网页 `<audio>` 在用户浏览器里放（`public/music/js/folia-bridge.js:26,129-142`），Folia 只根据推来的时钟画歌词和视觉。
   - 这是阶段1 验证过的路，天然不会双音频。

2. **播放器模式——Folia 自己出声**
   - 用户在 Folia 里用阶段3 音源模组 `lxserver-source` 搜歌、点播。
   - `getAudioSource` 调 lxserver `/api/music/url` 拿直链（`mods/lxserver-source/client.mjs`），Folia 主播放器把直链写进 `audioRef.current`（`usePlaybackAudioBridge.ts:332-390`），经 `AudioContext` + `playbackGraph` 解码进声卡。**Folia 是唯一出声者。**
   - 此时 lxserver 网页播放器必须停（或本来就没开），否则双响。

3. **会双音频的错路——两条同时发生**
   - 外部调了 `POST /stage/player/play`（`stageApi.cjs:1572` → `usePlaybackQueueController.ts:1691` `playSong`）或 `POST /stage/session`（`useStagePlaybackController.ts:642` `setAudioSrc`），让 Folia 真开始播。
   - 若浏览器里 lxserver 的 `<audio>` 同时在放同一首，就是**两处独立音频源各自 decode、各自进声卡**。Folia 进程内有 web↔mpv/web↔external 的让位机制（`useWebEngineYield.ts:47-81`、`externalPlayback.ts:523`），但**管不到浏览器那条外部音频**——这就是根因。

### 2.2 根因一句话

音频归属有两个独立宿主（浏览器 `<audio>` 与 Folia 主播放器），Stage API 的 `player/play`/`session` 和阶段3 音源点播把 Folia 变成第二个出声端点，系统缺少跨宿主仲裁；`/stage/lyrics` 和 embed 频谱路线把 Folia 降为纯绘制层，不产生双音频。

## 3. 防双音频的关键改动

落点在 `mods/lxserver-audio-guard/`（自用 mod，纯 client）。三层保险，越靠前越省事：

1. **路线约定（主）**：显示器模式只用 `/stage/lyrics`，永不调 `player/play`。这是设计约束，写在文档与桥接侧；mod 不参与时也不会双响。
2. **事前拦截（mod，核心改动）**：显示器模式下监听 `playback.beforePlay`（`folium.d.ts:1287`），对每个要播的歌 `event.cancel()`（`hostExtensionHooks.ts:105-115` 在真正出声前执行，取消即不 decode）。这是**从根上阻止第二个出声者**，不是放出来再静音。
   - 边界：`beforePlay` 覆盖不到 automix 过渡的下一首（`folium.d.ts:1244-1248`），也不拦 Stage `/stage/session` 直接 `setAudioSrc`。所以还有第 3 层。
3. **兜底静音（mod）**：显示器模式下监听 `playback.stateChanged`（`folium.d.ts:1102`，无权限），一旦出现 `playing`，调 `setMuted(true)`（`folium.d.ts:1388`，需 `playback.control`）。静音只改增益、不碰 transport，**歌词时钟继续走**，比 `pause()` 稳（pause 在 lyrics-only Stage 会停时钟、在 now-playing Stage 直接 no-op——`usePlaybackTransportController.ts:237-263`）。
   - 若进播放器模式，`setMuted(false)` 恢复，并用 `getVolume()` 回读。

不采用的做法：两边都放、把一边 `setVolume(0)` 掩盖——那是事后糊，且音量状态会被用户改回；`pause()` 也不用作主手段（会停歌词/对 Stage 无效）。

## 4. 切换方式与边界条件

- **配置项**：桥接侧配置 `foliaMode`（`display` / `player`），默认 `display`。切换时：
  - `display`：桥接只推 lyrics/clock；启用 guard mod 的"拦截+静音"。
  - `player`：桥接停止推 lyrics/clock（或发 `DELETE /stage/state` 清舞台状态，`test/manual/stage-client/README.md:477`）；guard mod 关闭拦截、解除静音；在 Folia 里用 `lxserver-source` 点播。
- **mod 侧配置**：`lxserver-audio-guard` 设置面板有 `mode`（display/player）与 `enabled`。`display` 时开拦截+静音，`player` 时全放行。
- **切换前提**：切到 player 前先让浏览器 `<audio>` 暂停（否则仍双响）；切到 display 前先停 Folia 主播放器（guard 会静音，但最好主动停）。
- **边界 / 已知不覆盖**：
  - automix 过渡的下一首不过 `beforePlay`，靠兜底静音处理。
  - Stage `/stage/session` 直接塞音频源不走 `beforePlay`，靠兜底静音。
  - 用户手动在 Folia 里点播放：display 模式会被 `beforePlay`/静音拦下，符合"只显示"。
  - 权限：mod 需 `playback.control`（`setMuted` / 拦截写）；事件本身无权限。
  - 上下文：只在主窗口生效（`services.ts:92-102`）。

## 5. 怎么验证不双响

- **逻辑层（本阶段已做）**：模拟 folium 宿主，验证 display 模式下 `beforePlay` 事件被 cancel、`stateChanged(playing)` 触发 `setMuted(true)`；player 模式两者都不触发。见 `test/unit/lxserver-audio-guard/`。
- **静态检查**：`npm run folium:check mods/lxserver-audio-guard` 无 problem；`tsc --noEmit` 通过。
- **真机验收（本环境无音频硬件，未做，需用户条件）**：
  1. 装启用 guard mod 与 `lxserver-source`，Folia 主窗口打开。
  2. display 模式：浏览器放一首歌并推 lyrics/clock 给 Folia → 耳朵听只有浏览器出声；Folia 里故意点播另一首 → 被拦截/静音，无声。
  3. player 模式：停浏览器音频 → 在 Folia 音源里点播 → 只有 Folia 出声。
  4. 切模式各做一遍，确认无两处同时出声。
  5. 需要条件：一台有扬声器的 Windows 机器、Folia 打包可执行程序（或 dev 模式 `npx electron .`）、浏览器 lxserver 页面、stage-client 调试页或自写推 lyrics 脚本。

## 6. 四阶段总览（截至本文）

| 阶段 | 改了什么 | 验证到哪 | 遗留 |
| --- | --- | --- | --- |
| 1 | 环境补 Electron43 + Node24；开 Stage API（32107 + token）；推测试歌词+时钟，Folia 日志确认收到 | 链路打通、Stage 返回确认；首次启动引导弹窗遮挡未能肉眼看画面（自动化点窗受 DPI 影响） | 真机肉眼确认副歌画面需用户手动点掉引导窗 |
| 2 | fork `f03e81a` 自用桥接 mod（轮询 `/api/folia/control` 切视觉模式，用户手切让路）；repo `23459c1` 新增 loopback-only 端点读 `data/folia-control.json` | folium:check + 逻辑模拟 + 真实起服务 curl 三级 | 真机 GUI 加载未做（无打包可执行文件/确认窗口） |
| 3 | fork `9a2e591` 新音源模组 `lxserver-source`（搜索/取链/歌词/歌单），4 个 lxserver HTTP API 真实验证 200 | folium:check + tsc + 逻辑单测 11/11 + 17952 真实 curl（搜索/取链/歌词） | 真机 Electron 加载音源模组未做 |
| 4 | 本文文档 + `lxserver-audio-guard` mod（display/player 互斥：beforePlay 拦截 + stateChanged 兜底静音） | 逻辑模拟互斥 + folium:check + tsc | 真机听声验收未做（无音频硬件/打包程序），条件见 §5 |

**后续若要真机验收**：需要一台带扬声器的 Windows 机器 + Folia 可执行程序 + 浏览器 lxserver 页面 + 本文 §5 的步骤。四个阶段的代码都在 AGPL 隔离线（fork + explore/folia-embed），未进 repo main、未碰生产容器 17950/17952、未发版、未打 tag。
