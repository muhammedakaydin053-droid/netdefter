/**
 * Konu anlatımı kaydını TYT / AYT / Her ikisi olarak bağlayan seçim penceresi.
 *
 * SAF sunum bileşenidir: store'a yazmaz, yalnız seçimi `onConfirm` ile bildirir.
 * Seçenekler CANLI müfredattan (`topics`) üretilir; "Her ikisi" yalnız iki
 * sınavda da bulunan çiftler için sunulur. Ortak konularda otomatik seçim
 * yapılmaz — kullanıcı açıkça seçer.
 */
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Exam, TopicRow } from "@/lib/types";

export interface LectureLinkChoice {
  subject: string;
  topic: string;
  refs: string[];
}

type Mode = Exam | "both";

interface Props {
  open: boolean;
  topics: TopicRow[];
  initial?: { subject?: string; topic?: string };
  onCancel: () => void;
  onConfirm: (choice: LectureLinkChoice) => void;
}

const cell =
  "h-9 w-full rounded-[var(--radius-xs)] border border-border bg-surface px-2 text-sm";

function pairsOf(topics: TopicRow[]) {
  const map = new Map<string, Set<Exam>>();
  for (const t of topics) {
    if (!t.subject || !t.topic) continue;
    const key = `${t.subject}|${t.topic}`;
    const set = map.get(key) ?? new Set<Exam>();
    set.add(t.exam);
    map.set(key, set);
  }
  return map;
}

export function LectureLinkDialog({ open, topics, initial, onCancel, onConfirm }: Props) {
  const pairs = useMemo(() => pairsOf(topics), [topics]);
  const [mode, setMode] = useState<Mode>("TYT");
  const [subject, setSubject] = useState("");
  const [topic, setTopic] = useState("");

  const subjectsFor = useMemo(() => {
    const out = new Set<string>();
    for (const [key, exams] of pairs) {
      const [s] = key.split("|");
      if (mode === "both" ? exams.size === 2 : exams.has(mode)) out.add(s);
    }
    return [...out].sort((a, b) => a.localeCompare(b, "tr"));
  }, [pairs, mode]);

  const topicsFor = useMemo(() => {
    const out: string[] = [];
    for (const [key, exams] of pairs) {
      const [s, t] = key.split("|");
      if (s !== subject) continue;
      if (mode === "both" ? exams.size === 2 : exams.has(mode)) out.push(t);
    }
    return out.sort((a, b) => a.localeCompare(b, "tr"));
  }, [pairs, mode, subject]);

  // Pencere her açıldığında satırın mevcut ders/konusundan başla; yoksa ilk
  // geçerli seçenek. Seçenek yoksa boş kalır (onay devre dışı).
  useEffect(() => {
    if (!open) return;
    const preferredSubject =
      initial?.subject && subjectsFor.includes(initial.subject) ? initial.subject : subjectsFor[0] ?? "";
    setSubject(preferredSubject);
    const list = [...pairs.entries()]
      .filter(([key, exams]) => {
        const [s] = key.split("|");
        if (s !== preferredSubject) return false;
        return mode === "both" ? exams.size === 2 : exams.has(mode);
      })
      .map(([key]) => key.split("|")[1])
      .sort((a, b) => a.localeCompare(b, "tr"));
    setTopic(initial?.topic && list.includes(initial.topic) ? initial.topic : list[0] ?? "");
    // `mode` bilinçli olarak dışarıda: mod değişimi ayrı efektle ele alınır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.subject, initial?.topic]);

  useEffect(() => {
    if (!open) return;
    if (!subjectsFor.includes(subject)) {
      const next = subjectsFor[0] ?? "";
      setSubject(next);
      const first = [...pairs.entries()]
        .filter(([key, exams]) => {
          const [s] = key.split("|");
          if (s !== next) return false;
          return mode === "both" ? exams.size === 2 : exams.has(mode);
        })
        .map(([key]) => key.split("|")[1])
        .sort((a, b) => a.localeCompare(b, "tr"))[0] ?? "";
      setTopic(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (!open) return null;

  const ready = !!subject && !!topic && topicsFor.includes(topic);
  const refs = ready
    ? mode === "both"
      ? [`TYT|${subject}|${topic}`, `AYT|${subject}|${topic}`]
      : [`${mode}|${subject}|${topic}`]
    : [];

  const modes: { id: Mode; label: string }[] = [
    { id: "TYT", label: "TYT" },
    { id: "AYT", label: "AYT" },
    { id: "both", label: "Her ikisi" },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lecture-link-title"
      className="nd-overlay-enter fixed inset-0 z-50 grid place-items-center bg-[color-mix(in_oklab,var(--color-fg)_35%,transparent)] p-4"
    >
      <div className="nd-modal-enter w-full max-w-md rounded-[var(--radius-xl)] border border-border bg-surface p-5 shadow-[var(--shadow-soft)]">
        <h2 id="lecture-link-title" className="font-display text-xl font-semibold">
          Konu anlatımını bağla
        </h2>
        <p className="mt-2 text-sm text-muted">
          Bu kayıt hangi sınavın konusuna ait? Seçim yalnız bu kaydı etkiler.
        </p>

        <div className="mt-4 flex gap-1 rounded-[var(--radius-sm)] border border-border p-1">
          {modes.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              aria-pressed={mode === m.id}
              className={
                "h-8 flex-1 rounded-[var(--radius-xs)] text-xs font-medium " +
                (mode === m.id ? "bg-ink text-primary-fg" : "text-muted hover:text-fg")
              }
            >
              {m.label}
            </button>
          ))}
        </div>

        <label className="mt-4 block text-xs text-muted">Ders</label>
        <select className={cell} value={subject} onChange={(e) => { setSubject(e.target.value); setTopic(""); }}>
          {subjectsFor.length === 0 && <option value="">— seçenek yok</option>}
          {subjectsFor.map((s) => <option key={s}>{s}</option>)}
        </select>

        <label className="mt-3 block text-xs text-muted">Konu</label>
        <select className={cell} value={topic} onChange={(e) => setTopic(e.target.value)}>
          {topicsFor.length === 0 && <option value="">— seçenek yok</option>}
          {topicsFor.map((t) => <option key={t}>{t}</option>)}
        </select>

        {mode === "both" && (
          <p className="mt-3 text-xs text-muted">
            Yalnız iki sınavda da bulunan konular listelenir. "Her ikisi" bilinçli seçimdir.
          </p>
        )}
        {!ready && (
          <p className="mt-3 text-xs text-amber-700">
            Bu sınav/ders için uygun konu bulunamadı; farklı bir seçim yapın.
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>Vazgeç</Button>
          <Button disabled={!ready} onClick={() => onConfirm({ subject, topic, refs })}>
            Bağla
          </Button>
        </div>
      </div>
    </div>
  );
}
