import type { ExteriorGeometryModel } from './types';
import type { BufferGeometry } from 'three';
export type PreparedTenthBatches = Record<string, Array<{ count: number; geometry: unknown } | null>>;
export function createBuilding(options?: {
  preparedBatches?: PreparedTenthBatches;
  captureBatch?: (layer: string, index: number, count: number, geometry: BufferGeometry) => void;
  createCanvas?: () => HTMLCanvasElement;
}): ExteriorGeometryModel;
