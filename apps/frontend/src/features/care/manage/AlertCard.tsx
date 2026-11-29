import { toast } from "sonner";

import { LevelBadge } from "@/components/care/display";
import { Button } from "@/components/ui/button";
import { PatientLink } from "@/features/care/manage/shared";
import { useAcknowledgeCareAlertMutation } from "@/store/care-slice";
import { formatDateTime, fullName, humanize } from "@/lib/care";
import { cn, formatTimeAgo, getRTKQueryErrorMessage } from "@/lib/utils";
import { CareAlertType, ICareAlert } from "@/types/care";

export const ALERT_KINDS: Array<{ value: CareAlertType; label: string }> = [
  { value: "abnormal_vitals", label: "Abnormal vital signs" },
  { value: "missed_visit", label: "Missed visit" },
  { value: "missed_medication", label: "Missed medication" },
  { value: "overdue_note", label: "Overdue note" },
  { value: "new_incident", label: "New incident" },
  { value: "licence_expiring", label: "Licence expiring" },
];

const EDGES: Record<ICareAlert["severity"], string> = {
  high: "border-l-red-500",
  medium: "border-l-amber-400",
  low: "border-l-slate-300",
};

export function AlertCard({ alert }: { alert: ICareAlert }) {
  const [acknowledge, { isLoading }] = useAcknowledgeCareAlertMutation();
  const kind =
    ALERT_KINDS.find((item) => item.value === alert.type)?.label ?? humanize(alert.type);

  const handleAcknowledge = async () => {
    try {
      await acknowledge(alert._id).unwrap();
      toast.success("Alert acknowledged");
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not acknowledge the alert");
    }
  };

  return (
    <article
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-l-4 bg-white p-4 shadow-sm sm:flex-row sm:items-start sm:justify-between",
        EDGES[alert.severity]
      )}
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-gray-900">{alert.title}</h3>
          <LevelBadge level={alert.severity} suffix="priority" />
        </div>
        <p className="text-sm text-gray-700">{alert.message}</p>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>{kind}</span>
          {alert.patient && (
            <span>
              Patient:{" "}
              <PatientLink id={alert.patient._id} name={fullName(alert.patient)} />
            </span>
          )}
          {alert.staff && <span>Staff member: {alert.staff.name}</span>}
          <span>
            Raised {formatDateTime(alert.createdAt)} ({formatTimeAgo(alert.createdAt)})
          </span>
        </div>
        {alert.status === "acknowledged" && (
          <p className="text-xs text-green-700">
            Acknowledged
            {alert.acknowledgedBy ? ` by ${alert.acknowledgedBy.name}` : ""}
            {alert.acknowledgedAt ? ` on ${formatDateTime(alert.acknowledgedAt)}` : ""}
          </p>
        )}
      </div>

      {alert.status === "active" && (
        <Button
          variant="outline"
          className="shrink-0"
          isLoading={isLoading}
          onClick={handleAcknowledge}
        >
          Acknowledge
        </Button>
      )}
    </article>
  );
}
