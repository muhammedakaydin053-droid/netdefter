/**
 * Öncelik katmanı okunamadığında gösterilen durum paneli.
 *
 * `NO_DATA` (katman boş) ve `INVALID_DATA` (doğrulama başarısız) ayrı ayrı
 * anlatılır. Teknik ayrıntı kapalı bir `<details>` içinde ve en fazla üç satır
 * olarak gösterilir; kullanıcıya ham hata listesi dökülmez.
 *
 * Not: `ValidationIssue` tipi burada import EDİLMEZ (`@/lib/priority/validate`
 * P1 sınırında yasak). Yapısal olarak uyumlu yerel tip kullanılır.
 */

import { cn } from "@/lib/utils";

export interface DataIssue {
  path: string;
  message: string;
}

export type DataStateStatus = "NO_DATA" | "INVALID_DATA";

export interface DataStatePanelProps {
  status: DataStateStatus;
  errors?: DataIssue[];
}

const MAX_VISIBLE_ISSUES = 3;

const COPY: Record<DataStateStatus, { title: string; body: string }> = {
  NO_DATA: {
    title: "Öncelik verisi yok",
    body:
      "Kaynak katmanda hiç kayıt bulunamadı. Bu bir hata değildir; veri eklendiğinde " +
      "liste burada görünecek.",
  },
  INVALID_DATA: {
    title: "Öncelik verisi doğrulanamadı",
    body:
      "Kaynak dosya beklenen biçimde değil. Veri düzeltilene kadar hiçbir kayıt " +
      "gösterilmez ve yorumlanmaz.",
  },
};

export function DataStatePanel({ status, errors = [] }: DataStatePanelProps) {
  const copy = COPY[status];
  const invalid = status === "INVALID_DATA";
  const headingId = `data-state-${status}`;
  const visible = errors.slice(0, MAX_VISIBLE_ISSUES);
  const hidden = errors.length - visible.length;

  return (
    <section
      role={invalid ? "alert" : "status"}
      aria-labelledby={headingId}
      className="overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface"
    >
      <div
        className={cn(
          "px-4 py-2.5 font-display",
          invalid ? "bg-bad-bg text-bad" : "bg-idle-bg text-idle",
        )}
      >
        <h2 id={headingId} className="text-lg font-semibold">
          {copy.title}
        </h2>
      </div>

      <div className="space-y-3 px-4 py-4">
        <p className="text-sm text-muted">{copy.body}</p>

        {invalid && errors.length > 0 ? (
          <details className="rounded-[var(--radius-sm)] border border-border bg-bg px-3 py-2">
            <summary className="cursor-pointer text-sm font-medium text-fg">
              Teknik ayrıntı ({errors.length} hata)
            </summary>
            <ul className="mt-2 space-y-1 text-xs text-muted">
              {visible.map((issue, index) => (
                <li key={`${issue.path}-${index}`}>
                  <span className="font-mono text-subtle">{issue.path}</span>: {issue.message}
                </li>
              ))}
            </ul>
            {hidden > 0 ? (
              <p className="mt-2 text-xs text-subtle">… ve {hidden} hata daha.</p>
            ) : null}
          </details>
        ) : null}
      </div>
    </section>
  );
}
