/**
 * Görünen konu adı katmanı.
 *
 * Kanonik `topic` ve ID DEĞİŞMEZ. Yalnız gösterimde farklı ad kullanılır.
 * Bu etiket ID üretiminde, eşleştirmede veya kayıt karşılaştırmasında kullanılmaz.
 */
export type TopicRef = { exam?: string; subject: string; topic: string };

const LABELS: Record<string, string> = {
  "AYT|Biyoloji|Komünite Ekolojisi": "Komünite ve Popülasyon Ekolojisi",
};

const SUBJECT_LABELS: Record<string, string> = {
  "*|Biyoloji|Komünite Ekolojisi": "Komünite ve Popülasyon Ekolojisi",
};

export function topicLabel(ref: TopicRef): string {
  const exact = ref.exam ? LABELS[`${ref.exam}|${ref.subject}|${ref.topic}`] : undefined;
  return exact ?? SUBJECT_LABELS[`*|${ref.subject}|${ref.topic}`] ?? ref.topic;
}
