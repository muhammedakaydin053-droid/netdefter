/**
 * Günlük görev tavanı — KESİN 8 (pazar 5).
 *
 * Faz 5F'de ölçüldü: `tasks.length > 8` kontrolü 8 görev varken 9. görevi de
 * ekliyordu (%50 başarı senaryosunda 58 günde 9 görev). Tavan artık hem
 * `addTask` içinde, hem 2. geçişte (doğrudan `tasks`'a ekleyen yer), hem de
 * yerleştirmede (deneme dahil `slots`) uygulanır.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let E: any, S: any, curriculum: any[];

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  S = (await server.ssrLoadModule("/src/lib/smart/types.ts")).DEFAULT_SETTINGS;
  curriculum = (await server.ssrLoadModule("/src/data/curriculum.json")).default;
});

after(async () => {
  await server?.close();
});

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(iso + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const weekdayOf = (iso: string) => new Date(iso + "T12:00:00Z").getUTCDay();

/** Başlamış, gecikmiş ve zayıf konular: tekrar/kurtarma adayı bol. */
function weakTopics(n = 20) {
  const subjects = ["Matematik", "Türkçe", "Fizik", "Kimya", "Biyoloji"];
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    exam: "TYT" as const,
    subject: subjects[i % subjects.length],
    topic: `Konu ${i}`,
    subtopic: "-",
    status: "Çalışıyorum" as const,
    total: 20,
    correct: 10,
    wrong: 10,
    lastStudy: "2027-01-08",
    reviewDate: "2026-12-25",
    source: "",
    note: "",
  }));
}

describe("günlük görev tavanı (8 / pazar 5)", () => {
  it("aday kalabalığında normal günde tam 8 görev yerleşir, 9. eklenmez", () => {
    const date = "2027-01-11"; // pazartesi, 480 dk bütçe
    assert.equal(weekdayOf(date), 1);
    const plan = E.buildDailyPlan(weakTopics(20), [], [], [], [], S, [], date);
    assert.ok(plan.slots.length <= 8, `8'i aştı: ${plan.slots.length}`);
    assert.equal(plan.slots.length, 8, "tavanın gerçekten bağladığı gün 8 görev olmalı");
  });

  it("pazar günü 5 görevi aşmaz", () => {
    const date = "2027-01-10"; // pazar
    assert.equal(weekdayOf(date), 0);
    const plan = E.buildDailyPlan(weakTopics(20), [], [], [], [], S, [], date);
    assert.ok(plan.slots.length <= 5, `pazar 5'i aştı: ${plan.slots.length}`);
  });

  it("boş durumda tavan boşa çalışmaz (görev sayısı 8'in altında)", () => {
    const date = "2026-11-21"; // cumartesi, yeni konu fazı
    const plan = E.buildDailyPlan([], [], [], [], [], S, [], date);
    assert.ok(plan.slots.length < 8);
  });
});

describe("tavan — 60 günlük akış", () => {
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

  it("hiçbir gün 8'i (pazar 5'i) aşmaz; tavan en az bir gün gerçekten bağlar", () => {
    let topics: any[] = seed();
    const daily: any[] = [];
    let seq = 0;
    let maxNormal = 0;
    let maxSunday = 0;
    let hit8 = 0;

    const apply = (date: string, exam: string, subject: string, topic: string, kind: string, q: number | null, c: number | null) => {
      const ids = new Set(
        topics.filter((t) => t.exam === exam && t.subject === subject && t.topic === topic).map((t) => t.id),
      );
      if (!ids.size) return;
      if (kind === "Konu anlatımı") {
        topics = topics.map((t) => (ids.has(t.id) && t.status === "Başlamadım" ? { ...t, status: "Çalışıyorum", lastStudy: date } : t));
      } else if (q != null && c != null) {
        topics = topics.map((t) => {
          if (!ids.has(t.id)) return t;
          const total = (t.total ?? 0) + q;
          const correct = (t.correct ?? 0) + c;
          return {
            ...t,
            total,
            correct,
            wrong: (t.wrong ?? 0) + (q - c),
            lastStudy: date,
            status: total >= 15 && correct / total >= 0.7 ? "Bitti" : t.status,
          };
        });
      }
      daily.push({
        id: `d${seq++}`,
        date,
        subject,
        topic,
        kind,
        minutes: 55,
        questions: q,
        correct: c,
        wrong: q == null || c == null ? null : q - c,
        note: "",
        topicRefs: [`${exam}|${subject}|${topic}`],
        origin: "session",
      });
    };

    for (let i = 0; i < 60; i++) {
      const date = addDays("2026-11-25", i);
      const plan = E.buildDailyPlan(topics, daily, [], [], [], S, [], date);
      const n = plan.slots.length;
      if (weekdayOf(date) === 0) maxSunday = Math.max(maxSunday, n);
      else maxNormal = Math.max(maxNormal, n);
      if (n === 8) hit8 += 1;
      assert.ok(n <= 8, `${date}: ${n} görev (tavan 8)`);
      if (weekdayOf(date) === 0) assert.ok(n <= 5, `${date} (pazar): ${n} görev (tavan 5)`);

      for (const sl of plan.slots) {
        if (!sl.exam || sl.kind === "Deneme") continue;
        if (sl.kind === "Konu anlatımı") {
          apply(date, sl.exam, sl.subject, sl.topic, sl.kind, null, null);
          continue;
        }
        if (sl.kind === "Yanlış analizi") continue;
        const q = Math.max(15, sl.targetQ || 15);
        apply(date, sl.exam, sl.subject, sl.topic, sl.kind, q, Math.round(q * 0.5));
      }
    }

    assert.equal(maxNormal, 8, "tavan en az bir normal günde bağlamalı");
    assert.ok(maxSunday <= 5);
    assert.ok(hit8 > 0, "8 görevli gün hiç oluşmadı — test sınırı denetlemiyor");
  });
});
