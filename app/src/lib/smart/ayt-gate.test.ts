/**
 * Faz 5B — AYT kapı ve kota düzeltmesi.
 *
 * Kararlar:
 *  1) AYT kapısı "anlatıldı" ölçütüyle açılır (ustalık aranmaz).
 *  2) TYT'de anlatılmamış konu ≤ 3 ise AYT kotası açılır.
 *  3) 08.02.2027'de eşik sağlanmasa da AYT kotası emniyetle açılır (1/gün).
 *  4) "Bitti" ama soru kaydı olmayan konu pratik alabilir.
 *  7) İkinci tüketici (AYT bekleme saati) ortak resolver'ı kullanır.
 *
 * Ayrıca 213 günlük pencerede dört öğrenci senaryosu ölçülür.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let E: any;
let R: any;
let MP: any;

const DAY = 86400000;
const ONGOING = new Set(["Paragraf", "Problemler"]);
const CAP: Record<string, number> = { "2026-11": 330, "2026-12": 390 };
const TYT_TARGET = "2027-02-08";
const AYT_TARGET = "2027-04-23";
const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);

const st = () => S.useAppStore.getState();

function reset() {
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
}

/** TYT'de tam olarak `n` konu çifti anlatılmamış kalsın; kapı konuları anlatılmış olsun. */
function withUnstartedTyt(n: number) {
  const topics = S.seedTopics().map((t: any) =>
    t.exam === "TYT" ? { ...t, status: "Çalışıyorum" } : t,
  );
  const groups = new Map<string, any[]>();
  for (const t of topics) {
    if (t.exam !== "TYT" || ONGOING.has(t.topic)) continue;
    const k = `${t.subject}|${t.topic}`;
    groups.set(k, [...(groups.get(k) ?? []), t]);
  }
  // Kapı derslerine dokunma (Mat/Fiz/Kim/Bio); Türkçe/Sosyal'den seç.
  const pool = [...groups.entries()].filter(([k]) => k.startsWith("Türkçe|"));
  for (const [, rows] of pool.slice(0, n)) {
    for (const r of rows) r.status = "Başlamadım";
  }
  return topics;
}

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  R = await server.ssrLoadModule("/src/data/roadmap.ts");
  MP = await server.ssrLoadModule("/src/lib/smart/mock-plan.ts");
});

after(async () => {
  await server?.close();
});

describe("aytRoundGate — tek merkez kural", () => {
  it("eşik üstü ve emniyet öncesi kapalı", () => {
    assert.deepEqual(E.aytRoundGate(4, "2027-02-07"), { open: false, reason: "closed", slots: 0 });
  });
  it("3 konu kala açık (normal kota 2)", () => {
    assert.deepEqual(E.aytRoundGate(3, "2026-12-01"), { open: true, reason: "threshold", slots: 2 });
  });
  it("0 konu kala açık", () => {
    assert.equal(E.aytRoundGate(0, "2026-12-01").open, true);
  });
  it("emniyet tarihinde eşik sağlanmasa da açık (1 slot)", () => {
    assert.deepEqual(E.aytRoundGate(4, "2027-02-08"), { open: true, reason: "safety", slots: 1 });
    assert.deepEqual(E.aytRoundGate(20, "2027-03-01"), { open: true, reason: "safety", slots: 1 });
  });
});

describe("planPace — AYT günlük kotası", () => {
  const pace = (n: number, date: string) => E.planPace(withUnstartedTyt(n), st().settings, date);

  it("emniyet öncesi 4 anlatılmamış konu → AYT kotası 0", () => {
    assert.equal(pace(4, "2027-02-01").aytPerDay, 0);
  });
  it("3 anlatılmamış konu → AYT kotası açık", () => {
    const p = pace(3, "2026-12-01");
    assert.ok(p.aytPerDay >= 1, `aytPerDay=${p.aytPerDay}`);
    assert.ok(p.tytPerDay >= 1, "TYT kotası korunmalı");
  });
  it("emniyet tarihinde 4 konu → AYT 1 slot", () => {
    assert.equal(pace(4, "2027-02-08").aytPerDay, 1);
  });
  it("TYT kotası her durumda korunur", () => {
    for (const d of ["2026-12-01", "2027-02-08"]) {
      const p = pace(4, d);
      assert.ok(p.tytPerDay >= 1, `${d}: TYT kotası ${p.tytPerDay}`);
    }
  });
});

describe("aytUnlocks — beş kapı ayrı çalışır (anlatıldı ölçütü)", () => {
  const lectured = (subject: string, names: string[], status = "Çalışıyorum") =>
    S.seedTopics().map((t: any) =>
      t.exam === "TYT" && t.subject === subject && names.includes(t.topic)
        ? { ...t, status, total: null, correct: null }
        : t,
    );

  it("Matematik kapısı anlatımla açılır, soru yokken de", () => {
    const u = R.aytUnlocks(lectured("Matematik", R.MAT_AYT_GATE));
    assert.equal(u.mat.ready, true);
  });
  it("Fizik kapısı ayrı çalışır (Matematik açıkken kapalı kalabilir)", () => {
    const u = R.aytUnlocks(lectured("Matematik", R.MAT_AYT_GATE));
    assert.equal(u.mat.ready, true);
    assert.equal(u.fiz.ready, false);
  });
  it("Kimya kapısı anlatımla açılır", () => {
    const u = R.aytUnlocks(lectured("Kimya", R.KIM_AYT_GATE));
    assert.equal(u.kim.ready, true);
    assert.equal(u.fiz.ready, false);
  });
  it("Biyoloji kapısı hızlı geçişle açılır (kalıtım/sınıflandırma beklemez)", () => {
    const bioNames = [...new Set(
      S.seedTopics()
        .filter((t: any) => t.exam === "TYT" && t.subject === "Biyoloji")
        .map((t: any) => t.topic)
        .filter((n: string) => !R.BIO_SKIP_FOR_FAST.includes(n)),
    )] as string[];
    const u = R.aytUnlocks(lectured("Biyoloji", bioNames));
    assert.equal(u.bio.fast, true);
    assert.equal(u.bio.ready, true);
  });
  it("Geometri, Matematik kapısını paylaşır", () => {
    const u = R.aytUnlocks(lectured("Matematik", R.MAT_AYT_GATE));
    const geo = S.seedTopics().find((t: any) => t.exam === "AYT" && t.subject === "Geometri");
    assert.ok(geo, "AYT Geometri müfredatta olmalı");
    assert.equal(u.mat.ready, true);
  });
});

describe("ortak TYT/AYT konusu yanlış sınava bağlanmaz", () => {
  it("TYT anlatımı AYT anahtarı üretmez", () => {
    const topics = S.seedTopics();
    const daily = [{
      id: "d1", date: "2026-11-20", subject: "Matematik", topic: "Fonksiyonlar",
      kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
      topicRefs: ["TYT|Matematik|Fonksiyonlar"],
    }];
    const keys = E.taughtTopics(topics, daily);
    assert.ok(keys.has("TYT|Matematik|Fonksiyonlar"));
    assert.equal(keys.has("AYT|Matematik|Fonksiyonlar"), false);
  });
});

describe("Bitti + total=0 konu pratik alabilir", () => {
  it("plan 'Soru çözümü' üretir (kalıcı kilit yok)", () => {
    reset();
    const topics = st().topics.map((t: any) =>
      t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Temel Kavramlar"
        ? { ...t, status: "Bitti", total: null, correct: null, wrong: null }
        : t,
    );
    const plan = E.buildDailyPlan(topics, [], [], [], [], st().settings, [], "2026-11-20");
    const slot = plan.slots.find(
      (s: any) => s.subject === "Matematik" && s.topic === "Temel Kavramlar" && s.kind === "Soru çözümü",
    );
    assert.ok(slot, "Bitti + soru yok konusuna pratik planlanmadı");
  });
});

describe("ikinci tüketici — gerçek AYT anlatımı", () => {
  const lecture = (over: Record<string, unknown>) => ({
    id: "d1", date: "2026-12-01", subject: "Matematik", topic: "Fonksiyonlar",
    kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "", ...over,
  });

  it("AYT anlatımı dersin son anlatım tarihini günceller", () => {
    const m = E.lastLectureBySubject(S.seedTopics(), [lecture({ topicRefs: ["AYT|Matematik|Fonksiyonlar"] })]);
    assert.equal(m.get("Matematik"), "2026-12-01");
  });
  it("ortak konunun TYT anlatımı AYT saatini sıfırlamaz", () => {
    const m = E.lastLectureBySubject(S.seedTopics(), [lecture({ topicRefs: ["TYT|Matematik|Fonksiyonlar"] })]);
    assert.equal(m.get("Matematik"), undefined);
  });
  it("kimliksiz ortak kayıt karantinada olduğu için AYT'ye de sayılır", () => {
    const m = E.lastLectureBySubject(S.seedTopics(), [lecture({})]);
    assert.equal(m.get("Matematik"), "2026-12-01");
  });
  it("en yeni tarih kazanır", () => {
    const m = E.lastLectureBySubject(S.seedTopics(), [
      lecture({ id: "a", date: "2026-12-01", topicRefs: ["AYT|Matematik|Fonksiyonlar"] }),
      lecture({ id: "b", date: "2027-01-05", topicRefs: ["AYT|Matematik|Kümeler"] }),
    ]);
    assert.equal(m.get("Matematik"), "2027-01-05");
  });
});

describe("deneme planı kapı paneliyle aynı semantiği kullanır", () => {
  it("anlatılmış (sorusuz) TYT fizik kapıyı açar; branş denemesi engellenmez", () => {
    const topics = S.seedTopics().map((t: any) =>
      t.exam === "TYT" && t.subject === "Fizik" && R.FIZ_AYT_GATE.includes(t.topic)
        ? { ...t, status: "Çalışıyorum", total: null, correct: null }
        : t,
    );
    assert.equal(R.aytUnlocks(topics).fiz.ready, true);
    const d = MP.branchMockDecision(topics, "AYT", "Fizik");
    assert.ok(d, "karar dönmeli");
    assert.doesNotMatch(d.reason, /kapısı henüz kapalı/);
  });
  it("anlatılmamış kapı branş denemesini engeller", () => {
    // AYT Fizik kapsamı yeterli olmalı ki karar kapı kontrolüne ulaşsın.
    const aytFiz = S.seedTopics().filter((t: any) => t.exam === "AYT" && t.subject === "Fizik");
    const cover = new Set(aytFiz.slice(0, Math.ceil(aytFiz.length * 0.6)).map((t: any) => t.topic));
    const topics = S.seedTopics().map((t: any) =>
      t.exam === "AYT" && t.subject === "Fizik" && cover.has(t.topic)
        ? { ...t, status: "Bitti", total: 20, correct: 16, wrong: 4 }
        : t,
    );
    const d = MP.branchMockDecision(topics, "AYT", "Fizik");
    assert.match(d.reason, /kapısı henüz kapalı/);
  });
});

// ---------------------------------------------------------------- simülasyon

interface Scenario {
  success: number;
  delay?: number;
  bittiNoPractice?: boolean;
  stuckTyt?: number;
}
interface RunResult {
  lecture: { TYT: number; AYT: number };
  review: { TYT: number; AYT: number };
  never: { TYT: number; AYT: number };
  end: { TYT: string; AYT: string };
  duplicates: number;
  capacity: { avg: number; max: number; over: number };
  subjects: Record<string, { first: string; last: string }>;
}

function simulate(sc: Scenario): RunResult {
  reset();
  const groupOf = (sl: any) => st().topics.filter(
    (t: any) => t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic,
  );
  let seq = 0;
  const lecture = { TYT: 0, AYT: 0 };
  const review = { TYT: 0, AYT: 0 };
  const first = new Map<string, string>();
  const seen = new Map<string, number>();
  const noPractice = new Set<string>();
  let duplicates = 0;
  const cap = { total: 0, days: 0, max: 0, over: 0 };

  const tytGroups: string[] = [];
  {
    const s = new Set<string>();
    for (const t of st().topics) {
      if (t.exam !== "TYT" || ONGOING.has(t.topic)) continue;
      const k = `${t.subject}|${t.topic}`;
      if (!s.has(k)) { s.add(k); tytGroups.push(k); }
    }
  }
  const stuck = new Set(tytGroups.slice(0, sc.stuckTyt ?? 0));

  for (let i = 0; ; i++) {
    const date = addDays("2026-11-20", i);
    if (date > "2027-06-20") break;
    const s = st();
    const plan = E.buildDailyPlan(
      s.topics, s.daily, s.wrongs, s.tytExams, s.aytExams, s.settings, s.carry, date,
    );
    const minutes = plan.slots.filter((x: any) => !x.life).reduce((a: number, x: any) => a + x.minutes, 0);
    cap.total += minutes; cap.days += 1; cap.max = Math.max(cap.max, minutes);
    if (minutes > (CAP[date.slice(0, 7)] ?? 480)) cap.over += 1;

    for (const sl of plan.slots) {
      if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
      const group = groupOf(sl);
      if (!group.length) continue;
      const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
      const ex: "TYT" | "AYT" = sl.exam;

      if (ex === "TYT" && stuck.has(`${sl.subject}|${sl.topic}`)) continue;

      if (sl.kind === "Konu anlatımı") {
        lecture[ex] += 1;
        const prev = seen.get(key) ?? 0;
        seen.set(key, prev + 1);
        if (prev) duplicates += 1;
        if (!first.has(key)) first.set(key, date);
      } else if (sl.kind === "Tekrar") {
        review[ex] += 1;
      }

      // Bazı konuları "Bitti" işaretleyip hiç soru girmeyen öğrenci.
      if (sl.kind === "Konu anlatımı" && sc.bittiNoPractice && lecture[ex] % 6 === 0) {
        noPractice.add(key);
        for (const r of group) st().updateTopic(r.id, { status: "Bitti" });
        continue;
      }
      if (noPractice.has(key)) continue;

      // Pratiği geciktiren öğrenci: anlatımdan N gün önce pratik yapılmaz.
      if (sl.kind !== "Konu anlatımı" && sc.delay) {
        const fd = first.get(key);
        if (fd && (Date.parse(date) - Date.parse(fd)) / DAY < sc.delay) continue;
      }

      const q = sl.kind === "Konu anlatımı" ? null : Math.max(15, sl.targetQ || 15);
      const c = q == null ? null : Math.round(q * sc.success);
      st().addSession({
        id: `s${seq++}`, topicId: group[0].id, kind: sl.kind,
        questions: q, correct: c, wrong: q == null || c == null ? null : q - c,
        minutes: sl.minutes, date,
      });
      const mastered = q != null && c != null && q >= 15 && c / q >= 0.7;
      for (const r of group) {
        const cur = st().topics.find((x: any) => x.id === r.id);
        if (sl.kind === "Konu anlatımı") {
          if (cur.status === "Başlamadım") st().updateTopic(r.id, { status: "Çalışıyorum" });
        } else if (mastered) {
          st().updateTopic(r.id, { status: "Bitti" });
        }
      }
    }
  }

  const groups = new Map<string, any>();
  for (const t of st().topics) {
    const k = `${t.exam}|${t.subject}|${t.topic}`;
    if (!groups.has(k)) groups.set(k, t);
  }
  const never = { TYT: 0, AYT: 0 };
  const end = { TYT: "", AYT: "" };
  for (const [k, t] of groups) {
    if (ONGOING.has(t.topic)) continue;
    const ex: "TYT" | "AYT" = t.exam;
    const d = first.get(k);
    if (!d) never[ex] += 1;
    else if (!end[ex] || d > end[ex]) end[ex] = d;
  }
  const subjects: Record<string, { first: string; last: string }> = {};
  for (const [k, d] of first) {
    if (!k.startsWith("AYT|")) continue;
    const subject = k.split("|")[1];
    const cur = subjects[subject] ?? { first: d, last: d };
    if (d < cur.first) cur.first = d;
    if (d > cur.last) cur.last = d;
    subjects[subject] = cur;
  }
  return {
    lecture, review, never, end, duplicates,
    capacity: { avg: Math.round(cap.total / cap.days), max: cap.max, over: cap.over },
    subjects,
  };
}

function report(name: string, r: RunResult) {
  console.log(
    `${name}: anlatım ${r.lecture.TYT}/${r.lecture.AYT} | tekrar ${r.review.TYT}/${r.review.AYT} | ` +
    `hiç ${r.never.TYT}/${r.never.AYT} | bitiş T ${r.end.TYT || "-"} A ${r.end.AYT || "-"} | ` +
    `mükerrer ${r.duplicates} | kapasite ${r.capacity.avg}/${r.capacity.max}/aşım ${r.capacity.over}`,
  );
  console.log(
    "   AYT dersleri: " +
    Object.entries(r.subjects).map(([k, v]) => `${k} ${v.first}→${v.last}`).join(", "),
  );
}

describe("213 gün — öğrenci senaryoları", () => {
  it("S1 düzenli öğrenci: iki hedef de tutar", () => {
    const r = simulate({ success: 0.78 });
    report("S1", r);
    assert.equal(r.never.AYT, 0, "AYT'de anlatılmayan konu kaldı");
    assert.ok(r.end.AYT <= AYT_TARGET, `AYT ilk tur ${r.end.AYT} > ${AYT_TARGET}`);
    assert.ok(r.end.TYT <= TYT_TARGET, `TYT ilk tur ${r.end.TYT} > ${TYT_TARGET}`);
    assert.equal(r.duplicates, 0);
    assert.equal(r.capacity.over, 0);
  });

  it("S2 pratiği 5 gün geciktiren öğrenci hedefleri tutar (Faz 5C)", () => {
    // Faz 5B'de bu senaryo AYT 05.04'te bitiyordu (sert sıra ustalık istiyordu).
    // Faz 5C: sıra BAŞLAMA ister → pratik gecikmesi zinciri durdurmaz.
    const r = simulate({ success: 0.78, delay: 5 });
    report("S2", r);
    assert.equal(r.capacity.over, 0);
    assert.equal(r.duplicates, 0);
    assert.equal(r.never.AYT, 0, "AYT'de anlatılmayan konu kaldı");
    assert.ok(r.end.AYT <= AYT_TARGET, `AYT ilk tur ${r.end.AYT} > ${AYT_TARGET}`);
    assert.ok(r.end.TYT <= TYT_TARGET, `TYT ilk tur ${r.end.TYT} > ${TYT_TARGET}`);
  });

  it("S3 Bitti işaretleyip soru girmeyen öğrenci zinciri kilitlemez (Faz 5C)", () => {
    // Faz 5B'de AYT'nin 10 konusu hiç açılmıyordu (ders zinciri kilitleniyordu).
    const r = simulate({ success: 0.78, bittiNoPractice: true });
    report("S3", r);
    assert.equal(r.capacity.over, 0);
    assert.equal(r.duplicates, 0);
    assert.equal(r.never.AYT, 0, "AYT'de anlatılmayan konu kaldı");
    assert.ok(r.end.AYT <= AYT_TARGET, `AYT ilk tur ${r.end.AYT} > ${AYT_TARGET}`);
    assert.ok(r.end.TYT <= TYT_TARGET, `TYT ilk tur ${r.end.TYT} > ${TYT_TARGET}`);
  });

  it("S4 TYT'de 4 konu takılı: emniyet tarihi AYT'yi kurtarır", () => {
    const r = simulate({ success: 0.78, stuckTyt: 4 });
    report("S4", r);
    assert.equal(r.never.AYT, 0, "AYT'de anlatılmayan konu kaldı");
    assert.ok(r.end.AYT <= AYT_TARGET, `AYT ilk tur ${r.end.AYT} > ${AYT_TARGET}`);
    assert.ok(r.never.TYT >= 4, "takılı TYT konuları gerçekten takılı olmalı");
    assert.equal(r.duplicates, 0);
    assert.equal(r.capacity.over, 0);
  });
});
