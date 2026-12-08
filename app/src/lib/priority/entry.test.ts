/**
 * `validatePriorityData` (P1.1 tek doğrulama giriş noktası) testleri.
 *
 * Testler GERÇEK P0 dosyalarıyla çalışır: JSON'lar `readFileSync` ile okunur
 * (import değil — plan §5.3 K1 yalnız `dataset.ts`'e import izni verir).
 * Bozuk senaryolar derin kopya üzerinde üretilir; gerçek dosyalara yazılmaz.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validatePriorityData } from "./entry.ts";

const readJson = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../data/priority/${name}`, import.meta.url), "utf8"));

const records = readJson("records.json") as Record<string, any>[];
const links = readJson("links.json") as Record<string, any>[];
const meta = readJson("meta.json") as Record<string, any>;

const clone = <T>(value: T): T => structuredClone(value);

/** Gerçek verinin bir kaydını bozar (dosyaya dokunmaz). */
function withBrokenRecord(): Record<string, any>[] {
  const copy = clone(records);
  copy[0].curriculumPriority = "E"; // enum dışı
  return copy;
}

/** Gerçek verinin bir bağının kanıt notunu siler (P0'da yasak). */
function withBrokenLink(): Record<string, any>[] {
  const copy = clone(links);
  delete copy[0].evidence.note;
  return copy;
}

describe("validatePriorityData — gerçek veri", () => {
  it("gerçek P0 verisi + geçerli meta → OK ve doğrulanmış katman", () => {
    const result = validatePriorityData({ records, links, meta });

    assert.equal(result.status, "OK");
    assert.equal(result.errors.length, 0);
    assert.ok(result.data);
    assert.equal(result.data.records.length, 117);
    assert.equal(result.data.links.length, 132);
    assert.equal(result.counts?.records, 117);
    assert.deepEqual(result.counts?.curriculumPriority, { A: 19, B: 58, C: 31, D: 9 });
    assert.equal(result.counts?.sourceConflict, 6);
  });

  it("boş kayıt + geçerli meta → NO_DATA, data null", () => {
    const result = validatePriorityData({ records: [], links: [], meta });

    assert.equal(result.status, "NO_DATA");
    assert.equal(result.data, null);
    assert.equal(result.counts, null);
  });
});

describe("validatePriorityData — meta zorunlu", () => {
  it("meta yok → INVALID_DATA", () => {
    const result = validatePriorityData({ records, links, meta: undefined });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.path === "meta"));
  });

  it("bozuk meta (anlam alanı silinmiş) → INVALID_DATA", () => {
    const broken = clone(meta);
    delete broken.unexplainedDeltaMeaning;

    const result = validatePriorityData({ records, links, meta: broken });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.path === "meta.unexplainedDeltaMeaning"));
  });

  it("boş kayıt + bozuk meta → INVALID_DATA (NO_DATA gizlemez)", () => {
    const broken = clone(meta);
    broken.unexplainedDeltaVerified = true;

    const result = validatePriorityData({ records: [], links: [], meta: broken });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
  });
});

describe("validatePriorityData — katman hataları", () => {
  it("bozuk kayıt (enum dışı sınıf) → INVALID_DATA", () => {
    const result = validatePriorityData({ records: withBrokenRecord(), links, meta });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.code === "INVALID_ENUM"));
  });

  it("bozuk bağ (kanıt notu yok) → INVALID_DATA", () => {
    const result = validatePriorityData({ records, links: withBrokenLink(), meta });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.code === "EVIDENCE_NOTE_MISSING"));
  });

  it("bağ listesi yok → INVALID_DATA (P0'da links zorunlu)", () => {
    const result = validatePriorityData({ records, links: undefined, meta });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.code === "P0_LINKS_MISSING"));
  });
});

describe("validatePriorityData — P0 modu sabit", () => {
  it("tek sınıf değişimi sayım uyuşmazlığı üretir (bayrak unutulamaz)", () => {
    const copy = clone(records);
    copy[0].curriculumPriority = "B";

    const result = validatePriorityData({ records: copy, links, meta });

    assert.equal(result.status, "INVALID_DATA");
    assert.equal(result.data, null);
    assert.ok(result.errors.some((issue) => issue.code === "P0_COUNT_MISMATCH"));
  });

  it("başarısız her sonuçta data null", () => {
    const failures = [
      { records, links, meta: undefined },
      { records: withBrokenRecord(), links, meta },
      { records, links: withBrokenLink(), meta },
      { records, links: undefined, meta },
      { records: [], links: [], meta: { ...clone(meta), layerVersion: 7 } },
    ];

    for (const input of failures) {
      const result = validatePriorityData(input);
      assert.notEqual(result.status, "OK");
      assert.equal(result.data, null);
    }
  });
});
