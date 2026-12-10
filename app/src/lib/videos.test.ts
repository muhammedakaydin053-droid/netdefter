/**
 * Video manifesti bütünlüğü.
 *
 * 473 kaynak girdisinin tamamı korunur; Optik şemsiye yer tutucusu gerçek video
 * başlığı sayılmaz; eşleşmeyen 2 girdi kimliksizdir; ana konu düzeyindeki video
 * `topic` türündedir; çoklu bağ tek kimliği ve sayımı değiştirmez.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type ViteDevServer } from "vite";

let server: ViteDevServer;
let V: any;
let S: any;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, logLevel: "silent" });
  V = await server.ssrLoadModule("/src/lib/videos.ts");
  S = await server.ssrLoadModule("/src/lib/store.ts");
});

after(async () => {
  await server?.close();
});

describe("manifest — sayımlar", () => {
  it("473 kaynak girdisi, 473 tekil kimlik", () => {
    assert.equal(V.VIDEOS.length, 473);
    assert.equal(new Set(V.VIDEOS.map((v: any) => v.id)).size, 473);
  });

  it("gerçek video 472, umbrella 1", () => {
    const st = V.manifestStats();
    assert.equal(st.total, 473);
    assert.equal(st.umbrella, 1);
    assert.equal(st.realTitles, 472);
  });

  it("eşleşme türleri toplamı 473", () => {
    const b = V.manifestStats().byType;
    assert.equal(b.direct, 143);
    assert.equal(b.shared, 210);
    assert.equal(b.partial, 115);
    assert.equal(b.inside, 1);
    assert.equal(b.unmatched, 2);
    assert.equal(b.umbrella, 1);
    assert.equal(b.topic, 1);
    assert.equal(
      b.direct + b.shared + b.partial + b.inside + b.unmatched + b.umbrella + b.topic,
      473,
    );
  });
});

describe("manifest — içerik", () => {
  it("Optik umbrella, gerçek video sayılmaz", () => {
    const optik = V.VIDEOS.filter((v: any) => v.sourceTitle.startsWith("Optik"));
    assert.equal(optik.length, 1);
    assert.equal(optik[0].type, "umbrella");
    assert.equal(V.VIDEOS.filter((v: any) => v.type === "umbrella").length, 1);
  });

  it("eşleşmeyen girdiler kimliksiz", () => {
    const un = V.VIDEOS.filter((v: any) => v.type === "unmatched");
    assert.equal(un.length, 2);
    for (const v of un) assert.deepEqual(v.rowIds, []);
    assert.deepEqual(
      un.map((v: any) => v.sourceTitle).sort(),
      ["Fiziksel ve Kimyasal Değişimler", "Kimya Dersine Giriş"],
    );
  });

  it("ana konu düzeyindeki video topic türünde ve geçerli ana konuya bağlı", () => {
    const topicVideos = V.VIDEOS.filter((v: any) => v.type === "topic");
    assert.equal(topicVideos.length, 1);
    assert.deepEqual(topicVideos[0].rowIds, []);
    assert.equal(topicVideos[0].topicKey, "TYT|Biyoloji|Canlıların Temel Bileşenleri");
    const topicKeys = S.seedTopics().map((r: any) => `${r.exam}|${r.subject}|${r.topic}`);
    assert.deepEqual(V.videosForTopic(topicVideos[0].topicKey).map((v: any) => v.id), ["v187"]);
    assert.deepEqual(
      V.validateVideoManifest(S.seedTopics().map((r: any) => r.id), topicKeys),
      [],
    );
  });

  it("tüm geçerli kimlikler müfredatta var", () => {
    const live = S.seedTopics().map((r: any) => r.id);
    const errors = V.validateVideoManifest(live);
    assert.deepEqual(errors, []);
  });

  it("çoklu bağ tek kimlik ve tek sayım", () => {
    const multi = V.VIDEOS.filter((v: any) => v.rowIds.length > 1);
    assert.equal(multi.length, 43);
    assert.equal(new Set(multi.map((v: any) => v.id)).size, 43);
    const total = V.VIDEOS.reduce((n: number, v: any) => n + v.rowIds.length, 0);
    assert.ok(total > V.VIDEOS.length, "çoklu bağ yoksa bağlantı toplamı artmaz");
  });

  it("her girdinin rowIds listesi kendi içinde benzersiz", () => {
    const dupes = V.VIDEOS.filter((v: any) => new Set(v.rowIds).size !== v.rowIds.length).map((v: any) => v.id);
    assert.deepEqual(dupes, [], `tekrarlı rowId taşıyan girdi: ${dupes.join(", ")}`);
  });

  it("videosForRow bir satırın videolarını döndürür", () => {
    const id = "TYT|Biyoloji|Hücre|Sitoplazma ve Organeller";
    const list = V.videosForRow(id);
    assert.ok(list.length >= 3, "organeller videoları eksik");
    for (const v of list) assert.ok(v.rowIds.includes(id));
  });

  it("217 satırın videosu var, 18 satırın yok", () => {
    const live = S.seedTopics().map((r: any) => r.id);
    const covered = new Set(V.VIDEOS.flatMap((v: any) => v.rowIds));
    assert.equal([...covered].length, 217);
    assert.equal(live.filter((id: string) => !covered.has(id)).length, 18);
  });
});
