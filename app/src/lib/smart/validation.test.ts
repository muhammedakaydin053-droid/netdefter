/**
 * Doğrulama ve değerlendirme düzeltmelerinin regresyon testleri.
 *
 * Saf modüller (`calc`, `progress`) `node --test` ile doğrudan yüklenir;
 * `@/` takma adı kullanan modüller (`stats`, `engine`, `roadmap`) `vite`
 * üzerinden yüklenir. Bu dosya ikisini birlikte çalıştırır.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";
import {
  blankOf,
  countsIssue,
  decideIntInput,
  examCountsIssue,
  examNetNote,
  examRowIssues,
  examRowWarnings,
  isCompleteExam,
  netOf,
  parseIntInput,
  parseExamCountInput,
  pctOf,
  sanitizeCounts,
  aggregateTopicCounts,
  clampTopicPatch,
  topicCounts,
  topicCountsRule,
  AYT_LIMITS,
  INVALID_COUNT_MESSAGE,
  TYT_LIMITS,
} from "../calc.ts";
import { learningStage, explainStage } from "./progress.ts";

let server: ViteDevServer;
let S: any, E: any, R: any, L: any, ST: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/stats.ts");
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  R = await server.ssrLoadModule("/src/data/roadmap.ts");
  L = await server.ssrLoadModule("/src/lib/topic-link.ts");
  ST = await server.ssrLoadModule("/src/lib/store.ts");
});
after(async () => { await server?.close(); });

const row = (o: any = {}) => ({
  id: "x", exam: "TYT", subject: "Matematik", topic: "T", subtopic: "S",
  status: "Çalışıyorum", total: null, correct: null, wrong: null,
  lastStudy: "", reviewDate: "", source: "", note: "", ...o,
});

describe("calc — güvenli sayı yardımcıları", () => {
  it("negatif ve sonsuz değerleri null'a indirger", () => {
    assert.deepEqual(sanitizeCounts(-5, 3, 2), { total: null, correct: null, wrong: null });
    assert.deepEqual(sanitizeCounts(Infinity, 3, 2), { total: null, correct: null, wrong: null });
  });

  it("total=0 iken doğru/yanlış tutmaz", () => {
    assert.deepEqual(sanitizeCounts(0, 5, 2), { total: 0, correct: null, wrong: null });
  });

  it("correct+wrong>total ise doğruya öncelik verip kırpar", () => {
    assert.deepEqual(sanitizeCounts(40, 41, 0), { total: 40, correct: 40, wrong: 0 });
    assert.deepEqual(sanitizeCounts(40, 30, 15), { total: 40, correct: 30, wrong: 10 });
  });

  it("pctOf asla %100'ü aşmaz", () => {
    assert.equal(pctOf(41, 40), 1);
    assert.equal(pctOf(100, 40), 1);
    assert.equal(pctOf(-3, 10), 0);
    assert.equal(pctOf(5, 0), null);
  });

  it("blankOf negatif olamaz", () => {
    assert.equal(blankOf(10, 8, 5), 0);
    assert.equal(blankOf(10, -3, 2), 8);
  });

  it("netOf negatif doğruyu 0 sayar", () => {
    assert.equal(netOf(-5, 2), -0.5);
    assert.equal(netOf(8, -2), 8);
  });

  it("countsIssue geçersiz durumları bildirir", () => {
    assert.ok(countsIssue(40, 41, 0));
    assert.ok(countsIssue(-1, 0, 0));
    assert.ok(countsIssue(0, 1, 0));
    assert.ok(countsIssue(null, 1, 0));
    assert.equal(countsIssue(40, 20, 0), null);
    assert.equal(countsIssue(40, 40, 0), null);
  });

  it("clampTopicPatch yalnızca düzenlenen alanı düzeltir", () => {
    // Sadece 'correct' girildi: wrong kırpılır, total'a dokunulmaz.
    assert.deepEqual(clampTopicPatch({ total: 40, correct: 20, wrong: 0 }, { correct: 41 }), { total: 40, correct: 40, wrong: 0 });
    // İlgisiz alan güncellemesi mevcut (geçersiz) kaydı değiştirmez.
    assert.deepEqual(clampTopicPatch({ total: 40, correct: 41, wrong: 0 }, { note: "x" } as any), { total: 40, correct: 41, wrong: 0 });
    // Negatif yeni değer null olur.
    assert.deepEqual(clampTopicPatch({ total: 40, correct: 20, wrong: 0 }, { correct: -3 }), { total: 40, correct: null, wrong: 0 });
  });
});

describe("İstenen senaryolar — topicDerived", () => {
  const cases: [number | null, number | null, number | null, number | null, number | null, number | null][] = [
    // total, correct, wrong, beklenen net, beklenen blank, beklenen pct
    [40, 20, 0, 20, 20, 0.5],
    [40, 40, 0, 40, 0, 1],
    [40, 41, 0, 40, 0, 1],          // geçersiz: 40'a kırpılır
    [40, 30, 15, 27.5, 0, 0.75],   // geçersiz: yanlış 10'a kırpılır
    [40, 0, 0, 0, 40, 0],
    [40, -5, 0, 0, 40, 0],          // negatif: 0
  ];
  for (const [total, correct, wrong, net, blank, pct] of cases) {
    it(`${total}/${correct}/${wrong} → net=${net}, boş=${blank}, yüzde=${pct}`, () => {
      const d = S.topicDerived(row({ total, correct, wrong }));
      assert.equal(d.net, net);
      assert.equal(d.blank, blank);
      assert.equal(d.pct, pct);
    });
  }
});

describe("Öğrenme aşaması — geçersiz veri", () => {
  it("40/41 'Bitti' öğrenildi SAYILMAZ", () => {
    assert.equal(learningStage({ status: "Bitti", total: 40, correct: 41 }), "temel-soru");
    assert.equal(explainStage({ status: "Bitti", total: 40, correct: 41 }).mastered, false);
  });
  it("40/40 'Bitti' öğrenildi sayılır (geçerli)", () => {
    assert.equal(learningStage({ status: "Bitti", total: 40, correct: 40 }), "ogrenildi");
  });
  it("negatif doğru öğrenildi sayılmaz", () => {
    assert.equal(learningStage({ status: "Bitti", total: 40, correct: -5 }), "temel-soru");
  });
  it("40/30/15 (doğru+yanlış>toplam) öğrenildi SAYILMAZ", () => {
    assert.equal(learningStage({ status: "Bitti", total: 40, correct: 30, wrong: 15 }), "temel-soru");
    assert.equal(explainStage({ status: "Bitti", total: 40, correct: 30, wrong: 15 }).mastered, false);
    assert.equal(explainStage({ status: "Bitti", total: 40, correct: 30, wrong: 15 }).invalid, true);
  });
  it("40/30/10 (doğru+yanlış=toplam) geçerlidir ve öğrenildi sayılır", () => {
    assert.equal(learningStage({ status: "Bitti", total: 40, correct: 30, wrong: 10 }), "ogrenildi");
  });
  it("explainStage.mastered her girdide learningStage ile tutarlı", () => {
    for (const total of [null, 0, 10, 15, 40, -5]) {
      for (const correct of [null, 0, 5, 15, 40, 41, -3]) {
        for (const status of ["Başlamadım", "Çalışıyorum", "Bitti", "Tekrar Gerekli"]) {
          const r = { status, total, correct };
          assert.equal(
            explainStage(r).mastered,
            learningStage(r) === "ogrenildi",
            `tutarsız: ${status} ${correct}/${total}`,
          );
        }
      }
    }
  });
  it("geçersiz açıklamada '41/40' ifadesi geçmez", () => {
    const ex = explainStage({ status: "Bitti", total: 40, correct: 41 });
    assert.ok(!ex.summary.includes("41/40"), ex.summary);
    assert.ok(ex.summary.includes("Geçersiz"));
  });
});

describe("Sağlık — boş lastStudy artık cezalandırılmaz", () => {
  it("lastStudy boş + %100 başarı → 'iyi' (önce 'zayif'ti)", () => {
    assert.equal(
      E.topicHealth({ total: 40, correct: 40, wrong: 0, lastStudy: "", status: "Çalışıyorum" }, []),
      "iyi",
    );
  });
  it("lastStudy eski + %100 başarı → tazelik cezası korunur", () => {
    assert.equal(
      E.topicHealth({ total: 40, correct: 40, wrong: 0, lastStudy: "2026-01-01", status: "Bitti" }, [], "2026-11-03"),
      "zayif",
    );
  });
  it("ilgisiz günlük kayıtları trendi etkilemez (topic eşleşmesi)", () => {
    const base = { total: 10, correct: 5, wrong: 5, lastStudy: "2026-11-02", status: "Çalışıyorum", topic: "Türev" };
    const unrelated = [
      { id: "d1", date: "2026-11-03", subject: "Fizik", topic: "Başka", kind: "Soru çözümü", minutes: 30, questions: 20, correct: 18, wrong: 2, note: "" },
      { id: "d2", date: "2026-11-02", subject: "Kimya", topic: "Yine", kind: "Soru çözümü", minutes: 30, questions: 20, correct: 2, wrong: 18, note: "" },
    ];
    assert.equal(E.topicHealth(base, unrelated, "2026-11-03"), E.topicHealth(base, [], "2026-11-03"));
  });
  it("geçersiz veri sağlığı 'iyi' yapamaz", () => {
    assert.notEqual(
      E.topicHealth({ total: 40, correct: 41, wrong: 0, lastStudy: "2026-11-02", status: "Bitti" }, [], "2026-11-03"),
      "iyi",
    );
  });
});

describe("Sağlık — trend yönü ve trend girdisi (Faz 10.57-A)", () => {
  const TODAY = "2026-12-05";
  const base = { total: 20, correct: 15, wrong: 5, lastStudy: "2026-11-28", status: "Bitti", topic: "Kümeler" };
  const dRow = (o: any) => ({
    id: "d", date: "2026-11-20", subject: "Matematik", topic: "Kümeler",
    kind: "Soru çözümü", minutes: 40, questions: 10, correct: 9, wrong: 1, note: "", ...o,
  });
  const h = (daily: any[]) => E.topicHealth(base, daily, TODAY);

  it("iyileşen oran (0.2 → 0.9) pozitif trend üretir ve sağlığı yükseltir", () => {
    const improving = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 2, wrong: 8 }), dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    assert.equal(h(improving), "orta");
    assert.notEqual(h(improving), h([]));
  });

  it("kötüleşen oran (0.9 → 0.2) negatif trend üretir ve sağlığı düşürür", () => {
    const declining = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 9, wrong: 1 }), dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 2, wrong: 8 })];
    assert.equal(h(declining), "zayif");
    assert.notEqual(h(declining), h([dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 2, wrong: 8 }), dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })]));
  });

  it("questions = 0 olan kayıt trendi değiştirmez", () => {
    const only = [dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    const withZero = [dRow({ id: "a", date: "2026-11-20", questions: 0, correct: 0, wrong: 0 }), ...only];
    assert.equal(h(withZero), h(only));
  });

  it("soru içermeyen konu anlatımı kaydı trendi değiştirmez", () => {
    const only = [dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    const withLecture = [dRow({ id: "a", date: "2026-11-20", kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null }), ...only];
    assert.equal(h(withLecture), h(only));
  });

  it("yanlış analizi kaydı trendi değiştirmez", () => {
    const only = [dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    const withAnalysis = [dRow({ id: "a", date: "2026-11-20", kind: "Yanlış analizi", minutes: 30, questions: 10, correct: 0, wrong: 10 }), ...only];
    assert.equal(h(withAnalysis), h(only));
  });

  it("yalnızca Soru çözümü ve Tekrar türleri hesaba katılır", () => {
    const only = [dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    const withMock = [dRow({ id: "a", date: "2026-11-20", kind: "Deneme", minutes: 180, questions: 40, correct: 4, wrong: 36 }), ...only];
    assert.equal(h(withMock), h(only));
    const withRepeat = [dRow({ id: "a", date: "2026-11-20", kind: "Tekrar", minutes: 55, questions: 10, correct: 2, wrong: 8 }), ...only];
    assert.notEqual(h(withRepeat), h(only));
  });

  it("aynı günün kayıtları soru sayısına göre birleştirilir (ağırlıklı oran)", () => {
    const rows = [
      dRow({ id: "a", date: "2026-11-20", questions: 40, correct: 36, wrong: 4 }),
      dRow({ id: "b", date: "2026-11-20", questions: 4, correct: 1, wrong: 3 }),
      dRow({ id: "c", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 }),
    ];
    const preMerged = [dRow({ id: "m", date: "2026-11-20", questions: 44, correct: 37, wrong: 7 }), dRow({ id: "c", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    assert.equal(h(rows), h(preMerged));
    // Aritmetik ortalama alınsaydı (0.9+0.25)/2 = 0.575 → trend 0.325 → 'orta' olurdu.
    assert.equal(h(rows), "zayif");
  });

  it("aynı kayıtların farklı sıraları aynı sonucu verir", () => {
    const rows = [
      dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 5, wrong: 5 }),
      dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 }),
      dRow({ id: "c", date: "2026-11-28", questions: 10, correct: 2, wrong: 8 }),
    ];
    const variants = [[...rows], [rows[2], rows[0], rows[1]], [rows[1], rows[2], rows[0]], [...rows].reverse()];
    for (const v of variants) assert.equal(h(v), h(rows));
  });

  it("farklı günler doğru tarih sırasıyla işlenir", () => {
    const ascending = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 2, wrong: 8 }), dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 })];
    const descending = [ascending[1], ascending[0]];
    assert.equal(h(descending), h(ascending));
    assert.equal(h(descending), "orta");
  });

  it("uygun kayıt yoksa boş veri davranışı korunur", () => {
    const ineligible = [
      dRow({ id: "a", date: "2026-11-20", kind: "Konu anlatımı", questions: null, correct: null, wrong: null }),
      dRow({ id: "b", date: "2026-11-21", kind: "Yanlış analizi", questions: 10, correct: 0, wrong: 10 }),
      dRow({ id: "c", date: "2026-11-22", questions: 0, correct: 0, wrong: 0 }),
    ];
    assert.equal(h(ineligible), h([]));
  });

  it("health eşikleri ve diğer skor bileşenleri değişmedi", () => {
    // trend 0 (sabit oran) skoru değiştirmez
    const flat = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 6, wrong: 4 }), dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 6, wrong: 4 })];
    assert.equal(h(flat), h([]));
    // boş lastStudy + %100 başarı → iyi
    assert.equal(E.topicHealth({ total: 40, correct: 40, wrong: 0, lastStudy: "", status: "Çalışıyorum" }, []), "iyi");
    // az soru (tt < 10) cezası korunur
    assert.equal(E.topicHealth({ total: 5, correct: 3, wrong: 2, lastStudy: "", status: "Çalışıyorum" }, []), "kritik");
  });
});

describe("Eksik başarı verisi (Faz 10.57-C)", () => {
  const TODAY = "2026-12-05";
  const base = { total: 20, correct: 15, wrong: 5, lastStudy: "2026-11-28", status: "Bitti", topic: "Kümeler" };
  const dRow = (o: any) => ({
    id: "d", date: "2026-11-20", subject: "Matematik", topic: "Kümeler",
    kind: "Soru çözümü", minutes: 40, questions: 10, correct: 9, wrong: 1, note: "", ...o,
  });
  const h = (daily: any[]) => E.topicHealth(base, daily, TODAY);
  const later = dRow({ id: "b", date: "2026-11-28", questions: 10, correct: 9, wrong: 1 });
  const totals = (rows: any[]) => S.dailyTotals(rows, "2026-11-01", "2026-12-31");

  it("correct=null ve wrong=null → trend ölçümüne girmez", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: null, wrong: null }), later];
    assert.equal(h(rows), h([later]));
  });

  it("correct=null, wrong=3, questions=10 → doğru 7 olarak türetilir", () => {
    const derived = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: null, wrong: 3 }), later];
    const explicit = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 7, wrong: 3 }), later];
    assert.equal(h(derived), h(explicit));
    assert.notEqual(h(derived), h([later]));
    assert.equal(h(derived), "orta");
  });

  it("correct=null, wrong=3, questions=null → trendde ve nette bilinmeyen olarak dışlanır", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: null, correct: null, wrong: 3 }), later];
    assert.equal(h(rows), h([later]));
    assert.equal(totals([rows[0]]).net, 0);
    assert.equal(totals([rows[0]]).count, 1);
  });

  it("correct=null, wrong=3, questions=2 → tutarsız, türetme yapılmaz", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: 2, correct: null, wrong: 3 }), later];
    assert.equal(h(rows), h([later]));
    assert.equal(totals([rows[0]]).net, 0);
  });

  it("correct=0, wrong=10, questions=10 → gerçek sıfır başarı korunur", () => {
    const real = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 0, wrong: 10 }), later];
    assert.notEqual(h(real), h([later]));
    assert.equal(h(real), "iyi");
    assert.equal(totals([real[0]]).net, -2.5);
  });

  it("tam dolu geçerli kayıtların trend ve net sonuçları değişmez", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: 5, wrong: 5 }), later];
    assert.equal(h(rows), "orta");
    assert.equal(totals(rows).net, 12.5); // (5-5/4) + (9-1/4) = 3.75 + 8.75
  });

  it("aynı gün birleştirme, türetilmiş doğruyla birlikte korunur", () => {
    const rows = [
      dRow({ id: "a", date: "2026-11-20", questions: 40, correct: 36, wrong: 4 }),
      dRow({ id: "b", date: "2026-11-20", questions: 4, correct: null, wrong: 1 }),
      later,
    ];
    const preMerged = [dRow({ id: "m", date: "2026-11-20", questions: 44, correct: 39, wrong: 5 }), later];
    assert.equal(h(rows), h(preMerged));
  });

  it("eksik başarılı satır soru ve süre toplamlarını etkilemez", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: null, wrong: null, minutes: 40 })];
    const t = totals(rows);
    assert.equal(t.questions, 10);
    assert.equal(t.minutes, 40);
    assert.equal(t.net, 0);
  });

  it("türetilebilen yanlış-only satır nette doğru katkıyı verir", () => {
    const rows = [dRow({ id: "a", date: "2026-11-20", questions: 10, correct: null, wrong: 3 })];
    assert.equal(totals(rows).net, 6.25); // (10-3) - 3/4
  });
});

describe("Sağlık tarihi — aggregateHealth/rankTopics (Faz 10.57-D)", () => {
  const DATES = ["2026-11-26", "2026-12-26", "2027-01-26", "2027-02-26", "2027-03-26", "2027-04-26", "2027-05-24"];
  const topicRow = (o: any = {}) => ({
    id: "k1", exam: "TYT", subject: "Matematik", topic: "Kümeler", subtopic: "Kümeler",
    status: "Bitti", total: 20, correct: 15, wrong: 5, lastStudy: "2026-11-20",
    reviewDate: "2027-06-01", source: "", note: "", ...o,
  });
  const daily = [
    { id: "d1", date: "2026-11-10", subject: "Matematik", topic: "Kümeler", kind: "Soru çözümü", minutes: 40, questions: 10, correct: 4, wrong: 6, note: "" },
    { id: "d2", date: "2026-11-20", subject: "Matematik", topic: "Kümeler", kind: "Soru çözümü", minutes: 40, questions: 10, correct: 9, wrong: 1, note: "" },
  ];
  const base = { total: 20, correct: 15, wrong: 5, lastStudy: "2026-11-20", status: "Bitti", topic: "Kümeler" };
  const topics = [topicRow()];
  const health = (d: string) => E.topicHealth(base, daily, d);

  it("aggregateHealth aynı tarihte topicHealth ile tutarlı sonuç verir", () => {
    for (const d of DATES) {
      assert.equal(E.aggregateHealth(topics, daily, "TYT", "Matematik", "Kümeler", d), health(d), d);
    }
  });

  it("tarih ilerledikçe sağlık sabit kalmaz (tazelik cezası uygulanır)", () => {
    assert.equal(health("2026-11-26"), "orta");
    for (const d of DATES.slice(1)) assert.equal(health(d), "zayif", d);
  });

  it("rankTopics gelecek tarihte doğru tazelik puanını kullanır", () => {
    for (const d of DATES) {
      const r = E.rankTopics(topics, daily, [], d).find((x: any) => x.topic === "Kümeler");
      assert.equal(r?.health, health(d), d);
    }
    assert.equal(E.rankTopics(topics, daily, [], "2027-03-26").find((x: any) => x.topic === "Kümeler")?.health, "zayif");
  });

  it("dueReviews zayıf konuyu doğru tarihli sağlıkla aday gösterir", () => {
    // 2026-11-26: sağlık 'orta', reviewDate gelecekte → aday değil
    assert.equal(E.dueReviews(topics, daily, "2026-11-26").find((r: any) => r.topic === "Kümeler"), undefined);
    // 2027-03-26: sağlık 'zayif' → zayıf performans adayı
    const rec = E.dueReviews(topics, daily, "2027-03-26").find((r: any) => r.topic === "Kümeler");
    assert.ok(rec);
    assert.match(rec.reason, /zayıf performans/);
    assert.equal(rec.suggestedQ, 25);
  });

  it("aynı gün için sonuç deterministiktir", () => {
    assert.deepEqual(E.dueReviews(topics, daily, "2027-03-26"), E.dueReviews(topics, daily, "2027-03-26"));
    assert.deepEqual(E.rankTopics(topics, daily, [], "2027-03-26"), E.rankTopics(topics, daily, [], "2027-03-26"));
  });

  it("gelecek penceresi (1/7/14/21/30. gün) her günün kendi tarihiyle hesaplanır", () => {
    const addDays = (iso: string, k: number) => new Date(Date.parse(iso + "T12:00:00Z") + k * 86400000).toISOString().slice(0, 10);
    for (const k of [1, 7, 14, 21, 30]) {
      const d = addDays("2027-01-01", k - 1);
      const r = E.rankTopics(topics, daily, [], d).find((x: any) => x.topic === "Kümeler");
      assert.equal(r?.health, health(d), `gun ${k} (${d})`);
      assert.equal(r?.health, "zayif", `gun ${k} (${d})`);
    }
    // Gerçek gün varsayımına dayanmadan: tarih parametresi sonucu değiştirmeli
    assert.equal(E.aggregateHealth(topics, daily, "TYT", "Matematik", "Kümeler", "2026-11-26"), "orta");
    assert.equal(E.aggregateHealth(topics, daily, "TYT", "Matematik", "Kümeler", "2027-01-01"), "zayif");
  });
});

describe("Bilinmeyen başarı — TopicRow (Faz 10.57-E.1)", () => {
  const base = (o: any = {}) => ({
    id: "t1", exam: "TYT", subject: "Biyoloji", topic: "Kalıtım", subtopic: "Kalıtım",
    status: "Bitti", total: 20, correct: 15, wrong: 5, lastStudy: "2026-12-20",
    reviewDate: "2026-12-25", source: "", note: "", ...o,
  });
  const TODAY = "2026-12-21"; // tazelik cezası yok

  it("sekiz sayaç durumu tek kurala göre yorumlanır", () => {
    const cases: [string, any, any][] = [
      // [ad, girdi, beklenen]
      ["20/null/5", { total: 20, correct: null, wrong: 5 },
        { success: null, net: null, blank: null, known: false, invalid: false }],
      ["20/null/null", { total: 20, correct: null, wrong: null },
        { success: null, net: null, blank: null, known: false, invalid: false }],
      ["20/15/5", { total: 20, correct: 15, wrong: 5 },
        { success: 0.75, net: 13.75, blank: 0, known: true, invalid: false }],
      ["20/0/20", { total: 20, correct: 0, wrong: 20 },
        { success: 0, net: -5, blank: 0, known: true, invalid: false }],
      ["20/25/0", { total: 20, correct: 25, wrong: 0 },
        { success: 1, net: 20, blank: 0, known: true, invalid: true }],
      ["20/null/25", { total: 20, correct: null, wrong: 25 },
        { success: 0, net: -5, blank: 0, known: false, invalid: true }],
      ["0/null/null", { total: 0, correct: null, wrong: null },
        { success: null, net: null, blank: null, known: false, invalid: false }],
      ["null/10/5", { total: null, correct: 10, wrong: 5 },
        { success: null, net: null, blank: null, known: false, invalid: true }],
    ];
    for (const [name, input, exp] of cases) {
      const c = topicCounts(input);
      assert.equal(c.success, exp.success, `${name} success`);
      assert.equal(c.net, exp.net, `${name} net`);
      assert.equal(c.blank, exp.blank, `${name} blank`);
      assert.equal(c.known, exp.known, `${name} known`);
      assert.equal(c.invalid, exp.invalid, `${name} invalid`);
    }
  });

  it("doğru sayısı bilinmiyorsa yanlıştan türetilmez (konu modeli)", () => {
    const c = topicCounts({ total: 20, correct: null, wrong: 5 });
    assert.equal(c.correct, null);
    assert.equal(c.success, null);
  });

  it("topicDerived bilinmeyen alanları null döndürür (UI '—')", () => {
    const unknown = S.topicDerived(base({ correct: null }));
    assert.deepEqual(unknown, { blank: null, net: null, pct: null });
    const valid = S.topicDerived(base());
    assert.deepEqual(valid, { blank: 0, net: 13.75, pct: 0.75 });
    const zero = S.topicDerived(base({ correct: 0, wrong: 20 }));
    assert.equal(zero.pct, 0); // gerçek %0 korunur
  });

  it("topicAggregates bilinmeyen başarıyı %0 saymaz; bilineni korur", () => {
    const unknown = S.topicAggregates([base({ correct: null })])[0];
    assert.equal(unknown.success, null);
    assert.equal(unknown.net, null);
    assert.equal(unknown.blank, null);
    const valid = S.topicAggregates([base()])[0];
    assert.equal(valid.success, 0.75);
    assert.equal(valid.net, 13.75);
    assert.equal(valid.blank, 0);
    const mixed = S.topicAggregates([
      base({ id: "a", subtopic: "a" }),
      base({ id: "b", subtopic: "b", correct: null }),
    ])[0];
    assert.equal(mixed.success, null);
  });

  it("hiç veri girilmemiş alt konu toplamı 'bilinmiyor' yapmaz", () => {
    const empty = base({ id: "b", subtopic: "b", total: null, correct: null, wrong: null });
    const agg = S.topicAggregates([base({ id: "a", subtopic: "a" }), empty])[0];
    assert.equal(agg.success, 0.75);
    assert.equal(agg.net, 13.75);
    assert.equal(agg.blank, 0);
    assert.equal(
      E.aggregateHealth([base({ id: "a", subtopic: "a" }), empty], [], "TYT", "Biyoloji", "Kalıtım", TODAY),
      "zayif",
    );
  });

  it("topicHealth bilinmeyen başarıyı kritik/zayif saymaz", () => {
    assert.equal(E.topicHealth(base({ correct: null }), [], TODAY), "orta");
    assert.equal(E.topicHealth(base({ correct: null, wrong: null }), [], TODAY), "orta");
    assert.equal(E.topicHealth(base(), [], TODAY), "zayif"); // mevcut formül korunur
    assert.equal(E.aggregateHealth([base({ correct: null })], [], "TYT", "Biyoloji", "Kalıtım", TODAY), "orta");
  });

  it("bilinmeyen başarı mastery vermez; bilinen veri değişmez", () => {
    assert.equal(learningStage(base({ correct: null })), "temel-soru");
    assert.equal(learningStage(base()), "ogrenildi");
    assert.equal(learningStage(base({ total: 20, correct: 0, wrong: 20 })), "temel-soru");
    assert.equal(learningStage(base({ total: 20, correct: 25, wrong: 0 })), "temel-soru"); // geçersiz
  });

  it("bilinmeyen başarı AYT biyoloji kapısını açmaz", () => {
    assert.equal(R.aytUnlocks([base({ correct: null })]).bio.ready, false);
    assert.equal(R.aytUnlocks([base()]).bio.ready, true);
  });

  it("bilinmeyen başarı AYT deneme kapsamını tamamlamaz", () => {
    const ayt = base({ id: "a1", exam: "AYT", topic: "Sinir Sistemi", subtopic: "Sinir Sistemi" });
    assert.equal(R.aytMockStatus([base(), ayt], [], []).coverage, 1);
    assert.equal(R.aytMockStatus([base(), { ...ayt, correct: null }], [], []).coverage, 0);
  });

  it("aynı girdi deterministik sonuç verir", () => {
    assert.deepEqual(topicCounts({ total: 20, correct: null, wrong: 5 }), topicCounts({ total: 20, correct: null, wrong: 5 }));
    assert.deepEqual(S.topicDerived(base({ correct: null })), S.topicDerived(base({ correct: null })));
  });
});

describe("Toplama tutarlılığı — examBlock / subjectProgress / topicAggregates (Faz 10.57-E.2)", () => {
  const row = (o: any = {}) => ({
    id: "r1", exam: "TYT", subject: "Matematik", topic: "Konu A", subtopic: "-",
    status: "Bitti", total: 20, correct: 15, wrong: 5, lastStudy: "", reviewDate: "",
    source: "", note: "", ...o,
  });
  const agg = (rows: any[]) => aggregateTopicCounts(rows);
  const tytMat = (topics: any[]) => S.subjectProgress(topics).find((x: any) => x.exam === "TYT" && x.subject === "Matematik");

  it("1) geçerli 20/15/5 — üç tüketici aynı sonucu verir", () => {
    const rows = [row()];
    const a = agg(rows);
    assert.deepEqual(a, { total: 20, correct: 15, wrong: 5, success: 0.75, net: 13.75, blank: 0, known: true });
    const eb = S.examBlock(rows, "TYT");
    assert.equal(eb.success, 0.75);
    assert.equal(eb.net, 13.75);
    assert.equal(eb.blank, 0);
    assert.equal(eb.totalQ, 20);
    assert.equal(eb.correct, 15);
    assert.equal(eb.wrong, 5);
    assert.equal(tytMat(rows).success, 0.75);
    const ta = S.topicAggregates(rows)[0];
    assert.equal(ta.success, 0.75);
    assert.equal(ta.net, 13.75);
    assert.equal(ta.blank, 0);
  });

  it("2) bilinmeyen 20/null/5 — başarı/net/boş bilinmiyor, ham sayaçlar korunur", () => {
    const rows = [row({ correct: null })];
    const a = agg(rows);
    assert.deepEqual(a, { total: 20, correct: 0, wrong: 5, success: null, net: null, blank: null, known: false });
    const eb = S.examBlock(rows, "TYT");
    assert.equal(eb.success, null);
    assert.equal(eb.net, null);
    assert.equal(eb.blank, null);
    assert.equal(eb.totalQ, 20);
    assert.equal(eb.wrong, 5);
    assert.equal(tytMat(rows).success, null);
    assert.equal(S.topicAggregates(rows)[0].success, null);
  });

  it("3) bilinmeyen 20/null/null — yalnız wrong>0 koşuluna bağlı değil", () => {
    const rows = [row({ correct: null, wrong: null })];
    assert.deepEqual(agg(rows), { total: 20, correct: 0, wrong: 0, success: null, net: null, blank: null, known: false });
    assert.equal(S.examBlock(rows, "TYT").success, null);
    assert.equal(tytMat(rows).success, null);
  });

  it("4) geçerli + bilinmeyen konu — toplam bilinmiyor, konu bazında ayrışır", () => {
    const rows = [row({ id: "a", topic: "A" }), row({ id: "b", topic: "B", correct: null })];
    assert.deepEqual(agg(rows), { total: 40, correct: 15, wrong: 10, success: null, net: null, blank: null, known: false });
    const eb = S.examBlock(rows, "TYT");
    assert.equal(eb.success, null);
    assert.equal(eb.totalQ, 40);
    assert.equal(tytMat(rows).success, null);
    const aggs = S.topicAggregates(rows);
    assert.equal(aggs.find((x: any) => x.topic === "A").success, 0.75);
    assert.equal(aggs.find((x: any) => x.topic === "B").success, null);
  });

  it("5) verisiz alt konu + geçerli konu — toplam bozulmaz", () => {
    const rows = [row({ id: "a", subtopic: "a" }), row({ id: "b", subtopic: "b", total: null, correct: null, wrong: null })];
    assert.deepEqual(agg(rows), { total: 20, correct: 15, wrong: 5, success: 0.75, net: 13.75, blank: 0, known: true });
    assert.equal(S.examBlock(rows, "TYT").success, 0.75);
    assert.equal(S.topicAggregates(rows)[0].success, 0.75);
  });

  it("6) geçersiz 20/25/0 — kırpma/uyarı davranışı değişmez", () => {
    const rows = [row({ correct: 25, wrong: 0 })];
    assert.equal(topicCounts(rows[0]).invalid, true);
    const a = agg(rows);
    assert.equal(a.total, 20);
    assert.equal(a.correct, 20);
    assert.equal(a.success, 1);
    assert.equal(S.examBlock(rows, "TYT").success, 1);
    assert.equal(S.topicAggregates(rows)[0].success, 1);
  });

  it("7) sınav ve ders bazında ayrı toplama; progress değişmez", () => {
    const rows = [
      row({ id: "1", exam: "TYT", subject: "Matematik", topic: "M1" }),
      row({ id: "2", exam: "TYT", subject: "Fizik", topic: "F1", correct: 10, wrong: 10 }),
      row({ id: "3", exam: "AYT", subject: "Matematik", topic: "M2", correct: 18, wrong: 2 }),
    ];
    const tyt = S.examBlock(rows, "TYT");
    assert.equal(tyt.totalQ, 40);
    assert.equal(tyt.correct, 25);
    assert.equal(tyt.wrong, 15);
    assert.equal(tyt.success, 0.625);
    assert.equal(tyt.net, 21.25);
    const ayt = S.examBlock(rows, "AYT");
    assert.equal(ayt.success, 0.9);
    assert.equal(ayt.net, 17.5);
    const sp = S.subjectProgress(rows);
    const get = (exam: string, subject: string) => sp.find((x: any) => x.exam === exam && x.subject === subject);
    assert.equal(get("TYT", "Matematik").success, 0.75);
    assert.equal(get("TYT", "Fizik").success, 0.5);
    assert.equal(get("AYT", "Matematik").success, 0.9);
    assert.equal(get("TYT", "Kimya").success, null); // veri yok
    // progress ham veriye dayanır: 1 Bitti / 2 TYT Matematik yok → ayrı kontrol
    const mixed = [row({ id: "4", status: "Bitti" }), row({ id: "5", status: "Çalışıyorum", correct: null })];
    const p = S.subjectProgress(mixed).find((x: any) => x.exam === "TYT" && x.subject === "Matematik");
    assert.equal(p.progress, 0.5); // bitirme oranı bilinmeyen veriden etkilenmez
    assert.equal(p.success, null);
  });
});

describe("Kapı ortaklaşması — plan / UI / deneme (Faz 10.57-F.1)", () => {
  const DONE = { total: 20, correct: 15, wrong: 5, lastStudy: "2026-12-20" };
  const NONE = { total: null, correct: null, wrong: null, lastStudy: "" };
  const mk = (o: any) => ({
    id: o.id, exam: o.exam, subject: "Matematik", topic: o.topic, subtopic: o.topic,
    status: o.status, reviewDate: "", source: "", note: "",
    ...(o.status === "Bitti" ? DONE : NONE), ...(o.extra ?? {}),
  });
  const gate = (status: string) => R.MAT_AYT_GATE.map((n: string, i: number) => mk({ id: `g${i}`, exam: "TYT", topic: n, status }));
  const ayt = (status: string, names: string[] = ["Türev"]) => names.map((n, i) => mk({ id: `a${i}`, exam: "AYT", topic: n, status }));
  const row = (o: any) => ({
    id: o.id, date: "2027-01-05", subject: o.subject ?? "Matematik", topic: o.topic,
    kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
    ...(o.topicRefs ? { topicRefs: o.topicRefs } : {}), ...(o.topicId ? { topicId: o.topicId } : {}),
  });
  const ref = (name: string, exam = "TYT", id?: string) => row({ id: id ?? `d-${exam}-${name}`, topic: name, topicRefs: [`${exam}|Matematik|${name}`] });
  const matDone = (topics: any[], daily: any[]) => {
    const lectured = L.lecturedKeys(topics, daily);
    return {
      plan: R.aytUnlocks(topics, { daily }).mat,
      blockers: R.gateBlockers(topics, "Matematik", R.MAT_AYT_GATE, lectured).length,
    };
  };

  it("1) yalnız günlük anlatımla kapanan kapı: plan, UI ve deneme aynı sonucu verir", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım")];
    const daily = R.MAT_AYT_GATE.map((n: string) => ref(n));
    const { plan, blockers } = matDone(topics, daily);
    assert.equal(plan.ready, true);
    assert.equal(blockers, 0);
    assert.equal(R.tytMockReady(topics, [], daily), true);
    assert.equal(R.aytMockStatus(topics, [], [], daily).openGates, 1);
    // Geriye uyum: `daily` yoksa eski (statü) davranış
    assert.equal(R.aytUnlocks(topics).mat.ready, false);
    assert.equal(R.tytMockReady(topics, []), false);
    assert.equal(R.aytMockStatus(topics, [], []).openGates, 0);
  });

  it("2) yalnız TopicRow statüsü: mevcut davranış korunur (daily fark etmez)", () => {
    const topics = [...gate("Bitti"), ...ayt("Başlamadım")];
    assert.deepEqual(R.aytUnlocks(topics, { daily: [] }).mat, R.aytUnlocks(topics).mat);
    assert.equal(R.tytMockReady(topics, [], []), R.tytMockReady(topics, []));
    assert.equal(R.aytMockStatus(topics, [], [], []).openGates, 1);
  });

  it("3) karma statü + günlük: bütün çağrılar aynı anahtar kümesini kullanır", () => {
    const rows = gate("Başlamadım").map((r: any, i: number) => (i < 6 ? { ...r, status: "Bitti", ...DONE } : r));
    const topics = [...rows, ...ayt("Başlamadım")];
    const daily = R.MAT_AYT_GATE.slice(6).map((n: string) => ref(n));
    const { plan, blockers } = matDone(topics, daily);
    assert.equal(plan.done, 12);
    assert.equal(plan.ready, true);
    assert.equal(blockers, 0);
    assert.equal(R.tytMockReady(topics, [], daily), true);
    assert.equal(R.aytMockStatus(topics, [], [], daily).openGates, 1);
  });

  it("4) aynı adlı TYT/AYT konusu: yalnız AYT kaydı TYT kapısını açmaz", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Bitti", R.MAT_AYT_GATE)];
    const daily = R.MAT_AYT_GATE.map((n: string) => ref(n, "AYT"));
    assert.deepEqual(R.aytUnlocks(topics, { daily }).mat, { done: 0, total: 12, ready: false });
    assert.equal(R.tytMockReady(topics, [], daily), false);
    assert.equal(R.aytMockStatus(topics, [], [], daily).openGates, 0);
  });

  it("5) açıkça yanlış sınav kimliği karşı sınavın kapısını açmaz (F3b)", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım")];
    const daily = R.MAT_AYT_GATE.slice(0, 6).map((n: string) => ref(n, "AYT"));
    assert.deepEqual(R.aytUnlocks(topics, { daily }).mat, { done: 0, total: 12, ready: false });
    assert.equal(L.unresolvedLectures(daily, topics).length, 6);
  });

  it("6) kimliksiz ortak konu: karantina korunur (iki sınava da yazılır)", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım", R.MAT_AYT_GATE)];
    const daily = [row({ id: "amb", topic: R.MAT_AYT_GATE[0] })];
    const g = L.gateKeys(daily[0], topics);
    assert.equal(g.held, true);
    assert.equal(g.keys.length, 2);
    assert.equal(R.aytUnlocks(topics, { daily }).mat.done, 1);
  });

  it("7) yinelenen günlük kayıtlar konuyu bir kez sayar", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım")];
    const daily = [0, 1, 2].flatMap((i) => [0, 1, 2].map((k) => ref(R.MAT_AYT_GATE[i], "TYT", `d${i}-${k}`)));
    assert.equal(R.aytUnlocks(topics, { daily }).mat.done, 3);
  });

  it("8) eksik/boş kimlik: unresolved korunur, kapı açılmaz", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım")];
    const daily = [row({ id: "m", subject: "", topic: "" })];
    assert.equal(R.aytUnlocks(topics, { daily }).mat.done, 0);
    assert.equal(L.unresolvedLectures(daily, topics).length, 1);
  });

  it("9) `daily` verilmeyen eski çağrılar geriye uyumlu", () => {
    const topics = [...gate("Başlamadım"), ...ayt("Başlamadım")];
    const daily = R.MAT_AYT_GATE.map((n: string) => ref(n));
    assert.deepEqual(R.aytMockStatus(topics, [], []), R.aytMockStatus(topics, [], [], undefined));
    assert.equal(R.aytMockReady(topics, [], []), false);
    // daily verilince karar değişir (kapılar açılır)
    assert.equal(R.aytUnlocks(topics, { daily }).mat.ready, true);
  });

  it("10) kapsam %100 + openGates 0: belgelenmiş kural (s4) — ready=true, reason=null", () => {
    // AYT konusu ustalaşılmış (20/15/5 → ogrenildi), TYT kapı konularına dokunulmamış.
    // `ready` formülü kapsam alternatifini bilerek tanır: AYT'nin kendi ilerlemesi
    // %25'i geçtiyse tam AYT denemesi kapı muhasebesine takılmaz.
    const topics = [...gate("Başlamadım"), ...ayt("Bitti")];
    const st = R.aytMockStatus(topics, [], []);
    assert.equal(st.openGates, 0);
    assert.equal(st.coverage, 1);
    assert.equal(st.ready, true);
    assert.equal(st.reason, null);
  });
});

describe("AYT ön koşulu — kapı ANLATILDI ölçütüyle çalışır (Faz 5B)", () => {
  const gate = (status: string, extra: Record<string, unknown> = {}) =>
    R.MAT_AYT_GATE.map((name: string) =>
      row({ id: `TYT|Matematik|${name}|alt`, topic: name, status, ...extra }),
    );

  it("hiç anlatılmamış konu kapıyı açmaz", () => {
    const u = R.aytUnlocks(gate("Başlamadım"));
    assert.equal(u.mat.ready, false);
    assert.equal(u.mat.done, 0);
  });

  it("yalnız 'Çalışıyorum' (soru yok) kapıyı AÇAR", () => {
    // Eski kural ustalık istiyordu ve pratik gecikmesi AYT'yi kilitliyordu.
    const u = R.aytUnlocks(gate("Çalışıyorum", { total: null, correct: null }));
    assert.equal(u.mat.ready, true);
  });

  it("'Bitti' + geçersiz veri kapıyı açar (kapı soru sayısına bakmaz)", () => {
    const u = R.aytUnlocks(gate("Bitti", { total: 40, correct: 41, wrong: 0 }));
    assert.equal(u.mat.ready, true);
  });

  it("tek konu anlatılmamışsa kapı kapalıdır", () => {
    const rows = R.MAT_AYT_GATE.map((name: string, i: number) =>
      row({ id: `TYT|Matematik|${name}|alt`, topic: name, status: i === 0 ? "Başlamadım" : "Çalışıyorum" }),
    );
    const u = R.aytUnlocks(rows);
    assert.equal(u.mat.ready, false);
    assert.equal(u.mat.done, u.mat.total - 1);
  });

  it("günlük anlatım kaydı, status güncellenmese de kapıyı açar", () => {
    const rows = gate("Başlamadım");
    const daily = R.MAT_AYT_GATE.map((name: string, i: number) => ({
      id: `d${i}`, date: "2026-11-25", subject: "Matematik", topic: name,
      kind: "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
      topicRefs: [`TYT|Matematik|${name}`],
    }));
    assert.equal(R.aytUnlocks(rows).mat.ready, false);
    assert.equal(R.aytUnlocks(rows, { daily }).mat.ready, true);
  });
});

/* ------------------------------------------------------------------ *
 * Deneme doğrulaması (FAZ 10.51-E)
 * ------------------------------------------------------------------ */

const tytRow = (o: any = {}) => ({
  id: "e1", date: "2027-03-01", name: "",
  turD: null, turY: null, matD: null, matY: null,
  sosD: null, sosY: null, fenD: null, fenY: null, note: "", ...o,
});

const aytRow = (o: any = {}) => ({
  id: "a1", date: "2027-03-01", name: "",
  matD: null, matY: null, fizD: null, fizY: null,
  kimD: null, kimY: null, bioD: null, bioY: null, note: "", ...o,
});

/** 65 net üreten, tüm alanları dolu geçerli TYT denemesi. */
const completeTyt = (o: any = {}) =>
  tytRow({ turD: 40, turY: 0, matD: 25, matY: 0, sosD: 0, sosY: 0, fenD: 0, fenY: 0, ...o });

describe("Trend konu kimliği — plan/UI ortak kaynak (Faz 10.57-G.1)", () => {
  const TODAY = "2026-12-21";
  const DONE = { total: 40, correct: 28, wrong: 12, status: "Bitti", lastStudy: "2026-12-10" };
  const setData = (ts: any[], exam: string, subject: string, topic: string, d: any) =>
    ts.map((t) => (t.exam === exam && t.subject === subject && t.topic === topic ? { ...t, ...d } : t));
  const row = (o: any) => ({
    id: o.id ?? "d", date: o.date ?? "2026-12-01", subject: o.subject ?? "Matematik", topic: o.topic,
    kind: "kind" in o ? o.kind : "Soru çözümü", minutes: 40,
    questions: "questions" in o ? o.questions : 20,
    correct: "correct" in o ? o.correct : 10,
    wrong: "wrong" in o ? o.wrong : 10,
    note: "", ...(o.topicRefs ? { topicRefs: o.topicRefs } : {}),
  });
  const ref = (topic: string, exam: string, o: any = {}) =>
    row({ ...o, topic, topicRefs: [`${exam}|${o.subject ?? "Matematik"}|${topic}`] });
  const mapOf = (ts: any[], daily: any[]) => E.practiceRowsByKey(ts, daily);
  const healthOf = (ts: any[], daily: any[], key: string, map?: any) => {
    const [exam, subject, topic] = key.split("|");
    return E.aggregateHealth(ts, daily, exam, subject, topic, TODAY, map ?? mapOf(ts, daily));
  };

  it("1) TYT Kümeler verisi AYT Kümeler trendini etkilemez", () => {
    const ts = setData(setData(ST.seedTopics(), "TYT", "Matematik", "Kümeler", DONE), "AYT", "Matematik", "Kümeler", DONE);
    const daily = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", correct: 6, wrong: 14 }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: 18, wrong: 2 }),
    ];
    assert.equal(healthOf(ts, daily, "AYT|Matematik|Kümeler"), healthOf(ts, [], "AYT|Matematik|Kümeler"));
    // Eski (ad) eşleştirmesi kirleniyordu: varsayılan parametreli topicHealth hâlâ öyle.
    const aytBase = { total: 40, correct: 28, wrong: 12, lastStudy: "2026-12-10", status: "Bitti", topic: "Kümeler" };
    assert.notEqual(E.topicHealth(aytBase, daily, TODAY), E.topicHealth(aytBase, [], TODAY));
    assert.equal(mapOf(ts, daily).get("AYT|Matematik|Kümeler"), undefined);
  });

  it("2) AYT Kümeler verisi TYT Kümeler trendini etkilemez", () => {
    const ts = setData(setData(ST.seedTopics(), "TYT", "Matematik", "Kümeler", DONE), "AYT", "Matematik", "Kümeler", DONE);
    const daily = [
      ref("Kümeler", "AYT", { id: "a", date: "2026-12-01", correct: 18, wrong: 2 }),
      ref("Kümeler", "AYT", { id: "b", date: "2026-12-15", correct: 6, wrong: 14 }),
    ];
    assert.equal(healthOf(ts, daily, "TYT|Matematik|Kümeler"), healthOf(ts, [], "TYT|Matematik|Kümeler"));
    const tytBase = { total: 40, correct: 28, wrong: 12, lastStudy: "2026-12-10", status: "Bitti", topic: "Kümeler" };
    assert.notEqual(E.topicHealth(tytBase, daily, TODAY), E.topicHealth(tytBase, [], TODAY));
  });

  it("3) TYT Matematik Temel Kavramlar, TYT Geometri'yi etkilemez", () => {
    const ts = setData(setData(ST.seedTopics(), "TYT", "Matematik", "Temel Kavramlar", DONE), "TYT", "Geometri", "Temel Kavramlar", DONE);
    const daily = [
      row({ id: "a", date: "2026-12-01", topic: "Temel Kavramlar", correct: 5, wrong: 15, topicRefs: ["TYT|Matematik|Temel Kavramlar"] }),
      row({ id: "b", date: "2026-12-15", topic: "Temel Kavramlar", correct: 19, wrong: 1, topicRefs: ["TYT|Matematik|Temel Kavramlar"] }),
    ];
    assert.equal(healthOf(ts, daily, "TYT|Geometri|Temel Kavramlar"), healthOf(ts, [], "TYT|Geometri|Temel Kavramlar"));
    const geoBase = { total: 40, correct: 28, wrong: 12, lastStudy: "2026-12-10", status: "Bitti", topic: "Temel Kavramlar" };
    assert.notEqual(E.topicHealth(geoBase, daily, TODAY), E.topicHealth(geoBase, [], TODAY));
  });

  it("4) aynı ana konunun alt konuları tek anahtar altında gruplanır", () => {
    const ts = ST.seedTopics().filter((t: any) => t.exam === "AYT" && t.subject === "Matematik" && t.topic === "Kümeler");
    assert.ok(ts.length >= 1);
    const daily = [
      ref("Kümeler", "AYT", { id: "a", date: "2026-12-01", correct: 8, wrong: 12 }),
      ref("Kümeler", "AYT", { id: "b", date: "2026-12-15", correct: 16, wrong: 4 }),
    ];
    const map = mapOf(ts, daily);
    assert.equal(map.get("AYT|Matematik|Kümeler")?.length, 2);
    assert.equal(map.size, 1);
    // Alt konu sayısından bağımsız: tek anahtar, iki kayıt
    assert.equal(healthOf(ts, daily, "AYT|Matematik|Kümeler", map), E.aggregateHealth(ts, daily, "AYT", "Matematik", "Kümeler", TODAY, map));
  });

  it("5) kimliksiz ortak konu karantinada iki anahtara da yazılır", () => {
    const ts = ST.seedTopics();
    const daily = [
      row({ id: "a", date: "2026-12-01", topic: "Kümeler", correct: 6, wrong: 14 }),
      row({ id: "b", date: "2026-12-15", topic: "Kümeler", correct: 18, wrong: 2 }),
    ];
    const map = mapOf(ts, daily);
    assert.equal(map.get("TYT|Matematik|Kümeler")?.length, 2);
    assert.equal(map.get("AYT|Matematik|Kümeler")?.length, 2);
    assert.equal(L.gateKeys(daily[0], ts).held, true);
  });

  it("6) açık kimlik uyuşmazlığı (F.1) trend hesabına girmez", () => {
    const ts = ST.seedTopics();
    const daily = [
      row({ id: "a", date: "2026-12-01", subject: "Türkçe", topic: "Sözcükte Anlam", correct: 4, wrong: 16, topicRefs: ["AYT|Türkçe|Sözcükte Anlam"] }),
      row({ id: "b", date: "2026-12-15", subject: "Türkçe", topic: "Sözcükte Anlam", correct: 19, wrong: 1, topicRefs: ["AYT|Türkçe|Sözcükte Anlam"] }),
    ];
    const map = mapOf(ts, daily);
    assert.equal(map.size, 0);
    assert.equal(healthOf(ts, daily, "TYT|Türkçe|Sözcükte Anlam"), healthOf(ts, [], "TYT|Türkçe|Sözcükte Anlam"));
    // Eski ad eşleştirmesi bu kayıtları sayıyordu:
    const base = { total: 40, correct: 28, wrong: 12, lastStudy: "2026-12-10", status: "Bitti", topic: "Sözcükte Anlam" };
    assert.notEqual(E.topicHealth(base, daily, TODAY), E.topicHealth(base, [], TODAY));
  });

  it("7) eski kimliksiz tekil kayıt müfredat bağıyla geriye uyumlu", () => {
    const ts = ST.seedTopics();
    const daily = [
      row({ id: "a", date: "2026-12-01", subject: "Türkçe", topic: "Sözcükte Anlam", correct: 8, wrong: 12 }),
      row({ id: "b", date: "2026-12-15", subject: "Türkçe", topic: "Sözcükte Anlam", correct: 17, wrong: 3 }),
    ];
    const map = mapOf(ts, daily);
    assert.equal(map.get("TYT|Türkçe|Sözcükte Anlam")?.length, 2);
    assert.equal(healthOf(ts, daily, "TYT|Türkçe|Sözcükte Anlam"), E.aggregateHealth(ts, daily, "TYT", "Türkçe", "Sözcükte Anlam", TODAY));
  });

  it("8) aynı gün çoklu kayıt giriş sırasından bağımsız", () => {
    const ts = ST.seedTopics();
    const a = ref("Kümeler", "TYT", { id: "a", date: "2026-12-15", correct: 8, wrong: 12 });
    const b = ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: 16, wrong: 4 });
    const c = ref("Kümeler", "TYT", { id: "c", date: "2026-12-01", correct: 10, wrong: 10 });
    const h1 = healthOf(ts, [a, b, c], "TYT|Matematik|Kümeler");
    const h2 = healthOf(ts, [c, b, a], "TYT|Matematik|Kümeler");
    const h3 = healthOf(ts, [b, c, a], "TYT|Matematik|Kümeler");
    assert.deepEqual([h1, h2, h3], [h1, h1, h1]);
  });

  it("9) correct=null 10.57-C kuralıyla ele alınır (türetilir / bilinmiyor / tutarsız)", () => {
    const ts = ST.seedTopics();
    const derived = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", correct: null, wrong: 5 }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: null, wrong: 2 }),
    ];
    const explicit = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", correct: 15, wrong: 5 }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: 18, wrong: 2 }),
    ];
    assert.equal(healthOf(ts, derived, "TYT|Matematik|Kümeler"), healthOf(ts, explicit, "TYT|Matematik|Kümeler"));
    const unknown = [ref("Kümeler", "TYT", { id: "c", date: "2026-12-18", correct: null, wrong: null })];
    const inconsistent = [ref("Kümeler", "TYT", { id: "e", date: "2026-12-19", correct: null, wrong: 25 })];
    assert.equal(healthOf(ts, [...derived, ...unknown], "TYT|Matematik|Kümeler"), healthOf(ts, derived, "TYT|Matematik|Kümeler"));
    assert.equal(healthOf(ts, [...derived, ...inconsistent], "TYT|Matematik|Kümeler"), healthOf(ts, derived, "TYT|Matematik|Kümeler"));
    assert.equal(S.dailyCorrect(unknown[0]), null);
  });

  it("10) topicHealth varsayılan parametreyle eski davranışı korur", () => {
    const base = { total: 40, correct: 28, wrong: 12, lastStudy: "2026-12-10", status: "Bitti", topic: "Kümeler" };
    const daily = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", correct: 6, wrong: 14 }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: 18, wrong: 2 }),
    ];
    assert.equal(E.topicHealth(base, daily, TODAY), E.topicHealth(base, daily, TODAY, daily));
  });

  it("11) /konular yolu (topicHealth+trendDaily) ile aggregateHealth aynı sonucu verir", () => {
    const ts = setData(ST.seedTopics(), "TYT", "Matematik", "Kümeler", DONE);
    const daily = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", correct: 6, wrong: 14 }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-15", correct: 18, wrong: 2 }),
    ];
    const map = mapOf(ts, daily);
    const rowT = ts.find((t: any) => t.exam === "TYT" && t.subject === "Matematik" && t.topic === "Kümeler");
    assert.equal(
      E.topicHealth({ total: rowT.total, correct: rowT.correct, wrong: rowT.wrong, lastStudy: rowT.lastStudy, status: rowT.status, topic: rowT.topic }, daily, undefined, map.get("TYT|Matematik|Kümeler") ?? []),
      healthOf(ts, daily, "TYT|Matematik|Kümeler", map),
    );
  });

  it("12) yardımcı yalnız trend kayıtlarını alır (anlatım / questions=0 hariç)", () => {
    const ts = ST.seedTopics();
    const daily = [
      ref("Kümeler", "TYT", { id: "a", date: "2026-12-01", kind: "Konu anlatımı", questions: null, correct: null, wrong: null }),
      ref("Kümeler", "TYT", { id: "b", date: "2026-12-02", questions: 0, correct: 0, wrong: 0 }),
      ref("Kümeler", "TYT", { id: "c", date: "2026-12-03", kind: "Yanlış analizi", questions: 10, correct: 0, wrong: 10 }),
      ref("Kümeler", "TYT", { id: "d", date: "2026-12-04" }),
    ];
    assert.equal(mapOf(ts, daily).get("TYT|Matematik|Kümeler")?.length, 1);
  });
});

describe("Recovery anlatım koruması — 30 gün (Faz 10.57-G.5)", () => {
  const TODAY = "2027-03-20";
  const lect = (o: any) => ({
    id: o.id ?? "l1", date: o.date, subject: o.subject ?? "Matematik", topic: o.topic,
    kind: o.kind ?? "Konu anlatımı", minutes: 55, questions: null, correct: null, wrong: null, note: "",
    ...(o.topicRefs ? { topicRefs: o.topicRefs } : {}), ...(o.topicId ? { topicId: o.topicId } : {}),
  });
  const key = "TYT|Matematik|Kümeler";

  it("1) son anlatım 29 gün önce → Soru çözümü", () => {
    assert.equal(E.recoveryKindAt(2, "2027-02-19", TODAY), "Soru çözümü");
  });
  it("2) son anlatım 30 gün önce → Konu anlatımı", () => {
    assert.equal(E.recoveryKindAt(2, "2027-02-18", TODAY), "Konu anlatımı");
  });
  it("3) son anlatım 31 gün önce → Konu anlatımı", () => {
    assert.equal(E.recoveryKindAt(2, "2027-02-17", TODAY), "Konu anlatımı");
  });
  it("4) anlatım geçmişi yok → mevcut davranış (Konu anlatımı)", () => {
    assert.equal(E.recoveryKindAt(2, "", TODAY), "Konu anlatımı");
    assert.equal(E.lastLectureByKey(ST.seedTopics(), []).size, 0);
  });
  it("5) anlatım dışı kayıtlar (tekrar/soru/yanlış) anlatım tarihi sayılmaz", () => {
    const ts = ST.seedTopics();
    const daily = [
      lect({ id: "r", date: "2027-03-18", topic: "Kümeler", kind: "Tekrar", topicRefs: [key] }),
      lect({ id: "s", date: "2027-03-19", topic: "Kümeler", kind: "Soru çözümü", topicRefs: [key] }),
      lect({ id: "y", date: "2027-03-19", topic: "Kümeler", kind: "Yanlış analizi", topicRefs: [key] }),
    ];
    const m = E.lastLectureByKey(ts, daily);
    assert.equal(m.size, 0);
    assert.equal(E.recoveryKindAt(2, m.get(key) ?? "", TODAY), "Konu anlatımı");
  });
  it("6) TYT ve AYT aynı isimli konuların anlatım geçmişi karışmaz", () => {
    const ts = ST.seedTopics();
    const daily = [
      lect({ id: "tyt", date: "2027-02-01", topic: "Kümeler", topicRefs: ["TYT|Matematik|Kümeler"] }),
      lect({ id: "ayt", date: "2027-03-15", topic: "Kümeler", topicRefs: ["AYT|Matematik|Kümeler"] }),
    ];
    const m = E.lastLectureByKey(ts, daily);
    assert.equal(m.get("TYT|Matematik|Kümeler"), "2027-02-01");
    assert.equal(m.get("AYT|Matematik|Kümeler"), "2027-03-15");
    // TYT 47 gün → serbest; AYT 5 gün → engelli
    assert.equal(E.recoveryKindAt(2, m.get("TYT|Matematik|Kümeler")!, TODAY), "Konu anlatımı");
    assert.equal(E.recoveryKindAt(2, m.get("AYT|Matematik|Kümeler")!, TODAY), "Soru çözümü");
  });
  it("7) birden fazla anlatımda en yeni tarih kullanılır", () => {
    const ts = ST.seedTopics();
    const daily = [
      lect({ id: "a", date: "2027-01-05", topic: "Kümeler", topicRefs: [key] }),
      lect({ id: "b", date: "2027-03-10", topic: "Kümeler", topicRefs: [key] }),
      lect({ id: "c", date: "2027-02-20", topic: "Kümeler", topicRefs: [key] }),
    ];
    assert.equal(E.lastLectureByKey(ts, daily).get(key), "2027-03-10");
  });
  it("8) aynı gün birden fazla kayıt deterministik sonucu bozmaz", () => {
    const ts = ST.seedTopics();
    const a = lect({ id: "a", date: "2027-03-15", topic: "Kümeler", topicRefs: [key] });
    const b = lect({ id: "b", date: "2027-03-15", topic: "Kümeler", topicRefs: [key] });
    assert.equal(E.lastLectureByKey(ts, [a, b]).get(key), "2027-03-15");
    assert.equal(E.lastLectureByKey(ts, [b, a]).get(key), "2027-03-15");
    assert.equal(E.recoveryKindAt(2, "2027-03-15", TODAY), E.recoveryKindAt(2, "2027-03-15", TODAY));
  });
  it("9) eksik/yanlış (mismatch) kimlik yanlış konu geçmişine bağlanmaz", () => {
    const ts = ST.seedTopics();
    // Açıkça yanlış sınav kimliği (Sözcükte Anlam yalnız TYT) → hiçbir anahtar
    const mismatch = lect({ id: "m", date: "2027-03-19", subject: "Türkçe", topic: "Sözcükte Anlam", topicRefs: ["AYT|Türkçe|Sözcükte Anlam"] });
    // Eksik kimlik (boş konu) → hiçbir anahtar
    const missing = lect({ id: "e", date: "2027-03-19", topic: "" });
    const m = E.lastLectureByKey(ts, [mismatch, missing]);
    assert.equal(m.size, 0);
    assert.equal(m.get("TYT|Türkçe|Sözcükte Anlam"), undefined);
    // Kimliksiz ortak çift ise mevcut karantina davranışıyla İKİ anahtara da yazılır
    const quarantined = lect({ id: "q", date: "2027-03-19", topic: "Kümeler" });
    const mq = E.lastLectureByKey(ts, [quarantined]);
    assert.equal(mq.get("TYT|Matematik|Kümeler"), "2027-03-19");
    assert.equal(mq.get("AYT|Matematik|Kümeler"), "2027-03-19");
    assert.equal(L.gateKeys(quarantined, ts).held, true);
  });
  it("10) diğer üç recovery türü 30 gün kuralından etkilenmez", () => {
    for (const idx of [0, 1, 3]) {
      const fresh = E.recoveryKindAt(idx, "2027-03-19", TODAY);
      const old = E.recoveryKindAt(idx, "2026-01-01", TODAY);
      const none = E.recoveryKindAt(idx, "", TODAY);
      assert.equal(fresh, old);
      assert.equal(fresh, none);
      assert.notEqual(fresh, "Konu anlatımı");
    }
  });
  it("11) plan düzeyi: 19 gün önceki anlatım → recovery anlatımı yok, 79 gün önceki → var", () => {
    const seed = ST.seedTopics();
    const id = seed.find((t: any) => t.exam === "AYT" && t.subject === "Matematik" && t.topic === "Türev")?.id;
    assert.ok(id);
    const base = seed.map((t: any) => (t.id === id ? { ...t, status: "Çalışıyorum", total: 40, correct: 20, wrong: 20, lastStudy: "2027-03-01" } : t));
    const settings = ST.useAppStore.getState().settings;
    const scan = (lectureDate: string) => {
      const daily = [lect({ id: "x", date: lectureDate, subject: "Matematik", topic: "Türev", topicRefs: ["AYT|Matematik|Türev"] })];
      const kinds: string[] = [];
      for (let i = 0; i < 16; i++) {
        const d = new Date(Date.parse("2027-03-20T12:00:00Z") + i * 86400000).toISOString().slice(0, 10);
        const plan = E.buildDailyPlan(base, daily, [], [], [], settings, [], d);
        for (const sl of plan.slots) if (sl.exam === "AYT" && sl.topic === "Türev") kinds.push(sl.kind);
      }
      return kinds;
    };
    const recent = scan("2027-03-01");
    const old = scan("2027-01-01");
    assert.equal(recent.includes("Konu anlatımı"), false, `yakın anlatım: ${recent.join(",")}`);
    assert.equal(old.includes("Konu anlatımı"), true, `eski anlatım: ${old.join(",")}`);
  });
});

describe("calc — deneme limitleri ve doğrulama", () => {
  it("limit sabitleri ÖSYM dağılımıyla aynı", () => {
    assert.deepEqual({ ...TYT_LIMITS }, { tur: 40, mat: 40, sos: 20, fen: 20 });
    assert.deepEqual({ ...AYT_LIMITS }, { mat: 40, fiz: 14, kim: 13, bio: 13 });
  });

  it("boş satır hata değildir (kısmi kayıt saklanabilir)", () => {
    assert.equal(examCountsIssue("TYT", tytRow()), null);
    assert.equal(examCountsIssue("AYT", aytRow()), null);
  });

  it("ders sınırı aşımını yakalar", () => {
    assert.ok(examCountsIssue("TYT", tytRow({ turD: 41 })));
    assert.ok(examCountsIssue("TYT", tytRow({ fenY: 21 })));
    assert.ok(examCountsIssue("AYT", aytRow({ fizD: 15 })));
    assert.equal(examCountsIssue("AYT", aytRow({ fizD: 14 })), null);
  });

  it("doğru + yanlış toplamını yakalar", () => {
    assert.ok(examCountsIssue("TYT", tytRow({ turD: 35, turY: 10 })));
    assert.equal(examCountsIssue("TYT", tytRow({ turD: 35, turY: 5 })), null);
  });

  it("negatif ve ondalık reddedilir", () => {
    assert.ok(examCountsIssue("TYT", tytRow({ turD: -1 })));
    assert.ok(examCountsIssue("TYT", tytRow({ turD: 3.5 })));
  });

  it("isCompleteExam: yalnız tümü dolu ve geçerli", () => {
    assert.equal(isCompleteExam("TYT", completeTyt()), true);
    assert.equal(isCompleteExam("TYT", tytRow({ turD: 40, turY: 0 })), false); // kısmi
    assert.equal(isCompleteExam("TYT", tytRow()), false); // boş
    assert.equal(isCompleteExam("TYT", completeTyt({ matD: 50 })), false); // geçersiz
    assert.equal(isCompleteExam("TYT", completeTyt({ turD: 35, turY: 10 })), false); // D+Y
  });

  it("examRowWarnings yalnız D+Y aşımını, kaydı engellemeden raporlar", () => {
    assert.deepEqual(examRowWarnings("TYT", completeTyt()), []);
    assert.deepEqual(examRowWarnings("TYT", tytRow({ turD: 35, turY: 10 })).length, 1);
    // alan sınırı aşımı uyarı değil, hata katmanıdır
    assert.deepEqual(examRowWarnings("TYT", tytRow({ turD: 41 })), []);
  });

  it("countsIssue ondalık sayıyı artık geçersiz sayar", () => {
    assert.ok(countsIssue(40, 3.5, 0));
    assert.equal(countsIssue(40, 35, 5), null);
  });

  it("netOf regresyonu değişmedi", () => {
    assert.equal(netOf(-5, 2), -0.5);
    assert.equal(netOf(8, -2), 8);
  });
});

describe("calc — ham deneme girişi (IntNumInput çekirdeği)", () => {
  it("boş giriş null", () => {
    assert.deepEqual(parseExamCountInput("", 40), { ok: true, value: null });
    assert.deepEqual(parseExamCountInput("   ", 40), { ok: true, value: null });
  });

  it("geçerli tam sayılar", () => {
    assert.deepEqual(parseExamCountInput("0", 40), { ok: true, value: 0 });
    assert.deepEqual(parseExamCountInput("40", 40), { ok: true, value: 40 });
  });

  it("ondalık biçimleri reddeder (3., 3,5)", () => {
    assert.equal(parseExamCountInput("3.", 40).ok, false);
    assert.equal(parseExamCountInput("3,5", 40).ok, false);
    assert.equal(parseExamCountInput(".", 40).ok, false);
  });

  it("bilimsel/hex gösterimi ve harfi reddeder", () => {
    assert.equal(parseExamCountInput("1e3", 40).ok, false);
    assert.equal(parseExamCountInput("0x10", 40).ok, false);
    assert.equal(parseExamCountInput("abc", 40).ok, false);
  });

  it("negatifi reddeder", () => {
    const r = parseExamCountInput("-5", 40);
    assert.equal(r.ok, false);
    assert.match((r as any).error, /Negatif/);
  });

  it("ders sınırını reddeder", () => {
    const r = parseExamCountInput("41", 40);
    assert.equal(r.ok, false);
    assert.match((r as any).error, /40/);
  });
});

describe("roadmap — lastExamNet yalnız tam ve geçerli denemeyi kullanır", () => {
  it("hiç kayıt yoksa null", () => {
    assert.equal(R.lastExamNet([], []).tyt, null);
  });

  it("tam geçerli 65 net denemeyi kullanır", () => {
    const n = R.lastExamNet([completeTyt()], []).tyt;
    assert.equal(n, 65);
  });

  it("son kayıt boş ise önceki tam geçerliye döner", () => {
    const older = completeTyt({ id: "old", date: "2027-03-01" });
    const newerEmpty = tytRow({ id: "new", date: "2027-04-01" });
    const n = R.lastExamNet([older, newerEmpty], []).tyt;
    assert.equal(n, 65);
    assert.equal(R.lastExamNet([older, newerEmpty], []).tytDate, "2027-03-01");
  });

  it("son kayıt kısmi ise önceki tam geçerliye döner", () => {
    const older = completeTyt({ id: "old", date: "2027-03-01" });
    const newerPartial = tytRow({ id: "new", date: "2027-04-01", turD: 20 });
    assert.equal(R.lastExamNet([older, newerPartial], []).tyt, 65);
  });

  it("son kayıt geçersiz (limit aşımı) ise önceki tam geçerliye döner", () => {
    const older = completeTyt({ id: "old", date: "2027-03-01" });
    const newerBad = completeTyt({ id: "new", date: "2027-04-01", turD: 50 });
    assert.equal(R.lastExamNet([older, newerBad], []).tyt, 65);
  });

  it("yalnız geçersiz kayıt varsa null", () => {
    assert.equal(R.lastExamNet([completeTyt({ turD: 50 })], []).tyt, null);
    assert.equal(R.lastExamNet([tytRow()], []).tyt, null);
  });

  it("aynı tarihte seçim deterministik (id sözlük sırası)", () => {
    const a = completeTyt({ id: "aaa", date: "2027-03-01" });
    const b = completeTyt({ id: "zzz", date: "2027-03-01", turD: 30, matD: 20 }); // 50 net
    const first = R.lastExamNet([a, b], []).tyt;
    const second = R.lastExamNet([b, a], []).tyt;
    assert.equal(first, second);
  });

  it("AYT tarafı da aynı kurala uyar", () => {
    const fullAyt = aytRow({ matD: 40, matY: 0, fizD: 14, fizY: 0, kimD: 13, kimY: 0, bioD: 13, bioY: 0 });
    assert.equal(R.lastExamNet([], [fullAyt]).ayt, 80);
    assert.equal(R.lastExamNet([], [aytRow({ matD: 40 })]).ayt, null);
  });
});

describe("regresyon — genel NumInput değişmedi", () => {
  it("input.tsx hâlâ ondalığı engellemiyor (kapsam dışı bırakıldı)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../components/ui/input.tsx", import.meta.url), "utf8");
    assert.ok(!src.includes("Number.isInteger"), "NumInput'a isInteger eklenmemeliydi");
  });
});

describe("calc — examRowIssues ihlal türleri (D-1/D-2)", () => {
  it("tek alan limit ihlali 'limit' türünde ve etiketi doğru", () => {
    const iss = examRowIssues("TYT", tytRow({ turD: 41 }));
    assert.equal(iss.length, 1);
    assert.equal(iss[0].kind, "limit");
    assert.match(iss[0].text, /Türkçe: doğru 40 soru sınırını aşıyor/);
  });

  it("ondalık ve negatif değer 'invalid' türünde", () => {
    const dec = examRowIssues("TYT", tytRow({ matD: 3.5 }));
    assert.equal(dec.length, 1);
    assert.equal(dec[0].kind, "invalid");
    assert.match(dec[0].text, /Matematik/);

    const neg = examRowIssues("TYT", tytRow({ fenY: -1 }));
    assert.equal(neg.length, 1);
    assert.equal(neg[0].kind, "invalid");
  });

  it("D+Y toplam ihlali 'sum' türünde; kayıt engellenmez", () => {
    const iss = examRowIssues("TYT", tytRow({ turD: 35, turY: 10 }));
    assert.equal(iss.length, 1);
    assert.equal(iss[0].kind, "sum");
    assert.equal(examCountsIssue("TYT", tytRow({ turD: 35, turY: 10 })) != null, true);
  });

  it("geçersiz alanda toplam uyarısı tekrarlanmaz (invalid öncelikli)", () => {
    const iss = examRowIssues("TYT", tytRow({ turD: 3.5, turY: 40 }));
    assert.equal(iss.filter((i) => i.kind === "sum").length, 0);
    assert.equal(iss.filter((i) => i.kind === "invalid").length, 1);
  });

  it("AYT kendi limitlerini kullanır (fizik 14, kimya 13)", () => {
    assert.equal(examRowIssues("AYT", aytRow({ fizD: 15 }))[0].kind, "limit");
    assert.equal(examRowIssues("AYT", aytRow({ fizD: 14 })).length, 0);
    assert.equal(examRowIssues("AYT", aytRow({ kimY: 14 }))[0].kind, "limit");
    assert.equal(examRowIssues("AYT", aytRow({ kimY: 13 })).length, 0);
  });

  it("tam ve geçerli satırda hiç ihlal yok", () => {
    assert.deepEqual(examRowIssues("TYT", completeTyt()), []);
  });

  it("examRowWarnings sözleşmesi korunur (yalnız sum)", () => {
    assert.deepEqual(examRowWarnings("TYT", tytRow({ turD: 41 })), []);
    assert.equal(examRowWarnings("TYT", tytRow({ turD: 35, turY: 10 })).length, 1);
  });
});

describe("calc — examNetNote üç durum (D-3)", () => {
  it("geçerli net varsa net gösterilir", () => {
    assert.equal(examNetNote(65, true, "TYT"), " Son TYT net 65.0.");
  });

  it("kayıt var ama tamamlanmamışsa 'kayıt yok' denmez", () => {
    const note = examNetNote(null, true, "TYT");
    assert.match(note, /kaydı var ama hiçbiri tamamlanmamış/);
    assert.ok(!/Henüz .* kaydı yok/.test(note));
  });

  it("hiç kayıt yoksa açıkça söylenir", () => {
    assert.match(examNetNote(null, false, "AYT"), /Henüz AYT deneme kaydı yok/);
  });
});

describe("calc — countsIssue mesajı ve parseIntInput sınırsız mod", () => {
  it("countsIssue yeni mesajı döner", () => {
    assert.equal(countsIssue(40, 3.5, 0), "Geçersiz sayı: negatif veya tam sayı olmayan değer");
    assert.equal(countsIssue(40, -1, 0), "Geçersiz sayı: negatif veya tam sayı olmayan değer");
  });

  it("parseIntInput limit verilmezse yalnız tam sayı doğrular", () => {
    assert.deepEqual(parseIntInput("999"), { ok: true, value: 999 });
    assert.equal(parseIntInput("3.5").ok, false);
    assert.equal(parseIntInput("-1").ok, false);
    assert.equal(parseIntInput("abc").ok, false);
  });
});

describe("roadmap — lastExamNet ek regresyonlar", () => {
  it("kısmi AYT kaydı net üretmez", () => {
    const partial = aytRow({ matD: 40, matY: 0, fizD: 14 });
    assert.equal(R.lastExamNet([], [partial]).ayt, null);
  });

  it("AYT ondalık değer geçersiz sayılır", () => {
    const bad = aytRow({ matD: 39.5, matY: 0, fizD: 14, fizY: 0, kimD: 13, kimY: 0, bioD: 13, bioY: 0 });
    assert.equal(R.lastExamNet([], [bad]).ayt, null);
  });

  it("kısmi TYT kaydı aytMockReady'yi çökertmez (net sinyali yok sayılır)", () => {
    assert.equal(typeof R.aytMockReady([], [tytRow()], []), "boolean");
  });
});

describe("IntNumInput — ayrı bileşen, NumInput değişmedi", () => {
  it("int-input.tsx ortak karar fonksiyonunu kullanır, blur'da commit eder", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../components/ui/int-input.tsx", import.meta.url), "utf8");
    assert.ok(src.includes("decideIntInput"), "ortak commit kararı kullanılmalı");
    assert.ok(src.includes("onBlur={commit}"), "commit blur'da yapılmalı");
    assert.ok(!/onChange=\{[^}]*onChange\(/.test(src), "her tuşta store'a yazılmamalı");
    assert.ok(src.includes('role="alert"'), "hata mesajı erişilebilir olmalı");
    assert.ok(src.includes("aria-describedby"), "hata metni input'a bağlanmalı (D-5)");
    assert.ok(src.includes("useId"), "hata ID'si benzersiz olmalı");
    assert.ok(src.includes("useEffect"), "dış değer değişince taslak senkronlanmalı");
  });

  it("input.tsx NumInput exportu değişmedi", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../components/ui/input.tsx", import.meta.url), "utf8");
    assert.ok(!src.includes("IntNumInput"), "NumInput dosyasına yeni bileşen eklenmemeli");
    assert.ok(!src.includes("Number.isInteger"), "NumInput tam sayı zorlamamalı");
  });
});

describe("calc — decideIntInput commit kararı (D-1)", () => {
  it("limit 10 iken '12' blur'da geçersizdir: store'a hiçbir değer gitmez", () => {
    assert.deepEqual(decideIntInput("12", null, 10), { ok: false, error: "En fazla 10 olabilir" });
  });

  it("'3.' ara yazımı geçersizdir (store'a 3 yazılmaz)", () => {
    assert.equal(decideIntInput("3.", 3, 40).ok, false);
    assert.equal(decideIntInput("3.", null, 40).ok, false);
  });

  it("'3.5' blur'da geçersizdir; kayıtlı değer korunur", () => {
    assert.equal(decideIntInput("3.5", 3, 40).ok, false);
  });

  it("'3.5' düzeltilip '35' yazılınca yalnız 35 commit edilir", () => {
    assert.deepEqual(decideIntInput("35", 3, 40), { ok: true, value: 35, commit: true });
  });

  it("boş taslak null üretir; kayıtlı değer varsa commit eder", () => {
    assert.deepEqual(decideIntInput("", 5, 40), { ok: true, value: null, commit: true });
    assert.deepEqual(decideIntInput("", null, 40), { ok: true, value: null, commit: false });
  });

  it("'0' sıfırdır, null değildir", () => {
    assert.deepEqual(decideIntInput("0", null, 40), { ok: true, value: 0, commit: true });
    assert.deepEqual(decideIntInput("0", 0, 40), { ok: true, value: 0, commit: false });
  });

  it("aynı değerin ikinci commit'i engellenir (Enter + blur çift tetikleme)", () => {
    assert.deepEqual(decideIntInput("5", 5, 40), { ok: true, value: 5, commit: false });
  });

  it("harf, negatif, bilimsel gösterim, hex, safe-int ve limit aşımı reddedilir", () => {
    for (const raw of ["abc", "-1", "1e3", "0x10", "99999999999999999999", "41"]) {
      assert.equal(decideIntInput(raw, null, 40).ok, false, raw);
    }
    assert.equal(decideIntInput("40", 39, 40).ok, true);
  });

  it("sınırsız modda (limit yok) yalnız tam sayı doğrulanır", () => {
    assert.deepEqual(decideIntInput("999", null), { ok: true, value: 999, commit: true });
    assert.equal(decideIntInput("-2", null).ok, false);
  });
});

describe("calc — D-2/D-3 sınıflandırma ve terminoloji", () => {
  it("examCountsIssue ve countsIssue aynı metni kullanır", () => {
    assert.equal(examCountsIssue("TYT", tytRow({ turD: 3.5 })), INVALID_COUNT_MESSAGE);
    assert.equal(countsIssue(40, 3.5, 0), INVALID_COUNT_MESSAGE);
  });

  it("güvenli tamsayı olmayan değer 'invalid', limit değil", () => {
    const iss = examRowIssues("TYT", tytRow({ matD: 1e21 }));
    assert.equal(iss.length, 1);
    assert.equal(iss[0].kind, "invalid");
    assert.equal(examRowIssues("TYT", tytRow({ matD: 41 }))[0].kind, "limit");
  });

  it("safe-int aşımı kaydı tam saymaz (lastExamNet dışlar)", () => {
    const full = { ...completeTyt(), matD: 1e21 };
    assert.equal(isCompleteExam("TYT", full), false);
  });

  it("examRowWarnings sözleşmesi hâlâ yalnız D+Y (sum)", () => {
    assert.deepEqual(examRowWarnings("TYT", tytRow({ matD: 1e21 })), []);
    assert.equal(examRowWarnings("TYT", tytRow({ turD: 40, turY: 5 })).length, 1);
  });
});

describe("topicCountsRule — konu sayaçları alanlar arası kural (store'a yazmadan ret)", () => {
  const row = (total: number | null, correct: number | null, wrong: number | null) => ({ total, correct, wrong });

  it("D+Y = Soru kabul edilir", () => {
    assert.equal(topicCountsRule(row(5, 3, 2), "wrong"), null);
    assert.equal(topicCountsRule(row(5, 3, 2), "correct"), null);
    assert.equal(topicCountsRule(row(5, 5, 0), "total"), null);
  });

  it("D+Y = Soru+1 reddedilir ve mevcut değer korunur", () => {
    // Y=1 yazılmak isteniyor: D=5, Y=null → 5+1 > 5
    assert.match(topicCountsRule(row(5, 5, 1), "wrong") ?? "", /Doğru \+ yanlış soru sayısını aşamaz/);
    assert.match(topicCountsRule(row(5, 4, 2), "correct") ?? "", /Doğru \+ yanlış soru sayısını aşamaz/);
    // Kırpma yerine ret: store değeri (5, null) hiç değişmez.
    assert.deepEqual(clampTopicPatch(row(5, 5, null), { wrong: 1 }), { total: 5, correct: 4, wrong: 1 });
    assert.notEqual(topicCountsRule(row(5, 5, 1), "wrong"), null);
  });

  it("Soru sayısı D+Y toplamının altına indirilemez", () => {
    assert.match(topicCountsRule(row(4, 4, 1), "total") ?? "", /altına inemez/);
  });

  it("Doğru/yanlış varken Soru boşaltılamaz", () => {
    assert.match(topicCountsRule(row(null, 3, null), "total") ?? "", /boşaltılamaz/);
    assert.match(topicCountsRule(row(null, null, 2), "total") ?? "", /boşaltılamaz/);
  });

  it("Soru null/0 iken doğru/yanlış yazılamaz", () => {
    assert.match(topicCountsRule(row(null, 3, null), "correct") ?? "", /Önce soru sayısını girin/);
    assert.match(topicCountsRule(row(0, null, 1), "wrong") ?? "", /Soru sayısı 0 iken/);
  });

  it("doğru/yanlış alanını boşaltmak soru yokken de geçerlidir", () => {
    assert.equal(topicCountsRule(row(null, null, null), "wrong"), null);
    assert.equal(topicCountsRule(row(null, null, null), "correct"), null);
    assert.equal(topicCountsRule(row(0, null, null), "correct"), null);
    // 10.55-E: soru boşken D duruyorsa Y temizliği reddedilir — store kalan D'yi
    // de silerdi (clampTopicPatch: "soru yoksa sayaç da yok").
    assert.match(topicCountsRule(row(null, 3, null), "wrong") ?? "", /Önce soru sayısını/);
    // ama soru yokken DOLU değer yazılamaz
    assert.notEqual(topicCountsRule(row(null, 3, 7), "wrong"), null);
  });

  it("geçerli sıfır ve boş değerler korunur", () => {
    assert.equal(topicCountsRule(row(0, null, null), "total"), null);      // 0 soru, sayaçlar boş
    assert.equal(topicCountsRule(row(null, null, null), "total"), null);   // boş bırakma
    assert.equal(topicCountsRule(row(5, 0, null), "correct"), null);       // 0 değeri
    assert.equal(topicCountsRule(row(5, 3, null), "wrong"), null);         // Y boş → null
    assert.equal(topicCountsRule(row(5, null, null), "correct"), null);    // D boş → null
  });

  it("içe aktarılmış geçersiz kayıt kendiliğinden düzeltilmez, yalnız geçerli onarım kabul edilir", () => {
    // Legacy: 40 soru, 40 doğru, 5 yanlış (D+Y > Soru)
    assert.match(topicCountsRule(row(40, 40, 5), "wrong") ?? "", /aşamaz/);
    assert.match(topicCountsRule(row(40, 40, 5), "correct") ?? "", /aşamaz/);
    // Onarım yolu açık: D 35 yapılınca 35+5 = 40 ≤ 40
    assert.equal(topicCountsRule(row(40, 35, 5), "correct"), null);
  });

  it("F1: dolu sayaçlar varken Soru 0 yapılamaz (store değeri korunur)", () => {
    const msg = topicCountsRule(row(0, 4, 1), "total");
    assert.match(msg ?? "", /\(5\) altına inemez/);
    // Ret olmasaydı store sayaçları silerdi:
    assert.deepEqual(clampTopicPatch(row(5, 4, 1), { total: 0 }), {
      total: 0,
      correct: null,
      wrong: null,
    });
  });

  it("F1b: dolu sayaçlar varken Soru boşaltılamaz", () => {
    assert.match(topicCountsRule(row(null, 4, 1), "total") ?? "", /boşaltılamaz/);
    assert.match(topicCountsRule(row(null, null, 1), "total") ?? "", /boşaltılamaz/);
  });

  it("F1c: sayaçlar boşken Soru 0 ve boş kabul edilir", () => {
    assert.equal(topicCountsRule(row(0, null, null), "total"), null);
    assert.equal(topicCountsRule(row(null, null, null), "total"), null);
    assert.deepEqual(clampTopicPatch(row(5, null, null), { total: 0 }), {
      total: 0,
      correct: null,
      wrong: null,
    });
  });

  it("F1d: {0,0,0} kabul edilmez (clamp sayaçları silerdi)", () => {
    assert.notEqual(topicCountsRule(row(0, 0, 0), "total"), null);
    assert.deepEqual(clampTopicPatch(row(5, 0, 0), { total: 0 }), {
      total: 0,
      correct: null,
      wrong: null,
    });
  });

  it("F2: eski kayıtta (soru boş) sayaç temizliği diğer sayacı sildirmez", () => {
    // Store: {null, 2, 3}; kullanıcı D'yi temizlemek istiyor → next {null, null, 3}
    assert.match(topicCountsRule(row(null, null, 3), "correct") ?? "", /Önce soru sayısını/);
    // Store: {null, 2, 3}; kullanıcı Y'yi temizlemek istiyor → next {null, 2, null}
    assert.match(topicCountsRule(row(null, 2, null), "wrong") ?? "", /Önce soru sayısını/);
    // Ret olmasaydı store iki alanı birden silerdi:
    assert.deepEqual(clampTopicPatch(row(null, 2, 3), { correct: null }), {
      total: null,
      correct: null,
      wrong: null,
    });
  });

  it("F2b: eski {0, 2, 3} kaydında da iki sayaç ayrı ayrı korunur", () => {
    assert.notEqual(topicCountsRule(row(0, null, 3), "correct"), null);
    assert.notEqual(topicCountsRule(row(0, 2, null), "wrong"), null);
    assert.deepEqual(clampTopicPatch(row(0, 2, 3), { wrong: null }), {
      total: 0,
      correct: null,
      wrong: null,
    });
  });

  it("F2c: onarım yolu — önce Soru 5, sonra sayaçlar ayrı ayrı temizlenir", () => {
    // {null,2,3} → Soru=5 kabul (sum 5 ≤ 5)
    assert.equal(topicCountsRule(row(5, 2, 3), "total"), null);
    // {5,2,3} → D temizliği kabul, store yalnız D'yi değiştirir
    assert.equal(topicCountsRule(row(5, null, 3), "correct"), null);
    assert.deepEqual(clampTopicPatch(row(5, 2, 3), { correct: null }), {
      total: 5,
      correct: null,
      wrong: 3,
    });
    // {5,null,3} → Y temizliği de kabul
    assert.equal(topicCountsRule(row(5, null, null), "wrong"), null);
  });

  it("geçerli kayıtta normal akışlar bozulmaz (temizleme + güncelleme)", () => {
    assert.equal(topicCountsRule(row(5, 4, null), "correct"), null);
    assert.equal(topicCountsRule(row(5, null, 1), "wrong"), null);
    assert.equal(topicCountsRule(row(5, 4, 1), "total"), null);
    assert.deepEqual(clampTopicPatch(row(5, 4, 1), { correct: null }), { total: 5, correct: null, wrong: 1 });
  });

  it("kabul edilen HER girdi store'da aynen saklanır (clamp ile birebir)", () => {
    const values = [null, 0, 1, 2, 3, 5, 6, 40];
    let accepted = 0;
    let rejected = 0;
    for (const total of [null, 0, 1, 2, 5, 40]) {
      for (const correct of values) {
        for (const wrong of values) {
          for (const field of ["total", "correct", "wrong"] as const) {
            const current = { total, correct, wrong };
            for (const proposed of values) {
              if (proposed === current[field]) continue;
              const msg = topicCountsRule({ ...current, [field]: proposed }, field);
              if (msg != null) {
                rejected += 1;
                continue;
              }
              accepted += 1;
              assert.deepEqual(
                clampTopicPatch(current, { [field]: proposed }),
                { ...current, [field]: proposed },
                `kabul edilen girdi store'da değişti: ${JSON.stringify(current)} ${field}=${proposed}`,
              );
            }
          }
        }
      }
    }
    assert.ok(accepted > 1000 && rejected > 1000, `kapsam zayıf: kabul=${accepted} ret=${rejected}`);
  });

  it("kural, clampTopicPatch'in sessiz kırpma senaryolarını önceden yakalar", () => {
    const silent = [
      [row(5, 5, 1), "wrong"],
      [row(4, 4, 1), "total"],
      [row(null, 3, null), "total"],
      [row(null, 3, null), "correct"],
      [row(0, null, 1), "wrong"],
    ] as const;
    for (const [r, f] of silent) assert.notEqual(topicCountsRule(r, f), null, `${f} için ret beklenir`);
  });
});
