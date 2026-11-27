import { formatDate } from "./utils.ts";

/**
 * Program başlangıcı ile bugünün tarihi arasındaki uyumsuzluk bilgisi.
 *
 * Saf fonksiyon: ayarı, planı, feneri veya kullanıcı verisini DEĞİŞTİRMEZ;
 * yalnızca arayüzde gösterilecek metni üretir. Programın kendiliğinden
 * kaydırılması bu modülden asla yapılmaz (kaydırma yalnızca migration'da,
 * tam olarak bilinen eski varsayılan için).
 */
export interface StartNotice {
  /** `before`: program henüz başlamadı · `today`: bugün başladı · `after`: başladı. */
  kind: "before" | "today" | "after";
  /** `before` için kalan gün, `after` için kaçıncı gün (1'den başlar). */
  days: number;
  text: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;

function dayOf(iso: string) {
  return Date.parse(`${iso}T12:00:00`);
}

export function programStartNotice(programStart: string, today: string): StartNotice | null {
  if (!ISO_DATE.test(programStart ?? "") || !ISO_DATE.test(today ?? "")) return null;
  const diff = Math.round((dayOf(today) - dayOf(programStart)) / DAY_MS);
  if (!Number.isFinite(diff)) return null;
  if (diff < 0) {
    const days = -diff;
    return {
      kind: "before",
      days,
      text: `Program ${formatDate(programStart)} tarihinde başlıyor (${days} gün sonra). Bugün ders günü sayılmıyor; plan o tarihten itibaren üretilir.`,
    };
  }
  if (diff === 0) {
    return {
      kind: "today",
      days: 0,
      text: `Program bugün başladı (${formatDate(programStart)}). Bugünün planı bu tarihe göre üretilir.`,
    };
  }
  return {
    kind: "after",
    days: diff + 1,
    text: `Program ${formatDate(programStart)} tarihinde başladı; bugün ${diff + 1}. gün. Geçmiş günler geriye dönük planlanmaz — kalan konular bugünden itibaren kalan gün sayısına göre dağıtılır.`,
  };
}
