/** Which embedding model produced a vector. Vectors from different models cannot be compared. */
export interface ModelIdentity {
  modelId: string;
  revision: string;
  dimension: number;
}
