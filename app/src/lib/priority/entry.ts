/**
 * P1 öncelik katmanının TEK doğrulama giriş noktası.
 *
 * Neden tek kapı: `validatePriorityLayer`'ın P0 modu (`enforceP0Counts`) opt-in
 * bir bayraktır; çağrı yerinde unutulursa bozuk P0 verisi sessizce `OK` döner.
 * Bu modül bayrağı sabitler, meta doğrulamasını zorunlu kılar ve başarısız
 * sonuçta veriyi (`data`) hiç üretmez (fail-closed).
 *
 * Saf modül: `@/` takma adı veya JSON importu yok; `node --test` doğrudan yükler.
 */

import { validatePriorityLayer, validatePriorityMeta } from "./validate.ts";
import type { LayerCounts, ValidationIssue } from "./validate.ts";
import type { PriorityLink, PriorityRecord } from "./schema.ts";

export interface PriorityDataInput {
  records: unknown;
  links: unknown;
  meta: unknown;
}

export type PriorityDataStatus = "OK" | "NO_DATA" | "INVALID_DATA";

/** Yalnız `status === "OK"` iken üretilir; doğrulanmış katman. */
export interface PriorityData {
  records: PriorityRecord[];
  links: PriorityLink[];
}

export interface PriorityDataResult {
  status: PriorityDataStatus;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  counts: LayerCounts | null;
  /** `OK` dışındaki her durumda `null`. */
  data: PriorityData | null;
}

/**
 * Katmanı ve meta'yı birlikte doğrular.
 *
 * Durum önceliği (plan D3):
 *  1. meta geçersiz → `INVALID_DATA` (kayıtlar boş olsa bile; `NO_DATA` gizlemez)
 *  2. katman geçersiz → `INVALID_DATA`
 *  3. katman boş + meta geçerli → `NO_DATA`
 *  4. aksi → `OK` + `data`
 */
export function validatePriorityData(input: PriorityDataInput): PriorityDataResult {
  const layer = validatePriorityLayer(
    { records: input.records, links: input.links },
    { enforceP0Counts: true },
  );
  const meta = validatePriorityMeta(input.meta);

  const errors = [...meta.errors, ...layer.errors];
  const warnings = [...meta.warnings, ...layer.warnings];

  if (errors.length > 0) {
    return { status: "INVALID_DATA", errors, warnings, counts: null, data: null };
  }

  if (layer.status === "NO_DATA") {
    return { status: "NO_DATA", errors: [], warnings, counts: null, data: null };
  }

  return {
    status: "OK",
    errors: [],
    warnings,
    counts: layer.counts,
    data: {
      records: input.records as PriorityRecord[],
      links: input.links as PriorityLink[],
    },
  };
}
