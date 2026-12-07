import { useEffect, useMemo, useState } from 'react';
import { initialZoom, type CampusBasemap, type MapTransform } from './campus-basemap';
import { basemapLoader } from './basemap-cache';
import {
  chunksForBounds,
  mergeMapFeatures,
  viewportBounds,
  type Bounds,
  type FeatureChunk,
  type MapManifest,
} from './basemap-loading';

export function useCampusData({
  transform,
  viewport,
  priorityBounds,
  deferSurroundings = false,
}: {
  transform: MapTransform;
  viewport: { width: number; height: number };
  priorityBounds: Bounds | null;
  deferSurroundings?: boolean;
}) {
  const [manifest, setManifest] = useState<MapManifest | null>(null);
  const [baseMap, setBaseMap] = useState<CampusBasemap | null>(null);
  const [activated, setActivated] = useState<Map<string, FeatureChunk>>(new Map());
  const [error, setError] = useState('');
  const [outerError, setOuterError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [unlocked, setUnlocked] = useState(false);
  const [priorityReady, setPriorityReady] = useState(false);
  const [coreProgress, setCoreProgress] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError('');
    basemapLoader
      .loadManifest()
      .then(async (value) => {
        if (!cancelled) setCoreProgress(0.25);
        const core = await basemapLoader.loadChunk(value, value.core);
        if (!cancelled) {
          setCoreProgress(1);
          setManifest((previous) => previous ?? value);
          setBaseMap((previous) => previous ?? { ...value.metadata, features: core.features });
        }
      })
      .catch((cause: Error) => {
        if (!cancelled) setError(cause.message);
      });
    // Keep shared requests alive across StrictMode and interior/campus navigation.
    return () => {
      cancelled = true;
    };
  }, [retry]);

  useEffect(() => {
    if (priorityBounds && transform.zoom < initialZoom - 1e-5) setUnlocked(true);
  }, [priorityBounds, transform.zoom]);
  // 附近图块只随已提交的视野更新，移动过程中保留一个小缓冲区。
  const wantedBounds = priorityBounds && viewportBounds(transform, viewport, 80);
  const wanted = manifest && wantedBounds ? chunksForBounds(manifest, wantedBounds) : [];
  const wantedKey = wanted
    .map((chunk) => chunk.id)
    .sort()
    .join('|');
  useEffect(() => {
    if (!manifest || !wantedBounds || deferSurroundings) return;
    let cancelled = false;
    setOuterError(false);
    const visible = new Map<string, FeatureChunk>();
    const requests = wanted.flatMap((chunk) => {
      const cached = basemapLoader.cachedChunk(manifest, chunk);
      if (cached) {
        visible.set(chunk.id, cached);
        return [];
      }
      return [chunk];
    });
    setActivated(new Map(visible));
    setPriorityReady(!requests.length);
    void Promise.allSettled(
      requests.map(async (chunk) => {
        const data = await basemapLoader.loadChunk(manifest, chunk);
        if (cancelled) return;
        visible.set(chunk.id, data);
        setActivated(new Map(visible));
      }),
    ).then((results) => {
      if (cancelled) return;
      const failed = results.some((r) => r.status === 'rejected');
      setOuterError(failed);
      setPriorityReady(!failed);
    });
    return () => {
      cancelled = true;
    };
    // Chunk IDs, not every pointer event, define a data-loading boundary.
  }, [manifest, wantedKey, Boolean(wantedBounds), retry, deferSurroundings]);

  const map = useMemo(
    () =>
      baseMap && {
        ...baseMap,
        features: mergeMapFeatures([
          { version: 1, features: baseMap.features },
          ...activated.values(),
        ]),
      },
    [baseMap, activated],
  );
  return {
    baseMap,
    coreProgress,
    map,
    error,
    outerError,
    unlocked,
    priorityReady,
    activeBounds: unlocked ? (baseMap?.coverageBounds ?? null) : priorityBounds,
    retry: () => setRetry((value) => value + 1),
  };
}
