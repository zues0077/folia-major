// test/unit/lxserver-source/runtime.test.ts
// 阶段3：用假 folium 宿主跑一遍音源模组，验证四个能力真的按约定打 lxserver 的接口、参数与回包。
// 不连真实 lxserver（真实可达性另由脚本 curl 实测）。

import { describe, expect, it } from 'vitest';
import activate from '../../../mods/lxserver-source/client.mjs';

type Call = { url: string; init: any };

const makeHost = (responder: (call: Call) => any) => {
  const calls: Call[] = [];
  let registered: any = null;
  const folium = {
    env: { context: 'main' },
    i18n: { key: (key: string) => key },
    registries: {
      settingsSections: {
        register: () => ({
          settings: {
            get: () => ({ baseUrl: 'http://127.0.0.1:17952', timeoutMs: 5000 }),
          },
        }),
      },
    },
    sources: {
      register: (def: any) => { registered = def; return { changed() {}, notify() {} }; },
      error: (code: string, message: string) => Object.assign(new Error(message), { code }),
    },
    net: {
      fetch: async (url: string, init: any) => {
        calls.push({ url, init });
        const data = responder({ url, init });
        return { ok: true, status: 200, json: () => Promise.resolve(data) };
      },
    },
  };
  activate(folium);
  return { calls, getSource: () => registered };
};

const SEARCH_ROW = {
  source: 'wy', songmid: '186016', name: '晴天', singer: '周杰伦',
  albumName: '叶惠美', img: 'https://p.example/a.jpg', interval: 269000,
};

describe('lxserver-source runtime', () => {
  it('searchSongs hits /api/music/search with source=all and maps rows', async () => {
    const { calls, getSource } = makeHost(() => [SEARCH_ROW]);
    const page = await getSource().capabilities['search@1'].searchSongs('晴天', 20, 0);
    expect(calls[0].url).toContain('/api/music/search?');
    expect(calls[0].url).toContain('name=%E6%99%B4%E5%A4%A9');
    expect(calls[0].url).toContain('source=all');
    expect(calls[0].url).toContain('format=array');
    expect(page.items[0]).toMatchObject({ id: 'wy:186016', title: '晴天' });
  });

  it('getAudioSource POSTs the rebuilt songInfo to /api/music/url', async () => {
    const { calls, getSource } = makeHost(() => ({ url: 'https://cdn.example/a.flac', quality: 'flac' }));
    const song = {
      id: 'wy:186016', title: '晴天', artists: [{ name: '周杰伦' }],
      data: { source: 'wy', nativeId: '186016', name: '晴天', singer: '周杰伦' },
    };
    const audio = await getSource().capabilities['playback.audio@1'].getAudioSource(song, 'lossless');
    expect(calls[0].init.method).toBe('POST');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      songInfo: { source: 'wy', songmid: '186016', name: '晴天' },
      quality: 'flac',
    });
    expect(audio.url).toBe('https://cdn.example/a.flac');
  });

  it('getLyrics GETs /api/music/lyric with source + songmid', async () => {
    const { calls, getSource } = makeHost(() => ({ lyric: '[00:00.00]hi', tlyric: 'hi' }));
    const song = {
      id: 'wy:186016', title: '晴天', artists: [{ name: '周杰伦' }],
      data: { source: 'wy', nativeId: '186016', name: '晴天', singer: '周杰伦' },
    };
    const lyrics = await getSource().capabilities['lyrics@1'].getLyrics(song);
    expect(calls[0].url).toContain('/api/music/lyric?');
    expect(calls[0].url).toContain('source=wy');
    expect(calls[0].url).toContain('songmid=186016');
    expect(lyrics.main).toMatchObject({ format: 'lrc', text: '[00:00.00]hi', translationText: 'hi' });
  });

  it('getPlaylistTracks GETs /api/music/songList/detail and maps songs', async () => {
    const { calls, getSource } = makeHost(() => ({ list: [SEARCH_ROW], total: 1 }));
    const page = await getSource().capabilities['catalog@1'].getPlaylistTracks('wy:p:123', 30, 0);
    expect(calls[0].url).toContain('/api/music/songList/detail?');
    expect(calls[0].url).toContain('source=wy');
    expect(calls[0].url).toContain('id=123');
    expect(page.items[0].id).toBe('wy:186016');
    expect(page.total).toBe(1);
  });

  it('registers the source id declared in mod.json', () => {
    const { getSource } = makeHost(() => []);
    expect(getSource().id).toBe('lxserver');
  });
});
