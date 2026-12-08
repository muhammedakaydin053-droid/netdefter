/**
 * Faz 5C — ders zinciri: "başlanmış" ile "ustalaşılmış" ayrımı.
 *
 * Sıra kapısı artık BAŞLAMA ister (Faz 5C). Ustalık eşiği (Bitti + ≥15 soru +
 * ≥%70) değişmedi; yalnızca sıradaki konunun açılması için önceki konunun
 * ustalaşması beklenmiyor. Bu dosya iki kavramın karışmadığını kanıtlar.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let E: any;
let S: any;
let curriculum: any[];
let SEQ: any;
let TL: any;
let P: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  S = (await server.ssrLoadModule("/src/lib/smart/types.ts")).DEFAULT_SETTINGS;
  curriculum = (await server.ssrLoadModule("/src/data/curriculum.json")).default;
  SEQ = await server.ssrLoadModule("/src/data/sequence.ts");
  TL = await server.ssrLoadModule("/src/lib/topic-link.ts");
  P = await server.ssrLoadModule("/src/lib/smart/progress.ts");
});

after(async () => {
  await server?.close();
});

const DAY = 86400000;
const addDays = (d: string, n: number) =>
  new Date(Date.parse(d + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);

const seed = () =>
  curriculum.map((t: any) => ({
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

const plan = (topics: any[], daily: any[], date: string) =>
  E.buildDailyPlan(topics, daily, [], [], [], S, [], date);

/** Konu anlatımı yapılan satırları "Çalışıyorum" yapar (pratik YOK). */
const applyLectures = (topics: any[], slots: any[]) =>
  topics.map((t) => {
    const hit = slots.some(
      (sl) =>
        sl.kind === "Konu anlatımı" &&
        sl.exam === t.exam &&
        sl.subject === t.subject &&
        sl.topic === t.topic,
    );
    return hit && t.status === "Başlamadım" ? { ...t, status: "Çalışıyorum" } : t;
  });

interface Run {
  lectured: string[];
  slots: any[][];
  reviewCount: number;
  duplicateLectures: number;
}

/** N gün boyunca plan üretir; `practice` verilirse %78 başarıyla pratik yazar. */
function run(topics: any[], days: number, opts: { practice?: boolean } = {}): Run {
  let cur = topics;
  const daily: any[] = [];
  const lectured: string[] = [];
  const slots: any[][] = [];
  let reviewCount = 0;
  let duplicateLectures = 0;
  let seq = 0;
  for (let i = 0; i < days; i++) {
    const date = addDays(S.programStart, i);
    const r = plan(cur, daily, date);
    slots.push(r.slots);
    const keys = r.slots
      .filter((sl: any) => sl.kind === "Konu anlatımı")
      .map((sl: any) => `${sl.exam}|${sl.subject}|${sl.topic}`);
    duplicateLectures += keys.length - new Set(keys).size;
    for (const sl of r.slots) {
      if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
      if (sl.kind === "Konu anlatımı") {
        const key = `${sl.exam}|${sl.subject}|${sl.topic}`;
        if (!lectured.includes(key)) lectured.push(key);
        cur = applyLectures(cur, [sl]);
      }
      if (sl.kind === "Tekrar") reviewCount += 1;
      if (!opts.practice || sl.kind === "Konu anlatımı") continue;
      const q = Math.max(15, sl.targetQ || 15);
      const c = Math.round(q * 0.78);
      daily.push({
        id: `d${seq++}`,
        date,
        subject: sl.subject,
        topic: sl.topic,
        kind: sl.kind,
        minutes: sl.minutes,
        questions: q,
        correct: c,
        wrong: q - c,
        note: "",
      });
      cur = cur.map((t) =>
        t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && q >= 15 && c / q >= 0.7
          ? { ...t, status: "Bitti", total: (t.total ?? 0) + q, correct: (t.correct ?? 0) + c, lastStudy: date }
          : t,
      );
    }
  }
  return { lectured, slots, reviewCount, duplicateLectures };
}

const KIMYA = ["Kimya Bilimi", "Atom ve Periyodik Sistem", "Kimyasal Türler Arası Etkileşimler", "Maddenin Halleri"];
const kimyaLectures = (r: Run) =>
  r.lectured.filter((k) => k.startsWith("TYT|Kimya|")).map((k) => k.split("|")[2]);

/** Anlatılanlar müfredat sırasının `start` indeksinden başlayan kesintisiz öneki mi? */
function assertContiguousFrom(got: string[], start: number) {
  const expected = SEQ.orderOf("TYT", "Kimya").slice(start, start + got.length);
  assert.deepEqual(got, expected, `sıra atlandı: ${got.join(", ")}`);
}

describe("sıra kapısı: başlanmış ≠ ustalaşılmış", () => {
  it("önceki konu anlatılmış, pratiği yapılmamış → sonraki konu planlanır", () => {
    const topics = seed().map((t: any) =>
      t.exam === "TYT" && t.subject === "Kimya" && t.topic === "Kimya Bilimi"
        ? { ...t, status: "Çalışıyorum", total: 0, correct: 0, lastStudy: S.programStart }
        : t,
    );
    const r = run(topics, 10);
    assert.ok(
      kimyaLectures(r).includes("Atom ve Periyodik Sistem"),
      `sonraki konu açılmadı: ${kimyaLectures(r).join(", ")}`,
    );
  });

  it("önceki konu Çalışıyorum → zincir kesintisiz ilerler (boşluk yok)", () => {
    const topics = seed().map((t: any) =>
      t.exam === "TYT" && t.subject === "Kimya" && t.topic === "Kimya Bilimi"
        ? { ...t, status: "Çalışıyorum", total: 0, correct: 0 }
        : t,
    );
    const r = run(topics, 25);
    const got = kimyaLectures(r);
    assert.ok(got.length >= 3, `Kimya zinciri ilerlemedi: ${got.join(", ")}`);
    // Sıra korunmalı: 0. konu zaten başlamış, anlatılanlar 1'den kesintisiz olmalı.
    assertContiguousFrom(got, 1);
  });

  it("Bitti + sıfır soru → pratik alır, zinciri kilitlemez, ustalaşmış sayılmaz", () => {
    const topics = seed().map((t: any) =>
      t.exam === "TYT" && t.subject === "Kimya" && t.topic === "Kimya Bilimi"
        ? { ...t, status: "Bitti", total: 0, correct: 0, lastStudy: S.programStart }
        : t,
    );
    const r = run(topics, 10);
    const practice = r.slots
      .flat()
      .some((sl: any) => sl.kind === "Soru çözümü" && sl.subject === "Kimya" && sl.topic === "Kimya Bilimi");
    assert.ok(practice, "Bitti + 0 soru konuya pratik yazılmadı");
    assert.ok(
      kimyaLectures(r).includes("Atom ve Periyodik Sistem"),
      `zincir kilitli: ${kimyaLectures(r).join(", ")}`,
    );
    assert.notEqual(
      P.learningStage({ status: "Bitti", total: 0, correct: 0, wrong: 0 }),
      "ogrenildi",
      "soru girilmemiş konu ustalaşmış sayıldı",
    );
  });

  it("önceki konu Başlamadım → sıra kuralı korunur", () => {
    assert.equal(
      SEQ.orderAllowed("TYT", "Kimya", "Atom ve Periyodik Sistem", new Set()),
      false,
      "önceki konu başlamadan sonraki konu açıldı",
    );
    assert.equal(
      SEQ.orderAllowed("TYT", "Kimya", "Atom ve Periyodik Sistem", new Set(["TYT|Kimya|Kimya Bilimi"])),
      true,
      "önceki konu başlamışken sonraki konu kapalı kaldı",
    );
    // E2E: hiçbir şey başlamamışken Kimya'da yalnız ilk konu anlatılır.
    const r = run(seed(), 8);
    const got = kimyaLectures(r);
    // Birleştirme sonrası ilk konu daha kısa sürdüğü için pencereye ikinci konu
    // sığabilir; kural sıranın korunmasıdır, 8 günde tek konu kalması değil.
    assert.ok(got.length >= 1 && got[0] === "Kimya Bilimi", `sıra atlandı: ${got.join(", ")}`);
    const rest = got.slice(1);
    assert.ok(
      rest.every((t: string) => KIMYA.indexOf(t) > KIMYA.indexOf("Kimya Bilimi")),
      `sıra atlandı: ${got.join(", ")}`,
    );
  });

  it("pratik birikimi (≥2 bekleyen) dersin yeni konusunu tamamen durdurmaz", () => {
    // Kimya'da 3 konu anlatılmış, hiç pratik yapılmamış → eski kod dersi kilitliyordu.
    const topics = seed().map((t: any) =>
      t.exam === "TYT" && t.subject === "Kimya" && KIMYA.slice(0, 3).includes(t.topic)
        ? { ...t, status: "Çalışıyorum", total: 0, correct: 0, lastStudy: S.programStart }
        : t,
    );
    const r = run(topics, 12);
    const got = kimyaLectures(r);
    assert.ok(got.length > 0, "birikim dersi tamamen kilitledi (yeni konu yok)");
    // Sıra korunmalı: 3 konu başlamış, anlatılanlar 3'ten kesintisiz olmalı.
    assertContiguousFrom(got, 3);
  });

  it("AYT kapısı kapalıyken AYT anlatımı yok (Faz 5B korunuyor)", () => {
    const r = run(seed(), 10);
    assert.deepEqual(
      r.lectured.filter((k) => k.startsWith("AYT|")),
      [],
      "TYT ilk turu bitmeden AYT anlatımı açıldı",
    );
  });

  it("TYT anlatımı AYT anahtarını üretmez (ortak konu)", () => {
    const topics = seed();
    const daily = [
      {
        id: "d1",
        date: S.programStart,
        subject: "Matematik",
        topic: "Fonksiyonlar",
        kind: "Konu anlatımı",
        minutes: 55,
        questions: 0,
        correct: 0,
        wrong: 0,
        note: "",
        topicRefs: ["TYT|Matematik|Fonksiyonlar"],
      },
    ];
    const keys = TL.lecturedKeys(topics, daily);
    assert.ok(keys.has("TYT|Matematik|Fonksiyonlar"), "TYT anahtarı yok");
    assert.ok(!keys.has("AYT|Matematik|Fonksiyonlar"), "TYT anlatımı AYT'ye bulaştı");
  });

  it("ustalık eşiği korunur (Bitti + ≥15 soru + ≥%70)", () => {
    assert.equal(P.learningStage({ status: "Bitti", total: 14, correct: 14, wrong: 0 }), "temel-soru");
    assert.equal(P.learningStage({ status: "Bitti", total: 15, correct: 10, wrong: 5 }), "temel-soru");
    assert.equal(P.learningStage({ status: "Bitti", total: 15, correct: 11, wrong: 4 }), "ogrenildi");
    assert.equal(P.learningStage({ status: "Çalışıyorum", total: 0, correct: 0, wrong: 0 }), "anlatim");
  });

  it("tekrarlar üretilmeye devam eder", () => {
    const r = run(seed(), 40, { practice: true });
    assert.ok(r.reviewCount > 0, "hiç tekrar görevi üretilmedi");
  });

  it("aynı gün mükerrer konu anlatımı yok", () => {
    const r = run(seed(), 20, { practice: true });
    assert.equal(r.duplicateLectures, 0, "aynı gün aynı konu iki kez anlatıldı");
  });

  it("AYT kotası Faz 5B kuralıyla aynı", () => {
    assert.deepEqual(E.aytRoundGate(3, "2027-01-15"), { open: true, reason: "threshold", slots: 2 });
    assert.deepEqual(E.aytRoundGate(4, "2027-02-07"), { open: false, reason: "closed", slots: 0 });
    assert.deepEqual(E.aytRoundGate(4, "2027-02-08"), { open: true, reason: "safety", slots: 1 });
    assert.equal(E.AYT_GATE_SAFETY_DATE, "2027-02-08");
  });
});
