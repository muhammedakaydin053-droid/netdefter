/**
 * Video başlığı manifesti — salt okunur.
 *
 * 473 kaynak girdisinin tamamı `videos.json` içinde tutulur; hiçbiri düşmez.
 * Bir video birden fazla alt konuya bağlanabilir ama TEK kimliği vardır ve
 * sayımda bir kez yer alır. `umbrella` girdisi (Optik) gerçek video başlığı
 * değildir: kaynakta alt video adları verilmemiş, tek şemsiye başlık vardır.
 */
import manifest from "@/data/videos.json";

export type VideoType =
  | "direct"
  | "shared"
  | "partial"
  | "inside"
  | "unmatched"
  | "umbrella"
  | "topic";

export interface VideoEntry {
  id: string;
  /** Kaynaktaki başlık — yazım hataları dahil aynen korunur. */
  sourceTitle: string;
  exam: "TYT" | "AYT";
  subject: string;
  type: VideoType;
  /** Bağlı alt konu kimlikleri; eşleşmeyen girdide boş. */
  rowIds: string[];
  /** Yalnız `topic` türünde: ana konu kimliği (`sınav|ders|konu`). */
  topicKey?: string;
  note: string;
}

export const VIDEO_MANIFEST = manifest as {
  version: number;
  source: string;
  entries: VideoEntry[];
};

export const VIDEOS: readonly VideoEntry[] = VIDEO_MANIFEST.entries;

/** Bir alt konuya bağlı videolar (manifest sırasıyla). */
export function videosForRow(rowId: string): VideoEntry[] {
  return VIDEOS.filter((v) => v.rowIds.includes(rowId));
}

/** Ana konu düzeyindeki videolar (ör. Full Tekrar) — `topicKey` ile bağlı. */
export function videosForTopic(topicKey: string): VideoEntry[] {
  return VIDEOS.filter((v) => v.type === "topic" && v.topicKey === topicKey);
}

export interface ManifestStats {
  /** Kaynak girdisi toplamı (473). */
  total: number;
  /** Gerçek video başlığı (473 − umbrella). */
  realTitles: number;
  umbrella: number;
  byType: Record<VideoType, number>;
}

export function manifestStats(): ManifestStats {
  const byType: Record<VideoType, number> = {
    direct: 0,
    shared: 0,
    partial: 0,
    inside: 0,
    unmatched: 0,
    umbrella: 0,
    topic: 0,
  };
  for (const v of VIDEOS) byType[v.type] += 1;
  return {
    total: VIDEOS.length,
    realTitles: VIDEOS.length - byType.umbrella,
    umbrella: byType.umbrella,
    byType,
  };
}

/**
 * Manifest bütünlüğü: kimlik tekilliği, geçerli alt konu kimlikleri ve
 * eşleşmeyen girdilerin kimliksiz olması. Hata listesi boşsa manifest sağlamdır.
 */
export function validateVideoManifest(
  liveRowIds: Iterable<string>,
  liveTopicKeys: Iterable<string> = [],
): string[] {
  const errors: string[] = [];
  const live = new Set(liveRowIds);
  const topics = new Set(liveTopicKeys);
  const seen = new Set<string>();
  for (const v of VIDEOS) {
    if (seen.has(v.id)) errors.push(`${v.id}: kimlik tekrar ediyor`);
    seen.add(v.id);
    for (const id of v.rowIds) {
      if (!live.has(id)) errors.push(`${v.id}: ${id} müfredatta yok`);
    }
    if (v.type === "unmatched" && (v.rowIds.length > 0 || v.topicKey)) {
      errors.push(`${v.id}: eşleşmeyen girdi kimlik taşıyor`);
    }
    if (v.type === "topic") {
      if (v.rowIds.length > 0) errors.push(`${v.id}: topic girdisi alt konu kimliği taşıyamaz`);
      if (!v.topicKey) errors.push(`${v.id}: topic girdisi ana konu kimliği taşımıyor`);
      else if (topics.size > 0 && !topics.has(v.topicKey)) {
        errors.push(`${v.id}: ${v.topicKey} ana konusu müfredatta yok`);
      }
    }
    if (v.type !== "unmatched" && v.type !== "topic" && v.rowIds.length === 0) {
      errors.push(`${v.id}: ${v.type} girdi kimliksiz`);
    }
  }
  return errors;
}
