/**
 * Dondurulmuş program penceresi.
 *
 * SORUN: `buildDailyPlan` planı her açılışta sıfırdan üretir ve haftayı
 * ZİNCİRLEME kurar (bkz. `buildWeekGrid`). Kullanıcı bir konuya veri girince
 * havuz değişir, zincir baştan çözülür ve GELECEK günlerin görevleri kayar.
 * Ölçüm: ilgisiz bir konuya "Çalışıyorum" yazmak sonraki 7 günün 7'sini de
 * değiştiriyordu.
 *
 * ÇÖZÜM: program bir kez üretilip DONDURULUR ve her görev sabit bir kimlik
 * (`frozen-<tarih>-s<no>`) taşır. Konu durumu / soru sonucu değişince
 * dondurulmuş günler YENİDEN HESAPLANMAZ; yalnızca henüz dondurulmamış günler
 * üretilir. Böylece kaydetmek geleceği sessizce değiştirmez.
 *
 * Bir günün ham görevleri (`slots`) ve korunan blokları (`life`) saklanır; böylece
 * hem hafta ızgarası (`mergeTopicSlots(slots).slice(0,4)`) hem bugünün sırası
 * (`mergeTopicSlots([...slots, ...life])`) canlı motorla BİREBİR aynı üretilir.
 *
 * Geçmiş günler `KEEP_PAST_DAYS` boyunca saklanır, pencere dışı günler atılır.
 * `planPace` çıpası (`from`) kayarsa — program yeniden planlanınca — çağıran taraf
 * pencereyi temizler (bkz. `updateSettings`, `replanProgram`).
 *
 * Bu modül SAF ve DETERMİNİSTİKTİR: `today` dışarıdan verilir; aynı girdi aynı
 * pencereyi üretir. Ders dağılımı ve TYT/AYT önceliği motordan aynen gelir; bu
 * katman planı DEĞİŞTİRMEZ, yalnızca sabitler.
 */
import { buildDailyPlan, freeWindowsForReplan, fromMin, lifeBlocks, mergeTopicSlots, planPace, taughtTopics, toMin } from "@/lib/smart/engine";
import type { CarryItem, PlanSlot, ScheduleSettings } from "@/lib/smart/types";
import { REVIEW_KIND, nextReviewDate, reviewDays } from "@/lib/smart/srs";
import type { AytExam, DailyRow, TopicRow, TytExam, WrongRow } from "@/lib/types";
import { addDaysISO, todayISO } from "@/lib/utils";

export interface FrozenDay {
  /** Ham çalışma görevleri (`buildDailyPlan` çıktısı); hafta ızgarası buradan türetilir. */
  slots: PlanSlot[];
  /** Korunan bloklar (yemek/spor/serbest); bugünün sırasına girer. */
  life: PlanSlot[];
  /**
   * Gün içi ayar değişikliği sonrası yeniden yerleştirmede yeni aralıklara
   * sığmayan görev sayısı. Görevler `slots` içinde korunur (bkz. `unplaced`);
   * bu alan yalnızca kullanıcıya uyarı göstermek için tutulur.
   */
  overflow?: number;
}

/** `tarih` → dondurulmuş gün. */
export type FrozenPlan = Record<string, FrozenDay>;

/** Bugünden itibaren dondurulan gün sayısı. */
export const FRESH_DAYS = 30;
/** Pencereden çıktıktan sonra geçmişte saklanan gün sayısı. */
export const KEEP_PAST_DAYS = 7;
/** Hafta ızgarasında bir günde gösterilen en fazla görev (bkz. `buildWeekGrid`). */
export const WEEK_MAX_SLOTS = 4;

export interface PlanInputs {
  topics: TopicRow[];
  daily: DailyRow[];
  wrongs: WrongRow[];
  tytExams: TytExam[];
  aytExams: AytExam[];
  settings: ScheduleSettings;
  carry: CarryItem[];
}

const keyOf = (s: { exam: string; subject: string; topic: string }) => `${s.exam}|${s.subject}|${s.topic}`;

/** Dondurulmuş pencerenin başlangıcı; canlı ızgarayla aynı çıpa (bkz. `planPace`). */
export function frozenWindowStart(inputs: PlanInputs, today = todayISO()): string {
  return planPace(inputs.topics, inputs.settings, today).from;
}

/**
 * Pratik kayıtlarının tarih dizini — sınav bilgisi varsa `real`, yoksa `legacy`.
 */
export interface PracticeIndex {
  real: Map<string, string>;
  legacy: Map<string, string>;
}

/** `daily` içindeki `Soru çözümü` satırlarından en son pratik tarihlerini çıkarır. */
export function practiceIndex(daily: DailyRow[]): PracticeIndex {
  const real = new Map<string, string>();
  const legacy = new Map<string, string>();
  for (const d of daily) {
    if (d.kind !== "Soru çözümü" || !d.date) continue;
    const ref = d.topicRefs?.find((r) => r.startsWith("TYT|") || r.startsWith("AYT|"));
    const exam = ref ? ref.slice(0, ref.indexOf("|")) : "";
    const bucket = exam ? real : legacy;
    const k = exam ? `${exam}|${d.subject}|${d.topic}` : `${d.subject}|${d.topic}`;
    const prev = bucket.get(k);
    if (!prev || d.date > prev) bucket.set(k, d.date);
  }
  return { real, legacy };
}

/** Konu anahtarı başına müfredat satır sayısı — uzun konu eşiği (`>= 3`). */
export function topicRowCount(topics: { exam: string; subject: string; topic: string }[]) {
  const counts = new Map<string, number>();
  for (const t of topics) {
    const k = `${t.exam}|${t.subject}|${t.topic}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return counts;
}

interface PendingSlotLike {
  kind: string;
  exam: string;
  subject: string;
  topic: string;
  life?: boolean;
}

/**
 * Bir günün slotlarını bekleyen-pratik haritasına işler (yerinde günceller).
 *
 * - Yalnızca sınavı AYT olan ve `>= 3` satırlı uzun konu anlatımı borç açar.
 * - Anahtar `sınav|ders|konu`: TYT pratiği AYT borcunu KAPATMAZ.
 * - Kapatma `date >= since`; anlatımdan önceki eski pratik borcu kapatmaz.
 */
export function applyPendingDay(
  pending: Map<string, string>,
  day: { date: string; slots: PendingSlotLike[] },
  rowCount: Map<string, number>,
  practice: PracticeIndex,
  longTopicMinRows = 3,
): void {
  for (const sl of day.slots) {
    if (sl.life) continue;
    const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
    if (sl.kind === "Konu anlatımı") {
      if (sl.exam !== "AYT") continue;
      if ((rowCount.get(key) ?? 0) >= longTopicMinRows) {
        const real =
          practice.real.get(key) ?? practice.legacy.get(`${sl.subject}|${sl.topic}`) ?? "";
        if (!(real && real > day.date)) pending.set(key, day.date);
      }
    } else if (sl.kind === "Soru çözümü") {
      const since = pending.get(key);
      if (since && day.date >= since) pending.delete(key);
    }
  }
}

/** Günleri kronolojik işleyerek bekleyen-pratik haritasını üretir (saf). */
export function pendingPracticeFrom(
  days: { date: string; slots: PendingSlotLike[] }[],
  rowCount: Map<string, number>,
  practice: PracticeIndex,
  longTopicMinRows = 3,
): Map<string, string> {
  const pending = new Map<string, string>();
  for (const day of days) applyPendingDay(pending, day, rowCount, practice, longTopicMinRows);
  return pending;
}

/**
 * `from`'dan başlayarak `FRESH_DAYS` günlük pencereyi döndürür (sınav tarihini
 * aşmaz). `existing` içindeki dolu günler AYNEN korunur; yalnızca eksik günler
 * üretilir. Zincirleme tutarlılık için dolu günlerin anlatımları da zincire
 * uygulanır (bkz. `buildWeekGrid`).
 */
export function ensureFrozen(
  inputs: PlanInputs,
  existing: FrozenPlan = {},
  today = todayISO(),
): FrozenPlan {
  const from = frozenWindowStart(inputs, today);
  const exam = inputs.settings.examDate || from;
  const used = taughtTopics(inputs.topics, inputs.daily);
  let workingTopics = inputs.topics;
  const fresh: FrozenPlan = {};
  // Pencere TEK durum anlık görüntüsünden üretilir; tekrarlar da zincire
  // uygulanmazsa `dueReviews` her gün aynı adayları görür (F8).
  const reviewDaysCache = new Map<string, string[]>();
  const windowReviews = new Map<string, number>();
  // Pencere içinde planlanan tekrarlar sanal `daily` satırı olarak birikir:
  // B1 sayacı (`pastReviewCounts`) ve sağlık hesabı böylece canlı akıştaki gibi
  // ilerler; aksi hâlde zayıf konular 30 gün boyunca her gün yeniden seçilir.
  const windowDaily: DailyRow[] = [...inputs.daily];

  // Q4 — UZUN KONU PRATİK BORCU (pencere-lokal, kalıcı DEĞİL).
  //
  // Anahtar `exam|subject|topic`, değer anlatım tarihi. Harita her kurulumda
  // sıfırdan kurulur ve pencere içindeki TÜM günler (önceden dondurulmuş
  // `existing` günler dahil) kronolojik sırayla işlenerek güncellenir; böylece
  // eski bir `Soru çözümü` yeni bir anlatımın kaydını kapatamaz.
  // `topics.total/correct/wrong` DEĞİŞMEZ; localStorage'a yazılmaz.
  const rowCount = topicRowCount(inputs.topics);
  // Anahtar `sınav|ders|konu`: TYT ve AYT aynı adlı konuları (ör. `Matematik|Kümeler`)
  // birbirinin pratiğiyle eşleşmemeli. Sınav bilgisi taşımayan eski kayıtlar
  // `legacyPracticeAt` üzerinden eski davranışı korur.
  const practice = practiceIndex(inputs.daily);
  const pendingPractice = new Map<string, string>();

  for (let i = 0; i < FRESH_DAYS; i++) {
    const date = addDaysISO(from, i);
    if (date > exam) break;
    const day =
      existing[date] ??
      buildFrozenDay(inputs, workingTopics, used, date, windowDaily, { pendingPractice });
    fresh[date] = day;
    // Pencere günlüğünü kronolojik işle (existing günler de dahil).
    applyPendingDay(pendingPractice, { date, slots: day.slots }, rowCount, practice);
    workingTopics = replayDay(
      day,
      used,
      workingTopics,
      date,
      inputs.daily,
      windowDaily,
      reviewDaysCache,
      windowReviews,
    );
  }

  const pruned = prunePast({ ...existing, ...fresh }, from);
  // Hiçbir şey değişmediyse AYNI referansı döndür; çağıran taraf gereksiz state
  // güncellemesi (ve yeniden render) yapmasın.
  const nextKeys = Object.keys(pruned);
  const prevKeys = Object.keys(existing);
  if (nextKeys.length === prevKeys.length && nextKeys.every((k) => existing[k] === pruned[k])) {
    return existing;
  }
  return pruned;
}

/** Yaşam bloklarını (yemek/spor/serbest) dondurulmuş günle aynı şekle çevirir. */
function lifeFor(settings: ScheduleSettings, date: string): PlanSlot[] {
  const weekday = new Date(date + "T12:00:00").getDay();
  return lifeBlocks(settings, weekday).map((b, n) => ({
    id: `frozen-${date}-l${n}`,
    start: fromMin(b.start),
    end: fromMin(b.end),
    exam: "",
    subject: "",
    topic: b.label,
    kind: "Tekrar",
    targetQ: 0,
    minutes: b.end - b.start,
    priority: "düşük",
    reason: "Korunan yaşam bloğu",
    life: true,
  }));
}

/**
 * Gün içi yeniden yerleştirmede dolu aralıkları (sabit görevler, yaşam blokları,
 * rezerve edilmiş taşan görevler ve daha önce yerleşen görevler) düşerek kalan
 * boş çalışma aralıklarını üretir. Üst sınır uyuma saatidir; hiçbir aralık onu
 * geçmez.
 */
function freeRangesFor(
  settings: ScheduleSettings,
  weekday: number,
  occupied: { start: number; end: number }[],
  floorMinute = 0,
) {
  const out: { start: number; end: number }[] = [];
  for (const w of freeWindowsForReplan(settings, weekday, floorMinute)) {
    let segs = [{ start: w.start, end: w.end }];
    for (const o of occupied) {
      segs = segs.flatMap((sg) =>
        o.end <= sg.start || o.start >= sg.end
          ? [sg]
          : [
              ...(o.start > sg.start ? [{ start: sg.start, end: o.start }] : []),
              ...(o.end < sg.end ? [{ start: o.end, end: sg.end }] : []),
            ],
      );
    }
    out.push(...segs);
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * Gün içi ayarlar (uyanma/uyuma/yemek/spor/serbest zaman) değiştiğinde dondurulmuş
 * pencerenin YALNIZCA saatlerini günceller.
 *
 * KORUNAN: görev kimliği, tarihi, sırası, konusu, türü ve süresi. Yalnızca
 * `start`/`end` yeniden hesaplanır.
 *
 * KAPSAM: `from` (pencere çıpası) ve sonrasındaki gelecek günler güncellenir;
 * geçmiş günler (çıpadan önce) ve `lockedDates` (ör. bugün tamamlanmış/başlamış
 * görevleri olan gün) aynen korunur. `protectedIds` içindeki görevlerin saati
 * değiştirilmez; bunlar yeni boş aralıkları da işgal eder.
 *
 * TAŞMA: Bir görev yeni aralıklara sığmazsa SİLİNMEZ. Eski saatiyle `slots`
 * içinde kalır, `unplaced: true` ile işaretlenir ve günün `overflow` sayacı artar.
 * Kullanıcıya "şu gün şu kadar görev sığmadı" bilgisi bu sayaçla verilir.
 */
export function refreezeIntraday(
  inputs: PlanInputs,
  existing: FrozenPlan,
  from: string,
  lockedDates: Set<string> = new Set(),
  protectedIds: Set<string> = new Set(),
  floorByDate: Record<string, number> = {},
): FrozenPlan {
  const plan: FrozenPlan = {};
  for (const [date, day] of Object.entries(existing)) {
    if (date < from || lockedDates.has(date)) {
      plan[date] = day;
      continue;
    }
    const weekday = new Date(date + "T12:00:00").getDay();
    const floorMinute = floorByDate[date] ?? 0;
    const life = lifeFor(inputs.settings, date);
    // Korunan (tamamlanmış/başlamış) görevler saatini ve yerini korur; yeni
    // yerleştirmede dolu sayılır ki üzerlerine görev yazılmasın.
    const fixed = day.slots.filter((s) => protectedIds.has(s.id));
    const movable = day.slots.filter((s) => !protectedIds.has(s.id));
    const fixedRanges = fixed.map((s) => ({ start: toMin(s.start), end: toMin(s.end) }));
    const lifeRanges = life.map((s) => ({ start: toMin(s.start), end: toMin(s.end) }));

    // Görevleri SIRAYI koruyarak yeni boş aralıklara paketler. Her görev, bir
    // öncekinin BAŞLANGICINDAN (`cursor`) önce başlayan bir boşluğa konmaz;
    // böylece kısa bir görev, önceki uzun görevlerin bıraktığı artık boşluğa
    // sıçrayıp öne geçemez. `reserve` sığmayan görevlerin korunacak eski
    // saatleridir; eski konumlar normalde yok sayılır, yalnızca sığmayanların
    // yerleri rezerve edilir ki yeni yerleşen bir görev onların üstüne yazmasın
    // (görev-görev çakışması olmaz).
    const pack = (reserve: { start: number; end: number }[]) => {
      const occupied = [...fixedRanges, ...lifeRanges, ...reserve];
      const out: ({ start: number; end: number } | null)[] = [];
      // Görevler kronolojik sırada gelir; imleç yalnızca ileri taşınır.
      let cursor = 0;
      for (const task of movable) {
        const need = task.minutes;
        const range = freeRangesFor(inputs.settings, weekday, occupied, floorMinute).find(
          (r) => r.start >= cursor && r.end - r.start >= need,
        );
        if (!range) {
          // Sığmayan görev eski saatini korur; mantıksal sıra için imleç en az
          // onun eski başlangıcına çekilir, sonraki görevler öne kaymaz.
          cursor = Math.max(cursor, toMin(task.start));
          out.push(null);
          continue;
        }
        const slot = { start: range.start, end: range.start + need };
        out.push(slot);
        occupied.push(slot);
        cursor = slot.start;
      }
      return out;
    };
    // Sabit nokta: sığmayanların eski yerlerini rezerve ederek yeniden paketle.
    let assignment = pack([]);
    for (let pass = 0; pass <= movable.length; pass++) {
      const reserve = movable
        .filter((_, i) => assignment[i] === null)
        .map((t) => ({ start: toMin(t.start), end: toMin(t.end) }));
      const next = pack(reserve);
      const stable = next.every(
        (v, i) => (v === null) === (assignment[i] === null) && (!v || v.start === assignment[i]!.start),
      );
      assignment = next;
      if (stable) break;
    }

    const finalById = new Map<string, PlanSlot>();
    for (const s of fixed) finalById.set(s.id, s);
    let unplacedCount = 0;
    movable.forEach((task, i) => {
      const range = assignment[i];
      if (!range) {
        unplacedCount++;
        finalById.set(task.id, { ...task, unplaced: true });
        return;
      }
      const rest = { ...task };
      delete rest.unplaced;
      finalById.set(task.id, { ...rest, start: fromMin(range.start), end: fromMin(range.end) });
    });
    // Mantıksal sıra korunur: görevler ESKİ dizideki yerlerinde kalır. Günü saatine
    // göre yeniden sıralamak, eski saatini koruyan taşan görevleri öne taşıyıp sırayı
    // bozardı; bu yüzden burada `sort` YAPILMAZ.
    const slots = day.slots
      .map((s) => finalById.get(s.id))
      .filter((s): s is PlanSlot => s !== undefined);
    plan[date] = {
      slots,
      life,
      ...(unplacedCount > 0 ? { overflow: unplacedCount } : {}),
    };
  }
  return plan;
}


function buildFrozenDay(
  inputs: PlanInputs,
  workingTopics: TopicRow[],
  used: Set<string>,
  date: string,
  daily: DailyRow[],
  q4?: { pendingPractice: Map<string, string> },
): FrozenDay {
  const { slots, life } = buildDailyPlan(
    workingTopics,
    daily,
    inputs.wrongs,
    inputs.tytExams,
    inputs.aytExams,
    inputs.settings,
    inputs.carry,
    date,
    used,
    undefined,
    undefined,
    { reviewReserve: true, pendingPractice: q4?.pendingPractice },
  );
  return {
    slots: slots.map((s, n) => ({ ...s, id: `frozen-${date}-s${n}` })),
    life: life.map((s, n) => ({ ...s, id: `frozen-${date}-l${n}` })),
  };
}

/**
 * Dondurulmuş bir günün anlatımlarını ve tamamlanan TEKRARLARINI zincire uygular
 * (bkz. `buildWeekGrid`).
 *
 * Anlatım: konu "Bitti" sayılır (mevcut davranış).
 * Tekrar: konunun `reviewDate`'i SRS basamağı kadar ileri taşınır. Pencere tek
 * durum anlık görüntüsünden üretildiği için bu yapılmazsa aynı 2–4 konu 30 gün
 * boyunca her gün yeniden seçiliyordu (F8). `reviewSource: "manual"` olan
 * kullanıcı tarihi korunur (`addSession` ile aynı kural).
 */
function replayDay(
  day: FrozenDay,
  used: Set<string>,
  topics: TopicRow[],
  date: string,
  realDaily: DailyRow[],
  windowDaily: DailyRow[],
  reviewDaysCache: Map<string, string[]>,
  windowReviews: Map<string, number>,
): TopicRow[] {
  const lectured = new Set<string>();
  const reviewed = new Set<string>();
  const reviewMinutes = new Map<string, number>();
  for (const sl of day.slots) {
    if (sl.kind === "Konu anlatımı") {
      used.add(keyOf(sl));
      lectured.add(keyOf(sl));
    } else if (sl.kind === REVIEW_KIND) {
      reviewed.add(keyOf(sl));
      reviewMinutes.set(keyOf(sl), sl.minutes);
    }
  }
  if (!lectured.size && !reviewed.size) return topics;

  const reviewDaysOf = (id: string) => {
    let days = reviewDaysCache.get(id);
    if (!days) {
      days = reviewDays(realDaily, id);
      reviewDaysCache.set(id, days);
    }
    return days;
  };

  const recorded = new Map<string, TopicRow>();
  const out = topics.map((t) => {
    const key = keyOf(t);
    let next = t;
    if (lectured.has(key) && t.status !== "Bitti") {
      next = { ...next, status: "Bitti", lastStudy: date, total: 30, correct: 24, wrong: 6 };
    }
    if (!reviewed.has(key) || next.reviewSource === "manual") return next;

    const done = reviewDaysOf(t.id);
    const prior = done.filter((d) => d < date).length + (windowReviews.get(key) ?? 0);
    const success = next.total && next.total > 0 ? (next.correct ?? 0) / next.total : null;
    if (!done.includes(date) && !recorded.has(key)) {
      windowReviews.set(key, (windowReviews.get(key) ?? 0) + 1);
      recorded.set(key, t);
    }
    return {
      ...next,
      reviewDate: nextReviewDate({ sessionDate: date, success, completedReviews: prior }),
      lastStudy: next.lastStudy && next.lastStudy > date ? next.lastStudy : date,
    };
  });

  for (const [key, t] of recorded) {
    windowDaily.push({
      id: `frozen-sim-${date}-${t.id}`,
      date,
      subject: t.subject,
      topic: t.topic,
      kind: REVIEW_KIND,
      minutes: reviewMinutes.get(key) ?? 0,
      questions: null,
      correct: null,
      wrong: null,
      note: "",
      topicRefs: [key],
      topicId: t.id,
    });
  }
  return out;
}

/** `from`'dan `KEEP_PAST_DAYS` gün öncesine kadarki günleri saklar, gerisini atar. */
function prunePast(plan: FrozenPlan, from: string): FrozenPlan {
  const cutoff = addDaysISO(from, -KEEP_PAST_DAYS);
  const out: FrozenPlan = {};
  for (const [date, day] of Object.entries(plan)) {
    if (date >= cutoff) out[date] = day;
  }
  return out;
}

/**
 * Görünüm sırası — TÜM ekranlar için tek kural: önce yerleşmiş görevler başlangıç
 * saatine göre kronolojik, sonra taşan (`unplaced`) görevler kendi mantıksal
 * sıralarında. Taşan görev eski saatini korur ama artık geçerli sayılmadığı için
 * "Bugünün sırası", "Bugünün planı" ve hafta ızgarasında her zaman EN SONDA
 * gösterilir; böylece bir ekranda başta, diğerinde sonda görünme tutarsızlığı
 * ortadan kalkar. Yerleşmiş görevlerin kendi arasındaki sırası değişmez.
 */
export function sortSlotsForDisplay<T extends { start: string; unplaced?: boolean }>(slots: T[]): T[] {
  const placed = slots.filter((s) => !s.unplaced).sort((a, b) => a.start.localeCompare(b.start));
  const unplaced = slots.filter((s) => s.unplaced);
  return [...placed, ...unplaced];
}

/** Hafta ızgarası için günün görevleri (canlı `buildWeekGrid` ile aynı kural). */
export function frozenWeekSlots(day: FrozenDay | undefined): PlanSlot[] {
  return day ? sortSlotsForDisplay(mergeTopicSlots(day.slots)).slice(0, WEEK_MAX_SLOTS) : [];
}

/** Bugünün sırası için günün tüm zaman çizelgesi (canlı `program.tsx` ile aynı kural). */
export function frozenTimeline(day: FrozenDay | undefined): PlanSlot[] {
  return day ? sortSlotsForDisplay(mergeTopicSlots([...day.slots, ...day.life])) : [];
}

/**
 * Bir günün TÜM görevleri (birleştirilmiş, görünüm sırasında). Hafta ızgarasının
 * aksine `WEEK_MAX_SLOTS` sınırı UYGULANMAZ: geçmiş görünümünde hiçbir görev
 * gizlenmez. `PlanHistoryDay` bu şekle yapısal olarak uyduğu için geçmiş
 * günlerde de kullanılır.
 */
export function frozenDaySlots(day: FrozenDay | undefined): PlanSlot[] {
  return day ? sortSlotsForDisplay(mergeTopicSlots(day.slots)) : [];
}

/** Bugünün planı için günün birleştirilmiş görevleri (canlı `smart-panels` ile aynı kural). */
export function frozenTodaySlots(plan: FrozenPlan, today = todayISO()): PlanSlot[] {
  return frozenDaySlots(plan[today]);
}

export interface FrozenWeekDay {
  date: string;
  weekday: number;
  light: boolean;
  today: boolean;
  startDay: boolean;
  slots: PlanSlot[];
}

/**
 * Dondurulmuş pencereden 7 günlük hafta ızgarası üretir.
 * Şekil, canlı `buildWeekGrid` ile birebir aynıdır (pazar hafif, bugün ve başlangıç
 * işaretleri dâhil); yalnızca kaynak dondurulmuş günlerdir.
 */
export function frozenWeekGrid(
  plan: FrozenPlan,
  from: string,
  start: string,
  today = todayISO(),
): FrozenWeekDay[] {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDaysISO(from, i);
    const weekday = new Date(date + "T12:00:00").getDay();
    return {
      date,
      weekday,
      light: weekday === 0,
      today: date === today,
      startDay: date === start,
      slots: frozenWeekSlots(plan[date]),
    };
  });
}
