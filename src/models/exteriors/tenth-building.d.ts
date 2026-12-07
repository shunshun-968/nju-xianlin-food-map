import type { ExteriorGeometryModel } from './types';
export type PreparedTenthBatches = Record<string, Array<{ count: number; geometry: unknown } | null>>;
export function createBuilding(options?: { preparedBatches?: PreparedTenthBatches }): ExteriorGeometryModel;
