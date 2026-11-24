/**
 * SRS (aralıklı tekrar) çekirdeği — SAF ve bağımlılıksız.
 *
 * Basamaklar tasarım gereği sabittir: 1, 3, 7, 14, 30, 45 gün ve SIRAYLA
 * tüketilir. Hiçbir basamak atlanmaz:
 *
 *   ilk pratik    → +1 gün   (0. basamak)
 *   1. tekrar     → +3 gün   (1. basamak)
 *   2. tekrar     → +7 gün   (2. basamak)
 *   3. tekrar     → +14 gün  (3. basamak)
 *   4. tekrar     → +30 gün  (4. basamak)
 *   5. ve sonrası → +45 gün  (tavan)
 *
 * Başarı oranı basamağı ÖLÇEKLER (≥%90 ×1.6, <%70 ×0.55, <%50 → 1 gün) ama
 * sıradaki basamağı atlatmaz.
 *
 * Basamak, konunun TAMAMLANMIŞ "Tekrar" oturumlarının farklı günlerinden
 * türetilir (ayrı sayaç alanı yok). Aynı gün iki kez kaydedilen tekrar aynı
 * güne düştüğü için basamağı yalnızca bir kez ilerletir.
 */

/** Sabit SRS basamakları (gün). */
export const SRS_STEPS = [1, 3, 7, 14, 30, 45] as const;

/** Tekrar oturumu sayılan kayıt türü — tek yer. */
export const REVIEW_KIND = "Tekrar";

/** ISO tarihe gün ekler (saat dilimi kaydırması yapmadan). */
export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Basamak gün sayısı. `step` bir BASAMAK İNDEKSİDİR (0..5); aralık dışı
 * değerler uçlara kırpılır.
 */
export function srsIntervalDays(success: number | null, step: number): number {
  const idx = Math.min(Math.max(0, Math.trunc(step) || 0), SRS_STEPS.length - 1);
  let days: number = SRS_STEPS[idx];
  if (success == null) return days;
  if (success >= 0.9) days = Math.round(days * 1.6);
  else if (success < 0.5) days = 1;
  else if (success < 0.7) days = Math.max(1, Math.round(days * 0.55));
  return days;
}

/**
 * Tamamlanmış `completedReviews` tekrardan sonra sıradaki basamak indeksi.
 * 0 tamamlanmış tekrar (ilk pratik) → 0. basamak; 1 → 1. basamak; ...
 */
export function srsStepIndex(completedReviews: number): number {
  return Math.min(Math.max(0, Math.trunc(completedReviews) || 0) + 1, SRS_STEPS.length - 1);
}

/** İlk tekrar tarihi: son çalışmadan sonra 1. basamak. */
export function initialReviewDate(lastStudy: string, success: number | null): string {
  return addDaysISO(lastStudy, srsIntervalDays(success, 0));
}

interface ReviewRowLike {
  topicId?: string;
  kind?: string;
  date?: string;
}

/**
 * Konuya bağlı tamamlanmış tekrar oturumlarının FARKLI günleri (artan).
 * Aynı gün yinelenen kayıtlar tek gün sayılır.
 */
export function reviewDays(daily: ReviewRowLike[], topicId: string): string[] {
  const set = new Set<string>();
  for (const d of daily) {
    if (d.topicId !== topicId || d.kind !== REVIEW_KIND || !d.date) continue;
    set.add(d.date);
  }
  return [...set].sort();
}

/**
 * Tamamlanan bir tekrar oturumundan sonra konunun yeni tekrar tarihi.
 * `completedReviews`: bu oturumdan ÖNCEKİ farklı tekrar günü sayısı.
 */
export function nextReviewDate(opts: {
  sessionDate: string;
  success: number | null;
  completedReviews: number;
}): string {
  const step = srsStepIndex(opts.completedReviews);
  return addDaysISO(opts.sessionDate, srsIntervalDays(opts.success, step));
}

/**
 * Kalan oturumlardan tekrar tarihini yeniden üretir (düzenleme/silme sonrası).
 * Hiç tamamlanmış tekrar yoksa `""` döner; çağıran ilk tarihe düşer.
 */
export function reviewDateFromSessions(
  daily: ReviewRowLike[],
  topicId: string,
  success: number | null,
): string {
  const days = reviewDays(daily, topicId);
  if (days.length === 0) return "";
  const last = days[days.length - 1];
  return nextReviewDate({ sessionDate: last, success, completedReviews: days.length - 1 });
}
