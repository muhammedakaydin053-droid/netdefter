/**
 * Öncelik katmanı için merkezi etiket sözlüğü (saf modül).
 *
 * Kurallar:
 *  - A sınıfı açıkça "en yüksek öncelik" olarak etiketlenir (D5).
 *  - B/C/D **yalnız harf**tir; kaynak belge bu harfler için niteliksel tanım
 *    içermediğinden "yüksek/orta/düşük/kolay/başarı" gibi anlam yüklenmez.
 *  - C sınıfına yeşil/başarı/tamamlanmışlık anlamı veren jeton atanmaz.
 *  - Belirsiz / ikinci el / türetilmiş bilgi kesinlik gibi sunulmaz.
 *
 * JSON, React, route veya store importu yoktur; `node --test` doğrudan yükler.
 */

import type {
  Confidence,
  CurriculumPriority,
  MatchType,
  PriorityBasis,
  ProvenanceStatus,
  QuestionDataStatus,
  SourceRelation,
  ViewScope,
} from "./schema.ts";

/** Sınıf sırası (A en yüksek öncelik). */
export const CLASS_ORDER = ["A", "B", "C", "D"] as const;

/**
 * Sınıf etiketi. A dışındakiler yalnız harftir — kaynakta tanım yok.
 */
export const CLASS_LABEL: Record<CurriculumPriority, string> = {
  A: "A · en yüksek öncelik",
  B: "B",
  C: "C",
  D: "D",
};

/** Sınıfı olmayan kayıt (V1'de beklenen: 0). */
export const CLASS_NONE_LABEL = "—";

/** Sayfa göstergesi: sınıfın ne olduğu ve ne olmadığı. */
export const CLASS_LEGEND =
  "Sınıf yalnız çalışma önceliğidir; başarı, kolaylık veya risk göstergesi değildir.";

/**
 * Sınıf → renk jetonu adı (gerçek sınıf adları P1.4 bileşenlerinde).
 * C sınıfı bilinçli olarak "ok" (yeşil/başarı) jetonu almaz.
 */
export type ClassTone = "accent" | "ink" | "idle" | "quiet";

export const CLASS_TONE: Record<CurriculumPriority, ClassTone> = {
  A: "accent",
  B: "ink",
  C: "idle",
  D: "quiet",
};

/** Öncelik dayanağı. */
export const BASIS_LABEL: Record<PriorityBasis, string> = {
  individual: "Bireysel dayanak",
  "rule-derived": "Kuraldan türetildi",
  unknown: "Dayanak: bilinmiyor",
};

/** Kaynak ilişkisi. */
export const RELATION_LABEL: Record<SourceRelation, string> = {
  "own-row": "Kendi satırı",
  "shared-row": "Paylaşımlı satır",
  "combined-row": "Birleşik satır",
  unknown: "Kaynak ilişkisi: bilinmiyor",
};

/** Kanıt durumu. */
export const PROVENANCE_LABEL: Record<ProvenanceStatus, string> = {
  verified: "Birinci el kanıt",
  "second-hand": "İkinci el kanıt",
  conflicting: "Çelişkili kanıt",
  unknown: "Kanıt durumu: bilinmiyor",
};

/** Görünüm kapsamı — TYT dışındaki kayıtlar TYT önceliği değildir. */
export const SCOPE_LABEL: Record<ViewScope, string> = {
  TYT: "TYT",
  AYT_ADAYI: "AYT adayı — TYT önceliği değil",
  DISARIDA: "Kapsam dışı",
};

/** NetDefter hedefine eşleşme türü. */
export const MATCH_LABEL: Record<MatchType, string> = {
  BIREBIR: "Birebir eşleşme",
  ISIM_FARKI: "İsim farkı (aynı konu)",
  BIRLESTIRILMIS: "Birleştirilmiş eşleşme",
  BOLUNMUS: "Bölünmüş eşleşme",
  KISMI: "Kısmi eşleşme",
  BELIRSIZ: "Belirsiz — manuel karar gerekir",
  "KARSILIK YOK": "Karşılık yok",
};

/** Eşleşme kapsamı. */
export const COVERAGE_LABEL = {
  full: "Kapsam: tam",
  partial: "Kapsam: kısmi",
} as const;

/** Bağ güveni. */
export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: "Güven: yüksek",
  medium: "Güven: orta",
  low: "Güven: düşük",
  unknown: "Güven: bilinmiyor",
};

/** Soru verisi durumu. */
export const QUESTION_LABEL: Record<QuestionDataStatus, string> = {
  reported: "Soru sayısı kaynakta raporlandı",
  "no-data": "veri yok",
  zero: "0 soru (kaynakta 0,0/yıl)",
};

/**
 * `zero` açıklaması (D4). Sıfır değeri D sınıfına çevrilmez; eşlemenin yorum
 * içerdiği ve kaynakta açık kural bulunmadığı açıkça yazılır.
 */
export const ZERO_NOTE =
  "Kaynak tabloda 0 (0,0/yıl) olarak raporlanmıştır. Sıfır soru, konunun önemsiz olduğu " +
  "anlamına gelmez. Veri modelinde bu değerin ayrı bir durum olarak etiketlenmesi yorumdur; " +
  "kaynakta bu eşleme için açık bir kural yoktur. Bu değerden D sınıfı çıkarılmaz.";

/** Kaynak çelişkisi etiketi; V1'de çözüm yok. */
export const CONFLICT_LABEL = "ÇELİŞKİLİ KAYNAK";
export const CONFLICT_PENDING_LABEL = "KARAR BEKLİYOR";

/** Kayıtta adı geçen ama bireysel dayanağı olmayan kanıt notu. */
export const EVIDENCE_NOTE_LABEL = "Kaynakta adı geçiyor (kanıt notu)";

/** Belirsiz eşleşme uyarısı. */
export const AMBIGUOUS_LABEL = "Belirsiz eşleşme — manuel karar gerekir";

/** Sayfa altı "Kaynak ve yöntem" notu. */
export const SOURCE_NOTE =
  "Kaynak belge B/C/D harfleri için niteliksel tanım içermez. " +
  "Doğrulanmış (birinci el) kayıt sayısı: 0.";
