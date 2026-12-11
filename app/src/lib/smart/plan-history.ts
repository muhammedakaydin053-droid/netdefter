/**
 * Kalıcı program geçmişi.
 *
 * SORUN: `frozen.ts` dondurulmuş pencereyi yalnızca `KEEP_PAST_DAYS` (7) gün
 * geriye kadar tutar; daha eski günler budanır ve kullanıcı geçmiş planını bir
 * daha göremez.
 *
 * ÇÖZÜM: Bir gün geçmişe dönüştüğünde `slots` ve `life` dizileri OLDUĞU GİBİ
 * (yeniden hesaplanmadan) bu yapıya kopyalanır. Arşiv yalnızca EKLEME yapar:
 * aynı gün ikinci kez arşivlenmez, var olan kayıt ezilmez. Böylece geçmiş
 * planlar hem kalıcı olur hem de tekrar tekrar yazılmaz.
 *
 * Bu modül SAF'tır: store, React veya motor durumu okumaz; yalnızca verilen
 * pencereyi arşive kopyalar. Konu durumu, `daily`, SRS ve tekrar tarihleri
 * DEĞİŞMEZ.
 */
import { addDaysISO } from "@/lib/utils";
import type { PlanSlot } from "@/lib/smart/types";
import type { FrozenDay } from "@/lib/smart/frozen";

export interface PlanHistoryDay {
  date: string;
  /** Günün plan görevleri — oluşturulduğu andaki hâliyle. */
  slots: PlanSlot[];
  /** Korunan yaşam blokları (yemek/spor/serbest). */
  life: PlanSlot[];
  /** Arşive alındığı an (ISO). */
  archivedAt: string;
}

/** `tarih` → arşivlenmiş gün. */
export type PlanHistory = Record<string, PlanHistoryDay>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Gerçek bir takvim günü mü? (`2026-13-99` gibi biçime uyan ama olmayan tarihler elenir.) */
export function isHistoryDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Slot dizisini kopyalar; görev nesneleri paylaşılmaz. */
function copySlots(list: PlanSlot[] | undefined): PlanSlot[] {
  return (list ?? []).map((s) => ({ ...s }));
}

/**
 * `plan` içindeki geçmiş günleri (`date < today`) arşive ekler.
 *
 * - Zaten arşivlenmiş gün ATLANIR (idempotent; aynı gün çoğalmaz).
 * - Hiç yeni gün yoksa AYNI referans döner; çağıran gereksiz state yazmaz.
 * - `life` ve `slots` özgün hâliyle saklanır; yeniden hesaplama yapılmaz.
 */
export function archivePastDays(
  history: PlanHistory,
  plan: Record<string, FrozenDay | undefined>,
  today: string,
  archivedAt = new Date().toISOString(),
): PlanHistory {
  let out: PlanHistory | null = null;
  for (const [date, day] of Object.entries(plan)) {
    if (!day || date >= today || history[date]) continue;
    out ??= { ...history };
    out[date] = {
      date,
      slots: copySlots(day.slots),
      life: copySlots(day.life),
      archivedAt,
    };
  }
  return out ?? history;
}

/** Arşivdeki tarihler (artan). */
export function historyDates(history: PlanHistory): string[] {
  return Object.keys(history).sort();
}

/**
 * Geçmiş seçicisinin ALT SINIRI: program başlangıcı ile arşivdeki en eski günün
 * ERKEN olanı. Program yeniden planlanınca `programStart` bugüne kayar; arşiv
 * yine görünür kalmalı. Arşiv boşsa program başlangıcı döner.
 */
export function historyMinDate(programStart: string, history: PlanHistory): string {
  const dates = historyDates(history);
  if (!dates.length) return programStart;
  return dates[0] < programStart ? dates[0] : programStart;
}

/** Geçmiş seçicisinin seçilebilir aralığı. */
export interface HistoryRange {
  /** Alt sınır: `min(programStart, en eski arşiv günü)`. */
  min: string;
  /** Üst sınır: dün. Bugün ve gelecek her zaman kilitlidir. */
  max: string;
  /** Seçilebilir en az bir gün var mı? */
  available: boolean;
}

/**
 * Geçmiş seçicisinin aralığını hesaplar. Üst sınır DAİMA dündür: bugün ve
 * gelecek günler geçmiş değildir. Alt sınır arşivden geçmişe kayabilir, böylece
 * program yeniden planlanıp `programStart` bugüne taşınsa bile arşiv görünür.
 */
export function historyRange(programStart: string, history: PlanHistory, today: string): HistoryRange {
  const min = historyMinDate(programStart, history);
  const max = addDaysISO(today, -1);
  return { min, max, available: max >= min };
}

/** Arşivdeki en yeni gün; boşsa `""`. */
export function latestHistoryDate(history: PlanHistory): string {
  const dates = historyDates(history);
  return dates.length ? dates[dates.length - 1] : "";
}

/**
 * Dışarıdan gelen (persist / yedek) geçmişi doğrular ve temizler.
 * Geçersiz günler sessizce düşürülür; bozuk bir kayıt görünümü kırmaz.
 */
export function sanitizePlanHistory(raw: unknown): PlanHistory {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: PlanHistory = {};
  for (const [date, day] of Object.entries(raw as Record<string, unknown>)) {
    if (!isHistoryDate(date) || !day || typeof day !== "object") continue;
    const d = day as Record<string, unknown>;
    if (!Array.isArray(d.slots)) continue;
    const slots = d.slots.filter((s) => s && typeof s === "object") as PlanSlot[];
    const life = Array.isArray(d.life) ? (d.life.filter((s) => s && typeof s === "object") as PlanSlot[]) : [];
    out[date] = {
      date,
      slots: copySlots(slots),
      life: copySlots(life),
      archivedAt: typeof d.archivedAt === "string" ? d.archivedAt : "",
    };
  }
  return out;
}

/**
 * Yedekten gelen geçmişi yerel geçmişle BİRLEŞTİRİR.
 *
 * - Gelen alan yoksa (`undefined`/`null`) yerel geçmiş AYNEN korunur (eski
 *   yedekler birikmiş geçmişi silmez).
 * - Gelen alan varsa `sanitizePlanHistory` ile temizlenir ve üzerine yazılır:
 *   aynı tarih iki tarafta da varsa YEDEKTEKİ gün kazanır, yalnız tek tarafta
 *   olan günler korunur.
 * - Sonuç yerelle aynıysa aynı referans döner (gereksiz state yazımı yok).
 */
export function mergePlanHistory(local: PlanHistory, incoming: unknown): PlanHistory {
  if (incoming === undefined || incoming === null) return local;
  const next = sanitizePlanHistory(incoming);
  const out: PlanHistory = { ...local, ...next };
  const keys = Object.keys(out);
  if (keys.length === Object.keys(local).length && keys.every((k) => local[k] === out[k])) {
    return local;
  }
  return out;
}
