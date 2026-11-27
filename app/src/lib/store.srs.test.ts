/**
 * Faz 5E.1 — SRS tekrar tarihi: basamak dizisi ve veri bütünlüğü.
 *
 * Kapsam:
 *  - Basamaklar SIRAYLA: ilk pratik +1, sonra +3, +7, +14, +30, +45 (atlanmaz).
 *  - Başarı katsayısı aralığı ölçekler, basamağı ATLATMAZ.
 *  - Yalnız "Tekrar" oturumu ilerletir; aynı gün iki kayıt tek basamak.
 *  - Oturum tarihi düzenlenince/silinince tarih kalan tekrarlardan üretilir.
 *  - Manuel tarih otomatik hesap tarafından EZİLMEZ; "otomatiğe dön" kilidi açar.
 *  - Eski kayıt (reviewSource yok) ve yedek uyumluluğu.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let E: any;
let B: any;
let SR: any;

const st = () => S.useAppStore.getState();

function reset() {
  S.useAppStore.setState({
    topics: S.seedTopics(),
    archivedTopics: [],
    wrongs: [],
    tyxExams: [],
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

const idOf = (exam: string, subject: string, topic: string) =>
  st().topics.find((t: any) => t.exam === exam && t.subject === subject && t.topic === topic).id as string;
const topicOf = (id: string) => st().topics.find((t: any) => t.id === id) as any;

let seq = 0;
function session(topicId: string, kind: string, date: string, q: number | null, c: number | null) {
  const id = `s${seq++}`;
  const ok = st().addSession({
    id,
    topicId,
    kind,
    questions: q,
    correct: c,
    wrong: q == null || c == null ? null : q - c,
    minutes: 55,
    date,
  });
  assert.equal(ok, true, `oturum reddedildi: ${kind} ${date}`);
  return id;
}

/** İlk pratik (11-20) + "Bitti". İlk tekrar tarihi pratikten 1 gün sonra. */
function startTopic(topicId: string, date = "2026-11-26", correct = 14) {
  session(topicId, "Soru çözümü", date, 20, correct);
  st().updateTopic(topicId, { status: "Bitti" });
}

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  B = await server.ssrLoadModule("/src/lib/backup.ts");
  SR = await server.ssrLoadModule("/src/lib/smart/srs.ts");
});

after(async () => {
  await server?.close();
});

describe("SRS basamak dizisi", () => {
  it("ilk pratikten sonra 1. basamak (1 gün)", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
    assert.equal(topicOf(id).reviewSource, "auto");
    assert.deepEqual([...SR.SRS_STEPS], [1, 3, 7, 14, 30, 45]);
  });

  it("tamamlanan tekrarlar 3 → 7 → 14 → 30 → 45 ilerler (atlamaz)", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    assert.equal(topicOf(id).reviewDate, "2026-11-27"); // 0. basamak

    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-11-30"); // 1. basamak +3
    session(id, "Tekrar", "2026-11-30", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-12-07"); // 2. basamak +7
    session(id, "Tekrar", "2026-12-07", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-12-21"); // 3. basamak +14
    session(id, "Tekrar", "2026-12-21", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-01-20"); // 4. basamak +30
    session(id, "Tekrar", "2027-01-20", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-03-06"); // 5. basamak +45
    session(id, "Tekrar", "2027-03-06", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-04-20"); // tavan +45
  });

  it("başarı katsayısı aralığı ölçekler, basamağı atlatmaz", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2026-11-26", 19); // %95
    assert.equal(topicOf(id).reviewDate, "2026-11-28"); // 0. basamak ×1.6 → 2

    session(id, "Tekrar", "2026-11-28", 20, 19);
    assert.equal(topicOf(id).reviewDate, "2026-12-03"); // 3 ×1.6 → 5
    session(id, "Tekrar", "2026-12-03", 20, 19);
    assert.equal(topicOf(id).reviewDate, "2026-12-14"); // 7 ×1.6 → 11
    session(id, "Tekrar", "2026-12-14", 20, 19);
    assert.equal(topicOf(id).reviewDate, "2027-01-05"); // 14 ×1.6 → 22
    session(id, "Tekrar", "2027-01-05", 20, 19);
    assert.equal(topicOf(id).reviewDate, "2027-02-22"); // 30 ×1.6 → 48
    session(id, "Tekrar", "2027-02-22", 20, 19);
    assert.equal(topicOf(id).reviewDate, "2027-05-05"); // 45 ×1.6 → 72
  });

  it("düşük başarıda her basamak 1 gün (sıra korunur)", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2026-11-26", 6); // %30
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
    session(id, "Tekrar", "2026-11-27", 20, 6);
    assert.equal(topicOf(id).reviewDate, "2026-11-28");
    session(id, "Tekrar", "2026-11-28", 20, 6);
    assert.equal(topicOf(id).reviewDate, "2026-11-29");
  });

  it("basamak indeksi sırayla ve tavanda kırpılır", () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 9].map((k) => SR.srsStepIndex(k)), [1, 2, 3, 4, 5, 5, 5, 5]);
    assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => SR.srsIntervalDays(null, k)), [1, 3, 7, 14, 30, 45]);
  });
});

describe("SRS yalnız tamamlanan Tekrar ile ilerler", () => {
  it("konu anlatımı, soru çözümü ve yanlış analizi basamağı ilerletmez", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const before = topicOf(id).reviewDate;
    session(id, "Konu anlatımı", "2026-11-27", null, null);
    session(id, "Soru çözümü", "2026-11-27", 20, 14);
    session(id, "Yanlış analizi", "2026-11-27", 12, 9);
    assert.equal(topicOf(id).reviewDate, before);
  });

  it("aynı gün iki tekrar tek basamak sayılır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    session(id, "Tekrar", "2026-11-27", 20, 14);
    const first = topicOf(id).reviewDate;
    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, first);
  });
});

describe("oturum düzenleme ve silme", () => {
  it("tekrar tarihi düzenlenince yeni tarihe göre yeniden hesaplanır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    session(id, "Tekrar", "2026-11-27", 20, 14); // → 11-24
    const r2 = session(id, "Tekrar", "2026-11-30", 20, 14); // → 12-01
    assert.equal(topicOf(id).reviewDate, "2026-12-07");

    assert.equal(st().updateSession(r2, { date: "2026-12-02" }), true);
    // Son tekrar 11-26, ondan önce 1 tekrar var → 2. basamak (+7).
    assert.equal(topicOf(id).reviewDate, "2026-12-09");
  });

  it("tekrar silinince kalan tekrarlara göre geri sarılır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    session(id, "Tekrar", "2026-11-27", 20, 14); // → 11-24
    const r2 = session(id, "Tekrar", "2026-11-30", 20, 14); // → 12-01
    assert.equal(topicOf(id).reviewDate, "2026-12-07");

    assert.equal(st().removeSession(r2), true);
    // Kalan tek tekrar 11-21 → 1. basamak (+3).
    assert.equal(topicOf(id).reviewDate, "2026-11-30");
  });

  it("tüm tekrarlar silinirse ilk tekrar tarihine döner", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(st().removeSession(r1), true);
    const t = topicOf(id);
    assert.equal(t.reviewDate, E.suggestedReviewDate(t));
    assert.equal(t.reviewSource, "auto");
  });

  it("soru çözümü kaydı düzenlenince tekrar tarihi bozulmaz", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    const p1 = session(id, "Soru çözümü", "2026-11-26", 20, 14);
    const before = topicOf(id).reviewDate;
    assert.equal(st().updateSession(p1, { note: "not" }), true);
    assert.equal(topicOf(id).reviewDate, before);
  });

  it("manuel tarih düzenleme ve silmede korunur", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
    assert.equal(st().updateSession(r1, { date: "2026-11-29" }), true);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
    assert.equal(st().removeSession(r1), true);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
    assert.equal(topicOf(id).reviewSource, "manual");
  });
});

describe("silme sonrası lastStudy (Faz 5E.2)", () => {
  it("son tekrar silinince lastStudy kalan kayda düşer", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    session(id, "Tekrar", "2026-11-27", 20, 14); // → 11-24
    const r2 = session(id, "Tekrar", "2026-11-30", 20, 14); // → 12-01
    assert.equal(topicOf(id).lastStudy, "2026-11-30");

    assert.equal(st().removeSession(r2), true);
    assert.equal(topicOf(id).lastStudy, "2026-11-27");
    assert.equal(topicOf(id).reviewDate, "2026-11-30");
  });

  it("bütün tekrarlar silinince ilk tekrar tarihi doğru hesaplanır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);
    const r2 = session(id, "Tekrar", "2026-11-30", 20, 14);
    assert.equal(st().removeSession(r2), true);
    assert.equal(st().removeSession(r1), true);
    assert.equal(topicOf(id).lastStudy, "2026-11-26"); // pratik kaldı
    assert.equal(topicOf(id).reviewDate, "2026-11-27"); // 0. basamak (+1)
    assert.equal(topicOf(id).reviewSource, "auto");
  });

  it("son çalışma kaydı silinince eski tarih korunmaz", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    const p1 = session(id, "Soru çözümü", "2026-11-26", 20, 14);
    assert.equal(topicOf(id).lastStudy, "2026-11-26");

    assert.equal(st().removeSession(p1), true);
    const t = topicOf(id);
    assert.equal(t.lastStudy, "");
    assert.equal(t.reviewDate, "");
    assert.equal(t.reviewSource, "auto");
  });

  it("başka bir kayıt kaldığında lastStudy o tarihe göre hesaplanır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    session(id, "Soru çözümü", "2026-11-24", 15, 10);
    session(id, "Soru çözümü", "2026-11-26", 15, 10);
    const r = session(id, "Tekrar", "2026-11-28", 20, 14);
    assert.equal(topicOf(id).lastStudy, "2026-11-28");

    assert.equal(st().removeSession(r), true);
    assert.equal(topicOf(id).lastStudy, "2026-11-26");
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
  });

  it("manuel reviewDate silmede korunur, lastStudy yine hesaplanır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    const p1 = session(id, "Soru çözümü", "2026-11-26", 20, 14);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);

    assert.equal(st().removeSession(r1), true);
    assert.equal(st().removeSession(p1), true);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
    assert.equal(topicOf(id).reviewSource, "manual");
    assert.equal(topicOf(id).lastStudy, "");
  });

  it("removeDaily yolu da lastStudy'yi yeniden hesaplar", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);
    st().removeDaily(r1);
    assert.equal(topicOf(id).lastStudy, "2026-11-26");
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
  });

  it("diğer konu alanları (not, kaynak, kimlik) korunur", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { note: "notum", source: "kaynak" });
    const before = topicOf(id);
    const r1 = session(id, "Tekrar", "2026-11-27", 20, 14);
    st().removeSession(r1);
    const after = topicOf(id);
    assert.equal(after.note, "notum");
    assert.equal(after.source, "kaynak");
    assert.equal(after.id, before.id);
    assert.equal(after.exam, before.exam);
    assert.equal(after.subject, before.subject);
    assert.equal(after.topic, before.topic);
    assert.equal(after.subtopic, before.subtopic);
  });

  it("bağı çözülmüş (topicRefs) kayıt lastStudy'ye sayılır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const t = topicOf(id);
    const legacy = [
      {
        id: "legacy-1",
        date: "2026-12-07",
        subject: "Matematik",
        topic: "Temel Kavramlar",
        kind: "Tekrar",
        minutes: 55,
        questions: 20,
        correct: 14,
        wrong: 6,
        note: "",
        topicRefs: ["TYT|Matematik|Temel Kavramlar"],
      },
    ];
    assert.equal(S.lastStudyFromDaily(t, legacy as any, st().topics), "2026-12-07");
    assert.equal(
      S.lastStudyFromDaily(t, [{ ...legacy[0], topicRefs: ["AYT|Matematik|Temel Kavramlar"] }] as any, st().topics),
      "",
    );
  });

  it("yedek dışa/içe aktarma silme sonrası durumu korur", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    const p1 = session(id, "Soru çözümü", "2026-11-26", 20, 14);
    st().removeSession(p1);
    const data = B.toBackupData(st());
    const parsed = B.parseBackup(B.serializeBackup(data));
    assert.equal(parsed.ok, true);
    const row = parsed.data.topics.find((t: any) => t.id === id);
    assert.equal(row.lastStudy, "");
    assert.equal(row.reviewDate, "");
  });
});

describe("manuel / otomatik geçiş", () => {
  it("arayüzden tarih yazmak manuel işaretler", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    assert.equal(topicOf(id).reviewSource, "manual");
    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
  });

  it("'otomatiğe dön' kilidi açar ve tarihi yeniden üretir", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    assert.equal(topicOf(id).reviewSource, "manual");

    st().updateTopic(id, { reviewSource: "auto" });
    assert.equal(topicOf(id).reviewSource, "auto");
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
  });

  it("tarihi temizlemek otomatiğe döndürür", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    st().updateTopic(id, { reviewDate: "" });
    assert.equal(topicOf(id).reviewSource, "auto");
    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-11-30");
  });
});

describe("eski kayıt ve yedek uyumluluğu", () => {
  it("reviewSource alanı olmayan kayıt otomatik gibi çalışır", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    const { reviewSource: _drop, ...legacy } = topicOf(id);
    void _drop;
    S.useAppStore.setState({
      topics: st().topics.map((t: any) => (t.id === id ? { ...legacy } : t)),
    });
    assert.equal(topicOf(id).reviewSource, undefined);
    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-11-30");
    assert.equal(topicOf(id).reviewSource, "auto");
  });

  it("reviewDate boş eski kayıtta ilk pratik tarihi üretir", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    S.useAppStore.setState({
      topics: st().topics.map((t: any) =>
        t.id === id ? { ...t, status: "Çalışıyorum", reviewDate: "", reviewSource: undefined } : t,
      ),
    });
    session(id, "Soru çözümü", "2026-11-26", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-11-27");
    assert.equal(topicOf(id).reviewSource, "auto");
  });

  it("yedek dışa/içe aktarma tarih ve kaynağı korur", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    const data = B.toBackupData(st());
    const parsed = B.parseBackup(B.serializeBackup(data));
    assert.equal(parsed.ok, true);
    const row = parsed.data.topics.find((t: any) => t.id === id);
    assert.equal(row.reviewDate, "2027-05-07");
    assert.equal(row.reviewSource, "manual");
  });

  it("TYT/AYT kimliği (topicRefs) bozulmaz", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id);
    session(id, "Tekrar", "2026-11-27", 20, 14);
    const row = st().daily.find((d: any) => d.kind === "Tekrar");
    assert.deepEqual(row.topicRefs, ["TYT|Matematik|Temel Kavramlar"]);
    const keys = E.taughtTopics(st().topics, st().daily);
    assert.ok(keys.has("TYT|Matematik|Temel Kavramlar"));
    assert.equal(keys.has("AYT|Matematik|Temel Kavramlar"), false);
  });
});

describe("tekrar seçimi", () => {
  const mk = (topic: string, reviewDate: string, total: number, correct: number, lastStudy = "2026-11-07") => ({
    id: `t-${topic}`,
    exam: "TYT",
    subject: "Matematik",
    topic,
    subtopic: "-",
    status: "Bitti",
    total,
    correct,
    wrong: total - correct,
    lastStudy,
    reviewDate,
    source: "",
    note: "",
  });

  it("tarihi gelmemiş sağlıklı konu listeye girmez", () => {
    const topics = [mk("Konu A", "2026-12-26", 40, 38, "2026-11-26")];
    assert.equal(E.dueReviews(topics, [], "2026-11-27").length, 0);
  });

  it("tarihi geçen konu listeye girer", () => {
    const topics = [mk("Konu A", "2026-11-11", 40, 38)];
    const out = E.dueReviews(topics, [], "2026-11-27");
    assert.equal(out.length, 1);
    assert.equal(out[0].topic, "Konu A");
  });

  it("zayıf konu tarihi gelmese de listede kalır (bilinen tasarım)", () => {
    const topics = [mk("Konu A", "2026-12-26", 40, 20)];
    const out = E.dueReviews(topics, [], "2026-11-27");
    assert.equal(out.length, 1);
    assert.match(out[0].reason, /zayıf performans/);
  });

  it("aynı konu listede iki kez görünmez", () => {
    const topics = [mk("Konu A", "2026-11-11", 40, 38), mk("Konu A", "2026-11-11", 40, 38)];
    const out = E.dueReviews(topics, [], "2026-11-27");
    assert.equal(out.filter((r: any) => r.topic === "Konu A").length, 1);
  });

  it("reviewDate olmayan eski kayıt autoDue ile listelenir", () => {
    const topics = [mk("Konu D", "", 40, 26)];
    topics[0].lastStudy = "2026-10-07";
    const out = E.dueReviews(topics, [], "2026-11-27");
    assert.equal(out[0].topic, "Konu D");
    assert.ok(out[0].due > "2026-10-07");
  });
});

/**
 * Faz 6.1 — geriye dönük "Tekrar" girişi.
 *
 * `addSession` artık tekrar tarihini `reviewDateFromSessions` ile (kalan
 * oturumların EN SONUNCUSUNDAN) üretir; `updateSession` ve `removeDailyEntry`
 * ile aynı kaynak. Geçmiş tarihli bir kayıt, daha yeni tekrarların tarihini
 * geriye çekmez. Basamaklar (1, 3, 7, 14, 30, 45) ve sıra korunur.
 */
describe("geçmiş tarihli tekrar (Faz 6.1)", () => {
  it("normal sırayla giriş değişmedi: 0. → 1. → 2. basamak", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2026-11-26");
    assert.equal(topicOf(id).reviewDate, "2026-11-27"); // 0. basamak
    session(id, "Tekrar", "2026-11-27", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-11-30"); // 1. basamak +3
    session(id, "Tekrar", "2026-11-30", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-12-07"); // 2. basamak +7
  });

  it("geçmiş tarihli tekrar, sonraki tekrarı geriye çekmez", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2027-01-16");
    assert.equal(topicOf(id).reviewDate, "2027-01-17");

    session(id, "Tekrar", "2027-01-26", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-01-29"); // 1. basamak (+3)

    // F1 senaryosu: 05.01 kaydı sonradan giriliyor.
    session(id, "Tekrar", "2027-01-11", 20, 14);
    const t = topicOf(id);
    assert.equal(t.reviewDate, "2027-02-02", "en son tekrar 20.01 → 2. basamak (+7)");
    assert.ok(t.reviewDate >= t.lastStudy, "tekrar tarihi son çalışmadan önce olamaz");
    assert.ok(t.reviewDate >= "2027-01-26", "20.01'den geriye düşmemeli");
  });

  it("aynı güne iki tekrar tek gün sayılır (geriye dönük girişte de)", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2026-11-26");
    session(id, "Tekrar", "2026-12-07", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-12-10");
    session(id, "Tekrar", "2026-12-07", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2026-12-10", "aynı gün ikinci kayıt basamağı ilerletmez");
    session(id, "Tekrar", "2026-12-04", 20, 14); // araya geriye dönük
    assert.equal(topicOf(id).reviewDate, "2026-12-14", "yeni gün → 2. basamak (+7)");
  });

  it("geçmiş tarihli tekrar silinince tarih ileri sıraya döner", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2027-01-16");
    session(id, "Tekrar", "2027-01-26", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-01-29");
    const back = session(id, "Tekrar", "2027-01-11", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-02-02");

    assert.equal(st().removeSession(back), true);
    assert.equal(topicOf(id).reviewDate, "2027-01-29", "kalan tekrarlara geri sarılır");
    assert.equal(topicOf(id).lastStudy, "2027-01-26");
  });

  it("manuel tarih geçmiş tarihli tekrarda da korunur", () => {
    reset();
    const id = idOf("TYT", "Matematik", "Temel Kavramlar");
    startTopic(id, "2027-01-16");
    st().updateTopic(id, { reviewDate: "2027-05-07" });
    assert.equal(topicOf(id).reviewSource, "manual");

    session(id, "Tekrar", "2027-01-26", 20, 14);
    session(id, "Tekrar", "2027-01-11", 20, 14);
    assert.equal(topicOf(id).reviewDate, "2027-05-07");
    assert.equal(topicOf(id).reviewSource, "manual");
  });

  it("TYT ve AYT aynı adlı konuların tekrar tarihleri ayrı hesaplanır", () => {
    reset();
    const tyt = idOf("TYT", "Matematik", "Fonksiyonlar");
    const ayt = idOf("AYT", "Matematik", "Fonksiyonlar");

    startTopic(tyt, "2026-11-26");
    session(tyt, "Tekrar", "2026-11-27", 20, 14);
    session(tyt, "Tekrar", "2026-11-30", 20, 14);
    session(tyt, "Tekrar", "2026-11-26", 20, 14); // geriye dönük, aynı gün ilk pratik

    assert.equal(topicOf(tyt).reviewDate, "2026-12-14");
    assert.equal(topicOf(tyt).total, 80);
    assert.equal(topicOf(ayt).reviewDate, "", "AYT konusu etkilenmemeli");
    assert.equal(topicOf(ayt).total, null);
    assert.equal(topicOf(ayt).lastStudy, "");

    const refs = st().daily.map((d: any) => (d.topicRefs ?? []).join(","));
    assert.ok(refs.every((r: string) => r === "TYT|Matematik|Fonksiyonlar"));
  });
});
