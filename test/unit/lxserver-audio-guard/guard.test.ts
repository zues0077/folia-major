// test/unit/lxserver-audio-guard/guard.test.ts
// 阶段4：逻辑层模拟两条音频路的互斥——display 模式拦点播+静音，player 模式全放行。
// 模拟 folium 宿主，不依赖真实 Electron/GUI/音频硬件。

import { describe, expect, it } from 'vitest';
import activate from '../../../mods/lxserver-audio-guard/client.mjs';

type Handler = (event: any) => void;

const makeHost = (initial: { mode: string; enabled?: boolean; state?: string } = { mode: 'display' }) => {
  const handlers: Record<string, Handler> = {};
  const events: string[] = [];
  let cfg = { mode: initial.mode, enabled: initial.enabled ?? true };
  let onChange: (() => void) | null = null;
  let disposed = false;
  const playback = {
    _muted: false,
    _state: initial.state ?? 'stopped',
    getVolume() { return { volume: 1, muted: this._muted }; },
    setMuted(v: boolean) { this._muted = v; events.push(`setMuted:${v}`); },
    getState() { return { state: this._state }; },
  };
  const folium = {
    env: { context: 'main' },
    log: { info() {}, warn() {} },
    playback,
    events: {
      on: (name: string, handler: Handler) => {
        handlers[name] = handler;
        return () => { delete handlers[name]; };
      },
    },
    registries: {
      settingsSections: {
        register: () => ({
          settings: {
            get: () => ({ ...cfg }),
            onChange: (fn: () => void) => { onChange = fn; return () => { onChange = null; }; },
          },
        }),
      },
    },
  };
  const dispose = activate(folium);
  return {
    playback, events, handlers,
    emit(name: string, payload: any) { handlers[name]?.(payload); },
    setMode(mode: string, enabled = true) { cfg = { mode, enabled }; onChange?.(); },
    dispose() { dispose(); disposed = true; },
    get disposed() { return disposed; },
  };
};

describe('lxserver-audio-guard mutex', () => {
  it('display mode cancels a play request before audio starts', () => {
    const host = makeHost({ mode: 'display' });
    const event = { cancelled: false, cancel() { this.cancelled = true; } };
    host.emit('playback.beforePlay', event);
    expect(event.cancelled).toBe(true);
    expect(host.events).not.toContain('setMuted:false');
  });

  it('display mode mutes when Folia unexpectedly starts playing', () => {
    const host = makeHost({ mode: 'display' });
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(host.playback._muted).toBe(true);
    expect(host.events).toContain('setMuted:true');
    // idempotent: no repeated writes
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(host.events.filter((e) => e === 'setMuted:true')).toHaveLength(1);
  });

  it('switching to player mode restores the pre-display mute state', () => {
    const host = makeHost({ mode: 'display' });
    expect(host.playback._muted).toBe(false); // was unmuted before
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(host.playback._muted).toBe(true);
    host.setMode('player');
    expect(host.playback._muted).toBe(false);
    expect(host.events).toContain('setMuted:false');
  });

  it('player mode lets plays through and never mutes', () => {
    const host = makeHost({ mode: 'player' });
    const event = { cancelled: false, cancel() { this.cancelled = true; } };
    host.emit('playback.beforePlay', event);
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(event.cancelled).toBe(false);
    expect(host.playback._muted).toBe(false);
  });

  it('disabled guard passes everything through', () => {
    const host = makeHost({ mode: 'display', enabled: false });
    const event = { cancelled: false, cancel() { this.cancelled = true; } };
    host.emit('playback.beforePlay', event);
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(event.cancelled).toBe(false);
    expect(host.playback._muted).toBe(false);
  });

  it('disposing the mod restores mute state', () => {
    const host = makeHost({ mode: 'display' });
    host.emit('playback.stateChanged', { state: 'playing' });
    expect(host.playback._muted).toBe(true);
    host.dispose();
    expect(host.playback._muted).toBe(false);
    expect(host.disposed).toBe(true);
  });

  it('display mode at activation mutes an already-playing Folia (initial-state branch)', () => {
    const host = makeHost({ mode: 'display', state: 'playing' });
    expect(host.playback._muted).toBe(true);
    expect(host.events).toContain('setMuted:true');
  });
});
