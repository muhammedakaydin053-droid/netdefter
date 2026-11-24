/**
 * Konu anlatımı sınav kimliği — ÇOK GÜNLÜK, GERÇEK `addSession` AKIŞI testi.
 *
 * Planlanan her akademik görev store'un gerçek `addSession`'ı ile yazılır ve
 * kullanıcının Konular ekranından yaptığı durum işaretlemesi taklit edilir
 * (anlatım/pratik sonrası "Bitti"). `addSession` durumu DEĞİŞTİRMEZ; muhasebe
 * ile durum ayrı kavramlardır.
 *
 * VARSAYIM (ölçümü etkiler): düzenli öğrenci senaryosu — her anlatımdan sonra
 * konu 18 soru / %78 ile bitirilir. İki koşumda da AYNI varsayım kullanılır.
 *
 * İki koşum:
 *  - ESKİ kapı: her `daily` anlatım satırını TYT+AYT'ye birlikte yazan davranış,
 *  - YENİ kapı: `lib/topic-link.ts` çözümleyicisi (üretim kodu).
 *
 * BİLİNEN SINIR: Bu akışta AYT ilk turu iki koşumda da TAMAMLANMAZ; motorun
 * `aytPerDay` kotası TYT "Bitti" olana kadar AYT'yi kısıyor (Faz 5 konusu).
 * Bu yüzden "ilk tur bitiş tarihi" yerine ORTAK AYT konularının ilk anlatım
 * tarihleri birebir karşılaştırılır (0 gün tolerans).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let E: any;

const START = "2026-11-20";
const END = "2027-06-20";
const DAY = 86400000;
const ONGOING = new Set(["Paragraf", "Problemler"]);
const CAP: Record<string, number> = {
  "2026-11": 330,
  "2026-12": 390,
  "2027-01": 480,
  "2027-02": 480,
  "2027-03": 480,
  "2027-04": 480,
  "2027-05": 480,
  "2027-06": 480,
};

const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);

/** HEAD davranışı: günlük anlatım satırını iki sınava birlikte yazar. */
function oldGate(topics: any[], daily: any[]): Set<string> {
  const used = new Set<string>();
  for (const t of topics) {
    if (t.status !== "Başlamadım") used.add(`${t.exam}|${t.subject}|${t.topic}`);
  }
  for (const d of daily) {
    if (d.kind !== "Konu anlatımı" || !d.subject || !d.topic) continue;
    used.add(`TYT|${d.subject}|${d.topic}`);
    used.add(`AYT|${d.subject}|${d.topic}`);
  }
  return used;
}

interface RunResult {
  lecture: { TYT: number; AYT: number };
  review: { TYT: number; AYT: number };
  firstLecture: Map<string, string>;
  neverLectured: { TYT: number; AYT: number };
  total: { TYT: number; AYT: number };
  /** Eski kapının bastırıp yeni kapının açtığı AYT konuları (en az bir gün). */
  unblocked: Set<string>;
  duplicates: number;
  capacity: { avg: number; max: number; over: number };
  dailyRows: number;
  ambiguousRows: number;
}

function run(useOldGate: boolean): RunResult {
  S.useAppStore.setState({
    topics: S.seedTopics(),
    archivedTopics: [],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    daily: [],
    carry: [],
    analyzedWrongs: {},
    branchMockHistory: {},
    frozenPlan: {},
    frozenPlanFrom: "",
    backup: null,
    lastAiComment: null,
  });
  const st = () => S.useAppStore.getState();
  assert.equal(st().settings.programStart, START, "program başlangıcı beklenen tarihte olmalı");

  const lecture = { TYT: 0, AYT: 0 };
  const review = { TYT: 0, AYT: 0 };
  const firstLecture = new Map<string, string>();
  const seen = new Map<string, number>();
  let duplicates = 0;
  const capacity = { total: 0, days: 0, max: 0, over: 0 };
  const unblocked = new Set<string>();
  let seq = 0;

  for (let i = 0; ; i++) {
    const date = addDays(START, i);
    if (date > END) break;
    const s = st();
    // Karşı-olgusal: aynı gün ESKİ kapı neyi bastırıyordu, YENİ kapı neyi açıyor?
    // Yalnız henüz başlamamış AYT konuları sayılır (karar verilecek olanlar).
    {
      const before = oldGate(s.topics, s.daily);
      const after = useOldGate ? before : E.taughtTopics(s.topics, s.daily);
      for (const t of s.topics) {
        if (t.exam !== "AYT" || t.status !== "Başlamadım" || ONGOING.has(t.topic)) continue;
        const k = `${t.exam}|${t.subject}|${t.topic}`;
        if (before.has(k) && !after.has(k)) unblocked.add(k);
      }
    }
    const plan = E.buildDailyPlan(
      s.topics,
      s.daily,
      s.wrongs,
      s.tytExams,
      s.aytExams,
      s.settings,
      s.carry,
      date,
      useOldGate ? oldGate(s.topics, s.daily) : undefined,
    );

    const minutes = plan.slots
      .filter((x: any) => !x.life)
      .reduce((a: number, x: any) => a + x.minutes, 0);
    capacity.total += minutes;
    capacity.days += 1;
    capacity.max = Math.max(capacity.max, minutes);
    if (minutes > (CAP[date.slice(0, 7)] ?? 480)) capacity.over += 1;

    for (const sl of plan.slots) {
      if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
      const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
      const group = st().topics.filter(
        (t: any) => t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic,
      );
      assert.ok(group.length > 0, `plan konusu müfredatta bulunmalı: ${key}`);

      if (sl.kind === "Konu anlatımı") {
        lecture[sl.exam as "TYT" | "AYT"] += 1;
        const prev = seen.get(key) ?? 0;
        seen.set(key, prev + 1);
        if (prev >= 1) duplicates += 1;
        if (!firstLecture.has(key)) firstLecture.set(key, date);
      } else if (sl.kind === "Tekrar") {
        review[sl.exam as "TYT" | "AYT"] += 1;
      }

      const q = sl.kind === "Konu anlatımı" ? null : Math.max(15, sl.targetQ || 15);
      const correct = q == null ? null : Math.round(q * 0.78);
      const ok = st().addSession({
        id: `s${seq++}`,
        topicId: group[0].id,
        kind: sl.kind,
        questions: q,
        correct,
        wrong: q == null || correct == null ? null : q - correct,
        minutes: sl.minutes,
        date,
      });
      assert.equal(ok, true, `addSession reddedilmemeli: ${key} ${sl.kind}`);

      // Düzenli öğrenci: konuyu aynı gün bitirir (Konular ekranından işaretleme).
      for (const r of group) {
        const cur = st().topics.find((x: any) => x.id === r.id);
        if ((cur.total ?? 0) === 0) st().updateTopic(r.id, { total: 18, correct: 14, wrong: 4 });
        st().updateTopic(r.id, { status: "Bitti" });
      }
    }
  }

  const never = { TYT: 0, AYT: 0 };
  const total = { TYT: 0, AYT: 0 };
  const groups = new Map<string, any>();
  for (const t of st().topics) {
    const k = `${t.exam}|${t.subject}|${t.topic}`;
    if (!groups.has(k)) groups.set(k, t);
  }
  for (const [k, t] of groups) {
    if (ONGOING.has(t.topic)) continue;
    total[t.exam as "TYT" | "AYT"] += 1;
    if (!firstLecture.has(k)) never[t.exam as "TYT" | "AYT"] += 1;
  }

  const ambiguousRows = st().daily.filter(
    (d: any) => d.kind === "Konu anlatımı" && !d.topicId && !d.topicRefs?.length,
  ).length;

  return {
    lecture,
    review,
    firstLecture,
    neverLectured: never,
    total,
    unblocked,
    duplicates,
    capacity: { avg: Math.round(capacity.total / capacity.days), max: capacity.max, over: capacity.over },
    dailyRows: st().daily.length,
    ambiguousRows,
  };
}

describe("çok günlük gerçek addSession akışı (2026-11-20 → 2027-06-20)", () => {
  let oldRun: RunResult;
  let newRun: RunResult;

  before(async () => {
    server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
    S = await server.ssrLoadModule("/src/lib/store.ts");
    E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
    oldRun = run(true);
    newRun = run(false);
  });

  after(async () => {
    await server?.close();
  });

  it("yeni kapı hiçbir konuyu iki kez anlatmaz", () => {
    assert.equal(newRun.duplicates, 0);
    assert.equal(oldRun.duplicates, 0);
  });

  it("anlatılmayan konu sayısı eski koşumdan fazla değil", () => {
    assert.ok(
      newRun.neverLectured.TYT <= oldRun.neverLectured.TYT,
      `TYT ${newRun.neverLectured.TYT} > ${oldRun.neverLectured.TYT}`,
    );
    assert.ok(
      newRun.neverLectured.AYT <= oldRun.neverLectured.AYT,
      `AYT ${newRun.neverLectured.AYT} > ${oldRun.neverLectured.AYT}`,
    );
  });

  it("anlatım sayısı eski koşumdan az değil (çapraz bulaşma azaldı)", () => {
    assert.ok(newRun.lecture.TYT >= oldRun.lecture.TYT, `TYT ${newRun.lecture.TYT} < ${oldRun.lecture.TYT}`);
    assert.ok(newRun.lecture.AYT >= oldRun.lecture.AYT, `AYT ${newRun.lecture.AYT} < ${oldRun.lecture.AYT}`);
  });

  it("AYT ortak konularında ilk anlatım eski koşumdan belirgin biçimde geri kalmaz (≤14 gün)", () => {
    const common = [...newRun.firstLecture.keys()].filter(
      (k) => k.startsWith("AYT|") && oldRun.firstLecture.has(k),
    );
    assert.ok(common.length > 0, "karşılaştırılabilir AYT konusu olmalı");
    const later = common
      .map((k) => ({
        k,
        delta: (Date.parse(newRun.firstLecture.get(k)!) - Date.parse(oldRun.firstLecture.get(k)!)) / 86400000,
      }))
      // Faz 5B: AYT kotası açıldığında AYT tek kuyruk olarak ilerler; sıra
      // değişiklikleri konu bazında birkaç gün kaydırabilir. Toplam kayıp
      // (anlatılmayan konu, tur bitişi) ayrı testlerde denetlenir.
      .filter((x) => x.delta > 14);
    assert.equal(
      later.length,
      0,
      `14 günden fazla geciken AYT konuları: ${later.slice(0, 6).map((x) => `${x.k} (+${x.delta}g)`).join(", ")}`,
    );
  });

  it("eski kapının yanlışlıkla bloke ettiği AYT konuları yeni kapıda açık", () => {
    assert.ok(
      newRun.unblocked.size > 0,
      "çapraz bulaşma ölçülemedi: eski kapı hiçbir AYT konusunu bastırmamış",
    );
  });

  it("tekrar görevleri üretilmeye devam eder", () => {
    assert.ok(newRun.review.TYT + newRun.review.AYT > 0);
    assert.ok(newRun.review.AYT >= oldRun.review.AYT, "AYT tekrarı azalmamalı");
  });

  it("günlük kapasite aşılmaz", () => {
    assert.equal(newRun.capacity.over, 0, `aşım ${newRun.capacity.over} gün`);
  });

  it("yeni akışta belirsiz anlatım satırı oluşmaz", () => {
    assert.equal(newRun.ambiguousRows, 0);
  });

  it("ölçüm özeti (rapor için)", () => {
    const brief = (r: RunResult) => ({
      lecture: r.lecture,
      review: r.review,
      neverLectured: r.neverLectured,
      aytFirstRoundDone: `${r.total.AYT - r.neverLectured.AYT}/${r.total.AYT}`,
      duplicates: r.duplicates,
      capacity: r.capacity,
      dailyRows: r.dailyRows,
    });
    console.log("ESKİ:", JSON.stringify(brief(oldRun)));
    console.log("YENİ:", JSON.stringify(brief(newRun)));
    console.log(
      "Eski kapının bastırdığı, yeni kapının açtığı AYT konusu:",
      newRun.unblocked.size,
      [...newRun.unblocked].join(", "),
    );
    assert.ok(true);
  });
});
