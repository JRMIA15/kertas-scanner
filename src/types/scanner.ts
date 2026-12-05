export interface Point {
  x: number;
  y: number;
}

/**
 * Four normalized corner coordinates [0..1] in clockwise order:
 * [topLeft, topRight, bottomRight, bottomLeft]
 */
export type QuadPoints = [Point, Point, Point, Point];

export type FilterType = 'magic' | 'bw' | 'grayscale' | 'original';

export type RotationDegrees = 0 | 90 | 180 | 270;

export type ExportPreset = 'compact' | 'balanced' | 'high';

export interface DocumentRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  defaultFilter: FilterType;
  pageIds: string[];
}

export interface PageRecord {
  id: string;
  documentId: string;
  rawBlob: Blob;
  quadPoints: QuadPoints;
  processedBlob: Blob;
  thumbBlob: Blob;
  filterType: FilterType;
  rotationDegrees: RotationDegrees;
  width: number;
  height: number;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  defaultFilter: FilterType;
  pageCount: number;
  coverThumbBlob: Blob | null;
}
