/**
 * Program motoru regresyon testleri.
 *
 * Buradaki asıl amaç, "motor programı üretir ama konuları hiç açmaz" sınıfı
 * hataları yakalamak. Daha önce üç ayrı sebeple program 9. günde duruyordu:
 *   1. 3 tekrar + paragraf + problem = 265 dk, 240 dk bütçeyi aşıyordu,
 *   2. yeni konu görevi listenin sonuna eklenip saat dilimi bulamıyordu,
 *   3. planPace kapasiteyi pazar/deneme/sabit görevleri saymadan hesaplıyordu.
 *
 * Bu testler `vite` ile yüklenir çünkü motor `@/` takma adı ve JSON importu
 * kullanır; `node --test` bunları doğrudan çözemez.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let E: any, S: any, B: any, curriculum: any[], isOngoing: any, RM: any, TARGETS: any, SEQ: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  S = (await server.ssrLoadModule("/src/lib/smart/types.ts")).DEFAULT_SETTINGS;
  curriculum = (await server.ssrLoadModule("/src/data/curriculum.json")).default;
  SEQ = await server.ssrLoadModule("/src/data/sequence.ts");
  isOngoing = SEQ.isOngoingTopic;
  RM = await server.ssrLoadModule("/src/data/roadmap.ts");
  B = await server.ssrLoadModule("/src/lib/smart/budget.ts");
  // Sınav tarihleri merkezi kaynaktan okunur; test dosyasında ikinci kez sabitlenmez.
  TARGETS = (await server.ssrLoadModule("/src/data/targets.ts")).TARGETS;
});

after(async () => {
  await server?.close();
});

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

/** İki ISO tarih arasındaki tam gün sayısı (b - a). */
const daysBetweenISO = (a: string, b: string) =>
  Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / 86400000);

function seed() {
  return curriculum.map((t) => ({
    id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`,
    ...t,
    status: "Başlamadım",
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "",
    reviewDate: "",
    source: "",
    note: "",
  }));
}

/** Müfredattaki benzersiz konu anahtarları (exam|subject|topic). */
const topicKeys = () => [...new Set(curriculum.map((t) => `${t.exam}|${t.subject}|${t.topic}`))];

/** Günlük pratik konuları hariç, motorun açması gereken konu sayısı. */
const expectedLeftTopics = () =>
  topicKeys().filter((k) => {
    const [exam, subject, topic] = k.split("|");
    return !isOngoing(exam, subject, topic);
  }).length;

/** Aynı beklenti, yalnızca TYT için. */
const expectedTytLeft = () =>
  topicKeys()
    .filter((k) => k.startsWith("TYT|"))
    .filter((k) => {
      const [, subject, topic] = k.split("|");
      return !isOngoing("TYT", subject, topic);
    }).length;

/** Programı gün gün işletir; "Konu anlatımı" görevlerini tamamlanmış sayar. */
function runProgram(days = 250) {
  let topics = seed();
  const taught = new Map<string, string>();
  const empty = new Set<string>();
  for (let i = 0; i < days; i++) {
    const date = addDays(S.programStart, i);
    const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, empty);
    for (const sl of slots) {
      if (sl.kind === "Deneme" || sl.topic === "Yanlış analizi") continue;
      if (sl.kind === "Konu anlatımı") {
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (!taught.has(key)) taught.set(key, date);
        topics = topics.map((t) =>
          t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status !== "Bitti"
            ? { ...t, status: "Bitti", lastStudy: date, total: 30, correct: 24, wrong: 6 }
            : t,
        );
      } else {
        topics = topics.map((t) =>
          t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic
            ? { ...t, lastStudy: date, total: t.total ?? 30, correct: t.correct ?? 24, wrong: t.wrong ?? 6 }
            : t,
        );
      }
    }
  }
  return { taught, topics };
}

describe("planPace kapasite", () => {
  it("müfredattaki tüm konuları program penceresine sığdırır", () => {
    const pace = E.planPace(seed(), S, S.programStart);
    // Beklenti müfredattan türetilir: günlük pratik konuları (Paragraf/
    // Problemler) yeni konu sayılmaz. Sabit sayı yok; müfredat büyüyünce test
    // kendiliğinden uyum sağlar.
    const expected = expectedLeftTopics();
    assert.equal(pace.leftTopics, expected, "kalan konu sayısı müfredatla uyuşmuyor");
    assert.ok(pace.fits, `program sığmıyor: kapasite ${pace.capacity} < ${expected}`);
  });

  it("günlük pratik konularını yeni konu saymaz", () => {
    const pace = E.planPace(seed(), S, S.programStart);
    // TYT sayacında da Paragraf/Problemler olmamalı, yoksa AYT hiç açılmaz.
    const expected = expectedTytLeft();
    assert.equal(pace.tytLeft, expected, "TYT kalan konu sayısı müfredatla uyuşmuyor");
    // Dışlama gerçekten oldu mu? Olmasaydı sayı TYT'nin tüm konularına eşit olurdu.
    const tytTotal = new Set(
      curriculum.filter((t) => t.exam === "TYT").map((t) => `${t.subject}|${t.topic}`),
    ).size;
    assert.ok(expected < tytTotal, "TYT sayacı günlük pratik konularını dışlamıyor");
  });

  it("TYT tur 1 hedefine yetişecek tempoyu hesaplar", () => {
    const pace = E.planPace(seed(), S, S.programStart);
    assert.ok(pace.tytPerDay >= 1, `tytPerDay ${pace.tytPerDay}`);
    assert.ok(pace.tytPerDay <= pace.perDay);
    // TYT önce gelir; AYT ancak TYT hedefte kalıyorsa slot alır.
    assert.ok(pace.tytPerDay + pace.aytPerDay <= pace.perDay);
  });

  it("pazar ve deneme günlerini kapasiteden düşer", () => {
    const pace = E.planPace(seed(), S, S.programStart);
    // Öğretim penceresi takvim günlerinden (studyDays) küçük olmalı: pazar ve
    // cumartesi denemeleri düşülür.
    assert.ok(
      pace.teachingDays < pace.studyDays,
      `öğretim günü (${pace.teachingDays}) takvim gününden (${pace.studyDays}) az olmalı`,
    );
    // 63 günlük fark mevcut `planPace` hesabında çıkarılan öğretim dışı
    // günlerden (pazar + deneme günleri) gelir; sabit olduğu ölçüldü
    // (25.11: 178−115, 26.11: 177−114). Mutlak eşik yerine göreli eşik,
    // program başlangıcı kaydığında kırılmaz.
    assert.ok(
      pace.teachingDays >= pace.studyDays - 63,
      `öğretim günü çok az: ${pace.teachingDays}/${pace.studyDays}`,
    );
  });

  it("günde en az 1 yeni konu planlar", () => {
    const pace = E.planPace(seed(), S, S.programStart);
    assert.ok(pace.perDay >= 1, `perDay ${pace.perDay}`);
  });
});

describe("program gerçekten ilerliyor", () => {
  it("ilk 30 günün her hafta içi gününde en az bir yeni konu açar", () => {
    let topics = seed();
    const empty = new Set<string>();
    const emptyWeekdays: string[] = [];
    for (let i = 0; i < 30; i++) {
      const date = addDays(S.programStart, i);
      const wd = new Date(date + "T12:00:00").getDay();
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, empty);
      const hasMock = slots.some((s: { kind: string }) => s.kind === "Deneme");
      const news = slots.filter((s: { kind: string }) => s.kind === "Konu anlatımı");
      // Pazar hafif gün, cumartesi deneme günü; ikisinde yeni konu beklenmez.
      if (wd !== 0 && !hasMock && news.length === 0) emptyWeekdays.push(date);
      for (const sl of news) {
        topics = topics.map((t) =>
          t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status !== "Bitti"
            ? { ...t, status: "Bitti", lastStudy: date, total: 30, correct: 24, wrong: 6 }
            : t,
        );
      }
    }
    assert.deepEqual(emptyWeekdays, [], `yeni konu açılmayan günler: ${emptyWeekdays.join(", ")}`);
  });

  it("program boyunca konuların tamamına yakınını açar", () => {
    const { taught } = runProgram();
    // Paragraf ve Problemler zaten günlük soru çözümü olarak yapılıyor,
    // "Konu anlatımı" olarak hiç açılmaz. Dışlama, adı elle yazmak yerine
    // motorun kendi kuralından (isOngoingTopic) alınır.
    const expected = topicKeys().filter((k) => {
      const [exam, subject, topic] = k.split("|");
      return !isOngoing(exam, subject, topic);
    });
    const missing = expected.filter((k) => !taught.has(k));
    assert.deepEqual(missing, [], `hiç açılmayan konular: ${missing.join(", ")}`);
  });

  it("AYT'yi TYT bitmeden başlatır (kapı mantığı)", () => {
    const { taught } = runProgram();
    const firstAyt = [...taught.entries()].filter(([k]) => k.startsWith("AYT|")).map(([, d]) => d).sort()[0];
    assert.ok(firstAyt, "AYT hiç başlamamış");
    assert.ok(firstAyt < S.examDate, `AYT çok geç başlıyor: ${firstAyt}`);
    // Kapı mantığı gereği AYT, TYT'nin son konusundan önce başlamalı.
    const lastTyt = [...taught.entries()].filter(([k]) => k.startsWith("TYT|")).map(([, d]) => d).sort().at(-1)!;
    assert.ok(firstAyt <= lastTyt, "AYT, TYT bittikten sonra başlıyor");
  });

  it("son konuyu sınavdan önce bitirir", () => {
    const { taught } = runProgram();
    const last = [...taught.values()].sort().at(-1)!;
    assert.ok(last < S.examDate, `son konu sınavdan sonra: ${last}`);
  });
});

describe("sınav günü koruması (Faz 10.57-H.1)", () => {
  let EXAM: any;
  before(async () => {
    EXAM = (await server.ssrLoadModule("/src/lib/smart/types.ts")).EXAM_TARGETS;
  });

  const ACADEMIC_KINDS = new Set(["Konu anlatımı", "Soru çözümü", "Tekrar", "Yanlış analizi"]);
  const plan = (examDate: string, date: string) =>
    E.buildDailyPlan(seed(), [], [], [], [], { ...S, examDate }, [], date);
  /** Akademik çalışma sayılan slotlar (yaşam blokları hariç). */
  const academic = (p: any) => (p.slots ?? []).filter((s: any) => !s.life && ACADEMIC_KINDS.has(s.kind));
  /** H.1 ÖNCESİ mantık: sınav gününü yalnız `settings.examDate` üzerinden tanırdı. */
  const legacyIsExamDay = (today: string, examDate: string) =>
    today === examDate || (examDate === TARGETS.tytExam && today === TARGETS.aytExam);

  const assertAcademicFree = (p: any, label: string) => {
    assert.deepEqual(academic(p), [], `${label}: akademik görev üretildi`);
    assert.equal((p.slots ?? []).length, 0, `${label}: slot üretildi`);
    assert.deepEqual(p.analyzedWrongIds ?? [], [], `${label}: yanlış analizi üretildi`);
    assert.equal(p.branchMockSubject ?? null, null, `${label}: branş denemesi üretildi`);
    // Akademik olmayan alanlar KORUNMALI: yaşam blokları silinmez.
    assert.ok((p.life ?? []).length > 0, `${label}: yaşam blokları kayboldu`);
    for (const b of p.life ?? []) {
      assert.equal(b.life, true, `${label}: yaşam bloğu işareti kayboldu`);
      assert.equal(b.targetQ, 0, `${label}: yaşam bloğunda soru hedefi var`);
    }
  };

  it("1) varsayılan examDate: TYT günü (19.06) akademik görev üretmez", () => {
    assertAcademicFree(plan(S.examDate, EXAM.tyt), "19.06 varsayılan");
  });

  it("2) varsayılan examDate: AYT günü (20.06) akademik görev üretmez", () => {
    assertAcademicFree(plan(S.examDate, EXAM.ayt), "20.06 varsayılan");
  });

  it("3) examDate = 20.06 iken 19.06 akademik görev üretmez", () => {
    // Kontrol: eski mantık bu günü sınav saymıyordu (yani eskiden ders yazılıyordu).
    assert.equal(legacyIsExamDay(EXAM.tyt, EXAM.ayt), false);
    assertAcademicFree(plan(EXAM.ayt, EXAM.tyt), "19.06 examDate=20.06");
  });

  it("4) examDate = 20.06 iken 20.06 akademik görev üretmez", () => {
    assert.equal(legacyIsExamDay(EXAM.ayt, EXAM.ayt), true);
    assertAcademicFree(plan(EXAM.ayt, EXAM.ayt), "20.06 examDate=20.06");
  });

  it("5) examDate = 2027-07-01 iken iki sınav günü de akademik görev üretmez", () => {
    const shifted = "2027-07-01";
    assert.equal(legacyIsExamDay(EXAM.tyt, shifted), false);
    assert.equal(legacyIsExamDay(EXAM.ayt, shifted), false);
    assertAcademicFree(plan(shifted, EXAM.tyt), "19.06 examDate=07-01");
    assertAcademicFree(plan(shifted, EXAM.ayt), "20.06 examDate=07-01");
  });

  it("6) TYT'den bir gün önce (18.06) normal planlama korunur", () => {
    const p = plan(S.examDate, "2027-06-18");
    assert.ok(academic(p).length > 0, "18.06: akademik görev yok (boşluk nedeni sınav kuralı değil)");
  });

  it("7) AYT'den bir gün sonra (21.06) normal planlama korunur", () => {
    const p = plan(S.examDate, "2027-06-21");
    assert.ok(academic(p).length > 0, "21.06: akademik görev yok");
  });

  it("8) sınav günleri sabit hedeflerden gelir, examDate'ten bağımsızdır", () => {
    assert.equal(EXAM.tyt, "2027-06-19");
    assert.equal(EXAM.ayt, "2027-06-20");
    // Aynı gün farklı examDate değerlerinde aynı (akademik-boş) sonucu verir.
    for (const d of ["2027-06-19", "2027-06-20"]) {
      for (const ed of [S.examDate, "2027-06-20", "2027-07-01"]) {
        assert.equal(academic(plan(ed, d)).length, 0, `${d} / examDate=${ed}`);
      }
    }
  });
});

describe("zayıf konu önceliği", () => {
  it("yanlış birikmiş bir konuyu hiç başlanmamış konuların gerisine atmaz", () => {
    // Regresyon: yalnızca `weakness` payı varken, 12 yanlış birikmiş "kritik"
    // bir konu sıralamada 25. sıraya düşüyordu; hiç başlanmamış konular
    // `notStarted` + `coreBoost` alıp üstte kalıyordu. Yani en çok tekrar
    // gereken konu, programın sonuna öteleniyordu.
    const topics = seed().map((t) =>
      t.topic === "Üslü Sayılar"
        ? { ...t, status: "Bitti", total: 20, correct: 8, wrong: 12, lastStudy: "2026-11-09" }
        : t,
    );
    const ranked = E.rankTopics(topics, [], [], "2026-11-10");
    const idx = ranked.findIndex((r: any) => r.exam === "TYT" && r.topic === "Üslü Sayılar");
    assert.ok(idx >= 0, "konu sıralamada yok");
    assert.ok(idx < 20, `zayıf konu çok geride: ${idx}. sıra`);
    assert.equal(ranked[idx].health, "kritik");
  });

  it("zayıf konuya 'kritik' ve 'yanlış birikmiş' gerekçesi yazar", () => {
    const topics = seed().map((t) =>
      t.topic === "Üslü Sayılar"
        ? { ...t, status: "Bitti", total: 20, correct: 8, wrong: 12, lastStudy: "2026-11-09" }
        : t,
    );
    const ranked = E.rankTopics(topics, [], [], "2026-11-10");
    const row = ranked.find((r: any) => r.exam === "TYT" && r.topic === "Üslü Sayılar");
    assert.ok(row.reasons.some((s: string) => s.includes("kritik")), row.reasons.join(", "));
    assert.ok(row.reasons.some((s: string) => s.includes("12 yanlış")), row.reasons.join(", "));
  });
});

describe("tamamlanmış konu ve pratik döngüsü", () => {
  /** Bir konuyu "Çalışıyorum" yapıp günlük planı üretir. */
  function withStarted(topicName: string, status = "Çalışıyorum", correct = 5) {
    return seed().map((t) =>
      t.topic === topicName && t.exam === "TYT"
        ? { ...t, status, total: 10, correct, wrong: 10 - correct, lastStudy: "2026-11-09" }
        : t,
    );
  }

  it("başlanmış konu eksik kapatma/tekrar görevi alır (kalıcı dışlanmaz)", () => {
    // Regresyon: `avoid` kümesi, geçmişte anlatımı verilen her konuyu kalıcı
    // olarak dışlıyordu; konu ne soru çözümü ne tekrar alıyor, hiç "Bitti"
    // olamıyor ve AYT kapıları hiç açılmıyordu.
    // Tür, eksik kapatma rotasyonuna göre değişebilir; ölçüt "görev almaması"
    // değil, konunun plana hiç girmemesiydi.
    const recoveryKinds = ["Soru çözümü", "Tekrar", "Konu anlatımı", "Yanlış analizi"];
    const topics = withStarted("Kimya Bilimi");
    let got = false;
    for (let i = 0; i < 10 && !got; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      got = slots.some((s: any) => s.topic === "Kimya Bilimi" && recoveryKinds.includes(s.kind));
    }
    assert.ok(got, "başlanmış konu 10 günde hiç pratik/tekrar almadı");
  });

  it("tamamlanmış (Bitti) konuya yeni soru çözümü görevi yazmaz", () => {
    // Regresyon: Bitti konular her gün "Soru çözümü" görevi alıp yeni konuların
    // slotlarını tüketiyordu.
    const topics = withStarted("Kimya Bilimi", "Bitti");
    const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], S.programStart, new Set());
    const practice = slots.find(
      (s: any) => s.topic === "Kimya Bilimi" && s.kind === "Soru çözümü",
    );
    assert.equal(practice, undefined, "Bitti konuya soru çözümü verildi");
  });
});

describe("kapasite eğrisi (330/390/480)", () => {
  it("artan kapasite günlük yeni konu sayısını artırır", () => {
    const cap = (d: string) => (d < "2026-12-01" ? 330 : d < "2027-01-01" ? 390 : 480);
    const nov = E.planPace(seed(), { ...S, studyMinutes: cap("2026-11-17") }, "2026-11-17");
    const jan = E.planPace(seed(), { ...S, studyMinutes: cap("2027-01-10") }, "2027-01-10");
    assert.ok(jan.perDay >= nov.perDay, `Ocak perDay ${jan.perDay} < Kasım ${nov.perDay}`);
    assert.ok(jan.capacity > nov.capacity, "Ocak kapasitesi Kasım'dan büyük olmalı");
  });

  it("480 dakika 450'den daha fazla slot üretmez (doygunluk)", () => {
    // budget.ts formülü: (dk − 100) / 65. 450 ve 480 aynı slotu verir.
    const b = E.planPace(seed(), { ...S, studyMinutes: 450 }, "2027-01-10");
    const c = E.planPace(seed(), { ...S, studyMinutes: 480 }, "2027-01-10");
    assert.equal(b.perDay, c.perDay);
  });
});

describe("AYT ders dengesi (uçtan uca)", () => {
  /** Motoru gün gün ilerletip her dersin ilk anlatım tarihini döndürür. */
  function simulate(days: number) {
    let topics = seed();
    const first: Record<string, string> = {};
    const gate: Record<string, string> = {};
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      const u = RM.aytUnlocks(topics);
      for (const k of ["mat", "fiz", "kim", "bio"] as const) if (u[k].ready) gate[k] ??= date;
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (sl.kind === "Konu anlatımı") {
          if (sl.exam === "AYT") first[key] ??= date;
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else if (sl.kind === "Soru çözümü" || sl.kind === "Tekrar") {
          // Tekrar da soru çözümüdür: öğrenilme şartını besler.
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    return { first, topics, gate };
  }

  it("AYT'nin tüm dersleri kendi kapısı açıldıktan sonra en geç 45 gün içinde başlar", () => {
    // Regresyon: öncelik skoru yüksek Matematik diğer derslerin önüne geçiyor,
    // ya da ilk başlayan ders (Kimya) AYT bütçesini tüketip Fizik/Geometri'yi
    // aylarca bekletiyordu. Kapılar bağımsız açıldığı için derslerin ilk
    // başlangıçları doğal olarak yayılır; ölçüt, her dersin KENDİ kapısı
    // açıldıktan sonra makul sürede başlamasıdır.
    const { first, gate } = simulate(230);
    const subjects = ["Matematik", "Geometri", "Fizik", "Kimya", "Biyoloji"];
    const gateKey: Record<string, "mat" | "fiz" | "kim" | "bio"> = {
      Matematik: "mat",
      Geometri: "mat",
      Fizik: "fiz",
      Kimya: "kim",
      Biyoloji: "bio",
    };
    for (const s of subjects) {
      const dates = Object.entries(first)
        .filter(([k]) => k.startsWith(`AYT|${s}|`))
        .map(([, d]) => d);
      assert.ok(dates.length > 0, `AYT ${s} hiç başlamadı`);
      const start = dates.sort()[0];
      const g = gate[gateKey[s]];
      assert.ok(g, `AYT ${s} kapısı hiç açılmadı`);
      // Faz 5B: AYT kotası bilerek TYT ilk turunu bekler. Etkin açılış, kapı
      // tarihi ile zaman emniyeti tarihinin (08.02.2027) geç olanıdır.
      const effective = g > E.AYT_GATE_SAFETY_DATE ? g : E.AYT_GATE_SAFETY_DATE;
      assert.ok(
        daysBetweenISO(effective, start) <= 45,
        `AYT ${s} etkin açılıştan (${effective}) 45 günden fazla sonra başladı: ${start}`,
      );
    }
  });
});

describe("TYT ders kapsama garantisi", () => {
  /** Motoru gün gün ilerletip her konunun ilk anlatım tarihini döndürür. */
  function firstStarts(days: number) {
    let topics = seed();
    const first: Record<string, string> = {};
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          first[`${sl.exam}|${sl.subject}|${sl.topic}`] ??= date;
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    return first;
  }

  it("10 TYT dersi de programın ilk iki haftasında başlar", () => {
    // Regresyon: tek sıralı round-robin yüzünden Coğrafya 16 Aralık'a (6 hafta)
    // kayıyordu. Kapsama garantisi ile her ders ilk haftalarda başlamalı.
    const first = firstStarts(30);
    const subjects = [...new Set(curriculum.filter((t: any) => t.exam === "TYT").map((t: any) => t.subject))];
    const limit = addDays(S.programStart, 14);
    for (const s of subjects) {
      const starts = Object.entries(first)
        .filter(([k]) => k.startsWith(`TYT|${s}|`))
        .map(([, d]) => d)
        .sort();
      assert.ok(starts.length > 0, `TYT ${s} hiç başlamadı`);
      assert.ok(starts[0] <= limit, `TYT ${s} ilk iki haftada başlamadı: ${starts[0]}`);
    }
  });

  it("Kimya Bilimi ilk hafta içinde başlar (Ocak'a sarkmaz)", () => {
    const first = firstStarts(30);
    const start = first["TYT|Kimya|Kimya Bilimi"];
    assert.ok(start, "Kimya Bilimi hiç başlamadı");
    assert.ok(start <= addDays(S.programStart, 7), `Kimya Bilimi çok geç: ${start}`);
  });
});

/**
 * Konu çalışma sürekliliği.
 *
 * Regresyon: anlatımı verilen konunun pratiği öncelik kuyruğunda gerilere
 * düşüyordu; Kimyanın Temel Kanunları 25.11.2026'da anlatılıp 18.01.2027'de
 * bitiyordu (54 gün). Aşağıdaki testler konu bazında ilk ve son çalışma
 * tarihleri arasındaki aralığın gereksiz yere uzamadığını doğrular.
 */
describe("konu sürekliliği", () => {
  /** Motoru gün gün işletip konu bazında ilk/son çalışma ve bitiş tarihini toplar. */
  function simulate(days: number) {
    let topics = seed();
    const first: Record<string, string> = {};
    const lastWork: Record<string, string> = {};
    const finished: Record<string, string> = {};
    const lectures: Record<string, string> = {};
    const practices: Record<string, string> = {};
    let reviewCount = 0;
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        first[key] ??= date;
        lastWork[key] = date;
        if (sl.kind === "Konu anlatımı") {
          lectures[key] = date;
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          if (sl.kind === "Tekrar") reviewCount += 1;
          if (sl.kind === "Soru çözümü") practices[key] = date;
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            const next = total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status;
            if (next === "Bitti" && t.status !== "Bitti") finished[key] = date;
            return { ...t, total, correct, lastStudy: date, status: next };
          });
        }
      }
    }
    return { first, lastWork, finished, lectures, practices, reviewCount, topics };
  }

  it("hiçbir konunun anlatım-bitiş aralığı 15 günü aşmaz", () => {
    // Regresyon: Kimyanın Temel Kanunları 54 gün, Mol 54 gün, Coğrafya konuları
    // 50+ gün açık kalıyordu. Kesintisiz akışta bu aralık kısa olmalı.
    const { finished, first } = simulate(230);
    const bad = Object.entries(finished)
      .map(([k, d]) => ({ k, days: daysBetweenISO(first[k], d) }))
      .filter((x) => x.days > 15)
      .sort((a, b) => b.days - a.days);
    assert.equal(
      bad.length,
      0,
      `15 günü aşan konular: ${bad.slice(0, 5).map((x) => `${x.k} (${x.days}g)`).join(", ")}`,
    );
  });

  it("anlatılan konunun pratiği en geç ertesi çalışma günü yapılır", () => {
    // Regresyon: pratik görevleri listede en sonda olduğu için bütçe/slot
    // dolunca düşüyor ve haftalarca erteleniyordu.
    const { lectures, practices } = simulate(120);
    const late = Object.entries(lectures)
      .filter(([k]) => practices[k])
      .map(([k, d]) => ({ k, gap: daysBetweenISO(d, practices[k]) }))
      .filter((x) => x.gap > 3)
      .sort((a, b) => b.gap - a.gap);
    assert.equal(
      late.length,
      0,
      `pratiği 3 günden fazla geciken konular: ${late.slice(0, 5).map((x) => `${x.k} (${x.gap}g)`).join(", ")}`,
    );
  });

  it("kısa konular anlatımla aynı gün tamamlanır", () => {
    // Kullanıcı kuralı: anlatım + soru çözümü kapasiteye sığıyorsa aynı gün biter.
    const { lectures, practices } = simulate(120);
    const sameDay = Object.entries(lectures).filter(([k, d]) => practices[k] === d);
    assert.ok(
      sameDay.length >= 40,
      `aynı gün tamamlanan konu sayısı çok az: ${sameDay.length}`,
    );
  });

  /** Sıra ihlali: ders içinde KENDİNDEN ÖNCEKİ bir konu hâlâ "Başlamadım". */
  const orderViolation = (sl: any, topics: any[]): boolean => {
    const list: string[] = SEQ.orderOf(sl.exam, sl.subject);
    const idx = list.indexOf(sl.topic);
    if (idx <= 0) return false;
    const before = new Set(list.slice(0, idx));
    return topics.some(
      (t) =>
        t.exam === sl.exam &&
        t.subject === sl.subject &&
        before.has(t.topic) &&
        t.status === "Başlamadım" &&
        !isOngoing(t.exam, t.subject, t.topic),
    );
  };

  it("aynı derste önceki konu BAŞLAMADAN yeni konuya geçilmez (Faz 5C)", () => {
    // Kullanıcı kuralı 4: SRS tekrarları hariç, ders içi sıra korunur.
    // Faz 5C: sıra kapısı ustalık değil BAŞLAMA ister; pratiği geciken konu
    // sonrakini kilitlemez ama hiç başlamamış konu atlanmaz.
    let topics = seed();
    const violations: string[] = [];
    for (let i = 0; i < 230; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (sl.kind !== "Konu anlatımı") continue;
        if (orderViolation(sl, topics)) violations.push(`${date} ${sl.subject}/${sl.topic}`);
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    assert.equal(
      violations.length,
      0,
      `sıra ihlali: ${violations.slice(0, 5).join(", ")}`,
    );
  });

  it("SRS tekrarları yapılmaya devam eder", () => {
    // Süreklilik düzeltmesi tekrarları dışlamamalı.
    const { reviewCount } = simulate(230);
    assert.ok(reviewCount >= 30, `tekrar görevi sayısı çok az: ${reviewCount}`);
  });
});

describe("TYT/AYT bitiş tarihleri", () => {
  it("TYT ve AYT ilk turu hedef tarihlere sığar", () => {
    let topics = seed();
    const finished: Record<string, string> = {};
    for (let i = 0; i < 230; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            const next = total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status;
            if (next === "Bitti" && t.status !== "Bitti") finished[key] = date;
            return { ...t, total, correct, lastStudy: date, status: next };
          });
        }
      }
    }
    const lastOf = (prefix: string) =>
      Object.entries(finished)
        .filter(([k]) => k.startsWith(prefix))
        .map(([, d]) => d)
        .sort()
        .at(-1)!;
    const tytEnd = lastOf("TYT|");
    const aytEnd = lastOf("AYT|");
    assert.ok(tytEnd <= "2027-02-18", `TYT ilk tur çok geç: ${tytEnd}`);
    assert.ok(aytEnd <= "2027-04-23", `AYT ilk tur çok geç: ${aytEnd}`);
  });
});

/**
 * TYT ders sürekliliği ve boşluk denetimi.
 *
 * Regresyon: dersler öncelik puanına göre yarıştığı için düşük puanlı dersler
 * (Coğrafya, Felsefe, Din Kültürü) ve uzun konulu dersler (Matematik, Tarih)
 * haftalarca yeni konu almıyordu. Ölçüm: Coğrafya/Felsefe 45 gün, Matematik
 * 57 gün, Biyoloji 24 gün boşluk. Aşağıdaki testler ilerlemeye göre döndürülmüş
 * dönüşümlü dağıtımın bu boşlukları 14 günün altına indirdiğini doğrular.
 */
describe("TYT ders sürekliliği", () => {
  function simulate(days: number) {
    let topics = seed();
    const lect: Record<string, string[]> = {};
    const dailyMinutes: Record<string, number> = {};
    const orderViolations: string[] = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      dailyMinutes[date] = slots.reduce((a: number, s: any) => a + s.minutes, 0);
      for (const sl of slots) {
        if (sl.kind !== "Konu anlatımı") continue;
        const list: string[] = SEQ.orderOf(sl.exam, sl.subject);
        const idx = list.indexOf(sl.topic);
        const before = new Set(idx > 0 ? list.slice(0, idx) : []);
        const skipped = topics.some(
          (t: any) =>
            t.exam === sl.exam &&
            t.subject === sl.subject &&
            before.has(t.topic) &&
            t.status === "Başlamadım" &&
            !isOngoing(t.exam, t.subject, t.topic),
        );
        if (skipped) orderViolations.push(`${date} ${sl.subject}/${sl.topic}`);
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          (lect[`${sl.exam}|${sl.subject}`] ??= []).push(date);
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    return { lect, dailyMinutes, orderViolations, topics };
  }

  it("hiçbir TYT dersinde yeni konu başlangıçları arası boşluk 14 günü aşmaz", () => {
    // Tüm TYT dersleri (Kimya dahil, ona özel istisna yok).
    const { lect } = simulate(230);
    const bad: string[] = [];
    for (const key of Object.keys(lect).filter((k) => k.startsWith("TYT|"))) {
      const arr = lect[key].slice().sort();
      for (let i = 1; i < arr.length; i++) {
        const gap = daysBetweenISO(arr[i - 1], arr[i]);
        if (gap > 14) bad.push(`${key}: ${arr[i - 1]}->${arr[i]} (${gap}g)`);
      }
    }
    assert.equal(bad.length, 0, `14 günü aşan boşluklar: ${bad.join(", ")}`);
  });

  it("her TYT dersi program boyunca düzenli yeni konu alır (aç kalmaz)", () => {
    // Regresyon: bazı dersler ikinci yarıda hiç yeni konu almıyordu.
    const { lect } = simulate(230);
    const subjects = [...new Set(curriculum.filter((t: any) => t.exam === "TYT").map((t: any) => t.subject))];
    for (const s of subjects) {
      const arr = lect[`TYT|${s}`] ?? [];
      assert.ok(arr.length >= 5, `TYT ${s} çok az yeni konu aldı: ${arr.length}`);
    }
  });

  it("günlük toplam süre kapasiteyi aşmaz", () => {
    const { dailyMinutes } = simulate(230);
    const bad = Object.entries(dailyMinutes).filter(([d, m]) => m > B.dailyCapacity(d));
    assert.equal(bad.length, 0, `kapasite aşımı: ${bad.slice(0, 3).map(([d, m]) => `${d} (${m})`).join(", ")}`);
  });

  it("aynı derste önceki konu BAŞLAMADAN yeni konuya geçilmez (kural 4, Faz 5C)", () => {
    const { orderViolations } = simulate(230);
    assert.equal(orderViolations.length, 0, `sıra ihlali: ${orderViolations.slice(0, 5).join(", ")}`);
  });

  it("uzun konular kapasiteye göre bölünür, kısa konular aynı gün biter", () => {
    // 3+ alt konulu bir konu aynı gün zorla bitirilmemeli; kısa konular ise
    // anlatım + pratik aynı gün tamamlanmalı.
    let topics = seed();
    const lectDay: Record<string, string> = {};
    const firstPractice: Record<string, string> = {};
    for (let i = 0; i < 120; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (sl.kind === "Konu anlatımı") {
          lectDay[key] ??= date;
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          firstPractice[key] ??= date;
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    // Kısa konu (<=2 alt konu) örnekleri aynı gün tamamlanmalı.
    const shortTopics = new Set(
      curriculum
        .filter((t: any) => t.exam === "TYT")
        .map((t: any) => `${t.exam}|${t.subject}|${t.topic}`)
        .filter((k: string) => {
          const [e, s, tp] = k.split("|");
          const rows = curriculum.filter((t: any) => t.exam === e && t.subject === s && t.topic === tp);
          return rows.length <= 2;
        }),
    );
    const shortDone = [...shortTopics].filter((k) => lectDay[k] && firstPractice[k] === lectDay[k]);
    assert.ok(shortDone.length >= 30, `aynı gün tamamlanan kısa konu çok az: ${shortDone.length}`);
    // Uzun konu (>=3 alt konu) pratiği en geç 3 gün içinde başlamalı (bölme).
    const longTopics = new Set(
      curriculum
        .filter((t: any) => t.exam === "TYT")
        .map((t: any) => `${t.exam}|${t.subject}|${t.topic}`)
        .filter((k: string) => {
          const [e, s, tp] = k.split("|");
          const rows = curriculum.filter((t: any) => t.exam === e && t.subject === s && t.topic === tp);
          return rows.length >= 3;
        }),
    );
    const late = [...longTopics]
      .filter((k) => lectDay[k] && firstPractice[k])
      .filter((k) => daysBetweenISO(lectDay[k], firstPractice[k]) > 3);
    assert.equal(late.length, 0, `uzun konu pratiği geciken: ${late.slice(0, 5).join(", ")}`);
  });

  it("SRS tekrarları yeni konu ilerlemesini bloke etmez", () => {
    // Tekrarlar sürerken de her hafta yeni konu açılmalı.
    let topics = seed();
    const lectByWeek: Record<string, number> = {};
    for (let i = 0; i < 120; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (sl.kind === "Konu anlatımı") {
          const week = String(Math.floor(i / 7));
          lectByWeek[week] = (lectByWeek[week] ?? 0) + 1;
        }
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    // İlk 16 haftanın her birinde en az 2 yeni konu açılmalı.
    const perWeek = Array.from({ length: 13 }, (_, w) => lectByWeek[String(w)] ?? 0);
    assert.ok(Math.min(...perWeek) >= 2, `bir haftada yeni konu neredeyse hiç açılmadı: ${Math.min(...perWeek)}`);
  });
});

/**
 * Başarı senaryosu simülasyonu. `acc(exam, subject)` sabit başarı oranı döner.
 * "Bitti" yalnızca 15 soru + %70 sağlanınca atanır (uygulamadaki gerçek kural).
 */
function simulateAcc(acc: (exam: string, subject: string) => number, days: number) {
  let topics = seed();
  const taughtBySubject = new Map<string, Set<string>>();
  const recoveryKinds = new Map<string, Set<string>>();
  let emptyDays = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(S.programStart, i);
    const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
    const academic = slots.filter(
      (s: any) => s.exam && s.kind !== "Deneme" && s.kind !== "Yanlış analizi",
    );
    if (academic.length === 0) emptyDays += 1;
    for (const sl of slots) {
      if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
      if (sl.kind === "Konu anlatımı") {
        const sk = `${sl.exam}|${sl.subject}`;
        const set = taughtBySubject.get(sk) ?? new Set<string>();
        set.add(sl.topic);
        taughtBySubject.set(sk, set);
      }
      if (/Eksik kapatma turu/.test(sl.reason || "")) {
        const tk = `${sl.exam}|${sl.subject}|${sl.topic}`;
        const set = recoveryKinds.get(tk) ?? new Set<string>();
        set.add(sl.kind);
        recoveryKinds.set(tk, set);
      }
      const a = acc(sl.exam, sl.subject);
      if (sl.kind === "Konu anlatımı") {
        topics = topics.map((t) =>
          t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
            ? { ...t, status: "Çalışıyorum", lastStudy: date }
            : t,
        );
      } else {
        topics = topics.map((t) => {
          if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
          if (t.status === "Başlamadım") return t;
          const q = Math.max(15, sl.targetQ || 15);
          const total = (t.total ?? 0) + q;
          const correct = (t.correct ?? 0) + Math.round(q * a);
          const mastered = total >= 15 && correct / total >= 0.7;
          return { ...t, total, correct, lastStudy: date, status: mastered ? "Bitti" : t.status };
        });
      }
    }
  }
  const mastered = topics.filter(
    (t) =>
      t.status === "Bitti" && (t.total ?? 0) >= 15 && (t.correct ?? 0) / (t.total ?? 1) >= 0.7,
  ).length;
  return { topics, taughtBySubject, recoveryKinds, emptyDays, mastered };
}

describe("öğrenme kapısı ve eksik kapatma", () => {
  it("%50 başarıda zincir ilerler, ustalık korunur, eksik kapatma sürer (Faz 5C)", () => {
    // Faz 5C: sıra kapısı BAŞLAMA ister. %50'de konu ustalaşmaz ama ders
    // zinciri kilitlenmez; ustalık eşiği (Bitti + ≥15 + ≥%70) aynen korunur.
    const r = simulateAcc(() => 0.5, 60);
    assert.equal(r.mastered, 0, "başarı sağlanmadan konu Bitti sayılmamalı");
    assert.equal(r.emptyDays, 0, `plan boş gün içeriyor (kilitlenme): ${r.emptyDays}`);
    assert.ok(r.recoveryKinds.size > 0, "öğrenilmemiş konu için eksik kapatma görevi üretilmedi");
    const maxTaught = Math.max(...[...r.taughtBySubject.values()].map((x) => x.size));
    assert.ok(maxTaught >= 2, "zincir kilitli: hiçbir derste ikinci konu açılmadı");
  });

  it("eksik kapatma aynı görevi tekrarlamaz, tür değiştirir", () => {
    // Kullanıcı kuralı 6: aynı başarısız pratik görevi sürekli tekrarlanmaz.
    const r = simulateAcc(() => 0.5, 60);
    const varieties = [...r.recoveryKinds.values()].map((s) => s.size);
    assert.ok(varieties.length > 0, "hiç eksik kapatma görevi yok");
    assert.ok(
      Math.max(...varieties) >= 2,
      `eksik kapatma hep aynı türde kaldı: ${JSON.stringify([...r.recoveryKinds].slice(0, 3))}`,
    );
  });

  it("%78 başarıda program ilerler ve konular öğrenilir", () => {
    const r = simulateAcc(() => 0.78, 150);
    assert.ok(r.mastered > 200, `öğrenilen konu sayısı düşük: ${r.mastered}`);
    assert.equal(r.emptyDays, 0, "plan boş gün içeriyor");
  });
});

/**
 * Tek konuya odaklanan simülasyon. `accAt(gün indeksi)` o günün başarı oranını
 * verir. Takılı konunun tür çeşitliliği, karanlık günleri ve sonraki konuya
 * geçişi gözlenir.
 */
function simulateOne(accAt: (i: number) => number, days: number, maxGrade = 12) {
  let topics = seed();
  const kinds = new Set<string>();
  let darkDays = 0;
  let progressedOn: number | null = null;
  let sameKindRun = 0;
  let maxSameKindRun = 0;
  let lastKind = "";
  const nextTopic = "Sayı Basamakları";
  for (let i = 0; i < days; i++) {
    const date = addDays(S.programStart, i);
    const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
    const mine = slots.filter(
      (s: any) => s.exam === "TYT" && s.subject === "Matematik" && s.topic === "Temel Kavramlar",
    );
    const already = topics.some(
      (t: any) =>
        t.exam === "TYT" && t.subject === "Matematik" && t.topic === nextTopic && t.status !== "Başlamadım",
    );
    if (mine.length === 0 && !already && i <= maxGrade) darkDays += 1;
    // Kurtarma türü çeşitliliği TÜM konulardan toplanır: tek bir konu 30 günde
    // en fazla 2 kurtarma türü alıp "Bitti" olabiliyor, bu da rotasyonun 4 türünü
    // gözlemeyi imkânsız kılıyordu. Yalnızca kurtarma turu slotları sayılır.
    for (const s of slots) {
      if (s.exam && /Eksik kapatma turu/.test(s.reason || "")) kinds.add(s.kind);
    }
    for (const s of mine) {
      // Aynı görev türü üst üste kaç gün tekrar etti?
      const sig = `${s.kind}|${s.targetQ ?? ""}`;
      if (sig === lastKind) sameKindRun += 1;
      else {
        lastKind = sig;
        sameKindRun = 1;
      }
      maxSameKindRun = Math.max(maxSameKindRun, sameKindRun);
    }
    if (
      progressedOn === null &&
      topics.some(
        (t: any) =>
          t.exam === "TYT" && t.subject === "Matematik" && t.topic === nextTopic && t.status !== "Başlamadım",
      )
    ) {
      progressedOn = i;
    }
    const acc = accAt(i);
    for (const sl of slots) {
      if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
      if (sl.kind === "Konu anlatımı") {
        topics = topics.map((t: any) =>
          t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
            ? { ...t, status: "Çalışıyorum", lastStudy: date }
            : t,
        );
      } else {
        topics = topics.map((t: any) => {
          if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
          if (t.status === "Başlamadım") return t;
          const q = Math.max(15, sl.targetQ || 15);
          const total = (t.total ?? 0) + q;
          const correct = (t.correct ?? 0) + Math.round(q * acc);
          const mastered = total >= 15 && correct / total >= 0.7;
          return { ...t, total, correct, lastStudy: date, status: mastered ? "Bitti" : t.status };
        });
      }
    }
  }
  const tk = topics.find(
    (t: any) => t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Temel Kavramlar",
  );
  return { kinds, darkDays, progressedOn, tk, maxSameKindRun };
}

describe("bayat takılı konu — kurtarma önceliği (Faz 10.57-H.3-C.4)", () => {
  const STUCK = { exam: "TYT", subject: "Matematik", topic: "Temel Kavramlar" };
  const isRecovery = (s: any) => /Eksik kapatma/.test(s.reason || "");

  /** Takılı konu: 36 soru / 25 doğru = %69,4 (ustalık eşiğinin hemen altı). */
  function stuckOnly(lastStudy: string) {
    return seed().map((t: any) =>
      t.exam === STUCK.exam && t.subject === STUCK.subject && t.topic === STUCK.topic
        ? { ...t, status: "Çalışıyorum", total: 36, correct: 25, wrong: 11, lastStudy }
        : t,
    );
  }

  /** Deneme kadansı için TYT'nin ~%60'ı öğrenilmiş olmalı; takılı konu korunur. */
  function progressed(lastStudy: string) {
    const tyt = curriculum.filter((t: any) => t.exam === "TYT");
    const doneKeys = new Set(
      tyt.slice(0, Math.round(tyt.length * 0.6)).map((t: any) => `${t.exam}|${t.subject}|${t.topic}`),
    );
    return seed().map((t: any) => {
      if (t.exam !== "TYT") return t;
      const key = `${t.exam}|${t.subject}|${t.topic}`;
      if (key === `${STUCK.exam}|${STUCK.subject}|${STUCK.topic}`) {
        return { ...t, status: "Çalışıyorum", total: 36, correct: 25, wrong: 11, lastStudy };
      }
      return doneKeys.has(key) ? { ...t, status: "Bitti", total: 30, correct: 24, wrong: 6 } : t;
    });
  }

  const planOf = (topics: any[], date: string) => {
    const slots = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set()).slots;
    return {
      slots,
      newLectures: slots.filter((s: any) => s.kind === "Konu anlatımı" && !isRecovery(s)),
      recovery: slots.filter(isRecovery),
      mocks: slots.filter((s: any) => s.kind === "Deneme"),
      minutes: slots.reduce((a: number, s: any) => a + (s.minutes ?? 0), 0),
    };
  };

  it("ilk 8 gün %60, sonra %75: konu 40 gün içinde ustalaşır", () => {
    const r = simulateOne((i) => (i < 8 ? 0.6 : 0.75), 40);
    assert.equal(r.tk.status, "Bitti", `konu Bitti olmadı: ${r.tk.status}`);
    assert.ok((r.tk.total ?? 0) >= 15, `15 soru koşulu sağlanmadı: ${r.tk.total}`);
    assert.ok((r.tk.correct ?? 0) / (r.tk.total ?? 1) >= 0.7, "öğrenilme yüzdesi %70 altında");
  });

  it("10+ gün bayatlıkta bir yeni konu slotu kurtarmaya devredilir", () => {
    const date = "2026-12-15";
    const pace = E.planPace(stuckOnly(addDays(date, -10)), S, date);
    const fresh = planOf(stuckOnly(addDays(date, -9)), date);
    const stale = planOf(stuckOnly(addDays(date, -10)), date);
    assert.equal(fresh.newLectures.length, pace.perDay, "9 gün bayatlıkta kota azaltılmamalı");
    assert.equal(fresh.recovery.length, 0, "9 gün bayatlıkta kurtarma devreye girmemeli");
    assert.equal(stale.newLectures.length, pace.perDay - 1, "10 gün bayatlıkta kota 1 azalmalı");
    assert.equal(stale.recovery.length, 1, "bayat konu için kurtarma görevi üretilmeli");
    assert.equal(
      `${stale.recovery[0].subject}|${stale.recovery[0].topic}`,
      `${STUCK.subject}|${STUCK.topic}`,
    );
  });

  it("kurtarma yerleşir; görev sayısı ve toplam dakika artmaz", () => {
    const date = "2026-12-15";
    const fresh = planOf(stuckOnly(addDays(date, -9)), date);
    const stale = planOf(stuckOnly(addDays(date, -10)), date);
    const placed = stale.slots.find(
      (s: any) =>
        s.exam === STUCK.exam &&
        s.subject === STUCK.subject &&
        s.topic === STUCK.topic &&
        isRecovery(s),
    );
    assert.ok(placed, "kurtarma görevi yerleştirilmeli (üretilip düşmemeli)");
    assert.equal(stale.slots.length, fresh.slots.length, "görev sayısı artmamalı");
    assert.equal(stale.minutes, fresh.minutes, "toplam dakika artmamalı");
  });

  it("tam deneme gününde yeni konu kotası 0 kalır (bayat kurtarma varken de)", () => {
    const date = "2026-12-19";
    const stale = planOf(progressed(addDays(date, -12)), date);
    assert.ok(stale.mocks.some((m: any) => m.minutes === 165), "tam deneme kurulmalı");
    assert.equal(stale.newLectures.length, 0, "tam deneme günü yeni konu açılmamalı");
  });

  it("kısa (branş) deneme gününde kota en fazla 1 (mevcut davranış)", () => {
    const date = "2026-12-26";
    const stale = planOf(progressed(addDays(date, -12)), date);
    const fresh = planOf(progressed(addDays(date, -3)), date);
    assert.ok(stale.mocks.some((m: any) => m.minutes === 40), "kısa deneme kurulmalı");
    assert.ok(
      stale.newLectures.length <= 1,
      `kısa deneme günü en fazla 1 yeni konu: ${stale.newLectures.length}`,
    );
    assert.equal(
      stale.newLectures.length,
      fresh.newLectures.length,
      "bayatlık kısa deneme kotasını değiştirmemeli",
    );
  });
});

describe("eksik kapatma öğrenmeyi gerçekten sağlıyor mu", () => {
  it("takılı konu rotasyonda kalır, tamamen terk edilmez (Faz 5C)", () => {
    // Regresyon (eski): başarısız konu SRS "Tekrar"ına kilitlenip 14 gün üst
    // üste görevsiz kalıyordu. Faz 5C'de ders zinciri ilerlediği için takılı
    // konu diğer derslerle ROTASYONA girer: ilk 13 günde her gün değil, ama
    // düzenli olarak işlenir. Eşik bu yeni dağılıma göre ölçüldü.
    const r = simulateOne(() => 0.6, 30);
    assert.ok(r.darkDays <= 12, `takılı konu ${r.darkDays} gün görevsiz kaldı`);
  });

  it("eksik kapatma türleri döner, aynı görev üst üste tekrarlanmaz", () => {
    // Kullanıcı kuralı 6: aynı başarısız görev her gün tekrarlanmamalı.
    // Regresyon: takılı konuya 12 gün üst üste aynı "Tekrar (25 soru)" yazılıyordu.
    const r = simulateOne(() => 0.6, 30);
    assert.ok(
      r.kinds.size >= 3,
      `eksik kapatma tür çeşitliliği düşük: ${JSON.stringify([...r.kinds])}`,
    );
    assert.ok(
      r.maxSameKindRun <= 2,
      `aynı görev ${r.maxSameKindRun} gün üst üste tekrarlandı`,
    );
  });

  it("%60'tan %75'e yükselen öğrenci aynı derste yeniden ilerler", () => {
    // Senaryo 1: ilk 8 gün %60 (takıl), sonra %75 (toparlan) → konu Bitti olmalı
    // ve TYT Matematik'te sıradaki konu açılmalı.
    const r = simulateOne((i) => (i < 8 ? 0.6 : 0.75), 40);
    assert.equal(r.tk.status, "Bitti", `konu Bitti olmadı: ${r.tk.status}`);
    assert.ok((r.tk.total ?? 0) >= 15, "15 soru koşulu sağlanmadı");
    assert.ok(
      (r.tk.correct ?? 0) / (r.tk.total ?? 1) >= 0.7,
      "öğrenilme yüzdesi %70 altında",
    );
    assert.ok(r.progressedOn !== null, "aynı derste sıradaki konu hiç açılmadı");
    assert.ok(r.darkDays <= 12, `takılı konu ${r.darkDays} gün görevsiz kaldı`);
  });

  it("ders bazlı kilit: başarısız ders diğer dersleri durdurmaz", () => {
    // Senaryo 2: Matematik %60'ta takılırken diğer dersler %78 ile ilerlemeli.
    let topics = seed();
    const failedSubjectProgress: number[] = [];
    let othersStarted = 0;
    for (let i = 0; i < 60; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const acc = sl.subject === "Matematik" ? 0.6 : 0.78;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t: any) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t: any) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * acc);
            const mastered = total >= 15 && correct / total >= 0.7;
            return { ...t, total, correct, lastStudy: date, status: mastered ? "Bitti" : t.status };
          });
        }
      }
      failedSubjectProgress.push(
        topics.filter(
          (t: any) => t.exam === "TYT" && t.subject === "Matematik" && t.status !== "Başlamadım",
        ).length,
      );
    }
    othersStarted = topics.filter(
      (t: any) => t.subject !== "Matematik" && t.status !== "Başlamadım",
    ).length;
    // Faz 5C: başarısız derste zincir KİLİTLENMEZ (en az 2 konu açılır) ama
    // konular ustalaşmadığı için "Bitti" olmaz (aşağıdaki mastered kontrolü).
    assert.ok(
      failedSubjectProgress.at(-1)! >= 2,
      `Matematik zinciri kilitlendi: ${failedSubjectProgress.at(-1)} konu açıldı`,
    );
    // Diğer dersler normal ilerlemeli (kilit global değil).
    assert.ok(othersStarted >= 20, `diğer dersler ilerlemedi: ${othersStarted} konu başladı`);
  });

  it("eksik kapatma görevleri günlük kapasiteyi aşmaz", () => {
    // Kural: üretilen görev süreleri o günün kapasitesini geçmemeli.
    let topics = seed();
    let over = 0;
    for (let i = 0; i < 60; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      const total = slots.reduce((a: number, s: any) => a + s.minutes, 0);
      const cap = B.dailyCapacity(date, S.studyMinutes);
      if (total > cap) over += 1;
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t: any) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t: any) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total2 = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.6);
            return { ...t, total: total2, correct, lastStudy: date };
          });
        }
      }
    }
    assert.equal(over, 0, `kapasite aşılan gün sayısı: ${over}`);
  });
});

/**
 * GERÇEK UYGULAMA ÇAĞRI BİÇİMİ (Mod B) regresyonu.
 *
 * Yukarıdaki testlerin neredeyse tamamı `buildDailyPlan(..., new Set())` diye
 * çağırıyor; yani `avoid` kümesini boş veriyor. Uygulama ise 9. argümanı
 * VERMEZ (`program.tsx:31`, `smart-panels.tsx:17`) ve motor kendi geçmiş
 * kümesini kurar. Bu fark yüzünden aşağıdaki hata yıllarca görünmedi:
 *
 * `avoidEarlierThisWeek`, geçmiş günleri BUGÜNKÜ konu durumuyla yeniden
 * oynatıyordu. Bugün başlamış konular geçmişte "başlamamış" görünmediğinden
 * replay o günün sıradaki HİÇ işlenmemiş konularını seçiyor ve `avoid`a
 * atıyordu. Böylece her gün bir sonraki konu kalıcı bloke ediliyor, 14.11.2026
 * sonrası yeni konu üretimi sıfıra iniyor ve AYT kapıları hiç açılmıyordu
 * (kullanıcı raporu: "program 14 Kasım'dan sonra donuyor"). Ek olarak maliyet
 * O(gün²) olduğundan tek çağrı saniyeler sürüyordu.
 *
 * Bu blok uygulama çağrı biçimini birebir kullanır.
 */
describe("gerçek uygulama çağrı biçimi (Mod B)", () => {
  /** Motoru uygulamanın çağırdığı gibi (avoidExternal vermeden) işletir. */
  function runApp(days: number) {
    let topics = seed();
    const lectDays: Record<string, string[]> = {};
    let maxMs = 0;
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const t0 = Date.now();
      // 9. argüman YOK — uygulamanın çağrısı.
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date);
      maxMs = Math.max(maxMs, Date.now() - t0);
      for (const sl of slots) {
        if (sl.kind === "Konu anlatımı") {
          (lectDays[date] ??= []).push(`${sl.exam}|${sl.subject}|${sl.topic}`);
        }
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    return { lectDays, maxMs, topics };
  }

  it("ilk 30 günde yeni konu anlatımı durmaz (donma yok)", () => {
    // Hatanın en yalın görünümü: 14.11.2026'dan sonra anlatım sayısı 0'a iniyordu.
    const { lectDays } = runApp(30);
    const daysWithLect = Object.keys(lectDays).filter((d) => lectDays[d].length > 0);
    const firstHalf = daysWithLect.filter((d) => daysBetweenISO(S.programStart, d) < 15).length;
    const secondHalf = daysWithLect.filter((d) => daysBetweenISO(S.programStart, d) >= 15).length;
    assert.ok(secondHalf > 0, "ilk 15 günden sonra hiç yeni konu açılmadı (Mod B donması)");
    assert.ok(
      secondHalf >= firstHalf * 0.6,
      `ikinci yarıda anlatım çöktü: ilk ${firstHalf}, sonra ${secondHalf}`,
    );
  });

  it("AYT kapıları açılır (AYT hiç başlamama hatası yok)", () => {
    // Kapılar açılmazsa AYT hiç başlamaz; rapor §12'nin ana bulgusu buydu.
    const { topics } = runApp(120);
    const u = RM.aytUnlocks(topics);
    const anyOpen = u.mat.ready || u.fiz.ready || u.kim.ready || u.bio.ready;
    assert.ok(anyOpen, "120 günde hiçbir AYT kapısı açılmadı");
    const aytStarted = topics.some((t: any) => t.exam === "AYT" && t.status !== "Başlamadım");
    assert.ok(aytStarted, "AYT hiç başlamadı");
  });

  it("tek çağrı hızlıdır (O(gün²) replay yok)", () => {
    // Eski replay her çağrıda geçmişi yeniden planlıyordu: 120. günde tek çağrı
    // ~3,3 sn sürüyordu. Basit doğrusal okuma < 1 sn olmalı.
    const { maxMs } = runApp(60);
    assert.ok(maxMs < 1000, `tek çağrı çok yavaş: ${maxMs} ms (replay geri gelmiş olabilir)`);
  });
});

describe("deneme günü yerleşimi", () => {
  /**
   * Deneme günlerini, türlerini ve sürelerini toplar.
   * `full`: o gün TAM deneme var mı (≥150 dk). Branş (40) ve mini (25) hariç.
   */
  function mockDays(days: number, withExams = false) {
    let topics = seed();
    // AYT denemesi net ≥ 70 ve kapı açıklığı ister. Gerçek kullanıcıda TYT
    // denemesi kaydı vardır; onu modellemek için yüksek netli kayıtlar eklenir.
    const tytExams: any[] = withExams
      ? [1, 2, 3].map((k) => ({
          id: "t" + k,
          date: addDays(S.programStart, 30 * k),
          name: "TYT",
          turD: 40, turY: 5, matD: 40, matY: 5, sosD: 20, sosY: 2, fenD: 20, fenY: 2,
          note: "",
        }))
      : [];
    const aytExams: any[] = [];
    const out: { date: string; minutes: number[]; topics: string[]; full: boolean }[] = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], tytExams, aytExams, S, [], date, new Set());
      const mocks = slots.filter((s: any) => s.kind === "Deneme");
      if (mocks.length)
        out.push({
          date,
          minutes: mocks.map((m: any) => m.minutes),
          topics: mocks.map((m: any) => m.topic),
          full: mocks.some((m: any) => m.minutes >= 150),
        });
      // Tam deneme çözülünce sonucu KAYDET: aksi hâlde deneme hep "gecikmiş"
      // kalır ve denge kurulamaz (gerçek kullanıcı da sonucu girer).
      for (const m of mocks) {
        if (m.minutes < 150) continue;
        if (m.exam === "TYT") {
          tytExams.push({
            id: "t" + date, date, name: "TYT",
            turD: 35, turY: 5, matD: 30, matY: 5, sosD: 15, sosY: 2, fenD: 15, fenY: 2, note: "",
          });
        } else {
          aytExams.push({
            id: "a" + date, date, name: "AYT",
            matD: 25, matY: 5, fizD: 10, fizY: 2, kimD: 8, kimY: 2, bioD: 8, bioY: 2, note: "",
          });
        }
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    return out;
  }

  it("tam deneme kırpılmaz ve süresi türüne göre doğrudur", () => {
    // Regresyon: deneme ilk küçük serbest pencereye sığdırılıp 165 dk -> 50 dk'ya
    // kırpılıyordu (ölçüm: 2026-12-12/19/26). Tam deneme bitişik blok olmalı.
    // Ayrıca süreler türe göre ayrıdır: TYT 165, AYT 180; branş 40, mini 25.
    const days = mockDays(140, true);
    const fulls = days.filter((d) => d.full);
    assert.ok(fulls.length > 0, "hiç tam deneme günü yok");
    for (const d of fulls) {
      for (const m of d.minutes) {
        if (m < 150) continue; // branş/mini ayrı kapsamda
        assert.ok(m >= 165 && m <= 180, `${d.date} tam denemesi yanlış süre: ${m} dk (165–180 olmalı)`);
      }
    }
    // Tür ayrımı: TYT (165) ve AYT (180) tam denemeleri AYRI sürelerle görülmeli.
    const allMins = fulls.flatMap((d) => d.minutes).filter((m) => m >= 150);
    assert.ok(allMins.includes(165), "hiç TYT tam denemesi (165 dk) yok");
    assert.ok(allMins.includes(180), "hiç AYT tam denemesi (180 dk) yok");
    // Branş/mini denemeler kısa olmalı; tam süre ALMAMALI.
    for (const d of days) {
      for (const m of d.minutes) {
        if (m >= 150) continue;
        assert.ok(m === 40 || m === 25, `${d.date} kısa deneme süresi beklenmedik: ${m} dk (branş 40 / mini 25)`);
      }
    }
  });

  it("tam deneme günü yeni konu açmaz, pratiği geciktirmez", () => {
    // Tam deneme günü yeni konu açılırsa pratiği ertesi günlere sarkıyordu.
    // Kısıt YALNIZCA tam deneme içindir; branş/mini kısa olduğu için o gün yeni
    // konu açılabilir.
    const days = mockDays(140);
    const mockDates = new Set(days.filter((d) => d.full).map((d) => d.date));
    let topics = seed();
    for (let i = 0; i < 140; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      if (mockDates.has(date)) {
        const lect = slots.filter((s: any) => s.kind === "Konu anlatımı");
        assert.equal(lect.length, 0, `${date} deneme gününde ${lect.length} yeni anlatım açıldı`);
      }
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
  });
});

/**
 * Çoklu senaryo simülasyonu.
 *
 * Kullanıcı kuralı: motor tek bir "iyi" yolda değil, farklı başarı düzeylerinde
 * de sağlam kalmalı. Senaryolar başarı oranı (soru doğruluğu) ile ayrışır;
 * "karışık" ders bazında farklı oran uygular. Her senaryoda plan boş kalmamalı,
 * yeni konu üretimi durmamalı ve ilerleme monoton olmalı.
 */
describe("çoklu senaryo simülasyonu", () => {
  /** Senaryoyu gün gün işletip özet metrikleri toplar. */
  function runScenario(acc: (exam: string, subject: string, day: number) => number, days: number) {
    let topics = seed();
    let emptyDays = 0;
    let lectures = 0;
    const lectDays = new Set<string>();
    for (let i = 0; i < days; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date, new Set());
      const academic = slots.filter((s: any) => s.exam && s.kind !== "Deneme" && s.kind !== "Yanlış analizi");
      if (academic.length === 0) emptyDays += 1;
      for (const sl of slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        if (sl.kind === "Konu anlatımı") {
          lectures += 1;
          lectDays.add(date);
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          const a = acc(sl.exam, sl.subject, i);
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * a);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    const mastered = topics.filter((t) => t.status === "Bitti").length;
    return { emptyDays, lectures, lectDayCount: lectDays.size, mastered };
  }

  // Senaryolar %70 öğrenme eşiğinin ÜSTÜNDE tutulur: eşik altında konu hiç
  // "Bitti" olmaz ve ilerleme kapısı kilitlenir — bu motorun DOĞRU davranışıdır
  // ve ayrı bir describe'da ("öğrenme kapısı ve eksik kapatma") test edilir.
  // Buradaki amaç farklı ders/başarı dağılımlarında planın tıkanmadığını
  // doğrulamaktır.
  const SCENARIOS: { name: string; acc: (e: string, s: string, d: number) => number }[] = [
    { name: "yüksek (%78)", acc: () => 0.78 },
    { name: "orta (%72)", acc: () => 0.72 },
    { name: "toparlanan (%68→%80)", acc: (_e, _s, d) => Math.min(0.8, 0.68 + d / 600) },
    { name: "karışık (ders bazlı)", acc: (_e, s) => (s === "Matematik" || s === "Fizik" ? 0.73 : 0.82) },
  ];

  for (const sc of SCENARIOS) {
    it(`${sc.name}: plan boş kalmaz ve program tıkanmaz`, () => {
      const r = runScenario(sc.acc, 180);
      assert.equal(r.emptyDays, 0, `${sc.name}: ${r.emptyDays} boş akademik gün var`);
      assert.ok(r.lectures >= 60, `${sc.name}: yeni anlatım çok az (${r.lectures})`);
      assert.ok(r.lectDayCount >= 40, `${sc.name}: anlatım yapılan gün çok az (${r.lectDayCount})`);
      assert.ok(r.mastered > 0, `${sc.name}: hiç konu öğrenilmedi`);
    });
  }
});

/**
 * GERÇEK UYGULAMA ENTEGRASYONU — dönem simülasyonu.
 *
 * `runApp` bloğu Mod B donmasını yalnızca ilk 30–120 günde doğruluyor. Bu blok
 * kullanıcının bildirdiği tam aralığı (17.11.2026 – 16.02.2027) gerçek ekran
 * çağrısıyla (9. argüman YOK) işletir ve şu sözleşmeleri kilitler:
 *   - 17.11.2026 sonrasında yeni konu üretimi devam eder,
 *   - AYT Fizik aralık başında açılır, diğer AYT dersleri kendi kapılarında açılır,
 *   - 184 öğretilebilir konu öğrenilme koşullarıyla ilerler,
 *   - aynı anlatım görevi tekrar üretilmez,
 *   - pratik / tekrar / eksik kapatma görevleri üretilir.
 */
describe("gerçek uygulama entegrasyonu (17.11.2026 – 16.02.2027)", () => {
  const END = "2027-02-16";

  /** Gerçek çağrı biçimiyle dönemi işletir; günlük kayıtları toplar. */
  function runPeriod() {
    let topics = seed();
    const lectByDay: Record<string, string[]> = {};
    const lectCount: Record<string, number> = {};
    const kinds: Record<string, number> = {};
    const mockByDay: Record<string, string[]> = {};
    let emptyDays = 0;
    let maxMs = 0;
    for (let i = 0; ; i++) {
      const date = addDays(S.programStart, i);
      if (date > END) break;
      const t0 = Date.now();
      // 9. argüman YOK — program.tsx / smart-panels.tsx çağrısı.
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date);
      maxMs = Math.max(maxMs, Date.now() - t0);
      const academic = slots.filter((s: any) => s.exam && s.kind !== "Deneme" && s.kind !== "Yanlış analizi");
      if (academic.length === 0) emptyDays += 1;
      for (const sl of slots) {
        kinds[sl.kind] = (kinds[sl.kind] ?? 0) + 1;
        if (sl.kind === "Deneme") (mockByDay[date] ??= []).push(`${sl.exam} ${sl.minutes}dk`);
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (sl.kind === "Konu anlatımı") {
          (lectByDay[date] ??= []).push(key);
          lectCount[key] = (lectCount[key] ?? 0) + 1;
          topics = topics.map((t) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
              ? { ...t, status: "Çalışıyorum", lastStudy: date }
              : t,
          );
        } else {
          topics = topics.map((t) => {
            if (!(t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic)) return t;
            if (t.status === "Başlamadım") return t;
            const q = Math.max(15, sl.targetQ || 15);
            const total = (t.total ?? 0) + q;
            const correct = (t.correct ?? 0) + Math.round(q * 0.78);
            return { ...t, total, correct, lastStudy: date, status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status };
          });
        }
      }
    }
    const taught = Object.keys(lectCount);
    const repeated = Object.entries(lectCount).filter(([, c]) => c > 1);
    const lectDates = Object.keys(lectByDay).sort();
    return { topics, lectByDay, lectCount, kinds, mockByDay, emptyDays, maxMs, taught, repeated, lectDates };
  }

  // Tembel: `describe` gövdesi `before()`'dan önce çalışır ve `curriculum`
  // henüz yüklenmemiştir; bu yüzden dönem ilk testte bir kez işletilir.
  let R: ReturnType<typeof runPeriod>;
  before(() => { R = runPeriod(); });

  it("17.11.2026 sonrasında yeni konu üretimi durmaz", () => {
    const after = R.lectDates.filter((d) => d > "2026-11-17");
    assert.ok(after.length >= 50, `17.11 sonrası anlatım günü çok az: ${after.length}`);
    assert.ok(R.lectDates.includes(END), "dönemin son gününde de anlatım üretilmeli");
  });

  it("AYT Fizik, TYT ilk turu bitmeye yakınken açılır (Faz 5B)", () => {
    const fiz = R.lectDates.filter((d) => (R.lectByDay[d] ?? []).some((k) => k.startsWith("AYT|Fizik")));
    assert.ok(fiz.length > 0, "AYT Fizik hiç açılmadı");
    // Kapı aralık başında açılsa da AYT kotası TYT'de ≤3 anlatılmamış konu
    // kalana kadar bekle; en geç zaman emniyeti (08.02.2027) devreye girer.
    //
    // AYT_GATE_SAFETY_DATE = kapının AÇILDIĞI gündür, ilk anlatımın yapıldığı gün
    // değildir: günün planı kapı açılmadan üretildiği için ilk anlatım en erken
    // ertesi gün plana girer. Sözleşmeyi doğrudan kapı üzerinden doğrula.
    const threshold = 3; // AYT_ROUND_THRESHOLD: TYT'de ≤3 konu kalınca kapı açılır
    assert.deepEqual(E.aytRoundGate(threshold + 1, "2027-02-07"), {
      open: false, reason: "closed", slots: 0,
    });
    assert.deepEqual(E.aytRoundGate(threshold + 1, E.AYT_GATE_SAFETY_DATE), {
      open: true, reason: "safety", slots: 1,
    });
    const gateBy = new Date(Date.parse(E.AYT_GATE_SAFETY_DATE + "T12:00:00Z") + 86400000)
      .toISOString().slice(0, 10);
    assert.ok(
      fiz[0] >= "2027-01-01" && fiz[0] <= gateBy,
      `AYT Fizik ilk anlatımı ${fiz[0]} (beklenen 2027-01-01 – ${gateBy})`,
    );
  });

  it("Kimya, Biyoloji ve Matematik kendi kapılarında açılır", () => {
    const firstOf = (prefix: string) =>
      R.lectDates.find((d) => (R.lectByDay[d] ?? []).some((k) => k.startsWith(prefix)));
    const kim = firstOf("AYT|Kimya");
    const bio = firstOf("AYT|Biyoloji");
    const mat = firstOf("AYT|Matematik");
    assert.ok(kim, "AYT Kimya açılmadı");
    assert.ok(bio, "AYT Biyoloji açılmadı");
    assert.ok(mat, "AYT Matematik açılmadı");
    // Kapı sırası: Fizik (4 konu) < Kimya (5) < Matematik (12) beklenir.
    assert.ok(kim! >= "2026-12-01", `AYT Kimya çok erken: ${kim}`);
    assert.ok(bio! >= "2026-12-01", `AYT Biyoloji çok erken: ${bio}`);
  });

  it("186 öğretilebilir konunun çoğu dönemde işlenir, öğrenilme koşulu korunur", () => {
    const teachable = expectedLeftTopics();
    // 188 ana konu − 2 günlük pratik (Paragraf, Problemler) = 186.
    assert.equal(teachable, 186, `öğretilebilir konu 186 olmalı, ${teachable} bulundu`);
    // Faz 5B: AYT kotası TYT ilk turunu beklediği için dönem sonuna (16.02)
    // kadar işlenen konu sayısı 160'tan ~139'a indi; tam yıl simülasyonunda
    // 184 konunun tamamı işlenir.
    // 25.11.2026 başlangıcında 133, 26.11.2026 başlangıcında 130 konu
    // işlendi (aynı test koşumuyla A/B ölçümü). Bir günlük başlangıç kayması
    // konu sırasını da değiştirdi: Matematik -4, Geometri -1, Fizik +2;
    // toplam net fark -3. Eşik güncel program başlangıcına göre uyarlandı.
    assert.ok(R.taught.length >= 130, `dönemde işlenen konu az: ${R.taught.length}`);
    // "Bitti" yalnızca 15 soru + %70 koşuluyla atanır; koşulsuz Bitti olmamalı.
    for (const t of R.topics) {
      if (t.status !== "Bitti") continue;
      assert.ok((t.total ?? 0) >= 15, `${t.id} öğrenilme koşulu olmadan Bitti`);
      assert.ok((t.correct ?? 0) / (t.total ?? 1) >= 0.7, `${t.id} %70 altında Bitti`);
    }
    assert.ok(R.topics.some((t: any) => t.status === "Bitti"), "hiç konu öğrenilmedi");
  });

  it("aynı anlatım görevi tekrar tekrar üretilmez", () => {
    assert.equal(R.repeated.length, 0, `tekrar eden anlatım: ${R.repeated.map(([k, c]) => `${k}x${c}`).join(", ")}`);
  });

  it("pratik, tekrar ve eksik kapatma görevleri çalışır", () => {
    assert.ok((R.kinds["Soru çözümü"] ?? 0) > 100, "soru çözümü üretilmedi");
    assert.ok((R.kinds["Tekrar"] ?? 0) > 0, "tekrar üretilmedi");
    assert.ok((R.kinds["Deneme"] ?? 0) > 0, "deneme üretilmedi");
    assert.equal(R.emptyDays, 0, `${R.emptyDays} boş akademik gün var`);
    assert.ok(R.maxMs < 1000, `tek çağrı yavaş: ${R.maxMs} ms`);
  });
});

/**
 * Sınav günü koruması (H1) — POZİTİF regresyon testleri.
 *
 * `program-simulation.test.ts` sınav günlerini yalnızca "boş gün" sayımından
 * hariç tutar; bu, korumanın gerçekten çalıştığını KANITLAMAZ (koruma kalksa da
 * test geçerdi). Bu blok doğrudan `buildDailyPlan` çıktısını doğrular.
 *
 * Sınav tarihleri merkezi `TARGETS`'tan türetilir; burada ikinci kez sabitlenmez.
 */
describe("süre sabitleri (Faz 10.57-H.3-B.2)", () => {
  let MM: any;
  before(async () => {
    MM = await server.ssrLoadModule("/src/lib/smart/mock-model.ts");
  });

  const rowOf = (t: any) => ({
    id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`,
    ...t,
    status: "Başlamadım",
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "",
    reviewDate: "",
    source: "",
    note: "",
  });

  const firstPerSubject = () => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const t of curriculum) {
      const k = `${t.exam}|${t.subject}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out;
  };

  it("1) süre sabitleri ve deneme spec'leri beklenen değerlerde", () => {
    assert.equal(B.TOPIC_MINUTES, 55);
    assert.equal(B.REVIEW_MINUTES, 55);
    assert.equal(B.CRITICAL_REVIEW_MINUTES, 70);
    assert.equal(B.WRONG_ANALYSIS_MINUTES, 40);
    assert.equal(B.WRONG_ANALYSIS_TARGET_Q, 12);
    // Süre ve soru hedefi AYRI kavramlar (tek sabite indirgenmemeli).
    assert.notEqual(B.WRONG_ANALYSIS_MINUTES, B.WRONG_ANALYSIS_TARGET_Q);
    assert.deepEqual(MM.FULL_TYT_SPEC, { minutes: 165, targetQ: 120 });
    assert.deepEqual(MM.FULL_AYT_SPEC, { minutes: 180, targetQ: 80 });
    assert.deepEqual(MM.BRANCH_MOCK_SPEC, { minutes: 40, targetQ: 20 });
    assert.deepEqual(MM.MINI_MOCK_SPEC, { minutes: 25, targetQ: 12 });
  });

  it("2) konu anlatımı, soru çözümü ve kısa konu pratiği aynı slot süresini (55) kullanır", () => {
    const byKey = new Map<string, any[]>();
    for (const t of curriculum) {
      const k = `${t.exam}|${t.subject}|${t.topic}`;
      byKey.set(k, [...(byKey.get(k) ?? []), t]);
    }
    const short = [...byKey.entries()].find(([, rows]) => rows.length === 2);
    assert.ok(short, "2 alt satırlı konu bulunamadı");
    const rows = curriculum.map((t: any) => {
      const k = `${t.exam}|${t.subject}|${t.topic}`;
      const isTarget = k === short![0];
      return {
        ...rowOf(t),
        status: isTarget ? "Başlamadım" : "Bitti",
        total: isTarget ? null : 30,
        correct: isTarget ? null : 24,
        wrong: isTarget ? null : 6,
        lastStudy: isTarget ? "" : "2027-02-25",
        reviewDate: isTarget ? "" : "2027-04-01",
      };
    });
    const { slots } = E.buildDailyPlan(rows, [], [], [], [], S, [], "2027-03-01");
    const lecture = slots.find((s: any) => s.kind === "Konu anlatımı");
    assert.ok(lecture, "konu anlatımı slotu yok");
    assert.equal(lecture.minutes, B.TOPIC_MINUTES);
    const ownPractice = slots.filter((s: any) => s.kind === "Soru çözümü" && s.topic === lecture.topic);
    assert.equal(ownPractice.length, 1, "kısa konu pratiği eklenmedi");
    assert.equal(ownPractice[0].minutes, B.TOPIC_MINUTES, "kısa konu pratiği farklı süre kullanıyor");
  });

  it("3) normal tekrar 55, kritik tekrar 70 dakika", () => {
    const first = firstPerSubject();
    // 2 kritik (başarı %30) + 2 zayıf (başarı %80, eski tarih) aday
    const spec: [any, number, number, string][] = [
      [first[0], 20, 6, "2026-11-01"],
      [first[1], 20, 6, "2026-11-01"],
      [first[2], 30, 24, "2026-12-20"],
      [first[3], 30, 24, "2026-12-20"],
    ];
    const cands = new Map(
      spec.map(([t, total, correct, lastStudy]) => [
        `${t.exam}|${t.subject}|${t.topic}`,
        { total, correct, lastStudy },
      ]),
    );
    const rows = curriculum.map((t: any) => {
      const c = cands.get(`${t.exam}|${t.subject}|${t.topic}`);
      return c
        ? { ...rowOf(t), status: "Bitti", total: c.total, correct: c.correct, wrong: c.total - c.correct, lastStudy: c.lastStudy, reviewDate: "2026-11-20" }
        : { ...rowOf(t), status: "Bitti", total: 30, correct: 24, wrong: 6, lastStudy: "2027-02-25", reviewDate: "2027-04-01" };
    });
    const health = new Map(E.dueReviews(rows, [], "2027-03-01").map((r: any) => [`${r.subject}|${r.topic}`, r.health]));
    // Eksik kapatma (recovery) rotasyonu bazı günlerde kritik konuya "Tekrar"
    // yerine başka tür verir; bu yüzden birkaç günlük pencerede ölçülür.
    const seen: number[] = [];
    for (let i = 0; i < 14; i++) {
      const date = addDays("2027-03-01", i);
      const reviews = E.buildDailyPlan(rows, [], [], [], [], S, [], date).slots.filter((s: any) => s.kind === "Tekrar");
      for (const r of reviews) {
        const h = health.get(`${r.subject}|${r.topic}`);
        const expected = h === "kritik" ? B.CRITICAL_REVIEW_MINUTES : B.REVIEW_MINUTES;
        assert.equal(r.minutes, expected, `${date} ${r.topic} (${h}) süresi ${r.minutes}`);
        seen.push(r.minutes);
      }
    }
    assert.ok(seen.includes(B.CRITICAL_REVIEW_MINUTES), "kritik tekrar (70) hiç üretilmedi");
    assert.ok(seen.includes(B.REVIEW_MINUTES), "normal tekrar (55) hiç üretilmedi");
  });

  it("4) yanlış analizi 40 dakika ve 12 soru hedefi (ayrı kavramlar)", () => {
    const wrongs = Array.from({ length: 5 }, (_, i) => ({
      id: `w${i}`, date: "2026-11-24", exam: "TYT", subject: "Matematik", topic: "Temel Kavramlar",
      subtopic: "", source: "", questionNo: "", reason: "", note: "", reviewDate: "", result: "",
    }));
    const rows = curriculum.map((t: any) => ({
      ...rowOf(t), status: "Bitti", total: 30, correct: 24, wrong: 6, lastStudy: "2027-02-25", reviewDate: "2027-04-01",
    }));
    const { slots } = E.buildDailyPlan(rows, [], wrongs, [], [], S, [], "2026-11-27");
    const analysis = slots.filter((s: any) => s.kind === "Yanlış analizi");
    assert.equal(analysis.length, 1, `yanlış analizi sayısı ${analysis.length}`);
    assert.equal(analysis[0].minutes, B.WRONG_ANALYSIS_MINUTES);
    assert.equal(analysis[0].targetQ, B.WRONG_ANALYSIS_TARGET_Q);
  });

  it("5) deneme süreleri değişmedi (TYT 165, AYT 180, branş 40)", () => {
    const rows = curriculum.map((t: any) => ({
      ...rowOf(t), status: "Bitti", total: 30, correct: 24, wrong: 6, lastStudy: "2027-02-25", reviewDate: "2027-04-01",
    }));
    const mockOf = (date: string) => E.buildDailyPlan(rows, [], [], [], [], S, [], date).slots.filter((s: any) => s.kind === "Deneme");
    const ayt = mockOf("2026-11-28");
    assert.deepEqual(ayt.map((s: any) => [s.exam, s.minutes, s.targetQ]), [["AYT", 180, 80]], "AYT tam deneme süresi değişti");
    const tyt = mockOf("2027-01-02");
    assert.deepEqual(tyt.map((s: any) => [s.exam, s.minutes, s.targetQ]), [["TYT", 165, 120]], "TYT tam deneme süresi değişti");
    const branch = mockOf("2027-01-09");
    assert.equal(branch.length, 1);
    assert.equal(branch[0].minutes, 40, "branş denemesi süresi değişti");
    assert.equal(branch[0].targetQ, 20);
  });
});

describe("görev ve tekrar tavanları (Faz 10.57-H.3-B.1)", () => {
  const rowOf = (t: any) => ({
    id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`,
    ...t,
    status: "Başlamadım",
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "",
    reviewDate: "",
    source: "",
    note: "",
  });

  /** Her dersteki ilk konu — ders çeşitliliği garanti edilir. */
  const firstPerSubject = () => {
    const seen = new Set<string>();
    const out: any[] = [];
    for (const t of curriculum) {
      const k = `${t.exam}|${t.subject}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
    return out;
  };

  /**
   * Tüm müfredat "Bitti" + taze (sağlıklı) durumda; yalnız ilk `n` dersin ilk
   * konusu gecikmiş tekrar adayıdır. Böylece yeni konu yolu boş kalır ve tekrar
   * kotası bütçe yerine TAVAN tarafından belirlenir.
   */
  const dueState = (n: number) => {
    const cands = new Set(firstPerSubject().slice(0, n).map((t) => `${t.exam}|${t.subject}|${t.topic}`));
    return curriculum.map((t: any) => {
      const isCand = cands.has(`${t.exam}|${t.subject}|${t.topic}`);
      return {
        ...rowOf(t),
        status: "Bitti",
        total: 30,
        correct: 24,
        wrong: 6,
        lastStudy: isCand ? "2026-11-01" : "2027-02-25",
        reviewDate: isCand ? "2026-11-20" : "2027-04-01",
      };
    });
  };

  const planOf = (rows: any[], date: string) => E.buildDailyPlan(rows, [], [], [], [], S, [], date);
  const reviewsOf = (p: any) => p.slots.filter((s: any) => s.kind === "Tekrar");

  it("1) dailyTaskCap: hafta içi 8, pazar 5; ayrı kurallar ayrı kalır", () => {
    assert.equal(E.dailyTaskCap(false), 8);
    assert.equal(E.dailyTaskCap(true), 5);
    assert.equal(E.DAILY_TASK_CAP, 8);
    assert.equal(E.SUNDAY_TASK_CAP, 5);
    assert.equal(E.DAILY_REVIEW_CAP, 4);
    assert.equal(E.REVIEW_CANDIDATE_LIMIT, 8);
    assert.equal(E.WEEK_GRID_LIMIT, 4);
    // Aday havuzu ve grid önizlemesi günlük tavanla aynı sabite bağlanmamalı.
    assert.equal(E.reviewSubjectKey("TYT", "Matematik"), "TYT|Matematik");
  });

  it("2) 90 günlük yörüngede hafta içi 8 / pazar 5 tavanı hiç aşılmaz", () => {
    let topics = seed();
    let maxSlots = 0;
    let maxSunday = 0;
    let over = 0;
    for (let i = 0; i < 90; i++) {
      const date = addDays(S.programStart, i);
      const { slots } = E.buildDailyPlan(topics, [], [], [], [], S, [], date);
      const sunday = new Date(date + "T12:00:00Z").getUTCDay() === 0;
      const cap = sunday ? 5 : 8;
      if (slots.length > cap) over += 1;
      maxSlots = Math.max(maxSlots, slots.length);
      if (sunday) maxSunday = Math.max(maxSunday, slots.length);
      for (const sl of slots) {
        if (sl.kind === "Deneme" || !sl.exam) continue;
        if (sl.kind === "Konu anlatımı") {
          topics = topics.map((t: any) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status !== "Bitti"
              ? { ...t, status: "Bitti", lastStudy: date, total: 30, correct: 24, wrong: 6 }
              : t,
          );
        } else {
          topics = topics.map((t: any) =>
            t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic
              ? { ...t, lastStudy: date, total: t.total ?? 30, correct: t.correct ?? 24, wrong: t.wrong ?? 6 }
              : t,
          );
        }
      }
    }
    assert.equal(over, 0, `tavan aşan gün sayısı ${over}`);
    assert.ok(maxSunday <= 5, `pazar tavanı aşıldı: ${maxSunday}`);
    assert.equal(maxSlots, 8, `hafta içi tavan hiç dolmadı (maks ${maxSlots}) — test anlamsız olurdu`);
  });

  it("3) tekrar tavanı 2 → 4, 5. aday eklenmez (4'te keser)", () => {
    assert.equal(reviewsOf(planOf(dueState(2), "2027-03-01")).length, 2);
    assert.equal(reviewsOf(planOf(dueState(3), "2027-03-01")).length, 3);
    assert.equal(reviewsOf(planOf(dueState(4), "2027-03-01")).length, 4);
    const five = reviewsOf(planOf(dueState(5), "2027-03-01"));
    assert.equal(five.length, 4, `5 adayda ${five.length} tekrar yerleşti`);
    // Aday havuzunda 5 kişi var: 4'ü tavandan yerleşti, 5.'si bütçeden düşmedi.
    assert.equal(E.dueReviews(dueState(5), [], "2027-03-01").length, 5);
  });

  it("4) aynı derse ikinci tekrar yazılmaz; farklı dersler ayrı sayılır", () => {
    // 3 aday TYT Matematik + 1 aday TYT Türkçe
    const mathKeys = [...new Set(curriculum.filter((t: any) => t.exam === "TYT" && t.subject === "Matematik").map((t: any) => `${t.exam}|${t.subject}|${t.topic}`))].slice(0, 3) as string[];
    const trKeys = [...new Set(curriculum.filter((t: any) => t.exam === "TYT" && t.subject === "Türkçe").map((t: any) => `${t.exam}|${t.subject}|${t.topic}`))].slice(0, 1) as string[];
    const cands = new Set([...mathKeys, ...trKeys]);
    const rows = curriculum.map((t: any) => {
      const isCand = cands.has(`${t.exam}|${t.subject}|${t.topic}`);
      return {
        ...rowOf(t),
        status: "Bitti",
        total: 30,
        correct: 24,
        wrong: 6,
        lastStudy: isCand ? "2026-11-01" : "2027-02-25",
        reviewDate: isCand ? "2026-11-20" : "2027-04-01",
      };
    });
    const reviews = reviewsOf(planOf(rows, "2027-03-01"));
    const per = new Map<string, number>();
    for (const r of reviews) {
      const k = `${r.exam}|${r.subject}`;
      per.set(k, (per.get(k) ?? 0) + 1);
    }
    assert.ok([...per.values()].every((n) => n === 1), `aynı derse ikinci tekrar: ${JSON.stringify([...per])}`);
    assert.equal(per.get("TYT|Matematik") ?? 0, 1, "Matematik tekrarı yok");
    assert.equal(per.get("TYT|Türkçe") ?? 0, 1, "Türkçe tekrarı yok (farklı ders ayrı değerlendirilmeli)");
  });

  it("5) tekrar adayı havuzu 8'de kesilir (günlük tavanla karışmaz)", () => {
    const rows = dueState(10);
    const pool = E.dueReviews(rows, [], "2027-03-01");
    assert.equal(pool.length, 8);
    assert.equal(reviewsOf(planOf(rows, "2027-03-01")).length, 4, "günlük tekrar tavanı 4 olmalı");
  });

  it("6) haftalık grid önizlemesi 4 satırı aşmaz (plan tavanı 8'den bağımsız)", () => {
    const grid = E.buildWeekGrid(seed(), [], [], [], [], S, [], "2026-11-17");
    for (const day of grid) {
      assert.ok(day.slots.length <= 4, `${day.date}: ${day.slots.length} satır (grid tavanı 4)`);
    }
  });

  it("7) yoğun gün (deneme + yanlış analizi + tekrarlar) nihai tavanı aşmaz", () => {
    const wrongs: any[] = [];
    for (let i = 0; i < 4; i++) {
      for (const [subject, topic] of [["Matematik", "Temel Kavramlar"], ["Türkçe", "Sözcükte Anlam"]] as const) {
        wrongs.push({ id: `w${i}-${subject}`, date: "2026-11-24", exam: "TYT", subject, topic, subtopic: "", source: "", questionNo: "", reason: "", note: "", reviewDate: "", result: "" });
      }
    }
    const rows = dueState(6);
    for (const date of ["2026-11-28", "2026-11-27", "2026-11-29"]) {
      const p = E.buildDailyPlan(rows, [], wrongs, [], [], S, [], date);
      const sunday = new Date(date + "T12:00:00Z").getUTCDay() === 0;
      const cap = sunday ? 5 : 8;
      assert.ok(p.slots.length <= cap, `${date}: ${p.slots.length} slot > ${cap}`);
      assert.ok(p.slots.length >= 3, `${date}: yoğun gün beklenenden az görev üretti (${p.slots.length})`);
    }
  });
});

describe("sınav tarihi tek kaynak (Faz 10.57-H.2)", () => {
  let EXAM: any;
  before(async () => {
    EXAM = (await server.ssrLoadModule("/src/lib/smart/types.ts")).EXAM_TARGETS;
  });

  it("1-2) TARGETS.tytExam/aytExam EXAM_TARGETS'ten türetilir", () => {
    assert.equal(TARGETS.tytExam, EXAM.tyt);
    assert.equal(TARGETS.aytExam, EXAM.ayt);
  });

  it("3) DEFAULT_SETTINGS.examDate EXAM_TARGETS.tyt'den türetilir", () => {
    assert.equal(S.examDate, EXAM.tyt);
  });

  it("4) sınav tarihleri değişmedi: TYT 2027-06-19, AYT 2027-06-20", () => {
    assert.equal(EXAM.tyt, "2027-06-19");
    assert.equal(EXAM.ayt, "2027-06-20");
    assert.equal(TARGETS.tytExam, "2027-06-19");
    assert.equal(TARGETS.aytExam, "2027-06-20");
  });

  it("6) özel/hatalı examDate H.1 sınav günü korumasını bozmaz", () => {
    for (const examDate of ["2027-06-25", "2030-01-01"]) {
      for (const d of [EXAM.tyt, EXAM.ayt]) {
        const { slots } = E.buildDailyPlan(seed(), [], [], [], [], { ...S, examDate }, [], d);
        assert.equal(slots.length, 0, `${d} / examDate=${examDate}: akademik görev üretildi`);
      }
    }
  });
});

describe("sınav günü koruması (H1) — pozitif", () => {
  /** Normal bir günde görev üretildiğini kanıtlar (fixture boş değil). */
  it("fixture normal bir günde görev üretir (referans)", () => {
    const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], "2027-05-10", new Set());
    assert.ok(slots.length > 0, "fixture hiç görev üretmiyor; sınav günü testleri anlamsız olurdu");
  });

  it("19.06.2027 (TYT sınav günü): slots.length === 0", () => {
    const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], TARGETS.tytExam, new Set());
    assert.equal(slots.length, 0, `sınav gününde ${slots.length} görev atandı`);
    assert.equal(S.examDate, TARGETS.tytExam, "varsayılan examDate TYT sınavına eşit olmalı");
  });

  it("20.06.2027 (AYT sınav günü): slots.length === 0", () => {
    const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], TARGETS.aytExam, new Set());
    assert.equal(slots.length, 0, `AYT sınav gününde ${slots.length} görev atandı`);
  });

  it("sınav gününde hiçbir görev türü yok (konu/soru/tekrar/deneme/yanlış)", () => {
    for (const d of [TARGETS.tytExam, TARGETS.aytExam]) {
      const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], d, new Set());
      for (const kind of ["Konu anlatımı", "Soru çözümü", "Tekrar", "Deneme", "Yanlış analizi"]) {
        assert.equal(slots.filter((s: any) => s.kind === kind).length, 0, `${d}: ${kind} atandı`);
      }
    }
  });

  it("18.06.2027 planı korunur: boş değil ve tam deneme atanmaz", () => {
    const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], "2027-06-18", new Set());
    assert.ok(slots.length > 0, "18 Haziran yanlışlıkla boşaltıldı");
    // Son 5 gün (taperFinal) tam deneme üretilmez.
    assert.equal(slots.filter((s: any) => s.kind === "Deneme").length, 0, "18 Haziran'da deneme atandı");
    assert.equal(slots.filter((s: any) => s.kind === "Konu anlatımı").length, 0, "18 Haziran'da yeni konu açıldı");
  });

  it("program başlangıcı öncesi gün akademik görev üretmez", () => {
    const before = addDays(S.programStart, -1); // 2026-11-16
    const { slots } = E.buildDailyPlan(seed(), [], [], [], [], S, [], before, new Set());
    assert.equal(slots.length, 0, `başlangıç öncesi ${slots.length} görev atandı`);
  });

  it("özel examDate: koruma examDate'e bağlı değildir (10.57-H.1)", () => {
    // 10.57-H.1: sınav günü koruması DEĞİŞMEZ hedeflerden (`EXAM_TARGETS`) gelir.
    // Eskiden yalnız `settings.examDate` korunuyordu; bu, sapmış bir `examDate`
    // kaydında gerçek sınav gününe ders yazılmasına yol açıyordu (bulgu P1-1).
    const custom = { ...S, examDate: "2027-06-25" };
    for (const d of [TARGETS.tytExam, TARGETS.aytExam]) {
      const { slots } = E.buildDailyPlan(seed(), [], [], [], [], custom, [], d, new Set());
      assert.equal(slots.length, 0, `${d}: özel examDate'te sınav günü korunmadı`);
    }
    // Merkezi takvimde olmayan bir tarih artık "sınav günü" sayılmaz.
    const bogus = E.buildDailyPlan(seed(), [], [], [], [], custom, [], "2027-06-25", new Set());
    assert.ok(bogus.slots.length > 0, "examDate günü yanlışlıkla sınav günü sayıldı");
  });
});

describe("mergeTopicSlots — aynı konu tek satırda gösterilir", () => {
  it("aynı ders/konunun anlatım + soru çözümünü tek satıra indirir", () => {
    const slots = [
      { id: "a", start: "09:30", end: "10:25", exam: "TYT", subject: "Biyoloji", topic: "Hücre", kind: "Konu anlatımı", targetQ: 0, minutes: 55, priority: "orta", reason: "" },
      { id: "b", start: "10:25", end: "11:20", exam: "TYT", subject: "Biyoloji", topic: "Hücre", kind: "Soru çözümü", targetQ: 18, minutes: 55, priority: "orta", reason: "" },
    ];
    const merged = E.mergeTopicSlots(slots);
    assert.equal(merged.length, 1, "konu iki satır olarak kaldı");
    assert.deepEqual(merged[0].kinds, ["Konu anlatımı", "Soru çözümü"]);
    assert.equal(merged[0].minutes, 110);
    assert.equal(merged[0].targetQ, 18);
    assert.equal(merged[0].start, "09:30");
    assert.equal(merged[0].end, "11:20");
  });

  it("farklı konuları birleştirmez", () => {
    const slots = [
      { id: "a", start: "09:30", end: "10:25", exam: "TYT", subject: "Biyoloji", topic: "Hücre", kind: "Konu anlatımı", targetQ: 0, minutes: 55, priority: "orta", reason: "" },
      { id: "b", start: "11:20", end: "12:15", exam: "TYT", subject: "Coğrafya", topic: "Doğa", kind: "Konu anlatımı", targetQ: 0, minutes: 55, priority: "orta", reason: "" },
    ];
    assert.equal(E.mergeTopicSlots(slots).length, 2, "farklı konular yanlışlıkla birleşti");
  });

  it("araya giren molayı yutmaz; gerçek aralıkları `ranges` ile verir", () => {
    const slots = [
      { id: "a", start: "11:20", end: "12:15", exam: "TYT", subject: "Coğrafya", topic: "Doğa", kind: "Konu anlatımı", targetQ: 0, minutes: 55, priority: "orta", reason: "" },
      { id: "b", start: "13:20", end: "14:15", exam: "TYT", subject: "Coğrafya", topic: "Doğa", kind: "Soru çözümü", targetQ: 18, minutes: 55, priority: "orta", reason: "" },
    ];
    const merged = E.mergeTopicSlots(slots);
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].ranges, ["11:20–12:15", "13:20–14:15"], "mola yutuldu");
    assert.equal(merged[0].minutes, 110, "süre 110 dk olmalı (molalar sayılmaz)");
  });

  it("korunan (life) bloklara dokunmaz", () => {
    const slots = [
      { id: "a", start: "09:30", end: "10:25", exam: "TYT", subject: "Biyoloji", topic: "Hücre", kind: "Konu anlatımı", targetQ: 0, minutes: 55, priority: "orta", reason: "" },
      { id: "b", start: "10:25", end: "11:20", exam: "TYT", subject: "Biyoloji", topic: "Hücre", kind: "Soru çözümü", targetQ: 18, minutes: 55, priority: "orta", reason: "" },
      { id: "l", start: "08:00", end: "08:40", exam: "", subject: "Kahvaltı", topic: "Kahvaltı", kind: "Konu anlatımı", targetQ: 0, minutes: 40, priority: "orta", reason: "", life: true },
    ];
    const merged = E.mergeTopicSlots(slots);
    assert.equal(merged.filter((s: any) => s.life).length, 1, "korunan blok kayboldu");
  });

  it("gerçek planda hiçbir gün aynı konuyu iki kez göstermez", () => {
    const grid = E.buildWeekGrid(seed(), [], [], [], [], S, [], "2026-11-17");
    for (const day of grid) {
      const keys = day.slots.map((s: any) => `${s.exam}|${s.subject}|${s.topic}`);
      assert.equal(new Set(keys).size, keys.length, `${day.date}: aynı konu birden çok satırda`);
    }
  });

  it("haftanın her çalışma günü yeni konu açar (pazar hariç)", () => {
    // Izgara bir önizlemedir; her günün anlatımı yapılmış varsayılmalı ki ilerleme
    // kapısı sonraki günlerde açılabilsin. Aksi hâlde haftanın son günleri (ör.
    // pazartesi) yeni konusuz kalıyordu: ders başına yalnızca ilk konu açılabiliyordu.
    const grid = E.buildWeekGrid(seed(), [], [], [], [], S, [], "2026-11-17");
    for (const day of grid) {
      if (day.weekday === 0) continue; // pazar hafif gün, yeni konu beklenmez
      const hasNew = day.slots.some((s: any) =>
        s.kinds ? s.kinds.includes("Konu anlatımı") : s.kind === "Konu anlatımı",
      );
      assert.ok(hasNew, `${day.date} (wd=${day.weekday}): yeni konu yok`);
    }
  });
});

/**
 * SINAV KİMLİĞİ — MÜKERRER GÖREV REGRESYONU.
 *
 * Ortak adlı 12 konu çifti var (Matematik/Geometri: Polinomlar, Fonksiyonlar,
 * Kümeler, Mantık, Olasılık, Permütasyon – Kombinasyon, 2. Dereceden Denklemler,
 * Çokgenler, Özel Dörtgenler, Çember ve Daire, Analitik Geometri, Katı Cisimler).
 * Mükerrer kontrolü sınavı dışarıda bıraktığında TYT "Matematik|Polinomlar"
 * görevi, aynı gün vadesi gelen AYT "Matematik|Polinomlar" tekrarını gizliyordu:
 * aday `dueReviews` listesindeydi ama plana hiç girmiyordu.
 *
 * Kural: görev kimliği sınav|ders|konu'dur. Aynı sınav+derts+konu için mükerrer
 * görev engellenir; farklı sınavlar birbirini engellemez.
 */
describe("sınav kimliği mükerrer görev kontrolünde", () => {
  const DATE = "2026-12-15";

  /**
   * `tyt`: "practice" (pratik bekliyor) | "reviewDue" (pratiği de tekrarı da bekliyor) | "done".
   * `ayt`: AYT Polinomlar vadesi geçmiş tekrar adayı mı.
   * Diğer tüm konular Bitti/iyi durumda: tek aday AYT Polinomlar olsun.
   */
  function state(tyt: "practice" | "reviewDue" | "done", ayt: boolean) {
    return seed().map((t) => {
      const base = {
        ...t,
        status: "Bitti",
        total: 20,
        correct: 19,
        wrong: 1,
        lastStudy: "2026-12-10",
        reviewDate: "2027-06-01",
      };
      if (t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Polinomlar") {
        if (tyt === "done") return base;
        return {
          ...base,
          status: "Çalışıyorum",
          total: 0,
          correct: 0,
          wrong: 0,
          lastStudy: "2026-11-18",
          reviewDate: tyt === "reviewDue" ? "2026-11-25" : "2027-06-01",
        };
      }
      if (t.exam === "AYT" && t.subject === "Matematik" && t.topic === "Polinomlar") {
        return ayt
          ? { ...base, correct: 15, wrong: 5, lastStudy: "2026-11-10", reviewDate: "2026-11-17" }
          : base;
      }
      return base;
    });
  }

  const polinom = (slots: any[]) =>
    slots
      .filter((s) => !s.life && s.topic === "Polinomlar")
      .map((s) => `${s.kind} ${s.exam}`);

  it("TYT pratik görevi AYT tekrarını engellemez (A)", () => {
    const slots = E.buildDailyPlan(state("practice", true), [], [], [], [], S, [], DATE, undefined).slots;
    assert.deepEqual(polinom(slots), ["Soru çözümü TYT", "Tekrar AYT"]);
  });

  it("aynı sınav+derts+konu mükerrer görevi yine engeller (B)", () => {
    const slots = E.buildDailyPlan(state("reviewDue", false), [], [], [], [], S, [], DATE, undefined).slots;
    assert.deepEqual(polinom(slots), ["Soru çözümü TYT"], "aynı konu iki kez planlandı");
  });

  it("tekrar yerleşimi sınav gözetmeksizin çalışır (C, kontrol)", () => {
    const slots = E.buildDailyPlan(state("done", true), [], [], [], [], S, [], DATE, undefined).slots;
    assert.deepEqual(polinom(slots), ["Tekrar AYT"]);
  });

  it("iki sınavın görevleri aynı gün yan yana durabilir (D)", () => {
    const slots = E.buildDailyPlan(state("reviewDue", true), [], [], [], [], S, [], DATE, undefined).slots;
    assert.deepEqual(polinom(slots), ["Soru çözümü TYT", "Tekrar AYT"], "TYT bloğu AYT'yi bastırdı");
  });
});

/**
 * A1 + B1 — pratik hedefi ve grup durumu.
 *
 * A1: veri yokken ("bos") pratik görevi 0 soru hedefiyle üretilmez; hedef
 * tekrar görevleriyle aynı kuraldan (`suggestedQuestionTarget`) gelir.
 * B1: grup durumu ilk satıra değil TÜM alt satırlara göre hesaplanır.
 */
describe("A1 + B1 — pratik hedefi ve grup durumu", () => {
  const DATE = "2026-12-21";

  const mk = (
    exam: string,
    subject: string,
    topic: string,
    subtopic: string,
    status: string,
    extra: Record<string, unknown> = {},
  ) => ({
    id: `${exam}|${subject}|${topic}|${subtopic}`,
    exam,
    subject,
    topic,
    subtopic,
    status,
    total: null,
    correct: null,
    wrong: null,
    lastStudy: "",
    reviewDate: "",
    source: "",
    note: "",
    ...extra,
  });

  it("A1: veri yokken pratik hedefi pozitif ve tekrar kuralıyla aynı", () => {
    assert.equal(E.suggestedQuestionTarget("bos"), 15);
    assert.equal(E.suggestedQuestionTarget("zayif"), 25);
    assert.equal(E.suggestedQuestionTarget("kritik"), 30);
  });

  it("A1: 'Bitti' ama soru yok konu 15 hedefli, 55 dk pratik alır", () => {
    const topics = seed().map((t: any) => ({
      ...t,
      status: "Bitti",
      total: 20,
      correct: 19,
      wrong: 1,
      lastStudy: "2026-12-10",
      reviewDate: "2027-06-01",
    }));
    const target = topics.map((t: any) =>
      t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Polinomlar"
        ? { ...t, total: null, correct: null, wrong: null }
        : t,
    );
    const slots = E.buildDailyPlan(target, [], [], [], [], S, [], DATE, undefined).slots;
    const pr = slots.filter(
      (s: any) => !s.life && s.kind === "Soru çözümü" && s.exam === "TYT" && s.topic === "Polinomlar",
    );
    assert.equal(pr.length, 1, "pratik görevi üretilmedi");
    assert.equal(pr[0].targetQ, 15, "0 hedefli görev döngü üretir");
    assert.equal(pr[0].minutes, 55);

    // Gerçek soru kaydı pratik borcunu giderir: aynı konu ertesi gün pratik
    // görevi olarak yeniden üretilmez (0 hedefli görevin sonsuz döngüsü yok).
    const solved = target.map((t: any) =>
      t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Polinomlar"
        ? { ...t, total: 15, correct: 11, wrong: 4 }
        : t,
    );
    const next = E.buildDailyPlan(solved, [], [], [], [], S, [], DATE, undefined).slots;
    const repeat = next.filter(
      (s: any) => !s.life && s.kind === "Soru çözümü" && s.exam === "TYT" && s.topic === "Polinomlar",
    );
    assert.equal(repeat.length, 0, "soru çözüldükten sonra pratik görevi tekrar üretildi");
  });

  it("B1: karma grup (Bitti + Başlamadım) Çalışıyorum; satır sırası fark etmez", () => {
    const rows = [mk("TYT", "Biyoloji", "Hücre Bölünmeleri", "Mitoz", "Bitti"), mk("TYT", "Biyoloji", "Hücre Bölünmeleri", "Mayoz", "Başlamadım")];
    assert.equal(E.aggregateStatus(rows), "Çalışıyorum");
    assert.equal(E.aggregateStatus([...rows].reverse()), "Çalışıyorum");
    const ranked = E.rankTopics(rows, [], [], DATE);
    assert.equal(ranked[0].status, "Çalışıyorum", "grup ilk satıra göre Bitti sayıldı");
  });

  it("B1: hepsi Bitti → Bitti, hepsi Başlamadım → Başlamadım", () => {
    assert.equal(E.aggregateStatus([{ status: "Bitti" }, { status: "Bitti" }]), "Bitti");
    assert.equal(E.aggregateStatus([{ status: "Başlamadım" }, { status: "Başlamadım" }]), "Başlamadım");
  });

  it("B1: Tekrar Gerekli önceliği korunur", () => {
    assert.equal(E.aggregateStatus([{ status: "Bitti" }, { status: "Tekrar Gerekli" }]), "Tekrar Gerekli");
    assert.equal(E.aggregateStatus([{ status: "Çalışıyorum" }, { status: "Tekrar Gerekli" }]), "Tekrar Gerekli");
  });

  it("B1: TYT ve AYT aynı adlı konular birbirini etkilemez", () => {
    const rows = [
      mk("TYT", "Matematik", "Polinomlar", "a", "Bitti"),
      mk("TYT", "Matematik", "Polinomlar", "b", "Başlamadım"),
      mk("AYT", "Matematik", "Polinomlar", "a", "Bitti"),
    ];
    const ranked = E.rankTopics(rows, [], [], DATE);
    const tyt = ranked.find((r: any) => r.exam === "TYT" && r.topic === "Polinomlar");
    const ayt = ranked.find((r: any) => r.exam === "AYT" && r.topic === "Polinomlar");
    assert.equal(tyt.status, "Çalışıyorum");
    assert.equal(ayt.status, "Bitti");
  });

  it("B1: karma grup planPace'te kalan konu sayılır (sıfırlanmaz)", () => {
    const topics = [
      mk("TYT", "Matematik", "Temel Kavramlar", "a", "Bitti", { total: 20, correct: 15, wrong: 5, lastStudy: "2026-12-01" }),
      mk("TYT", "Matematik", "Polinomlar", "a", "Bitti", { total: 20, correct: 15, wrong: 5, lastStudy: "2026-12-01" }),
      mk("TYT", "Matematik", "Polinomlar", "b", "Başlamadım"),
    ];
    const pace = E.planPace(topics, S, DATE, []);
    assert.equal(pace.tytLeft, 1, "karma grup kalan sayılmadı");
  });
});
