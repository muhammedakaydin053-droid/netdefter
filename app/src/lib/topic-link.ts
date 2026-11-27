/**
 * Konu anlatımı kayıtlarının SINAV kimliğini çözen saf yardımcı.
 *
 * SORUN: `DailyRow` sınav bilgisini yalnız `topicId` içinde taşıyabilir. O alan
 * eski kayıtlarda, elle girilen günlük satırlarında ve `unlockTopic` sonrasında
 * yoktur. Bu durumda sınavı tahmin etmek (ör. "hem TYT hem AYT") çapraz bulaşma
 * üretir: bir TYT anlatımı aynı adlı AYT konusunu da "anlatıldı" sayar.
 *
 * ÇÖZÜM: Tek bir çözümleyici. Sınav yalnız şu üç yoldan biriyle belirlenir:
 *   1. `topicRefs` — sınavı açıkça yazan 3 parçalı konu anahtarları (1-2 adet).
 *   2. `topicId` — sınavı ve alt konuyu yazan 4 parçalı kimlik.
 *   3. Müfredat — aynı ders/konu çifti TEK sınavda varsa o sınav.
 * Hiçbiri kesin değilse anahtar üretilmez. "İki sınava birden yaz" varsayılanı
 * YOKTUR; iki anahtar yalnız `topicRefs` ile kullanıcı açıkça seçtiğinde döner.
 *
 * KİMLİK–MÜFREDAT TUTARLILIĞI: yapısal olarak geçerli bir kimlik, canlı
 * müfredattaki sınavı yanlış yazıyorsa (ör. `TYT|Matematik|Türev`, Türev yalnız
 * AYT'de) `mismatch` sayılır ve anahtar üretilmez; hayalet anahtar planlamada
 * sessiz bir "anlatıldı" kaydı yaratırdı. Çift iki sınavda da varsa (belirsiz)
 * ya da müfredatta hiç yoksa (arşiv) bu denetim uygulanmaz.
 *
 * Modül SAF ve DETERMİNİSTİKTİR: store, React veya motor bağımlılığı yoktur;
 * girdiyi değiştirmez, yalnız okur.
 */
import type { DailyRow, Exam, TopicRow } from "@/lib/types";

/** Konu düzeyi anahtar: `sınav|ders|konu`. Planlama bu düzeyde çalışır. */
export type TopicKey = `${Exam}|${string}|${string}`;

/** Anahtarın hangi kaynaktan geldiği. */
export type LinkSource = "topicRefs" | "topicId" | "curriculum" | "none";

/**
 * Anahtar üretilemediyse nedeni:
 *  - `missing`   : günlük kaydın `subject`/`topic` alanı boş.
 *  - `malformed` : referans yapısal olarak geçersiz (parça sayısı, sınav adı,
 *                  boş parça, tekrar, 1-2 dışı adet).
 *  - `mismatch`  : referans yapısal olarak geçerli ama ders/konu kaydınkiyle
 *                  uyuşmuyor; ya da `topicRefs` ile `topicId` çelişiyor.
 *  - `ambiguous` : kimlik yok, ders/konu çifti hem TYT hem AYT müfredatında.
 *  - `unknown`   : kimlik yok, ders/konu çifti müfredatta bulunamadı.
 */
export type LinkReason = "missing" | "malformed" | "mismatch" | "ambiguous" | "unknown";

/** Çözümleyicinin okuduğu alanlar (DailyRow'un yapısal alt kümesi). */
export interface LinkInput {
  subject?: string | null;
  topic?: string | null;
  topicId?: string | null;
  topicRefs?: readonly string[] | null;
}

export interface LinkResult {
  /** Güvenilir biçimde belirlenmiş anahtarlar; en fazla iki. */
  keys: TopicKey[];
  source: LinkSource;
  reason?: LinkReason;
}

type Parse<T> = { ok: true; value: T } | { ok: false; reason: "malformed" | "mismatch" };

const isExam = (v: string): v is Exam => v === "TYT" || v === "AYT";

/**
 * Yapısal ayrıştırma: boş olmayan, tam `size` parçalı ve ilk parçası geçerli bir
 * sınav olan değeri parçalara ayırır. Ders/konu eşleşmesi BURADA yapılmaz; böylece
 * "bozuk" ile "uyuşmuyor" ayrı raporlanabilir.
 */
function shape(value: unknown, size: number): { exam: Exam; parts: string[] } | null {
  if (typeof value !== "string" || value === "") return null;
  const parts = value.split("|");
  if (parts.length !== size) return null;
  if (parts.some((p) => p === "")) return null;
  if (!isExam(parts[0])) return null;
  return { exam: parts[0], parts };
}

/** 3 parçalı konu referansı → konu anahtarı. */
function parseKey(value: unknown, subject: string, topic: string): Parse<TopicKey> {
  const s = shape(value, 3);
  if (!s) return { ok: false, reason: "malformed" };
  if (s.parts[1] !== subject || s.parts[2] !== topic) return { ok: false, reason: "mismatch" };
  return { ok: true, value: `${s.exam}|${s.parts[1]}|${s.parts[2]}` as TopicKey };
}

/** 4 parçalı kimlik → konu anahtarı (alt konu atılır, planlama konu düzeyindedir). */
function parseId(value: unknown, subject: string, topic: string): Parse<TopicKey> {
  const s = shape(value, 4);
  if (!s) return { ok: false, reason: "malformed" };
  if (s.parts[1] !== subject || s.parts[2] !== topic) return { ok: false, reason: "mismatch" };
  return { ok: true, value: `${s.exam}|${s.parts[1]}|${s.parts[2]}` as TopicKey };
}

/**
 * `topicRefs`: 1 veya 2 adet, birbirinden farklı, geçerli 3 parçalı referans.
 * Bir eleman yapısal olarak bozuksa tümü `malformed`; elemanlardan biri
 * ders/konu ile uyuşmuyorsa tümü `mismatch`.
 */
function parseRefs(value: unknown, subject: string, topic: string): Parse<TopicKey[]> {
  if (!Array.isArray(value)) return { ok: false, reason: "malformed" };
  if (value.length < 1 || value.length > 2) return { ok: false, reason: "malformed" };
  const keys: TopicKey[] = [];
  let mismatch = false;
  for (const raw of value) {
    const parsed = parseKey(raw, subject, topic);
    if (!parsed.ok) {
      if (parsed.reason === "malformed") return { ok: false, reason: "malformed" };
      mismatch = true;
      continue;
    }
    if (keys.includes(parsed.value)) return { ok: false, reason: "malformed" };
    keys.push(parsed.value);
  }
  return mismatch ? { ok: false, reason: "mismatch" } : { ok: true, value: keys };
}

/** Müfredatta bu ders/konu çiftini taşıyan sınavlar (tekrarsız, TYT önce). */
function examsOf(topics: readonly TopicRow[], subject: string, topic: string): Exam[] {
  const seen = new Set<Exam>();
  for (const t of topics) {
    if (!t || t.subject !== subject || t.topic !== topic) continue;
    if (isExam(t.exam)) seen.add(t.exam);
  }
  return (["TYT", "AYT"] as const).filter((e) => seen.has(e));
}

/**
 * Kimliğin sınavı canlı müfredatla çelişiyor mu?
 *
 * Yalnız "çift tek sınavda var ve kimlik öbür sınavı gösteriyor" durumunda true.
 * Çift iki sınavda da varsa (zaten karantina) ya da müfredatta hiç yoksa
 * (arşivlenmiş/eski konu) denetim uygulanmaz: eski davranış korunur.
 */
function examConflict(key: string, topics: readonly TopicRow[]): boolean {
  const [exam, subject, topic] = key.split("|");
  const exams = examsOf(topics, subject, topic);
  return exams.length === 1 && exams[0] !== exam;
}

/**
 * Bir günlük kaydının konu anahtarlarını çözer.
 *
 * Kurallar (sırayla):
 *  1. `subject` veya `topic` boşsa → `missing`, anahtar yok.
 *  2. İki kaynak da varsa İKİSİ de doğrulanır; çelişki varsa hiçbiri kullanılmaz.
 *  3. Bir kaynak bozuksa diğeri sessizce kabul edilmez → `malformed`/`mismatch`.
 *  4. Yalnız `topicRefs` varsa geçerliyse o anahtarlar (1-2).
 *  5. Yalnız `topicId` varsa geçerliyse tek anahtar.
 *  6. İkisi de yoksa müfredat: tek sınav → o sınav; iki sınav → `ambiguous`;
 *     hiç yok → `unknown`.
 *  7. Kimliğin/referansın sınavı canlı müfredatla çelişiyorsa `mismatch`.
 *
 * `topics` güncel (canlı) müfredattır; 6. kuralda bağlama, 7. kuralda sınav
 * tutarlılığı için okunur. Kimlik alanlarının müfredatta hâlâ var olması
 * ARANMAZ (arşivlenmiş konu da geçerli referanstır): 7. kural yalnız çiftin
 * canlı müfredatta TEK sınavda bulunduğu durumda devreye girer.
 */
export function resolveTopicKeys(row: LinkInput, topics: readonly TopicRow[]): LinkResult {
  const subject = typeof row.subject === "string" ? row.subject : "";
  const topic = typeof row.topic === "string" ? row.topic : "";
  const refsPresent = row.topicRefs != null;
  const idPresent = row.topicId != null;

  if (!subject || !topic) return { keys: [], source: "none", reason: "missing" };

  const refs = refsPresent ? parseRefs(row.topicRefs, subject, topic) : null;
  const id = idPresent ? parseId(row.topicId, subject, topic) : null;

  if (refs && id) {
    if (refs.ok && id.ok) {
      // Uyum: `topicId`'nin konusu seçilen referanslardan biri olmalı.
      if (!refs.value.includes(id.value)) return { keys: [], source: "none", reason: "mismatch" };
      // Sınav/müfredat tutarlılığı: yanlış sınavlı kimlik hayalet anahtar üretmez.
      if (refs.value.some((k) => examConflict(k, topics))) {
        return { keys: [], source: "none", reason: "mismatch" };
      }
      return { keys: [...refs.value], source: "topicRefs" };
    }
    // En az biri bozuk: hiçbiri kullanılmaz; bozukluk nedeni bildirilir.
    const broken = [refs, id].filter((r) => !r.ok) as Array<{ ok: false; reason: "malformed" | "mismatch" }>;
    const reason = broken.some((b) => b.reason === "malformed") ? "malformed" : "mismatch";
    return { keys: [], source: "none", reason };
  }

  if (refs) {
    if (!refs.ok) return { keys: [], source: "none", reason: refs.reason };
    if (refs.value.some((k) => examConflict(k, topics))) {
      return { keys: [], source: "none", reason: "mismatch" };
    }
    return { keys: [...refs.value], source: "topicRefs" };
  }

  if (id) {
    if (!id.ok) return { keys: [], source: "none", reason: id.reason };
    if (examConflict(id.value, topics)) return { keys: [], source: "none", reason: "mismatch" };
    return { keys: [id.value], source: "topicId" };
  }

  const exams = examsOf(topics, subject, topic);
  if (exams.length === 1) {
    return { keys: [`${exams[0]}|${subject}|${topic}` as TopicKey], source: "curriculum" };
  }
  return { keys: [], source: "none", reason: exams.length > 1 ? "ambiguous" : "unknown" };
}

/** Planlama kapısı sonucu: hangi anahtarlar "anlatıldı" sayılır, hangisi karantinada. */
export interface GateResult {
  /** Yeni konu anlatımını bastıracak anahtarlar. */
  keys: TopicKey[];
  /**
   * Karantina: ders/konu çifti iki sınavda da var ve kaydın sınav kimliği yok.
   * Otomatik seçim YAPILMAZ; iki sınav da geçici olarak tutulur (yalnız bu çift).
   * Kullanıcı TYT/AYT/Her ikisi seçince çözülür.
   */
  held: boolean;
  /** Kayıt çözüm gerektiriyorsa nedeni (karantina/bozuk/tanınmayan). */
  reason?: LinkReason;
}

/**
 * Konu anlatımı kaydını PLANLAMA açısından yorumlar.
 *
 * `resolveTopicKeys` veri kimliğini çözer; bu fonksiyon onu planlama kapısına
 * çevirir. Aradaki tek fark, kimliği kullanılamayan kayıtlarda müfredatın
 * güvenli bağlama sunmasıdır:
 *  - çift tek sınavda → o sınav (karar: KİMLİKSİZ eski kayıt güvenle bağlanır),
 *  - çift iki sınavda → iki anahtar da TUTULUR (karantina), atama yapılmaz,
 *  - çift yok → hiçbir anahtar (tahmin yok).
 *
 * Açık kimlik taşıyan ama çelişen (`mismatch`) kayıtlar bu bağlamaya GİRMEZ;
 * hiçbir anahtar üretmez, `unresolvedLectures` listesinde görünür.
 *
 * Veri DEĞİŞTİRİLMEZ; yalnız planlama yorumu üretilir.
 */
export function gateKeys(row: LinkInput, topics: readonly TopicRow[]): GateResult {
  const resolved = resolveTopicKeys(row, topics);
  if (resolved.keys.length > 0) return { keys: resolved.keys, held: false };

  // AÇIK KİMLİK ÇELİŞKİSİ: yapısal kimlik var ama müfredatla/satırla çelişiyorsa
  // müfredat bağlaması YAPILMAZ. Aksi hâlde "AYT|Matematik|Temel Kavramlar"
  // gibi yanlış sınav yazan bir kayıt sessizce TYT anlatımı sayılırdı.
  // Kimliksiz ve bozuk (legacy) kayıtlar aşağıdaki güvenli bağlamayı kullanır.
  if (resolved.reason === "mismatch") return { keys: [], held: false, reason: "mismatch" };

  const subject = typeof row.subject === "string" ? row.subject : "";
  const topic = typeof row.topic === "string" ? row.topic : "";
  if (!subject || !topic) return { keys: [], held: false, reason: "missing" };

  const exams = examsOf(topics, subject, topic);
  if (exams.length === 1) {
    return { keys: [`${exams[0]}|${subject}|${topic}` as TopicKey], held: false, reason: resolved.reason };
  }
  if (exams.length > 1) {
    return {
      keys: [`TYT|${subject}|${topic}` as TopicKey, `AYT|${subject}|${topic}` as TopicKey],
      held: true,
      reason: "ambiguous",
    };
  }
  return { keys: [], held: false, reason: resolved.reason ?? "unknown" };
}

/**
 * "Anlatıldı" anahtar kümesi — konu anlatımı geçmişinin TEK kaynağı.
 *
 * İki sinyal birleşir:
 *  - `topics[].status !== "Başlamadım"` (konu en az bir kez açıldı),
 *  - `daily` "Konu anlatımı" satırlarının çözülen sınav kimlikleri.
 *
 * Kimliksiz ortak çift karantinada olduğu için iki sınava da yazılır; bu, eski
 * kayıtlarda yanlış tarafa atama yapmamak içindir. Ustalık (soru sayısı/başarı)
 * burada ARANMAZ: kapı "ilk tur" ölçütüyle çalışır.
 */
export function lecturedKeys(
  topics: readonly TopicRow[],
  daily: readonly DailyRow[],
): Set<string> {
  const keys = new Set<string>();
  for (const t of topics) {
    if (t.status !== "Başlamadım") keys.add(`${t.exam}|${t.subject}|${t.topic}`);
  }
  for (const d of daily) {
    if (d.kind !== "Konu anlatımı") continue;
    for (const k of gateKeys(d, topics).keys) keys.add(k);
  }
  return keys;
}

/** Çözüm gerektiren konu anlatımı kaydı. */
export interface LectureIssue {
  row: DailyRow;
  gate: GateResult;
}

/**
 * Konu anlatımı kayıtlarından kimliği çözülemeyenleri döndürür (UI listesi).
 * Karantinadakiler (`held`) planlamayı etkiler; diğerleri yalnız gözden geçirme
 * uyarısıdır. Kayıt DEĞİŞTİRİLMEZ.
 */
export function unresolvedLectures(
  daily: readonly DailyRow[],
  topics: readonly TopicRow[],
): LectureIssue[] {
  const out: LectureIssue[] = [];
  for (const row of daily) {
    if (row.kind !== "Konu anlatımı") continue;
    const gate = gateKeys(row, topics);
    if (gate.held || gate.reason) out.push({ row, gate });
  }
  return out;
}
