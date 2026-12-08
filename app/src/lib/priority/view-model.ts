/**
 * Öncelik ekranının saf görünüm modeli.
 *
 * - JSON import etmez; veri parametreyle gelir (doğrulama `./entry.ts` işidir).
 * - Girdiyi değiştirmez, yan etki üretmez; aynı girdi → aynı çıktı.
 * - Kapsam (`viewScope`), belirsizlik ve kaynak çelişkisi bilgisi korunur;
 *   `zero` durumu sınıf veya öncelik çıkarımına dönüştürülmez.
 *
 * `@/` takma adı yok; `node --test` doğrudan yükler.
 */

import {
  CURRICULUM_PRIORITY_VALUES,
  PRIORITY_BASIS_VALUES,
  PROVENANCE_STATUS_VALUES,
  SOURCE_RELATION_VALUES,
  VIEW_SCOPE_VALUES,
} from "./schema.ts";
import type {
  CurriculumPriority,
  PriorityBasis,
  PriorityLink,
  PriorityRecord,
  ProvenanceStatus,
  SourceRelation,
  ViewScope,
} from "./schema.ts";
import { CLASS_LABEL, CLASS_NONE_LABEL, CLASS_TONE, type ClassTone } from "./labels.ts";

export interface PriorityRow {
  record: PriorityRecord;
  links: PriorityLink[];
}

/** Kayıtları kaynak sırasıyla sarar; bağlar `strategyId` üzerinden eşlenir. */
export function buildRows(records: PriorityRecord[], links: PriorityLink[]): PriorityRow[] {
  const byStrategy = new Map<string, PriorityLink[]>();
  for (const link of links) {
    const list = byStrategy.get(link.strategyId);
    if (list) list.push(link);
    else byStrategy.set(link.strategyId, [link]);
  }
  return records.map((record) => ({ record, links: byStrategy.get(record.strategyId) ?? [] }));
}

export interface PrioritySummary {
  records: number;
  links: number;
  classCounts: Record<CurriculumPriority, number>;
  classless: number;
  scopeCounts: Record<ViewScope, number>;
  basisCounts: Record<PriorityBasis, number>;
  relationCounts: Record<SourceRelation, number>;
  provenanceCounts: Record<ProvenanceStatus, number>;
  sourceConflicts: number;
  verified: number;
  ruleDerived: number;
  namedInRow: number;
  zeroQuestions: number;
  noDataQuestions: number;
  combinedRow: number;
  sharedRow: number;
  partialLinks: number;
  ambiguousLinks: number;
  linkConfidenceUnknown: number;
}

function zeroed<T extends string>(keys: readonly T[]): Record<T, number> {
  const out = {} as Record<T, number>;
  for (const key of keys) out[key] = 0;
  return out;
}

/** Plan §7.3 özet sayıları — yeni metadata anahtarı üretmez, veriden hesaplar. */
export function summarize(records: PriorityRecord[], links: PriorityLink[]): PrioritySummary {
  const summary: PrioritySummary = {
    records: records.length,
    links: links.length,
    classCounts: zeroed(CURRICULUM_PRIORITY_VALUES),
    classless: 0,
    scopeCounts: zeroed(VIEW_SCOPE_VALUES),
    basisCounts: zeroed(PRIORITY_BASIS_VALUES),
    relationCounts: zeroed(SOURCE_RELATION_VALUES),
    provenanceCounts: zeroed(PROVENANCE_STATUS_VALUES),
    sourceConflicts: 0,
    verified: 0,
    ruleDerived: 0,
    namedInRow: 0,
    zeroQuestions: 0,
    noDataQuestions: 0,
    combinedRow: 0,
    sharedRow: 0,
    partialLinks: 0,
    ambiguousLinks: 0,
    linkConfidenceUnknown: 0,
  };

  for (const record of records) {
    if (record.curriculumPriority) summary.classCounts[record.curriculumPriority] += 1;
    else summary.classless += 1;
    summary.scopeCounts[record.viewScope] += 1;
    summary.basisCounts[record.priorityBasis] += 1;
    summary.relationCounts[record.sourceRelation] += 1;
    summary.provenanceCounts[record.provenanceStatus] += 1;
    if (record.sourceConflict) summary.sourceConflicts += 1;
    if (record.provenanceStatus === "verified") summary.verified += 1;
    if (record.priorityBasis === "rule-derived") summary.ruleDerived += 1;
    if (record.evidenceNote) summary.namedInRow += 1;
    if (record.questionData.status === "zero") summary.zeroQuestions += 1;
    if (record.questionData.status === "no-data") summary.noDataQuestions += 1;
    if (record.sourceRelation === "combined-row") summary.combinedRow += 1;
    if (record.sourceRelation === "shared-row") summary.sharedRow += 1;
  }

  for (const link of links) {
    if (link.matchType === "KISMI") summary.partialLinks += 1;
    if (link.matchType === "BELIRSIZ") summary.ambiguousLinks += 1;
    if (link.confidence === "unknown") summary.linkConfidenceUnknown += 1;
  }

  return summary;
}

export interface PriorityFilters {
  /** `"hepsi"` veya tanımsız → kapsam filtresi yok. */
  scope?: ViewScope | "hepsi";
  /** `"hepsi"`, boş veya tanımsız → ders filtresi yok. */
  subject?: string;
  priority?: CurriculumPriority | "hepsi";
  /** `"C*"` → yalnız kuraldan türetilmiş işaretli kayıtlar. */
  marker?: "C*" | "hepsi";
  query?: string;
}

/** Türkçe'ye duyarlı küçük harfe çevirme (I→ı, İ→i). */
function trLower(value: string): string {
  return value.toLocaleLowerCase("tr");
}

function matchesQuery(record: PriorityRecord, query: string): boolean {
  if (!query) return true;
  const haystack = trLower(`${record.strategyId} ${record.subject} ${record.topic}`);
  return haystack.includes(query);
}

/** Filtreler birleşik (AND) uygulanır; kaynak sırası korunur. */
export function filterRows(rows: PriorityRow[], filters: PriorityFilters = {}): PriorityRow[] {
  const scope = filters.scope ?? "hepsi";
  const subject = filters.subject ?? "hepsi";
  const priority = filters.priority ?? "hepsi";
  const marker = filters.marker ?? "hepsi";
  const query = trLower((filters.query ?? "").trim());

  return rows.filter(({ record }) => {
    if (scope !== "hepsi" && record.viewScope !== scope) return false;
    if (subject !== "hepsi" && subject !== "" && record.subject !== subject) return false;
    if (priority !== "hepsi" && record.curriculumPriority !== priority) return false;
    if (marker !== "hepsi" && record.displayMarker !== marker) return false;
    return matchesQuery(record, query);
  });
}

export interface ClassBadge {
  letter: CurriculumPriority | null;
  text: string;
  /** `C*` yalnız kuraldan türetilmiş kayıtta dolu. */
  marker: "C*" | null;
  /** TYT dışındaki kayıtlar soluk gösterilir; TYT önceliği değildir. */
  muted: boolean;
  tone: ClassTone;
}

/** Sınıf rozeti: A açıkça "en yüksek öncelik", B/C/D yalnız harf. */
export function classBadge(record: PriorityRecord): ClassBadge {
  const letter = record.curriculumPriority;
  return {
    letter,
    text: letter ? CLASS_LABEL[letter] : CLASS_NONE_LABEL,
    marker: record.displayMarker,
    muted: record.viewScope !== "TYT",
    tone: letter ? CLASS_TONE[letter] : "quiet",
  };
}
