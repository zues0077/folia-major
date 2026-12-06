// mods/lxserver-audio-guard/client.mjs
// 自用守卫：把「谁出声」定死，避免 Folia 与 lxserver 网页播放器双音频。
//  - 显示器模式(display)：Folia 只画歌词/视觉、绝不出声。事前用 playback.beforePlay 取消点播，
//    并对意外进入 playing 的情况 setMuted(true) 兜底（静音不碰 transport，歌词时钟继续走）。
//  - 播放器模式(player)：全放行，解除静音、恢复进 display 前的 mute 状态。
// 不采用「两边都放、把一边音量设 0」的事后掩盖：那会从根上放过第二个出声者，且音量会被用户改回。


export default function activate(folium) {
  // 权限/上下文：只在主窗口；playback 服务写方法要 playback.control（已在 mod.json 声明）。
  if (folium.env.context !== 'main') {
    folium.log.warn('lxserver-audio-guard only runs in the main window, disabled');
    return () => {};
  }
  if (!folium.playback || typeof folium.playback.setMuted !== 'function') {
    folium.log.warn('lxserver-audio-guard needs Folium playback API, disabled');
    return () => {};
  }

  const section = folium.registries.settingsSections.register({
    id: 'lxserver-audio-guard',
    label: { 'zh-CN': '音频互斥守卫', en: 'Audio mutex guard' },
    description: {
      'zh-CN': '显示器模式：Folia 绝不出声（拦点播+静音），音频交给 lxserver 网页播放器；播放器模式：Folia 音源全放行。',
      en: 'Display mode: Folia never plays audio (block + mute); audio comes from the lxserver web player. Player mode: let Folia sources play.',
    },
    settings: [
      {
        key: 'enabled', type: 'boolean',
        label: { 'zh-CN': '启用守卫', en: 'Enable guard' },
        description: { 'zh-CN': '关闭后不拦截、不静音。', en: 'When off, no blocking and no muting.' },
        defaultValue: true,
      },
      {
        key: 'mode', type: 'select',
        label: { 'zh-CN': '工作模式', en: 'Mode' },
        description: { 'zh-CN': '显示器=只显示；播放器=Folia 出声。', en: 'Display = visuals only; player = Folia plays audio.' },
        options: [
          { value: 'display', label: { 'zh-CN': '显示器（只显示，不出声）', en: 'Display (visuals only)' } },
          { value: 'player', label: { 'zh-CN': '播放器（Folia 出声）', en: 'Player (Folia plays)' } },
        ],
        defaultValue: 'display',
      },
    ],
  });

  let mutedByUs = false;
  let savedMuted = null; // 进入 display 前的 mute 状态，退出时恢复

  const displayMode = () => {
    const c = section.settings.get();
    return c.mode === 'display' && c.enabled !== false;
  };

  const mute = () => {
    try {
      const vol = folium.playback.getVolume();
      if (!vol.muted) {
        if (savedMuted === null) savedMuted = vol.muted;
        folium.playback.setMuted(true);
        mutedByUs = true;
        folium.log.info('audio-guard muted Folia (display mode)');
      }
    } catch (error) {
      folium.log.warn('audio-guard mute failed', String(error?.message ?? error));
    }
  };

  const unmute = () => {
    if (!mutedByUs) return;
    try {
      folium.playback.setMuted(savedMuted === true);
      folium.log.info('audio-guard restored Folia mute state (player mode)');
    } catch (error) {
      folium.log.warn('audio-guard unmute failed', String(error?.message ?? error));
    }
    mutedByUs = false;
    savedMuted = null;
  };

  // 事前拦截：在真正 decode 之前取消要播的歌（覆盖用户点播、Stage player/play、音源点播）。
  const offBeforePlay = folium.events.on('playback.beforePlay', (event) => {
    if (displayMode() && !event.cancelled) {
      event.cancel();
      folium.log.info('audio-guard cancelled a play request (display mode)');
    }
  });

  // 兜底：beforePlay 拦不到的路径（automix 过渡、Stage /session 直接 setAudioSrc）一旦 playing 就静音。
  const offState = folium.events.on('playback.stateChanged', ({ state }) => {
    if (displayMode() && state === 'playing') mute();
    else if (!displayMode()) unmute();
  });

  // 配置变化时立刻生效：切 player 马上解除静音，切 display 若正在播马上静音。
  const offSettings = section.settings.onChange(() => {
    if (displayMode()) {
      let state = 'stopped';
      try { state = folium.playback.getState().state; } catch { /* 读不到就靠事件兜底 */ }
      if (state === 'playing') mute();
    } else {
      unmute();
    }
  });

  // 初始：display 且已经在播 → 立刻静音。
  try {
    if (displayMode() && folium.playback.getState().state === 'playing') mute();
  } catch { /* 读不到就靠事件兜底 */ }

  return () => {
    offBeforePlay();
    offState();
    offSettings();
    unmute(); // mod 停用时恢复用户音量状态，不留静音
  };
}
