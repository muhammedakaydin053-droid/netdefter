/**
 * `/oncelik` — TYT öncelik ekranı.
 *
 * Tek veri yolu: `PRIORITY_DATASET` → `validatePriorityData` → `buildRows` /
 * `summarize` / `filterRows`. Ham JSON ve `validate.ts` doğrudan import edilmez;
 * doğrulanmamış veri render edilmez (`data === null` iken liste yok).
 *
 * Filtre state'i tek yerde tutulur; tablo ve mobil kartlar aynı `filtered`
 * dizisini alır. Genel özet her zaman tüm veri kümesini temsil eder.
 */

import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { DataStatePanel } from "@/components/oncelik/data-state-panel";
import { FilterEmptyState, PriorityFiltersBar } from "@/components/oncelik/filters";
import { PrioritySummaryPanel } from "@/components/oncelik/priority-summary";
import { RecordTable } from "@/components/oncelik/record-table";
import { PRIORITY_DATASET } from "@/lib/priority/dataset";
import { validatePriorityData } from "@/lib/priority/entry";
import {
  buildRows,
  filterRows,
  summarize,
  type PriorityFilters,
} from "@/lib/priority/view-model";

export const Route = createFileRoute("/oncelik")({ component: OncelikPage });

const EMPTY_FILTERS: PriorityFilters = {};

function OncelikPage() {
  const result = useMemo(() => validatePriorityData(PRIORITY_DATASET), []);
  const [filters, setFilters] = useState<PriorityFilters>(EMPTY_FILTERS);

  const view = useMemo(() => {
    if (result.status !== "OK" || result.data === null) return null;
    return {
      rows: buildRows(result.data.records, result.data.links),
      summary: summarize(result.data.records, result.data.links),
    };
  }, [result]);

  const subjects = useMemo(() => {
    if (view === null) return [];
    return [...new Set(view.rows.map((row) => row.record.subject))];
  }, [view]);

  const filtered = useMemo(
    () => (view === null ? [] : filterRows(view.rows, filters)),
    [view, filters],
  );

  const patchFilters = (patch: Partial<PriorityFilters>) =>
    setFilters((current) => ({ ...current, ...patch }));
  const clearFilters = () => setFilters(EMPTY_FILTERS);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="mt-1 text-3xl font-semibold">Öncelik</h1>
        <p className="mt-2 text-sm text-muted">
          TYT öncelik kayıtları. Sınıf yalnız çalışma önceliğidir; başarı göstergesi değildir.
        </p>
      </div>

      {view === null ? (
        <DataStatePanel
          status={result.status === "NO_DATA" ? "NO_DATA" : "INVALID_DATA"}
          errors={result.errors}
        />
      ) : (
        <>
          <PrioritySummaryPanel summary={view.summary} />

          <PriorityFiltersBar
            filters={filters}
            onChange={patchFilters}
            onClear={clearFilters}
            subjects={subjects}
            shown={filtered.length}
            total={view.rows.length}
          />

          {filtered.length === 0 ? (
            <FilterEmptyState onClear={clearFilters} total={view.rows.length} />
          ) : (
            <RecordTable rows={filtered} />
          )}
        </>
      )}
    </div>
  );
}
