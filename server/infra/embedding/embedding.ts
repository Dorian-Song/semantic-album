import type { ModelIdentity } from '../../shared/embedding-model.js';

/**
 * Long edge of the JPEG sent for embedding. The model resizes images to about 1.3 megapixels anyway. Library
 * photos and query images must use the same size, or their vectors are not comparable.
 */
export const EMBED_LONG_EDGE = 1280;

/** Turns photos and text into vectors in one shared space. */
export interface Embedder extends ModelIdentity {
  /** Throws ServiceUnavailableError when the embedding service is disabled or unreachable. */
  embedText(text: string): Promise<Float32Array>;
  embedImage(jpeg: Buffer): Promise<Float32Array>;
}
