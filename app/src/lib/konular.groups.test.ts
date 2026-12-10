/**
 * Konular sayfası gruplamasının veri temeli.
 *
 * Ana konu → alt konu hiyerarşisi mevcut 188 ana konudan türetilir; yeni ana
 * konu veya program birimi oluşmaz, alt konular program görevi üretmez.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let S: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  S = await server.ssrLoadModule("/src/lib/store.ts");
});

after(async () => {
  await server?.close();
});

function groups() {
  const map = new Map<string, any[]>();
  for (const t of S.seedTopics()) {
    const key = `${t.exam}|${t.subject}|${t.topic}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(t);
  }
  return map;
}

describe("ana konu → alt konu", () => {
  it("188 ana konu, 235 alt konu", () => {
    const g = groups();
    assert.equal(g.size, 188);
    let sum = 0;
    for (const rows of g.values()) sum += rows.length;
    assert.equal(sum, 235);
  });

  it("her ana konunun en az bir alt konusu var", () => {
    for (const [key, rows] of groups()) assert.ok(rows.length >= 1, `boş grup: ${key}`);
  });

  it("alt konular tek bir ana konuya bağlı (çift sayım yok)", () => {
    const ids = S.seedTopics().map((r: any) => r.id);
    assert.equal(new Set(ids).size, ids.length);
    const g = groups();
    const seen = new Set<string>();
    for (const rows of g.values()) {
      for (const r of rows) {
        assert.equal(seen.has(r.id), false, `iki grupta: ${r.id}`);
        seen.add(r.id);
      }
    }
  });

  it("bölünen gruplar beklenen alt konu sayısında", () => {
    const g = groups();
    const count = (exam: string, subject: string, topic: string) =>
      g.get(`${exam}|${subject}|${topic}`)?.length ?? 0;
    assert.equal(count("TYT", "Biyoloji", "Canlıların Temel Bileşenleri"), 2);
    assert.equal(count("TYT", "Biyoloji", "Hücre"), 3);
    assert.equal(count("TYT", "Biyoloji", "Hücre Bölünmeleri"), 2);
    assert.equal(count("TYT", "Matematik", "Permütasyon – Kombinasyon"), 5);
    assert.equal(count("TYT", "Fizik", "Elektrik ve Manyetizma"), 1);
    assert.equal(count("AYT", "Kimya", "Organik Bileşikler"), 3);
    assert.equal(count("AYT", "Fizik", "Tork ve Denge"), 1);
    assert.equal(count("AYT", "Fizik", "Dönme Hareketi"), 1);
    assert.equal(count("AYT", "Fizik", "Dalga Mekaniği"), 1);
    assert.equal(count("AYT", "Biyoloji", "Dolaşım ve Bağışıklık"), 2);
    assert.equal(count("AYT", "Biyoloji", "Bitki Biyolojisi"), 4);
    assert.equal(count("AYT", "Biyoloji", "Canlılık ve Enerji"), 4);
    assert.equal(count("AYT", "Geometri", "Üçgenler"), 1);
    // v4 — TYT Geometri
    assert.equal(count("TYT", "Geometri", "Özel Üçgenler"), 2);
    assert.equal(count("TYT", "Geometri", "Özel Dörtgenler"), 2);
    assert.equal(count("TYT", "Geometri", "Çember ve Daire"), 3);
    assert.equal(count("TYT", "Geometri", "Analitik Geometri"), 2);
    // v4 — TYT Kimya
    assert.equal(count("TYT", "Kimya", "Atom ve Periyodik Sistem"), 2);
    assert.equal(count("TYT", "Kimya", "Kimyasal Türler Arası Etkileşimler"), 2);
    assert.equal(count("TYT", "Kimya", "Karışımlar"), 2);
    // v4 — AYT Kimya
    assert.equal(count("AYT", "Kimya", "Sıvı Çözeltiler"), 2);
    assert.equal(count("AYT", "Kimya", "Kimyasal Denge"), 3);
    assert.equal(count("AYT", "Kimya", "Kimya ve Elektrik"), 1);
  });

  it("Problemler 10 alt konu ama tek ana konu", () => {
    const g = groups();
    const rows = g.get("TYT|Matematik|Problemler") ?? [];
    assert.equal(rows.length, 10);
    const topics = new Set(S.seedTopics().filter((r: any) => r.topic === "Problemler").map((r: any) => r.exam));
    assert.equal(topics.size, 1, "Problemler birden fazla sınavda tanımlı olmamalı");
  });
});
