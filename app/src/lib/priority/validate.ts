/**
 * Öncelik katmanı doğrulayıcısı (P0b + P0).
 *
 * Kapsam: şema/enum/zorunlu alan kontrolleri, Invariant A/B, veri durumu
 * (`NO_DATA` / `INVALID_DATA` / `OK`).
 *
 * P0 sayım kuralları (117, 19/58/31/9, 111/4/2, 132 bağ) yalnız
 * `enforceP0Counts` açıkken zorlanır; varsayılan kapalıyken sayımlar hesaplanır
 * ama zorlanmaz (P0b davranışı). Açıkken Invariant C ve `evidence.note`
 * zorunluluğu da devreye girer.
 *
 * Saf modül: `@/` takma adı veya JSON importu yok.
 */
import {
  CONFIDENCE_VALUES,
  CONFLICT_STATUS_VALUES,
  COVERAGE_VALUES,
  CURRICULUM_PRIORITY_VALUES,
  EVIDENCE_LEVEL_VALUES,
  EXAM_VALUES,
  MATCH_TYPE_VALUES,
  PRIORITY_BASIS_VALUES,
  PROVENANCE_STATUS_VALUES,
  QUESTION_DATA_STATUS_VALUES,
  SOURCE_RELATION_VALUES,
  VIEW_SCOPE_VALUES,
} from "./schema.ts";
import type {
  Confidence,
  CurriculumPriority,
  PriorityBasis,
  PriorityLink,
  PriorityRecord,
  ProvenanceStatus,
  SourceRelation,
  ViewScope,
} from "./schema.ts";

export type ValidationStatus = "NO_DATA" | "INVALID_DATA" | "OK";

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

export interface LayerCounts {
  records: number;
  curriculumPriority: Record<CurriculumPriority, number>;
  priorityBasis: Record<PriorityBasis, number>;
  sourceRelation: Record<SourceRelation, number>;
  provenanceStatus: Record<ProvenanceStatus, number>;
  viewScope: Record<ViewScope, number>;
  sourceConflict: number;
}

export interface ValidationResult {
  status: ValidationStatus;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  counts: LayerCounts | null;
}

export interface LayerInput {
  records?: unknown;
  links?: unknown;
}

/**
 * P0 kararlarıyla sabitlenen beklenen sayımlar (A sınıfı yapısal kontroller).
 * Uyuşmazlık `INVALID_DATA` üretir; bu sayımlar veri üretmez veya sınıf atamaz.
 */
export const P0_EXPECTED_COUNTS = {
  records: 117,
  curriculumPriority: { A: 19, B: 58, C: 31, D: 9 },
  priorityBasis: { individual: 0, "rule-derived": 6, unknown: 111 },
  sourceRelation: { "own-row": 0, "shared-row": 2, "combined-row": 20, unknown: 95 },
  provenanceStatus: { verified: 0, "second-hand": 116, conflicting: 1, unknown: 0 },
  viewScope: { TYT: 111, AYT_ADAYI: 2, DISARIDA: 4 },
  sourceConflict: 6,
  links: 132,
  linkConfidence: { high: 0, medium: 0, low: 0, unknown: 132 },
} as const;

export interface ValidateOptions {
  /**
   * P0 modu: A sınıfı sayımlar, Invariant C ve `evidence.note` zorunluluğu devreye girer;
   * `verified > 0` uyarı yerine `INVALID_DATA` olur. Varsayılan kapalıdır (P0b davranışı korunur).
   */
  enforceP0Counts?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isEnumValue<T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === "string" && (values as readonly string[]).includes(value);
}

function isPriorityOrNull(value: unknown): value is CurriculumPriority | null {
  return value === null || isEnumValue(CURRICULUM_PRIORITY_VALUES, value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

class IssueCollector {
  readonly errors: ValidationIssue[] = [];
  readonly warnings: ValidationIssue[] = [];

  error(path: string, code: string, message: string): void {
    this.errors.push({ path, code, message });
  }

  warn(path: string, code: string, message: string): void {
    this.warnings.push({ path, code, message });
  }
}

function requireEnum<T extends readonly string[]>(
  collector: IssueCollector,
  object: Record<string, unknown>,
  field: string,
  path: string,
  values: T,
  label: string,
): void {
  const value = object[field];
  if (value === undefined) {
    collector.error(`${path}.${field}`, "MISSING_FIELD", `zorunlu alan yok (${label})`);
    return;
  }
  if (!isEnumValue(values, value)) {
    collector.error(
      `${path}.${field}`,
      "INVALID_ENUM",
      `geçersiz ${label}: ${JSON.stringify(value)}; izinli değerler: ${values.join(" | ")}`,
    );
  }
}

function requireString(
  collector: IssueCollector,
  object: Record<string, unknown>,
  field: string,
  path: string,
): void {
  const value = object[field];
  if (value === undefined) {
    collector.error(`${path}.${field}`, "MISSING_FIELD", "zorunlu alan yok");
    return;
  }
  if (!isNonEmptyString(value)) {
    collector.error(`${path}.${field}`, "INVALID_TYPE", "boş olmayan metin bekleniyordu");
  }
}

function checkQuestionData(collector: IssueCollector, value: unknown, path: string): void {
  if (!isObject(value)) {
    collector.error(path, "INVALID_TYPE", "nesne bekleniyordu (questionData)");
    return;
  }
  if (typeof value.value !== "number" || !Number.isFinite(value.value)) {
    collector.error(`${path}.value`, "INVALID_TYPE", "sonlu sayı bekleniyordu");
  }
  if (!isNonEmptyString(value.unit)) {
    collector.error(`${path}.unit`, "INVALID_TYPE", "boş olmayan metin bekleniyordu");
  }
  requireEnum(collector, value, "status", path, QUESTION_DATA_STATUS_VALUES, "questionData.status");
}

function checkSourceConflict(collector: IssueCollector, value: unknown, path: string): void {
  if (value === null) return;
  if (!isObject(value)) {
    collector.error(path, "INVALID_TYPE", "null veya nesne bekleniyordu (sourceConflict)");
    return;
  }
  for (const field of ["tableClass", "listClass"] as const) {
    if (!isEnumValue(CURRICULUM_PRIORITY_VALUES, value[field])) {
      collector.error(
        `${path}.${field}`,
        "INVALID_ENUM",
        `geçersiz sınıf: ${JSON.stringify(value[field])}; izinli değerler: A | B | C | D`,
      );
    }
  }
  if (!isEnumValue(CONFLICT_STATUS_VALUES, value.status)) {
    collector.error(
      `${path}.status`,
      "INVALID_ENUM",
      `V1'de yalnız "unresolved" kabul edilir; gelen: ${JSON.stringify(value.status)}`,
    );
  }
  requireEnum(collector, value, "evidenceLevel", path, EVIDENCE_LEVEL_VALUES, "sourceConflict.evidenceLevel");
}

function checkRecord(collector: IssueCollector, value: unknown, index: number): boolean {
  const path = `records[${index}]`;
  if (!isObject(value)) {
    collector.error(path, "INVALID_TYPE", "nesne bekleniyordu (kayıt)");
    return false;
  }

  requireString(collector, value, "strategyId", path);
  requireEnum(collector, value, "exam", path, EXAM_VALUES, "exam");
  requireString(collector, value, "subject", path);
  requireString(collector, value, "topic", path);

  if (!("curriculumPriority" in value)) {
    collector.error(`${path}.curriculumPriority`, "MISSING_FIELD", "zorunlu alan yok");
  } else if (!isPriorityOrNull(value.curriculumPriority)) {
    collector.error(
      `${path}.curriculumPriority`,
      "INVALID_ENUM",
      `geçersiz sınıf: ${JSON.stringify(value.curriculumPriority)}; izinli değerler: A | B | C | D | null`,
    );
  }

  requireEnum(collector, value, "priorityBasis", path, PRIORITY_BASIS_VALUES, "priorityBasis");
  requireEnum(collector, value, "provenanceStatus", path, PROVENANCE_STATUS_VALUES, "provenanceStatus");
  requireEnum(collector, value, "sourceRelation", path, SOURCE_RELATION_VALUES, "sourceRelation");
  requireEnum(collector, value, "viewScope", path, VIEW_SCOPE_VALUES, "viewScope");

  if (!("displayMarker" in value)) {
    collector.error(`${path}.displayMarker`, "MISSING_FIELD", "zorunlu alan yok (null veya \"C*\")");
  } else if (value.displayMarker !== null && value.displayMarker !== "C*") {
    collector.error(
      `${path}.displayMarker`,
      "INVALID_ENUM",
      `geçersiz değer: ${JSON.stringify(value.displayMarker)}; izinli: null | "C*"`,
    );
  }

  if (!("questionData" in value)) {
    collector.error(`${path}.questionData`, "MISSING_FIELD", "zorunlu alan yok");
  } else {
    checkQuestionData(collector, value.questionData, `${path}.questionData`);
  }

  if (!("sourceConflict" in value)) {
    collector.error(`${path}.sourceConflict`, "MISSING_FIELD", "zorunlu alan yok (null veya nesne)");
  } else {
    checkSourceConflict(collector, value.sourceConflict, `${path}.sourceConflict`);
  }

  if (!("evidenceNote" in value)) {
    collector.error(`${path}.evidenceNote`, "MISSING_FIELD", "zorunlu alan yok (null veya metin)");
  } else if (value.evidenceNote !== null && typeof value.evidenceNote !== "string") {
    collector.error(`${path}.evidenceNote`, "INVALID_TYPE", "null veya metin bekleniyordu");
  }

  requireString(collector, value, "sourceRef", path);

  if (!("notes" in value)) {
    collector.error(`${path}.notes`, "MISSING_FIELD", "zorunlu alan yok");
  } else if (!isStringArray(value.notes)) {
    collector.error(`${path}.notes`, "INVALID_TYPE", "metin dizisi bekleniyordu");
  }

  return true;
}

function checkLink(collector: IssueCollector, value: unknown, index: number): boolean {
  const path = `links[${index}]`;
  if (!isObject(value)) {
    collector.error(path, "INVALID_TYPE", "nesne bekleniyordu (bağ)");
    return false;
  }

  requireString(collector, value, "strategyId", path);

  if (!isObject(value.target)) {
    collector.error(`${path}.target`, "INVALID_TYPE", "nesne bekleniyordu (hedef)");
  } else {
    requireEnum(collector, value.target, "exam", `${path}.target`, EXAM_VALUES, "target.exam");
    requireString(collector, value.target, "subject", `${path}.target`);
    requireString(collector, value.target, "topic", `${path}.target`);
  }

  requireEnum(collector, value, "matchType", path, MATCH_TYPE_VALUES, "matchType");

  if (!("priorityForTarget" in value)) {
    collector.error(`${path}.priorityForTarget`, "MISSING_FIELD", "zorunlu alan yok (sınıf veya null)");
  } else if (!isPriorityOrNull(value.priorityForTarget)) {
    collector.error(
      `${path}.priorityForTarget`,
      "INVALID_ENUM",
      `geçersiz sınıf: ${JSON.stringify(value.priorityForTarget)}; izinli değerler: A | B | C | D | null`,
    );
  }

  if (typeof value.transferAllowed !== "boolean") {
    collector.error(`${path}.transferAllowed`, "INVALID_TYPE", "boolean bekleniyordu");
  }

  requireEnum(collector, value, "confidence", path, CONFIDENCE_VALUES, "confidence");
  requireEnum(collector, value, "coverage", path, COVERAGE_VALUES, "coverage");

  if (!isStringArray(value.warnings)) {
    collector.error(`${path}.warnings`, "INVALID_TYPE", "metin dizisi bekleniyordu");
  }

  if (!isObject(value.evidence)) {
    collector.error(`${path}.evidence`, "INVALID_TYPE", "nesne bekleniyordu (evidence)");
  }

  return true;
}

function buildCounts(records: PriorityRecord[]): LayerCounts {
  const counts: LayerCounts = {
    records: records.length,
    curriculumPriority: { A: 0, B: 0, C: 0, D: 0 },
    priorityBasis: { individual: 0, "rule-derived": 0, unknown: 0 },
    sourceRelation: { "own-row": 0, "shared-row": 0, "combined-row": 0, unknown: 0 },
    provenanceStatus: { verified: 0, "second-hand": 0, conflicting: 0, unknown: 0 },
    viewScope: { TYT: 0, AYT_ADAYI: 0, DISARIDA: 0 },
    sourceConflict: 0,
  };

  for (const record of records) {
    if (record.curriculumPriority !== null) counts.curriculumPriority[record.curriculumPriority] += 1;
    counts.priorityBasis[record.priorityBasis] += 1;
    counts.sourceRelation[record.sourceRelation] += 1;
    counts.provenanceStatus[record.provenanceStatus] += 1;
    counts.viewScope[record.viewScope] += 1;
    if (record.sourceConflict !== null) counts.sourceConflict += 1;
  }

  return counts;
}

function buildLinkConfidenceCounts(links: unknown[]): Record<string, number> {
  const counts: Record<string, number> = { high: 0, medium: 0, low: 0, unknown: 0 };
  for (const link of links) {
    if (!isObject(link)) continue;
    if (isEnumValue(CONFIDENCE_VALUES, link.confidence)) counts[link.confidence] += 1;
  }
  return counts;
}

function compareCountGroup(
  collector: IssueCollector,
  path: string,
  actual: Record<string, number>,
  expected: Record<string, number>,
): void {
  for (const key of Object.keys(expected)) {
    const got = actual[key] ?? 0;
    if (got !== expected[key]) {
      collector.error(
        `${path}.${key}`,
        "P0_COUNT_MISMATCH",
        `beklenen ${expected[key]}, gelen ${got}; A sınıfı sayım uyuşmazlığı`,
      );
    }
  }
}

function checkP0Counts(
  collector: IssueCollector,
  records: PriorityRecord[],
  links: unknown[],
  linkListPresent: boolean,
): void {
  const counts = buildCounts(records);
  if (counts.records !== P0_EXPECTED_COUNTS.records) {
    collector.error("records", "P0_COUNT_MISMATCH", `beklenen ${P0_EXPECTED_COUNTS.records} kayıt, gelen ${counts.records}`);
  }
  compareCountGroup(collector, "records.curriculumPriority", counts.curriculumPriority, P0_EXPECTED_COUNTS.curriculumPriority);
  compareCountGroup(collector, "records.priorityBasis", counts.priorityBasis, P0_EXPECTED_COUNTS.priorityBasis);
  compareCountGroup(collector, "records.sourceRelation", counts.sourceRelation, P0_EXPECTED_COUNTS.sourceRelation);
  compareCountGroup(collector, "records.provenanceStatus", counts.provenanceStatus, P0_EXPECTED_COUNTS.provenanceStatus);
  compareCountGroup(collector, "records.viewScope", counts.viewScope, P0_EXPECTED_COUNTS.viewScope);
  if (counts.sourceConflict !== P0_EXPECTED_COUNTS.sourceConflict) {
    collector.error(
      "records.sourceConflict",
      "P0_COUNT_MISMATCH",
      `beklenen ${P0_EXPECTED_COUNTS.sourceConflict} çelişkili kayıt, gelen ${counts.sourceConflict}`,
    );
  }
  if (counts.provenanceStatus.verified > 0) {
    collector.error(
      "records.provenanceStatus.verified",
      "P0_VERIFIED_PRESENT",
      `${counts.provenanceStatus.verified} kayıt "verified" işaretli; P0'da birinci el kanıt yoktur, beklenen 0`,
    );
  }
  if (!linkListPresent) {
    collector.error(
      "links",
      "P0_LINKS_MISSING",
      `P0'da bağ listesi zorunlu: ${P0_EXPECTED_COUNTS.links} bağ beklenir; links.json yok veya dizi değil`,
    );
    return;
  }
  if (links.length !== P0_EXPECTED_COUNTS.links) {
    collector.error("links", "P0_COUNT_MISMATCH", `beklenen ${P0_EXPECTED_COUNTS.links} bağ, gelen ${links.length}`);
  }
  compareCountGroup(collector, "links.confidence", buildLinkConfidenceCounts(links), P0_EXPECTED_COUNTS.linkConfidence);
}

/**
 * `meta.json` sözleşmesi: sürüm, kaynak SHA, sayımlar, `unexplainedDelta` anlamı.
 * Eksik/yanlış alan → `INVALID_DATA`.
 */
export function validatePriorityMeta(meta: unknown): ValidationResult {
  const collector = new IssueCollector();
  if (!isObject(meta)) {
    return {
      status: "INVALID_DATA",
      errors: [{ path: "meta", code: "INVALID_TYPE", message: "nesne bekleniyordu (meta.json)" }],
      warnings: [],
      counts: null,
    };
  }

  requireString(collector, meta, "layerVersion", "meta");

  if (!("generatedAt" in meta)) {
    collector.error("meta.generatedAt", "MISSING_FIELD", "zorunlu alan yok (metin veya null)");
  } else if (meta.generatedAt !== null && typeof meta.generatedAt !== "string") {
    collector.error("meta.generatedAt", "INVALID_TYPE", "metin veya null bekleniyordu");
  }

  if (!Array.isArray(meta.sourceSha256)) {
    collector.error("meta.sourceSha256", "INVALID_TYPE", "metin dizisi bekleniyordu (kaynak SHA-256)");
  } else if (!isStringArray(meta.sourceSha256)) {
    collector.error("meta.sourceSha256", "INVALID_TYPE", "her öğe SHA-256 metni olmalı");
  }

  if (!isObject(meta.counts)) {
    collector.error("meta.counts", "MISSING_FIELD", "sayım nesnesi yok");
  }

  if (meta.unexplainedDelta !== 2) {
    collector.error("meta.unexplainedDelta", "INVALID_META_VALUE", "beklenen değer 2");
  }
  if (meta.unexplainedDeltaMeaning !== "count-difference") {
    collector.error("meta.unexplainedDeltaMeaning", "INVALID_META_VALUE", 'beklenen değer "count-difference"');
  }
  if (typeof meta.unexplainedDeltaVerified !== "boolean") {
    collector.error("meta.unexplainedDeltaVerified", "INVALID_TYPE", "boolean bekleniyordu");
  } else if (meta.unexplainedDeltaVerified !== false) {
    collector.error("meta.unexplainedDeltaVerified", "INVALID_META_VALUE", "doğrulanmış kaynak açıklaması yoktur; false beklenir");
  }

  if (collector.errors.length > 0) {
    return { status: "INVALID_DATA", errors: collector.errors, warnings: collector.warnings, counts: null };
  }
  return { status: "OK", errors: [], warnings: collector.warnings, counts: null };
}

/**
 * Katmanı doğrular.
 *
 * - `records` yok/null veya boş dizi → `NO_DATA` (bağlar geçerliyse)
 * - `records` dizi değil → `INVALID_DATA`
 * - `links` bozuk → `INVALID_DATA` (kayıtlar boş olsa bile)
 * - kayıt varsa: şema + enum + invariantlar; hata varsa `INVALID_DATA`
 * - `enforceP0Counts` açıksa: A sınıfı sayımlar, Invariant C ve `evidence.note` zorunluluğu
 * - hata yoksa `OK` ve sayımlar döner
 */
export function validatePriorityLayer(input: LayerInput, options: ValidateOptions = {}): ValidationResult {
  const collector = new IssueCollector();
  const recordsInput = input.records;

  if (recordsInput !== undefined && recordsInput !== null && !Array.isArray(recordsInput)) {
    return {
      status: "INVALID_DATA",
      errors: [
        {
          path: "records",
          code: "INVALID_TYPE",
          message: "kayıt listesi dizi olmalıydı; dosya bozuk veya yanlış biçimde",
        },
      ],
      warnings: [],
      counts: null,
    };
  }

  const linksInput = input.links;
  const links: unknown[] = Array.isArray(linksInput) ? linksInput : [];
  if (linksInput !== undefined && linksInput !== null && !Array.isArray(linksInput)) {
    collector.error("links", "INVALID_TYPE", "bağ listesi dizi olmalıydı");
  }
  links.forEach((link, index) => checkLink(collector, link, index));

  if (options.enforceP0Counts) {
    links.forEach((link, index) => {
      if (!isObject(link) || !isObject(link.evidence)) return;
      if (!isNonEmptyString(link.evidence.note)) {
        collector.error(
          `links[${index}].evidence.note`,
          "EVIDENCE_NOTE_MISSING",
          "P0'da her bağ için boş olmayan kanıt notu zorunlu; boş {} reddedilir",
        );
      }
    });
  }

  // Invariant A: transferAllowed=false ⇒ priorityForTarget=null
  links.forEach((link, index) => {
    if (!isObject(link)) return;
    if (link.transferAllowed === false && link.priorityForTarget !== null) {
      collector.error(
        `links[${index}]`,
        "INVARIANT_A",
        "transferAllowed=false iken priorityForTarget null olmalı; aksi halde sınıf taşınmış sayılır",
      );
    }
  });

  // Invariant C: transferAllowed=true ⇒ priorityForTarget≠null
  if (options.enforceP0Counts) {
    links.forEach((link, index) => {
      if (!isObject(link)) return;
      if (link.transferAllowed === true && link.priorityForTarget === null) {
        collector.error(
          `links[${index}]`,
          "INVARIANT_C",
          "transferAllowed=true iken priorityForTarget null olamaz; aktarım sınıfsız gösterilemez",
        );
      }
    });
  }

  if (recordsInput === undefined || recordsInput === null || recordsInput.length === 0) {
    if (collector.errors.length > 0) {
      return {
        status: "INVALID_DATA",
        errors: collector.errors,
        warnings: collector.warnings,
        counts: null,
      };
    }
    return { status: "NO_DATA", errors: [], warnings: [], counts: null };
  }

  recordsInput.forEach((record, index) => checkRecord(collector, record, index));

  const seen = new Set<string>();
  recordsInput.forEach((record, index) => {
    if (!isObject(record) || !isNonEmptyString(record.strategyId)) return;
    if (seen.has(record.strategyId)) {
      collector.error(
        `records[${index}].strategyId`,
        "DUPLICATE_ID",
        `mükerrer kimlik: ${record.strategyId}`,
      );
    }
    seen.add(record.strategyId);
  });

  if (!Array.isArray(linksInput)) {
    collector.warn("links", "LINKS_MISSING", "bağ listesi yok; Invariant B yalnız mevcut bağlar üzerinde kontrol edildi");
  }

  // Invariant B: viewScope≠TYT ⇒ ilgili tüm bağlarda transferAllowed=false
  const nonTyt = new Map<string, ViewScope>();
  recordsInput.forEach((record) => {
    if (!isObject(record)) return;
    if (!isNonEmptyString(record.strategyId)) return;
    if (!isEnumValue(VIEW_SCOPE_VALUES, record.viewScope)) return;
    if (record.viewScope !== "TYT") nonTyt.set(record.strategyId, record.viewScope);
  });
  links.forEach((link, index) => {
    if (!isObject(link) || !isNonEmptyString(link.strategyId)) return;
    const scope = nonTyt.get(link.strategyId);
    if (scope && link.transferAllowed === true) {
      collector.error(
        `links[${index}]`,
        "INVARIANT_B",
        `kayıt ${link.strategyId} için viewScope=${scope}; transferAllowed true olamaz`,
      );
    }
  });

  const records = recordsInput as unknown as PriorityRecord[];

  if (options.enforceP0Counts && collector.errors.length === 0) {
    checkP0Counts(collector, records, links, Array.isArray(linksInput));
  }

  if (collector.errors.length > 0) {
    return {
      status: "INVALID_DATA",
      errors: collector.errors,
      warnings: collector.warnings,
      counts: null,
    };
  }

  const verifiedCount = records.filter((record) => record.provenanceStatus === "verified").length;
  if (!options.enforceP0Counts && verifiedCount > 0) {
    collector.warn(
      "records",
      "VERIFIED_PRESENT",
      `${verifiedCount} kayıt "verified" işaretli; birinci el kanıt kaynağı istenmeli (bugün beklenen: 0)`,
    );
  }

  return {
    status: "OK",
    errors: [],
    warnings: collector.warnings,
    counts: buildCounts(records),
  };
}

/** Anlaşılır, satır satır hata raporu (UI ve CLI için). */
export function formatValidationReport(result: ValidationResult): string {
  const lines: string[] = [];
  const labels: Record<ValidationStatus, string> = {
    NO_DATA: "Veri yok (katman devre dışı, uygulama normal çalışır)",
    INVALID_DATA: "Veri geçersiz (katman devre dışı)",
    OK: "Veri geçerli",
  };
  lines.push(`Durum: ${result.status} — ${labels[result.status]}`);
  if (result.counts) {
    lines.push(
      `Kayıt: ${result.counts.records} · çelişki: ${result.counts.sourceConflict} · doğrulanmış: ${result.counts.provenanceStatus.verified}`,
    );
  }
  for (const issue of result.errors) lines.push(`HATA  [${issue.code}] ${issue.path}: ${issue.message}`);
  for (const issue of result.warnings) lines.push(`UYARI [${issue.code}] ${issue.path}: ${issue.message}`);
  return lines.join("\n");
}

export type { PriorityLink, PriorityRecord, Confidence };
