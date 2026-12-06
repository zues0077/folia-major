// mods/lxserver-source/client.mjs
// 自用音源：从 lxserver 的 HTTP API 读曲库（搜索、歌单、榜单、歌词、取链），
// 让 Folia 能直接搜到并播放 lxserver 的曲库。纯 client，走 folium.net.fetch（音源模组豁免 net.fetch 权限）。
// 与 sources/lxmusic 完全不同：那个是接四家公开接口 + 用户导入脚本、沙箱出口禁私网；这里直连我们自己的 lxserver。
//
// 歌 id 约定：<平台>:<原生 id>（如 wy:123456、tx:<songmid>、kg:<hash>），与 lxserver 的 source 码一致。
// data 里带 name/singer 等元数据，取链和取词时回传给 lxserver（它没有单曲详情 GET 接口）。

/** @typedef {import('../folium').FoliumClientApi} FoliumClientApi */

const DEFAULT_BASE_URL = 'http://127.0.0.1:17952'; // 阶段3 用测试容器；设置里可改
const DEFAULT_TIMEOUT_MS = 10000;
const SOURCE_ID = 'lxserver';

// lxserver 的 source 码 → 展示名；$ 前缀的是公开聚合源。
const PLATFORM_LABEL = {
  wy: '网易云', tx: 'QQ音乐', kg: '酷狗', kw: '酷我', mg: '咪咕',
  bili: 'B站', soda: '汽水', kglite: '酷狗', all: '全部',
};

const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const pick = (record, ...keys) => {
  for (const key of keys) {
    const value = record?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
};
const asRecord = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : null);
const asArray = (value) => (Array.isArray(value) ? value.filter((item) => asRecord(item)) : []);

/** lxserver 的 normalizeSongInfo 已把平台 id 放进 songmid（剥过 ${source}_ 前缀）。 */
const nativeIdOf = (raw) => {
  const source = text(raw.source);
  return text(pick(raw, 'songmid', 'id', 'hash', 'copyrightId', 'rid', 'musicrid'))
    .replace(new RegExp(`^${source}_`, 'i'), '');
};

const coverOf = (raw) => {
  const value = pick(raw, 'img', 'pic', 'cover', 'coverUrl', 'albumImg', 'albumcover', 'picUrl');
  const url = text(value);
  if (!url) return undefined;
  if (url.startsWith('//')) return `https:${url}`;
  // Folia 主窗口是 https 上下文，http 封面会被混合内容策略拦掉；升成 https（CDN 都支持）。
  if (/^http:\/\//i.test(url)) return `https://${url.slice('http://'.length)}`;
  return /^https:\/\//i.test(url) ? url : undefined;
};

/**
 * lxserver 的一首歌 → FoliumSourceSong。
 * id = <source>:<nativeId>；data 存回源所需元数据（lxserver /api/music/url 与 /api/music/lyric 都按这些字段找歌）。
 * 导出给单测（test/unit/lxserver-source/）。
 */
export function normalizeSong(raw) {
  const record = asRecord(raw);
  if (!record) return null;
  const source = text(record.source);
  const nativeId = nativeIdOf(record);
  const title = text(pick(record, 'name', 'songname', 'title'));
  if (!source || !nativeId || !title) return null;
  const singers = pick(record, 'singer', 'artists', 'author');
  const artists = (Array.isArray(singers)
    ? singers.map((s) => text(asRecord(s)?.name ?? s))
    : text(singers).split(/[、,&/]/)
  ).map((s) => s.trim()).filter(Boolean);
  const albumName = text(pick(record, 'albumName', 'album', 'albumname'));
  const interval = pick(record, 'interval', 'duration', 'dt');
  let durationMs = 0;
  if (typeof interval === 'string' && /^\d+:\d{1,2}$/.test(interval.trim())) {
    const [m, s] = interval.trim().split(':').map(Number);
    durationMs = (m * 60 + s) * 1000;
  } else {
    durationMs = toNumber(interval);
    // lxserver 各平台时长单位不一：秒（tx/kg 的 interval）与毫秒（wy 的 duration）都常见。
    if (durationMs > 0 && durationMs < 1000) durationMs = Math.round(durationMs * 1000);
  }
  const data = {
    source,
    nativeId,
    name: title,
    singer: artists.join(','),
    ...(albumName ? { album: albumName } : {}),
    ...(text(record.hash) ? { hash: text(record.hash) } : {}),
    ...(text(record.copyrightId) ? { copyrightId: text(record.copyrightId) } : {}),
    ...(text(record.albumId) ? { albumId: text(record.albumId) } : {}),
  };
  return {
    id: `${source}:${nativeId}`,
    title,
    artists: artists.map((name) => ({ id: '', name, ref: false })),
    ...(albumName ? { album: { id: '', name: albumName, ref: false } } : {}),
    ...(coverOf(record) ? { coverUrl: coverOf(record) } : {}),
    ...(durationMs > 0 ? { durationMs } : {}),
    data,
  };
}

/** 把一首本音源的歌还原成 lxserver /api/music/url 要的 songInfo。 */
export function songInfoOf(song) {
  const data = asRecord(song?.data) ?? {};
  const source = text(data.source) || song?.id?.split(':')[0] || '';
  const nativeId = text(data.nativeId) || song?.id?.slice(source.length + 1) || '';
  return {
    source,
    songmid: nativeId,
    id: nativeId,
    name: text(data.name) || song?.title || '',
    singer: text(data.singer) || (song?.artists ?? []).map((a) => a.name).join(','),
    ...(text(data.album) ? { album: text(data.album) } : {}),
    ...(text(data.hash) ? { hash: text(data.hash) } : {}),
    ...(text(data.copyrightId) ? { copyrightId: text(data.copyrightId) } : {}),
    ...(text(data.albumId) ? { albumId: text(data.albumId) } : {}),
  };
}

/** lxserver 的歌单/专辑条目 → FoliumSourceCollection（列表里点开能翻页）。 */
export function normalizeCollection(raw, type) {
  const record = asRecord(raw);
  if (!record) return null;
  const source = text(record.source) || 'wy';
  const id = text(pick(record, 'id', 'dissid', 'disstid', 'playlistId', 'albumId'));
  const name = text(pick(record, 'name', 'title', 'dissname', 'playlistName', 'albumName'));
  if (!id || !name) return null;
  return {
    id: `${source}:${type === 'album' ? 'a' : 'p'}:${id}`,
    type,
    name,
    ...(coverOf(record) ? { coverUrl: coverOf(record) } : {}),
    ...(toNumber(record.trackCount) ? { trackCount: toNumber(record.trackCount) } : {}),
    ...(text(record.creator?.nickname ?? record.creator) ? { creator: { id: '', nickname: text(record.creator?.nickname ?? record.creator) } } : {}),
    data: { source, nativeId: id, type },
  };
}

export default function activate(folium) {
  if (folium.env.context !== 'main') return () => {};

  const section = folium.registries.settingsSections.register({
    id: 'lxserver-source',
    label: { 'zh-CN': 'lxserver 曲库音源', en: 'lxserver library source' },
    description: {
      'zh-CN': '让 Folia 从 lxserver 读曲库。地址填 lxserver 的 HTTP 根地址。',
      en: 'Let Folia read the library from lxserver. Set its HTTP root URL.',
    },
    settings: [
      {
        key: 'baseUrl', type: 'text',
        label: { 'zh-CN': '服务器地址', en: 'Server address' },
        description: { 'zh-CN': 'lxserver 的 HTTP 根地址，不带尾斜杠。', en: 'lxserver HTTP root URL, no trailing slash.' },
        placeholder: DEFAULT_BASE_URL,
        defaultValue: DEFAULT_BASE_URL,
      },
      {
        key: 'timeoutMs', type: 'number',
        label: { 'zh-CN': '请求超时（毫秒）', en: 'Request timeout (ms)' },
        min: 1000, max: 60000, step: 500,
        defaultValue: DEFAULT_TIMEOUT_MS,
      },
    ],
  });

  const config = () => section.settings.get();
  const baseUrl = () => String(config().baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = () => Math.max(1000, Number(config().timeoutMs) || DEFAULT_TIMEOUT_MS);

  /** 统一请求：GET 用 query，POST 用 JSON body。 */
  const request = async (path, { query, method = 'GET', body } = {}) => {
    const url = new URL(`${baseUrl()}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    const init = { method, timeoutMs: timeoutMs() };
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    const response = await folium.net.fetch(url.href, init);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };

  // lxserver 有的接口服务端分页（songList/detail 用 page），有的一次给全（albumSongs）。
  // raws 若已按 offset 取过一页就传 offset=0；否则传原 offset，这里统一切一次。
  const songPage = (raws, limit, offset, total, source) => {
    const items = asArray(raws)
      .map((raw) => (source ? { ...asRecord(raw), source } : raw))
      .map(normalizeSong)
      .filter(Boolean);
    return {
      items: items.slice(offset, offset + limit),
      ...(Number.isFinite(total) && total >= 0 ? { total } : {}),
      hasMore: offset + limit < items.length,
    };
  };

  // lxserver 每家 source 码不同，聚合搜索用 source=all；搜索结果自带 source。
  const searchSongs = async (query, limit, offset) => {
    const payload = await request('/api/music/search', {
      query: { name: query, source: 'all', type: 'song', limit: Math.min(Math.max(limit, 1), 50), page: Math.floor(offset / Math.max(limit, 1)) + 1, format: 'array' },
    });
    return songPage(payload, limit, 0, undefined);
  };

  const searchCollections = async (type, query, limit, offset) => {
    const payload = await request('/api/music/search', {
      query: { name: query, source: 'all', type, limit: Math.min(Math.max(limit, 1), 50), page: Math.floor(offset / Math.max(limit, 1)) + 1 },
    });
    const list = Array.isArray(payload) ? payload : asArray(payload?.list);
    const items = list.map((raw) => normalizeCollection(raw, type === 'album' ? 'album' : 'playlist')).filter(Boolean);
    return { items: items.slice(offset, offset + limit), hasMore: offset + limit < items.length };
  };

  const handle = folium.sources.register({
    id: SOURCE_ID,
    displayName: folium.i18n.key('source.name'),
    shortName: folium.i18n.key('source.short'),
    mark: { letter: 'L', color: '#3b7ea1' },
    getAvailability: () => ({ configured: true }),
    capabilities: {
      'search@1': {
        searchSongs,
        searchPlaylists: (query, limit, offset) => searchCollections('playlist', query, limit, offset),
        searchAlbums: (query, limit, offset) => searchCollections('album', query, limit, offset),
      },
      'playback.audio@1': {
        audioQualityLevels: ['standard', 'high', 'lossless'],
        async getAudioSource(song, quality) {
          const songInfo = songInfoOf(song);
          if (!songInfo.source || !songInfo.songmid) return null;
          const q = quality === 'hires' ? 'flac24bit' : quality === 'lossless' ? 'flac' : quality === 'high' ? '320k' : '128k';
          const payload = await request('/api/music/url', {
            method: 'POST',
            body: { songInfo, quality: q, enableAutoSwitchApiSource: true, excludeApiSources: 'extra:soda' },
          });
          const url = text(payload?.url);
          if (!/^https?:\/\//i.test(url)) return null;
          return { url };
        },
      },
      'lyrics@1': {
        async getLyrics(song) {
          const songInfo = songInfoOf(song);
          if (!songInfo.source || !songInfo.songmid) return null;
          const payload = await request('/api/music/lyric', {
            query: { source: songInfo.source, songmid: songInfo.songmid, name: songInfo.name, singer: songInfo.singer },
          });
          const lyric = text(payload?.lyric);
          if (!lyric) return null;
          return {
            main: {
              format: 'lrc',
              text: lyric,
              ...(text(payload?.tlyric) ? { translationText: text(payload?.tlyric) } : {}),
            },
          };
        },
      },
      'catalog@1': {
        canResolveSongCatalogRefs: () => false,
        async getPlaylistTracks(id, limit, offset) {
          const [source, tag, ...rest] = String(id).split(':');
          const nativeId = rest.join(':');
          if (!source || !nativeId) return { items: [], hasMore: false };
          const payload = await request('/api/music/songList/detail', {
            query: { source, id: nativeId, page: Math.floor(offset / Math.max(limit, 1)) + 1 },
          });
          return songPage(asArray(payload?.list), limit, 0, toNumber(payload?.total) || undefined, source);
        },
        async getAlbumTracks(id, limit = 50, offset = 0) {
          const [source, tag, ...rest] = String(id).split(':');
          const nativeId = rest.join(':');
          if (!source || !nativeId) return { items: [], hasMore: false };
          const payload = await request('/api/music/albumSongs', { query: { source, id: nativeId } });
          return songPage(asArray(payload?.list ?? payload), limit, offset, undefined, source);
        },
      },
    },
  });

  return () => {};
}
