// mods/lxserver-bridge/client.mjs
// 自用桥接：轮询 lxserver 的 /api/folia/control，按返回的目标视觉模式切 Folia 模式。
// 只用 net.fetch + visualizer.mode 权限；定时器用 folium.every（宿主在 mod 停止时自动清理）。
// 用户手动切模式时让路：直到端点 seq 变化才重新接管，避免和用户抢。

const DEFAULT_ENDPOINT = 'http://127.0.0.1:17950/api/folia/control';

export default function activate(folium) {
  // visualizer 是 Folium 1.8 加的；旧宿主直接停用本 mod。
  if (folium.host.folium.minor < 8 || folium.env.context !== 'main') {
    folium.log.warn('lxserver-bridge needs Folium 1.8+ in the main window, disabled');
    return () => {};
  }

  const section = folium.registries.settingsSections.register({
    id: 'lxserver-bridge',
    label: { 'zh-CN': 'lxserver 桥接', en: 'lxserver bridge' },
    description: {
      'zh-CN': '从 lxserver 拉取目标视觉模式并自动切换（自用）；用户手动切模式后让路，直到下次 seq 变化。',
      en: 'Poll lxserver for the target visualizer mode and switch to it (self-use). Steps back when the user takes over, until seq changes.',
    },
    settings: [
      {
        key: 'enabled',
        type: 'boolean',
        label: { 'zh-CN': '启用桥接', en: 'Enable bridge' },
        description: { 'zh-CN': '关闭后不再轮询与切换。', en: 'Stop polling and switching when off.' },
        defaultValue: true,
      },
      {
        key: 'endpoint',
        type: 'text',
        label: { 'zh-CN': '控制端点 URL', en: 'Control endpoint URL' },
        description: { 'zh-CN': '返回 { mode, seq } 的 JSON，本机地址。', en: 'JSON endpoint returning { mode, seq }, local address.' },
        placeholder: DEFAULT_ENDPOINT,
        defaultValue: DEFAULT_ENDPOINT,
      },
      {
        key: 'intervalMs',
        type: 'number',
        label: { 'zh-CN': '轮询间隔（毫秒）', en: 'Poll interval (ms)' },
        description: { 'zh-CN': '太短会增加本机请求，建议 1000 以上。', en: 'Short intervals add local requests; 1000+ recommended.' },
        min: 500,
        max: 10000,
        step: 100,
        defaultValue: 1500,
      },
    ],
  });

  let lastSeq = null;          // 上次处理的 seq；null 表示还没成功拉到过
  let userTookOver = false;    // 用户/别的 mod 切了模式，先让路（但仍继续轮询 seq）
  let stopped = false;

  const knownModes = () => {
    try {
      return new Set(folium.visualizer.listModes().map((m) => m.id));
    } catch {
      return null;
    }
  };

  const poll = async () => {
    if (stopped) return;
    const cfg = section.settings.get();
    if (!cfg.enabled) return;
    const url = String(cfg.endpoint || DEFAULT_ENDPOINT).trim();
    if (!url) return;

    let payload;
    try {
      const response = await folium.net.fetch(url, { timeoutMs: 4000 });
      if (!response.ok) return;
      payload = response.json(); // FoliumFetchResponse.json() 是同步方法
    } catch (error) {
      folium.log.warn('lxserver-bridge poll failed', String(error?.message ?? error));
      return;
    }
    if (!payload || typeof payload !== 'object') return;

    const seq = Number(payload.seq);
    const mode = typeof payload.mode === 'string' ? payload.mode : '';
    if (!mode || !Number.isFinite(seq)) return;

    if (lastSeq === seq) return; // 同一条指令只处理一次

    const wasUserTakeover = userTookOver;
    lastSeq = seq;
    if (wasUserTakeover) {
      // 让路期间只记录 seq；这是用户切模式后到来的第一条新指令，解除让路并应用。
      userTookOver = false;
    }

    const modes = knownModes();
    if (modes && !modes.has(mode)) {
      folium.log.warn('lxserver-bridge target mode unavailable, skip', { mode, seq });
      return;
    }

    try {
      const result = folium.visualizer.setMode(mode); // { ok:true, mode } | { ok:false, reason }
      if (result.ok) {
        folium.log.info('lxserver-bridge switched mode', { mode, seq });
      } else {
        folium.log.warn('lxserver-bridge setMode refused', { mode, seq, reason: result.reason });
      }
    } catch (error) {
      folium.log.warn('lxserver-bridge setMode failed', String(error?.message ?? error));
    }
  };

  // 用户（或别的 mod）手动切模式：让路，避免抢；自己 setMode 触发的事件要忽略。
  const offModeChanged = folium.events.on('visualizer.modeChanged', ({ origin }) => {
    if (origin && origin.kind === 'mod' && origin.modId === folium.modId) return;
    userTookOver = true;
  });

  const tick = () => { void poll(); };

  let timerHandle = null;
  const restart = () => {
    if (timerHandle) { timerHandle(); timerHandle = null; }
    const cfg = section.settings.get();
    if (!cfg.enabled) return;
    const ms = Math.max(500, Number(cfg.intervalMs) || 1500);
    timerHandle = folium.every(ms, tick); // 宿主在 mod 停止时清理；这里也持有 disposer
    void poll();
  };
  restart();

  const offSettings = section.settings.onChange(() => restart());

  // 宿主在 mod 停止时调用返回的清理函数（FoliumDisposer）。
  return () => {
    stopped = true;
    if (timerHandle) timerHandle();
    if (offModeChanged) offModeChanged();
    if (offSettings) offSettings();
  };
}
