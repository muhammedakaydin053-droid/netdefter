/**
 * Öncelik katmanı şema sabitleri ve tipleri (P0b).
 *
 * Saf modül: `@/` takma adı veya JSON importu yok; `node --test` doğrudan yükler.
 * Buradaki değerler karar belgesiyle sabittir; değiştirmek karar değişikliği gerektirir.
 */

export const PRIORITY_BASIS_VALUES = ["individual", "rule-derived", "unknown"] as const;
export type PriorityBasis = (typeof PRIORITY_BASIS_VALUES)[number];

export const SOURCE_RELATION_VALUES = ["own-row", "shared-row", "combined-row", "unknown"] as const;
export type SourceRelation = (typeof SOURCE_RELATION_VALUES)[number];

export const PROVENANCE_STATUS_VALUES = ["verified", "second-hand", "conflicting", "unknown"] as const;
export type ProvenanceStatus = (typeof PROVENANCE_STATUS_VALUES)[number];

/** Bağ düzeyi: strateji kaydı ↔ NetDefter hedefi eşleştirme güveni. */
export const CONFIDENCE_VALUES = ["high", "medium", "low", "unknown"] as const;
export type Confidence = (typeof CONFIDENCE_VALUES)[number];

export const VIEW_SCOPE_VALUES = ["TYT", "AYT_ADAYI", "DISARIDA"] as const;
export type ViewScope = (typeof VIEW_SCOPE_VALUES)[number];

export const CURRICULUM_PRIORITY_VALUES = ["A", "B", "C", "D"] as const;
export type CurriculumPriority = (typeof CURRICULUM_PRIORITY_VALUES)[number];

export const MATCH_TYPE_VALUES = [
  "BIREBIR",
  "ISIM_FARKI",
  "BIRLESTIRILMIS",
  "BOLUNMUS",
  "KISMI",
  "BELIRSIZ",
  "KARSILIK YOK",
] as const;
export type MatchType = (typeof MATCH_TYPE_VALUES)[number];

export const COVERAGE_VALUES = ["full", "partial"] as const;
export type Coverage = (typeof COVERAGE_VALUES)[number];

/** V1'de yalnız `unresolved`; çözüm durumları kapsam dışı. */
export const CONFLICT_STATUS_VALUES = ["unresolved"] as const;
export type ConflictStatus = (typeof CONFLICT_STATUS_VALUES)[number];

export const QUESTION_DATA_STATUS_VALUES = ["reported", "no-data", "zero"] as const;
export type QuestionDataStatus = (typeof QUESTION_DATA_STATUS_VALUES)[number];

export const EVIDENCE_LEVEL_VALUES = ["second-hand", "first-hand"] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVEL_VALUES)[number];

export const EXAM_VALUES = ["TYT", "AYT"] as const;
export type Exam = (typeof EXAM_VALUES)[number];

export interface PriorityQuestionData {
  value: number;
  unit: string;
  status: QuestionDataStatus;
}

export interface PrioritySourceConflict {
  tableClass: CurriculumPriority;
  listClass: CurriculumPriority;
  status: ConflictStatus;
  evidenceLevel: EvidenceLevel;
}

export interface PriorityRecord {
  strategyId: string;
  exam: Exam;
  subject: string;
  topic: string;
  curriculumPriority: CurriculumPriority | null;
  priorityBasis: PriorityBasis;
  provenanceStatus: ProvenanceStatus;
  sourceRelation: SourceRelation;
  displayMarker: "C*" | null;
  viewScope: ViewScope;
  questionData: PriorityQuestionData;
  sourceConflict: PrioritySourceConflict | null;
  evidenceNote: string | null;
  sourceRef: string;
  notes: string[];
}

export interface PriorityTarget {
  exam: Exam;
  subject: string;
  topic: string;
}

export interface PriorityLink {
  strategyId: string;
  target: PriorityTarget;
  matchType: MatchType;
  priorityForTarget: CurriculumPriority | null;
  transferAllowed: boolean;
  confidence: Confidence;
  coverage: Coverage;
  warnings: string[];
  evidence: { curriculumSubtopic?: string; note?: string };
}
