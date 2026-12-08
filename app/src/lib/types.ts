export const STATUSES = ["Başlamadım", "Çalışıyorum", "Bitti", "Tekrar Gerekli"] as const;
export type Status = (typeof STATUSES)[number];

export const WRONG_REASONS = [
  "Dikkat hatası",
  "Bilgi eksikliği",
  "Yöntem eksikliği",
  "Soruyu yanlış okudum",
  "İşlem hatası",
  "İki şık arasında kaldım",
  "Diğer",
] as const;
export type WrongReason = (typeof WRONG_REASONS)[number];

export const REVIEW_RESULTS = ["Tekrar çözüldü", "Hâlâ yanlış", "Artık yapabiliyorum"] as const;
export type ReviewResult = (typeof REVIEW_RESULTS)[number];

export const STUDY_TYPES = [
  "Konu anlatımı",
  "Soru çözümü",
  "Tekrar",
  "Deneme",
  "Yanlış analizi",
] as const;
export type StudyType = (typeof STUDY_TYPES)[number];

export type Exam = "TYT" | "AYT";

export interface TopicRow {
  id: string;
  exam: Exam;
  subject: string;
  topic: string;
  subtopic: string;
  status: Status;
  total: number | null;
  correct: number | null;
  wrong: number | null;
  lastStudy: string;
  reviewDate: string;
  /**
   * Tekrar tarihinin kaynağı.
   *  - `"manual"`: kullanıcı arayüzden girdi; otomatik hesap EZMEZ.
   *  - `"auto"` / tanımsız: otomatik. Tamamlanan her "Tekrar" oturumu SRS
   *    basamağını ilerletir ve tarihi yeniden yazar.
   * Eski kayıtlarda alan yoktur; kaynak ayrımı güvenilir biçimde
   * bilinemediği için tahmini dönüşüm YAPILMAZ (bkz. AGENTS.md).
   */
  reviewSource?: "auto" | "manual";
  source: string;
  note: string;
  /**
   * Birleştirilmiş konuda kaynak alt konu adları (kaynak sırasıyla).
   * YALNIZ yapısal metadata'dır; migration'ın tamamlandığının kanıtı DEĞİLDİR
   * (kanıt `MigrationState`). `curriculum.json`'dan veya kullanıcı verisinden gelir.
   */
  mergedFrom?: string[];
}

/**
 * Birleştirme journal'ı — 7 grubun tek tek kaydı.
 *
 * Journal, migration'ın uygulandığının TEK kanıtıdır; `TopicRow.mergedFrom`
 * tek başına kanıt sayılmaz.
 */
export interface MigrationGroupRecord {
  migrationVersion: number;
  canonicalId: string;
  /** Kanonik + arşive taşınan kaynaklar (kanonik ilk sırada). */
  sourceIds: string[];
  /** Kaynak alt konu adları (kaynak sırasıyla; kanonik dâhil). */
  mergedFrom: string[];
  /** Aktif listeden arşive taşınan kimlikler. */
  archivedIds: string[];
  /** Birleştirmede `daily.topicId` kaç kez eşlendi; journal'sız yeniden üretimde `null`. */
  dailyRemapped: number | null;
  /** Birleşme sonucu (kanonik satırın değerleri). */
  result: {
    status: Status;
    total: number | null;
    correct: number | null;
    wrong: number | null;
    lastStudy: string;
    reviewDate: string;
    reviewSource: "auto" | "manual";
  };
  /** R5: manuel tarih korunurken ertelenen otomatik tarihler. */
  deferredAuto: { subtopic: string; reviewDate: string; reviewSource: "auto" }[];
  /** Uygulandığı an (ISO). Yeniden üretilmiş kayıtta `null`. */
  appliedAt: string | null;
  /** Kayıt sonradan yeniden üretildiyse `true`; orijinal uygulama kaydı değildir. */
  reconstructed: boolean;
}

/** Yedek/state içinde taşınan migration journal'ı. */
export interface MigrationState {
  migrationVersion: number;
  groups: Record<string, MigrationGroupRecord>;
}

export interface WrongRow {
  id: string;
  date: string;
  exam: Exam | "";
  subject: string;
  topic: string;
  subtopic: string;
  source: string;
  questionNo: string;
  reason: WrongReason | "";
  note: string;
  reviewDate: string;
  result: ReviewResult | "";
}

export interface TytExam {
  id: string;
  date: string;
  name: string;
  turD: number | null;
  turY: number | null;
  matD: number | null;
  matY: number | null;
  sosD: number | null;
  sosY: number | null;
  fenD: number | null;
  fenY: number | null;
  note: string;
}

export interface AytExam {
  id: string;
  date: string;
  name: string;
  matD: number | null;
  matY: number | null;
  fizD: number | null;
  fizY: number | null;
  kimD: number | null;
  kimY: number | null;
  bioD: number | null;
  bioY: number | null;
  note: string;
}

export interface DailyRow {
  id: string;
  date: string;
  subject: string;
  topic: string;
  kind: StudyType | "";
  minutes: number | null;
  questions: number | null;
  correct: number | null;
  wrong: number | null;
  note: string;
  /**
   * Bağlı çalışma oturumu alanları (isteğe bağlı). Yalnızca Konularım'dan
   * üretilen oturumlarda bulunur; eski/bağımsız kayıtlarda YOKTUR ve öyle kalır.
   * Bağlı oturumun geçerliliği `lib/sessions.ts` `isBoundSession` ile belirlenir.
   */
  topicId?: string;
  origin?: "session";
  /**
   * Oturumun konu kümülatifine eklediği GERÇEK delta (kırpma sonrası). Silme ve
   * düzenlemede tersine çevirme bu alanla yapılır. `applied` yoksa/bozuksa kayıt
   * bağlı sayılmaz ve kümülatife hiçbir katkı sağlamaz.
   */
  applied?: { total: number; correct: number; wrong: number };
  /**
   * Konu anlatımı kaydının SINAV kimliği: `sınav|ders|konu`, en fazla iki adet.
   *
   * `topicId`'den bağımsızdır ve muhasebe anlamı taşımaz: yalnız "bu konu
   * anlatıldı" bilgisini sınavıyla birlikte taşır. `unlockTopic` muhasebe bağını
   * (`topicId`/`origin`) çözerken bunu KORUR; böylece konu yeniden anlatılmaz.
   * Eski kayıtlarda yoktur; çözüm `lib/topic-link.ts` içindedir.
   */
  topicRefs?: string[];
}

export const TYT_SUBJECTS = [
  "Türkçe",
  "Matematik",
  "Geometri",
  "Fizik",
  "Kimya",
  "Biyoloji",
  "Tarih",
  "Coğrafya",
  "Felsefe",
  "Din Kültürü",
] as const;

export const AYT_SUBJECTS = ["Matematik", "Geometri", "Fizik", "Kimya", "Biyoloji"] as const;

export const ALL_SUBJECTS = [
  "Türkçe",
  "Matematik",
  "Geometri",
  "Fizik",
  "Kimya",
  "Biyoloji",
  "Tarih",
  "Coğrafya",
  "Felsefe",
  "Din Kültürü",
] as const;
