// src/components/embed/useEmbedSource.ts
// postMessage-driven WebLyricSource for the lxserver embed surface.
// The parent page (lxserver web player) pushes song/lyric/clock/audio messages;
// this hook keeps a neutral WebLyricSource state that ObsWebSourceApp consumes.
// It never touches Web Audio or the audio element — audio bands are injected
// separately via EmbedBands, so native mobile playback is preserved.

import { useEffect, useRef, useState } from 'react';
import { parseLyricsAsync } from '../../utils/lyrics/workerClient';
import { currentWebLyricTimeSec } from '../../utils/webLyricSource';
import { initialWebLyricSourceState } from '../../types/webLyricSource';
import type { WebLyricSource, WebLyricSourceState, WebLyricClock } from '../../types/webLyricSource';
import type { LyricData } from '../../types';

export interface EmbedBands {
  bass: number;
  lowMid: number;
  mid: number;
  vocal: number;
  treble: number;
  power: number;
  beat: number;
  /** Parent has no analyser (mobile): drive the static / low-energy branch predictably. */
  degraded: boolean;
  spectrum: Uint8Array;
}

export const EMPTY_EMBED_BANDS: EmbedBands = {
  bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, power: 0, beat: 0,
  degraded: true,
  spectrum: new Uint8Array(0),
};

interface EmbedMessage {
  type: string;
  [key: string]: unknown;
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/**
 * Build a postMessage-driven WebLyricSource.
 * @param allowedOrigin  '*' accepts any origin (lxserver same/embedded origin); otherwise exact match.
 * @param bandsRef       mutable ref the parent's audio messages write into; ObsWebSourceApp reads it each frame.
 */
export function useEmbedSource(allowedOrigin: string, bandsRef: React.MutableRefObject<EmbedBands>): WebLyricSource {
  const [state, setState] = useState<WebLyricSourceState>(initialWebLyricSourceState);

  // Guards out-of-order async lyric parses so an old song never overwrites a new one.
  const lyricRequestIdRef = useRef(0);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (allowedOrigin !== '*' && event.origin !== allowedOrigin) return;
      const msg = (event.data || {}) as EmbedMessage;
      if (typeof msg.type !== 'string' || !msg.type.startsWith('folia:')) return;

      switch (msg.type) {
        case 'folia:song': {
          const name = String(msg.name ?? '');
          const artist = String(msg.artist ?? '');
          const coverUrl = typeof msg.coverUrl === 'string' ? msg.coverUrl : null;
          setState((s) => ({
            ...s,
            connectionStatus: 'connected',
            playerState: s.clock.playing ? 'playing' : 'paused',
            track: name || artist ? { name, artist, coverUrl, seed: name || 'lxserver-embed' } : null,
          }));
          break;
        }
        case 'folia:lyric': {
          const content = typeof msg.content === 'string' ? msg.content : '';
          const format = msg.format === 'awlrc' || msg.format === 'qrc' ? msg.format : 'lrc';
          const translation = typeof msg.translation === 'string' ? msg.translation : undefined;
          const romanization = typeof msg.romanization === 'string' ? msg.romanization : undefined;
          const requestId = lyricRequestIdRef.current + 1;
          lyricRequestIdRef.current = requestId;
          if (!content.trim()) {
            setState((s) => ({ ...s, lyrics: null }));
            break;
          }
          void parseLyricsAsync(format, content, translation, undefined, romanization)
            .then((parsed: LyricData | null) => {
              if (lyricRequestIdRef.current === requestId) setState((s) => ({ ...s, lyrics: parsed }));
            })
            .catch(() => {
              // Keep previous lyrics on parse failure.
            });
          break;
        }
        case 'folia:clock': {
          // positionMs is the anchor real-time position; sampledAtMs is when the parent sampled it.
          const positionMs = num(msg.positionMs);
          const durationMs = num(msg.durationMs);
          const sampledAtMs = num(msg.sampledAtMs, Date.now());
          const playing = msg.playing === true;
          setState((s) => {
            const clock: WebLyricClock = {
              positionSec: positionMs / 1000,
              durationSec: durationMs / 1000,
              anchoredAtMs: sampledAtMs,
              playing,
            };
            return {
              ...s,
              clock,
              playerState: playing ? 'playing' : 'paused',
            };
          });
          break;
        }
        case 'folia:audio': {
          const degraded = msg.degraded === true || !bandsRef.current;
          bandsRef.current = degraded
            ? {
                bass: 0, lowMid: 0, mid: 0, vocal: 0, treble: 0, power: 0, beat: 0,
                degraded: true,
                spectrum: new Uint8Array(0),
              }
            : {
                bass: num(msg.bass),
                lowMid: num(msg.lowMid),
                mid: num(msg.mid),
                vocal: num(msg.vocal),
                treble: num(msg.treble),
                power: num(msg.power),
                beat: num(msg.beat),
                degraded: false,
                spectrum: msg.spectrum instanceof Uint8Array
                  ? msg.spectrum
                  : (Array.isArray(msg.spectrum) ? Uint8Array.from(msg.spectrum as number[]) : new Uint8Array(0)),
              };
          break;
        }
        default:
          break;
      }
    };

    window.addEventListener('message', onMessage);
    // Tell the parent we are ready to receive messages.
    if (window.parent !== window) window.parent.postMessage({ type: 'folia:ready' }, '*');
    return () => window.removeEventListener('message', onMessage);
  }, [allowedOrigin, bandsRef]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const getCurrentTimeSec = (nowMs: number) => currentWebLyricTimeSec(stateRef.current.clock, nowMs);

  return { state, getCurrentTimeSec };
}
