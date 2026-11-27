export function n(v: number | null | undefined) {
  return v == null || Number.isNaN(v) ? 0 : v;
}

/** Negatif, NaN veya sonsuz sayıyı null'a indirger. */
function nonNeg(v: number | null | undefined): number | null {
  if (v == null || Number.isNaN(v) || !Number.isFinite(v) || v < 0) return null;
  return v;
}

export interface Counts {
  total: number | null;
  correct: number | null;
  wrong: number | null;
}

/**
 * Soru sayılarını güvenli aralığa indirger — okuma tarafının tek kaynağı.
 *
 * Kurallar: negatif/sonsuz değer null; toplam yoksa veya 0 ise doğru/yanlış
 * tutulamaz; doğru ve yanlış toplamı aşamaz (doğruya öncelik verilir).
 */
export function sanitizeCounts(
  total: number | null | undefined,
  correct: number | null | undefined,
  wrong: number | null | undefined,
): Counts {
  const t = nonNeg(total);
  if (t == null || t === 0) return { total: t, correct: null, wrong: null };
  let c = nonNeg(correct);
  let w = nonNeg(wrong);
  if (c != null) c = Math.min(c, t);
  if (w != null) w = Math.min(w, t);
  if (c != null && w != null && c + w > t) w = Math.max(0, t - c);
  return { total: t, correct: c, wrong: w };
}

/**
 * Ham veri geçerli mi? Geçersizse kullanıcıya gösterilecek kısa nedeni döner.
 *
 * `sanitizeCounts` sessizce kırpar; bu fonksiyon kırpmanın nedenini görünür
 * kılar, böylece geçersiz bir kayıt "sessizce düzeltilmiş" olmaz.
 */
/**
 * Sayaç alanlarının ortak geçersizlik metni.
 *
 * `countsIssue` (konu kümülatifi) ve `examCountsIssue` (deneme satırı) AYNI
 * terminolojiyi kullanır; iki farklı mesaj kullanıcıya çelişki gibi görünüyordu (D-2).
 */
export const INVALID_COUNT_MESSAGE = "Geçersiz sayı: negatif veya tam sayı olmayan değer";

export function countsIssue(
  total: number | null | undefined,
  correct: number | null | undefined,
  wrong: number | null | undefined,
): string | null {
  const bad = (v: number | null | undefined) =>
    v != null && (Number.isNaN(v) || !Number.isFinite(v) || v < 0 || !Number.isInteger(v));
  if (bad(total) || bad(correct) || bad(wrong)) return INVALID_COUNT_MESSAGE;
  if (total == null) {
    return correct != null || wrong != null ? "Toplam soru yokken doğru/yanlış girilmiş" : null;
  }
  if (total === 0) {
    return correct != null || wrong != null ? "Toplam 0 iken doğru/yanlış girilmiş" : null;
  }
  if (n(correct) + n(wrong) > total) return "Doğru + yanlış toplamdan fazla";
  return null;
}

/**
 * Konu satırının sayaçlarını TEK yerden yorumlar.
 *
 * `TopicRow` modelinde `total`, boş bırakılan soruları da kapsar; bu yüzden
 * `correct` bilinmiyorken `total − wrong` ile doğru türetmek YANLIŞTIR
 * (kalan sorular boş da olabilir). Günlük kayıtların aksine burada türetme
 * yapılmaz: bilinmeyen başarı `null` kalır.
 *
 * `sanitizeCounts` kırpma ilkelidir ve burada da kullanılır; geçersiz ham
 * sayaçlar `countsIssue` ile işaretlenir (davranış değişmez).
 */
export interface TopicCounts {
  total: number | null;
  correct: number | null;
  wrong: number | null;
  /** Başarı oranı; `correct` bilinmiyorsa null. */
  success: number | null;
  /** Net; doğru veya yanlış bilinmiyorsa null. */
  net: number | null;
  /** Boş sayısı; üç sayaç da bilinmiyorsa null. */
  blank: number | null;
  /** Başarı oranı hesaplanabiliyor mu. */
  known: boolean;
  /** Ham sayaçlar geçersiz mi (mevcut `countsIssue` ölçütü). */
  invalid: boolean;
}

export function topicCounts(row: {
  total: number | null | undefined;
  correct: number | null | undefined;
  wrong: number | null | undefined;
}): TopicCounts {
  const invalid = countsIssue(row.total, row.correct, row.wrong) != null;
  const { total, correct, wrong } = sanitizeCounts(row.total, row.correct, row.wrong);
  if (invalid) {
    // Geçersiz kayıt: mevcut koruma davranışı korunur (kırpılmış değerler;
    // eksik sayaç 0 kabul edilir). Satır arayüzde uyarıyla işaretlenir.
    return {
      total,
      correct,
      wrong,
      success: total != null && total > 0 ? Math.min(1, Math.max(0, (correct ?? 0) / total)) : null,
      net: total == null ? null : netOf(correct, wrong),
      blank: blankOf(total, correct, wrong),
      known: total != null && total > 0 && correct != null,
      invalid: true,
    };
  }
  const known = total != null && total > 0 && correct != null;
  const success = known ? Math.min(1, Math.max(0, (correct as number) / (total as number))) : null;
  const net = correct != null && wrong != null ? Math.max(0, correct) - Math.max(0, wrong) / 4 : null;
  const blank =
    total != null && correct != null && wrong != null
      ? Math.max(0, total - correct - wrong)
      : null;
  return { total, correct, wrong, success, net, blank, known, invalid };
}

/**
 * Birden çok konu satırının toplamı (sınav/ders/konu blokları).
 *
 * Ham sayaçlar (`total/correct/wrong`) toplanır; ancak SORU VERİSİ OLAN bir
 * satırda doğru sayısı bilinmiyorsa türetilmiş `success/net/blank` bilinmez
 * kalır (null). Hiç veri girilmemiş alt konular (total null/0) toplamı bozmaz.
 * Geçersiz satırların kırpma/uyarı davranışı `topicCounts` üzerinden korunur.
 */
export interface AggregateCounts {
  total: number;
  correct: number;
  wrong: number;
  success: number | null;
  net: number | null;
  blank: number | null;
  /** Başarı oranı hesaplanabiliyor mu. */
  known: boolean;
}

export function aggregateTopicCounts(
  rows: Array<{
    total: number | null | undefined;
    correct: number | null | undefined;
    wrong: number | null | undefined;
  }>,
): AggregateCounts {
  let total = 0;
  let correct = 0;
  let wrong = 0;
  let unknownCorrect = false;
  let unknownWrong = false;
  for (const row of rows) {
    const c = topicCounts(row);
    total += c.total ?? 0;
    correct += c.correct ?? 0;
    wrong += c.wrong ?? 0;
    const hasData = c.total != null && c.total > 0;
    if (hasData && c.correct == null) unknownCorrect = true;
    if (hasData && c.wrong == null) unknownWrong = true;
  }
  const hasQuestions = total > 0;
  const known = hasQuestions && !unknownCorrect;
  const complete = hasQuestions && !unknownCorrect && !unknownWrong;
  return {
    total,
    correct,
    wrong,
    success: known ? Math.min(1, correct / total) : null,
    net: complete ? Math.max(0, correct - wrong / 4) : null,
    blank: complete ? Math.max(0, total - correct - wrong) : null,
    known,
  };
}

export function blankOf(total: number | null, correct: number | null, wrong: number | null) {
  if (total == null) return null;
  return Math.max(0, Math.max(0, n(total)) - Math.max(0, n(correct)) - Math.max(0, n(wrong)));
}

export function netOf(correct: number | null, wrong: number | null) {
  if (correct == null && wrong == null) return null;
  return Math.max(0, n(correct)) - Math.max(0, n(wrong)) / 4;
}

/**
 * Deneme soru dağılımları.
 *
 * TYT değerleri ÖSYM yerleşik yapısıyla (40/40/20/20) uyumludur ve projedeki
 * plan testleriyle aynıdır. AYT değerleri 2026 ÖSYM dağılımına (40/14/13/13)
 * dayanan varsayımdır; 2027 kılavuzu yayımlandığında yeniden doğrulanmalıdır.
 */
export const TYT_LIMITS = { tur: 40, mat: 40, sos: 20, fen: 20 } as const;
export const AYT_LIMITS = { mat: 40, fiz: 14, kim: 13, bio: 13 } as const;

export type ExamCountRow = {
  turD?: number | null;
  turY?: number | null;
  matD?: number | null;
  matY?: number | null;
  sosD?: number | null;
  sosY?: number | null;
  fenD?: number | null;
  fenY?: number | null;
  fizD?: number | null;
  fizY?: number | null;
  kimD?: number | null;
  kimY?: number | null;
  bioD?: number | null;
  bioY?: number | null;
};

type ExamField = { d: keyof ExamCountRow; y: keyof ExamCountRow; limit: number };

const EXAM_FIELDS: Record<"TYT" | "AYT", readonly ExamField[]> = {
  TYT: [
    { d: "turD", y: "turY", limit: TYT_LIMITS.tur },
    { d: "matD", y: "matY", limit: TYT_LIMITS.mat },
    { d: "sosD", y: "sosY", limit: TYT_LIMITS.sos },
    { d: "fenD", y: "fenY", limit: TYT_LIMITS.fen },
  ],
  AYT: [
    { d: "matD", y: "matY", limit: AYT_LIMITS.mat },
    { d: "fizD", y: "fizY", limit: AYT_LIMITS.fiz },
    { d: "kimD", y: "kimY", limit: AYT_LIMITS.kim },
    { d: "bioD", y: "bioY", limit: AYT_LIMITS.bio },
  ],
};

// Tam sayı olmayan, negatif, sonlu olmayan veya güvenli tamsayı aralığını aşan
// değer geçersizdir. `Number.isSafeInteger` olmadan 1e21 gibi değerler "geçerli
// tam sayı" sayılıp yalnız `limit` ihlali olarak sınıflanıyordu (D-3).
const badCount = (v: number | null | undefined) =>
  v != null &&
  (Number.isNaN(v) || !Number.isFinite(v) || v < 0 || !Number.isSafeInteger(v));

/**
 * Deneme satırının D/Y değerlerini denetler. Boş (null) alan tek başına hata
 * DEĞİLDİR — kısmi kayıt saklanabilir. Alan sınırı ve ders toplamı ihlalleri
 * raporlanır; ilk hata mesajı döner.
 */
export function examCountsIssue(exam: "TYT" | "AYT", row: ExamCountRow): string | null {
  for (const f of EXAM_FIELDS[exam]) {
    const d = row[f.d] ?? null;
    const y = row[f.y] ?? null;
    if (badCount(d) || badCount(y)) return INVALID_COUNT_MESSAGE;
    if (d != null && d > f.limit) return `Doğru sayısı en fazla ${f.limit} olabilir`;
    if (y != null && y > f.limit) return `Yanlış sayısı en fazla ${f.limit} olabilir`;
    if (d != null && y != null && d + y > f.limit) return "Doğru + yanlış soru sayısını aşıyor";
  }
  return null;
}

/**
 * Yalnızca tüm D/Y alanları dolu VE geçerli olan deneme "tam" sayılır.
 * Boş, kısmi ve geçersiz kayıtlar `false` döner — planlama kararlarında
 * (bkz. `lastExamNet`) kullanılmazlar, ama SİLİNMEZLER.
 */
export function isCompleteExam(exam: "TYT" | "AYT", row: ExamCountRow): boolean {
  if (examCountsIssue(exam, row) != null) return false;
  for (const f of EXAM_FIELDS[exam]) {
    if (row[f.d] == null || row[f.y] == null) return false;
  }
  return true;
}

/**
 * Deneme ekranındaki ham metin girişini güvenli biçimde sayıya çevirir.
 *
 * Yalnız rakamlardan oluşan tam sayı kabul edilir; `"3."`, `"3,5"`, `"1e3"`,
 * `"0x10"`, negatif ve harf reddedilir. Boş giriş `null` (girilmemiş) döner.
 * Hata durumunda `{ ok: false, error }` döndüğü için çağıran taraf store'u DEĞİŞTİRMEZ.
 */
export function parseIntInput(
  raw: string,
  limit?: number,
): { ok: true; value: number | null } | { ok: false; error: string } {
  const s = raw.trim();
  if (s === "") return { ok: true, value: null };
  if (!/^\d+$/.test(s)) {
    if (/^-\d*$/.test(s)) return { ok: false, error: "Negatif değer girilemez" };
    if (/^\d*[.,]\d*$/.test(s)) return { ok: false, error: "Tam sayı olmalı" };
    return { ok: false, error: "Yalnız rakam girin" };
  }
  const num = Number(s);
  if (!Number.isSafeInteger(num)) return { ok: false, error: "Çok büyük sayı" };
  if (limit != null && num > limit) return { ok: false, error: `En fazla ${limit} olabilir` };
  return { ok: true, value: num };
}

/** Eski ad — deneme testleri ve çağrıları geriye dönük uyumlu kalsın. */
export const parseExamCountInput = parseIntInput;

export type IntInputDecision =
  | { ok: true; value: number | null; commit: boolean }
  | { ok: false; error: string };

/**
 * `IntNumInput` için TEK commit kararı.
 *
 * Bileşen her tuşta store'a yazmaz; karar yalnız alan düzenlemesi bittiğinde
 * (blur / Enter) verilir. `commit` bayrağı, taslak zaten kayıtlı değere eşitse
 * gereksiz store yazımını (ve ikinci blur'da tekrar commit'i) engeller.
 *
 * Geçersiz taslak `ok:false` döner: çağıran `onChange` ÇAĞIRMAZ, böylece
 * kayıtlı değer korunur ve kullanıcı taslağı düzeltmeye devam edebilir.
 */
export function decideIntInput(
  draft: string,
  current: number | null,
  limit?: number,
): IntInputDecision {
  const parsed = parseIntInput(draft, limit);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  return { ok: true, value: parsed.value, commit: parsed.value !== current };
}

const FIELD_LABEL: Record<string, string> = {
  tur: "Türkçe",
  mat: "Matematik",
  sos: "Sosyal",
  fen: "Fen",
  fiz: "Fizik",
  kim: "Kimya",
  bio: "Biyoloji",
};

export type ExamRowIssueKind = "invalid" | "limit" | "sum";

export interface ExamRowIssue {
  /** İhlalin ait olduğu alan (ör. `turD`) veya ders kökü (ör. `tur`). */
  field: string;
  kind: ExamRowIssueKind;
  text: string;
}

/**
 * Deneme satırının TÜM sorunlarını tür kırılımıyla raporlar (salt okunur).
 *
 * - `invalid`: negatif, ondalık, NaN/∞ gibi saklanabilir ama geçersiz sayı.
 * - `limit`: tek alan kendi ders soru sayısını aşıyor.
 * - `sum`: doğru + yanlış ders soru sayısını aşıyor (kayıt ENGELLENMEZ).
 *
 * Hiçbir kayıt düzeltilmez/silinmez; yalnız görünür kılınır.
 */
export function examRowIssues(exam: "TYT" | "AYT", row: ExamCountRow): ExamRowIssue[] {
  const out: ExamRowIssue[] = [];
  for (const f of EXAM_FIELDS[exam]) {
    const root = f.d.replace(/[DY]$/, "");
    const name = FIELD_LABEL[root] ?? root;
    const d = row[f.d] ?? null;
    const y = row[f.y] ?? null;

    if (badCount(d)) {
      out.push({ field: f.d, kind: "invalid", text: `${name}: doğru değeri geçersiz (negatif veya tam sayı değil)` });
    } else if (d != null && d > f.limit) {
      out.push({ field: f.d, kind: "limit", text: `${name}: doğru ${f.limit} soru sınırını aşıyor` });
    }

    if (badCount(y)) {
      out.push({ field: f.y, kind: "invalid", text: `${name}: yanlış değeri geçersiz (negatif veya tam sayı değil)` });
    } else if (y != null && y > f.limit) {
      out.push({ field: f.y, kind: "limit", text: `${name}: yanlış ${f.limit} soru sınırını aşıyor` });
    }

    if (!badCount(d) && !badCount(y) && d != null && y != null && d + y > f.limit) {
      out.push({ field: root, kind: "sum", text: `${name}: doğru + yanlış ${f.limit} soru sınırını aşıyor` });
    }
  }
  return out;
}

/**
 * Satır düzeyinde "yumuşak" uyarılar: yalnız D + Y toplam ihlalleri.
 * Kayıt ENGELLENMEZ; kullanıcı diğer alanı düzelttiğinde uyarı kaybolur.
 */
export function examRowWarnings(exam: "TYT" | "AYT", row: ExamCountRow): string[] {
  return examRowIssues(exam, row)
    .filter((i) => i.kind === "sum")
    .map((i) => i.text);
}

/**
 * Deneme net satırı için kısa açıklama (D-3).
 *
 * Üç durumu ayırır: geçerli net var / kayıt var ama hiçbiri tamamlanmamış /
 * hiç kayıt yok. "Eksik kayıt" ile "hiç kayıt yok" karıştırılmaz.
 */
export function examNetNote(
  net: number | null,
  hasRecords: boolean,
  exam: "TYT" | "AYT",
): string {
  if (net != null) return ` Son ${exam} net ${net.toFixed(1)}.`;
  if (hasRecords) {
    return ` ${exam} deneme kaydı var ama hiçbiri tamamlanmamış (tüm ders alanları dolu olmalı).`;
  }
  return ` Henüz ${exam} deneme kaydı yok.`;
}

export function pctOf(correct: number | null, total: number | null) {
  if (total == null || total <= 0) return null;
  return Math.min(1, Math.max(0, n(correct) / total));
}

/** Konu sayaç alanı. */
export type TopicCountField = "total" | "correct" | "wrong";

/**
 * Kullanıcı girdisini store'a YAZMADAN önce denetler (alanlar arası kural).
 *
 * `clampTopicPatch` (aşağıda) yazma anındaki sessiz kırpmayı yapan son savunma
 * hattıdır ve DEĞİŞMEZ. Bu fonksiyon arayüz tarafında çağrılır: geçersiz giriş
 * store'a hiç gönderilmez, kayıtlı değer korunur ve kullanıcıya neden
 * reddedildiği yazılır. Kurallar:
 *
 *  - Doğru + yanlış, soru sayısını aşamaz.
 *  - Soru sayısı yokken (null/0) doğru veya yanlış girilemez (boşaltmak serbest).
 *  - Doğru/yanlış dururken soru sayısı boşaltılamaz veya 0 yapılamaz (sessiz
 *    veri kaybı yok).
 *  - Soru sayısı, mevcut doğru + yanlış toplamının altına indirilemez.
 *  - Eski/bozuk kayıtta (soru boş/0) bir sayacı temizlemek, KALAN sayacı da
 *    sildirecekse reddedilir: önce soru sayısı düzeltilir.
 *
 * Geçerli sıfır/boş değerler kabul edilir: `0` bir değerdir, boş alan `null`dır
 * ve soru sayısı yokken sayaçların da boş olması geçerlidir.
 */
export function topicCountsRule(
  next: { total: number | null; correct: number | null; wrong: number | null },
  field: TopicCountField,
): string | null {
  const total = next.total ?? null;
  const correct = next.correct ?? null;
  const wrong = next.wrong ?? null;
  const filled = correct != null || wrong != null;
  const nextValue = next[field] ?? null;

  // Doğru/yanlış alanını BOŞALTMAK normalde geçerlidir (veri kaybı yok). Ancak
  // eski/bozuk kayıtta store KALAN değeri de değiştirir (clampTopicPatch: soru
  // yoksa sayacı siler, soru sayısından büyük sayacı kırpar). O durumda ret:
  // diğer değer sessizce kaybolmasın.
  if (field !== "total" && nextValue == null) {
    if (!filled) return null;
    if (total == null || total === 0) {
      return "Soru sayısı boş veya 0 iken doğru/yanlış silinemez. Önce soru sayısını doğru + yanlış toplamına eşit ya da daha büyük bir değere ayarlayın.";
    }
    if (correct != null && correct > total) {
      return `Doğru sayısı soru sayısını aşıyor (${correct} > ${total}). Önce soru sayısını artırın ya da doğru değerini düzeltin.`;
    }
    if (wrong != null && wrong > total) {
      return `Yanlış sayısı soru sayısını aşıyor (${wrong} > ${total}). Önce soru sayısını artırın ya da yanlış değerini düzeltin.`;
    }
    return null;
  }
  if (field !== "total" && total == null) {
    return "Soru sayısı girilmeden doğru/yanlış kaydedilemez. Önce soru sayısını girin.";
  }
  if (field !== "total" && total === 0) {
    return "Soru sayısı 0 iken doğru/yanlış girilemez.";
  }
  if (total == null && filled) {
    return "Doğru/yanlış değerleri dururken soru sayısı boşaltılamaz. Önce doğru ve yanlış alanlarını temizleyin.";
  }
  // `total === 0` de bu kontrolün içindedir: sayaçlar doluyken Soru 0 yapılamaz
  // (store aksi hâlde sayaçları sessizce siler).
  if (total != null) {
    const sum = (correct ?? 0) + (wrong ?? 0);
    if (sum > total) {
      return field === "total"
        ? `Soru sayısı doğru + yanlış toplamının (${sum}) altına inemez. Önce doğru/yanlış değerlerini azaltın.`
        : `Doğru + yanlış soru sayısını aşamaz (${sum} > ${total}).`;
    }
  }
  // Kabul edilen her girdi store'da AYNEN saklanmalı. Soru 0/boş iken sayaç
  // bırakmak clamp'te sessiz silmeye dönüşür (ör. {0, 0, 0}).
  if ((total == null || total === 0) && filled) {
    return "Soru sayısı 0 veya boşken doğru/yanlış alanları boş olmalı. Önce sayaçları temizleyin.";
  }
  return null;
}

/**
 * Yazma tarafı: yalnızca değiştirilen alanı düzeltir, dokunulmayan alanı
 * yeniden yazmaz. Böylece mevcut (geçersiz) bir kayıt, ilgisiz bir
 * güncellemede sessizce değişmez.
 */
export function clampTopicPatch(
  current: { total: number | null; correct: number | null; wrong: number | null },
  patch: Partial<{ total: number | null; correct: number | null; wrong: number | null }>,
): Counts {
  const touches = "total" in patch || "correct" in patch || "wrong" in patch;
  if (!touches) return { total: current.total, correct: current.correct, wrong: current.wrong };

  const total = "total" in patch ? nonNeg(patch.total) : current.total;
  let correct = "correct" in patch ? nonNeg(patch.correct) : current.correct;
  let wrong = "wrong" in patch ? nonNeg(patch.wrong) : current.wrong;

  if (total == null || total === 0) return { total, correct: null, wrong: null };

  if (correct != null) correct = Math.min(correct, total);
  if (wrong != null) wrong = Math.min(wrong, total);
  if (correct != null && wrong != null && correct + wrong > total) {
    // Son düzenlenen alana öncelik ver: hangisi "diğer" ise o kırpılır.
    if ("wrong" in patch && !("correct" in patch)) correct = Math.max(0, total - wrong);
    else wrong = Math.max(0, total - correct);
  }
  return { total, correct, wrong };
}
