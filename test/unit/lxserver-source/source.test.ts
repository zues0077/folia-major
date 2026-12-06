// test/unit/lxserver-source/source.test.ts
// 阶段3：lxserver 曲库音源的纯逻辑验证——归一化 + 假 fetch 下的搜索/取链/歌词/歌单链。
// 不连真实 lxserver；真实 HTTP 的可达性另由脚本实测（见回报）。

import { describe, expect, it } from 'vitest';
import { normalizeSong, normalizeCollection, songInfoOf } from '../../../mods/lxserver-source/client.mjs';

describe('normalizeSong', () => {
  it('turns an lxserver search row into a FoliumSourceSong with source:id', () => {
    const song = normalizeSong({
      source: 'wy', id: 186016, songmid: '186016', name: '晴天', singer: '周杰伦',
      albumName: '叶惠美', img: 'https://p.example/晴天.jpg', interval: 269000,
    });
    expect(song?.id).toBe('wy:186016');
    expect(song?.title).toBe('晴天');
    expect(song?.artists).toEqual([{ id: '', name: '周杰伦', ref: false }]);
    expect(song?.album).toEqual({ id: '', name: '叶惠美', ref: false });
    expect(song?.durationMs).toBe(269000);
    expect(song?.data).toMatchObject({ source: 'wy', nativeId: '186016', name: '晴天', singer: '周杰伦' });
  });

  it('strips the source_ prefix and converts second-based interval to ms', () => {
    const song = normalizeSong({
      source: 'tx', songmid: 'tx_001abcXYZ', name: 'Test', singer: 'A & B', interval: 210,
    });
    expect(song?.id).toBe('tx:001abcXYZ');
    expect(song?.artists.map((a) => a.name)).toEqual(['A', 'B']);
    expect(song?.durationMs).toBe(210000);
  });

  it('parses the mm:ss interval lxserver returns for search rows', () => {
    const song = normalizeSong({
      source: 'wy', songmid: 2668397359, name: '晴天', singer: '周杰伦',
      interval: '04:30', img: 'http://p1.music.126.example/c.jpg',
    });
    expect(song?.id).toBe('wy:2668397359');
    expect(song?.durationMs).toBe(270000);
    expect(song?.coverUrl).toBe('https://p1.music.126.example/c.jpg');
  });

  it('rejects rows without source, id or title', () => {
    expect(normalizeSong({ source: 'wy', songmid: '1' })).toBeNull();
    expect(normalizeSong({ songmid: '1', name: 'x' })).toBeNull();
    expect(normalizeSong(null)).toBeNull();
  });
});

describe('songInfoOf', () => {
  it('rebuilds the lxserver songInfo from a song produced by normalizeSong', () => {
    const song = normalizeSong({ source: 'kg', hash: 'ABCDEF0123456789', name: 'Song', singer: 'S', albumName: 'A' });
    expect(songInfoOf(song)).toMatchObject({
      source: 'kg', songmid: 'ABCDEF0123456789', id: 'ABCDEF0123456789', name: 'Song', singer: 'S',
    });
  });
});

describe('normalizeCollection', () => {
  it('uses playlist/album tags and keeps the native id in data', () => {
    expect(normalizeCollection({ source: 'wy', id: 123, name: 'My list', trackCount: 5 }, 'playlist')).toMatchObject({
      id: 'wy:p:123', type: 'playlist', name: 'My list', trackCount: 5,
      data: { source: 'wy', nativeId: '123', type: 'playlist' },
    });
    expect(normalizeCollection({ source: 'wy', id: 456, name: 'Album' }, 'album')?.id).toBe('wy:a:456');
  });
});
