/**
 * Görünüm modeli (P1.2) testleri.
 *
 * GERÇEK P0 verisiyle çalışır: JSON'lar `readFileSync` ile okunur (import değil —
 * plan §5.3 K1 yalnız `dataset.ts`'e import izni verir). Beklenen sayılar P0
 * sözleşmesinden gelir; bozuk senaryo üretilmez, gerçek dosyalara yazılmaz.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildRows, classBadge, filterRows, summarize } from "./view-model.ts";
import {
  CLASS_LABEL,
  CLASS_LEGEND,
  CLASS_TONE,
  CONFLICT_PENDING_LABEL,
  EVIDENCE_NOTE_LABEL,
  MATCH_LABEL,
  QUESTION_LABEL,
  SCOPE_LABEL,
  SOURCE_NOTE,
  ZERO_NOTE,
} from "./labels.ts";
import type { PriorityLink, PriorityRecord } from "./schema.ts";

const readJson = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../data/priority/${name}`, import.meta.url), "utf8"));

const records = readJson("records.json") as PriorityRecord[];
const links = readJson("links.json") as PriorityLink[];
const rows = buildRows(records, links);

const ids = (list: { record: PriorityRecord }[]) => list.map((row) => row.record.strategyId);

describe("buildRows", () => {
  it("117 kaydı kaynak sırasıyla sarar ve 132 bağı dağıtır", () => {
    assert.equal(rows.length, 117);
    assert.equal(rows[0].record.strategyId, records[0].strategyId);
    const distributed = rows.reduce((total, row) => total + row.links.length, 0);
    assert.equal(distributed, 132);
    assert.equal(rows.filter((row) => row.links.length === 0).length, 6);
  });

  it("boş girdide boş dizi döner", () => {
    assert.deepEqual(buildRows([], []), []);
  });
});

describe("summarize", () => {
  const summary = summarize(records, links);

  it("P0 sayımlarını veriden hesaplar", () => {
    assert.equal(summary.records, 117);
    assert.equal(summary.links, 132);
    assert.deepEqual(summary.classCounts, { A: 19, B: 58, C: 31, D: 9 });
    assert.equal(summary.classless, 0);
    assert.deepEqual(summary.scopeCounts, { TYT: 111, AYT_ADAYI: 2, DISARIDA: 4 });
    assert.deepEqual(summary.basisCounts, { individual: 0, "rule-derived": 6, unknown: 111 });
    assert.deepEqual(summary.relationCounts, {
      "own-row": 0,
      "shared-row": 2,
      "combined-row": 20,
      unknown: 95,
    });
    assert.deepEqual(summary.provenanceCounts, {
      verified: 0,
      "second-hand": 116,
      conflicting: 1,
      unknown: 0,
    });
    assert.equal(summary.sourceConflicts, 6);
    assert.equal(summary.verified, 0);
    assert.equal(summary.ruleDerived, 6);
    assert.equal(summary.namedInRow, 7);
    assert.equal(summary.zeroQuestions, 6);
    assert.equal(summary.noDataQuestions, 24);
    assert.equal(summary.combinedRow, 20);
    assert.equal(summary.sharedRow, 2);
    assert.equal(summary.partialLinks, 11);
    assert.equal(summary.ambiguousLinks, 2);
    assert.equal(summary.linkConfidenceUnknown, 132);
  });

  it("boş girdide sıfırlarla döner", () => {
    const empty = summarize([], []);
    assert.equal(empty.records, 0);
    assert.equal(empty.links, 0);
    assert.equal(empty.sourceConflicts, 0);
    assert.deepEqual(empty.classCounts, { A: 0, B: 0, C: 0, D: 0 });
  });
});

describe("filterRows — sınıf ve kapsam", () => {
  it("sınıf filtresi P0 dağılımını verir", () => {
    assert.equal(filterRows(rows, { priority: "A" }).length, 19);
    assert.equal(filterRows(rows, { priority: "B" }).length, 58);
    assert.equal(filterRows(rows, { priority: "C" }).length, 31);
    assert.equal(filterRows(rows, { priority: "D" }).length, 9);
  });

  it("kapsam filtresi TYT/DISARIDA/AYT_ADAYI = 111/4/2", () => {
    assert.equal(filterRows(rows, { scope: "TYT" }).length, 111);
    assert.equal(filterRows(rows, { scope: "DISARIDA" }).length, 4);
    assert.equal(filterRows(rows, { scope: "AYT_ADAYI" }).length, 2);
  });

  it("ders filtresi ve birleşik filtreler tutarlı", () => {
    assert.equal(filterRows(rows, { subject: "Matematik" }).length, 22);
    assert.equal(filterRows(rows, { subject: "Türkçe" }).length, 8);
    const combined = filterRows(rows, { scope: "TYT", priority: "C", subject: "Matematik" });
    assert.equal(combined.length, 3);
    assert.ok(combined.every((row) => row.record.subject === "Matematik"));
    assert.ok(combined.every((row) => row.record.curriculumPriority === "C"));
    assert.ok(combined.every((row) => row.record.viewScope === "TYT"));
  });

  it("C* filtresi yalnız TA-013'ü bulur", () => {
    const marked = filterRows(rows, { marker: "C*" });
    assert.deepEqual(ids(marked), ["TYT-TA-013"]);
    assert.equal(marked[0].record.displayMarker, "C*");
  });
});

describe("filterRows — arama", () => {
  it("'paragraf' TYT-TR-001'i bulur (küçük/büyük harf ve boşluk toleranslı)", () => {
    assert.deepEqual(ids(filterRows(rows, { query: "paragraf" })), ["TYT-TR-001"]);
    assert.deepEqual(ids(filterRows(rows, { query: "PARAGRAF" })), ["TYT-TR-001"]);
    assert.deepEqual(ids(filterRows(rows, { query: "  Paragraf  " })), ["TYT-TR-001"]);
  });

  it("Türkçe karakterlerde büyük/küçük harf doğru çalışır", () => {
    assert.equal(filterRows(rows, { query: "türkçe" }).length, 8);
    assert.equal(filterRows(rows, { query: "TÜRKÇE" }).length, 8);
    // İ→i, Ü→ü: "Din Felsefesi" + "Din Kültürü" bu sorguyla eşleşir.
    assert.deepEqual(ids(filterRows(rows, { query: "DİN" })), ["TYT-FE-005", "TYT-DI-001"]);
    assert.deepEqual(ids(filterRows(rows, { query: "DİN KÜLTÜRÜ" })), ["TYT-DI-001"]);
    assert.deepEqual(ids(filterRows(rows, { query: "din kültürü" })), ["TYT-DI-001"]);
  });

  it("boş sorgu ve boş filtre kombinasyonları tüm listeyi döndürür", () => {
    assert.equal(filterRows(rows, {}).length, 117);
    assert.equal(filterRows(rows, { query: "" }).length, 117);
    assert.equal(filterRows(rows, { query: "   " }).length, 117);
    assert.equal(filterRows(rows, { scope: "hepsi", subject: "", priority: "hepsi" }).length, 117);
    assert.deepEqual(filterRows([], { priority: "A" }), []);
  });
});

describe("classBadge — sınıf sunumu", () => {
  const recordOf = (id: string) => records.find((record) => record.strategyId === id)!;

  it("A açıkça 'en yüksek öncelik' olarak etiketlenir", () => {
    const badge = classBadge(recordOf("TYT-TR-001"));
    assert.equal(badge.letter, "A");
    assert.equal(badge.text, "A · en yüksek öncelik");
    assert.equal(badge.tone, "accent");
  });

  it("B/C/D yalnız harf gösterir, niteliksel açıklama eklenmez", () => {
    for (const record of records) {
      const letter = record.curriculumPriority;
      if (!letter || letter === "A") continue;
      const badge = classBadge(record);
      assert.equal(badge.text, letter);
      assert.doesNotMatch(badge.text, /yüksek|orta|düşük|kolay|başarı|zayıf|kolay-fırsat/i);
    }
  });

  it("C sınıfı yeşil/başarı jetonu almaz", () => {
    assert.equal(CLASS_TONE.C, "idle");
    assert.notEqual(CLASS_TONE.C, "ok" as never);
    assert.doesNotMatch(JSON.stringify(CLASS_TONE), /"(ok|success|green)"/i);
    assert.match(CLASS_LEGEND, /başarı, kolaylık veya risk göstergesi değildir/);
  });

  it("AYT adayı ve kapsam dışı kayıtlar muted işaretlenir, TYT işaretlenmez", () => {
    for (const record of records) {
      const badge = classBadge(record);
      assert.equal(badge.muted, record.viewScope !== "TYT");
    }
    const ayt = filterRows(rows, { scope: "AYT_ADAYI" });
    const disarida = filterRows(rows, { scope: "DISARIDA" });
    assert.equal(ayt.length, 2);
    assert.equal(disarida.length, 4);
    assert.ok([...ayt, ...disarida].every((row) => classBadge(row.record).muted));
  });

  it("C* işareti yalnız kuraldan türetilmiş kayıtta görünür", () => {
    const marked = records.filter((record) => classBadge(record).marker === "C*");
    assert.deepEqual(
      marked.map((record) => record.strategyId),
      ["TYT-TA-013"],
    );
    assert.equal(classBadge(recordOf("TYT-TA-013")).letter, "C");
  });
});

describe("zero ve kanıt durumu", () => {
  it("zero durumundaki 6 kayıt korunur, sınıfa çevrilmez", () => {
    const zero = records.filter((record) => record.questionData.status === "zero");
    assert.equal(zero.length, 6);
    for (const record of zero) {
      assert.equal(classBadge(record).text, CLASS_LABEL[record.curriculumPriority!]);
      assert.match(QUESTION_LABEL.zero, /0,0\/yıl/);
      assert.doesNotMatch(QUESTION_LABEL.zero, /^D\b/);
    }
    assert.match(ZERO_NOTE, /yorumdur/);
    assert.match(ZERO_NOTE, /açık bir kural yoktur/);
    assert.match(ZERO_NOTE, /D sınıfı çıkarılmaz/);
  });

  it("ikinci el kanıt 'doğrulandı' gibi sunulmaz", () => {
    assert.match(SOURCE_NOTE, /Doğrulanmış \(birinci el\) kayıt sayısı: 0/);
    const secondHand = records.filter((record) => record.provenanceStatus === "second-hand");
    assert.equal(secondHand.length, 116);
    assert.doesNotMatch(CLASS_LEGEND, /ikinci el/i);
  });

  it("adı geçen 7 kayıt kanıt notuyla korunur", () => {
    const named = records.filter((record) => record.evidenceNote);
    assert.equal(named.length, 7);
    assert.match(EVIDENCE_NOTE_LABEL, /adı geçiyor/);
  });
});

describe("çelişki ve belirsizlik korunur", () => {
  it("6 kaynak çelişkisi kaybolmaz, 'çözüldü' denmez", () => {
    const conflicted = records.filter((record) => record.sourceConflict);
    assert.equal(conflicted.length, 6);
    assert.equal(CONFLICT_PENDING_LABEL, "KARAR BEKLİYOR");

    const ta006 = buildRows(
      records.filter((record) => record.strategyId === "TYT-TA-006"),
      links,
    );
    assert.ok(ta006[0].record.sourceConflict);
    assert.notEqual(
      ta006[0].record.sourceConflict!.tableClass,
      ta006[0].record.sourceConflict!.listClass,
    );
  });

  it("2 belirsiz bağ hedefe sınıf taşımaz", () => {
    const ambiguous = links.filter((link) => link.matchType === "BELIRSIZ");
    assert.equal(ambiguous.length, 2);
    for (const link of ambiguous) {
      assert.equal(link.priorityForTarget, null);
      assert.equal(link.transferAllowed, false);
    }
    assert.match(MATCH_LABEL.BELIRSIZ, /Belirsiz/);
  });

  it("kapsam etiketleri TYT dışını TYT önceliği gibi sunmaz", () => {
    assert.match(SCOPE_LABEL.AYT_ADAYI, /TYT önceliği değil/);
    assert.equal(SCOPE_LABEL.DISARIDA, "Kapsam dışı");
  });
});

describe("saflık", () => {
  it("girdi dizileri ve nesneleri değiştirilmez", () => {
    const recordsBefore = structuredClone(records);
    const linksBefore = structuredClone(links);

    const built = buildRows(records, links);
    summarize(records, links);
    filterRows(built, { scope: "TYT", priority: "C", subject: "Matematik", query: "a" });
    built.forEach((row) => classBadge(row.record));

    assert.deepEqual(records, recordsBefore);
    assert.deepEqual(links, linksBefore);
  });

  it("aynı girdi aynı çıktıyı üretir (deterministik)", () => {
    assert.deepEqual(summarize(records, links), summarize(records, links));
    assert.deepEqual(
      ids(filterRows(rows, { scope: "TYT", query: "a" })),
      ids(filterRows(rows, { scope: "TYT", query: "a" })),
    );
  });
});
