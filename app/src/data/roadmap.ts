import type { DailyRow, TopicRow, TytExam, AytExam } from "@/lib/types";
import { lecturedKeys } from "@/lib/topic-link";
import { tytNets, aytNets } from "@/lib/stats";
import { isCompleteExam, type ExamCountRow } from "@/lib/calc";
import { learningStage, explainStage, STAGE_LABEL, type LearningStage } from "@/lib/smart/progress";
import { GARANTI_ROWS, STREAK_ROWS } from "@/data/guaranteed";

/**
 * TYT sayısal çekirdek — bitince AYT küme/fonksiyon açılır.
 *
 * Liste kullanıcının verdiği sırayla birebir aynıdır ve `curriculum.json`
 * yazımıyla eşleşir (ör. "EBOB – EKOK", "Oran – Orantı"). Ad uyuşmazlığı
 * kapıyı sessizce hiç açmaz hâle getirir; `references.test.ts` bunu denetler.
 */
export const MAT_AYT_GATE = [
  "Temel Kavramlar",
  "Sayı Basamakları",
  "Bölme ve Bölünebilme",
  "EBOB – EKOK",
  "Rasyonel Sayılar",
  "Basit Eşitsizlikler",
  "Mutlak Değer",
  "Üslü Sayılar",
  "Köklü Sayılar",
  "Çarpanlara Ayırma",
  "Oran – Orantı",
  "Denklem Çözme",
];

export const FIZ_AYT_GATE = [
  "Fizik Bilimine Giriş",
  "Madde ve Özellikleri",
  "Hareket ve Kuvvet",
  "İş, Güç ve Enerji",
];

export const KIM_AYT_GATE = [
  "Kimya Bilimi",
  "Atom ve Periyodik Sistem",
  "Kimyasal Türler Arası Etkileşimler",
  "Kimyanın Temel Kanunları",
  "Mol ve Kimyasal Hesaplamalar",
];

/**
 * Biyoloji: TYT bitirmek tercih; hızlı geçişte bu konular sonraya bırakılabilir.
 * Kullanıcı şartı: ertelense bile SİLİNMEZ, yalnızca geriye atılır.
 */
export const BIO_SKIP_FOR_FAST = ["Kalıtım", "Canlıların Sınıflandırılması"];

/** Rehberlik servisi / koçluk derlemeleri — “her sene garanti” iddiası; kesin ÖSYM tablosu değil. */
export const GARANTI_TOPICS: { exam: "TYT" | "AYT"; subject: string; topic: string }[] = [
  ...GARANTI_ROWS.map((r) => ({ exam: r.exam, subject: r.subject, topic: r.topic })),
  ...STREAK_ROWS.map((r) => ({ exam: r.exam, subject: r.subject, topic: r.topic })),
].filter((row, i, all) => all.findIndex((x) => x.exam === row.exam && x.subject === row.subject && x.topic === row.topic) === i);

/** AYT garanti listesi: koçluk derlemelerinden gelen AYT ağırlıklı konular. */
export const GARANTI_AYT_TOPICS: { exam: "AYT"; subject: string; topic: string }[] = [
  { exam: "AYT", subject: "Matematik", topic: "Fonksiyonlar" },
  { exam: "AYT", subject: "Matematik", topic: "Trigonometri" },
  { exam: "AYT", subject: "Matematik", topic: "Logaritma" },
  { exam: "AYT", subject: "Matematik", topic: "Türev" },
  { exam: "AYT", subject: "Matematik", topic: "İntegral" },
  { exam: "AYT", subject: "Fizik", topic: "Modern Fizik" },
  { exam: "AYT", subject: "Fizik", topic: "Elektrik Alan" },
  { exam: "AYT", subject: "Fizik", topic: "Manyetik Alan" },
  { exam: "AYT", subject: "Kimya", topic: "Gazlar" },
  { exam: "AYT", subject: "Kimya", topic: "Sıvı Çözeltiler" },
  { exam: "AYT", subject: "Kimya", topic: "Kimya ve Elektrik" },
  { exam: "AYT", subject: "Kimya", topic: "Organik Bileşikler" },
  { exam: "AYT", subject: "Biyoloji", topic: "Endokrin Sistem" },
  { exam: "AYT", subject: "Biyoloji", topic: "Dolaşım ve Bağışıklık" },
  { exam: "AYT", subject: "Biyoloji", topic: "Bitki Biyolojisi" },
  { exam: "AYT", subject: "Biyoloji", topic: "Komünite Ekolojisi" },
];

export const AYT_KIMYA_BIO_NOTE = {
  title: "AYT Kimya / Biyoloji önceliği",
  body: "Kimya ve Biyoloji için konu-yıl dağılımı artık dağılım tablosuna eklendi (2019–2025). Öncelik yine koçluk derlemelerinden (garanti net listeleri) gelir.",
};

export const SUBJECT_ORDER: { exam: "TYT" | "AYT"; subject: string }[] = [
  { exam: "TYT", subject: "Türkçe" },
  { exam: "TYT", subject: "Matematik" },
  { exam: "TYT", subject: "Geometri" },
  { exam: "TYT", subject: "Fizik" },
  { exam: "TYT", subject: "Kimya" },
  { exam: "TYT", subject: "Biyoloji" },
  { exam: "TYT", subject: "Tarih" },
  { exam: "TYT", subject: "Coğrafya" },
  { exam: "TYT", subject: "Felsefe" },
  { exam: "TYT", subject: "Din Kültürü" },
  { exam: "AYT", subject: "Matematik" },
  { exam: "AYT", subject: "Geometri" },
  { exam: "AYT", subject: "Fizik" },
  { exam: "AYT", subject: "Kimya" },
  { exam: "AYT", subject: "Biyoloji" },
];

/**
 * Bir konu ANLATILDI mı? — AYT ön koşul kapısının ölçütü.
 *
 * Faz 5B kararı: kapı ustalık değil "ilk tur" ister; pratik gecikmesi AYT'yi
 * kilitlememeli. Ölçüt:
 *  - konunun HER alt satırı en az bir kez açılmış (`status !== "Başlamadım"`), VEYA
 *  - gerçek bir konu anlatımı kaydı var (`daily`, sınav kimliği çözülmüş).
 *
 * `lectured` verilirse (gün içinde bir kez hesaplanan küme) yalnız ona bakılır;
 * bu, gün başına O(konu × günlük) taramayı önler.
 */
export function topicLectured(
  topics: TopicRow[],
  exam: "TYT" | "AYT",
  subject: string,
  name: string,
  lectured?: Set<string>,
): boolean {
  if (lectured) return lectured.has(`${exam}|${subject}|${name}`);
  const rows = topics.filter((t) => t.exam === exam && t.subject === subject && t.topic === name);
  if (!rows.length) return false;
  return rows.every((t) => t.status !== "Başlamadım");
}

/** Kapı ilerlemesi: "anlatıldı" sayılan konu / toplam kapı konusu. */
function gateReady(topics: TopicRow[], subject: string, names: string[], lectured?: Set<string>) {
  const done = names.filter((name) => topicLectured(topics, "TYT", subject, name, lectured)).length;
  return { done, total: names.length, ready: done >= names.length };
}

export interface GateBlockerSubtopic {
  /** Alt konunun adı. */
  name: string;
  /** Bu alt konunun öğrenme aşaması. */
  stage: LearningStage;
  /** Aşamanın okunabilir etiketi. */
  stageLabel: string;
  /** Bu alt konunun neden öğrenildi sayılmadığı. */
  reason: string;
  /** Soru verisi: doğru / toplam. */
  correct: number;
  total: number;
}

export interface GateBlocker {
  /** Kapıyı kapatan konunun adı. */
  topic: string;
  /** Konunun temsili öğrenme aşaması (ilk eksik alt konu). */
  stage: LearningStage;
  /** Aşamanın okunabilir etiketi. */
  stageLabel: string;
  /** Neden öğrenildi sayılmadığının kısa açıklaması. */
  reason: string;
  /** Soru verisi: doğru / toplam. */
  correct: number;
  total: number;
  /** Konuyu kapatan TÜM eksik alt konular, her biri kendi durumuyla. */
  subtopics: GateBlockerSubtopic[];
}

/**
 * Bir kapıyı kapatan konuları ve nedenlerini döndürür.
 *
 * `aytUnlocks` yalnızca `5/12` gibi bir sayı verir; kullanıcı hangi konunun
 * kapıyı kapattığını göremez. Bu fonksiyon mevcut hesaplamayı DEĞİŞTİRMEZ,
 * yalnızca aynı `topicDone` koşulunu kullanarak eksikleri listeler.
 *
 * Konu başına tek kayıt döner (`blockers.length` = eksik konu sayısı), ancak
 * bir konunun birden fazla alt konusu eksikse `subtopics` içinde HEPSİ
 * listelenir; yalnızca ilkiyle sınırlanmaz.
 */
export function gateBlockers(
  topics: TopicRow[],
  subject: string,
  names: string[],
  lectured?: Set<string>,
): GateBlocker[] {
  const blockers: GateBlocker[] = [];
  for (const name of names) {
    const rows = topics.filter((t) => t.exam === "TYT" && t.subject === subject && t.topic === name);
    if (!rows.length) {
      blockers.push({
        topic: name,
        stage: "gorulmedi",
        stageLabel: "Müfredatta yok",
        reason: "Bu konu müfredat listesinde bulunamadı.",
        correct: 0,
        total: 0,
        subtopics: [],
      });
      continue;
    }
    // Faz 5B: kapı "anlatıldı" ölçütüyle çalışır. Anlatılmamış alt konuların
    // TAMAMI raporlanır; ustalık (soru sayısı/başarı) artık engel değildir.
    if (topicLectured(topics, "TYT", subject, name, lectured)) continue;
    const notLectured = rows.filter((t) => t.status === "Başlamadım");
    const missing = notLectured.length ? notLectured : rows;
    const subtopics: GateBlockerSubtopic[] = missing.map((t) => {
      const stage = learningStage(t);
      const ex = explainStage(t);
      return {
        name: t.subtopic,
        stage,
        stageLabel: STAGE_LABEL[stage],
        reason: ex.summary,
        correct: ex.correct,
        total: ex.total,
      };
    });
    const first = subtopics[0];
    blockers.push({
      topic: name,
      stage: first.stage,
      stageLabel: first.stageLabel,
      reason: first.reason,
      correct: first.correct,
      total: first.total,
      subtopics,
    });
  }
  return blockers;
}

/** Kapı tanımları: arayüzde kapatan konuları listelemek için tek kaynak. */
export const GATE_DEFS: { key: "mat" | "fiz" | "kim"; subject: string; names: string[]; label: string }[] = [
  { key: "mat", subject: "Matematik", names: MAT_AYT_GATE, label: "AYT Mat / Geo" },
  { key: "fiz", subject: "Fizik", names: FIZ_AYT_GATE, label: "AYT Fizik" },
  { key: "kim", subject: "Kimya", names: KIM_AYT_GATE, label: "AYT Kimya" },
];

export function aytUnlocks(topics: TopicRow[], opts?: { daily?: readonly DailyRow[] }) {
  const lectured = opts?.daily ? lecturedKeys(topics, opts.daily) : undefined;
  const mat = gateReady(topics, "Matematik", MAT_AYT_GATE, lectured);
  const fiz = gateReady(topics, "Fizik", FIZ_AYT_GATE, lectured);
  const kim = gateReady(topics, "Kimya", KIM_AYT_GATE, lectured);
  const bioRows = topics.filter((t) => t.exam === "TYT" && t.subject === "Biyoloji");
  const bioCore = bioRows.filter((t) => !BIO_SKIP_FOR_FAST.includes(t.topic));
  // Biyolojide "bitti" demek için de öğrenme aşaması şart (soru çözümü olmadan olmaz).
  const mastered = (t: TopicRow) => learningStage(t) === "ogrenildi";
  const bioAllDone = bioRows.length > 0 && bioRows.every(mastered);
  const bioFast =
    bioCore.length > 0 &&
    [...new Set(bioCore.map((t) => t.topic))].every((name) =>
      topicLectured(topics, "TYT", "Biyoloji", name, lectured),
    );
  return {
    mat,
    fiz,
    kim,
    bio: { ready: bioAllDone || bioFast, allDone: bioAllDone, fast: bioFast && !bioAllDone },
  };
}

/**
 * Bir sınavın en son TAM ve GEÇERLİ denemesini seçer.
 *
 * Boş, kısmi ve geçersiz kayıtlar atlanır → önceki tam geçerli kayda dönülür;
 * hiç yoksa `undefined`. Sıralama `date`, eşitlikte `id` sözlük sırasına göre
 * yapıldığı için seçim deterministiktir. Kayıtlar SİLİNMEZ, yalnız seçilmezler.
 */
function pickLastComplete<T extends ExamCountRow & { date: string; id: string }>(
  rows: T[],
  exam: "TYT" | "AYT",
): T | undefined {
  return [...rows]
    .filter((e) => e.date && isCompleteExam(exam, e))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id))
    .at(-1);
}

export function lastExamNet(tytExams: TytExam[], aytExams: AytExam[]) {
  const tyt = pickLastComplete(tytExams, "TYT");
  const ayt = pickLastComplete(aytExams, "AYT");
  return {
    tyt: tyt ? tytNets(tyt).total : null,
    ayt: ayt ? aytNets(ayt).total : null,
    tytDate: tyt?.date ?? "",
    aytDate: ayt?.date ?? "",
  };
}

/**
 * TYT deneme: çekirdek matematiğin ~%40’ı bitince veya ilk deneme girilmişse.
 *
 * `daily` verilirse "anlatıldı" ölçütü günlük konu anlatımı kayıtlarını da
 * kapsar (planlama kapısıyla aynı kaynak). Verilmezse davranış eskisi gibi
 * yalnız `TopicRow.status` üzerinden hesaplanır.
 */
export function tytMockReady(topics: TopicRow[], tytExams: TytExam[], daily?: readonly DailyRow[]) {
  const lectured = daily ? lecturedKeys(topics, daily) : undefined;
  const mat = gateReady(topics, "Matematik", MAT_AYT_GATE, lectured);
  if (tytExams.some((e) => e.date && (e.turD != null || e.matD != null))) return true;
  return mat.done / mat.total >= 0.4;
}

/** Bir dersteki öğrenilmiş konu oranı (0–1). Dairesel import olmaması için yerel. */
function subjectCoverageOf(topics: TopicRow[], exam: string, subject: string): number {
  const rows = topics.filter((t) => t.exam === exam && t.subject === subject);
  if (!rows.length) return 0;
  const byTopic = new Map<string, TopicRow[]>();
  for (const r of rows) {
    const list = byTopic.get(r.topic) ?? [];
    list.push(r);
    byTopic.set(r.topic, list);
  }
  let mastered = 0;
  for (const list of byTopic.values()) {
    if (list.every((r) => learningStage(r) === "ogrenildi")) mastered += 1;
  }
  return mastered / byTopic.size;
}

/** AYT deneme kararının gerekçeli çıktısı (bkz. `aytMockStatus`). */
export interface AytMockStatus {
  /** Tam AYT denemesi bugün yerleştirilebilir mi? */
  ready: boolean;
  /** AYT derslerinin ortalama konu kapsamı (0–1). */
  coverage: number;
  /** Açık AYT kapısı sayısı (Mat/Fiz/Kim/Bio). */
  openGates: number;
  /** Son TAM TYT denemesinin neti; kayıt yoksa `null`. */
  net: number | null;
  /** Hazır değilse gerçek engel; hazırsa `null`. */
  reason: "coverage" | "net" | null;
}

/**
 * AYT deneme hazırlığı: AYT konu kapsamı ve kapılar — kararın tek kaynağı.
 *
 * Eski koşul "son TYT net ≥ 70" idi. Veri bulunmaması (hiç sonuç girilmemesi)
 * başarısızlık gibi yorumlanıyor ve AYT denemeleri hiç açılmıyordu. Artık kapı
 * AYT'nin kendi ilerlemesidir:
 *
 *  - AYT derslerinin ortalama konu kapsamı yeterli (≥ %25) VEYA en az iki AYT
 *    kapısı (Mat/Fiz/Kim/Bio) açık.
 *  - TYT neti girilmişse ve düşükse (< 70) tam AYT denemesi ERTELENİR ama
 *    TAMAMEN kapatılmaz; kapsam yeterliyse yine de açılır (veri yokluğu ile
 *    düşük başarı ayrı durumlardır; düşük net yalnızca geciktirir).
 *  - AYT kapsamı yetersizse erken dönemde zorla deneme yerleştirilmez.
 *
 * `daily` verilirse kapılar planlama kapısıyla AYNI kaynaktan (`lecturedKeys`,
 * yani `TopicRow.status` + günlük "Konu anlatımı" kayıtları) hesaplanır; motor
 * (`engine.ts`) bu parametreyi geçtiği için ekran ile plan çelişmez. `daily`
 * verilmezse eski davranış (yalnız `status`) korunur.
 */
export function aytMockStatus(
  topics: TopicRow[],
  tytExams: TytExam[],
  aytExams: AytExam[],
  daily?: readonly DailyRow[],
): AytMockStatus {
  const u = aytUnlocks(topics, daily ? { daily } : undefined);
  const openGates = [u.mat.ready, u.fiz.ready, u.kim.ready, u.bio.ready].filter(Boolean).length;
  const aytSubjects = [...new Set(topics.filter((t) => t.exam === "AYT").map((t) => t.subject))];
  const coverage = aytSubjects.length
    ? aytSubjects.reduce((acc, s) => acc + subjectCoverageOf(topics, "AYT", s), 0) /
      aytSubjects.length
    : 0;
  const net = lastExamNet(tytExams, aytExams).tyt;
  const base = { coverage, openGates, net };
  // Faz 5B: kapılar "anlatıldı" ölçütüyle daha erken açılır. AYT tam denemesi
  // yine de bir taban kapsam ister; aksi hâlde AYT henüz %3 işlenmişken tam
  // deneme yerleşip TYT önceliğini bozuyordu.
  const coverageReady = coverage >= 0.25 || (openGates >= 2 && coverage >= 0.15);
  if (!coverageReady) return { ...base, ready: false, reason: "coverage" };
  // Düşük TYT neti (veri VARSA ve < 70) tam AYT denemesini geciktirir; veri
  // yokluğu engel değildir.
  if (net != null && net < 70 && coverage < 0.5) return { ...base, ready: false, reason: "net" };
  return { ...base, ready: true, reason: null };
}

/** Kararın boolean hâli — formül tek yerde kalsın diye `aytMockStatus`e delege eder. */
export function aytMockReady(
  topics: TopicRow[],
  tytExams: TytExam[],
  aytExams: AytExam[],
  daily?: readonly DailyRow[],
) {
  return aytMockStatus(topics, tytExams, aytExams, daily).ready;
}

export function isGaranti(exam: string, subject: string, topic: string) {
  return (
    GARANTI_TOPICS.some((g) => g.exam === exam && g.subject === subject && g.topic === topic) ||
    GARANTI_AYT_TOPICS.some((g) => g.subject === subject && g.topic === topic)
  );
}

export const ROADMAP_PHASES = [
  {
    id: "tyt-core",
    title: "TYT çekirdek (4–8 hafta)",
    body: "Türkçe paragraf her gün. Matematikte 12 temel konu + problem. Fen kapı konularını paralel bitir. Sosyal’i ince dilimler halinde.",
  },
  {
    id: "ayt-open",
    title: "AYT erken açılış",
    body: "Mat kapısı bitince küme–fonksiyon. Fizik 4 konu, kimya 5 konu bitince AYT’ye geç. Biyoloji TYT’yi bitirmek daha sağlıklı; acelede kalıtım/sınıflandırma bekleyebilir.",
  },
  {
    id: "mocks",
    title: "Denemeler",
    body: "TYT deneme: çekirdek matematiğin ~%40’ı veya ilk deneme kaydı. AYT deneme: AYT konu kapsamı yeterli olunca (düşük TYT neti yalnızca geciktirir). Cumartesi deneme; pazar hafif (tekrar + paragraf, yeni konu yok).",
  },
  {
    id: "sustain",
    title: "Sürdürülebilir tempo",
    body: "Bitmiş konu silinmez. Paragraf ve problem hiç durmaz. Pazar diğer günlerden kısa tutulur.",
  },
];
