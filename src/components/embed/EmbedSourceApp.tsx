// src/components/embed/EmbedSourceApp.tsx
// Bootstrap entry for the lxserver embed surface (?embed=1).
// Builds a postMessage-driven WebLyricSource and hands it to the source-neutral
// ObsWebSourceApp shell; appearance comes from the same cfg shortcode as other web sources.
// Audio bands (if any) are injected through a ref that ObsWebSourceApp samples each frame.

import React, { useMemo, useRef } from 'react';
import ObsWebSourceApp from '../obs/ObsWebSourceApp';
import { useEmbedSource, EMPTY_EMBED_BANDS, type EmbedBands } from './useEmbedSource';
import { buildObsAppearanceFromShortcode, parseObsWebParams } from '../../utils/obsWebAppearance';

const EmbedSourceApp: React.FC = () => {
  const paramsRef = useRef(parseObsWebParams(window.location.search, window.location.hash));
  const { cfg, isDaylight, transparent, visualizer, themeMode, language } = paramsRef.current;

  // Same-origin / parent-configurable origin. '*' is the pragmatic default for a
  // self-hosted lxserver embed; a strict origin can be passed as &allowedOrigin=.
  const allowedOrigin = useMemo(() => {
    const q = new URLSearchParams(window.location.search).get('allowedOrigin');
    return q || '*';
  }, []);

  const bandsRef = useRef<EmbedBands>({ ...EMPTY_EMBED_BANDS });
  const source = useEmbedSource(allowedOrigin, bandsRef);
  const appearance = useMemo(
    () => buildObsAppearanceFromShortcode(cfg, { isDaylight, transparent, visualizerOverride: visualizer, themeMode }),
    [cfg, isDaylight, transparent, visualizer, themeMode],
  );

  return (
    <ObsWebSourceApp
      source={source}
      appearance={appearance}
      language={language}
      embedBandsRef={bandsRef}
    />
  );
};

export default EmbedSourceApp;
