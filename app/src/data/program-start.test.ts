/**
 * Program başlangıç tarihi ve hedef/sınav çapaları — regresyon testleri.
 *
 * Program başlangıcı 26.11.2026 Perşembe'dan 27.11.2026 Cuma'ya alındı. Bu
 * dosya, tarih kaydırmasının yalnızca başlangıcı değiştirdiğini; sınav
 * tarihlerinin, tur hedeflerinin, kapasite basamaklarının ve AYT ön koşul
 * kapılarının DEĞİŞMEDİĞİNİ kilitler.
 *
 * `vite` ile yüklenir çünkü `roadmap.ts` `@/` takma adı kullanır.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let TYPES: any;
let TARGETS: any;
let BUDGET: any;
let TIMELINE: any;
let RM: any;
let ENGINE: any;
let CURRICULUM: any[];
let NOTICE: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  TYPES = await server.ssrLoadModule("/src/lib/smart/types.ts");
  TARGETS = (await server.ssrLoadModule("/src/data/targets.ts")).TARGETS;
  BUDGET = await server.ssrLoadModule("/src/lib/smart/budget.ts");
  TIMELINE = await server.ssrLoadModule("/src/data/timeline.ts");
  RM = await server.ssrLoadModule("/src/data/roadmap.ts");
  ENGINE = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  CURRICULUM = (await server.ssrLoadModule("/src/data/curriculum.json")).default;
  NOTICE = await server.ssrLoadModule("/src/lib/start-notice.ts");
});

after(async () => {
  await server?.close();
});

describe("program başlangıcı — yeni tarih", () => {
  it("varsayılan program başlangıcı 27.11.2026 (Cuma)", () => {
    assert.equal(TYPES.DEFAULT_SETTINGS.programStart, "2026-11-27");
    assert.equal(TARGETS.programStart, "2026-11-27");
    // 27.11.2026 Cuma olmalı (gün indeksi 5).
    assert.equal(new Date("2026-11-27T12:00:00").getDay(), 5);
  });

  it("sınav tarihleri DEĞİŞMEDİ", () => {
    assert.equal(TYPES.DEFAULT_SETTINGS.examDate, "2027-06-19");
    assert.equal(TARGETS.tytExam, "2027-06-19");
    assert.equal(TARGETS.aytExam, "2027-06-20");
  });

  it("ilk tur hedefleri: TYT 16.02.2027 (gösterilen), AYT 24.04.2027", () => {
    assert.equal(TARGETS.tytRound1, "2027-02-16");
    assert.equal(TARGETS.aytRound1, "2027-04-24");
    assert.equal(TARGETS.aytFlex, "2027-05-08");
    assert.equal(TARGETS.gapFill, "2027-05-18");
  });

  it("motorun TYT faz çapası ayrı tutulur (iç referans 08.02.2027)", () => {
    // Gösterilen hedef 16.02; motor tempo penceresi 08.02 çapasına göre kurulur.
    // Çapa 09.02'ye çekilirse TYT ilk turu hedefin ötesine kayıyor (bkz. targets.ts).
    assert.equal(TARGETS.tytPaceAnchor, "2027-02-08");
  });
});

describe("planlama kuralları — tarih kaydırmasında değişmedi", () => {
  it("günlük kapasite basamakları korundu (330 / 390 / 480)", () => {
    assert.deepEqual(BUDGET.CAPACITY_CURVE, [
      { from: "2026-11-01", minutes: 330 },
      { from: "2026-12-01", minutes: 390 },
      { from: "2027-01-01", minutes: 480 },
    ]);
    assert.equal(BUDGET.dailyCapacity("2026-11-17"), 330);
    assert.equal(BUDGET.dailyCapacity("2026-11-30"), 330);
    assert.equal(BUDGET.dailyCapacity("2026-12-01"), 390);
    assert.equal(BUDGET.dailyCapacity("2027-01-01"), 480);
    assert.equal(BUDGET.dailyCapacity("2027-06-20"), 480);
  });

  it("AYT ön koşul kapıları korundu (Mat 12 / Fiz 4 / Kim 5 / Bio hızlı geçiş)", () => {
    assert.equal(RM.MAT_AYT_GATE.length, 12);
    assert.equal(RM.FIZ_AYT_GATE.length, 4);
    assert.equal(RM.KIM_AYT_GATE.length, 5);
    assert.ok(RM.BIO_SKIP_FOR_FAST.includes("Kalıtım"));
  });

  it("faz takvimi yeni başlangıçtan başlar ve hedef çapalara oturur", () => {
    const tl = TIMELINE.buildTimeline("2026-11-27", "2027-06-19");
    assert.equal(tl[0].from, "2026-11-27");
    assert.equal(tl.at(-1).to, "2027-06-19");
    // Sınırlar görünür hedef tarihlere çapalı (TYT 15.02.2027).
    assert.deepEqual(
      tl.map((p: any) => p.from),
      ["2026-11-27", "2027-02-16", "2027-04-24", "2027-05-08", "2027-05-18"],
    );
  });
  describe("plan üretimi — 27.11.2026 başlangıcı (gerçek ekran çağrısı)", () => {
    const addDays = (d: string, n: number) =>
      new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

    it("program 27.11.2026 Cuma'da başlar; ilk gün akademik görev üretir", () => {
      const S = TYPES.DEFAULT_SETTINGS;
      const { slots } = ENGINE.buildDailyPlan([], [], [], [], [], S, [], "2026-11-27");
      const academic = slots.filter((s: any) => s.exam && s.kind !== "Deneme" && s.kind !== "Yanlış analizi");
      assert.ok(academic.length > 0, "27.11.2026 (program başlangıcı) boş geçti");
      const before = ENGINE.buildDailyPlan([], [], [], [], [], S, [], "2026-11-20");
      assert.equal(before.slots.length, 0, "başlangıç öncesi gün görev üretti");
    });

    it("ilk hafta her çalışma gününde yeni konu açar (pazar hariç)", () => {
      const S = TYPES.DEFAULT_SETTINGS;
      let topics: any[] = CURRICULUM.map((t: any) => ({
        id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`, ...t,
        status: "Başlamadım", total: null, correct: null, wrong: null,
        lastStudy: "", reviewDate: "", source: "", note: "",
      }));
      const lectDays: string[] = [];
      for (let i = 0; i < 7; i++) {
        const date = addDays("2026-11-27", i);
        const { slots } = ENGINE.buildDailyPlan(topics, [], [], [], [], S, [], date);
        const lect = slots.filter((s: any) => s.kind === "Konu anlatımı" && s.exam);
        if (lect.length) lectDays.push(date);
        for (const sl of slots) {
          if (!sl.exam || sl.kind === "Deneme" || sl.kind === "Yanlış analizi") continue;
          if (sl.kind === "Konu anlatımı") {
            topics = topics.map((t: any) =>
              t.exam === sl.exam && t.subject === sl.subject && t.topic === sl.topic && t.status === "Başlamadım"
                ? { ...t, status: "Çalışıyorum", lastStudy: date } : t,
            );
          }
        }
      }
      assert.ok(lectDays.length >= 5, `ilk hafta anlatım günü az: ${lectDays.length}`);
      assert.ok(!lectDays.includes("2026-11-29"), "29.11 Pazar günü yeni konu açıldı");
      assert.equal(lectDays[0], "2026-11-27", "ilk anlatım günü 27.11 olmalı");
    });

    it("tarih kayması hedef/sınav çapalarını değiştirmez", () => {
      assert.equal(TARGETS.tytPaceAnchor, "2027-02-08");
      assert.equal(TARGETS.tytRound1, "2027-02-16");
      assert.equal(TARGETS.aytRound1, "2027-04-24");
      assert.equal(TARGETS.aytFlex, "2027-05-08");
      assert.equal(TARGETS.gapFill, "2027-05-18");
      assert.equal(TARGETS.finalPeriod, "2027-05-18");
      assert.equal(TARGETS.tytExam, "2027-06-19");
      assert.equal(TARGETS.aytExam, "2027-06-20");
    });
  });
});

describe("program başlangıcı uyarısı (Faz 10.57-H.4)", () => {
  const notice = (start: string, today: string) => NOTICE.programStartNotice(start, today);

  it("gelecekteki başlangıç: kalan gün söylenir, ders günü sayılmaz", () => {
    const n = notice("2026-11-27", "2026-11-22");
    assert.equal(n?.kind, "before");
    assert.equal(n?.days, 5);
    assert.match(n?.text ?? "", /27\.11\.2026/);
    assert.match(n?.text ?? "", /5 gün sonra/);
    assert.match(n?.text ?? "", /ders günü sayılmıyor/);
  });

  it("bugünkü başlangıç: uyarı değil, nötr bilgi", () => {
    const n = notice("2026-11-27", "2026-11-27");
    assert.equal(n?.kind, "today");
    assert.equal(n?.days, 0);
    assert.match(n?.text ?? "", /bugün başladı/);
  });

  it("geçmiş başlangıç: kaçıncı gün ve geriye dönük planlama yok", () => {
    const n = notice("2026-11-27", "2026-11-30");
    assert.equal(n?.kind, "after");
    assert.equal(n?.days, 4);
    assert.match(n?.text ?? "", /27\.11\.2026/);
    assert.match(n?.text ?? "", /4\. gün/);
    assert.match(n?.text ?? "", /geriye dönük planlanmaz/);
    assert.equal(notice("2026-11-27", "2026-12-10")?.days, 14);
  });

  it("geçersiz veya boş tarihte uyarı gösterilmez", () => {
    assert.equal(notice("", "2026-11-27"), null);
    assert.equal(notice("2026-11-27", ""), null);
    assert.equal(notice("27.11.2026", "2026-11-27"), null);
    assert.equal(notice("2026-13-01", "2026-11-27"), null);
  });

  it("uyarı hiçbir ayarı, planı veya kullanıcı verisini değiştirmez", () => {
    const settings = { ...TYPES.DEFAULT_SETTINGS };
    const before = JSON.stringify(settings);
    notice(settings.programStart, "2026-11-30");
    notice(settings.programStart, "2026-11-20");
    notice(settings.programStart, settings.programStart);
    assert.equal(JSON.stringify(settings), before, "ayarlar değişmemeli");
    assert.equal(settings.programStart, "2026-11-27", "başlangıç tarihi kaymamalı");

    const topics = CURRICULUM.map((t: any) => ({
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
    const topicsBefore = JSON.stringify(topics);
    const planOf = () =>
      ENGINE.buildDailyPlan(topics, [], [], [], [], TYPES.DEFAULT_SETTINGS, [], "2026-11-30", new Set())
        .slots.map((s: any) => [s.kind, s.exam ?? "", s.subject, s.topic, s.minutes, s.targetQ ?? 0]);
    const planBefore = planOf();
    notice("2026-11-27", "2026-11-30");
    const planAfter = planOf();
    assert.deepEqual(planAfter, planBefore, "uyarı planı değiştirmemeli");
    assert.equal(JSON.stringify(topics), topicsBefore, "konu verisi değişmemeli");
    assert.equal(TYPES.DEFAULT_SETTINGS.programStart, "2026-11-27");
  });
});
