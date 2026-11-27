/**
 * Erişilebilir alan etiketleri (yalnız `aria-label` metni).
 *
 * Tablolarda görsel sütun başlıkları varken alanların kendisi etiketsizdi; aynı
 * ad birden çok satırda tekrarlandığında ekran okuyucu hangi satırda olunduğunu
 * anlayamıyordu. Bu modül yalnız metin üretir: görsel tablo metinleri, sütunlar
 * ve düzen değişmez.
 *
 * Benzersizlik kaynağı:
 *  - Konular satırları `exam|subject|topic|subtopic` ile tekil (283/283).
 *  - Deneme satırları sınav + görünen sıra ile tekil (TYT/AYT tabloları ayrı).
 */
import type { TopicCountField } from "./calc.ts";


const COUNT_KIND: Record<TopicCountField, string> = {
  total: "soru sayısı",
  correct: "doğru sayısı",
  wrong: "yanlış sayısı",
};

/** Konular tablosundaki sayaç alanı etiketi. */
export function topicCountLabel(
  topic: { exam: string; subject: string; topic: string; subtopic?: string },
  field: TopicCountField,
): string {
  const name = `${topic.subject} ${topic.topic}`;
  const withSubtopic = topic.subtopic ? `${name} – ${topic.subtopic}` : name;
  return `${topic.exam} · ${withSubtopic} ${COUNT_KIND[field]}`;
}

/** Deneme tablosundaki sayısal alan etiketi (sınav + satır + tarih + alan). */
export function examFieldLabel(
  exam: "TYT" | "AYT",
  index: number,
  row: { date?: string; name?: string },
  field: string,
): string {
  const date = row.date ? ` (${row.date})` : "";
  const name = row.name ? ` – ${row.name}` : "";
  return `${exam} ${index + 1}. deneme${date}${name} · ${field}`;
}
