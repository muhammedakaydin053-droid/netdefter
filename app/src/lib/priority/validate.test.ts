/**
 * P0b testleri — şema iskeleti ve doğrulayıcı.
 *
 * Kapsam: T2, T3, T13, T14, T16 + Invariant A/B + `NO_DATA` senaryoları.
 * P0'a ait sayım kontrolleri (117, 19/58/31/9, 111/4/2) burada **zorlanmaz**;
 * gerçek P0 verisinin durumu tek bir entegrasyon testiyle kontrol edilir.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatValidationReport, validatePriorityLayer } from "./validate.ts";
import type { PriorityLink, PriorityRecord } from "./schema.ts";

function validRecord(overrides: Partial<PriorityRecord> = {}): PriorityRecord {
  return {
    strategyId: "TYT-GE-005",
    exam: "TYT",
    subject: "Geometri",
    topic: "Yamuk",
    curriculumPriority: "C",
    priorityBasis: "unknown",
    provenanceStatus: "second-hand",
    sourceRelation: "combined-row",
    displayMarker: null,
    viewScope: "TYT",
    questionData: { value: 6, unit: "soru/yıl", status: "reported" },
    sourceConflict: { tableClass: "C", listClass: "B", status: "unresolved", evidenceLevel: "second-hand" },
    evidenceNote: null,
    sourceRef: "strateji §3C",
    notes: [],
    ...overrides,
  };
}

function validLink(overrides: Partial<PriorityLink> = {}): PriorityLink {
  return {
    strategyId: "TYT-GE-005",
    target: { exam: "TYT", subject: "Geometri", topic: "Özel Dörtgenler" },
    matchType: "BIREBIR",
    priorityForTarget: "C",
    transferAllowed: true,
    confidence: "medium",
    coverage: "full",
    warnings: [],
    evidence: { note: "alt konu" },
    ...overrides,
  };
}

describe("T14 — NO_DATA", () => {
  it("records yok → NO_DATA", () => {
    const result = validatePriorityLayer({});
    assert.equal(result.status, "NO_DATA");
    assert.deepEqual(result.errors, []);
    assert.equal(result.counts, null);
  });

  it("records null → NO_DATA", () => {
    assert.equal(validatePriorityLayer({ records: null }).status, "NO_DATA");
  });

  it("records boş dizi → NO_DATA", () => {
    const result = validatePriorityLayer({ records: [], links: [] });
    assert.equal(result.status, "NO_DATA");
    assert.equal(result.counts, null);
  });
});

describe("P0 — gerçek veri dosyaları", () => {
  it("117 kayıt, 132 bağ ve P0 modunda OK", () => {
    const records = JSON.parse(readFileSync(new URL("../../data/priority/records.json", import.meta.url), "utf8"));
    const links = JSON.parse(readFileSync(new URL("../../data/priority/links.json", import.meta.url), "utf8"));
    const meta = JSON.parse(readFileSync(new URL("../../data/priority/meta.json", import.meta.url), "utf8"));

    assert.equal(records.length, 117);
    assert.equal(links.length, 132);
    assert.equal(meta.unexplainedDelta, 2);
    assert.equal(meta.unexplainedDeltaVerified, false);
    assert.equal(meta.counts.records, 117);
    assert.equal(validatePriorityLayer({ records, links }, { enforceP0Counts: true }).status, "OK");
  });
});

describe("D-1 — NO_DATA yolunda bağ doğrulaması", () => {
  it("records: [] + geçerli links → NO_DATA", () => {
    const result = validatePriorityLayer({ records: [], links: [validLink()] });
    assert.equal(result.status, "NO_DATA");
    assert.equal(result.counts, null);
  });

  it("records: [] + bozuk links → INVALID_DATA", () => {
    const result = validatePriorityLayer({ records: [], links: [{ strategyId: 5 }] });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.length > 0);
  });

  it("records yok + bozuk links → INVALID_DATA", () => {
    const result = validatePriorityLayer({ links: [{ strategyId: 5 }] });
    assert.equal(result.status, "INVALID_DATA");
  });

  it("records yok + geçerli links → NO_DATA", () => {
    const result = validatePriorityLayer({ links: [validLink()] });
    assert.equal(result.status, "NO_DATA");
  });

  it("boş kayıtta Invariant A yine uygulanır", () => {
    const result = validatePriorityLayer({
      records: [],
      links: [validLink({ transferAllowed: false, priorityForTarget: "C" })],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVARIANT_A"));
  });
});

describe("T2 — mükerrer kimlik", () => {
  it("aynı strategyId iki kez → INVALID_DATA / DUPLICATE_ID", () => {
    const result = validatePriorityLayer({ records: [validRecord(), validRecord()], links: [] });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "DUPLICATE_ID"));
  });
});

describe("T3 — enum dışı değer", () => {
  it("curriculumPriority 'E' → INVALID_ENUM", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ curriculumPriority: "E" as unknown as PriorityRecord["curriculumPriority"] })],
      links: [],
    });
    assert.equal(result.status, "INVALID_DATA");
    const issue = result.errors.find((item) => item.code === "INVALID_ENUM");
    assert.ok(issue);
    assert.match(issue.message, /A \| B \| C \| D/);
  });

  it("priorityBasis 'shared-row' (kaldırılmış değer) → INVALID_ENUM", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ priorityBasis: "shared-row" as unknown as PriorityRecord["priorityBasis"] })],
      links: [],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_ENUM" && issue.path.endsWith("priorityBasis")));
  });

  it("confidence 'verified' (bağ enum'u değil) → INVALID_ENUM", () => {
    const result = validatePriorityLayer({
      records: [validRecord()],
      links: [validLink({ confidence: "verified" as unknown as PriorityLink["confidence"] })],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_ENUM" && issue.path.endsWith("confidence")));
  });

  it("sourceRelation 'own_row' (geçersiz ayırıcı) → INVALID_ENUM", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ sourceRelation: "own_row" as unknown as PriorityRecord["sourceRelation"] })],
      links: [],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(
      result.errors.some((issue) => issue.code === "INVALID_ENUM" && issue.path.endsWith("sourceRelation")),
    );
  });

  it("sourceConflict.status 'resolved' → reddedilir (V1 yalnız unresolved)", () => {
    const result = validatePriorityLayer({
      records: [
        validRecord({
          sourceConflict: {
            tableClass: "C",
            listClass: "B",
            status: "resolved" as unknown as "unresolved",
            evidenceLevel: "second-hand",
          },
        }),
      ],
      links: [],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_ENUM" && issue.path.endsWith("sourceConflict.status")));
  });
});

describe("T16 — eksik alan / yanlış tip", () => {
  it("priorityBasis yok → MISSING_FIELD", () => {
    const record = validRecord() as unknown as Record<string, unknown>;
    delete record.priorityBasis;
    const result = validatePriorityLayer({ records: [record], links: [] });
    assert.equal(result.status, "INVALID_DATA");
    const issue = result.errors.find((item) => item.code === "MISSING_FIELD");
    assert.ok(issue);
    assert.match(issue.path, /priorityBasis$/);
  });

  it("notes metin değil → INVALID_TYPE", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ notes: "x" as unknown as string[] })],
      links: [],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_TYPE" && issue.path.endsWith("notes")));
  });

  it("records dizi değil → INVALID_DATA", () => {
    const result = validatePriorityLayer({ records: { a: 1 } });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_TYPE" && issue.path === "records"));
  });

  it("hata raporu okunabilir", () => {
    const result = validatePriorityLayer({ records: [{ strategyId: 5 }] });
    const report = formatValidationReport(result);
    assert.match(report, /Durum: INVALID_DATA/);
    assert.match(report, /HATA {2}\[/);
  });
});

describe("T13 — verified sayısı", () => {
  it("verified > 0 → OK ama uyarı", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ provenanceStatus: "verified" })],
      links: [],
    });
    assert.equal(result.status, "OK");
    assert.equal(result.counts?.provenanceStatus.verified, 1);
    assert.ok(result.warnings.some((issue) => issue.code === "VERIFIED_PRESENT"));
  });

  it("verified = 0 → uyarı yok", () => {
    const result = validatePriorityLayer({ records: [validRecord()], links: [] });
    assert.equal(result.status, "OK");
    assert.equal(result.warnings.some((issue) => issue.code === "VERIFIED_PRESENT"), false);
  });
});

describe("Invariant A — transferAllowed=false ⇒ priorityForTarget=null", () => {
  it("ihlal → INVARIANT_A", () => {
    const result = validatePriorityLayer({
      records: [validRecord()],
      links: [validLink({ transferAllowed: false, priorityForTarget: "C" })],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVARIANT_A"));
  });

  it("uyumlu → OK", () => {
    const result = validatePriorityLayer({
      records: [validRecord()],
      links: [validLink({ transferAllowed: false, priorityForTarget: null })],
    });
    assert.equal(result.status, "OK");
  });
});

describe("Invariant B — viewScope≠TYT ⇒ transferAllowed=false", () => {
  it("DISARIDA kaydın bağı taşınıyor → INVARIANT_B", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ viewScope: "DISARIDA" })],
      links: [validLink({ transferAllowed: true })],
    });
    assert.equal(result.status, "INVALID_DATA");
    assert.ok(result.errors.some((issue) => issue.code === "INVARIANT_B"));
  });

  it("AYT_ADAYI kaydın bağı taşınmıyor → OK", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ viewScope: "AYT_ADAYI" })],
      links: [validLink({ transferAllowed: false, priorityForTarget: null })],
    });
    assert.equal(result.status, "OK");
  });
});

describe("Alan bağımsızlığı", () => {
  it("confidence ile provenanceStatus birlikte serbest", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ provenanceStatus: "second-hand" })],
      links: [validLink({ confidence: "high" })],
    });
    assert.equal(result.status, "OK");
  });

  it("evidenceNote karar üretmiyor: 'B' yazsa da sınıf değişmiyor", () => {
    const result = validatePriorityLayer({
      records: [validRecord({ priorityBasis: "unknown", evidenceNote: "bu kayıt B sınıfındadır" })],
      links: [],
    });
    assert.equal(result.status, "OK");
    assert.equal(result.counts?.priorityBasis.unknown, 1);
    assert.equal(result.counts?.priorityBasis.individual, 0);
  });

  it("MA-021/022 temsili: unknown + shared-row kabul edilir", () => {
    const result = validatePriorityLayer({
      records: [
        validRecord({
          strategyId: "TYT-MA-021",
          subject: "Matematik",
          topic: "Kartezyen Çarpım",
          curriculumPriority: "D",
          sourceRelation: "shared-row",
        }),
        validRecord({
          strategyId: "TYT-MA-022",
          subject: "Matematik",
          topic: "Binom",
          curriculumPriority: "D",
          sourceRelation: "shared-row",
        }),
      ],
      links: [],
    });
    assert.equal(result.status, "OK");
    assert.equal(result.counts?.priorityBasis.unknown, 2);
    assert.equal(result.counts?.sourceRelation["shared-row"], 2);
  });
});

describe("Sayımlar (zorlanmaz, hesaplanır)", () => {
  it("kayıt sayısı ve sınıf dağılımı doğru hesaplanır", () => {
    const result = validatePriorityLayer({
      records: [
        validRecord({ strategyId: "A", curriculumPriority: "A", priorityBasis: "individual", sourceRelation: "own-row" }),
        validRecord({ strategyId: "B", curriculumPriority: "C", priorityBasis: "rule-derived" }),
        validRecord({ strategyId: "C", curriculumPriority: null, sourceConflict: null }),
      ],
      links: [],
    });
    assert.equal(result.status, "OK");
    assert.equal(result.counts?.records, 3);
    assert.equal(result.counts?.curriculumPriority.A, 1);
    assert.equal(result.counts?.curriculumPriority.C, 1);
    assert.equal(result.counts?.sourceConflict, 2);
  });
});
