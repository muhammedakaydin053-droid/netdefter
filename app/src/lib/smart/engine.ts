import { frequencyScore, frequencyTier, DISTRIBUTION } from "@/data/distribution";
import { aytMockReady, aytUnlocks, isGaranti, tytMockReady } from "@/data/roadmap";
import { buildTimeline, isCoreTopic, isOngoingTopic, orderAllowed, orderBoost, phaseFor } from "@/data/sequence";
import { TARGETS } from "@/data/targets";
import { EXAM_TARGETS } from "@/lib/smart/types";
import { countsIssue, n, pctOf, sanitizeCounts, topicCounts } from "@/lib/calc";
import { learningStage } from "@/lib/smart/progress";
import {
  splitBudget,
  capacity,
  dailyCapacity,
  TOPIC_MINUTES,
  REVIEW_MINUTES,
  CRITICAL_REVIEW_MINUTES,
  WRONG_ANALYSIS_MINUTES,
  WRONG_ANALYSIS_TARGET_Q,
  type DayLoad,
} from "@/lib/smart/budget";
import { topicAggregates, aytNets, tytNets, dailyTotals, dailyCorrect } from "@/lib/stats";
import { initialReviewDate, srsIntervalDays } from "@/lib/smart/srs";
import { overallCoverage, pickBranchSubject } from "@/lib/smart/mock-plan";
import { chooseMock } from "@/lib/smart/mock-model";
import { gateKeys, lecturedKeys } from "@/lib/topic-link";
import type { AytExam, DailyRow, Status, TopicRow, TytExam, WrongRow } from "@/lib/types";
import { addDaysISO, todayISO, uid } from "@/lib/utils";
import type {
  CarryItem,
  Health,
  Insight,
  PlanSlot,
  ReviewRec,
  ScheduleSettings,
} from "@/lib/smart/types";

/** AYT kotası için TYT ilk-tur eşiği: en fazla bu kadar konu anlatılmamış olabilir. */
export const AYT_ROUND_THRESHOLD = 3;
/** Zaman emniyeti: bu tarihten itibaren eşik sağlanmasa da AYT kotası açılır. */
export const AYT_GATE_SAFETY_DATE = "2027-02-08";

/**
 * AYT günlük kotasının açılma kuralı — TEK merkez.
 *
 *  - `threshold`: TYT'de anlatılmamış konu ≤ 3 → normal kota (en fazla 2/gün).
 *  - `safety`: tarih ≥ 08.02.2027 → emniyet kotası (1/gün). TYT hâlâ geride
 *    olabileceği için AYT'ye daha az pay verilir; AYT yine de donmaz.
 *  - `closed`: aksi hâlde AYT yeni konu açmaz.
 *
 * TYT ilk turu hedefi 08.02.2027'dir; bu tarih aynı zamanda emniyet eşiğidir.
 */
export function aytRoundGate(
  tytUnstarted: number,
  today: string,
): { open: boolean; reason: "threshold" | "safety" | "closed"; slots: number } {
  if (tytUnstarted <= AYT_ROUND_THRESHOLD) return { open: true, reason: "threshold", slots: 2 };
  if (today >= AYT_GATE_SAFETY_DATE) return { open: true, reason: "safety", slots: 1 };
  return { open: false, reason: "closed", slots: 0 };
}

const PREREQ: Record<string, string[]> = {
  "AYT|Matematik|Türev": ["AYT|Matematik|Limit ve Süreklilik", "AYT|Matematik|Fonksiyonlar"],
  "AYT|Matematik|İntegral": ["AYT|Matematik|Türev"],
  "AYT|Matematik|Logaritma": ["AYT|Matematik|Üstel Fonksiyonlar"],
  "AYT|Matematik|Limit ve Süreklilik": ["AYT|Matematik|Fonksiyonlar"],
  "AYT|Fizik|İtme ve Momentum": ["AYT|Fizik|Newton Yasaları"],
  "AYT|Fizik|İndüksiyon ve Alternatif Akım": ["AYT|Fizik|Manyetik Alan"],
};

const ONGOING = [
  { exam: "TYT" as const, subject: "Türkçe", topic: "Paragraf", label: "paragraf pratiği" },
  { exam: "TYT" as const, subject: "Matematik", topic: "Problemler", label: "problem pratiği" },
];

/**
 * Sağlık durumuna göre gerekçeli soru hedefi — TEK KURAL.
 *
 * Tekrar (`dueReviews`) ve pratik (`addTask`) görevleri aynı hedefi kullanır.
 * Veri yokken ("bos") hedef 15'tir; 0 hedef, 55 dakikalık görevi anlamsız
 * kılıyor ve sıfır sorulu oturum konuya veri yazmadığı için görev her gün
 * yeniden üretiliyordu.
 */
export function suggestedQuestionTarget(health: Health): number {
  return health === "kritik" ? 30 : health === "zayif" ? 25 : 15;
}

/**
 * Grup durumu — TÜM alt satırlardan türetilir (tek kaynak).
 *
 * `aggregateHealth` (sağlık) ve `rankTopics` (planlama) aynı kuralı kullanır.
 * İlk satıra bakmak, "Bitti + Başlamadım" karma grubunda konuyu bitmiş
 * sayıyordu; `planPace` ise tüm satırları istediği için program "1 konu kaldı"
 * derken hiçbir yeni konu adayı üretilmiyordu.
 */
export function aggregateStatus(rows: readonly { status: Status }[]): Status {
  if (!rows.length) return "Başlamadım";
  if (rows.some((t) => t.status === "Tekrar Gerekli")) return "Tekrar Gerekli";
  if (rows.some((t) => t.status === "Çalışıyorum")) return "Çalışıyorum";
  if (rows.every((t) => t.status === "Bitti")) return "Bitti";
  if (rows.every((t) => t.status === "Başlamadım")) return "Başlamadım";
  return "Çalışıyorum";
}

function daysBetween(a: string, b: string) {
  if (!a || !b) return 999;
  return Math.round((new Date(b + "T12:00:00").getTime() - new Date(a + "T12:00:00").getTime()) / 86400000);
}

/**
 * Günlük görev tavanı — TEK KURAL: hafta içi 8, pazar (hafif gün) 5.
 *
 * Bilerek AYRI tutulan limitler: tekrar adayı havuzu (`REVIEW_CANDIDATE_LIMIT`)
 * ve haftalık grid önizlemesi (`WEEK_GRID_LIMIT`). Bunlar günlük görev tavanıyla
 * aynı şey değildir ve birleştirilmemelidir.
 */
export const DAILY_TASK_CAP = 8;
export const SUNDAY_TASK_CAP = 5;
export function dailyTaskCap(sunday: boolean): number {
  return sunday ? SUNDAY_TASK_CAP : DAILY_TASK_CAP;
}

/** Günlük "Tekrar" slotu tavanı. Recovery türleri (anlatım/pratik/yanlış) sayılmaz. */
export const DAILY_REVIEW_CAP = 4;

/** Tekrar ADAYI havuzu tavanı — ders adaleti için; günlük görev tavanı değil. */
export const REVIEW_CANDIDATE_LIMIT = 8;

/** Haftalık grid ÖNİZLEMESİ satır tavanı — planlama tavanı değil. */
export const WEEK_GRID_LIMIT = 4;

/** "Aynı gün aynı sınava/derse ikinci Tekrar yazılmaz" anahtarı. */
export function reviewSubjectKey(exam: string, subject: string): string {
  return `${exam}|${subject}`;
}

/**
 * Eksik kapatma (recovery) rotasyonu: takılı konuya sırayla uygulanan görev
 * türleri. Aynı görevi her gün tekrarlamak yerine tür döner (kullanıcı kuralı 6).
 */
const RECOVERY_KINDS: PlanSlot["kind"][] = ["Soru çözümü", "Tekrar", "Konu anlatımı", "Yanlış analizi"];
const RECOVERY_TARGET: Record<string, number> = {
  "Soru çözümü": 18,
  Tekrar: 15,
  "Konu anlatımı": 0,
  "Yanlış analizi": WRONG_ANALYSIS_TARGET_Q,
};

/**
 * Recovery anlatımının yeniden verilebilmesi için gereken en az gün.
 * 29 gün → anlatım yok (yerine soru çözümü); 30 ve üzeri → anlatım serbest.
 */
export const RECOVERY_LECTURE_GAP_DAYS = 30;

/**
 * Konu anahtarı (`exam|subject|topic`) → son "Konu anlatımı" tarihi.
 *
 * Kimlik TEK kaynaktan çözülür (`gateKeys`): `topicRefs` → `topicId` →
 * müfredat; kimliksiz ortak çift karantinada iki anahtara da yazılır;
 * `mismatch`/çözülemeyen kimlik hiçbir anahtara yazılmaz. Başka görev türleri
 * (`Tekrar`, `Soru çözümü`, `Yanlış analizi`) anlatım tarihi sayılmaz.
 */
export function lastLectureByKey(
  topics: TopicRow[],
  daily: readonly DailyRow[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of daily) {
    if (d.kind !== "Konu anlatımı") continue;
    if (!d.date) continue;
    for (const key of gateKeys(d, topics).keys) {
      const prev = out.get(key);
      if (!prev || d.date > prev) out.set(key, d.date);
    }
  }
  return out;
}

/**
 * Recovery rotasyon indeksi — deterministik: (gün indeksi + konu seed'i) mod tür
 * sayısı. Aynı gün farklı konuların türlerini ayırır.
 */
export function recoveryRotationIndex(
  exam: string,
  subject: string,
  topic: string,
  dayIdx: number,
): number {
  const seed = [...`${exam}|${subject}|${topic}`].reduce((a, c) => a + c.charCodeAt(0), 0);
  const n = RECOVERY_KINDS.length;
  return ((dayIdx + seed) % n + n) % n;
}

/**
 * Rotasyon indeksini görev türüne çevirir; `Konu anlatımı` 30 gün korumasına
 * tabidir: son anlatımdan 30 günden az geçmişse tür `Soru çözümü` olur.
 * Geçmiş yoksa anlatım serbesttir (mevcut davranış). Diğer üç tür değişmez.
 */
export function recoveryKindAt(
  index: number,
  lastLecture: string,
  today: string,
): PlanSlot["kind"] {
  const n = RECOVERY_KINDS.length;
  const kind = RECOVERY_KINDS[((index % n) + n) % n];
  if (kind !== "Konu anlatımı" || !lastLecture) return kind;
  return daysBetween(lastLecture, today) >= RECOVERY_LECTURE_GAP_DAYS ? kind : "Soru çözümü";
}

/**
 * `from` ile `to` arasındaki deneme günü sayaçları (program başından bugüne,
 * bugün dahil). İki AYRI değer döner:
 *   - `mockDays`: deneme günü sayısı — tam deneme KADANSININ tabanı.
 *   - `fullMockDays`: TAM deneme günü sayısı — sınav (TYT/AYT) DÖNÜŞÜMÜNÜN tabanı.
 *
 * Neden ayrı: kadans ile dönüşüm aynı sayacı kullanırsa ikisi de aynı pariteye
 * bağlanır. Düşük yoğunluklu fazda (mockIntensity < 2) tam denemeler yalnızca
 * çift `mockDays`'te olur; 2'li dönüşümde çift indeks daima TYT'ye denk gelir ve
 * 1:1 dönemi pratikte hiç AYT üretmez (gözlenen: 5 TYT / 0 AYT). Dönüşüm bu
 * yüzden `fullMockDays`'e bağlanır; art arda gelen TAM denemeler sırayla
 * TYT/AYT alır. Sayaç yine TAKVİME bağlıdır, kullanıcı kaydına bakmaz.
 *
 * Deneme günü kuralı `buildDailyPlan` ile aynıdır: hafta sonu hariç,
 * `mockWeekdays` veya yoğun fazda hafta ortası (Çrş).
 */
function mockDayCounters(
  settings: ScheduleSettings,
  from: string,
  to: string,
): { mockDays: number; fullMockDays: number } {
  if (!from || !to || to < from) return { mockDays: 0, fullMockDays: 0 };
  const timeline = buildTimeline(settings.programStart || from, settings.examDate || to);
  let mockDays = 0;
  let fullMockDays = 0;
  for (let d = from; d <= to; d = addDaysISO(d, 1)) {
    const wd = new Date(d + "T12:00:00").getDay();
    if (wd === 0) continue;
    const ph = phaseFor(timeline, d);
    const extra = ph.mockIntensity >= 2 && wd === 3;
    if (!(settings.mockWeekdays.includes(wd) || extra)) continue;
    mockDays += 1;
    const due = mockDays === 1 || (ph.mockIntensity >= 2 ? true : mockDays % 2 === 0);
    if (due) fullMockDays += 1;
  }
  return { mockDays, fullMockDays };
}

export function toMin(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
export function fromMin(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** SRS basamakları ve aralık hesabı tek yerde: `smart/srs.ts`. */
export { SRS_STEPS, srsIntervalDays } from "@/lib/smart/srs";

/**
 * İlk tekrar tarihi (SRS 0. basamak = +1 gün). Basamak atlanmaz: sonraki
 * tekrarlar `nextReviewDate` ile 3 → 7 → 14 → 30 → 45 ilerler.
 * Durum (`Bitti`/`Çalışıyorum`) artık basamağı DEĞİŞTİRMEZ; yalnız başarı
 * oranı aralığı ölçekler (bkz. `smart/srs.ts`).
 */
export function suggestedReviewDate(t: TopicRow, today = todayISO()) {
  if (!t.lastStudy && t.status === "Başlamadım") return "";
  return initialReviewDate(t.lastStudy || today, pctOf(t.correct, t.total));
}

/**
 * Trend hesabına giren kayıt türleri: yalnızca soru çözdüren türler.
 * "Konu anlatımı" ve "Yanlış analizi" günleri başarı ölçümü değildir.
 */
const TREND_KINDS: ReadonlySet<string> = new Set(["Soru çözümü", "Tekrar"]);

/**
 * Aynı konunun son üç ÖLÇÜM GÜNÜNDEN trend: en yeni oran − en eski oran.
 * Pozitif = iyileşme, negatif = kötüleşme.
 *
 * Aynı günün kayıtları soru sayısına göre birleştirilir (toplam doğru /
 * toplam soru); böylece giriş sırası sonucu değiştirmez ve az sorulu kayıt
 * çok sorulu kayıtla eşit ağırlık almaz. Başarısı bilinmeyen kayıtlar
 * (`correct` yok ve `wrong` ile tutarlı biçimde türetilemiyor) ölçüm sayılmaz.
 */
function trendOfTopic(topic: string, daily: readonly DailyRow[]): number {
  const byDate = new Map<string, { questions: number; correct: number }>();
  for (const d of daily) {
    if (d.topic !== topic || !TREND_KINDS.has(d.kind)) continue;
    const q = n(d.questions);
    if (q <= 0) continue;
    const correct = dailyCorrect(d);
    if (correct == null) continue;
    const acc = byDate.get(d.date) ?? { questions: 0, correct: 0 };
    acc.questions += q;
    acc.correct += Math.min(Math.max(0, correct), q);
    byDate.set(d.date, acc);
  }
  if (byDate.size < 2) return 0;
  const dates = [...byDate.keys()].sort();
  const window = dates.slice(-3);
  const oldest = byDate.get(window[0])!;
  const newest = byDate.get(window[window.length - 1])!;
  return newest.correct / newest.questions - oldest.correct / oldest.questions;
}

/**
 * Konu anahtarı (`exam|subject|topic`) → trend ölçümüne giren günlük kayıtlar.
 *
 * Kimlik çözümlemesi TEK kaynaktan yapılır: `gateKeys` (topicRefs → topicId →
 * müfredat). Böylece aynı adlı TYT/AYT konuları ve TYT Matematik/Geometri gibi
 * farklı derslerin trend verileri karışmaz.
 *
 * - Yalnız `TREND_KINDS` (Soru çözümü / Tekrar) ve `questions > 0` satırlar.
 * - Kimliksiz ortak konu KARANTİNADA kalır: iki geçerli anahtara da yazılır.
 * - `mismatch`, çözülemeyen kimlik ve müfredatta bulunmayan kayıtlar HİÇBİR
 *   anahtara yazılmaz (F.1 `gateKeys` davranışı).
 * - `correct` bilinmiyorsa kayıt yine de listeye girer; `trendOfTopic`
 *   `dailyCorrect` ile aynı 10.57-C kuralını uygular.
 */
export function practiceRowsByKey(
  topics: TopicRow[],
  daily: readonly DailyRow[],
): Map<string, DailyRow[]> {
  const map = new Map<string, DailyRow[]>();
  for (const d of daily) {
    if (!TREND_KINDS.has(d.kind)) continue;
    if (n(d.questions) <= 0) continue;
    for (const key of gateKeys(d, topics).keys) {
      const list = map.get(key);
      if (list) list.push(d);
      else map.set(key, [d]);
    }
  }
  return map;
}

export function topicHealth(
  t: {
    total: number | null;
    correct: number | null;
    wrong: number | null;
    lastStudy?: string;
    status?: string;
    topic?: string;
  },
  daily: DailyRow[],
  today = todayISO(),
  /**
   * Trend için önceden filtrelenmiş kayıtlar (konu kimliğine göre).
   * Verilmezse `daily` kullanılır: mevcut davranış birebir korunur.
   */
  trendDaily: readonly DailyRow[] = daily,
): Health {
  const { total, correct } = sanitizeCounts(t.total, t.correct, t.wrong);
  const tt = total ?? 0;
  if (!tt) {
    if (t.status === "Çalışıyorum" || t.status === "Tekrar Gerekli") return "orta";
    return "bos";
  }
  // Doğru sayısı bilinmiyorsa başarı hesaplanamaz: bilinmeyen veri
  // "başarısız" sayılmaz (nötr). Aksi hâlde %0 başarı → yanlış "kritik".
  if (correct == null) return "orta";
  // Geçersiz kayıt (negatif, toplamdan fazla doğru) sağlığı yanıltmasın:
  // kırpılmış değer kullanılır ve başarı %100'e sabitlenmez.
  const invalid = countsIssue(t.total, t.correct, t.wrong) != null;
  const success = invalid ? Math.min(1, (correct ?? 0) / tt) : (correct ?? 0) / tt;
  // Son çalışma tarihi bilinmiyorsa tazelik cezası/ödülü UYGULANMAZ.
  // "Tarih girilmedi" ile "2 ay önce çalışıldı" aynı şey değildir.
  const recency = t.lastStudy ? daysBetween(t.lastStudy, today) : null;
  // Trend yalnızca AYNI konunun ölçüm kayıtlarından hesaplanır; ders/konu
  // eşleşmesi olmadan tüm günlük kayıtları karıştırmak yanıltıcıydı.
  const trend = t.topic ? trendOfTopic(t.topic, trendDaily) : 0;
  let score = success * 55;
  if (tt >= 25) score += 10;
  else if (tt >= 10) score += 6;
  else score -= 8;
  if (recency != null) {
    if (recency <= 7) score += 8;
    else if (recency > 21) score -= 12;
  }
  score += trend * 20;
  if (t.status === "Tekrar Gerekli") score -= 15;
  if (invalid) {
    // Geçersiz veri "iyi" damgası almaz; en fazla "orta" olabilir.
    if (score < 40) return "kritik";
    if (score < 58 || success < 0.65) return "zayif";
    return "orta";
  }
  if (success >= 0.8 && (recency == null || recency <= 14) && trend >= 0) return "iyi";
  if (score >= 70 && success >= 0.7) return "iyi";
  if (success < 0.5 && tt >= 8) return "kritik";
  if (score < 40) return "kritik";
  if (score < 58 || success < 0.65) return "zayif";
  return "orta";
}

export function aggregateHealth(
  topics: TopicRow[],
  daily: DailyRow[],
  exam: string,
  subject: string,
  topic: string,
  today = todayISO(),
  /** `practiceRowsByKey` sonucu: döngü içinde tekrar tekrar çözümlemeyi önler. */
  trendByKey?: ReadonlyMap<string, DailyRow[]>,
) {
  const rows = topics.filter((t) => t.exam === exam && t.subject === subject && t.topic === topic);
  // Alt konulardan biri bile bilinmeyen başarı taşıyorsa toplam başarı bilinmez.
  let total = 0;
  let correct = 0;
  let wrong = 0;
  let known = true;
  for (const t of rows) {
    const c = topicCounts(t);
    total += n(c.total);
    correct += n(c.correct);
    wrong += n(c.wrong);
    // Yalnızca SORU VAR ama doğru sayısı yoksa toplam başarı bilinmez;
    // hiç veri girilmemiş alt konu (total null/0) toplamı kirletmez.
    if (c.total != null && c.total > 0 && c.correct == null) known = false;
  }
  const lastStudy = rows.map((t) => t.lastStudy).filter(Boolean).sort().at(-1) ?? "";
  const status = aggregateStatus(rows);
  const key = `${exam}|${subject}|${topic}`;
  const trendRows =
    trendByKey != null
      ? (trendByKey.get(key) ?? [])
      : (practiceRowsByKey(topics, daily).get(key) ?? []);
  return topicHealth(
    { total, correct: known ? correct : null, wrong, lastStudy, status, topic },
    daily,
    today,
    trendRows,
  );
}

type Ranked = {
  exam: "TYT" | "AYT";
  subject: string;
  topic: string;
  health: Health;
  priority: number;
  success: number | null;
  total: number;
  wrong: number;
  lastStudy: string;
  status: string;
  freq: number;
  reasons: string[];
  /** AYT dersi için ön koşul kapısı açık mı? TYT konuları için her zaman true. */
  aytOpen: boolean;
};

export function rankTopics(topics: TopicRow[], daily: DailyRow[], wrongs: WrongRow[], today = todayISO()): Ranked[] {
  const aggs = topicAggregates(topics);
  // Trend kayıtları tek kez çözümlenir; her konu ve ön koşul sorgusu bunu kullanır.
  const trendByKey = practiceRowsByKey(topics, daily);
  // Grup satırları tek kez gruplanır: "bitti" ve "durum" TÜM alt satırlardan
  // türetilir (tek kaynak `aggregateStatus`). İlk satıra bakmak, karma
  // durumlu grupta (Bitti + Başlamadım) konuyu yanlışlıkla bitmiş sayıyordu.
  const rowsByKey = new Map<string, TopicRow[]>();
  for (const t of topics) {
    const key = `${t.exam}|${t.subject}|${t.topic}`;
    const list = rowsByKey.get(key);
    if (list) list.push(t);
    else rowsByKey.set(key, [t]);
  }
  const finished = new Set(
    [...rowsByKey.entries()].filter(([, rows]) => aggregateStatus(rows) === "Bitti").map(([key]) => key),
  );
  const unlock = aytUnlocks(topics, { daily });
  return aggs.map((a) => {
    const health = aggregateHealth(topics, daily, a.exam, a.subject, a.topic, today, trendByKey);
    const freq = frequencyScore(a.exam, a.subject, a.topic);
    const recency = a.total ? daysBetween(topics.filter((t) => t.exam === a.exam && t.topic === a.topic).map((t) => t.lastStudy).filter(Boolean).sort().at(-1) ?? "", today) : 40;
    const lastStudy = topics.filter((t) => t.exam === a.exam && t.subject === a.subject && t.topic === a.topic).map((t) => t.lastStudy).filter(Boolean).sort().at(-1) ?? "";
    const status = aggregateStatus(rowsByKey.get(`${a.exam}|${a.subject}|${a.topic}`) ?? []);
    const started = status !== "Başlamadım" || a.total > 0;
    const weakness = health === "kritik" ? 1 : health === "zayif" ? 0.75 : health === "orta" ? 0.45 : health === "bos" ? 0.55 : 0.15;
    const wrongBoost = Math.min(1, a.wrong / 20);
    const prereqKey = `${a.exam}|${a.subject}|${a.topic}`;
    const needs = PREREQ[prereqKey] ?? [];
    const prereqBoost = needs.some((k) => {
      const [e, s, top] = k.split("|");
      const h = aggregateHealth(topics, daily, e, s, top, today, trendByKey);
      return h === "kritik" || h === "zayif" || h === "bos";
    })
      ? 0.2
      : 0;
    const notStarted = !started ? 0.35 * freq : 0;
    const stale = started && recency > 14 ? Math.min(0.3, recency / 60) : 0;
    const ongoingBoost = ONGOING.some((o) => o.exam === a.exam && o.topic === a.topic) ? 0.22 : 0;
    const garantiBoost = isGaranti(a.exam, a.subject, a.topic) ? 0.12 : 0;
    const seqBoost = orderBoost(a.exam, a.subject, a.topic, finished);
    let lockPenalty = 0;
    let aytOpen = true;
    if (a.exam === "AYT") {
      aytOpen =
        a.subject === "Matematik" || a.subject === "Geometri"
          ? unlock.mat.ready
          : a.subject === "Fizik"
            ? unlock.fiz.ready
            : a.subject === "Kimya"
              ? unlock.kim.ready
              : a.subject === "Biyoloji"
                ? unlock.bio.ready
                : true;
      if (!aytOpen) lockPenalty = 0.55;
    }
    const coreOpen = !started && isCoreTopic(a.exam, a.subject, a.topic);
    const coreBoost = coreOpen ? 0.18 : 0;
    // Başlanmış ama zayıf/kritik konu için acil düzeltme payı.
    //
    // Neden gerekli: hiç başlanmamış konular `notStarted` payı ve `coreBoost`
    // alırken, zayıf bir konu yalnızca `weakness` farkıyla öne çıkıyordu. Bu
    // fark, 12 yanlış birikmiş bir konuyu "hiç başlanmamış" konuların gerisine
    // düşürüyordu. Ölçüm: Üslü Sayılar (12 yanlış, kritik) sıralamada 25.,
    // başlanmamış konular 0.646 ile üstteydi.
    const criticalFix = started && (health === "kritik" || health === "zayif") ? 0.16 : 0;
    const priority =
      weakness * 0.28 +
      freq * 0.24 +
      wrongBoost * 0.12 +
      prereqBoost +
      notStarted * 0.1 +
      stale * 0.1 +
      ongoingBoost +
      garantiBoost +
      seqBoost +
      coreBoost +
      criticalFix -
      lockPenalty;
    const reasons: string[] = [];
    if (health === "kritik" || health === "zayif") reasons.push(`akıllı durum: ${health}`);
    if (freq >= 0.6) reasons.push("geçmiş YKS sıklığı yüksek");
    if (stale) reasons.push(`${recency} gündür çalışılmamış`);
    if (!started && freq >= 0.4) reasons.push("henüz başlanmadı, sınav ağırlığı var");
    if (coreBoost) reasons.push("AYT kapısını açan TYT çekirdeği");
    if (seqBoost > 0.05) reasons.push("ders sırası geldi");
    if (seqBoost < -0.05) reasons.push("ders sırasında önceki konular duruyor");
    if (lockPenalty) reasons.push("AYT kapısı henüz kapalı — önce TYT çekirdek");
    if (a.wrong >= 8) reasons.push(`${a.wrong} yanlış birikmiş`);
    return {
      exam: a.exam,
      subject: a.subject,
      topic: a.topic,
      health,
      priority,
      success: a.success,
      total: a.total,
      wrong: a.wrong,
      lastStudy,
      status,
      freq,
      reasons,
      aytOpen,
    };
  }).sort((x, y) => y.priority - x.priority);
}

/**
 * Tekrar adaylarını ders bazında adil seçer.
 *
 * `rankTopics` sıralaması GLOBAL önceliktir; zayıf konular (skor ~0.75) bitmiş/
 * orta konuların (~0.65) önüne geçer. Bu yüzden düz bir `slice` ile kesildiğinde,
 * başlamış konularının TAMAMI öğrenilmiş bir ders (ör. TYT Geometri) haftalarca
 * tekrar alamıyordu (ölçüm: 72 aday günün 51'inde ilk 8'e giremedi).
 *
 * Seçim iki kuralı korur:
 *   1. En yüksek öncelikli aday HER ZAMAN alınır; kritik/zayıf bir konu ders
 *      adaleti yüzünden geriye düşmez.
 *   2. Kalan yerler ders bazında DÖNÜŞÜMLÜ doldurulur; hiçbir ders dilimden
 *      tamamen dışlanmaz. Dönüşüm `out` öncelik sırasını izler.
 */
function selectFairReviews(out: ReviewRec[], limit: number): ReviewRec[] {
  if (out.length <= limit) return out;
  const picked: ReviewRec[] = [out[0]];
  const groups = new Map<string, ReviewRec[]>();
  for (const r of out.slice(1)) {
    const key = `${r.exam}|${r.subject}`;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  for (let more = true; more && picked.length < limit; ) {
    more = false;
    for (const list of groups.values()) {
      const next = list.shift();
      if (!next) continue;
      picked.push(next);
      more = true;
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

export function dueReviews(
  topics: TopicRow[],
  daily: DailyRow[],
  today = todayISO(),
  priorityKeys?: ReadonlySet<string>,
): ReviewRec[] {
  const ranked = rankTopics(topics, daily, [], today);
  const out: ReviewRec[] = [];
  for (const r of ranked) {
    const rows = topics.filter((t) => t.exam === r.exam && t.subject === r.subject && t.topic === r.topic);
    const dates = rows.map((t) => t.reviewDate).filter(Boolean);
    const last = r.lastStudy;
    const success = r.success;
    // `reviewDate` yoksa (eski/test kaydı) ilk tekrar tarihine düş: +1 gün.
    const autoDue = last ? initialReviewDate(last, success) : "";
    const due = dates.sort()[0] || autoDue;
    if (!due) continue;
    const started = r.status !== "Başlamadım" || r.total > 0;
    if (!started) continue;
    const overdue = due <= today;
    const weak = r.health === "kritik" || r.health === "zayif";
    if (!overdue && !weak) continue;
    if (r.health === "iyi" && daysBetween(last, today) < srsIntervalDays(success, 3)) continue;
    const suggestedQ = suggestedQuestionTarget(r.health);
    const reasonBits = [
      overdue ? (due < today ? `tekrar tarihi geçti (${due})` : "bugünün tekrarı") : "zayıf performans",
      r.success != null ? `başarı ${Math.round(r.success * 100)}%` : "soru verisi sınırlı",
      ...r.reasons.slice(0, 2),
    ];
    out.push({
      exam: r.exam,
      subject: r.subject,
      topic: r.topic,
      health: r.health,
      reason: reasonBits.join(" · "),
      suggestedQ,
      due,
    });
  }
  // Tekrar dengelemesi: az tekrar almış konu öne geçer; 5C'nin takılı konuları
  // (`priorityKeys` = recoveryKeys) her zaman ilk sıradadır. Sıralama kararlıdır:
  // eşitlikte `rankTopics` sırası korunur. Sayaç sınav kimliğiyle tutulur
  // (`exam|subject|topic`), TYT ve AYT birbirinin sayacını etkilemez.
  const past = pastReviewCounts(daily, topics);
  const recKey = (r: ReviewRec) => `${r.exam}|${r.subject}|${r.topic}`;
  const tier = (r: ReviewRec) => (priorityKeys?.has(recKey(r)) ? 0 : 1);
  out.sort((a, b) => tier(a) - tier(b) || (past.get(recKey(a)) ?? 0) - (past.get(recKey(b)) ?? 0));
  return selectFairReviews(out, REVIEW_CANDIDATE_LIMIT);
}

/**
 * Konu başına YAPILMIŞ tekrar sayısı (sınav kimliğiyle).
 *
 * Anahtar `exam|subject|topic`: TYT ve AYT konuları birbirinin sayacını
 * etkilemez. Eski kayıtlarda `topicRefs` yoksa sınav bilgisi güvenilir
 * olmadığından kayıt SAYILMAZ; yanlış sınava yazmak dengeyi bozardı.
 */
function pastReviewCounts(daily: DailyRow[], topics: TopicRow[]): Map<string, number> {
  const examsByTopic = new Map<string, Set<string>>();
  for (const t of topics) {
    const k = `${t.subject}|${t.topic}`;
    const set = examsByTopic.get(k) ?? new Set<string>();
    set.add(t.exam);
    examsByTopic.set(k, set);
  }
  const counts = new Map<string, number>();
  const bump = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const d of daily) {
    if (d.kind !== "Tekrar") continue;
    const refs = (d.topicRefs ?? []).filter((r) => r.split("|").length >= 3);
    if (refs.length) {
      for (const r of refs) bump(r);
      continue;
    }
    const exams = examsByTopic.get(`${d.subject}|${d.topic}`);
    if (exams && exams.size === 1) bump(`${[...exams][0]}|${d.subject}|${d.topic}`);
  }
  return counts;
}

export function buildInsights(
  topics: TopicRow[],
  daily: DailyRow[],
  wrongs: WrongRow[],
  tytExams: TytExam[],
  aytExams: AytExam[],
  settings: ScheduleSettings,
  today = todayISO(),
): Insight[] {
  const insights: Insight[] = [];
  const weekFrom = addDaysISO(today, -6);
  const week = dailyTotals(daily, weekFrom, today);
  const targetMin = settings.weeklyHours * 60;
  if (week.minutes > 0 || daily.length > 0) {
    const ratio = targetMin ? week.minutes / targetMin : 0;
    insights.push({
      id: "tempo",
      kind: "tempo",
      title: ratio >= 0.85 ? "Tempo hedefin civarında" : ratio >= 0.5 ? "Tempo biraz düşük" : "Bu hafta tempo zayıf",
      body:
        week.minutes === 0
          ? "Son 7 günde günlük çalışma kaydı yok. Bu bir başarısızlık değil; kaydı açınca tempo hesabı düzgün işler."
          : `Son 7 günde ${week.minutes} dk / ${week.questions} soru. Haftalık hedef ${settings.weeklyHours} saat.`,
      evidence: `günlük kayıt ${week.count} satır, hedef ${targetMin} dk`,
    });
  }

  const tytSorted = [...tytExams].filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date));
  if (tytSorted.length >= 3) {
    const last3 = tytSorted.slice(-3).map((e) => tytNets(e));
    const mats = last3.map((x) => x.mat ?? 0);
    const drop = mats[0] - mats[2];
    if (drop > 2) {
      insights.push({
        id: "tyt-mat-drop",
        kind: "deneme",
        title: "TYT Matematik netin son 3 denemede düşmüş",
        body: `Mat netleri ${mats.map((m) => m.toFixed(1)).join(" → ")}. Problem pratiğini programa geri almak mantıklı.`,
        evidence: "TYT deneme matematik netleri (son 3)",
      });
    }
    const totals = last3.map((x) => x.total ?? 0);
    if (totals[2] - totals[0] > 4) {
      insights.push({
        id: "tyt-up",
        kind: "deneme",
        title: "TYT toplam net yükseliyor",
        body: `Son 3 deneme: ${totals.map((m) => m.toFixed(1)).join(" → ")}.`,
        evidence: "TYT toplam net (son 3)",
      });
    }
  }
  const aytSorted = [...aytExams].filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date));
  if (aytSorted.length >= 3) {
    const last = aytSorted.slice(-4).map((e) => aytNets(e));
    const kim = last.map((x) => x.kim ?? 0);
    const rising = kim.length >= 3 && kim.every((v, i) => i === 0 || v >= kim[i - 1] - 0.25);
    if (rising && kim.at(-1)! > kim[0]) {
      insights.push({
        id: "ayt-kim-up",
        kind: "deneme",
        title: "AYT Kimya denemelerde yükseliyor",
        body: `Kimya netleri ${kim.map((m) => m.toFixed(1)).join(" → ")}. Ritmi bozmamak yeterli; yükü şişirmeye gerek yok.`,
        evidence: "AYT deneme kimya netleri",
      });
    }
    const mats = last.slice(-3).map((x) => x.mat ?? 0);
    if (mats.length === 3 && mats[0] - mats[2] > 2) {
      insights.push({
        id: "ayt-mat-drop",
        kind: "deneme",
        title: "AYT Matematik son denemelerde zayıflamış",
        body: `Mat netleri ${mats.map((m) => m.toFixed(1)).join(" → ")}. Türev / trigonometri / problem karışımına bak.`,
        evidence: "AYT matematik net (son 3)",
      });
    }
  }

  const recentWrongs = wrongs.filter((w) => w.reason).slice(0, 30);
  if (recentWrongs.length >= 6) {
    const counts = new Map<string, number>();
    for (const w of recentWrongs) counts.set(w.reason, (counts.get(w.reason) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && top[1] / recentWrongs.length >= 0.28) {
      const tip =
        top[0] === "İşlem hatası"
          ? "Çözümü kapatmadan 20–30 sn işlem kontrolü bırak."
          : top[0] === "Bilgi eksikliği"
            ? "İlgili konuyu kısa tekrarla, sonra 15–20 soru çöz."
            : top[0] === "Soruyu yanlış okudum"
              ? "Kökü ve birimleri işaretleyerek oku; şıkları görmeden isteneni yaz."
              : top[0] === "Dikkat hatası"
                ? "İlk 5 soruyu yavaş çöz, tempo sonra gelsin."
                : "Yanlış defterindeki notu bir cümleye indirip aynı tipi tekrar çöz.";
      insights.push({
        id: "wrong-pattern",
        kind: "yanlis",
        title: `Son ${recentWrongs.length} yanlışın ${top[1]} tanesi: ${top[0]}`,
        body: tip,
        evidence: `Yanlışlarım neden dağılımı (${recentWrongs.length} kayıt)`,
      });
    }
  }

  const ranked = rankTopics(topics, daily, wrongs, today);
  const top = ranked[0];
  if (top && top.priority > 0.5) {
    insights.push({
      id: "week-focus",
      kind: "oncelik",
      title: `Bu hafta ${top.exam} ${top.subject} ağırlığı`,
      body: `${top.topic} önde. ${top.reasons.slice(0, 2).join(" · ") || "Zayıflık ve sınav sıklığı birlikte yüksek."}`,
      evidence: `öncelik skoru ${top.priority.toFixed(2)}`,
    });
  }

  const overdue = dueReviews(topics, daily, today).filter((r) => r.due < today);
  if (overdue.length) {
    insights.push({
      id: "overdue",
      kind: "tekrar",
      title: `${overdue.length} konunun tekrarı gecikti`,
      body: "Hepsini yarına yığma. Bugün en kritik 1–2 tanesini al, kalanı haftaya yay.",
      evidence: overdue.map((r) => `${r.exam} ${r.topic}`).slice(0, 4).join(", "),
    });
  }

  const para = topicAggregates(topics).find((a) => a.exam === "TYT" && a.topic === "Paragraf");
  if (para && para.success != null && para.success < 0.75 && para.total >= 20) {
    insights.push({
      id: "para",
      kind: "pratik",
      title: "Paragraf pratiği düşmüş",
      body: `TYT Paragraf başarı ${Math.round(para.success * 100)}%. Konu bitmiş olsa da günlük ${settings.paragraphTarget} paragraf hedefi kalsın.`,
      evidence: `${para.total} soru, ${para.correct} doğru`,
    });
  }
  const prob = topicAggregates(topics).find((a) => a.exam === "TYT" && a.topic === "Problemler");
  if (prob && prob.success != null && prob.success < 0.7 && prob.total >= 15) {
    insights.push({
      id: "prob",
      kind: "pratik",
      title: "Problem performansı zayıf",
      body: `TYT Problemler ${Math.round(prob.success * 100)}%. Bitmiş görünse de düzenli problem seti programda kalsın.`,
      evidence: `${prob.total} soru`,
    });
  }

  return insights.slice(0, 8);
}

function busyIntervals(settings: ScheduleSettings, weekday: number) {
  const busy: { start: number; end: number; label: string }[] = [];
  for (const m of settings.meals) busy.push({ start: toMin(m.start), end: toMin(m.end), label: m.name });
  if (settings.sportDays.includes(weekday)) {
    busy.push({ start: toMin(settings.sportStart), end: toMin(settings.sportEnd), label: "Spor" });
  }
  for (const l of settings.leisure) {
    if (l.days.includes(weekday)) busy.push({ start: toMin(l.start), end: toMin(l.end), label: l.name });
  }
  return busy.sort((a, b) => a.start - b.start);
}

/**
 * Gün içi yeniden yerleştirme için yaşam blokları (dışa aktarılmış sarmalayıcı).
 * Aynı `busyIntervals` mantığını paylaşır; böylece yeni yerleştirme canlı motorla
 * birebir aynı blokları görür.
 */
export function lifeBlocks(settings: ScheduleSettings, weekday: number) {
  return busyIntervals(settings, weekday);
}

function freeWindows(settings: ScheduleSettings, weekday: number) {
  const wake = toMin(settings.wake);
  const sleep = toMin(settings.sleep);
  const busy = busyIntervals(settings, weekday);
  const gaps: { start: number; end: number }[] = [];
  let cursor = wake;
  for (const b of busy) {
    if (b.start > cursor + 25) gaps.push({ start: cursor, end: b.start });
    cursor = Math.max(cursor, b.end);
  }
  if (sleep > cursor + 25) gaps.push({ start: cursor, end: sleep });
  return gaps;
}

/**
 * Gün içi yeniden yerleştirme için boş çalışma aralıkları.
 *
 * Canlı motordan FARKI: uyuma saatinden sonra başlayan bir yaşam bloğu (ör.
 * "Dinlenme 21:30") boşluk açmaz. Canlı motorun `freeWindows`'u `cursor`u bloğun
 * SONUNA taşıdığı için, uyumadan sonraki bir blok yüzünden uyuma saatini AŞAN
 * boşluk üretilebiliyordu. Burada üst sınır kesin olarak uyuma saatidir: hiçbir
 * aralık `sleep`i geçemez, dolayısıyla hiçbir görev gece yarısını veya uyumayı
 * aşamaz.
 */
export function freeWindowsForReplan(settings: ScheduleSettings, weekday: number, floorMinute = 0) {
  const wake = Math.max(toMin(settings.wake), floorMinute);
  const sleep = toMin(settings.sleep);
  const busy = busyIntervals(settings, weekday).filter((b) => b.start < sleep);
  const gaps: { start: number; end: number }[] = [];
  let cursor = wake;
  for (const b of busy) {
    const start = Math.max(wake, b.start);
    const end = Math.min(sleep, b.end);
    if (end <= cursor) continue;
    if (start > cursor + 25) gaps.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (sleep > cursor + 25) gaps.push({ start: cursor, end: sleep });
  return gaps;
}

/**
 * Geçmişte anlatımı VERİLMİŞ konular (`exam|subject|topic`).
 *
 * `avoid` kümesinin tek amacı aynı konunun anlatımını ikinci kez açmamaktır;
 * soru çözümü, tekrar ve eksik kapatma bu kümeyle engellenmez (bkz. `addTask`
 * içindeki `isNew && avoid.has(...)` koşulu).
 *
 * Kaynak iki tanedir:
 *  1) `topics.status !== "Başlamadım"` — ders/sınav bazında KESİN ve güncel kayıt.
 *  2) `daily` içindeki "Konu anlatımı" satırları — kullanıcı konu durumunu
 *     güncellemese bile anlatım yapıldığı burada görünür.
 *
 * İkinci kaynağın sınav kimliği `lib/topic-link.ts` ile çözülür. Eski davranış
 * (her satırı TYT ve AYT'ye birlikte yazmak) çapraz bulaşma üretiyordu: bir TYT
 * anlatımı, aynı adlı AYT konusunu da "anlatıldı" sayıp AYT konusunu dönem
 * boyunca bloke edebiliyordu. Artık:
 *  - geçerli `topicRefs`/`topicId` → yalnız kendi sınavı,
 *  - kimliksiz + tek sınavlı çift → müfredattan o sınav (güvenli bağlama),
 *  - kimliksiz + iki sınavda ortak çift → KARANTİNA: iki sınav da tutulur
 *    (otomatik atama yok; yalnız bu çift etkilenir, program bloke olmaz),
 *  - müfredatta yok → hiçbir anahtar (tahmin yok).
 *
 * ÖNEMLİ: Geçmiş planı BUGÜNKÜ konu durumuyla yeniden oynatmak (eski
 * `avoidEarlierThisWeek`) yanlıştı. Bugün başlamış konular geçmişte
 * "başlamamış" görünmediğinden replay, o günün sıradaki HİÇ işlenmemiş
 * konularını seçip onları `avoid`a atıyordu; böylece her gün bir sonraki konu
 * kalıcı olarak bloke ediliyor, 14.11.2026'dan sonra yeni konu üretimi sıfıra
 * iniyor ve AYT kapıları hiç açılmıyordu. Üstelik maliyeti O(gün²) idi.
 */
export function taughtTopics(topics: TopicRow[], daily: DailyRow[]): Set<string> {
  // Tek kaynak: `lib/topic-link.ts` `lecturedKeys`. AYT ön koşul kapısı da aynı
  // kümeyi kullanır; iki ayrı "anlatıldı" tanımı zamanla ayrışmasın.
  return lecturedKeys(topics, daily);
}

/**
 * Ders bazında SON KONU ANLATIMI tarihi (AYT bekleme kuralı için).
 *
 * Kaynak `daily` "Konu anlatımı" satırlarıdır; sınav kimliği `gateKeys` ile
 * çözülür. Eski heuristik ("ders+konu TYT müfredatında varsa atla") ortak
 * konularda GERÇEK AYT anlatımını da atlıyordu. Artık yalnız AYT anahtarları
 * sayılır; TYT satırı AYT bekleme saatini sıfırlamaz.
 */
export function lastLectureBySubject(
  topics: TopicRow[],
  daily: DailyRow[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of daily) {
    if (d.kind !== "Konu anlatımı") continue;
    for (const key of gateKeys(d, topics).keys) {
      if (!key.startsWith("AYT|")) continue;
      const subject = key.split("|")[1];
      const prev = out.get(subject);
      if (!prev || d.date > prev) out.set(subject, d.date);
    }
  }
  return out;
}

export function planPace(
  topics: TopicRow[],
  settings: ScheduleSettings,
  today = todayISO(),
  daily?: readonly DailyRow[],
) {
  const start = settings.programStart || today;
  const from = start > today ? start : today;
  const exam = settings.examDate || from;
  const daysLeft = Math.max(0, daysBetween(from, exam));
  let studyDays = 0;
  for (let i = 0; i <= daysLeft; i++) {
    const wd = new Date(addDaysISO(from, i) + "T12:00:00").getDay();
    if (wd !== 0) studyDays += 1;
  }
  const groups = new Map<string, TopicRow[]>();
  for (const t of topics) {
    const key = `${t.exam}|${t.subject}|${t.topic}`;
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }
  let leftTopics = 0;
  for (const rows of groups.values()) {
    // Paragraf/Problemler her gün soru çözümü olarak yapılır, "konu anlatımı"
    // olarak hiç açılmaz. Sayılırsa sayaç hiç sıfırlanmaz ve motor AYT'yi açmaz.
    if (isOngoingTopic(rows[0].exam, rows[0].subject, rows[0].topic)) continue;
    if (!rows.every((r) => r.status === "Bitti")) leftTopics += 1;
  }
  // Gerçek kapasite: pazar, deneme günleri ve günlük sabit görevler düşülür.
  // `from` ile yeni konu penceresinin sonu arasındaki günler sayılır.
  const timeline = buildTimeline(start, exam);
  const finalPhase = timeline[timeline.length - 1];
  const teachWindow: DayLoad[] = [];
  for (let date = from; date < exam; date = addDaysISO(date, 1)) {
    const ph = phaseFor(timeline, date);
    // Yeni konu açılmayan faz başlayınca pencere kapanır; o günler kapasiteye
    // giremez, yoksa motor "sığar" deyip konuları hiç açmaz.
    if (!ph.newTopics) break;
    const wd = new Date(date + "T12:00:00").getDay();
    const isMock = settings.mockWeekdays.includes(wd) || (ph.mockIntensity >= 2 && wd === 3);
    teachWindow.push({ isSunday: wd === 0, isMock });
  }
  // Kapasite dönemsel eğriden gelir; varsayılan 240 onu geçersiz kılamaz.
  const studyMinutes = dailyCapacity(from, settings.studyMinutes);
  const cap = capacity(teachWindow, studyMinutes);
  // Talep tabanlı yeni konu sayısı (tüm müfredat sınav tarihine yetişsin diye).
  const perDayBase = cap.teachDays > 0
    ? Math.min(cap.perDay, Math.max(1, Math.ceil(leftTopics / cap.teachDays)))
    : 0;
  // TYT yalnız: sınav öncesi bitiş tahmini. AYT kapıları kapalıyken öncelik TYT'de.
  const tytKeys = new Set<string>();
  for (const t of topics) {
    if (t.exam !== "TYT") continue;
    if (isOngoingTopic(t.exam, t.subject, t.topic)) continue;
    const key = `${t.subject}|${t.topic}`;
    const rows = topics.filter((x) => x.exam === "TYT" && x.subject === t.subject && x.topic === t.topic);
    if (!rows.every((r) => r.status === "Bitti")) tytKeys.add(key);
  }
  const tytLeft = tytKeys.size;
  // TYT İLK TUR: henüz anlatılmamış (hiç açılmamış) TYT konu çifti sayısı.
  // Kotayı "ustalık" değil bu sayı belirler; pratik gecikmesi AYT'yi kilitlemez.
  const tytUnstarted = new Set(
    topics
      .filter(
        (t) =>
          t.exam === "TYT" &&
          t.status === "Başlamadım" &&
          !isOngoingTopic(t.exam, t.subject, t.topic),
      )
      .map((t) => `${t.subject}|${t.topic}`),
  ).size;

  // Hedef-farkındal tempo: TYT tur 1 hedefine (ilk fazın sonu) yetişmek için
  // TYT'nin günde kaç yeni konu alması gerektiği. AYT kapıları açılınca motor
  // günlük 2 slotu iki sınava bölüyordu ve TYT günde ~1 konuya düşüp hedefi
  // 2 ay geçiyordu. TYT önce bitmeli; AYT kalan slotu kullanır.
  // TYT tempo penceresi İÇ çapaya göre kurulur (`TARGETS.tytPaceAnchor`), görünür
  // faz sınırına (`timeline[0].to` = `tytRound1`) göre değil. Ayrım yapılmazsa
  // hedefi 15.02'ye çekmek pencereyi 7 gün uzatıp tempoyu düşürüyor ve TYT bitişi
  // 23.02'ye kayıyordu; çapa 08.02 kalınca serpiştirme kuralı tam 15.02'de bitirir.
  const tytAnchor = TARGETS.tytPaceAnchor || timeline[0]?.to || exam;
  const tytWindowDays = Math.max(
    1,
    (() => {
      let n2 = 0;
      for (let d = from; d < tytAnchor; d = addDaysISO(d, 1)) {
        const ph = phaseFor(timeline, d);
        if (!ph.newTopics) break;
        if (new Date(d + "T12:00:00").getDay() !== 0) n2 += 1;
      }
      return n2;
    })(),
  );
  const tytPerDayNeeded = tytLeft > 0 ? Math.min(cap.perDay, Math.max(1, Math.ceil(tytLeft / tytWindowDays))) : 0;
  // KADANS TABANI (ders sürekliliği).
  //
  // `perDay` tüm müfredatı Haziran'a yaydığı için son dönemde 1'e düşüyordu.
  // Ama o dönemde ~15 TYT dersi hâlâ bekliyor; günde 1 yeni konu → her ders
  // ~15 günde bir dönüyor ve boşluklar 15-20 güne çıkıyordu. Kapasite elverdiği
  // ölçüde, bekleyen her TYT dersini ~10 günde bir dolaşacak bir taban koyuyoruz.
  // Bu, yapay hızlandırma değil; günlük kapasitenin (480 dk) zaten karşıladığı,
  // "dersler kopuk ilerlemesin" kuralının gerektirdiği bir alt sınırdır.
  const pendingTytSubjects = new Set(
    topics
      .filter(
        (t) =>
          t.exam === "TYT" &&
          !isOngoingTopic(t.exam, t.subject, t.topic) &&
          t.status !== "Bitti",
      )
      .map((t) => t.subject),
  ).size;
  const cadenceFloor = Math.min(cap.perDay, Math.max(1, Math.ceil(pendingTytSubjects / 10)));
  // AYT kapısı: en az bir AYT dersi hazır mı?
  const aytGateOpen = (() => {
    const u = aytUnlocks(topics, daily ? { daily } : undefined);
    return u.mat.ready || u.fiz.ready || u.kim.ready || u.bio.ready;
  })();
  const aytLeft = leftTopics - tytLeft;
  // TYT'nin hedefine yetişmesi için gereken günlük pay (kadans tabanıyla).
  const tytPerDayTarget = Math.min(cap.perDay, Math.max(tytPerDayNeeded, cadenceFloor));
  // Günlük yeni konu sayısı. TYT sürerken: TYT hedefi + (AYT kapısı açıksa 1).
  // Aksi hâlde TYT fazında AYT hiç başlamıyor ya da TYT hedefini kaçırıyordu.
  // TYT bitince tüm kapasite AYT'ye geçer.
  const perDay =
    tytLeft > 0
      ? Math.min(cap.perDay, Math.max(perDayBase, tytPerDayTarget + (aytGateOpen && aytLeft > 0 ? 1 : 0)))
      : cap.perDay;
  // TYT sürerken AYT'ye EN AZ 1 slot; TYT bitince kalan kapasitenin tamamı
  // AYT'ye geçer. Kapı açıldığı andan itibaren AYT ilerler (kural: AYT başlayınca
  // TYT durmaz, ama AYT de donmaz).
  // AYT günlük kotası: TYT ilk turu bitmeye yakınken (≤3 konu) veya zaman
  // emniyeti devreye girdiğinde açılır. Kural TEK yerde: `aytRoundGate`.
  const round = aytRoundGate(tytUnstarted, today);
  const aytPerDay =
    aytGateOpen && aytLeft > 0 && round.open && perDay >= 2
      ? Math.max(1, Math.min(round.slots, perDay - 1))
      : 0;
  // TYT yeni konu kotası: hedef hızı (tytPerDayTarget) aşmaz. AYT kapalıyken
  // boşalan slotlar pratiğe/tekrara kalır; aksi hâlde TYT anlatımı hızlanıp
  // pratik kuyruğu şişiyordu.
  const tytPerDay =
    tytLeft > 0
      ? Math.max(1, Math.min(tytPerDayTarget + (aytPerDay === 0 && tytLeft <= 20 ? 1 : 0), perDay - aytPerDay))
      : 0;
  const tytStudyDays = perDay > 0 ? Math.ceil(tytLeft / perDay) : 0;
  const tytEta = tytStudyDays > 0 ? addDaysISO(from, Math.ceil((tytStudyDays * 7) / 6)) : from;

  // Hız senaryoları: günde kaç yeni konu hedeflenirse TYT ne zaman biter.
  const tytScenarios = [1, 2, 3].map((per) => {
    const days = Math.ceil(tytLeft / per);
    return { per, studyDays: days, eta: addDaysISO(from, Math.ceil((days * 7) / 6)) };
  });
  const teachDays = cap.teachDays;
  const fits = leftTopics <= cap.capacity;
  return {
    start,
    from,
    daysLeft,
    studyDays,
    leftTopics,
    perDay,
    timeline,
    finalPhase,
    teachingDays: teachDays,
    capacity: cap.capacity,
    fits,
    tytLeft,
    tytStudyDays,
    tytEta,
    tytPerDay,
    aytPerDay,
    tytScenarios,
  };
}

export function buildDailyPlan(
  topics: TopicRow[],
  daily: DailyRow[],
  wrongs: WrongRow[],
  tytExams: TytExam[],
  aytExams: AytExam[],
  settings: ScheduleSettings,
  carry: CarryItem[],
  today = todayISO(),
  avoidExternal?: Set<string>,
  analyzedWrongs?: Record<string, string>,
  branchHistory?: Record<string, string>,
  opts?: { reviewReserve?: boolean; pendingPractice?: Map<string, string> },
): {
  slots: PlanSlot[];
  life: PlanSlot[];
  /** Bugün analiz edilen yanlış kayıtlarının kimlikleri (çağıran taraf işaretler). */
  analyzedWrongIds: string[];
  /** Bugün verilen branş denemesi dersi (çağıran taraf geçmişe işler). */
  branchMockSubject: string | null;
} {
  const weekday = new Date(today + "T12:00:00").getDay();
  const sunday = weekday === 0;
  // Sınav öncesi hafifletme pencereleri (timeline'ın "son iki hafta hafif deneme
  // ve uyku düzeni" vaadi). 07–13 Haziran (6–12 gün kala): tam denemelere izin
  // verilir ama günlük yük sınırlanır. 14–18 Haziran (1–5 gün kala): tam deneme
  // üretilmez, yük daha da kısılır; hafif tekrar ve hedefli soru çözümü kalır.
  // 19–20 Haziran sınav günleridir (aşağıdaki koruma).
  const daysToExam = settings.examDate ? daysBetween(today, settings.examDate) : 9999;
  const taperLight = daysToExam >= 6 && daysToExam <= 12;
  const taperFinal = daysToExam >= 1 && daysToExam <= 5;
  // Sınav günleri akademik olarak BOŞTUR. Tarihler DEĞİŞMEZ hedeflerden
  // (`EXAM_TARGETS`) gelir; geri sayım ayarı (`settings.examDate`) bu korumayı
  // etkilemez. Aksi hâlde `examDate` sapmış bir kayıtta sınav gününe ders
  // yazılıyordu (bkz. Faz 10.57-H bulgu P1-1). Sınav gününde plan üretilmez:
  // konu, soru, tekrar, yanlış analizi ve deneme atanmaz. Bir önceki gün
  // (18 Haziran) bu kuraldan etkilenmez.
  const isExamDay = today === EXAM_TARGETS.tyt || today === EXAM_TARGETS.ayt;
  if (isExamDay) {
    const lifeOnly: PlanSlot[] = busyIntervals(settings, weekday).map((b) => ({
      id: uid(),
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
    return { slots: [], life: lifeOnly, analyzedWrongIds: [], branchMockSubject: null };
  }
  const pace = planPace(topics, settings, today, daily);
  if (settings.programStart && today < settings.programStart) {
    const lifeOnly: PlanSlot[] = busyIntervals(settings, weekday).map((b) => ({
      id: uid(),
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
    return { slots: [], life: lifeOnly, analyzedWrongIds: [], branchMockSubject: null };
  }
  const avoid = avoidExternal ?? taughtTopics(topics, daily);
  const phase = phaseFor(pace.timeline, today);
  const ranked = rankTopics(topics, daily, wrongs, today);
  // Eksik kapatma (5C) kümesi: takılı konular tekrar dengelemesinde öncelik
  // alır. Tek kaynak `recoveryRows`'tur; ham başarı hesabı burada TEKRAR
  // yapılmaz. Blok, `dueReviews`'ten önce çalışır ki öncelik kümesi geçilebilsin.
  //
  // Pratik bekleyen konular EN ESKİDEN yeniye (FIFO) sıralanır; aksi hâlde
  // düşük skorlu uzun konular haftalarca pratik alamıyordu (ölçüm: 3 konu 16 gün).
  // Eksik kapatma sırası: EN UZUN SÜREDİR dokunulmayan takılı konu önce
  // (eşitlikte düşük başarı); salt başarı sırası tek konuyu sürekli öne alıyordu.
  const startedRows = ranked.filter((r) => r.status !== "Başlamadım");
  // Q4: uzun konu pratiği pencerede "borç" olarak tutulur; `total` DEĞİŞMEZ.
  const pendingPractice = opts?.pendingPractice;
  const keyOfRow = (r: { exam: string; subject: string; topic: string }) => `${r.exam}|${r.subject}|${r.topic}`;
  const awaitingPractice = startedRows
    .filter((r) => (r.total ?? 0) === 0 || pendingPractice?.has(keyOfRow(r)) === true)
    .sort((a, b) => (a.lastStudy || "").localeCompare(b.lastStudy || ""));
  const recoveryRows = startedRows
    .filter((r) => (r.total ?? 0) > 0 && r.success != null && r.success < 0.7)
    .sort(
      (a, b) =>
        (a.lastStudy || "").localeCompare(b.lastStudy || "") || (a.success ?? 0) - (b.success ?? 0),
    );
  const recoveryKeys = new Set(recoveryRows.map((r) => `${r.exam}|${r.subject}|${r.topic}`));
  const reviews = dueReviews(topics, daily, today, recoveryKeys);
  const extra = Math.min(45, Math.round(carry.reduce((a, c) => a + c.minutes, 0) / 3));
  // Dönemsel kapasite eğrisi (330/390/480); varsayılan 240'ı geçersiz kılar.
  let budget = dailyCapacity(today, settings.studyMinutes) + extra;
  if (sunday) budget = Math.max(90, Math.round(budget * 0.5));
  // Sınav öncesi hafifletme: son iki haftada günlük tavan kısılır (sınav günü
  // zaten boştur). Amaç yükü azaltmak; yeni konu, tekrar ve soru çözümü
  // öncelikleri değişmez, yalnızca günlük kapasite tavanı düşer.
  if (taperLight) budget = Math.min(budget, 330);
  if (taperFinal) budget = Math.min(budget, 240);
  // Sabit günlük görevlerin (paragraf, problem, yanlış analizi) toplam dakikası.
  let fixedMinutes = 0;
  const slots: PlanSlot[] = [];
  const life: PlanSlot[] = busyIntervals(settings, weekday).map((b) => ({
    id: uid(),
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

  const tasks: (Omit<PlanSlot, "id" | "start" | "end"> & { tier?: number })[] = [];

  // Deneme günü: kullanıcı seçimi + yoğun fazlarda hafta ortası ek deneme.
  // Son 5 günde (taperFinal) TAM deneme üretilmez; o günler hafif tekrar ve
  // hedefli soru çözümüne ayrılır.
  const extraMockDay = phase.mockIntensity >= 2 && weekday === 3;
  const mockDay = (settings.mockWeekdays.includes(weekday) || extraMockDay) && !sunday && !taperFinal;
  // Deneme günü: 165–180 dk'lık tam deneme günün omurgasıdır. Bu bayrak denemenin
  // bitişik yerleşmesini ve o gün yeni konu açılmamasını tetikler.
  let mockFull = false;
  let mockShort = false;
  let branchMockSubject: string | null = null;
  if (mockDay) {
    // Kapı kaynağı planlama ile aynıdır: günlük konu anlatımı kayıtları da sayılır.
    const tytReady = tytMockReady(topics, tytExams, daily);
    const aytReady = aytMockReady(topics, tytExams, aytExams, daily);
    // Branş denemesi dersi: kapsam + zayıflık (yanlış/net) + rotasyon birlikte.
    // Eski kod yalnızca "en düşük kapsamlı uygun ders"i seçiyordu; dört branş
    // denemesinin tamamı Türkçe'ye gidiyordu. Deneme kayıtları ders türünü
    // ayırmadığı için `subjectLastMock` boş geçilir; rotasyon güne bağlıdır.
    const branch = pickBranchSubject({
      topics,
      tytExams,
      wrongs,
      today,
      candidates: ["Türkçe", "Matematik", "Geometri", "Fizik", "Kimya", "Biyoloji"],
      subjectLastMock: branchHistory,
    });
    // Deneme türü seçimi saf modelde (`mock-model.ts`): tam TYT / tam AYT /
    // branş / mini. Süreler gerçek sınav sürelerinden gelir. Tam deneme SINAVI
    // takvim dönüşümüyle belirlenir; kullanıcının hangi sonucu girdiği temel
    // TYT–AYT dağılımını değiştirmez (yalnızca hazırbulunuşluk etkiler).
    //
    // `mockOrdinal` deneme günü sayacıdır (tam deneme KADANSI), `fullMockOrdinal`
    // ise tam deneme sayacıdır (sınav DÖNÜŞÜMÜ). İkisi ayrı tutulur; aksi hâlde
    // kadans ile dönüşüm aynı pariteye bağlanıp 1:1 döneminde hep TYT üretilir.
    // Her iki sayaç da TAKVİME bağlıdır, sonuç kaydına bakmaz.
    const { mockDays: mockOrdinal, fullMockDays: fullMockOrdinal } = mockDayCounters(
      settings,
      settings.programStart,
      today,
    );
    const daysToTytExam = daysBetween(today, settings.examDate || today);
    // TAM deneme kadansı (TAKVİME bağlı, sonuç kaydından bağımsız). İlk deneme
    // gününde başlar; faz yoğunluğu 2 olduğunda her deneme günü tam denemeye
    // uygundur, aksi hâlde iki deneme gününde bir. Tam deneme günü değilse branş/
    // mini denemesi kurulur; böylece branş denemesi kadansı korunur.
    const fullMockDue = mockOrdinal === 1 || (phase.mockIntensity >= 2 ? true : mockOrdinal % 2 === 0);
    // TYT ilk turu bitti mi? Bitti sayılması için öğrenilmiş (Bitti + 15 soru +
    // %70) TYT konusu kalmamalı. Bitince tam deneme dengesi 1:1'e kayar.
    const tytRound1Done = !topics.some(
      (t) =>
        t.exam === "TYT" &&
        !isOngoingTopic(t.exam, t.subject, t.topic) &&
        learningStage(t) !== "ogrenildi",
    );
    const mock = chooseMock({
      isMockDay: mockDay,
      fullMockDue,
      tytReady,
      aytReady,
      branchSubject: branch?.subject ?? null,
      overallCoverage: overallCoverage(topics, "TYT"),
      rotationIndex: fullMockOrdinal,
      daysToTytExam,
      tytRound1Done,
    });
    if (mock) {
      tasks.push({
        exam: mock.exam,
        subject: mock.subject,
        topic: mock.topic,
        kind: "Deneme",
        targetQ: mock.targetQ,
        minutes: mock.minutes,
        priority: mock.type === "tam" ? "yüksek" : "orta",
        reason:
          mock.type === "tam"
            ? mock.exam === "AYT"
              ? `AYT kapsamı ve kapıları yeterli. ${phase.title} fazı, 14 günde bir.`
              : phase.mockIntensity >= 2
                ? `${phase.title} fazı: deneme sıklığı arttı, haftada iki.`
                : "Çekirdek matematiğin ~%40’ı bitti veya deneme kaydı var."
            : mock.type === "brans"
              ? `Tam deneme zamanı gelmedi; branş denemesi: ${branch?.subject ?? mock.subject} (${branch?.reason ?? ""}).`
              : "Kapsam henüz branş denemesine yetmiyor; deneme ritmi mini denemeyle korunur.",
      });
      // Tam deneme günün omurgasıdır: bitişik yerleşir ve o gün yeni konu
      // açılmaz. Branş/mini kısa olduğu için bu kısıt uygulanmaz.
      if (mock.type === "tam") {
        budget = Math.max(budget, 210);
        mockFull = true;
      }
      if (mock.type === "brans" || mock.type === "mini") mockShort = true;
      if (mock.type === "brans") branchMockSubject = mock.subject;
    }
  }

  const paraToday = daily.filter((d) => d.date === today && d.topic.toLocaleLowerCase("tr").includes("paragraf"));
  if (paraToday.reduce((a, d) => a + n(d.questions), 0) < settings.paragraphTarget) {
    tasks.push({
      exam: "TYT",
      subject: "Türkçe",
      topic: "Paragraf",
      kind: "Soru çözümü",
      targetQ: settings.paragraphTarget,
      minutes: 50,
      priority: "orta",
      reason: "Paragraf bitmez; günlük pratik korunur",
      tier: 0,
    });
    fixedMinutes += 50;
  }
  const probToday = daily.filter((d) => d.date === today && d.topic.toLocaleLowerCase("tr").includes("problem"));
  if (probToday.reduce((a, d) => a + n(d.questions), 0) < settings.problemTarget) {
    tasks.push({
      exam: "TYT",
      subject: "Matematik",
      topic: "Problemler",
      kind: "Soru çözümü",
      targetQ: settings.problemTarget,
      minutes: 50,
      priority: "orta",
      reason: "Problemler sürekli pratik ister",
      tier: 0,
    });
    fixedMinutes += 50;
  }

  // Yanlış analizi: son günlerdeki yanlışlar GERÇEK KONU kimliğine göre gruplanır
  // (exam|subject|topic). Görev `topic` alanı gerçek konuyu taşır ve `wrongIds`
  // ile kaynak yanlış kayıtlarına bağlanır; `reason` tek başına konu bağlantısı
  // yerine geçmez. Her yanlış kaydı en fazla BİR kez analiz edilir:
  // `analyzedWrongs[id]` o yanlışın analiz edildiği günü tutar. Kayıt DAHA ÖNCEKİ
  // bir günde analiz edildiyse tekrar üretilmez; BUGÜN analiz edildiyse aynı gün
  // görünmeye devam eder (ekran yenilenince görev kaybolmaz). Pencere 7 gündür;
  // `result` dolu (kullanıcı kapatmış) yanlışlar analiz edilmez. Günde en fazla
  // 2 KONU grubu.
  //
  // İŞARETLEME BURADA YAPILMAZ. Görevin üretilmesi veya plana yerleşmesi tek
  // başına yanlışları "analiz edildi" saymaz; aksi hâlde kapasite nedeniyle
  // yerleşmeyen görevlerin yanlışları kaybolurdu. İşaretleme, dönen
  // `analyzedWrongIds` üzerinden ve YALNIZCA kullanıcı bugün o konuda
  // "Yanlış analizi" günlük kaydı girdiğinde yapılır (bkz. fonksiyon sonu).
  const analyzed = analyzedWrongs ?? {};
  const pendingWrongs = wrongs.filter(
    (w) =>
      w.subject &&
      w.topic &&
      !w.result &&
      daysBetween(w.date, today) <= 7 &&
      !(analyzed[w.id] && analyzed[w.id] < today),
  );
  const wrongByTopic = new Map<string, WrongRow[]>();
  for (const w of pendingWrongs) {
    const key = `${w.exam || "TYT"}|${w.subject}|${w.topic}`;
    const list = wrongByTopic.get(key) ?? [];
    list.push(w);
    wrongByTopic.set(key, list);
  }
  const analyzedTopics: { exam: string; subject: string; topic: string }[] = [];
  let wrongTasks = 0;
  for (const [key, list] of [...wrongByTopic.entries()].sort((a, b) => b[1].length - a[1].length)) {
    if (wrongTasks >= 2) break;
    const [exam, subject, topic] = key.split("|");
    const subtopics = [...new Set(list.map((w) => w.subtopic).filter(Boolean))];
    const reasons = [...new Set(list.map((w) => w.reason).filter(Boolean))];
    const detail = [
      subtopics.length ? `alt konu: ${subtopics.slice(0, 3).join(", ")}` : "",
      reasons.length ? `hata: ${reasons.slice(0, 2).join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("; ");
    tasks.push({
      exam: exam as "TYT" | "AYT",
      subject,
      topic,
      kind: "Yanlış analizi",
      targetQ: Math.min(WRONG_ANALYSIS_TARGET_Q, list.length * 3),
      minutes: WRONG_ANALYSIS_MINUTES,
      priority: "orta",
      reason: `Son 7 günde ${list.length} yanlış — ${subject}/${topic}${detail ? ` (${detail})` : ""}`,
      wrongIds: list.map((w) => w.id),
      tier: 0,
    });
    analyzedTopics.push({ exam, subject, topic });
    fixedMinutes += WRONG_ANALYSIS_MINUTES;
    wrongTasks += 1;
  }

  // Tamamlanma kapısı. Bir yanlış, YALNIZCA kullanıcı bugün o konu için
  // "Yanlış analizi" günlük kaydı girdiğinde (mevcut görev tamamlama mekanizması)
  // analiz edilmiş sayılır. Görevin üretilmesi veya plana yerleşmesi tek başına
  // yeterli DEĞİLDİR: kapasite yüzünden yerleşmeyen ya da yerleşip de
  // tamamlanmayan görevin yanlışları kaybolmaz, sonraki günlerde yeniden
  // görevlendirilir. Dönüş yalnızca bu tamamlanmış görevlerin kimliklerini taşır;
  // çağıran taraf `markWrongsAnalyzed` ile kalıcılaştırır.
  const completedToday = new Set(
    daily
      .filter((d) => d.date === today && d.kind === "Yanlış analizi" && d.subject && d.topic)
      .map((d) => `${d.subject}|${d.topic}`),
  );
  const analyzedWrongIds: string[] = [];
  for (const t of tasks) {
    if (t.kind !== "Yanlış analizi") continue;
    if (completedToday.has(`${t.subject}|${t.topic}`)) analyzedWrongIds.push(...(t.wrongIds ?? []));
  }

  // Yanlış analizinin HEMEN ardından hedefli konu çalışması: analiz edilen her
  // konu için konuya bağlı bir soru çözümü eklenir. Analiz gerçek konuya dönük
  // çalışmaya dönüşsün diye görev analizle aynı gün ve yeni konulardan ÖNCE
  // sıraya girer; günlük en fazla 2 analiz olduğu için maliyeti sınırlıdır.
  // Aynı konu için zaten bir görev varsa (rutin Paragraf/Problemler vb.) eklenmez.
  for (const t of analyzedTopics) {
    // Dedup: yalnızca "Yanlış analizi" DIŞINDA aynı konuya ait görev varsa ekleme.
    // (Yanlış analizi görevi de aynı konuyu taşır; onu eşleştirmek hedefli görevi
    // tamamen engelliyordu.)
    if (
      tasks.some(
        (x) => x.kind !== "Yanlış analizi" && x.subject === t.subject && x.topic === t.topic,
      )
    )
      continue;
    tasks.push({
      exam: t.exam as "TYT" | "AYT",
      subject: t.subject,
      topic: t.topic,
      kind: "Soru çözümü",
      targetQ: WRONG_ANALYSIS_TARGET_Q,
      minutes: WRONG_ANALYSIS_MINUTES,
      priority: "orta",
      reason: `Yanlış analizi sonrası hedefli soru çözümü: ${t.subject}/${t.topic}`,
      tier: 0,
    });
  }

  // Yerleştirme sırası önemli: görevler tier'a göre saat dilimlerine oturur ve
  // bütçe bitince kalanlar düşer. Sıra:
  //   0) yeni konu anlatımı + pratik (programın ilerlemesi buna bağlı)
  //   1) eksik kapatma (takılı konu, ustalık eşiği korunur)
  //   2) tekrar (SRS, bütçede kalan pay kadar)
  // Yeni konu en sona bırakılırsa sabit görevler bütçeyi doldurup program durur.
  // Yeni konu rezervi YALNIZCA gerçekten açılacak yeni konu varsa ayrılır.
  // İlk tur bittikten sonra `pace.perDay` hâlâ dolu görünür (tüm müfredat hesabı);
  // rezerv sıfırlanmazsa bütçenin ~110 dk'sı var olmayan yeni konulara ayrılır ve
  // gerçek işler (deneme, yanlış analizi, SRS, branş) açlığa itilir. Ölçüm:
  // Mart–Haziran'da 480 dk kapasitenin yalnızca ~128 dk'sı kullanılıyordu.
  const hasNewTopics =
    phase.newTopics &&
    !sunday &&
    topics.some(
      (t) => t.status === "Başlamadım" && !isOngoingTopic(t.exam, t.subject, t.topic),
    );
  // Deneme gününde 165 dk deneme + 100 dk sabit görev kapasitenin çoğunu yer.
  // O gün yeni konu açılmaz; kalan bütçe pratik/tekrara bırakılır. Aksi hâlde
  // anlatılan konuların pratiği ertesi günlere sarkıyordu (ölçüm: 2026-12-23
  // anlatımı 2026-12-27'de çözüldü, 4 gün).
  // Branş/mini deneme gününde yeni konu açılışı sınırlanır: kısa deneme günü
  // tümüyle kapatılmaz ama aynı güne 3 yeni anlatım yığılmaz (eski ölçüm:
  // 2026-12-05 ve 12-12'de branş denemesiyle birlikte 3 yeni konu). En fazla 1
  // yeni konu; kalan bütçe bekleyen pratik ve tekrara gider. Tam deneme gününde
  // yeni konu hiç açılmaz (mevcut kural korunur).
  // BAYAT TAKILI KONU: kota bir slot kurtarmaya devredilir.
  //
  // Kurtarma kuyruğunda 10+ gündür dokunulmamış, henüz "Bitti" olmayan ve
  // ustalık eşiğinin (%70) altındaki bir konu varsa günün yeni konu kotası BİR
  // azaltılır; boşalan 55 dk kurtarma görevine kalır. Ölçüm (H.3-C.3): kota
  // azaltılmadığında gün 375/390 dk ile doluyor, kurtarma görevi yerleştirmede
  // düşüyor ve takılı konu 30+ gün hiç slot almıyordu. Görev sayısı ARTMAZ:
  // bir yeni konu yerine kurtarma girer.
  const staleRecovery =
    hasNewTopics &&
    !mockFull &&
    recoveryRows.some(
      (r) => r.status !== "Bitti" && daysBetween(r.lastStudy || today, today) >= 10,
    );
  const newCap = hasNewTopics
    ? mockFull
      ? 0
      : mockShort
        ? Math.min(pace.perDay, 1)
        : Math.max(1, pace.perDay - (staleRecovery ? 1 : 0))
    : 0;
  const perDayReserve = newCap;
  // Pratik payı yeni konu kotasından BAĞIMSIZ hesaplanır: bayat kurtarma
  // gününde yalnızca yeni konu slotu devredilir, pratik rezervi değişmez.
  // (mockShort'ta eski davranış: tek slot; tam denemede: 2 slot.)
  const practiceSlotsForDay = mockFull
    ? 2
    : hasNewTopics
      ? Math.max(1, Math.min(2, mockShort ? 0 : pace.perDay - 1))
      : 0;
  const split = splitBudget(budget, perDayReserve, fixedMinutes, {
    sunday,
    // Tekrarların pratiği açlığa itmemesi için pratiğe slot ayrılır. Her konu
    // 1 anlatım + 1 soru çözümü tükettiğinden, TYT bittikten sonra AYT'nin
    // tıkanmaması için pratik payı artırılır.
    practiceSlots: practiceSlotsForDay,
  });
  const used2 = new Set<string>();
  // İlerleme kapısı (sert sıra) için "BAŞLANMIŞ" küme.
  //
  // Faz 5C: sıra kuralı ustalık değil BAŞLAMA ister. Konu anlatımı yapılmış bir
  // konu, pratiği gecikse bile sıradaki konuyu bloke etmez. Ustalık eşiği
  // ("Bitti" + ≥15 soru + ≥%70) DEĞİŞMEDİ; yalnızca sıra kapısının ölçütü
  // değişti. Ustalık `learningStage`/`progress.ts` üzerinden aynen hesaplanır.
  //
  // Kaynak `taughtTopics` (status + günlük anlatım kimliği). Bugün ÜRETİLEN ama
  // bütçeye sığmayıp düşen bir görev buraya EKLENMEZ: eklenirse sıradaki konu
  // aynı gün açılıp, önceki konu hiç anlatılmadan sıra atlanıyordu (ölçüm:
  // Maddenin Halleri atlanıp Doğa ve Kimya anlatıldı).
  //
  // Kilit GLOBAL DEĞİL, DERS BAZINDADIR: bir dersin başlamamış konusu yalnızca O
  // dersin yeni konusunu durdurur; bağımsız dersler ilerlemeye devam eder.
  const chainStarted = new Set<string>(taughtTopics(topics, daily));
  // Eksik kapatma türünü GÜN + KONUYA göre seçer. Aynı başarısız konuya her gün
  // aynı görevi (ör. 25 soruluk "Tekrar") yazmak yerine tür döner; böylece
  // öğrenci soru çözümü → tekrar → konu anlatımı → yanlış analizi döngüsünden
  // geçer (kullanıcı kuralı 6). Gün indeksi her gün bir sonraki türe geçirir;
  // konu bazlı ofset aynı gün farklı konuların türlerini ayırır.
  //
  // 10.57-G.5: rotasyon aynı; yalnız `Konu anlatımı` seçimi 30 gün korumasına
  // tabidir (bkz. `recoveryKindAt`). Son anlatım tarihi `lastLectureByKey` ile
  // konu KİMLİĞİ (`gateKeys`) üzerinden okunur; TYT/AYT karışmaz.
  const lastLectureKey = lastLectureByKey(topics, daily);
  const recoveryKindFor = (exam: string, subject: string, topic: string): PlanSlot["kind"] => {
    const dayIdx = Math.round(daysBetween(settings.programStart || today, today));
    const index = recoveryRotationIndex(exam, subject, topic, dayIdx);
    const last = lastLectureKey.get(`${exam}|${subject}|${topic}`) ?? "";
    return recoveryKindAt(index, last, today);
  };
  // Öğrencinin hangi alt konuda / hangi hata türünde zorlandığını özetler.
  const struggleOf = (exam: string, subject: string, topic: string) => {
    const ws = wrongs.filter((w) => w.exam === exam && w.subject === subject && w.topic === topic);
    if (!ws.length) return null;
    const tally = (pick: (w: (typeof ws)[number]) => string) => {
      const m = new Map<string, number>();
      for (const w of ws) {
        const k = pick(w);
        if (k) m.set(k, (m.get(k) ?? 0) + 1);
      }
      return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
    };
    return { count: ws.length, subtopic: tally((w) => w.subtopic), reason: tally((w) => w.reason) };
  };
  const addTask = (
    r: (typeof ranked)[number],
    kindOverride?: string,
    opts?: { targetQ?: number; minutes?: number; reason?: string; tier?: number },
  ): boolean => {
    // Günlük görev tavanı KESİN (üretim katmanı). Nihai kontrol yerleştirmededir;
    // buradaki erken çıkış gereksiz görev üretimini keser.
    if (tasks.length >= dailyTaskCap(sunday)) return false;
    // Görev kimliği sınav|ders|konu'dur. Sınavı dışarıda bırakmak, ortak adlı
    // konularda (12 çift: Matematik/Geometri) TYT görevinin AYT görevini
    // gizlemesine yol açıyordu.
    if (tasks.some((t) => t.exam === r.exam && t.subject === r.subject && t.topic === r.topic)) return false;
    const isNew = r.status === "Başlamadım";
    // `avoid` yalnızca AYNI konunun anlatımını tekrar açmayı engeller.
    // Soru çözümü/tekrar engellenmez: aksi hâlde geçmişte anlatımı verilmiş
    // her konu kalıcı olarak dışlanıyor ve hiçbir konu "Bitti" olamıyordu.
    if (isNew && avoid.has(`${r.exam}|${r.subject}|${r.topic}`)) return false;
    if (used2.has(`${r.exam}|${r.subject}|${r.topic}`)) return false;
    if (r.health === "iyi" && r.freq < 0.5) return false;
    if (isNew && (sunday || !phase.newTopics)) return false;
    // Sert ön koşul: AYT kapısı kapalıysa konu hiç açılmaz (yumuşak ceza yeterli değil).
    if (isNew && !r.aytOpen) return false;
    // Sert sıra: ders içinde önceki konular BAŞLAMADAN bu konu açılmaz.
    if (isNew && !orderAllowed(r.exam, r.subject, r.topic, chainStarted)) return false;
    // Tamamlanmış konuya yeni "Soru çözümü" görevi yazılmaz. Bitmiş konunun
    // bakımı tekrar (SRS) görevleriyle yapılır; yoksa aynı konu her gün
    // tekrar tekrar soru görevi alıp yeni konuların önünü kesiyordu.
    // "Bitti" işaretli ama HİÇ soru girilmemiş konu ustalık kazanmamıştır;
    // pratik planlanabilmeli. Aksi hâlde konu kalıcı kilitlenir ve sert sıra
    // kuralı yüzünden aynı dersin sonraki konuları da açılamaz.
    if (!isNew && r.status === "Bitti" && !kindOverride && (r.total ?? 0) > 0) return false;
    const kind = (kindOverride ?? (isNew ? "Konu anlatımı" : "Soru çözümü")) as PlanSlot["kind"];
    tasks.push({
      exam: r.exam,
      subject: r.subject,
      topic: r.topic,
      kind,
      // Veri yokken pratik hedefi 0 bırakılmaz: 0 sorulu görev yine 55 dk
      // tüketiyor ve sıfır sorulu oturum konuya veri yazmadığı için görev her
      // gün yeniden üretiliyordu. Hedef, tekrar görevleriyle aynı kuraldan
      // (`suggestedQuestionTarget`) gelir. Anlatım görevinde soru hedefi
      // anlamsızdır; 0 kalır.
      targetQ:
        opts?.targetQ ??
        (r.health === "bos"
          ? kind === "Soru çözümü"
            ? suggestedQuestionTarget(r.health)
            : 0
          : r.health === "kritik"
            ? 25
            : 18),
      minutes: opts?.minutes ?? TOPIC_MINUTES,
      priority: r.priority > 0.7 ? "yüksek" : r.priority > 0.45 ? "orta" : "düşük",
      reason: opts?.reason ?? (r.reasons[0] || "Öncelik sırası"),
      tier: opts?.tier ?? (isNew ? 0 : 2),
    });
    used2.add(`${r.exam}|${r.subject}|${r.topic}`);
    return true;
  };

  // 1. geçiş: yeni konular — bütçede ayrılan rezervi kullanır.
  // TYT ve AYT için ayrı kontenjan: TYT tur 1 hedefine yetişmesi gerektiğinden
  // TYT önce gelir, AYT kalan slotu kullanır. Kontenjan yoksa ilgili sınav atlanır.
  //
  // AYT adayları dersler arasında DÖNÜŞÜMLÜ sıralanır: aksi hâlde öncelik
  // skoru yüksek Matematik (18 konu) diğer derslerin önüne geçiyor ve Fizik/
  // Kimya/Biyoloji kapıları açılmasına rağmen haftalarca başlamıyordu.
  const aytBySubject = new Map<string, (typeof ranked)[number][]>();
  for (const r of ranked) {
    if (r.exam !== "AYT" || r.status !== "Başlamadım" || !r.aytOpen) continue;
    const list = aytBySubject.get(r.subject) ?? [];
    list.push(r);
    aytBySubject.set(r.subject, list);
  }
  // Dersler EN GERİDE OLANDAN öne doğru dizilir (ilerleme = başlanmış/toplam):
  // büyük dersler daha çok slot alır, ama hiçbir ders kapı açıkken aç kalmaz.
  const progressOf = new Map<string, number>();
  // Dersin son YENİ KONU ANLATIMI tarihi. "Maksimum bekleme" kuralı bu tarihten
  // bugüne geçen günü ölçer; pratik/tekrar bekleme saymaz (aksi hâlde tekrar
  // görevleri saati sıfırlayıp anlatım boşluğunu gizlerdi).
  //
  // Ölçüm iki kaynaktan birleşir:
  //  - `daily` "Konu anlatımı" satırları: sınav kimliği `gateKeys` ile çözülür,
  //    yalnız AYT anahtarları sayılır (bkz. `lastLectureBySubject`).
  //  - Günlük kayıt yoksa `topics[].lastStudy` (AYT satırları) yedeği.
  const lastLectureOf = lastLectureBySubject(topics, daily);
  for (const subject of aytBySubject.keys()) {
    const rows = topics.filter((t) => t.exam === "AYT" && t.subject === subject);
    progressOf.set(subject, rows.length ? rows.filter((t) => t.status !== "Başlamadım").length / rows.length : 1);
    if (!lastLectureOf.has(subject)) {
      const last = rows
        .filter((t) => t.status !== "Başlamadım" && t.lastStudy)
        .map((t) => t.lastStudy)
        .sort()
        .at(-1);
      if (last) lastLectureOf.set(subject, last);
    }
  }
  // MAKSİMUM BEKLEME (ders devamlılığı).
  //
  // Salt "en geride olan önce" sıralaması, hızlı ilerleyen bir dersi (ör. AYT
  // Fizik) sürekli geriye itiyordu: ders Aralık sonunda öne geçtiği için Ocak'ta
  // ~46 gün yeni konu anlatımı almadı ve 5 konu aç kaldı. Düzeltme, kapısı açık
  // ve ilk turu bitmemiş bir ders `AYT_MAX_WAIT_DAYS` gündür yeni konu anlatımı
  // almadıysa onu sıralamada ÖNE taşır. Eşitlik değil, ihmal önleme amaçlanır:
  // bekleme süresi dolmamış dersler yine ilerlemeye göre sıralanır.
  //
  // Bu kural TYT kontenjanına (tytPerDay) dokunmaz; yalnızca AYT dersleri
  // arasındaki sırayı etkiler. Tamamlanmış dersler zaten `aytBySubject`'e
  // girmez (status "Başlamadım" süzgeci) ve kapısı kapalı dersler de burada
  // yoktur; dolayısıyla tamamlanmış veya kilitli dersler yeniden açılmaz.
  const AYT_MAX_WAIT_DAYS = 10;
  const waitOf = (subject: string): number => {
    const last = lastLectureOf.get(subject);
    return last ? daysBetween(last, today) : 9999;
  };
  const overdue = (subject: string) => waitOf(subject) >= AYT_MAX_WAIT_DAYS;
  const baseOrder = [...aytBySubject.keys()].sort((a, b) => {
    const oa = overdue(a) ? 1 : 0;
    const ob = overdue(b) ? 1 : 0;
    if (oa !== ob) return ob - oa; // bekleme süresi dolan ders öne
    if (oa === 1) return waitOf(b) - waitOf(a); // en çok bekleyen önce
    return (progressOf.get(a) ?? 0) - (progressOf.get(b) ?? 0); // yoksa en geride olan
  });
  // GÜN DÖNGÜSÜ (dönüşümlü adalet). Yalnızca sıralamaya güvenmek yetmiyor:
  // günlük AYT kontenjanı 1–2 slot olduğundan, listenin hep başındaki dersler
  // hizmet alıp arkadakiler haftalarca bekliyordu. Sıra, program başından beri
  // geçen güne göre DÖNDÜRÜLÜR; böylece her açık kapılı ders sırayla öne geçer.
  // Bu, TYT ders dengesinde kullanılan `offset` deseninin aynısıdır.
  //
  // Bekleme süresi dolmuş dersler (yukarıda öne alınanlar) yine başta kalır;
  // dönüşüm onların ARASINDA değil, ders listesinin tamamında uygulanır ve
  // bekleme kuralı dönüşümden sonra da korunur.
  const aytDayIndex = Math.max(0, Math.floor(daysBetween(settings.programStart || today, today)));
  const nSubjects = Math.max(1, baseOrder.length);
  const rotate = aytDayIndex % nSubjects;
  const rotated = [...baseOrder.slice(rotate), ...baseOrder.slice(0, rotate)];
  // Bekleme süresi dolan dersler dönüşümle geriye düşmesin: onları listenin
  // başına sabitle, kalanları dönüşümlü sırayla ekle.
  const due = rotated.filter(overdue);
  const notDue = rotated.filter((s) => !overdue(s));
  const orderedSubjects = [...due, ...notDue];
  // `ranked` öncelik sıralıdır, ders sırası değil; bir dersin önde görünen
  // konusu sert sıra kuralınca bloke olabilir (ör. Fizik'te "Newton Yasaları"
  // gelip "Vektörler" beklemede). Bu yüzden sıradaki konu `orderAllowed` ile
  // seçilir; aksi hâlde ders aylarca başlamıyordu.
  const aytQueues = orderedSubjects.map((subject) => {
    const list = aytBySubject.get(subject)!;
    const first = list.find((r) => orderAllowed(r.exam, r.subject, r.topic, chainStarted));
    return first ? [first, ...list.filter((r) => r !== first)] : list;
  });
  const aytInterleaved: (typeof ranked)[number][] = [];
  for (let more = true; more; ) {
    more = false;
    for (const queue of aytQueues) {
      const next = queue.shift();
      if (next) {
        aytInterleaved.push(next);
        more = true;
      }
    }
  }
  const tytCandidates = ranked.filter(
    (r) => r.exam === "TYT" && r.status === "Başlamadım" && !isOngoingTopic(r.exam, r.subject, r.topic),
  );
  // TYT ders dengesi: adaylar derslere göre gruplanır ve DÖNÜŞÜMLÜ serpiştirilir
  // (aşağıda, ilerlemeye göre döndürülmüş round-robin).
  //
  // Önceden adaylar salt öncelik puanına göre sıralanıyordu; düşük frekanslı
  // dersler (Coğrafya, Felsefe, Din Kültürü) haftalarca geriye düşüyordu. Ölçüm:
  // Coğrafya ve Felsefe'de 45 gün, Matematik'te 57 gün yeni konu boşluğu vardı.
  const tytBySubject = new Map<string, (typeof ranked)[number][]>();
  for (const r of tytCandidates) {
    const list = tytBySubject.get(r.subject) ?? [];
    list.push(r);
    tytBySubject.set(r.subject, list);
  }
  // Dersin sıradaki (orderAllowed) konusu başa alınır; sert sıra yüzünden bloke
  // bir konu dersin başında durup dersi aylarca kilitleyemez.
  const tytQueues = new Map<string, (typeof ranked)[number][]>();
  for (const subject of tytBySubject.keys()) {
    const list = tytBySubject.get(subject)!;
    const first = list.find((r) => orderAllowed(r.exam, r.subject, r.topic, chainStarted));
    tytQueues.set(subject, first ? [first, ...list.filter((r) => r !== first)] : list);
  }
  const tytOrdered: (typeof ranked)[number][] = [];
  {
    // İLERLEMEYE GÖRE DÖNDÜRÜLMÜŞ dönüşümlü (round-robin) dağıtım.
    //
    // Ders sırası sabittir (alfabetik) ama liste, o ana kadar BAŞLATILMIŞ TYT
    // konu sayısına göre döndürülür. Böylece her gün kota listenin hep aynı
    // başından alınmaz; rotasyon ilerlemeyle birlikte kayar ve her aktif ders
    // sırayla hizmet alır.
    //
    // Dönüşüm (offset) olmadan "dalga" oluşuyordu: kısa konulu dersler hızlı
    // tamamlanıp listede hep öne geçiyor, uzun konulu dersler (Matematik/Tarih)
    // bloke kalıp 18-22 gün geriye düşüyordu. Offset, hizmeti ilerlemeye bağlar.
    const stableOrder = [...tytBySubject.keys()].sort((a, b) => a.localeCompare(b, "tr"));
    const rotation = stableOrder;
    // O ana kadar BAŞLATILMIŞ TYT konu sayısı (ders başına değil, toplam).
    const startedTotal = new Set(
      topics
        .filter((t) => t.exam === "TYT" && t.status !== "Başlamadım")
        .map((t) => `${t.subject}|${t.topic}`),
    ).size;
    const offset = startedTotal % Math.max(1, rotation.length);
    const rotated = [...rotation.slice(offset), ...rotation.slice(0, offset)];
    const queues = new Map<string, (typeof ranked)[number][]>(
      stableOrder.map((s) => [s, [...(tytQueues.get(s) ?? [])]]),
    );
    for (let more = true; more; ) {
      more = false;
      for (const s of rotated) {
        const queue = queues.get(s)!;
        const next = queue.shift();
        if (next) {
          tytOrdered.push(next);
          more = true;
        }
      }
    }
  }
  const newCandidates = [...tytOrdered, ...aytInterleaved];
  let newCount = 0;
  let tytNew = 0;
  let aytNew = 0;
  // Dersler arasında dönüşümlü dağıtım yardımcıcı: bir dersin birikimi tüm günü
  // doldurmasın, eksik kapatma farklı derslere dengeli yayılsın.
  const interleaveBySubject = <T extends { exam: string; subject: string }>(rows: T[]): T[] => {
    const groups = new Map<string, T[]>();
    for (const r of rows) {
      const k = `${r.exam}|${r.subject}`;
      const list = groups.get(k);
      if (list) list.push(r);
      else groups.set(k, [r]);
    }
    const out: T[] = [];
    for (let more = true; more; ) {
      more = false;
      for (const list of groups.values()) {
        const next = list.shift();
        if (next) {
          out.push(next);
          more = true;
        }
      }
    }
    return out;
  };
  // Pratik birikimi, yeni konu açılışını DERS BAZINDA kısar.
  // Kısıt GLOBAL değil: yalnızca pratiği birikmiş dersin yeni konusu yavaşlar;
  // bağımsız dersler ilerlemeye devam eder. Önceki global kilit, tek bir dersin
  // birikimiyle tüm programı (10 Kasım'da) donduruyordu.
  const awaitingBySubject = new Map<string, number>();
  for (const r of awaitingPractice) {
    const k = `${r.exam}|${r.subject}`;
    awaitingBySubject.set(k, (awaitingBySubject.get(k) ?? 0) + 1);
  }
  /** Bugün açılan yeni konu sayısı (ders bazında) — pratik birikimi kısıtı için. */
  const newBySubject = new Map<string, number>();

  // SON DERS SERPİŞTİRME (son dönem dengesi).
  //
  // TYT'de tek ders kaldığında (diğer TYT dersleri bitmiş), o ders günde 1 konuyla
  // arka arkaya geliyordu: zor konular (ör. Fonksiyonlar, Polinomlar) tekrarsız ve
  // asgari süreyle son günlere sıkışıyordu. Bu kural o dersin yeni konusunu GÜN
  // AŞIRI'ya indirir; aradaki gün AYT'ye kalır ve konu bir gün "dinlenir".
  // Karar TAKVİME bağlıdır (sonuç kaydından bağımsız), böylece simülasyon ile
  // canlı ekran aynı davranır. Yalnızca son dersin serpiştirilmesidir; AYT
  // kontenjanı yoksa (iş bitmişse) uygulanmaz.
  const soleTytSubjects = new Set(
    topics
      .filter(
        (t) =>
          t.exam === "TYT" &&
          !isOngoingTopic(t.exam, t.subject, t.topic) &&
          t.status !== "Bitti",
      )
      .map((t) => t.subject),
  );
  const tytSoleSubject = soleTytSubjects.size === 1 ? [...soleTytSubjects][0] : null;
  const tytAlternateOff = Math.abs(daysBetween(settings.programStart || today, today)) % 2 === 1;
  // Serpiştirme gününde TYT kontenjanı AYT'ye DEVREDİLİR: boşalan slot boşa
  // gitmez, AYT 2 konu alır (istenen desen: "TYT+AYT" → "AYT+AYT").
  const tytSoleAlternate = tytSoleSubject !== null && pace.aytPerDay > 0;
  const tytSkipToday = tytSoleAlternate && tytAlternateOff;
  const effTytPerDay = tytSkipToday ? 0 : pace.tytPerDay;
  const effAytPerDay = tytSkipToday ? Math.min(2, pace.aytPerDay + 1) : pace.aytPerDay;

  for (const r of newCandidates) {
    if (newCount >= newCap) break;
    const isTyt = r.exam === "TYT";
    if (isTyt && tytNew >= effTytPerDay) continue;
    if (!isTyt && aytNew >= effAytPerDay) continue;
    // Ders kendi pratiğini biriktirdiyse (>=2 bekleyen) yeni konusunu KISAR:
    // günde en fazla 1 yeni konu. Eski hâli tamamen durduruyordu; pratiği birkaç
    // gün geciktiren öğrencide ders zinciri kilitleniyordu (Faz 5C / R2).
    const subjKey = `${r.exam}|${r.subject}`;
    if ((awaitingBySubject.get(subjKey) ?? 0) >= 2 && (newBySubject.get(subjKey) ?? 0) >= 1) continue;
    if (addTask(r)) {
      newCount += 1;
      newBySubject.set(subjKey, (newBySubject.get(subjKey) ?? 0) + 1);
      if (isTyt) tytNew += 1;
      else aytNew += 1;
    }
  }

  // 1.5 geçiş: ANLATIMI VERİLMİŞ ama henüz soru çözülmemiş konuların pratiği.
  //
  // Bu geçiş hem tekrarlardan hem de bugün anlatılan konunun aynı-gün pratiğinden
  // ÖNCE gelir. Aksi hâlde taze bir konunun pratiği, daha önce anlatılmış bir
  // konunun pratiğinin önüne geçiyor ve o konu haftalarca bekliyordu; ölçüm:
  // Kimyanın Temel Kanunları 25.11.2026'da anlatıldı, pratiği 18.01.2027'de
  // yapıldı (54 gün). Sıra FIFO'dur (en eski bekleyen önce); dersler arasında
  // dönüşümlü dağıtılır ki bir dersin birikimi günü doldurmasın. Katman 0'dır
  // (yeni konuyla aynı): başlanmış işi bitirmek, yeni konu açmak kadar önceliklidir.
  // Faz 6.12 (R3-15-ALT): yalnız dondurulmuş plan üretiminde (`reviewReserve`)
  // ve yalnız tekrar adayı + birikmiş pratik kuyruğu varken, iki günde bir bir
  // görev slotu tekrara ayrılır. Canlı akışta `opts` verilmediği için davranış
  // birebir aynıdır. `reviewCap` artırılmaz: bütçe kontrolü burada yapılır.
  const reviewReserve =
    opts?.reviewReserve === true &&
    reviews.length > 0 &&
    awaitingPractice.length >= 15 &&
    Math.abs(daysBetween(settings.programStart || today, today)) % 2 === 0
      ? 1
      : 0;
  const taskCap = dailyTaskCap(sunday) - reviewReserve;
  for (const r of interleaveBySubject(awaitingPractice)) {
    if (tasks.length >= taskCap) break;
    if (reviewReserve && tasks.reduce((a, t) => a + t.minutes, 0) + TOPIC_MINUTES > budget) break;
    addTask(r, undefined, { tier: 0 });
  }

  // 1.25 geçiş: KISA konuların pratiğini aynı gün tamamla.
  //
  // Kullanıcı kuralı: anlatım + soru çözümü günlük kapasiteye sığıyorsa konu
  // AYNI GÜN biter. Uzun konular (>=3 alt konu) da aynı gün pratik alır (Q4/C):
  // bekleme yoktur; sığmazsa görev yerleştirme aşamasında düşer ve
  // `pendingPractice` (Faz 1) pratiği sonraki ilk uygun güne taşır.
  const lecturedToday = tasks.filter((t) => t.kind === "Konu anlatımı");
  for (const lt of lecturedToday) {
    tasks.push({
      exam: lt.exam,
      subject: lt.subject,
      topic: lt.topic,
      kind: "Soru çözümü",
      targetQ: 18,
      minutes: TOPIC_MINUTES,
      priority: "orta",
      reason: "Kısa konu: anlatımla aynı gün tamamlanır",
      tier: 0,
    });
  }

  // 1.5 geçiş: UZUN KONU PRATİK BORCU (Q4).
  // 1.25 geçiş uzun konulara da aynı gün pratik yazar; pratik kapasite
  // nedeniyle yerleşemezse borç buradan sonraki İLK uygun güne taşınır:
  // `ensureFrozen`ın pencere-lokal `pendingPractice` haritasındaki konulara
  // pratik yazılır. Harita kalıcı değildir ve
  // her pencere kurulumunda plan verisinden yeniden üretilir.
  if (pendingPractice && pendingPractice.size > 0) {
    const pendingRows = ranked.filter((r) => pendingPractice.has(keyOfRow(r)));
    for (const r of interleaveBySubject(pendingRows)) {
      if (tasks.length >= dailyTaskCap(sunday)) break;
      if (tasks.some((t) => t.exam === r.exam && t.subject === r.subject && t.topic === r.topic)) continue;
      const since = pendingPractice.get(keyOfRow(r)) ?? "";
      addTask(r, "Soru çözümü", {
        targetQ: 18,
        minutes: TOPIC_MINUTES,
        reason: `Uzun konu pratiği (anlatım: ${since}).`,
        tier: 0,
      });
    }
  }

  // 2. geçiş: tekrarlar, kalan paya sığdığı kadar.
  let reviewMinutes = 0;
  // Aynı gün aynı derse ikinci "Tekrar" yazılmaz: kıt tekrar kotası ders
  // çeşitliliğine gider (ölçüm: 05.01.2027'de Tekrar:TYT/Türkçe iki kez).
  // Eksik kapatma (recovery) türleri bu kısıtın dışındadır; onlar rotasyonludur.
  const reviewedSubjects = new Set<string>();
  // Esnek tekrar kotası (P3). `reviewCap`, `splitBudget`'ın yeni konu ve pratik
  // rezervlerinden sonra tekrara bıraktığı paydır; ama gün içinde bu rezervler
  // TAM kullanılmazsa artan kapasite boşa gider ve hazır tekrar adayı varken
  // gün tekrarsız kapanır (ölçüm: 02.2027'de reviewCap=0 ama 105–215 dk boş).
  // Gerçekten boş kalan kapasite ölçülür; bir tam tekrar slotuna (55 dk) yer
  // varsa tavan bir slot esner. Yeni konu ve pratik görevleri ÖNCELİKLİ
  // olduğundan hiçbir koşulda ötelenmez: esneme yalnızca onlar yerleştikten
  // sonra artan boşluğu kullanır. Boşluk yoksa davranış birebir korunur.
  if (!sunday) {
    const committedMinutes = tasks.reduce((a, t) => a + t.minutes, 0);
    if (budget - committedMinutes >= TOPIC_MINUTES) split.reviewCap += TOPIC_MINUTES;
  }
  for (const r of reviews) {
    // Tavan burada da geçerli: 2. geçiş görevleri doğrudan `tasks`'a ekler.
    if (tasks.length >= dailyTaskCap(sunday)) break;
    const mins = r.health === "kritik" ? CRITICAL_REVIEW_MINUTES : REVIEW_MINUTES;
    if (tasks.filter((t) => t.kind === "Tekrar").length >= DAILY_REVIEW_CAP) break;
    if (reviewMinutes + mins > split.reviewCap) break;
    // Sınav eşleşmesi de aranır: ortak adlı TYT/AYT konuları birbirini gizlemez.
    if (tasks.some((t) => t.exam === r.exam && t.subject === r.subject && t.topic === r.topic)) continue;
    // Öğrenilmemiş konu "Tekrar"a kilitlenmesin: tür güne göre döner ve görev
    // eksik kapatma olarak işaretlenir (kullanıcı kuralı 6). Aksi hâlde aynı
    // "Tekrar" her gün tekrarlanıp rotasyon (konu anlatımı/yanlış analizi) hiç
    // devreye girmiyordu (ölçüm: takılı konuya 12 gün üst üste aynı "Tekrar").
    const isRecovery = recoveryKeys.has(`${r.exam}|${r.subject}|${r.topic}`);
    const kind = isRecovery ? recoveryKindFor(r.exam, r.subject, r.topic) : "Tekrar";
    if (kind === "Tekrar" && reviewedSubjects.has(reviewSubjectKey(r.exam, r.subject))) continue;
    if (kind === "Tekrar") reviewedSubjects.add(reviewSubjectKey(r.exam, r.subject));
    tasks.push({
      exam: r.exam,
      subject: r.subject,
      topic: r.topic,
      kind,
      targetQ: isRecovery ? RECOVERY_TARGET[kind] : r.suggestedQ,
      minutes: isRecovery && kind === "Yanlış analizi" ? WRONG_ANALYSIS_MINUTES : mins,
      priority: r.health === "kritik" ? "yüksek" : "orta",
      reason: isRecovery
        ? `Eksik kapatma turu: ${kind} (akıllı durum: ${r.health}).`
        : r.reason,
      // Eksik kapatma bakım tekrarından ÖNCE yerleşir (tier 1); aksi hâlde
      // bütçe dolunca takılı konu düşüyordu.
      tier: isRecovery ? 1 : 2,
    });
    reviewMinutes += mins;
  }

  // 3. geçiş: başlanmış ama HENÜZ öğrenilmemiş konuların eksik kapatma işleri.
  // Öğrenilmemiş konu "Bitti" sayılmaz (15 soru + %70 korunur). Bu konular
  // normalde 2. geçişte (SRS) rotasyonlu türle zaten işlenir; buradaki geçiş
  // tekrar tavanı veya bütçe nedeniyle dışarıda kalanlar için yedektir (aynı
  // konu iki kez eklenmez). Yalnızca başarısı %70'in altındaki konular girer.
  for (const r of interleaveBySubject(recoveryRows)) {
    const kind = recoveryKindFor(r.exam, r.subject, r.topic);
    const st = struggleOf(r.exam, r.subject, r.topic);
    const detail = st ? ` Alt konu: ${st.subtopic || "-"}, hata: ${st.reason || "-"}` : "";
    addTask(r, kind, {
      targetQ: RECOVERY_TARGET[kind],
      minutes: kind === "Yanlış analizi" ? WRONG_ANALYSIS_MINUTES : TOPIC_MINUTES,
      reason: `Eksik kapatma turu: ${kind} (başarı %${Math.round((r.success ?? 0) * 100)}).${detail}`,
      tier: 1,
    });
  }

  // Deneme, gerçek sınav gibi BİTİŞİK blok kaplar. Serbest pencereler yemek/
  // dinlenme bloklarıyla bölündüğü için eski kod denemeyi ilk pencereye sığdırıp
  // 165 dk'yı 50 dk'ya kırpıyordu (ölçüm: 2026-12-12/19/26). Deneme, KENDİSİNİ
  // TUTAN EN BÜYÜK pencereye (Cumartesi 13:20–19:00, 340 dk) bütün yerleşir;
  // kapladığı aralık diğer görevlerin pencerelerinden düşülür.
  const allWindows = freeWindows(settings, weekday);
  let used = 0;
  const occupied: { start: number; end: number }[] = [];

  // TAM SIĞDIRMA. Bir görevin tanımlı süresi (`task.minutes`) ile takvimde
  // kapladığı aralık BİRBİRİNDEN BAĞIMSIZDIR: görev ya tanımlı süresiyle bütün
  // yerleşir ya da hiç yerleşmez. Eski kod `Math.min(task.minutes, w.end-cursor)`
  // ile süreyi pencereye KIRPIYORDU; bu hem 40 dk'lık görevi 55 dk gösterebiliyor
  // hem de "tanımlı süre ≠ yerleşen süre" tutarsızlığını doğuruyordu.
  //
  // Bir görev, süresi kadar boş yer bulunan EN ERKEN pencereye konur. Hiçbir
  // pencere yetmiyorsa görev o gün düşer (kaybolmaz: bekleyen havuzda kalır ve
  // ertesi gün yeniden değerlendirilir).
  const freeRanges = (): { start: number; end: number }[] => {
    const out: { start: number; end: number }[] = [];
    for (const w of allWindows) {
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
  };
  const placeAt = (task: (typeof tasks)[number], need: number, start: number) => {
    const { tier: _tier, ...slot } = task;
    slots.push({ ...slot, id: uid(), start: fromMin(start), end: fromMin(start + need), minutes: need });
    used += need;
    occupied.push({ start, end: start + need });
  };

  // Deneme, gerçek sınav gibi BİTİŞİK blok kaplar. Kendisini tutan en büyük
  // pencereye bütün yerleşir; hiçbir pencere yetmezse kırpılmaz, düşer.
  for (const task of tasks.filter((t) => t.kind === "Deneme")) {
    if (slots.length >= dailyTaskCap(sunday)) break;
    const need = task.minutes;
    let idx = -1;
    for (let i = 0; i < allWindows.length; i++) {
      if (allWindows[i].end - allWindows[i].start < need) continue;
      if (idx < 0 || allWindows[i].end - allWindows[i].start > allWindows[idx].end - allWindows[idx].start) idx = i;
    }
    if (idx < 0) continue;
    placeAt(task, need, allWindows[idx].start);
  }

  // Diğer görevler öncelik sırasına göre yerleşir; her biri kendi TAM süresiyle
  // sığan en erken boş aralığa konur. Sonra ders bloğu olarak yeniden sıralanır.
  // Tier sırası KARARLIDIR (0 yeni konu/pratik, 1 eksik kapatma, 2 tekrar,
  // 3 yedek). Önceden `tier` yalnızca taşınıyor, yerleştirme ekleme sırasını
  // kullanıyordu; bu yüzden bütçe dolunca eksik kapatma (en son eklenen) hep
  // düşüyordu (ölçüm: takılı konu 9 gün görevsiz).
  const rest = tasks
    .filter((t) => t.kind !== "Deneme")
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (a.t.tier ?? 2) - (b.t.tier ?? 2) || a.i - b.i)
    .map((x) => x.t);
  for (const task of rest) {
    // NİHAİ tavan: yerleşen görev sayısı (deneme dahil) günlük tavanı aşmaz.
    // Doğrudan `tasks`'a ekleyen yollar (deneme, paragraf, problem, yanlış
    // analizi, analiz sonrası pratik, kısa konu pratiği, tekrar) bu kontrolden
    // geçtiği için hiçbir yol nihai planı tavanın üstüne çıkaramaz.
    if (slots.length >= dailyTaskCap(sunday)) break;
    const need = task.minutes;
    if (used + need > budget) break;
    const ranges = freeRanges();
    let placed = false;
    for (const r of ranges) {
      if (r.end - r.start < need) continue;
      placeAt(task, need, r.start);
      placed = true;
      break;
    }
    if (!placed) continue;
  }
  // Senaryo A — yeni konu rezervinin KULLANILMAYAN kısmını tekrar kapasitesine
  // aktarır. Ölçüm "üretilen" değil "YERLEŞEN" anlatımlara göre yapılır: kapasite
  // veya pencere yüzünden düşen bir anlatım rezervi tüketmiş sayılmaz. Ek
  // tekrarlar yalnızca yeni konu, pratik ve rutin görevler yerleştikten SONRA
  // artan gerçek boşluğa konur; bu yüzden hiçbir görevi ötelemez. Rezerv tümüyle
  // kullanıldıysa (kullanılmayan < 55) davranış birebir korunur.
  {
    const placedNewTopicMinutes = slots
      .filter((s) => s.kind === "Konu anlatımı")
      .reduce((a, s) => a + s.minutes, 0);
    const unusedNewReserve = Math.max(0, split.newTopicReserve - placedNewTopicMinutes);
    if (!sunday && unusedNewReserve >= TOPIC_MINUTES) {
      const reviewCapLimit = split.reviewCap + unusedNewReserve;
      const placedReviews = slots.filter((s) => s.kind === "Tekrar");
      let extraReviewMinutes = placedReviews.reduce((a, s) => a + s.minutes, 0);
      const placedReviewSubjects = new Set(placedReviews.map((s) => reviewSubjectKey(s.exam, s.subject)));
      for (const r of reviews) {
        if (slots.length >= dailyTaskCap(sunday)) break;
        if (slots.filter((s) => s.kind === "Tekrar").length >= DAILY_REVIEW_CAP) break;
        const mins = r.health === "kritik" ? CRITICAL_REVIEW_MINUTES : REVIEW_MINUTES;
        if (extraReviewMinutes + mins > reviewCapLimit) break;
        if (slots.some((s) => s.exam === r.exam && s.subject === r.subject && s.topic === r.topic)) continue;
        const isRecovery = recoveryKeys.has(`${r.exam}|${r.subject}|${r.topic}`);
        const kind = isRecovery ? recoveryKindFor(r.exam, r.subject, r.topic) : "Tekrar";
        if (kind === "Tekrar" && placedReviewSubjects.has(reviewSubjectKey(r.exam, r.subject))) continue;
        const need = isRecovery && kind === "Yanlış analizi" ? WRONG_ANALYSIS_MINUTES : mins;
        if (used + need > budget) break;
        const range = freeRanges().find((rg) => rg.end - rg.start >= need);
        if (!range) continue;
        placeAt(
          {
            exam: r.exam,
            subject: r.subject,
            topic: r.topic,
            kind,
            targetQ: isRecovery ? RECOVERY_TARGET[kind] : r.suggestedQ,
            minutes: need,
            priority: r.health === "kritik" ? "yüksek" : "orta",
            reason: isRecovery
              ? `Eksik kapatma turu: ${kind} (akıllı durum: ${r.health}).`
              : r.reason,
            tier: 2,
          },
          need,
          range.start,
        );
        extraReviewMinutes += need;
        if (kind === "Tekrar") placedReviewSubjects.add(reviewSubjectKey(r.exam, r.subject));
      }
    }
  }
  // Ders geçişlerini azalt: yerleşen görevleri DERS BLOĞU olarak yeniden sırala.
  //
  // YALNIZCA içerik sırası değişir; hangi görevlerin yerleştiği ve her görevin
  // ÖZGÜN `minutes` değeri DEĞİŞMEZ. Zaman aralıkları, görevlerin kendi
  // süreleriyle (sabit boyutlu kutular) ders blokları hâlinde yeniden dağıtılır:
  // bir dersin görevleri ardışık kutulara yerleşir. Böylece ders geçişi azalırken
  // 40 dk'lık görev 40, 55 dk'lık görev 55 dk kalır ve start/end kendi süresiyle
  // tutarlı olur. Deneme bitişik bloğu ve rutin görevler (Paragraf/Problemler)
  // dokunulmadan başta korunur.
  {
    const isMock = (s: PlanSlot) => s.kind === "Deneme";
    const isRoutine = (s: PlanSlot) =>
      !s.exam || s.topic === "Paragraf" || s.topic === "Problemler";
    const mocks = slots.filter(isMock);
    const movable = slots.filter((s) => !isMock(s));
    const routines = movable.filter(isRoutine);
    const groups = new Map<string, PlanSlot[]>();
    for (const s of movable) {
      if (isRoutine(s)) continue;
      const k = `${s.exam}|${s.subject}`;
      const list = groups.get(k);
      if (list) list.push(s);
      else groups.set(k, [s]);
    }
    const ordered = [...groups.values()].flat();
    // Zaman kutuları: taşınamayan görevler (deneme + rutin) sabit kalır; diğer
    // görevler kendi süreleriyle bu boş kutulara sırayla oturur.
    const fixed = [...mocks, ...routines].sort((a, b) => a.start.localeCompare(b.start));
    const allRanges = freeWindows(settings, weekday);
    const occupiedFixed = fixed.map((s) => ({ start: toMin(s.start), end: toMin(s.end) }));
    const freeBoxes: { start: number; end: number }[] = [];
    for (const w of allRanges) {
      let segs = [{ start: w.start, end: w.end }];
      for (const o of occupiedFixed) {
        segs = segs.flatMap((sg) =>
          o.end <= sg.start || o.start >= sg.end
            ? [sg]
            : [
                ...(o.start > sg.start ? [{ start: sg.start, end: o.start }] : []),
                ...(o.end < sg.end ? [{ start: o.end, end: sg.end }] : []),
              ],
        );
      }
      freeBoxes.push(...segs);
    }
    freeBoxes.sort((a, b) => a.start - b.start);
    let bi = 0;
    for (const s of ordered) {
      const need = s.minutes;
      while (bi < freeBoxes.length && freeBoxes[bi].end - freeBoxes[bi].start < need) bi += 1;
      if (bi >= freeBoxes.length) break;
      const start = freeBoxes[bi].start;
      s.start = fromMin(start);
      s.end = fromMin(start + need);
      s.minutes = need;
      freeBoxes[bi] = { start: start + need, end: freeBoxes[bi].end };
    }
    slots.length = 0;
    slots.push(...[...fixed, ...ordered].sort((a, b) => a.start.localeCompare(b.start)));
  }
  return { slots, life, analyzedWrongIds, branchMockSubject };
}

/**
 * Aynı ders/konunun görevlerini tek satırda toplar (görünüm amaçlı).
 *
 * Motor bir konu için anlatım + soru çözümünü ayrı slotlar olarak üretir; hafta
 * ızgarasında ve günlük sırada konu iki kez yazılmasın diye bunlar tek slota
 * indirilir. Süreler ve soru hedefleri toplanır, görev türleri `kinds` alanında
 * tutulur, `ranges` alanı bitişik aralıkları birleştirilmiş gerçek saat
 * aralıklarını taşır (araya giren mola yanlış gösterilmez). Görünüm dışındaki
 * hiçbir hesaplama (tamamlanma, ilerleme, deneme) bundan etkilenmez.
 */
export function mergeTopicSlots(slots: PlanSlot[]): PlanSlot[] {
  const out: PlanSlot[] = [];
  const index = new Map<string, number>();
  const intervals = new Map<string, [string, string][]>();
  for (const s of slots) {
    if (s.life) {
      out.push(s);
      continue;
    }
    const key = `${s.exam}|${s.subject}|${s.topic}`;
    const at = index.get(key);
    if (at === undefined) {
      index.set(key, out.length);
      intervals.set(key, [[s.start, s.end]]);
      out.push({ ...s, kinds: [s.kind] });
      continue;
    }
    const prev = out[at];
    const kinds = prev.kinds ?? [prev.kind];
    if (!kinds.includes(s.kind)) kinds.push(s.kind);
    intervals.get(key)!.push([s.start, s.end]);
    out[at] = {
      ...prev,
      start: prev.start <= s.start ? prev.start : s.start,
      end: prev.end >= s.end ? prev.end : s.end,
      minutes: prev.minutes + s.minutes,
      targetQ: (prev.targetQ ?? 0) + (s.targetQ ?? 0),
      kinds,
      wrongIds: [...(prev.wrongIds ?? []), ...(s.wrongIds ?? [])],
      // Parçalardan biri taştıysa birleşik satır da "sığmadı" kalır; kısmen yerleşmiş
      // bir konu tamamen yerleşmiş gibi gösterilmez.
      ...(prev.unplaced || s.unplaced ? { unplaced: true } : {}),
    };
  }
  // Bitişik aralıkları birleştir (ör. 09:30–10:25 + 10:25–11:20 → 09:30–11:20);
  // aradaki molalar korunur (ör. 11:20–12:15 + 13:20–14:15 ayrı kalır).
  for (const s of out) {
    const iv = intervals.get(`${s.exam}|${s.subject}|${s.topic}`);
    if (!iv) continue;
    const sorted = [...iv].sort((a, b) => a[0].localeCompare(b[0]));
    const merged: [string, string][] = [];
    for (const [a, b] of sorted) {
      const last = merged[merged.length - 1];
      if (last && a <= last[1]) last[1] = b > last[1] ? b : last[1];
      else merged.push([a, b]);
    }
    s.ranges = merged.map(([a, b]) => `${a}–${b}`);
  }
  return out;
}

export function buildWeekGrid(
  topics: TopicRow[],
  daily: DailyRow[],
  wrongs: WrongRow[],
  tytExams: TytExam[],
  aytExams: AytExam[],
  settings: ScheduleSettings,
  carry: CarryItem[],
  today = todayISO(),
) {
  const pace = planPace(topics, settings, today, daily);
  // Hafta ızgarası: konu anlatımı tekrarını engellemek için anlatılmış konular
  // okunur; geçmişi yeniden oynatmaya gerek yok (bkz. `taughtTopics`).
  const used = taughtTopics(topics, daily);
  // Izgara bir ÖNİZLEMEDİR: her günün anlatımı yapılmış varsayılır ki ilerleme
  // kapısı (aynı derste önceki konu öğrenilmeden sonrakine geçilmez) sonraki
  // günlerde açılabilsin. Konuları sabit tutmak, ders başına yalnızca ilk konuyu
  // açılabilir bırakıyor ve haftanın son günleri (ör. pazartesi) yeni konusuz
  // kalıyordu. Anlatılan konu, önizleme boyunca öğrenilmiş sayılır.
  let workingTopics = topics;
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDaysISO(pace.from, i);
    const weekday = new Date(date + "T12:00:00").getDay();
    const { slots } = buildDailyPlan(workingTopics, daily, wrongs, tytExams, aytExams, settings, carry, date, used);
    const lectured = new Set<string>();
    for (const sl of slots) {
      if (sl.kind === "Konu anlatımı") {
        used.add(`${sl.exam}|${sl.subject}|${sl.topic}`);
        lectured.add(`${sl.exam}|${sl.subject}|${sl.topic}`);
      }
    }
    if (lectured.size) {
      workingTopics = workingTopics.map((t) =>
        lectured.has(`${t.exam}|${t.subject}|${t.topic}`) && t.status !== "Bitti"
          ? { ...t, status: "Bitti", lastStudy: date, total: 30, correct: 24, wrong: 6 }
          : t,
      );
    }
    // Aynı konunun anlatımı ile soru çözümü tek satırda gösterilir (ör. "Canlıların
    // Ortak Özellikleri · konu + test"); listede konu iki kez yazılmaz.
    const merged = mergeTopicSlots(slots);
    return {
      date,
      weekday,
      light: weekday === 0,
      today: date === today,
      startDay: date === pace.start,
      slots: merged.slice(0, WEEK_GRID_LIMIT),
    };
  });
}

export function weeklyBlueprint(
  topics: TopicRow[],
  daily: DailyRow[],
  wrongs: WrongRow[],
  settings: ScheduleSettings,
  today = todayISO(),
) {
  const ranked = rankTopics(topics, daily, wrongs, today).slice(0, 10);
  const reviews = dueReviews(topics, daily, today);
  const weekFrom = addDaysISO(today, -6);
  const week = dailyTotals(daily, weekFrom, today);
  const aggs = topicAggregates(topics);
  const weakest = [...aggs].filter((a) => a.total >= 8 && a.success != null).sort((a, b) => (a.success ?? 1) - (b.success ?? 1))[0];
  const finishedThisWeek = topics.filter((t) => t.status === "Bitti" && t.lastStudy && t.lastStudy >= weekFrom).length;
  const overdue = reviews.filter((r) => r.due < today).length;
  const hours = Math.floor(week.minutes / 60);
  const mins = week.minutes % 60;
  return {
    focus: ranked.slice(0, 5),
    reviews,
    week,
    weakest,
    finishedThisWeek,
    overdue,
    hoursLabel: `${hours} saat ${mins} dakika`,
    weeklyTargetHours: settings.weeklyHours,
    nextWeekExtra: ranked[0] ? `${ranked[0].exam} ${ranked[0].subject} — ${ranked[0].topic}` : null,
  };
}

export function rareTopics() {
  return DISTRIBUTION.filter((r) => frequencyTier(r) === "dusuk");
}
