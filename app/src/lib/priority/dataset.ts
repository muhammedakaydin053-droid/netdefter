/**
 * P0 JSON dosyalarının TEK import noktası.
 *
 * Ham JSON'u tüketme: bu nesneyi `validatePriorityData` (`./entry.ts`) girdisi
 * olarak ver; kullanılabilir veri yalnız o çağrının `data` alanından gelir.
 * Başka hiçbir modül `@/data/priority/*.json` import etmemelidir (plan §5.3 K1).
 */

import links from "@/data/priority/links.json";
import meta from "@/data/priority/meta.json";
import records from "@/data/priority/records.json";
import type { PriorityDataInput } from "./entry.ts";

/** Doğrulanmamış ham katman; yalnız `validatePriorityData` girdisi olarak kullanılır. */
export const PRIORITY_DATASET: PriorityDataInput = { records, links, meta };
