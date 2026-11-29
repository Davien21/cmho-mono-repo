import { useState } from "react";
import { BellOff } from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState } from "@/components/care/display";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ALERT_KINDS, AlertCard } from "@/features/care/manage/AlertCard";
import {
  FilterPills,
  ListSkeleton,
  LoadError,
  Pager,
} from "@/features/care/manage/shared";
import { LIVE_POLL_MS, useGetCareAlertsQuery } from "@/store/care-slice";

const PAGE_SIZE = 30;
const ALL_KINDS = "all";

export default function AlertsPage() {
  return (
    <CarePage managerOnly>
      <Alerts />
    </CarePage>
  );
}

function Alerts() {
  const [status, setStatus] = useState("active");
  const [type, setType] = useState(ALL_KINDS);
  const [page, setPage] = useState(1);

  const { data, currentData, isFetching, refetch } = useGetCareAlertsQuery(
    {
      status,
      type: type === ALL_KINDS ? undefined : type,
      page,
      limit: PAGE_SIZE,
    },
    { pollingInterval: LIVE_POLL_MS }
  );
  const result = currentData?.data;
  const alerts = result?.data ?? [];

  const changeStatus = (next: string) => {
    setStatus(next);
    setPage(1);
  };

  const changeType = (next: string) => {
    setType(next);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 sm:text-base">
        Things that need a manager to look at them. Acknowledge an alert once
        you have dealt with it.
      </p>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <FilterPills
          value={status}
          onChange={changeStatus}
          options={[
            { value: "active", label: "Needs attention", count: data?.data.activeCount },
            { value: "acknowledged", label: "Acknowledged" },
          ]}
        />
        <Select value={type} onValueChange={changeType}>
          <SelectTrigger aria-label="Kind of alert" className="w-full bg-white sm:w-60">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_KINDS}>All kinds of alert</SelectItem>
            {ALERT_KINDS.map((kind) => (
              <SelectItem key={kind.value} value={kind.value}>
                {kind.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {!result && isFetching ? (
        <ListSkeleton />
      ) : !result ? (
        <LoadError what="the alerts" onRetry={refetch} />
      ) : alerts.length === 0 ? (
        <EmptyState
          icon={BellOff}
          title={
            status === "active"
              ? "Nothing needs your attention"
              : "No acknowledged alerts"
          }
          description={
            type === ALL_KINDS
              ? status === "active"
                ? "New alerts appear here as soon as they are raised."
                : "Alerts you acknowledge are kept here."
              : "There are no alerts of this kind. Try another kind."
          }
        />
      ) : (
        <div className="space-y-3">
          {alerts.map((alert) => (
            <AlertCard key={alert._id} alert={alert} />
          ))}
        </div>
      )}

      {result && (
        <Pager page={page} total={result.total} limit={PAGE_SIZE} onChange={setPage} />
      )}
    </div>
  );
}
