/**
 * JSON yedekleme — dışa/içe aktarma.
 *
 * Bu modül SAF'tır: `@/` takma adı, JSON importu veya store'a bağımlılığı
 * yoktur; bu yüzden `node --test` doğrudan yükleyebilir. Yalnızca yedek
 * dosyasının zarfını (format + sürüm + veri) ve doğrulamasını bilir.
 *
 * Uygulama içi `DataSnapshot` (store.ts) ve `backup` alanı DEĞİŞMEZ; dışa
 * aktarılan dosya ayrı bir zarftır. Böylece mevcut yedek/sıfırlama akışı
 * bozulmadan kalır ve eski yedekler okunmaya devam eder.
 */
import type { TopicRow, WrongRow, TytExam, AytExam, DailyRow, MigrationState } from "@/lib/types";
import type { CarryItem, ScheduleSettings } from "@/lib/smart/types";
import type { PlanHistory } from "@/lib/smart/plan-history";
import { isCompleteExam } from "./calc.ts";

/** Zarfın kimliği — yanlış dosyaları erken reddetmek için. */
export const BACKUP_FORMAT = "netdefter-yks-backup";
/** Bu uygulamanın anladığı en yüksek yedek sürümü. */
export const BACKUP_VERSION = 1;

/** Dışa aktarılan yedekteki kullanıcı verisi (DataSnapshot ile aynı şekil). */
export interface BackupData {
  topics: TopicRow[];
  archivedTopics: TopicRow[];
  wrongs: WrongRow[];
  tytExams: TytExam[];
  aytExams: AytExam[];
  daily: DailyRow[];
  settings: ScheduleSettings;
  carry: CarryItem[];
  /** Yanlış kaydı kimliği → analiz edildiği tarih. */
  analyzedWrongs: Record<string, string>;
  /** `exam|subject` → son branş denemesi tarihi. */
  branchMockHistory: Record<string, string>;
  /**
   * İzlenen videolar: video kimliği → işaretlendiği tarih. Konu takibinden
   * bağımsızdır. Eski yedeklerde YOKTUR; yoksa boş kabul edilir.
   */
  watchedVideos?: Record<string, string>;
  /**
   * Kalıcı program geçmişi (`tarih` → o günün plan anlık görüntüsü). Eski
   * yedeklerde YOKTUR; ayrıştırma boş döner ve içe aktarma bozulmaz (yerel arşiv korunur).
   */
  planHistory?: PlanHistory;
  /**
   * 7 grup birleştirmesinin journal'ı. Varsa kayıpsız taşınır; şema burada
   * doğrulanır, veriyle çapraz kontrol `store.importData` tarafındadır.
   */
  migration?: MigrationState;
}

/** Yedeğe/içe aktarmaya konu, eksik veya geçersiz deneme kaydı (salt okunur rapor). */
export interface IncompleteExam {
  exam: "TYT" | "AYT";
  id: string;
  date: string;
}

/**
 * Eksik/geçersiz deneme kayıtlarını listeler. SADECE raporlar: hiçbir kaydı
 * silmez veya düzeltmez. TYT kayıtları TYT, AYT kayıtları AYT limitleriyle
 * doğrulanır.
 */
export function incompleteExams(data: {
  tytExams?: readonly TytExam[] | null;
  aytExams?: readonly AytExam[] | null;
}): IncompleteExam[] {
  const out: IncompleteExam[] = [];
  for (const e of data.tytExams ?? []) {
    if (!isCompleteExam("TYT", e)) out.push({ exam: "TYT", id: e.id, date: e.date });
  }
  for (const e of data.aytExams ?? []) {
    if (!isCompleteExam("AYT", e)) out.push({ exam: "AYT", id: e.id, date: e.date });
  }
  return out;
}

/** Rapordaki kayıtları kullanıcıya gösterilecek kısa listeye çevirir. */
export function describeIncompleteExams(list: readonly IncompleteExam[], max = 3): string {
  return list
    .slice(0, max)
    .map((e) => `${e.exam} ${e.date || "(tarihsiz)"} #${e.id}`)
    .join(", ") + (list.length > max ? "…" : "");
}

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  app: "NetDefter";
  data: BackupData;
}

/** Bir nesne alanı: nesne değilse boş nesne. Eski yedek uyumluluğu için. */
function asRecord(v: unknown): Record<string, string> {
  if (!isObject(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) if (typeof val === "string") out[k] = val;
  return out;
}

/** Kaynak durumdan (store state veya DataSnapshot) yedek verisini çıkarır. */
export function toBackupData(s: BackupData): BackupData {
  return {
    topics: s.topics ?? [],
    archivedTopics: s.archivedTopics ?? [],
    wrongs: s.wrongs ?? [],
    tytExams: s.tytExams ?? [],
    aytExams: s.aytExams ?? [],
    daily: s.daily ?? [],
    settings: s.settings,
    carry: s.carry ?? [],
    analyzedWrongs: s.analyzedWrongs ?? {},
    branchMockHistory: s.branchMockHistory ?? {},
    watchedVideos: s.watchedVideos ?? {},
    planHistory: asPlanHistory(s.planHistory),
    ...(s.migration ? { migration: s.migration } : {}),
  };
}

/** İçe aktarılan veriyi store'a uygulanabilir `DataSnapshot` şekline çevirir. */
export function toSnapshot(data: BackupData, at = new Date().toISOString()) {
  return { at, ...toBackupData(data) };
}

export function buildBackupFile(s: BackupData, at = new Date().toISOString()): BackupFile {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: at,
    app: "NetDefter",
    data: toBackupData(s),
  };
}

export function serializeBackup(s: BackupData, at = new Date().toISOString()): string {
  return JSON.stringify(buildBackupFile(s, at), null, 2);
}

/** `netdefter-yedek-YYYY-MM-DD.json` — tarih yerel saate göre. */
export function backupFilename(at = new Date()): string {
  const y = at.getFullYear();
  const m = String(at.getMonth() + 1).padStart(2, "0");
  const d = String(at.getDate()).padStart(2, "0");
  return `netdefter-yedek-${y}-${m}-${d}.json`;
}

export type ParseResult =
  | { ok: true; data: BackupData; exportedAt: string }
  | { ok: false; error: string };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Bir dizi alanı: dizi değilse boş dizi, dizi ise yalnızca nesne öğeleri. */
/**
 * Migration journal'ının YAPISAL doğrulaması (veriyle çapraz kontrol store'da).
 * `null` → geçerli; aksi hâlde kısa neden.
 */
function migrationShapeError(raw: unknown): string | null {
  if (!isObject(raw)) return "nesne değil";
  if (typeof raw.migrationVersion !== "number" || !Number.isFinite(raw.migrationVersion)) {
    return "sürüm okunamadı";
  }
  if (!isObject(raw.groups)) return "`groups` nesne değil";
  const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  for (const [key, rec] of Object.entries(raw.groups as Record<string, unknown>)) {
    if (!isObject(rec)) return `${key}: kayıt nesne değil`;
    if (rec.canonicalId !== key) return `${key}: canonicalId uyuşmuyor`;
    if (!isStrArray(rec.sourceIds)) return `${key}: sourceIds geçersiz`;
    if (!isStrArray(rec.archivedIds)) return `${key}: archivedIds geçersiz`;
    if (!isStrArray(rec.mergedFrom)) return `${key}: mergedFrom geçersiz`;
    if (rec.dailyRemapped !== null && typeof rec.dailyRemapped !== "number") return `${key}: dailyRemapped geçersiz`;
    if (typeof rec.reconstructed !== "boolean") return `${key}: reconstructed geçersiz`;
    if (rec.appliedAt !== null && typeof rec.appliedAt !== "string") return `${key}: appliedAt geçersiz`;
    if (rec.deferredAuto !== undefined && !Array.isArray(rec.deferredAuto)) return `${key}: deferredAuto geçersiz`;
    if (!isObject(rec.result)) return `${key}: result nesne değil`;
  }
  return null;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** Gerçek takvim günü kontrolü — `2026-13-99` gibi değerler elenir. */
function isDateKey(s: string): boolean {
  if (!DATE_KEY.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Ham `planHistory` alanını doğrular: yalnız `YYYY-MM-DD` anahtarları ve
 * `slots` dizisi taşıyan günler alınır. Alan yoksa/bozuksa boş nesne —
 * eski yedek uyumluluğu.
 */
function asPlanHistory(v: unknown): PlanHistory {
  if (!isObject(v)) return {};
  const out: PlanHistory = {};
  for (const [date, day] of Object.entries(v)) {
    if (!isDateKey(date) || !isObject(day) || !Array.isArray(day.slots)) continue;
    out[date] = {
      date,
      slots: day.slots.filter((s): s is Record<string, unknown> => isObject(s)) as unknown as PlanHistory[string]["slots"],
      life: Array.isArray(day.life)
        ? (day.life.filter((s): s is Record<string, unknown> => isObject(s)) as unknown as PlanHistory[string]["life"])
        : [],
      archivedAt: typeof day.archivedAt === "string" ? day.archivedAt : "",
    };
  }
  return out;
}

function asArray<T>(v: unknown): T[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => isObject(x)) as T[];
}

/**
 * Ham metni doğrular ve yedek verisine çevirir.
 *
 * Doğrulama geçmezse `ok: false` döner ve ÇAĞIRAN taraf store'a hiç
 * dokunmamalıdır — böylece bozuk bir dosya mevcut veriyi ezemez.
 *
 * Tolerans: `archivedTopics` gibi ikincil alanlar eksikse boş dizi kabul
 * edilir (eski yedek uyumluluğu). `topics` ve `data` zorunludur; asıl veri
 * bunlardır.
 */
export function parseBackup(raw: string): ParseResult {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, error: "Dosya boş." };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Dosya geçerli JSON değil. Bozuk veya farklı bir dosya olabilir." };
  }

  if (!isObject(parsed)) {
    return { ok: false, error: "Yedek içeriği beklenen biçimde değil." };
  }

  if (parsed.format !== BACKUP_FORMAT) {
    return { ok: false, error: "Bu dosya bir NetDefter yedeği değil." };
  }

  const version = parsed.version;
  if (typeof version !== "number" || !Number.isFinite(version) || version < 1) {
    return { ok: false, error: "Yedek sürümü okunamadı." };
  }
  if (version > BACKUP_VERSION) {
    return {
      ok: false,
      error: `Bu yedek daha yeni bir sürüme ait (v${version}). Bu uygulama v${BACKUP_VERSION} destekliyor.`,
    };
  }

  const data = parsed.data;
  if (!isObject(data)) {
    return { ok: false, error: "Yedek içeriği eksik." };
  }
  if (!Array.isArray(data.topics)) {
    return { ok: false, error: "Yedekte konu listesi bulunamadı." };
  }

  let migration: MigrationState | undefined;
  if (data.migration !== undefined) {
    const err = migrationShapeError(data.migration);
    if (err) return { ok: false, error: `Migration journal geçersiz: ${err}.` };
    migration = data.migration as unknown as MigrationState;
  }

  const settings = isObject(data.settings) ? (data.settings as unknown as ScheduleSettings) : ({} as ScheduleSettings);
  const exportedAt = typeof parsed.exportedAt === "string" ? parsed.exportedAt : "";

  return {
    ok: true,
    exportedAt,
    data: {
      topics: asArray<TopicRow>(data.topics),
      archivedTopics: asArray<TopicRow>(data.archivedTopics),
      wrongs: asArray<WrongRow>(data.wrongs),
      tytExams: asArray<TytExam>(data.tytExams),
      aytExams: asArray<AytExam>(data.aytExams),
      daily: asArray<DailyRow>(data.daily),
      settings,
      carry: asArray<CarryItem>(data.carry),
      analyzedWrongs: asRecord(data.analyzedWrongs),
      branchMockHistory: asRecord(data.branchMockHistory),
      watchedVideos: asRecord(data.watchedVideos),
      planHistory: asPlanHistory(data.planHistory),
      ...(migration ? { migration } : {}),
    },
  };
}
