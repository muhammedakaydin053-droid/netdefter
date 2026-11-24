/**
 * Konu anlatımı sınav kimliği — STORE entegrasyon testleri.
 *
 * Kapsam:
 *  - `addSession` satıra `topicRefs` yazar (sınav kimliği muhasebeden bağımsız),
 *  - `unlockTopic` muhasebe bağını çözerken geçmiş anlatım bilgisini korur,
 *  - yeni "Konu anlatımı" kaydı açık bağ olmadan oluşturulamaz/çevrilemez,
 *  - `linkLectureTopic` yalnız geçerli ve çelişkisiz seçimi kabul eder,
 *  - yedek alıp geri yükleme `topicRefs`'i korur,
 *  - karantina yalnız ilgili konu çiftini etkiler.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;
let E: any;
let SS: any;
let B: any;

const T0 = "2026-11-17";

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
const st = () => S.useAppStore.getState();
const daily = () => st().daily;
const topicId = (exam: string, subject: string, topic: string) =>
  st().topics.find((t: any) => t.exam === exam && t.subject === subject && t.topic === topic).id as string;

/** Eski (kimliksiz) bir günlük satırını doğrudan yerleştirir. */
function legacyRow(over: Record<string, unknown>) {
  const row = {
    id: `legacy-${Math.random().toString(36).slice(2)}`,
    date: T0,
    subject: "",
    topic: "",
    kind: "Konu anlatımı",
    minutes: 55,
    questions: null,
    correct: null,
    wrong: null,
    note: "",
    ...over,
  };
  S.useAppStore.setState({ daily: [row, ...st().daily] });
  return row.id as string;
}

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
  E = await server.ssrLoadModule("/src/lib/smart/engine.ts");
  SS = await server.ssrLoadModule("/src/lib/sessions.ts");
  B = await server.ssrLoadModule("/src/lib/backup.ts");
});

after(async () => {
  await server?.close();
});

describe("addSession — sınav kimliği yazılır", () => {
  it("satır topicRefs taşır ve muhasebe bağı ayrı kalır", () => {
    reset();
    const id = topicId("TYT", "Matematik", "Temel Kavramlar");
    assert.equal(
      st().addSession({ id: "s1", topicId: id, kind: "Konu anlatımı", date: T0 }),
      true,
    );
    const row = daily()[0];
    assert.equal(row.topicId, id);
    assert.equal(row.origin, "session");
    assert.deepEqual(row.topicRefs, ["TYT|Matematik|Temel Kavramlar"]);
    assert.deepEqual(row.applied, { total: 0, correct: 0, wrong: 0 });
  });

  it("TYT anlatımı AYT anahtarını kirletmez", () => {
    reset();
    const id = topicId("TYT", "Matematik", "Fonksiyonlar");
    st().addSession({ id: "s1", topicId: id, kind: "Konu anlatımı", date: T0 });
    const taught = E.taughtTopics(st().topics, daily());
    assert.ok(taught.has("TYT|Matematik|Fonksiyonlar"));
    assert.equal(taught.has("AYT|Matematik|Fonksiyonlar"), false);
  });
});

describe("unlockTopic — geçmiş anlatım korunur", () => {
  it("muhasebe bağı çözülür, topicRefs ve kümülatif korunur", () => {
    reset();
    const id = topicId("TYT", "Matematik", "Temel Kavramlar");
    st().addSession({ id: "s1", topicId: id, kind: "Konu anlatımı", questions: 20, correct: 16, wrong: 4, date: T0 });
    const before = st().topics.find((t: any) => t.id === id);

    assert.equal(st().unlockTopic(id, { confirm: true }), true);
    const row = daily()[0];
    assert.equal(row.topicId, undefined);
    assert.equal(row.origin, undefined);
    assert.deepEqual(row.topicRefs, ["TYT|Matematik|Temel Kavramlar"]);
    assert.deepEqual(row.applied, { total: 20, correct: 16, wrong: 4 });

    const after = st().topics.find((t: any) => t.id === id);
    assert.deepEqual(
      { total: after.total, correct: after.correct, wrong: after.wrong },
      { total: before.total, correct: before.correct, wrong: before.wrong },
    );
  });

  it("çözülen satır bağımsız olur ve düzenlenebilir", () => {
    reset();
    const id = topicId("TYT", "Matematik", "Temel Kavramlar");
    st().addSession({ id: "s1", topicId: id, kind: "Konu anlatımı", date: T0 });
    st().unlockTopic(id, { confirm: true });
    const row = daily()[0];
    assert.equal(SS.classifyDaily(row, st().topics, st().archivedTopics), "independent");
    assert.equal(st().updateDaily(row.id, { minutes: 30 }), true);
    assert.equal(daily()[0].minutes, 30);
  });

  it("çözüm sonrası konu yeniden anlatılmaz (kapı korunur)", () => {
    reset();
    const id = topicId("TYT", "Matematik", "Fonksiyonlar");
    st().addSession({ id: "s1", topicId: id, kind: "Konu anlatımı", date: T0 });
    st().unlockTopic(id, { confirm: true });
    const taught = E.taughtTopics(st().topics, daily());
    assert.ok(taught.has("TYT|Matematik|Fonksiyonlar"));
    assert.equal(taught.has("AYT|Matematik|Fonksiyonlar"), false);
  });
});

describe("yeni konu anlatımı — açık bağ şartı", () => {
  it("bağsız anlatım satırı eklenemez", () => {
    reset();
    const before = daily().length;
    assert.equal(st().addDaily({ kind: "Konu anlatımı", subject: "Matematik", topic: "Fonksiyonlar" }), false);
    assert.equal(daily().length, before);
  });

  it("bağlı anlatım satırı eklenebilir", () => {
    reset();
    assert.equal(
      st().addDaily({
        kind: "Konu anlatımı",
        subject: "Matematik",
        topic: "Fonksiyonlar",
        topicRefs: ["TYT|Matematik|Fonksiyonlar"],
      }),
      true,
    );
    assert.deepEqual(daily()[0].topicRefs, ["TYT|Matematik|Fonksiyonlar"]);
  });

  it("bağsız soru satırı normal eklenir", () => {
    reset();
    assert.equal(st().addDaily(), true);
    assert.equal(daily().length, 1);
  });

  it("tür 'Konu anlatımı'ya bağsız çevrilemez", () => {
    reset();
    st().addDaily({ subject: "Matematik", topic: "Fonksiyonlar" });
    const id = daily()[0].id;
    assert.equal(st().updateDaily(id, { kind: "Konu anlatımı" }), false);
    assert.equal(daily()[0].kind, "Soru çözümü");
  });

  it("tür ve bağ tek adımda yazılabilir", () => {
    reset();
    st().addDaily();
    const id = daily()[0].id;
    assert.equal(
      st().updateDaily(id, {
        kind: "Konu anlatımı",
        subject: "Matematik",
        topic: "Fonksiyonlar",
        topicRefs: ["TYT|Matematik|Fonksiyonlar"],
      }),
      true,
    );
    const row = daily()[0];
    assert.equal(row.kind, "Konu anlatımı");
    assert.deepEqual(row.topicRefs, ["TYT|Matematik|Fonksiyonlar"]);
  });
});

describe("linkLectureTopic", () => {
  it("kimliksiz eski kaydı güvenle bağlar", () => {
    reset();
    const id = legacyRow({ subject: "Matematik", topic: "Fonksiyonlar" });
    assert.equal(st().linkLectureTopic(id, ["TYT|Matematik|Fonksiyonlar"]), true);
    const row = daily().find((r: any) => r.id === id);
    assert.deepEqual(row.topicRefs, ["TYT|Matematik|Fonksiyonlar"]);
    assert.equal(row.subject, "Matematik");
    assert.equal(row.topic, "Fonksiyonlar");
  });

  it("ortak konuda 'her ikisi' seçimi kabul edilir", () => {
    reset();
    const id = legacyRow({ subject: "Matematik", topic: "Fonksiyonlar" });
    assert.equal(
      st().linkLectureTopic(id, ["TYT|Matematik|Fonksiyonlar", "AYT|Matematik|Fonksiyonlar"]),
      true,
    );
    assert.equal(daily().find((r: any) => r.id === id).topicRefs.length, 2);
  });

  it("mevcut topicId ile çelişen seçim reddedilir", () => {
    reset();
    const ayt = topicId("AYT", "Matematik", "Kümeler");
    st().addSession({ id: "s1", topicId: ayt, kind: "Konu anlatımı", date: T0 });
    const id = daily()[0].id;
    assert.equal(st().linkLectureTopic(id, ["TYT|Matematik|Kümeler"]), false);
    assert.equal(daily()[0].topicRefs[0], "AYT|Matematik|Kümeler");
  });

  it("müfredatta olmayan çift reddedilir", () => {
    reset();
    const id = legacyRow({ subject: "Kimya", topic: "Böyle Bir Konu Yok" });
    assert.equal(st().linkLectureTopic(id, ["TYT|Kimya|Böyle Bir Konu Yok"]), false);
    assert.equal(daily().find((r: any) => r.id === id).topicRefs, undefined);
  });

  it("tekrarlanan referans reddedilir", () => {
    reset();
    const id = legacyRow({ subject: "Matematik", topic: "Fonksiyonlar" });
    assert.equal(
      st().linkLectureTopic(id, ["TYT|Matematik|Fonksiyonlar", "TYT|Matematik|Fonksiyonlar"]),
      false,
    );
  });

  it("anlatım dışındaki satıra bağ yazılmaz", () => {
    reset();
    st().addDaily({ kind: "Soru çözümü", subject: "Matematik", topic: "Fonksiyonlar" });
    assert.equal(st().linkLectureTopic(daily()[0].id, ["TYT|Matematik|Fonksiyonlar"]), false);
  });
});

describe("yedek uyumluluğu", () => {
  it("dışa/içe aktarma topicRefs'i korur", () => {
    reset();
    st().addSession({ id: "s1", topicId: topicId("TYT", "Matematik", "Fonksiyonlar"), kind: "Konu anlatımı", date: T0 });
    st().unlockTopic(topicId("TYT", "Matematik", "Fonksiyonlar"), { confirm: true });
    const refs = daily()[0].topicRefs;

    const raw = B.serializeBackup(st());
    const parsed = B.parseBackup(raw);
    assert.equal(parsed.ok, true);

    reset();
    st().importData(parsed.data);
    assert.deepEqual(daily()[0].topicRefs, refs);
  });

  it("kalıcı durum migrasyonu daily.topicRefs'e dokunmaz", () => {
    const row = {
      id: "d1",
      date: T0,
      subject: "Matematik",
      topic: "Fonksiyonlar",
      kind: "Konu anlatımı",
      minutes: 55,
      questions: null,
      correct: null,
      wrong: null,
      note: "",
      topicRefs: ["TYT|Matematik|Fonksiyonlar"],
    };
    const out: any = S.migratePersistedState({ daily: [row] }, 9);
    assert.deepEqual(out.daily[0].topicRefs, ["TYT|Matematik|Fonksiyonlar"]);
  });
});

describe("karantina kapsamı", () => {
  it("belirsiz kayıt yalnız kendi çiftini tutar", () => {
    reset();
    legacyRow({ subject: "Matematik", topic: "Fonksiyonlar" });
    const taught = E.taughtTopics(st().topics, daily());
    assert.ok(taught.has("TYT|Matematik|Fonksiyonlar"));
    assert.ok(taught.has("AYT|Matematik|Fonksiyonlar"));
    assert.equal(taught.has("TYT|Matematik|Kümeler"), false);
    assert.equal(taught.has("AYT|Matematik|Kümeler"), false);
    assert.equal(taught.has("TYT|Türkçe|Sözcükte Anlam"), false);
  });

  it("tek sınavlı belirsiz kayıt yalnız o sınava bağlanır", () => {
    reset();
    legacyRow({ subject: "Türkçe", topic: "Sözcükte Anlam" });
    const taught = E.taughtTopics(st().topics, daily());
    assert.ok(taught.has("TYT|Türkçe|Sözcükte Anlam"));
    assert.equal(taught.has("AYT|Türkçe|Sözcükte Anlam"), false);
  });

  it("bozuk kimlikli kayıt hiçbir sınava yazılmaz", () => {
    reset();
    legacyRow({ subject: "Kimya", topic: "Böyle Bir Konu Yok", topicId: "bozuk" });
    const taught = E.taughtTopics(st().topics, daily());
    assert.equal([...taught].some((k) => k.includes("Böyle Bir Konu Yok")), false);
  });
});
