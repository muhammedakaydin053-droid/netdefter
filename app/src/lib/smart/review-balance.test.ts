/**
 * Tekrar dengelemesi (B1) regresyon testleri.
 *
 * Kapsam:
 *   1. Sayaç sınav kimliğiyle tutulur: TYT ve AYT birbirinin tekrar sayısını
 *      etkilemez.
 *   2. Takılı konu (5C `recoveryKeys`) önceliği dengelemeden önce gelir.
 *   3. 5C koruması plan düzeyinde sürer: takılı konu görev alır.
 *   4. Günlük tavan 8 (pazar 5) denge sıralaması devredeyken de aşılmaz.
 *   5. `topicRefs` taşımayan eski kayıt yanlış sınava yazılmaz.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let E: any, S: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  S = (await server.ssrLoadModule("/src/lib/smart/types.ts")).DEFAULT_SETTINGS;
});

after(async () => {
  await server?.close();
});

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

function topic(exam: string, subject: string, name: string, total: number, correct: number, lastStudy = "2026-11-25") {
  return {
    id: `${exam}|${subject}|${name}|-`,
    exam,
    subject,
    topic: name,
    subtopic: "-",
    status: "Çalışıyorum",
    total,
    correct,
    wrong: total - correct,
    lastStudy,
    reviewDate: "2026-11-26",
    source: "",
    note: "",
  };
}

function tekrarRows(count: number, subject: string, name: string, date = "2026-11-25", withRefs = true) {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    date,
    subject,
    topic: name,
    kind: "Tekrar",
    minutes: 55,
    questions: 15,
    correct: 8,
    wrong: 7,
    note: "",
    ...(withRefs ? { topicRefs: [`TYT|${subject}|${name}`] } : {}),
    origin: "session",
  }));
}

const order = (recs: any[]) => recs.map((r) => `${r.exam}|${r.subject}|${r.topic}`);

describe("tekrar sayacı sınav kimliğiyle", () => {
  it("TYT'de çok tekrar alan konu, aynı adlı AYT konusunu geriye itmez", () => {
    const topics = [
      topic("TYT", "Matematik", "Temel Kavramlar", 100, 50),
      topic("AYT", "Matematik", "Temel Kavramlar", 20, 10),
    ];
    const daily = tekrarRows(10, "Matematik", "Temel Kavramlar");
    const recs = E.dueReviews(topics, daily, "2026-11-30");
    assert.ok(order(recs).includes("AYT|Matematik|Temel Kavramlar"));
    assert.ok(order(recs).includes("TYT|Matematik|Temel Kavramlar"));
    assert.equal(order(recs)[0], "AYT|Matematik|Temel Kavramlar", "sayacı 0 olan AYT önde olmalı");
  });

  it("sayaç ters yönde de ayrı çalışır (AYT çok tekrarlıysa TYT öne geçer)", () => {
    const topics = [
      topic("TYT", "Matematik", "Temel Kavramlar", 20, 10),
      topic("AYT", "Matematik", "Temel Kavramlar", 100, 50),
    ];
    const daily = Array.from({ length: 10 }, (_, i) => ({
      id: `a${i}`,
      date: "2026-11-25",
      subject: "Matematik",
      topic: "Temel Kavramlar",
      kind: "Tekrar",
      minutes: 55,
      questions: 15,
      correct: 8,
      wrong: 7,
      note: "",
      topicRefs: ["AYT|Matematik|Temel Kavramlar"],
      origin: "session",
    }));
    const recs = E.dueReviews(topics, daily, "2026-11-30");
    assert.equal(order(recs)[0], "TYT|Matematik|Temel Kavramlar");
  });

  it("topicRefs'siz eski kayıt iki sınavda da varsa hiçbirine yazılmaz", () => {
    const topics = [
      topic("TYT", "Matematik", "Temel Kavramlar", 100, 50),
      topic("AYT", "Matematik", "Temel Kavramlar", 100, 50),
      topic("TYT", "Fizik", "Hareket", 20, 10),
    ];
    const daily = tekrarRows(10, "Matematik", "Temel Kavramlar", "2026-11-25", false);
    // Belirsiz kayıt sayılmaz: sıralama hiç günlük kaydı yokmuş gibi kalmalı.
    assert.deepEqual(
      order(E.dueReviews(topics, daily, "2026-11-30")),
      order(E.dueReviews(topics, [], "2026-11-30")),
      "topicRefs'siz belirsiz kayıt denge sırasını değiştirmemeli",
    );
    // Aynı kayıtlar AÇIK sınav kimliğiyle gelirse sayaç işler: TYT konusu,
    // 10 tekrar aldığı için AYT'nin arkasına düşer.
    const explicit = order(E.dueReviews(topics, tekrarRows(10, "Matematik", "Temel Kavramlar"), "2026-11-30"));
    assert.ok(
      explicit.indexOf("AYT|Matematik|Temel Kavramlar") < explicit.indexOf("TYT|Matematik|Temel Kavramlar"),
      `açık kimlikli kayıt sayılmalı: ${explicit.join(" , ")}`,
    );
  });
});

describe("takılı konu önceliği (5C)", () => {
  it("öncelik kümesi verilince çok tekrar almış takılı konu yine öne geçer", () => {
    const topics = [
      topic("TYT", "Matematik", "Takılı", 40, 20), // %50
      topic("TYT", "Matematik", "Normal", 40, 29), // %72 (zayıf ama takılı değil)
    ];
    const daily = tekrarRows(20, "Matematik", "Takılı");
    const balanced = E.dueReviews(topics, daily, "2026-11-30");
    assert.equal(order(balanced)[0], "TYT|Matematik|Normal", "denge: az tekrar alan önde");

    const prioritized = E.dueReviews(topics, daily, "2026-11-30", new Set(["TYT|Matematik|Takılı"]));
    assert.equal(order(prioritized)[0], "TYT|Matematik|Takılı", "5C takılı konu önde olmalı");
  });

  it("plan düzeyinde: takılı konu, çok tekrar almış olsa da görev alır", () => {
    const date = "2027-01-11"; // pazartesi, 480 dk
    const topics = [
      topic("TYT", "Matematik", "Takılı", 40, 20),
      topic("TYT", "Türkçe", "Normal", 40, 29),
      topic("TYT", "Fizik", "Rahat", 40, 34),
    ];
    const daily = tekrarRows(20, "Matematik", "Takılı");
    const plan = E.buildDailyPlan(topics, daily, [], [], [], S, [], date);
    const hit = plan.slots.some(
      (s: any) => s.subject === "Matematik" && s.topic === "Takılı",
    );
    assert.ok(hit, "takılı konu plana girmeli");
  });

  it("takılı konu bir hafta içinde en az bir görev alır (5C boşluk sınırı)", () => {
    const topics = [
      topic("TYT", "Matematik", "Takılı", 40, 20, "2026-11-18"),
      topic("TYT", "Türkçe", "Normal", 40, 29, "2026-11-18"),
      topic("TYT", "Fizik", "Rahat", 40, 34, "2026-11-18"),
    ];
    const daily: any[] = [];
    let seen = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays("2027-01-11", i);
      const plan = E.buildDailyPlan(topics, daily, [], [], [], S, [], date);
      if (plan.slots.some((s: any) => s.topic === "Takılı")) seen += 1;
      for (const sl of plan.slots) {
        if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Konu anlatımı") continue;
        const q = Math.max(15, sl.targetQ || 15);
        daily.push({
          id: `d${daily.length}`,
          date,
          subject: sl.subject,
          topic: sl.topic,
          kind: sl.kind,
          minutes: sl.minutes,
          questions: sl.kind === "Yanlış analizi" ? null : q,
          correct: sl.kind === "Yanlış analizi" ? null : Math.round(q * 0.5),
          wrong: null,
          note: "",
          topicRefs: [`${sl.exam}|${sl.subject}|${sl.topic}`],
          origin: "session",
        });
      }
    }
    assert.ok(seen >= 1, "takılı konu 7 günde hiç görev almadı");
  });
});

describe("günlük tavan denge sıralamasıyla", () => {
  it("20 zayıf/gecikmiş konuda plan 8'i aşmaz, pazar 5'i aşmaz", () => {
    const subjects = ["Matematik", "Türkçe", "Fizik", "Kimya", "Biyoloji"];
    const topics = Array.from({ length: 20 }, (_, i) =>
      topic("TYT", subjects[i % 5], `Konu ${i}`, 20, 10, "2027-01-08"),
    );
    const monday = E.buildDailyPlan(topics, [], [], [], [], S, [], "2027-01-11");
    assert.ok(monday.slots.length <= 8, `8 aşıldı: ${monday.slots.length}`);
    assert.equal(monday.slots.length, 8);
    const sunday = E.buildDailyPlan(topics, [], [], [], [], S, [], "2027-01-10");
    assert.ok(sunday.slots.length <= 5, `pazar 5 aşıldı: ${sunday.slots.length}`);
  });
});
