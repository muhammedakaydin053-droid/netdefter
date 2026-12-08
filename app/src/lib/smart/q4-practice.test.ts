/**
 * Q4 — uzun konu pratik borcu (pendingPractice) testleri.
 *
 * Kapsam: deterministik kurulum, sahte ilerleme yazılmaması, tek pratik,
 * dondurulmuş günlerin korunması, persist sürümünün sabit kalması.
 *
 * `vite` ile yüklenir (modüller `@/` takma adı kullanır) — bkz. frozen.test.ts.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
    logLevel: "error",
  });
});
after(async () => {
  await server.close();
});

async function makeSettings() {
  const T = await server.ssrLoadModule("/src/lib/smart/types.ts");
  return { ...T.DEFAULT_SETTINGS, programStart: "2027-02-01", examDate: "2027-06-19" };
}

function makeInputs(settings: unknown) {
  return {
    topics: [
      { id: "a1", exam: "AYT", subject: "Matematik", topic: "Uzun Konu", status: "Başlamadım", total: 0, correct: 0, wrong: 0 },
      { id: "a2", exam: "AYT", subject: "Matematik", topic: "Uzun Konu", status: "Başlamadım", total: 0, correct: 0, wrong: 0 },
      { id: "a3", exam: "AYT", subject: "Matematik", topic: "Uzun Konu", status: "Başlamadım", total: 0, correct: 0, wrong: 0 },
      { id: "t1", exam: "TYT", subject: "Türkçe", topic: "Paragraf", status: "Bitti", total: 90, correct: 70, wrong: 20 },
      { id: "t2", exam: "TYT", subject: "Matematik", topic: "Temel Kavramlar", status: "Bitti", total: 40, correct: 32, wrong: 8 },
    ],
    daily: [],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    settings,
    carry: [],
  };
}

type Plan = Record<string, { slots: Record<string, unknown>[]; life: unknown[] }>;

const aytPractices = (plan: Plan) =>
  Object.entries(plan).flatMap(([date, day]) =>
    (day.slots ?? [])
      .filter(
        (s) => s.life !== true && s.exam === "AYT" && s.kind === "Soru çözümü" && s.topic === "Uzun Konu",
      )
      .map(() => date),
  );

describe("Q4 — pending practice", () => {
  it("aynı girdi → aynı plan (deterministik)", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const a = F.ensureFrozen(makeInputs(await makeSettings()), {}, "2027-02-01");
    const b = F.ensureFrozen(makeInputs(await makeSettings()), {}, "2027-02-01");
    assert.deepEqual(a, b);
  });

  it("uzun konu pratiği en fazla bir kez planlanır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const plan = F.ensureFrozen(makeInputs(await makeSettings()), {}, "2027-02-01") as Plan;
    assert.ok(aytPractices(plan).length <= 1);
  });

  it("replay sahte ilerleme yazmaz (girdi konuları değişmez)", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const inputs = makeInputs(await makeSettings());
    const before = JSON.parse(JSON.stringify(inputs.topics));
    F.ensureFrozen(inputs, {}, "2027-02-01");
    assert.deepEqual(inputs.topics, before);
  });

  it("dondurulmuş günler yeniden kurulumda korunur", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const first = F.ensureFrozen(makeInputs(await makeSettings()), {}, "2027-02-01") as Plan;
    const second = F.ensureFrozen(makeInputs(await makeSettings()), first, "2027-02-02") as Plan;
    for (const date of Object.keys(first)) {
      if (date < "2027-02-02") continue;
      assert.deepEqual(second[date], first[date]);
    }
  });

  it("persist sürümü sabit ve pending alanı kalıcı değil", () => {
    const store = readFileSync(new URL("../store.ts", import.meta.url), "utf8");
    assert.match(store, /export const PERSIST_VERSION = 10;/);
    assert.equal(store.includes("pendingPractice"), false);
  });
});

// ---------------------------------------------------------------------------
// Entegrasyon: gerçek müfredat (curriculum.json) + gerçek AYT kapısı.
// Tüm TYT konuları "Bitti" olduğunda eşik kapısı açılır (tytUnstarted = 0).
// ---------------------------------------------------------------------------

const seedCurriculum = (curriculum: any[], done: (t: any) => boolean) =>
  curriculum.map((t: any) => ({
    id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`,
    exam: t.exam,
    subject: t.subject,
    topic: t.topic,
    subtopic: t.subtopic,
    status: done(t) ? "Bitti" : "Başlamadım",
    total: done(t) ? 40 : null,
    correct: done(t) ? 32 : null,
    wrong: done(t) ? 8 : null,
    lastStudy: done(t) ? "2026-12-01" : "",
    reviewDate: done(t) ? "2027-03-01" : "",
    source: "",
    note: "",
  }));

const realInputs = async (mutate?: (topics: any[]) => void) => {
  const curriculum = (await server.ssrLoadModule("/src/data/curriculum.json")).default;
  const topics = seedCurriculum(curriculum, (t) => t.exam === "TYT");
  mutate?.(topics);
  return {
    topics,
    daily: [] as any[],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    settings: await makeSettings(),
    carry: [],
  };
};

const aytLectures = (plan: Plan) =>
  Object.entries(plan).flatMap(([date, day]) =>
    (day.slots ?? [])
      .filter((s) => s.kind === "Konu anlatımı" && s.exam === "AYT")
      .map((s) => ({ date, topic: String(s.topic) })),
  );

describe("Q4 — gerçek müfredat entegrasyonu", () => {
  it("uzun AYT konusu anlatıldığı gün tam bir pratik alır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const inputs = await realInputs();
    const longTopics = new Set(
      inputs.topics.filter((t: any) => t.exam === "AYT" && t.topic === "Trigonometri").map((t: any) => t.topic),
    );
    const plan = F.ensureFrozen(inputs, {}, "2027-02-01") as Plan;
    const lect = aytLectures(plan);
    assert.ok(lect.length > 0, "AYT anlatımı planlanmadı");
    const longLect = lect.find((l) => longTopics.has(l.topic));
    assert.ok(longLect, "uzun AYT konusu (Trigonometri) anlatılmadı");
    const sameDay = (plan[longLect.date].slots ?? []).filter(
      (s) => s.kind === "Soru çözümü" && s.exam === "AYT" && s.topic === longLect.topic,
    );
    assert.equal(sameDay.length, 1, `anlatım günü pratik sayısı: ${sameDay.length}`);
  });

  it("aynı konu için yinelenen pratik oluşmaz", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const plan = F.ensureFrozen(await realInputs(), {}, "2027-02-01") as Plan;
    const counts = new Map<string, number>();
    for (const [, day] of Object.entries(plan)) {
      for (const s of day.slots ?? []) {
        if (s.kind !== "Soru çözümü" || s.exam !== "AYT") continue;
        const k = `${s.subject}/${s.topic}`;
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    const dup = [...counts.entries()].filter(([, n]) => n > 1);
    assert.deepEqual(dup, []);
  });

  it("gerçek pratik varsa gereksiz pending/pratik üretilmez", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const inputs = await realInputs((topics) => {
      const rows = topics.filter((t: any) => t.exam === "AYT" && t.topic === "Trigonometri");
      for (const r of rows) {
        r.status = "Bitti";
        r.total = 18;
        r.correct = 14;
        r.wrong = 4;
        r.lastStudy = "2027-01-10";
        r.reviewDate = "2027-02-20";
      }
    });
    inputs.daily.push(
      { id: "d1", date: "2027-01-10", subject: "Matematik", topic: "Trigonometri", kind: "Konu anlatımı", minutes: 55, questions: 0, correct: 0, wrong: 0, note: "", topicRefs: ["AYT|Matematik|Trigonometri"] },
      { id: "d2", date: "2027-01-11", subject: "Matematik", topic: "Trigonometri", kind: "Soru çözümü", minutes: 55, questions: 18, correct: 14, wrong: 4, note: "", topicRefs: ["AYT|Matematik|Trigonometri"] },
    );
    const plan = F.ensureFrozen(inputs, {}, "2027-01-12") as Plan;
    const prac = Object.values(plan).flatMap((day) =>
      (day.slots ?? []).filter((s) => s.kind === "Soru çözümü" && s.topic === "Trigonometri"),
    );
    assert.equal(prac.length, 0);
  });
});

// ---------------------------------------------------------------------------
// Recovery: gerçek müfredat + gerçek AYT kapısı + gerçek recovery rotasyonu.
// Aday gün taraması: rotasyon indeksi "Konu anlatımı"na denk gelen ve motorun
// yeniden anlatımı fiilen planladığı ilk gün seçilir (sabit tarih yok).
// ---------------------------------------------------------------------------

/**
 * Q4 — borç yolunun motor sınaması.
 *
 * Eski sürüm plan yoğunluğuna bağlıydı (yeniden anlatım günü dolmalı ki pratik
 * taşsın). Birleştirme sonrası günlerde boşluk oluştuğu için borç yolu hiç
 * tetiklenmiyordu; test de yanlışlıkla rotasyon pratiğini sayıyordu. Burada
 * `pendingPractice` haritası doğrudan verilir: sınanan şey motorun borçtan
 * pratik üretmesi, plan yoğunluğu değil.
 */
const DEBT_TOPIC = "Uzun Konu";
const DEBT_KEY = "TYT|Matematik|Uzun Konu";

function debtTopics(done: boolean, exam = "TYT") {
  return [0, 1, 2].map((i) => ({
    id: `d${i}`,
    exam,
    subject: "Matematik",
    topic: DEBT_TOPIC,
    subtopic: `s${i}`,
    status: done ? "Bitti" : "Başlamadım",
    total: done ? 40 : null,
    correct: done ? 20 : null,
    wrong: done ? 20 : null,
    lastStudy: done ? "2027-02-01" : "",
    reviewDate: done ? "2027-03-15" : "",
    source: "",
    note: "",
  }));
}

async function planWithDebt(topics: any[], key = DEBT_KEY) {
  const E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  const T = await server.ssrLoadModule("/src/lib/smart/types.ts");
  const S = { ...T.DEFAULT_SETTINGS, programStart: "2027-02-01", examDate: "2027-06-19" };
  const pending = new Map([[key, "2027-02-01"]]);
  const { slots } = E.buildDailyPlan(
    topics, [], [], [], [], S, [], "2027-03-01", new Set(), undefined, undefined,
    { pendingPractice: pending },
  );
  return slots as any[];
}

const debtSlots = (slots: any[]) =>
  slots.filter(
    (s) => s.kind === "Soru çözümü" && s.topic === DEBT_TOPIC && String(s.reason ?? "").startsWith("Uzun konu pratiği"),
  );
const practiceSlots = (slots: any[]) => slots.filter((s) => s.kind === "Soru çözümü" && s.topic === DEBT_TOPIC);

describe("Q4 — pending pratik borcu (motor)", () => {
  it("A: borç haritasındaki konu için tam 1 pratik yazılır", async () => {
    const slots = await planWithDebt(debtTopics(true) as any[]);
    const debts = debtSlots(slots);
    assert.equal(debts.length, 1, `borç pratiği ${debts.length} kez yazıldı`);
    assert.equal(debts[0].minutes, 55, "borç pratiği TOPIC_MINUTES olmalı");
    assert.equal(debts[0].targetQ, 18, "borç pratiği 18 soru hedeflemeli");
    assert.equal(practiceSlots(slots).length, 1, "aynı gün ikinci pratik yazıldı");
  });

  it("C: borç doğru koşulda OLUŞUR ve ertesi gün göreve dönüşür", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    // Borç yalnız AYT konularında oluşur (frozen.ts applyPendingDay).
    const AYT_KEY = "AYT|Matematik|Uzun Konu";
    const lecture = { kind: "Konu anlatımı", exam: "AYT", subject: "Matematik", topic: DEBT_TOPIC };
    const rows = F.topicRowCount([lecture, lecture, lecture]);
    // Anlatım var, pratik yok → borç açılır (oluşum).
    const pending = F.pendingPracticeFrom(
      [{ date: "2027-02-02", slots: [lecture] }],
      rows,
      F.practiceIndex([]),
    );
    assert.equal(pending.get(AYT_KEY), "2027-02-02", "borç oluşmadı");
    // Aynı anlatım için pratik varsa borç açılmaz.
    const withPractice = F.pendingPracticeFrom(
      [{ date: "2027-02-02", slots: [lecture] }],
      rows,
      F.practiceIndex([{ id: "p1", date: "2027-02-03", subject: "Matematik", topic: DEBT_TOPIC, kind: "Soru çözümü" }]),
    );
    assert.equal(withPractice.size, 0, "pratik varken borç açıldı");
    // Oluşan borç plana görev olarak yansır (tüketim).
    const slots = await planWithDebt(debtTopics(true, "AYT") as any[], AYT_KEY);
    assert.equal(debtSlots(slots).length, 1, "borç göreve dönüşmedi");
  });

  it("B: anlatım aynı güne denk gelirse borç ikinci pratik üretmez", async () => {
    const slots = await planWithDebt(debtTopics(false) as any[]);
    const lectures = slots.filter((s) => s.kind === "Konu anlatımı" && s.topic === DEBT_TOPIC);
    assert.equal(lectures.length, 1, "konu anlatımı yazılmadı");
    assert.equal(practiceSlots(slots).length, 1, "anlatım günü birden fazla pratik yazıldı");
    assert.equal(debtSlots(slots).length, 0, "anlatım varken borç pratiği de yazıldı");
  });
});

// TYT ve AYT aynı `ders|konu` adını taşıyan gerçek çift (ör. Matematik|Kümeler).
// Pratik anahtarı sınav ayırmalı: bir sınavın pratiği diğerinin kaydını bastırmamalı.
async function crossExamPair() {
  const curriculum = (await server.ssrLoadModule("/src/data/curriculum.json")).default as any[];
  const byTopic = new Map<string, { tyt: any[]; ayt: any[] }>();
  for (const t of curriculum) {
    const k = `${t.subject}|${t.topic}`;
    const e = byTopic.get(k) ?? { tyt: [], ayt: [] };
    if (t.exam === "TYT") e.tyt.push(t);
    else e.ayt.push(t);
    byTopic.set(k, e);
  }
  for (const [k, v] of byTopic) if (v.tyt.length >= 1 && v.ayt.length >= 1) return { key: k, rows: v };
  throw new Error("ortak adlı TYT/AYT çifti bulunamadı");
}

const slotsOf = (plan: Plan, key: string) =>
  Object.entries(plan)
    .flatMap(([date, day]) => (day.slots ?? []).filter((s) => !s.life).map((s) => ({ date, slot: s })))
    .filter((x) => `${x.slot.exam}|${x.slot.subject}|${x.slot.topic}` === key)
    .map((x) => `${x.date}:${x.slot.kind}`);

describe("Q4 — TYT/AYT pratik anahtarı ayrımı", () => {
  it("TYT pratiği aynı adlı AYT konusunun planını değiştirmez", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const { key } = await crossExamPair();
    const [subject, topic] = key.split("|");
    const aytKey = `AYT|${key}`;
    const base = await realInputs();
    const withTyt = await realInputs();
    withTyt.daily.push({
      id: "x1", date: "2027-01-05", subject, topic, kind: "Soru çözümü",
      minutes: 40, questions: 18, correct: 15, wrong: 3, note: "", topicRefs: [`TYT|${key}`],
    });
    const a = slotsOf(F.ensureFrozen(base, {}, "2027-02-01") as Plan, aytKey);
    const b = slotsOf(F.ensureFrozen(withTyt, {}, "2027-02-01") as Plan, aytKey);
    assert.deepEqual(b, a, "TYT pratiği AYT planını etkiledi");
  });

  it("AYT pratiği aynı adlı TYT konusunun planını değiştirmez", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const { key } = await crossExamPair();
    const [subject, topic] = key.split("|");
    const tytKey = `TYT|${key}`;
    const base = await realInputs();
    const withAyt = await realInputs();
    withAyt.daily.push({
      id: "y1", date: "2027-01-05", subject, topic, kind: "Soru çözümü",
      minutes: 40, questions: 18, correct: 15, wrong: 3, note: "", topicRefs: [`AYT|${key}`],
    });
    const a = slotsOf(F.ensureFrozen(base, {}, "2027-02-01") as Plan, tytKey);
    const b = slotsOf(F.ensureFrozen(withAyt, {}, "2027-02-01") as Plan, tytKey);
    assert.deepEqual(b, a, "AYT pratiği TYT planını etkiledi");
  });

  it("aynı sınavdaki gerçek pratik kendi pending kaydını bastırır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const inputs = await realInputs((topics) => {
      for (const r of topics.filter((t: any) => t.exam === "AYT" && t.topic === "Trigonometri")) {
        r.status = "Bitti"; r.total = 18; r.correct = 14; r.wrong = 4;
        r.lastStudy = "2027-01-10"; r.reviewDate = "2027-02-20";
      }
    });
    inputs.daily.push(
      { id: "z1", date: "2027-01-10", subject: "Matematik", topic: "Trigonometri", kind: "Konu anlatımı", minutes: 55, questions: 0, correct: 0, wrong: 0, note: "", topicRefs: ["AYT|Matematik|Trigonometri"], applied: { total: 18, correct: 14, wrong: 4 } },
      { id: "z2", date: "2027-01-11", subject: "Matematik", topic: "Trigonometri", kind: "Soru çözümü", minutes: 55, questions: 18, correct: 14, wrong: 4, note: "", topicRefs: ["AYT|Matematik|Trigonometri"] },
    );
    const plan = F.ensureFrozen(inputs, {}, "2027-01-12") as Plan;
    const pending = Object.values(plan).flatMap((day) =>
      (day.slots ?? []).filter((s) => s.kind === "Soru çözümü" && s.topic === "Trigonometri" && String(s.reason ?? "").startsWith("Uzun konu pratiği")),
    );
    assert.equal(pending.length, 0, "aynı sınav pratiği pending'i bastırmadı");
  });
});

describe("M1 — pending haritası saf fonksiyonu (gerçek regresyon)", () => {
  const lec = (exam: string, topic: string) => ({ kind: "Konu anlatımı", exam, subject: "Matematik", topic });
  const prac = (exam: string, topic: string) => ({ kind: "Soru çözümü", exam, subject: "Matematik", topic });
  const row = (exam: string, date: string, kind: string) => ({
    id: `${exam}-${date}`, date, subject: "Matematik", topic: "Polinomlar", kind,
    minutes: 55, questions: 0, correct: 0, wrong: 0, note: "", topicRefs: [`${exam}|Matematik|Polinomlar`],
  });

  it("TYT pratiği aynı adlı AYT borcunu kapatmaz", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const rows = F.topicRowCount([lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar")]);
    // 03.02'de TYT pratiği: hem daily kaydı hem plan slotu olarak verilir.
    const practice = F.practiceIndex([row("TYT", "2027-02-03", "Soru çözümü")] as any);
    const days = [
      { date: "2027-02-02", slots: [lec("AYT", "Polinomlar")] },
      { date: "2027-02-03", slots: [prac("TYT", "Polinomlar")] },
    ];
    const pending = F.pendingPracticeFrom(days, rows, practice);
    assert.equal(pending.get("AYT|Matematik|Polinomlar"), "2027-02-02", "TYT pratiği AYT borcunu kapattı");
  });

  it("AYT pratiği yalnızca AYT borcunu kapatır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const rows = F.topicRowCount([lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar")]);
    const practice = F.practiceIndex([row("AYT", "2027-02-04", "Soru çözümü")] as any);
    const days = [
      { date: "2027-02-02", slots: [lec("AYT", "Polinomlar")] },
      { date: "2027-02-04", slots: [prac("AYT", "Polinomlar")] },
    ];
    assert.equal(F.pendingPracticeFrom(days, rows, practice).size, 0);
  });

  it("anlatımdan önceki eski pratik borcu kapatmaz", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const rows = F.topicRowCount([lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar"), lec("AYT", "Polinomlar")]);
    const practice = F.practiceIndex([row("AYT", "2027-01-20", "Soru çözümü")] as any);
    const pending = F.pendingPracticeFrom([{ date: "2027-02-02", slots: [lec("AYT", "Polinomlar")] }], rows, practice);
    assert.equal(pending.get("AYT|Matematik|Polinomlar"), "2027-02-02");
  });
});

describe("M1b — pending yardımcı sözleşmeleri", () => {
  const SLOT = (kind: string, exam = "AYT") => ({ kind, exam, subject: "Matematik", topic: "Polinomlar" });
  const LONG = (F: any) => F.topicRowCount([SLOT("Konu anlatımı"), SLOT("Konu anlatımı"), SLOT("Konu anlatımı")]);
  const KEY = "AYT|Matematik|Polinomlar";

  it("T1 — borç tarihi `date` argümanından yazılır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const pending = new Map<string, string>();
    F.applyPendingDay(pending, { date: "2027-02-02", slots: [SLOT("Konu anlatımı")] }, LONG(F), F.practiceIndex([]));
    assert.equal(pending.get(KEY), "2027-02-02");
  });

  it("T2a — topicRefs'siz eski pratik önce ise borç yine açılır", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const practice = F.practiceIndex([
      { id: "l1", date: "2027-01-20", subject: "Matematik", topic: "Polinomlar", kind: "Soru çözümü" },
    ] as any);
    assert.equal(practice.legacy.get("Matematik|Polinomlar"), "2027-01-20", "eski kayıt legacy dizinine girmedi");
    const pending = F.pendingPracticeFrom([{ date: "2027-02-02", slots: [SLOT("Konu anlatımı")] }], LONG(F), practice);
    assert.equal(pending.get(KEY), "2027-02-02");
  });

  it("T2b — topicRefs'siz pratik anlatımdan sonra ise borç açılmaz", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const practice = F.practiceIndex([
      { id: "l2", date: "2027-02-05", subject: "Matematik", topic: "Polinomlar", kind: "Soru çözümü" },
    ] as any);
    const pending = F.pendingPracticeFrom([{ date: "2027-02-02", slots: [SLOT("Konu anlatımı")] }], LONG(F), practice);
    assert.equal(pending.size, 0, "legacy pratik borcu kapatmadı");
  });

  it("T3 — yeniden anlatım pending tarihini sıfırlar", async () => {
    const F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
    const days = [
      { date: "2027-02-01", slots: [SLOT("Konu anlatımı")] },
      { date: "2027-02-10", slots: [SLOT("Konu anlatımı")] },
    ];
    assert.equal(F.pendingPracticeFrom(days, LONG(F), F.practiceIndex([])).get(KEY), "2027-02-10");
  });
});
