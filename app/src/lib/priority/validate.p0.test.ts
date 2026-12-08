/**
 * P0 testleri — A sınıfı sayımlar, Invariant C, kanıt notu ve meta sözleşmesi.
 *
 * Kapsam: T1, T9, T13, T15, T18, T21, T24. `enforceP0Counts` kapalıyken
 * P0b davranısı korunur (bkz. validate.test.ts).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePriorityLayer, validatePriorityMeta } from "./validate.ts";

const load = (name: string) => JSON.parse(readFileSync(new URL(`../../data/priority/${name}`, import.meta.url), "utf8"));
const records = load("records.json");
const links = load("links.json");
const meta = load("meta.json");
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

describe("T1 — 117 kayıt yüklenir", () => {
  it("gerçek dosya: 117 kayıt, 19/58/31/9", () => {
    const result = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.equal(result.status, "OK");
    assert.equal(result.counts?.records, 117);
    assert.deepEqual(result.counts?.curriculumPriority, { A: 19, B: 58, C: 31, D: 9 });
  });

  it("mükerrer kimlik yok", () => {
    assert.equal(new Set(records.map((r: { strategyId: string }) => r.strategyId)).size, 117);
  });
});

describe("T9 — dört boyut sayımı", () => {
  it("priorityBasis 0/6/111", () => {
    const r = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.deepEqual(r.counts?.priorityBasis, { individual: 0, "rule-derived": 6, unknown: 111 });
  });

  it("sourceRelation 0/95/20/2", () => {
    const r = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.deepEqual(r.counts?.sourceRelation, { "own-row": 0, unknown: 95, "combined-row": 20, "shared-row": 2 });
  });

  it("provenanceStatus 116/1/0", () => {
    const r = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.deepEqual(r.counts?.provenanceStatus, { verified: 0, "second-hand": 116, conflicting: 1, unknown: 0 });
  });

  it("viewScope 111/4/2", () => {
    const r = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.deepEqual(r.counts?.viewScope, { TYT: 111, AYT_ADAYI: 2, DISARIDA: 4 });
  });

  it("132 bağ ve 132 unknown güven", () => {
    assert.equal(links.length, 132);
    assert.deepEqual(links.map((l: { confidence: string }) => l.confidence).filter((c: string) => c !== "unknown"), []);
  });
});

describe("T9 — sapma INVALID_DATA", () => {
  it("priorityBasis sapması", () => {
    const copy = clone(records);
    copy[0].priorityBasis = "individual";
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_COUNT_MISMATCH"));
  });

  it("sourceRelation sapması", () => {
    const copy = clone(records);
    const i = copy.findIndex((x: { sourceRelation: string }) => x.sourceRelation === "unknown");
    copy[i].sourceRelation = "own-row";
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
  });

  it("viewScope sapması", () => {
    const copy = clone(records);
    const i = copy.findIndex((x: { viewScope: string }) => x.viewScope === "TYT");
    copy[i].viewScope = "AYT_ADAYI";
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
  });

  it("bağ sayısı sapması (131)", () => {
    const r = validatePriorityLayer({ records, links: links.slice(0, 131) }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_COUNT_MISMATCH" && e.path === "links"));
  });

  it("confidence sapması", () => {
    const copy = clone(links);
    copy[0].confidence = "high";
    const r = validatePriorityLayer({ records, links: copy }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
  });

  it("curriculumPriority sapması (19/58/31/9)", () => {
    const copy = clone(records);
    const i = copy.findIndex((x: { curriculumPriority: string }) => x.curriculumPriority === "A");
    copy[i].curriculumPriority = "B";
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_COUNT_MISMATCH" && e.path === "records.curriculumPriority.A"));
    assert.ok(r.errors.some((e) => e.code === "P0_COUNT_MISMATCH" && e.path === "records.curriculumPriority.B"));
  });

  it("kaynak çelişkisi sayısı sapması (6)", () => {
    const copy = clone(records);
    const i = copy.findIndex((x: { sourceConflict: unknown }) => x.sourceConflict !== null);
    copy[i].sourceConflict = null;
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_COUNT_MISMATCH" && e.path === "records.sourceConflict"));
  });
});

describe("D-2 — P0 modunda bağ listesi zorunlu", () => {
  it("links yok → INVALID_DATA / P0_LINKS_MISSING", () => {
    const r = validatePriorityLayer({ records }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_LINKS_MISSING"));
  });

  it("links: null → INVALID_DATA", () => {
    assert.equal(validatePriorityLayer({ records, links: null }, { enforceP0Counts: true }).status, "INVALID_DATA");
  });

  it("P0b modunda links yokluğu yalnız uyarı (geriye uyumlu)", () => {
    const r = validatePriorityLayer({ records });
    assert.equal(r.status, "OK");
    assert.ok(r.warnings.some((w) => w.code === "LINKS_MISSING"));
  });
});

describe("T13 — verified sayısı", () => {
  it("gerçek veri: 116/1/0 ve verified=0 → OK", () => {
    const r = validatePriorityLayer({ records, links }, { enforceP0Counts: true });
    assert.equal(r.status, "OK");
    assert.equal(r.counts?.provenanceStatus.verified, 0);
  });

  it("en az bir verified kayıt → INVALID_DATA", () => {
    const copy = clone(records);
    copy[0].provenanceStatus = "verified";
    const r = validatePriorityLayer({ records: copy, links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "P0_VERIFIED_PRESENT"));
  });

  it("P0b davranısı kapalıyken korunur: verified → OK + uyarı", () => {
    const copy = clone(records);
    copy[0].provenanceStatus = "verified";
    const r = validatePriorityLayer({ records: copy, links });
    assert.equal(r.status, "OK");
    assert.ok(r.warnings.some((e) => e.code === "VERIFIED_PRESENT"));
  });
});

describe("T15 — kısmi veri", () => {
  it("40 kayıt → INVALID_DATA (NO_DATA değil)", () => {
    const r = validatePriorityLayer({ records: records.slice(0, 40), links }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.equal(r.counts, null);
  });

  it("boş dizi → NO_DATA", () => {
    assert.equal(validatePriorityLayer({ records: [], links: [] }, { enforceP0Counts: true }).status, "NO_DATA");
  });
});

describe("T18 — Invariant C", () => {
  it("transferAllowed=true + null → INVALID_DATA", () => {
    const copy = clone(links);
    copy[0].priorityForTarget = null;
    const r = validatePriorityLayer({ records, links: copy }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "INVARIANT_C"));
  });
});

describe("T21 — evidence.note", () => {
  it("boş {} → INVALID_DATA", () => {
    const copy = clone(links);
    copy[0].evidence = {};
    const r = validatePriorityLayer({ records, links: copy }, { enforceP0Counts: true });
    assert.equal(r.status, "INVALID_DATA");
    assert.ok(r.errors.some((e) => e.code === "EVIDENCE_NOTE_MISSING"));
  });

  it("gerçek veride her bağın notu var", () => {
    assert.equal(links.filter((l: { evidence: { note?: string } }) => !l.evidence?.note).length, 0);
  });
});

describe("G-1 — evidenceNote dağılımı", () => {
  const NAMED = ["TYT-TA-009", "TYT-TA-010", "TYT-TA-011", "TYT-TA-012", "TYT-CO-011", "TYT-CO-012", "TYT-CO-014"];
  const RULE = ["TYT-TA-014", "TYT-TA-017", "TYT-TA-018", "TYT-TA-019", "TYT-CO-010", "TYT-CO-013"];

  it("evidenceNote tam olarak 7 adı geçen kayıtta dolu", () => {
    const filled = records.filter((r: { evidenceNote: string | null }) => r.evidenceNote).map((r: { strategyId: string }) => r.strategyId);
    assert.equal(filled.length, 7);
    assert.deepEqual([...filled].sort(), [...NAMED].sort());
  });

  it("rule-derived kural metni notes içinde korunur", () => {
    for (const id of RULE) {
      const record = records.find((r: { strategyId: string }) => r.strategyId === id);
      assert.equal(record.evidenceNote, null);
      assert.equal(record.priorityBasis, "rule-derived");
      assert.ok(record.notes.includes("birleşik satır kuralı: kolay olanlar B, diğerleri C"), id);
    }
  });
});

describe("T24 — meta.json", () => {
  it("gerçek meta → OK", () => {
    assert.equal(validatePriorityMeta(meta).status, "OK");
  });

  it("anlam alanı yok → INVALID_DATA", () => {
    const copy = clone(meta);
    delete copy.unexplainedDeltaMeaning;
    assert.equal(validatePriorityMeta(copy).status, "INVALID_DATA");
  });

  it("unexplainedDeltaVerified=true → INVALID_DATA", () => {
    const copy = clone(meta);
    copy.unexplainedDeltaVerified = true;
    assert.equal(validatePriorityMeta(copy).status, "INVALID_DATA");
  });
});
