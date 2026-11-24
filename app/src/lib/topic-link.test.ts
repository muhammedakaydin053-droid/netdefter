/**
 * `topic-link` (sınav kimliği çözümleyicisi) testleri.
 *
 * Testler GERÇEK müfredatla (`src/data/curriculum.json`) çalışır: "tek sınavda
 * bulunan konu" ve "iki sınavda ortak konu" iddiaları uydurma örneklerle değil,
 * uygulamanın kendi verisiyle doğrulanır. Müfredat değişirse koruma testi
 * (`müfredat örnekleri`) önce kırılır ve aşağıdaki seçimlerin bayatladığını
 * haber verir.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gateKeys, resolveTopicKeys, unresolvedLectures, type LinkInput, type TopicKey } from "./topic-link.ts";
import type { DailyRow, Exam, TopicRow } from "@/lib/types";

interface CurriculumEntry {
  exam: Exam;
  subject: string;
  topic: string;
  subtopic: string;
}

const curriculum = JSON.parse(
  readFileSync(new URL("../data/curriculum.json", import.meta.url), "utf8"),
) as CurriculumEntry[];

/** Uygulamanın `seedTopics()` çıktısıyla aynı şekil. */
const topics: TopicRow[] = curriculum.map((t) => ({
  id: `${t.exam}|${t.subject}|${t.topic}|${t.subtopic}`,
  exam: t.exam,
  subject: t.subject,
  topic: t.topic,
  subtopic: t.subtopic,
  status: "Başlamadım",
  total: null,
  correct: null,
  wrong: null,
  lastStudy: "",
  reviewDate: "",
  source: "",
  note: "",
}));

function examsOfPair(subject: string, topic: string): Exam[] {
  const seen = new Set<Exam>();
  for (const t of topics) if (t.subject === subject && t.topic === topic) seen.add(t.exam);
  return (["TYT", "AYT"] as const).filter((e) => seen.has(e));
}

const BASE = { subject: "Matematik", topic: "Fonksiyonlar" };

/** Geçerli tipli satır kurucusu. */
function row(over: Partial<LinkInput> = {}): LinkInput {
  return { ...BASE, ...over };
}

/** Bilinçli olarak bozuk değer taşıyan satır (tip dışı alanlar için). */
function raw(over: Record<string, unknown>): LinkInput {
  return { ...BASE, ...over } as unknown as LinkInput;
}

const K = (s: string) => s as TopicKey;

describe("müfredat örnekleri (gerçek curriculum.json)", () => {
  it("testlerde kullanılan çiftler beklenen sınav kümesinde", () => {
    assert.deepEqual(examsOfPair("Matematik", "Fonksiyonlar"), ["TYT", "AYT"]);
    assert.deepEqual(examsOfPair("Geometri", "Çokgenler"), ["TYT", "AYT"]);
    assert.deepEqual(examsOfPair("Türkçe", "Sözcükte Anlam"), ["TYT"]);
    assert.deepEqual(examsOfPair("Matematik", "Karmaşık Sayılar"), ["AYT"]);
    assert.deepEqual(examsOfPair("Kimya", "Böyle Bir Konu Yok"), []);
  });
});

describe("topicId (4 parçalı kimlik)", () => {
  it("geçerli TYT kimliği yalnız TYT anahtarı üretir", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar|Fonksiyon kavramı" }), topics);
    assert.deepEqual(r, { keys: [K("TYT|Matematik|Fonksiyonlar")], source: "topicId" });
  });

  it("geçerli AYT kimliği yalnız AYT anahtarı üretir", () => {
    const r = resolveTopicKeys(row({ topicId: "AYT|Matematik|Fonksiyonlar|Tanım" }), topics);
    assert.deepEqual(r, { keys: [K("AYT|Matematik|Fonksiyonlar")], source: "topicId" });
  });

  it("TYT kimliği AYT anahtarı üretmez (çapraz bulaşma koruması)", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }), topics);
    assert.equal(r.keys.some((k) => k.startsWith("AYT|")), false);
  });

  it("3 parçalı kimlik bozuktur", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("5 parçalı kimlik bozuktur", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar|Alt|Fazla" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("boş alt konu parçası bozuktur", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar|" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("geçersiz sınav adı bozuktur", () => {
    const r = resolveTopicKeys(row({ topicId: "YKS|Matematik|Fonksiyonlar|Alt" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("küçük harfli sınav adı bozuktur", () => {
    const r = resolveTopicKeys(row({ topicId: "tyt|Matematik|Fonksiyonlar|Alt" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("ders/konu uyuşmazlığı mismatch verir", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Fizik|Fonksiyonlar|Alt" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "mismatch" });
  });

  it("konu uyuşmazlığı mismatch verir", () => {
    const r = resolveTopicKeys(row({ topicId: "TYT|Matematik|Kümeler|Alt" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "mismatch" });
  });

  it("boş string kimlik yok sayılmaz, bozuk sayılır", () => {
    const r = resolveTopicKeys(row({ topicId: "" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });
});

describe("topicRefs (3 parçalı, 1-2 adet)", () => {
  it("tek TYT referansı kabul edilir", () => {
    const r = resolveTopicKeys(row({ topicRefs: ["TYT|Matematik|Fonksiyonlar"] }), topics);
    assert.deepEqual(r, { keys: [K("TYT|Matematik|Fonksiyonlar")], source: "topicRefs" });
  });

  it("tek AYT referansı kabul edilir", () => {
    const r = resolveTopicKeys(row({ topicRefs: ["AYT|Matematik|Fonksiyonlar"] }), topics);
    assert.deepEqual(r, { keys: [K("AYT|Matematik|Fonksiyonlar")], source: "topicRefs" });
  });

  it("ikili referans kullanıcının bilinçli TYT+AYT seçimidir", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["TYT|Matematik|Fonksiyonlar", "AYT|Matematik|Fonksiyonlar"] }),
      topics,
    );
    assert.deepEqual(r, {
      keys: [K("TYT|Matematik|Fonksiyonlar"), K("AYT|Matematik|Fonksiyonlar")],
      source: "topicRefs",
    });
  });

  it("ikili referansın sırası korunur", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["AYT|Matematik|Fonksiyonlar", "TYT|Matematik|Fonksiyonlar"] }),
      topics,
    );
    assert.deepEqual(r.keys, [K("AYT|Matematik|Fonksiyonlar"), K("TYT|Matematik|Fonksiyonlar")]);
  });

  it("boş dizi bozuktur", () => {
    const r = resolveTopicKeys(row({ topicRefs: [] }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("üç eleman bozuktur", () => {
    const r = resolveTopicKeys(
      row({
        topicRefs: [
          "TYT|Matematik|Fonksiyonlar",
          "AYT|Matematik|Fonksiyonlar",
          "TYT|Matematik|Fonksiyonlar",
        ],
      }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("tekrarlanan referans bozuktur", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["TYT|Matematik|Fonksiyonlar", "TYT|Matematik|Fonksiyonlar"] }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("2 parçalı eleman bozuktur", () => {
    const r = resolveTopicKeys(row({ topicRefs: ["TYT|Matematik"] }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("geçersiz sınav adlı eleman bozuktur", () => {
    const r = resolveTopicKeys(row({ topicRefs: ["YKS|Matematik|Fonksiyonlar"] }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("dizi olmayan değer bozuktur", () => {
    const r = resolveTopicKeys(raw({ topicRefs: "TYT|Matematik|Fonksiyonlar" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("ders/konu uyuşmazlığı mismatch verir", () => {
    const r = resolveTopicKeys(row({ topicRefs: ["AYT|Fizik|Fonksiyonlar"] }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "mismatch" });
  });

  it("null referans yok sayılır, müfredata düşer", () => {
    const r = resolveTopicKeys(row({ topicRefs: null }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "ambiguous" });
  });
});

describe("topicRefs + topicId birlikte", () => {
  it("uyumlu ikili referans + kimlik → referanslar kazanır", () => {
    const r = resolveTopicKeys(
      row({
        topicRefs: ["TYT|Matematik|Fonksiyonlar", "AYT|Matematik|Fonksiyonlar"],
        topicId: "AYT|Matematik|Fonksiyonlar|Tanım",
      }),
      topics,
    );
    assert.deepEqual(r, {
      keys: [K("TYT|Matematik|Fonksiyonlar"), K("AYT|Matematik|Fonksiyonlar")],
      source: "topicRefs",
    });
  });

  it("uyumlu tek referans + kimlik → tek anahtar", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["TYT|Matematik|Fonksiyonlar"], topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }),
      topics,
    );
    assert.deepEqual(r, { keys: [K("TYT|Matematik|Fonksiyonlar")], source: "topicRefs" });
  });

  it("çelişki (refs AYT, kimlik TYT) → hiçbiri kullanılmaz", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["AYT|Matematik|Fonksiyonlar"], topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "mismatch" });
  });

  it("referans geçerli + kimlik bozuk → referans sessizce kabul edilmez", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["TYT|Matematik|Fonksiyonlar"], topicId: "TYT|Matematik" }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("referans bozuk + kimlik geçerli → kimlik sessizce kabul edilmez", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["AYT|Matematik"], topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("ikisi de bozuk → malformed", () => {
    const r = resolveTopicKeys(row({ topicRefs: [], topicId: "X" }), topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "malformed" });
  });

  it("ikisi de uyuşmuyor → mismatch", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["AYT|Fizik|Fonksiyonlar"], topicId: "TYT|Kimya|Fonksiyonlar|Alt" }),
      topics,
    );
    assert.deepEqual(r, { keys: [], source: "none", reason: "mismatch" });
  });
});

describe("müfredat yedeği (kimlik yok)", () => {
  it("yalnız TYT'de bulunan konu TYT'ye bağlanır", () => {
    const r = resolveTopicKeys({ subject: "Türkçe", topic: "Sözcükte Anlam" }, topics);
    assert.deepEqual(r, { keys: [K("TYT|Türkçe|Sözcükte Anlam")], source: "curriculum" });
  });

  it("yalnız AYT'de bulunan konu AYT'ye bağlanır", () => {
    const r = resolveTopicKeys({ subject: "Matematik", topic: "Karmaşık Sayılar" }, topics);
    assert.deepEqual(r, { keys: [K("AYT|Matematik|Karmaşık Sayılar")], source: "curriculum" });
  });

  it("iki sınavda ortak konu belirsizdir", () => {
    const r = resolveTopicKeys({ subject: "Matematik", topic: "Fonksiyonlar" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "ambiguous" });
  });

  it("ikinci ortak konu da belirsizdir", () => {
    const r = resolveTopicKeys({ subject: "Geometri", topic: "Çokgenler" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "ambiguous" });
  });

  it("müfredatta bulunmayan konu için tahmin yürütülmez", () => {
    const r = resolveTopicKeys({ subject: "Kimya", topic: "Böyle Bir Konu Yok" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "unknown" });
  });

  it("boş müfredat → unknown", () => {
    const r = resolveTopicKeys({ subject: "Türkçe", topic: "Sözcükte Anlam" }, []);
    assert.deepEqual(r, { keys: [], source: "none", reason: "unknown" });
  });

  it("boş ders → missing", () => {
    const r = resolveTopicKeys({ subject: "", topic: "Fonksiyonlar" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "missing" });
  });

  it("boş konu → missing", () => {
    const r = resolveTopicKeys({ subject: "Matematik", topic: "" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "missing" });
  });

  it("boş ders/konu kimlikle birlikte de missing verir", () => {
    const r = resolveTopicKeys({ subject: "", topic: "", topicId: "TYT|Matematik|Fonksiyonlar|Alt" }, topics);
    assert.deepEqual(r, { keys: [], source: "none", reason: "missing" });
  });

  it("müfredattaki TÜM tek sınavlı çiftler kendi sınavına bağlanır", () => {
    const pairs = new Map<string, { subject: string; topic: string; exams: Set<Exam> }>();
    for (const t of topics) {
      const k = `${t.subject}|${t.topic}`;
      const row = pairs.get(k) ?? { subject: t.subject, topic: t.topic, exams: new Set<Exam>() };
      row.exams.add(t.exam);
      pairs.set(k, row);
    }
    const unique = [...pairs.values()].filter((p) => p.exams.size === 1);
    assert.ok(unique.length > 0);
    for (const p of unique) {
      const expected = `${[...p.exams][0]}|${p.subject}|${p.topic}` as TopicKey;
      const r = resolveTopicKeys({ subject: p.subject, topic: p.topic }, topics);
      assert.deepEqual(r, { keys: [expected], source: "curriculum" }, `${p.subject}|${p.topic}`);
    }
  });

  it("müfredattaki TÜM ortak çiftler belirsizdir", () => {
    const pairs = new Map<string, { subject: string; topic: string; exams: Set<Exam> }>();
    for (const t of topics) {
      const k = `${t.subject}|${t.topic}`;
      const row = pairs.get(k) ?? { subject: t.subject, topic: t.topic, exams: new Set<Exam>() };
      row.exams.add(t.exam);
      pairs.set(k, row);
    }
    const both = [...pairs.values()].filter((p) => p.exams.size === 2);
    assert.ok(both.length > 0);
    for (const p of both) {
      const r = resolveTopicKeys({ subject: p.subject, topic: p.topic }, topics);
      assert.deepEqual(r, { keys: [], source: "none", reason: "ambiguous" }, `${p.subject}|${p.topic}`);
    }
  });
});

describe("sözleşme", () => {
  it("girdi değiştirilmez (donmuş nesne)", () => {
    const input = Object.freeze({ ...BASE, topicRefs: Object.freeze(["TYT|Matematik|Fonksiyonlar"]) });
    const before = JSON.stringify(input);
    resolveTopicKeys(input as LinkInput, topics);
    assert.equal(JSON.stringify(input), before);
  });

  it("anahtar yoksa source daima 'none'", () => {
    const cases: LinkInput[] = [
      row({ topicId: "bozuk" }),
      row({ topicRefs: [] }),
      { subject: "", topic: "" },
      { subject: "Matematik", topic: "Fonksiyonlar" },
    ];
    for (const c of cases) {
      const r = resolveTopicKeys(c, topics);
      assert.equal(r.keys.length, 0);
      assert.equal(r.source, "none");
      assert.ok(r.reason);
    }
  });

  it("en fazla iki anahtar döner", () => {
    const r = resolveTopicKeys(
      row({ topicRefs: ["TYT|Matematik|Fonksiyonlar", "AYT|Matematik|Fonksiyonlar"] }),
      topics,
    );
    assert.equal(r.keys.length, 2);
  });

  it("aynı kayıt iki kez çözülünce aynı sonucu verir", () => {
    const input = row({ topicId: "AYT|Matematik|Fonksiyonlar|Tanım" });
    assert.deepEqual(resolveTopicKeys(input, topics), resolveTopicKeys(input, topics));
  });
});

describe("gateKeys — planlama kapısı", () => {
  it("geçerli TYT kimliği yalnız TYT anahtarı verir", () => {
    const g = gateKeys(row({ topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }), topics);
    assert.deepEqual(g, { keys: [K("TYT|Matematik|Fonksiyonlar")], held: false });
  });

  it("kimliksiz tek sınavlı çift güvenle bağlanır (karantina yok)", () => {
    const g = gateKeys({ subject: "Türkçe", topic: "Sözcükte Anlam" }, topics);
    assert.deepEqual(g.keys, [K("TYT|Türkçe|Sözcükte Anlam")]);
    assert.equal(g.held, false);
    assert.equal(g.reason, undefined);
  });

  it("kimliksiz ortak çift KARANTİNAYA alınır (otomatik atama yok)", () => {
    const g = gateKeys({ subject: "Matematik", topic: "Fonksiyonlar" }, topics);
    assert.deepEqual(g.keys, [K("TYT|Matematik|Fonksiyonlar"), K("AYT|Matematik|Fonksiyonlar")]);
    assert.equal(g.held, true);
    assert.equal(g.reason, "ambiguous");
  });

  it("bozuk kimlik + tek sınavlı çift: müfredat bağı, kayıt işaretli kalır", () => {
    const g = gateKeys({ subject: "Türkçe", topic: "Sözcükte Anlam", topicId: "bozuk" }, topics);
    assert.deepEqual(g.keys, [K("TYT|Türkçe|Sözcükte Anlam")]);
    assert.equal(g.held, false);
    assert.equal(g.reason, "malformed");
  });

  it("bozuk kimlik + ortak çift: karantina", () => {
    const g = gateKeys({ subject: "Matematik", topic: "Fonksiyonlar", topicId: "bozuk" }, topics);
    assert.equal(g.held, true);
    assert.equal(g.keys.length, 2);
  });

  it("müfredatta olmayan çift hiçbir anahtar üretmez", () => {
    const g = gateKeys({ subject: "Kimya", topic: "Böyle Bir Konu Yok" }, topics);
    assert.deepEqual(g, { keys: [], held: false, reason: "unknown" });
  });

  it("boş ders/konu missing verir", () => {
    const g = gateKeys({ subject: "", topic: "Fonksiyonlar" }, topics);
    assert.deepEqual(g, { keys: [], held: false, reason: "missing" });
  });

  it("karantina yalnız kendi çiftini etkiler", () => {
    const held = gateKeys({ subject: "Matematik", topic: "Fonksiyonlar" }, topics);
    const other = gateKeys({ subject: "Matematik", topic: "Karmaşık Sayılar" }, topics);
    assert.equal(held.held, true);
    assert.equal(other.held, false);
    assert.deepEqual(other.keys, [K("AYT|Matematik|Karmaşık Sayılar")]);
  });
});

describe("unresolvedLectures — UI listesi", () => {
  const lecture = (over: Partial<DailyRow>): DailyRow => ({
    id: "d1",
    date: "2026-11-20",
    subject: "Matematik",
    topic: "Fonksiyonlar",
    kind: "Konu anlatımı",
    minutes: 55,
    questions: null,
    correct: null,
    wrong: null,
    note: "",
    ...over,
  });

  it("yalnız konu anlatımı satırlarını ve çözülemeyenleri döndürür", () => {
    const rows = [
      lecture({ id: "a" }),
      lecture({ id: "b", subject: "Türkçe", topic: "Sözcükte Anlam" }),
      lecture({ id: "c", topicId: "TYT|Matematik|Fonksiyonlar|Tanım" }),
      lecture({ id: "d", kind: "Soru çözümü" }),
    ];
    const out = unresolvedLectures(rows, topics);
    assert.deepEqual(out.map((i) => i.row.id), ["a"]);
    assert.equal(out[0].gate.held, true);
  });

  it("bozuk kimlikli ortak çift karantinaya alınır", () => {
    const out = unresolvedLectures([lecture({ id: "x", topicId: "bozuk" })], topics);
    assert.equal(out.length, 1);
    assert.equal(out[0].gate.held, true); // ortak çift olduğu için karantina
    assert.equal(out[0].gate.reason, "ambiguous");
  });

  it("çözülemeyen ama karantinada olmayan kayıt da listelenir", () => {
    const out = unresolvedLectures(
      [lecture({ id: "y", subject: "Kimya", topic: "Böyle Bir Konu Yok" })],
      topics,
    );
    assert.equal(out.length, 1);
    assert.equal(out[0].gate.held, false);
    assert.equal(out[0].gate.reason, "unknown");
  });
});
