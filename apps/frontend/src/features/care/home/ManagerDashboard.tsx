import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import {
  Bell,
  CalendarCheck,
  CircleCheck,
  FileText,
  TriangleAlert,
  UserCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  AvailabilityBadge,
  SectionCard,
  StatCard,
  VisitStatusBadge,
} from "@/components/care/display";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertCard } from "@/features/care/manage/AlertCard";
import { LoadError, PatientLink } from "@/features/care/manage/shared";
import { LIVE_POLL_MS, useGetCareDashboardQuery } from "@/store/care-slice";
import { careRoleLabel, formatTime, fullName } from "@/lib/care";
import { cn, formatTimeAgo } from "@/lib/utils";
import { ICareActivity, ICareAlert, ICareDashboard, IVisit } from "@/types/care";

const formatClock = (timestamp: number) =>
  new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(new Date(timestamp));

export function ManagerDashboard() {
  const { data, isLoading, isError, fulfilledTimeStamp, refetch } =
    useGetCareDashboardQuery(undefined, { pollingInterval: LIVE_POLL_MS });
  const dashboard = data?.data;

  useNewAlertToasts(dashboard?.alerts);

  if (isLoading) return <DashboardSkeleton />;
  if (!dashboard) return <LoadError what="the dashboard" onRetry={refetch} />;

  const { stats, visits, alerts, staff, activity } = dashboard;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-600 sm:text-base">
          What staff are doing and recording today, as it happens.
        </p>
        <LiveIndicator isStale={isError} updatedAt={fulfilledTimeStamp} />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Patients receiving care"
          value={stats.activePatients}
          icon={Users}
        />
        <StatCard
          label="Visits today"
          value={stats.visitsToday}
          icon={CalendarCheck}
          hint={visitsHint(stats)}
        />
        <StatCard
          label="Staff on a visit now"
          value={staff.filter((member) => member.currentVisit).length}
          icon={UserCheck}
        />
        <StatCard
          label="Records written today"
          value={stats.recordsToday}
          icon={FileText}
        />
        <StatCard
          label="Open incidents"
          value={stats.openIncidents}
          icon={TriangleAlert}
          tone={stats.openIncidents > 0 ? "danger" : "neutral"}
        />
        <StatCard
          label="Alerts needing attention"
          value={stats.activeAlerts}
          icon={Bell}
          tone={stats.activeAlerts > 0 ? "danger" : "neutral"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <SectionCard
            title="Needs attention"
            description={
              stats.activeAlerts > alerts.length
                ? `The newest ${alerts.length} of ${stats.activeAlerts} alerts`
                : undefined
            }
            action={<SectionLink to="/care/alerts">See all alerts</SectionLink>}
          >
            {alerts.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-green-700">
                <CircleCheck className="size-4 shrink-0" />
                Everything is in order. No alerts need your attention.
              </p>
            ) : (
              <div className="space-y-3">
                {alerts.map((alert) => (
                  <AlertCard key={alert._id} alert={alert} />
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard title="Today's visits" bodyClassName="p-0">
            {visits.length === 0 ? (
              <Quiet>No visits are planned for today.</Quiet>
            ) : (
              <ul className="divide-y">
                {visits.map((visit) => (
                  <VisitRow key={visit._id} visit={visit} />
                ))}
              </ul>
            )}
          </SectionCard>
        </div>

        <div className="min-w-0 space-y-4">
          <SectionCard title="Staff right now" bodyClassName="p-0">
            {staff.length === 0 ? (
              <Quiet>No nurses or caregivers have been added yet.</Quiet>
            ) : (
              <ul className="divide-y">
                {staff.map((member) => (
                  <StaffRow key={member._id} member={member} />
                ))}
              </ul>
            )}
          </SectionCard>

          <SectionCard
            title="Latest activity"
            bodyClassName="p-0"
            action={<SectionLink to="/care/activity">See the full log</SectionLink>}
          >
            {activity.length === 0 ? (
              <Quiet>Nothing has been recorded yet.</Quiet>
            ) : (
              <ul className="divide-y">
                {activity.map((entry) => (
                  <ActivityRow key={entry._id} entry={entry} />
                ))}
              </ul>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

function useNewAlertToasts(alerts?: ICareAlert[]) {
  const previous = useRef<ICareAlert[] | null>(null);

  useEffect(() => {
    if (!alerts) return;
    const before = previous.current;
    previous.current = alerts;
    if (!before) return;

    const seen = new Set(before.map((alert) => alert._id));
    // The list holds only the newest few, so acknowledging one brings an older
    // alert into it. Only one raised after everything already shown is new.
    const newestSeen = before[0]?.createdAt ?? "";

    alerts
      .filter((alert) => !seen.has(alert._id) && alert.createdAt > newestSeen)
      .forEach((alert) => toast.warning(alert.title, { description: alert.message }));
  }, [alerts]);
}

const visitsHint = (stats: ICareDashboard["stats"]) =>
  [
    `${stats.visitsCompleted} completed`,
    `${stats.visitsInProgress} in progress`,
    `${stats.visitsScheduled} still to do`,
    stats.visitsMissed > 0 ? `${stats.visitsMissed} missed` : "",
  ]
    .filter(Boolean)
    .join(" · ");

function LiveIndicator({ isStale, updatedAt }: { isStale: boolean; updatedAt?: number }) {
  return (
    <div
      className={cn(
        "inline-flex w-fit items-center gap-2 rounded-full border bg-white px-3 py-1 text-xs",
        isStale ? "border-amber-200 text-amber-800" : "text-gray-600"
      )}
    >
      <span className="relative flex size-2">
        {!isStale && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-75" />
        )}
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            isStale ? "bg-amber-500" : "bg-green-500"
          )}
        />
      </span>
      <span className="font-semibold">{isStale ? "Not updating" : "Live"}</span>
      {!!updatedAt && <span>Updated {formatClock(updatedAt)}</span>}
    </div>
  );
}

function SectionLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="text-sm font-medium text-blue-600 hover:underline">
      {children}
    </Link>
  );
}

function Quiet({ children }: { children: string }) {
  return <p className="px-4 py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function VisitRow({ visit }: { visit: IVisit }) {
  const isUnderWay = visit.status === "in_progress" || visit.status === "completed";

  return (
    <li className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <p className="shrink-0 text-sm font-medium tabular-nums text-gray-900 sm:w-40">
        {formatTime(visit.scheduledStart)} to {formatTime(visit.scheduledEnd)}
      </p>

      <div className="min-w-0 flex-1">
        <PatientLink id={visit.patient._id} name={fullName(visit.patient)} />
        <p className="truncate text-xs text-muted-foreground">
          {visit.staff?.name ? `With ${visit.staff.name}` : "No staff member"}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:justify-end">
        <VisitStatusBadge status={visit.status} />
        {visit.checkIn && (
          <span className="text-muted-foreground">
            Checked in {formatTime(visit.checkIn.at)}{" "}
            {visit.checkIn.method === "code" ? "with the patient's code" : "by GPS"}
          </span>
        )}
        {isUnderWay && (
          <span
            className={cn(
              "font-medium",
              visit.documented ? "text-green-700" : "text-amber-700"
            )}
          >
            {visit.documented ? "Note recorded" : "No note yet"}
          </span>
        )}
      </div>
    </li>
  );
}

function StaffRow({ member }: { member: ICareDashboard["staff"][number] }) {
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-900">{member.name}</p>
          <p className="text-xs text-muted-foreground">
            {careRoleLabel({ roles: member.roles, isSuperAdmin: false })}
          </p>
        </div>
        {!member.currentVisit && <AvailabilityBadge availability={member.availability} />}
      </div>
      {member.currentVisit && (
        <p className="mt-1 text-sm text-blue-700">
          With {member.currentVisit.patientName}
          {member.currentVisit.checkedInAt
            ? ` since ${formatTime(member.currentVisit.checkedInAt)}`
            : ""}
        </p>
      )}
      <p className="mt-0.5 text-xs text-muted-foreground">
        {member.lastSeenAt ? `Active ${formatTimeAgo(member.lastSeenAt)}` : "Not signed in"}
      </p>
    </li>
  );
}

function ActivityRow({ entry }: { entry: ICareActivity }) {
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm font-medium text-gray-900">{entry.performer.name}</p>
        <p className="text-xs text-muted-foreground">{formatTimeAgo(entry.createdAt)}</p>
      </div>
      <p className="mt-0.5 text-sm text-gray-700">{entry.description}</p>
    </li>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-24 rounded-lg" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-80 rounded-lg lg:col-span-2" />
        <Skeleton className="h-80 rounded-lg" />
      </div>
    </div>
  );
}
