/**
 * Kalıcı program geçmişi testleri.
 *
 * Kanıtlanan iddialar:
 *   1. Dondurulmuş pencerede duran son 7 geçmiş gün ilk açılışta `planHistory`'ye
 *      taşınır; bugün/gelecek taşınmaz.
 *   2. 7 günden eski kayıtlar kalıcıdır: pencere yeniden kurulsa da silinmez.
 *   3. Aynı gün iki kez arşivlenmez (idempotent, gereksiz state yazımı yok).
 *   4. Hiçbir plan görevi kaybolmaz — Paragraf, Problemler, deneme, yanlış
 *      analizi gibi konu dışı görevler dâhil.
 *   5. Yedek round-trip: yeni yedek geçmişi taşır; eski yedekte alan yoksa
 *      içe aktarma bozulmaz ve YEREL geçmiş korunur (R2).
 *   6. Geçmiş görünümü SRS/`daily`/konu verisini DEĞİŞTİRMEZ (saf kopyalama).
 *
 * `vite` ile yüklenir çünkü store `@/` takma adı ve JSON importu kullanır.
 */
import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any, B: any, H: any, T: any, U: any, F: any;

/** Persist testi için tarayıcı depolaması stub'ı (store yüklenmeden önce kurulur). */
const storage = new Map<string, string>();
const ls = {
  getItem: (k: string) => (storage.has(k) ? storage.get(k)! : null),
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
  key: (i: number) => [...storage.keys()][i] ?? null,
  get length() {
    return storage.size;
  },
};
(globalThis as any).localStorage = ls;
(globalThis as any).window = { localStorage: ls };

/** Sahte "bugün"; `todayISO()` bunu okur. */
const FAKE_TODAY = "2026-11-17";
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length === 0) super(FAKE_TODAY + "T12:00:00");
    else super(args[0] as any);
  }
  static now() {
    return new RealDate(FAKE_TODAY + "T12:00:00").getTime();
  }
}

before(async () => {
  (globalThis as any).Date = FakeDate as any;
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  B = await server.ssrLoadModule("/src/lib/backup.ts");
  H = await server.ssrLoadModule("/src/lib/smart/plan-history.ts");
  T = await server.ssrLoadModule("/src/lib/smart/types.ts");
  U = await server.ssrLoadModule("/src/lib/utils.ts");
  F = await server.ssrLoadModule("/src/lib/smart/frozen.ts");
});

after(async () => {
  (globalThis as any).Date = RealDate;
  await server?.close();
});

const st = () => S.useAppStore.getState();
const day = (n: number) => U.addDaysISO(FAKE_TODAY, n);

/** Test görevi — gerçek `PlanSlot` şekli. */
function slot(over: Record<string, unknown> = {}) {
  return {
    id: "s0",
    start: "09:00",
    end: "09:55",
    exam: "TYT",
    subject: "Matematik",
    topic: "Polinomlar",
    kind: "Konu anlatımı",
    targetQ: 0,
    minutes: 55,
    priority: "yüksek",
    reason: "test",
    ...over,
  };
}

function resetStore(programStart = "2026-11-01") {
  S.useAppStore.setState({
    topics: S.seedTopics(),
    archivedTopics: [],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    daily: [],
    settings: { ...T.DEFAULT_SETTINGS, programStart },
    carry: [],
    analyzedWrongs: {},
    branchMockHistory: {},
    frozenPlan: {},
    frozenPlanFrom: "",
    planHistory: {},
    backup: null,
    lastAiComment: null,
  });
}

/** 7 günlük geçmiş + bugün + gelecek içeren sahte pencere. */
function fakeWindow() {
  const plan: Record<string, any> = {};
  for (let i = 1; i <= 7; i++) {
    plan[day(-i)] = { slots: [slot({ id: `f-${i}-s0` })], life: [] };
  }
  plan[day(0)] = { slots: [slot({ id: "today-s0" })], life: [] };
  plan[day(1)] = { slots: [slot({ id: "tomorrow-s0" })], life: [] };
  return plan;
}

describe("plan-history — saf arşivleme", () => {
  it("geçmiş günleri taşır, bugünü ve geleceği taşımaz", () => {
    const hist = H.archivePastDays({}, fakeWindow(), FAKE_TODAY);
    assert.equal(Object.keys(hist).length, 7);
    for (let i = 1; i <= 7; i++) assert.ok(hist[day(-i)], `${day(-i)} arşivde olmalı`);
    assert.equal(hist[day(0)], undefined, "bugün arşivlenmemeli");
    assert.equal(hist[day(1)], undefined, "gelecek arşivlenmemeli");
  });

  it("aynı gün ikinci kez arşivlenmez; değişiklik yoksa aynı referans döner", () => {
    const first = H.archivePastDays({}, fakeWindow(), FAKE_TODAY);
    const second = H.archivePastDays(first, fakeWindow(), FAKE_TODAY);
    assert.equal(second, first, "yeni gün yokken referans korunmalı");
    assert.equal(Object.keys(second).length, 7);
    // Gün içeriği de ezilmez.
    assert.equal(second[day(-1)].slots[0].id, "f-1-s0");
  });

  it("7 günden eski kayıtlar kalıcı: pencere boşalsa da silinmez", () => {
    const old = H.archivePastDays({}, { [day(-30)]: { slots: [slot({ id: "old" })], life: [] } }, FAKE_TODAY);
    assert.ok(old[day(-30)]);
    // Plan yeniden kuruldu (boş pencere) — arşiv aynen kalır.
    const afterReplan = H.archivePastDays(old, {}, FAKE_TODAY);
    assert.equal(afterReplan, old);
    assert.ok(afterReplan[day(-30)], "eski gün korunmalı");
  });

  it("hiçbir görev kaybolmaz: konu dışı görevler dâhil tümü kopyalanır", () => {
    const slots = [
      slot({ id: "a", kind: "Konu anlatımı", exam: "TYT", subject: "Matematik", topic: "Polinomlar" }),
      slot({ id: "b", kind: "Soru çözümü", exam: "TYT", subject: "Matematik", topic: "Polinomlar", start: "10:00", end: "10:55" }),
      slot({ id: "c", kind: "Tekrar", exam: "AYT", subject: "Fizik", topic: "Hareket" }),
      slot({ id: "d", kind: "Soru çözümü", exam: "TYT", subject: "Türkçe", topic: "Paragraf", targetQ: 20 }),
      slot({ id: "e", kind: "Soru çözümü", exam: "TYT", subject: "Matematik", topic: "Problemler", targetQ: 10 }),
      slot({ id: "f", kind: "Deneme", exam: "TYT", subject: "Deneme", topic: "TYT Denemesi", targetQ: 120 }),
      slot({ id: "g", kind: "Yanlış analizi", exam: "TYT", subject: "Yanlış", topic: "Analiz", targetQ: 0 }),
      slot({ id: "h", kind: "Konu anlatımı", exam: "TYT", subject: "Matematik", topic: "Polinomlar", start: "11:00", end: "11:55" }),
    ];
    const hist = H.archivePastDays({}, { [day(-2)]: { slots, life: [slot({ id: "l0", life: true, topic: "Öğle yemeği", exam: "", subject: "" })] } }, FAKE_TODAY);
    const kept = hist[day(-2)];
    assert.equal(kept.slots.length, slots.length, "görev sayısı korunmalı");
    assert.deepEqual(kept.slots.map((s: any) => s.id), slots.map((s) => s.id));
    assert.equal(kept.life.length, 1, "yaşam blokları da saklanır");
  });

  it("kopya bağımsızdır: arşiv sonradan değişen plan nesnesini izlemez", () => {
    const live = { [day(-1)]: { slots: [slot({ id: "x", topic: "Eski Ad" })], life: [] } };
    const hist = H.archivePastDays({}, live, FAKE_TODAY);
    live[day(-1)].slots[0].topic = "Yeni Ad";
    assert.equal(hist[day(-1)].slots[0].topic, "Eski Ad");
  });

  it("sanitize: bozuk günleri düşürür, geçerli günleri korur", () => {
    const clean = H.sanitizePlanHistory({
      "2026-11-10": { slots: [slot({ id: "ok" })], life: [], archivedAt: "2026-11-11T00:00:00.000Z" },
      "bozuk": { slots: [] },
      "2026-11-11": { life: [] },
      "2026-11-12": null,
    });
    assert.deepEqual(Object.keys(clean), ["2026-11-10"]);
    assert.equal(clean["2026-11-10"].slots.length, 1);
    assert.equal(H.sanitizePlanHistory(undefined) && Object.keys(H.sanitizePlanHistory(undefined)).length, 0);
  });
});

describe("plan-history — yedek uyumluluğu", () => {
  const base = () => ({
    topics: [S.seedTopics()[0]],
    archivedTopics: [],
    wrongs: [],
    tytExams: [],
    aytExams: [],
    daily: [],
    settings: { ...T.DEFAULT_SETTINGS, programStart: "2026-11-01" },
    carry: [],
    analyzedWrongs: {},
    branchMockHistory: {},
  });

  it("yeni yedek geçmişi taşır (round-trip)", () => {
    const data = { ...base(), planHistory: { [day(-3)]: { date: day(-3), slots: [slot({ id: "h1" })], life: [], archivedAt: "2026-11-15T00:00:00.000Z" } } };
    const parsed = B.parseBackup(B.serializeBackup(data));
    assert.equal(parsed.ok, true);
    assert.deepEqual(Object.keys(parsed.data.planHistory), [day(-3)]);
    assert.equal(parsed.data.planHistory[day(-3)].slots[0].id, "h1");
  });

  it("eski yedekte alan yoksa boş kabul edilir, dosya reddedilmez", () => {
    const raw = {
      format: "netdefter-yks-backup",
      version: 1,
      exportedAt: "2026-11-03T00:00:00.000Z",
      app: "NetDefter",
      data: base(),
    };
    assert.equal("planHistory" in raw.data, false, "eski yedekte alan yok");
    const parsed = B.parseBackup(JSON.stringify(raw));
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.data.planHistory, {});
  });

  it("bozuk planHistory yedeği reddetmez, temizler", () => {
    const data = { ...base(), planHistory: { "2026-13-99": { slots: [] }, [day(-4)]: "bozuk" } };
    const parsed = B.parseBackup(B.serializeBackup(data));
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.data.planHistory, {});
  });
});

describe("plan-history — store entegrasyonu", () => {
  beforeEach(() => resetStore());

  it("ensurePlan son 7 geçmiş günü arşive taşır; daily/topics değişmez", () => {
    const plan = fakeWindow();
    S.useAppStore.setState({ frozenPlan: plan });
    const dailyBefore = JSON.stringify(st().daily);
    const topicsBefore = JSON.stringify(st().topics);
    st().ensurePlan();
    const hist = st().planHistory;
    for (let i = 1; i <= 7; i++) {
      assert.ok(hist[day(-i)], `${day(-i)} arşivlenmeli`);
      assert.equal(hist[day(-i)].slots.length, plan[day(-i)].slots.length, "görev kaybı yok");
    }
    assert.equal(hist[day(0)], undefined);
    assert.equal(JSON.stringify(st().daily), dailyBefore, "daily değişmemeli");
    assert.equal(JSON.stringify(st().topics), topicsBefore, "konu verisi değişmemeli");
  });

  it("ensurePlan ikinci kez çağrılınca aynı gün çoğalmaz", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().ensurePlan();
    const first = st().planHistory;
    st().ensurePlan();
    assert.equal(Object.keys(st().planHistory).length, 7);
    assert.equal(st().planHistory, first, "değişiklik yokken referans korunmalı");
  });

  it("replanProgram geçmişi silmez", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().ensurePlan();
    const keysBefore = Object.keys(st().planHistory).sort();
    st().replanProgram();
    assert.deepEqual(Object.keys(st().frozenPlan), [], "pencere sıfırlanır");
    assert.deepEqual(Object.keys(st().planHistory).sort(), keysBefore, "arşiv korunur");
  });

  it("resetAll geçmişi korur ve yedeğe koyar", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().ensurePlan();
    const keysBefore = Object.keys(st().planHistory).sort();
    st().resetAll();
    assert.deepEqual(Object.keys(st().planHistory).sort(), keysBefore);
    assert.ok(st().backup?.planHistory, "yedek anlık görüntüsü geçmişi taşımalı");
    assert.deepEqual(Object.keys(st().backup.planHistory).sort(), keysBefore);
  });

  it("restoreBackup eski yedekte (alan yok) mevcut geçmişi silmez", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().ensurePlan();
    const keysBefore = Object.keys(st().planHistory).sort();
    const legacy = { at: "2026-11-01T00:00:00.000Z", ...B.toSnapshot({ ...JSON.parse(JSON.stringify(st())), planHistory: undefined }) };
    delete legacy.planHistory;
    S.useAppStore.setState({ backup: legacy });
    st().restoreBackup();
    assert.deepEqual(Object.keys(st().planHistory).sort(), keysBefore);
  });

  it("importData: geçmiş varsa birleştirir, alan yoksa yereli korur", () => {
    const snapshot = JSON.parse(JSON.stringify(st()));
    const base = {
      topics: [snapshot.topics[0]],
      archivedTopics: [],
      wrongs: [],
      tytExams: [],
      aytExams: [],
      daily: [],
      settings: snapshot.settings,
      carry: [],
      analyzedWrongs: {},
      branchMockHistory: {},
    };
    const entry = { date: day(-5), slots: [slot({ id: "imp" })], life: [], archivedAt: "2026-11-12T00:00:00.000Z" };

    const withHistory = st().importData({ ...base, planHistory: { [day(-5)]: entry } });
    assert.equal(withHistory.ok, true, withHistory.ok ? "" : withHistory.error);
    assert.equal(st().planHistory[day(-5)]?.slots[0]?.id, "imp");

    const withoutHistory = st().importData({ ...base });
    assert.equal(withoutHistory.ok, true, withoutHistory.ok ? "" : withoutHistory.error);
    assert.equal(st().planHistory[day(-5)]?.slots[0]?.id, "imp", "alan yoksa yerel geçmiş korunur");
  });
});

describe("plan-history — R1: plan etkileyen ayar geçmişi silmez", () => {
  beforeEach(() => resetStore());

  it("updateSettings önce arşivler, sonra pencereyi sıfırlar", () => {
    const plan = fakeWindow();
    S.useAppStore.setState({ frozenPlan: plan, frozenPlanFrom: day(-7) });
    st().updateSettings({ studyMinutes: 300 });

    assert.deepEqual(Object.keys(st().frozenPlan), [], "pencere sıfırlanmalı");
    assert.equal(st().frozenPlanFrom, "");
    assert.equal(st().settings.studyMinutes, 300, "ayar uygulanmalı");
    for (let i = 1; i <= 7; i++) {
      const archived = st().planHistory[day(-i)];
      assert.ok(archived, `${day(-i)} arşivlenmeli`);
      assert.deepEqual(archived.slots, plan[day(-i)].slots, "görev kaybı yok");
    }
    assert.equal(st().planHistory[day(0)], undefined, "bugün arşivlenmemeli");
    assert.equal(st().planHistory[day(1)], undefined, "gelecek arşivlenmemeli");
  });

  it("plan etkilemeyen ayar pencereye ve arşive dokunmaz", () => {
    const plan = fakeWindow();
    S.useAppStore.setState({ frozenPlan: plan });
    st().updateSettings({ wake: "06:30" });
    assert.equal(st().frozenPlan, plan, "pencere korunmalı");
    assert.deepEqual(st().planHistory, {}, "arşiv değişmemeli");
  });

  it("programStart değişimi de arşivleyerek ilerler", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().updateSettings({ programStart: day(0) });
    assert.equal(st().settings.programStart, day(0));
    assert.deepEqual(Object.keys(st().frozenPlan), []);
    for (let i = 1; i <= 7; i++) assert.ok(st().planHistory[day(-i)], `${day(-i)} korunmalı`);
  });

  it("aynı günler ikinci kez arşivlenmez", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().updateSettings({ studyMinutes: 300 });
    const first = st().planHistory;
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().updateSettings({ studyMinutes: 240 });
    assert.equal(st().planHistory, first, "var olan arşiv ezilmemeli");
    assert.equal(Object.keys(st().planHistory).length, 7);
  });
});

describe("plan-history — R2: içe aktarma birleştirmesi", () => {
  beforeEach(() => resetStore());

  function backupData(planHistory?: unknown) {
    const snap = JSON.parse(JSON.stringify(st()));
    const data: Record<string, unknown> = {
      topics: [snap.topics[0]],
      archivedTopics: [],
      wrongs: [],
      tytExams: [],
      aytExams: [],
      daily: [],
      settings: snap.settings,
      carry: [],
      analyzedWrongs: {},
      branchMockHistory: {},
    };
    if (planHistory !== undefined) data.planHistory = planHistory;
    return data;
  }

  const entry = (id: string) => ({ slots: [slot({ id })], life: [], archivedAt: "2026-11-16T00:00:00.000Z" });

  it("planHistory alanı olmayan eski yedek yerel geçmişi silmez", () => {
    const local = { [day(-6)]: { date: day(-6), ...entry("local") } };
    S.useAppStore.setState({ planHistory: local });
    const res = st().importData(backupData());
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.deepEqual(Object.keys(st().planHistory), [day(-6)]);
    assert.equal(st().planHistory[day(-6)].slots[0].id, "local");
  });

  it("çakışan tarihte yedek kazanır, tek taraflı günler korunur", () => {
    S.useAppStore.setState({
      planHistory: {
        [day(-6)]: { date: day(-6), ...entry("local-old") },
        [day(-3)]: { date: day(-3), ...entry("only-local") },
      },
    });
    const res = st().importData(
      backupData({
        [day(-6)]: { date: day(-6), ...entry("backup-new") },
        [day(-4)]: { date: day(-4), ...entry("only-backup") },
      }),
    );
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.equal(st().planHistory[day(-6)].slots[0].id, "backup-new", "yedek kazanmalı");
    assert.equal(st().planHistory[day(-3)].slots[0].id, "only-local", "yalnız yerelde olan korunmalı");
    assert.equal(st().planHistory[day(-4)].slots[0].id, "only-backup", "yalnız yedekte olan eklenmeli");
    assert.equal(Object.keys(st().planHistory).length, 3);
  });

  it("bozuk yedek geçmişi temizlenir, yerel geçmiş bozulmaz", () => {
    S.useAppStore.setState({ planHistory: { [day(-6)]: { date: day(-6), ...entry("local") } } });
    const res = st().importData(backupData({ "2026-13-99": { slots: [] }, [day(-2)]: "bozuk" }));
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.deepEqual(Object.keys(st().planHistory), [day(-6)], "geçersiz yedek günleri düşer");
  });

  it("boş planHistory nesnesi yerel geçmişi silmez", () => {
    S.useAppStore.setState({ planHistory: { [day(-6)]: { date: day(-6), ...entry("local") } } });
    const res = st().importData(backupData({}));
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.deepEqual(Object.keys(st().planHistory), [day(-6)]);
  });
});

describe("plan-history — R3: geçmiş seçilebilirliği", () => {
  beforeEach(() => resetStore());

  it("arşiv boşken alt sınır program başlangıcıdır", () => {
    const r = H.historyRange("2026-11-01", {}, FAKE_TODAY);
    assert.equal(r.min, "2026-11-01");
    assert.equal(r.max, day(-1));
    assert.equal(r.available, true);
  });

  it("arşiv daha eskiyse alt sınır arşive iner", () => {
    const hist = H.archivePastDays({}, { [day(-20)]: { slots: [slot()], life: [] } }, FAKE_TODAY);
    const r = H.historyRange("2026-11-10", hist, FAKE_TODAY);
    assert.equal(r.min, day(-20));
  });

  it("üst sınır daima dün: bugün ve gelecek kilitli", () => {
    const r = H.historyRange("2026-11-01", {}, FAKE_TODAY);
    assert.ok(r.max < FAKE_TODAY, "bugün seçilememeli");
    assert.ok(r.max < day(1), "gelecek seçilememeli");
    assert.equal(r.max, day(-1));
  });

  it("program başlamadıysa ve arşiv yoksa aralık boştur", () => {
    const r = H.historyRange(day(3), {}, FAKE_TODAY);
    assert.equal(r.available, false);
  });

  it("replanProgram sonrası eski tarihler seçilebilir kalır", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().ensurePlan();
    st().replanProgram();
    assert.equal(st().settings.programStart, FAKE_TODAY, "replan başlangıcı bugüne çeker");
    const r = H.historyRange(st().settings.programStart, st().planHistory, FAKE_TODAY);
    assert.equal(r.available, true, "geçmiş hâlâ seçilebilmeli");
    assert.equal(r.min, day(-7), "alt sınır arşive inmeli");
    assert.ok(r.min < st().settings.programStart);
  });

  it("programStart elle bugüne alınsa da arşiv görünür", () => {
    S.useAppStore.setState({ frozenPlan: fakeWindow() });
    st().updateSettings({ programStart: day(0) });
    const r = H.historyRange(st().settings.programStart, st().planHistory, FAKE_TODAY);
    assert.equal(r.available, true);
    assert.equal(r.min, day(-7));
    assert.equal(r.max, day(-1));
  });
});

describe("plan-history — R4: migration koruması", () => {
  it("takvim kaydırması geçmiş günleri arşivler, geleceği atar", () => {
    const frozen = {
      [day(-2)]: { slots: [slot({ id: "past" })], life: [] },
      [day(5)]: { slots: [slot({ id: "future" })], life: [] },
    };
    const src = {
      settings: { ...T.DEFAULT_SETTINGS, programStart: "2026-11-26" },
      frozenPlan: frozen,
      frozenPlanFrom: day(-7),
      planHistory: {},
    };
    const out: any = S.migratePersistedState(src, 9);
    assert.equal(out.settings.programStart, "2026-11-27");
    assert.deepEqual(out.frozenPlan, {}, "pencere temizlenir");
    assert.equal(out.planHistory[day(-2)]?.slots[0]?.id, "past", "geçmiş arşive taşınmalı");
    assert.equal(out.planHistory[day(5)], undefined, "gelecek arşivlenmemeli");
    assert.equal(src.frozenPlan[day(-2)].slots[0].id, "past", "girdi mutasyona uğramamalı");
  });

  it("mevcut arşiv migration sırasında ezilmez", () => {
    const existing = { [day(-9)]: { date: day(-9), slots: [slot({ id: "keep" })], life: [], archivedAt: "" } };
    const out: any = S.migratePersistedState(
      {
        settings: { ...T.DEFAULT_SETTINGS, programStart: "2026-11-26" },
        frozenPlan: { [day(-2)]: { slots: [slot({ id: "new" })], life: [] } },
        planHistory: existing,
      },
      9,
    );
    assert.equal(out.planHistory[day(-9)].slots[0].id, "keep");
    assert.equal(out.planHistory[day(-2)].slots[0].id, "new");
  });

  it("elle ayarlanmış tarihte pencere ve arşiv dokunulmaz", () => {
    const frozen = { [day(-2)]: { slots: [slot({ id: "x" })], life: [] } };
    const out: any = S.migratePersistedState(
      { settings: { ...T.DEFAULT_SETTINGS, programStart: "2026-12-01" }, frozenPlan: frozen, planHistory: {} },
      9,
    );
    assert.equal(out.settings.programStart, "2026-12-01");
    assert.deepEqual(out.frozenPlan, frozen);
    assert.deepEqual(out.planHistory, {});
  });
});

describe("plan-history — H1: importData arşivleyerek temizler", () => {
  beforeEach(() => resetStore());

  function backupData(over: Record<string, unknown> = {}, planHistory?: unknown) {
    const snap = JSON.parse(JSON.stringify(st()));
    const data: Record<string, unknown> = {
      topics: [snap.topics[0]],
      archivedTopics: [],
      wrongs: [],
      tytExams: [],
      aytExams: [],
      daily: [],
      settings: snap.settings,
      carry: [],
      analyzedWrongs: {},
      branchMockHistory: {},
      ...over,
    };
    if (planHistory !== undefined) data.planHistory = planHistory;
    return data;
  }
  const past = () => ({ [day(-1)]: { slots: [slot({ id: "p1" })], life: [] } });

  it("farklı ayarla import: arşivlenmemiş geçmiş gün kaybolmaz", () => {
    S.useAppStore.setState({ frozenPlan: past() });
    const res = st().importData(
      backupData({ settings: { ...T.DEFAULT_SETTINGS, programStart: "2026-11-01", studyMinutes: 180 } }),
    );
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.deepEqual(Object.keys(st().frozenPlan), [], "pencere temizlenmeli (keepPlan=false)");
    assert.equal(st().settings.studyMinutes, 180);
    assert.equal(st().planHistory[day(-1)]?.slots[0]?.id, "p1", "geçmiş arşive taşınmalı");
  });

  it("eski yedek (alan yok) + arşivlenmemiş gün: ikisi de korunur", () => {
    S.useAppStore.setState({
      frozenPlan: past(),
      planHistory: { [day(-5)]: { date: day(-5), slots: [slot({ id: "old" })], life: [], archivedAt: "" } },
    });
    const res = st().importData(backupData({ settings: { ...T.DEFAULT_SETTINGS, studyMinutes: 180 } }));
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.deepEqual(Object.keys(st().planHistory).sort(), [day(-5), day(-1)].sort());
  });

  it("aynı tarihte yedek kazanır; arşivlenen gün de kalır", () => {
    S.useAppStore.setState({ frozenPlan: past() });
    const res = st().importData(
      backupData(
        { settings: { ...T.DEFAULT_SETTINGS, studyMinutes: 180 } },
        { [day(-1)]: { date: day(-1), slots: [slot({ id: "from-backup" })], life: [], archivedAt: "" } },
      ),
    );
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.equal(st().planHistory[day(-1)].slots[0].id, "from-backup", "yedek kazanmalı");
  });

  it("bugün/gelecek pencere korunur (keepPlan=true) ve arşiv değişmez", () => {
    S.useAppStore.setState({
      frozenPlan: {
        [day(0)]: { slots: [slot({ id: "today" })], life: [] },
        [day(2)]: { slots: [slot({ id: "future" })], life: [] },
      },
    });
    const res = st().importData(backupData());
    assert.equal(res.ok, true, res.ok ? "" : res.error);
    assert.ok(st().frozenPlan[day(0)] && st().frozenPlan[day(2)], "pencere korunmalı");
    assert.deepEqual(st().planHistory, {}, "geçmiş yoktu, arşiv boş kalmalı");
  });
});

describe("plan-history — H2: restoreBackup arşivleyerek geri alır", () => {
  beforeEach(() => resetStore());

  function snapshot(over: Record<string, unknown> = {}, dropHistory = false) {
    const snap: any = B.toSnapshot({ ...JSON.parse(JSON.stringify(st())), ...over });
    if (dropHistory) delete snap.planHistory;
    return snap;
  }
  const past = () => ({ [day(-1)]: { slots: [slot({ id: "p1" })], life: [] } });

  it("eski snapshot (alan yok): yerel geçmiş korunur", () => {
    S.useAppStore.setState({
      planHistory: { [day(-5)]: { date: day(-5), slots: [slot({ id: "old" })], life: [], archivedAt: "" } },
    });
    S.useAppStore.setState({ backup: snapshot({}, true) });
    st().restoreBackup();
    assert.equal(st().planHistory[day(-5)]?.slots[0]?.id, "old");
  });

  it("arşivlenmemiş geçmiş gün geri almadan önce arşivlenir", () => {
    S.useAppStore.setState({ frozenPlan: past() });
    S.useAppStore.setState({ backup: snapshot({ frozenPlan: {} }, true) });
    st().restoreBackup();
    assert.deepEqual(Object.keys(st().frozenPlan), [], "pencere temizlenir");
    assert.equal(st().planHistory[day(-1)]?.slots[0]?.id, "p1");
  });

  it("aynı tarihte snapshot kaydı kazanır", () => {
    S.useAppStore.setState({ planHistory: { [day(-3)]: { date: day(-3), slots: [slot({ id: "local" })], life: [], archivedAt: "" } } });
    S.useAppStore.setState({
      backup: snapshot({ planHistory: { [day(-3)]: { date: day(-3), slots: [slot({ id: "snap" })], life: [], archivedAt: "" } } }),
    });
    st().restoreBackup();
    assert.equal(st().planHistory[day(-3)].slots[0].id, "snap");
  });

  it("snapshot'ta boş planHistory varsa yerel geçmiş silinmez", () => {
    S.useAppStore.setState({ planHistory: { [day(-3)]: { date: day(-3), slots: [slot({ id: "local" })], life: [], archivedAt: "" } } });
    S.useAppStore.setState({ backup: snapshot({ planHistory: {} }) });
    st().restoreBackup();
    assert.equal(st().planHistory[day(-3)]?.slots[0]?.id, "local");
  });

  it("diğer alanların geri alma davranışı bozulmaz", () => {
    const wrongs = [{ id: "w1", date: day(-4), exam: "TYT", subject: "Matematik", topic: "Polinomlar", subtopic: "", source: "", questionNo: "1", reason: "", note: "", reviewDate: "", result: "" }];
    S.useAppStore.setState({ backup: snapshot({ wrongs }) });
    st().restoreBackup();
    assert.equal(st().wrongs.length, 1);
    assert.equal(st().frozenPlanFrom, "", "pencere çıpası temizlenir");
  });
});

describe("plan-history — M1/M8/M9: yaşam blokları, intraday ve persist", () => {
  beforeEach(() => resetStore());

  it("M1: life blokları arşivde saklanır ama çalışma görevi sayılmaz", () => {
    const life = [
      { id: "l1", start: "08:00", end: "08:40", exam: "", subject: "", topic: "Kahvaltı", kind: "Tekrar", targetQ: 0, minutes: 40, priority: "düşük", reason: "", life: true },
    ];
    S.useAppStore.setState({
      frozenPlan: { [day(-1)]: { slots: [slot({ id: "s1" }), slot({ id: "s2", topic: "Kümeler", start: "10:00", end: "10:55" })], life } },
    });
    st().ensurePlan();
    const archived = st().planHistory[day(-1)];
    assert.equal(archived.slots.length, 2);
    assert.equal(archived.life.length, 1, "life verisi korunmalı");
    assert.equal(archived.life[0].topic, "Kahvaltı", "life içeriği korunmalı");
    // Görünüm katmanı yalnız `slots` kullanır (frozenDaySlots = slots).
    const shown = F.frozenDaySlots(archived);
    assert.equal(shown.length, 2, "life çalışma görevi sayılmamalı");
    assert.ok(shown.every((x: any) => !x.life), "listede life bloğu olmamalı");
  });

  it("M8: applyIntradaySettings arşivlenmemiş geçmişi korur", () => {
    S.useAppStore.setState({ frozenPlan: { [day(-1)]: { slots: [slot({ id: "p1" })], life: [] } } });
    st().applyIntradaySettings({ wake: "06:00" });
    assert.equal(st().planHistory[day(-1)]?.slots[0]?.id, "p1");
    assert.equal(st().settings.wake, "06:00");
  });

  it("M9: persist partialize/merge planHistory'yi taşır ve sanitize eder", () => {
    const opts = S.useAppStore.persist.getOptions();
    S.useAppStore.setState({ planHistory: { [day(-2)]: { date: day(-2), slots: [slot({ id: "keep" })], life: [], archivedAt: "" } } });
    const part = opts.partialize(st());
    assert.ok("planHistory" in part, "partialize alanı taşımalı");
    assert.equal(part.planHistory[day(-2)].slots[0].id, "keep");

    const merged = opts.merge(
      { ...part, planHistory: { ...part.planHistory, "2026-13-99": { slots: [] } } },
      S.useAppStore.getState(),
    );
    assert.equal(merged.planHistory[day(-2)].slots[0].id, "keep");
    assert.equal(merged.planHistory["2026-13-99"], undefined, "geçersiz gün elenmeli");

    const legacy = opts.merge({ ...part, planHistory: undefined }, S.useAppStore.getState());
    assert.deepEqual(legacy.planHistory, {}, "eski kayıtta alan yoksa boş geçmiş");
  });
});
