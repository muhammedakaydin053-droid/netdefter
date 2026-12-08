/**
 * Filtre çubuğu ve boş sonuç durumu.
 *
 * Filtre mantığı burada YOK: tüm eleme `filterRows()` içinde yapılır. Bu dosya
 * yalnız kontrolleri çizer ve değişiklikleri yukarı bildirir. Filtre state'i
 * tek yerde (rota) tutulur; burada kopya state yoktur.
 */

import type { CurriculumPriority, ViewScope } from "@/lib/priority/schema";
import type { PriorityFilters } from "@/lib/priority/view-model";
import { CLASS_LABEL, CLASS_ORDER, SCOPE_LABEL } from "@/lib/priority/labels";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const SELECT_CLASS =
  "h-10 w-full rounded-[var(--radius-sm)] border border-border bg-surface px-3 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

const SCOPES: (ViewScope | "hepsi")[] = ["hepsi", "TYT", "AYT_ADAYI", "DISARIDA"];

function hasActiveFilters(filters: PriorityFilters): boolean {
  return (
    (filters.scope ?? "hepsi") !== "hepsi" ||
    (filters.subject ?? "hepsi") !== "hepsi" ||
    (filters.priority ?? "hepsi") !== "hepsi" ||
    (filters.marker ?? "hepsi") !== "hepsi" ||
    (filters.query ?? "").trim() !== ""
  );
}

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-muted">
        {label}
      </label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

export interface PriorityFiltersBarProps {
  filters: PriorityFilters;
  onChange: (patch: Partial<PriorityFilters>) => void;
  onClear: () => void;
  subjects: string[];
  shown: number;
  total: number;
}

export function PriorityFiltersBar({
  filters,
  onChange,
  onClear,
  subjects,
  shown,
  total,
}: PriorityFiltersBarProps) {
  const scope = filters.scope ?? "hepsi";
  const subject = filters.subject ?? "hepsi";
  const priority = filters.priority ?? "hepsi";
  const marker = filters.marker ?? "hepsi";
  const query = filters.query ?? "";
  const dirty = hasActiveFilters(filters);

  return (
    <section
      aria-labelledby="oncelik-filtre"
      className="rounded-[var(--radius-xl)] border border-border bg-surface px-3 py-3 sm:px-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="oncelik-filtre" className="text-sm font-semibold">
          Filtreler
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" aria-live="polite" className="text-xs text-muted tabular-nums">
            {dirty ? `${shown} / ${total} kayıt gösteriliyor` : `${total} kayıt`}
          </p>
          <button
            type="button"
            onClick={onClear}
            disabled={!dirty}
            className={cn(
              "rounded-[var(--radius-sm)] border border-border px-2.5 py-1 text-xs",
              dirty ? "text-primary hover:bg-bg" : "cursor-not-allowed text-subtle",
              "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
            )}
          >
            Filtreleri temizle
          </button>
        </div>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Kapsam" htmlFor="oncelik-kapsam">
          <select
            id="oncelik-kapsam"
            className={SELECT_CLASS}
            value={scope}
            onChange={(e) => onChange({ scope: e.target.value as ViewScope | "hepsi" })}
          >
            <option value="hepsi">Hepsi</option>
            {SCOPES.filter((value) => value !== "hepsi").map((value) => (
              <option key={value} value={value}>
                {SCOPE_LABEL[value as ViewScope]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Ders" htmlFor="oncelik-ders">
          <select
            id="oncelik-ders"
            className={SELECT_CLASS}
            value={subject}
            onChange={(e) => onChange({ subject: e.target.value })}
          >
            <option value="hepsi">Hepsi</option>
            {subjects.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Sınıf" htmlFor="oncelik-sinif">
          <select
            id="oncelik-sinif"
            className={SELECT_CLASS}
            value={priority}
            onChange={(e) => onChange({ priority: e.target.value as CurriculumPriority | "hepsi" })}
          >
            <option value="hepsi">Hepsi</option>
            {CLASS_ORDER.map((letter) => (
              <option key={letter} value={letter}>
                {CLASS_LABEL[letter]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Ara (ders, konu, kimlik)" htmlFor="oncelik-ara">
          <Input
            id="oncelik-ara"
            type="search"
            value={query}
            placeholder="örn. paragraf"
            onChange={(e) => onChange({ query: e.target.value })}
          />
        </Field>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <input
          id="oncelik-cstar"
          type="checkbox"
          checked={marker === "C*"}
          onChange={(e) => onChange({ marker: e.target.checked ? "C*" : "hepsi" })}
          className="size-4 rounded-[var(--radius-xs)] border border-border-strong accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        />
        <label htmlFor="oncelik-cstar" className="text-sm text-muted">
          Yalnız <span className="font-medium text-fg">C*</span> (kuraldan türetilen kayıtlar)
        </label>
      </div>
    </section>
  );
}

export function FilterEmptyState({ onClear, total }: { onClear: () => void; total: number }) {
  return (
    <div
      role="status"
      className="rounded-[var(--radius-xl)] border border-dashed border-border-strong bg-surface px-4 py-8 text-center"
    >
      <p className="text-sm font-semibold">Bu filtrelerle kayıt bulunamadı.</p>
      <p className="mt-1 text-sm text-muted">
        Filtreleri temizleyerek {total} kaydın tamamına dönebilirsin.
      </p>
      <button
        type="button"
        onClick={onClear}
        className="mt-3 rounded-[var(--radius-sm)] border border-border px-3 py-1.5 text-sm text-primary hover:bg-bg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        Filtreleri temizle
      </button>
    </div>
  );
}
