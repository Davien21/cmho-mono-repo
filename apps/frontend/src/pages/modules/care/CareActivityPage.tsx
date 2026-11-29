import { useState } from "react";
import { History, Search } from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState } from "@/components/care/display";
import { SelectField } from "@/components/care/fields";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  ListSkeleton,
  LoadError,
  Pager,
  PatientLink,
} from "@/features/care/manage/shared";
import { useDebounce } from "@/hooks/use-debounce";
import {
  useGetCareActivityQuery,
  useGetPatientNamesQuery,
  useGetStaffQuery,
} from "@/store/care-slice";
import { formatDateTime, fullName, toDayString } from "@/lib/care";
import { ICareActivity } from "@/types/care";

const PAGE_SIZE = 30;
const ANY = "any";

type Action = "view" | "create" | "update" | "sign_in";

const ACTIONS: Array<{
  value: Action;
  label: string;
  variant: "primary" | "success" | "info";
}> = [
  { value: "view", label: "Viewed", variant: "primary" },
  { value: "create", label: "Added", variant: "success" },
  { value: "update", label: "Changed", variant: "info" },
  { value: "sign_in", label: "Signed in", variant: "primary" },
];

const actionOf = (entry: ICareActivity) =>
  ACTIONS.find(
    (action) =>
      action.value === entry.metadata.action
  );

const EMPTY_FILTERS = {
  staff: ANY,
  patient: ANY,
  action: ANY as Action | typeof ANY,
  from: "",
  to: "",
  search: "",
};

const chosen = <T extends string>(value: T | typeof ANY) =>
  value === ANY ? undefined : value;

export default function CareActivityPage() {
  return (
    <CarePage managerOnly>
      <ActivityLog />
    </CarePage>
  );
}

function ActivityLog() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const search = useDebounce(filters.search.trim(), 300);

  const { data: staffData } = useGetStaffQuery();
  const { data: patientData } = useGetPatientNamesQuery();

  const { currentData, isFetching, refetch } = useGetCareActivityQuery({
    staff: chosen(filters.staff),
    patient: chosen(filters.patient),
    action: chosen(filters.action),
    from: filters.from ? new Date(`${filters.from}T00:00:00`).toISOString() : undefined,
    to: filters.to ? new Date(`${filters.to}T23:59:59.999`).toISOString() : undefined,
    search: search || undefined,
    page,
    limit: PAGE_SIZE,
  });
  const result = currentData?.data;
  const entries = result?.data ?? [];

  const update = (change: Partial<typeof EMPTY_FILTERS>) => {
    setFilters((current) => ({ ...current, ...change }));
    setPage(1);
  };

  const isFiltered = Object.entries(EMPTY_FILTERS).some(
    ([key, value]) => filters[key as keyof typeof EMPTY_FILTERS] !== value
  );
  const today = toDayString();

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 sm:text-base">
        Who viewed, added or changed a record, and when.
      </p>

      <div className="space-y-3 rounded-lg border bg-white p-4 shadow-sm">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <SelectField
            label="Staff member"
            value={filters.staff}
            onChange={(staff) => update({ staff })}
            options={[
              { value: ANY, label: "Everyone" },
              ...(staffData?.data ?? []).map((member) => ({
                value: member._id,
                label: member.name,
              })),
            ]}
          />
          <SelectField
            label="Patient"
            value={filters.patient}
            onChange={(patient) => update({ patient })}
            options={[
              { value: ANY, label: "Every patient" },
              ...(patientData?.data ?? []).map((patient) => ({
                value: patient._id,
                label: `${fullName(patient)} (${patient.patientNumber})`,
              })),
            ]}
          />
          <SelectField
            label="What they did"
            value={filters.action}
            onChange={(action) => update({ action })}
            options={[
              { value: ANY, label: "Anything" },
              ...ACTIONS.map(({ value, label }) => ({ value, label })),
            ]}
          />
          <Input
            type="date"
            label="From"
            value={filters.from}
            max={filters.to || today}
            onChange={(event) => update({ from: event.target.value })}
          />
          <Input
            type="date"
            label="To"
            value={filters.to}
            min={filters.from || undefined}
            max={today}
            onChange={(event) => update({ to: event.target.value })}
          />
          <div className="relative self-end">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search the activity log"
              placeholder="Search by name or what was done"
              className="pl-9"
              value={filters.search}
              onChange={(event) => update({ search: event.target.value })}
            />
          </div>
        </div>

        {isFiltered && (
          <button
            type="button"
            className="text-sm font-medium text-blue-600 hover:underline"
            onClick={() => update(EMPTY_FILTERS)}
          >
            Clear filters
          </button>
        )}
      </div>

      {!result && isFetching ? (
        <ListSkeleton rows={6} className="h-16" />
      ) : !result ? (
        <LoadError what="the activity log" onRetry={refetch} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={History}
          title={isFiltered ? "Nothing matches these filters" : "No activity yet"}
          description={
            isFiltered
              ? "Try a wider date range or clear the filters."
              : "Every view, addition and change to a record is listed here."
          }
        />
      ) : (
        <ul className="divide-y rounded-lg border bg-white shadow-sm">
          {entries.map((entry) => (
            <ActivityEntry key={entry._id} entry={entry} />
          ))}
        </ul>
      )}

      {result && (
        <Pager page={page} total={result.total} limit={PAGE_SIZE} onChange={setPage} />
      )}
    </div>
  );
}

function ActivityEntry({ entry }: { entry: ICareActivity }) {
  const action = actionOf(entry);
  const { patientId, patientName, performerRole } = entry.metadata;

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {action && <Badge variant={action.variant}>{action.label}</Badge>}
        <span className="text-sm font-medium text-gray-900">{entry.performer.name}</span>
        {performerRole && (
          <span className="text-xs text-muted-foreground">{performerRole}</span>
        )}
        <span className="text-xs text-muted-foreground sm:ml-auto">
          {formatDateTime(entry.createdAt)}
        </span>
      </div>
      <p className="mt-1 text-sm text-gray-700">{entry.description}</p>
      {patientId && (
        <p className="mt-0.5 text-sm">
          <span className="text-muted-foreground">Patient: </span>
          <PatientLink id={patientId} name={patientName || "Open their record"} />
        </p>
      )}
    </li>
  );
}
