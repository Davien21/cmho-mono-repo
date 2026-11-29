import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Plus } from "lucide-react";
import { toast } from "sonner";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState, VisitStatusBadge } from "@/components/care/display";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetAssignableStaffQuery, useGetVisitsQuery } from "@/store/care-slice";
import {
  addDays,
  formatDay,
  formatWeekday,
  fullName,
  startOfDay,
  toDayString,
  useCareUser,
} from "@/lib/care";
import { cn, formatTimeAgo } from "@/lib/utils";
import { IVisit } from "@/types/care";

import { ScheduleVisitDialog } from "@/features/care/visits/ScheduleVisitDialog";
import { VisitDialog } from "@/features/care/visits/VisitDialog";
import {
  VisitStep,
  hasNotStarted,
  visitTimeRange,
} from "@/features/care/visits/visit-helpers";

const POLL_MS = 30000;
const LINKED_VISIT_SEARCH_DAYS = 30;
const ALL_STAFF = "all";

type View = "day" | "week";

const VIEWS: Array<{ value: View; label: string }> = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
];

const startOfWeek = (day: Date) => addDays(day, -((day.getDay() + 6) % 7));

// Re-renders on an interval so "checked in 5 minutes ago" keeps counting.
function useTick(intervalMs: number) {
  const [, setTick] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
}

export default function VisitsPage() {
  return (
    <CarePage>
      <Visits />
    </CarePage>
  );
}

function Visits() {
  const { user, isManager } = useCareUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedVisitId = searchParams.get("visit");
  const linkedStaffId = searchParams.get("staff");

  const [day, setDay] = useState(() => startOfDay());
  const [view, setView] = useState<View>(linkedStaffId ? "week" : "day");
  const [staffFilter, setStaffFilter] = useState(linkedStaffId ?? ALL_STAFF);
  const [isScheduling, setIsScheduling] = useState(false);
  const [opened, setOpened] = useState<{ visit: IVisit; step: VisitStep } | null>(null);
  const [isVisitOpen, setIsVisitOpen] = useState(false);
  useTick(POLL_MS);

  const isWeek = isManager && view === "week";
  const from = isWeek ? startOfWeek(day) : day;
  const span = isWeek ? 7 : 1;

  const { currentData, isError, refetch } = useGetVisitsQuery(
    {
      from: from.toISOString(),
      to: addDays(from, span).toISOString(),
      staff: isManager && staffFilter !== ALL_STAFF ? staffFilter : undefined,
    },
    { pollingInterval: POLL_MS }
  );
  const visits = currentData?.data ?? [];

  const { data: staffData } = useGetAssignableStaffQuery(undefined, {
    skip: !isManager,
  });

  // A linked visit can be on any day, so it is looked up across a wide range.
  const [searchRange] = useState(() => ({
    from: addDays(startOfDay(), -LINKED_VISIT_SEARCH_DAYS).toISOString(),
    to: addDays(startOfDay(), LINKED_VISIT_SEARCH_DAYS + 1).toISOString(),
  }));
  const { data: searched, isError: searchFailed } = useGetVisitsQuery(searchRange, {
    skip: !linkedVisitId,
  });

  useEffect(() => {
    if (!linkedVisitId || (!searched && !searchFailed)) return;

    const visit = searched?.data.find((item) => item._id === linkedVisitId);
    if (visit) {
      setDay(startOfDay(new Date(visit.scheduledStart)));
      setOpened({ visit, step: "details" });
      setIsVisitOpen(true);
    } else {
      toast.error("That visit could not be found");
    }

    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.delete("visit");
        return next;
      },
      { replace: true }
    );
  }, [linkedVisitId, searched, searchFailed, setSearchParams]);

  const openVisit = (visit: IVisit, step: VisitStep) => {
    setOpened({ visit, step });
    setIsVisitOpen(true);
  };

  const openedVisit =
    opened &&
    (visits.find((visit) => visit._id === opened.visit._id) ?? opened.visit);

  const renderList = (items: IVisit[]) => (
    <ul className="divide-y rounded-lg border bg-white shadow-sm">
      {items.map((visit) => (
        <VisitRow
          key={visit._id}
          visit={visit}
          isMine={visit.staff?._id === user?._id}
          onOpen={(step) => openVisit(visit, step)}
        />
      ))}
    </ul>
  );

  return (
    <>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600 sm:text-base">
            {isManager
              ? "Every home visit: who is going, and how it went."
              : "Your home visits. Check in when you arrive and check out before you leave."}
          </p>
          {isManager && (
            <Button onClick={() => setIsScheduling(true)}>
              <Plus />
              Schedule visit
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="size-10 shrink-0 bg-white"
              aria-label={isWeek ? "Previous week" : "Previous day"}
              onClick={() => setDay(addDays(day, -span))}
            >
              <ChevronLeft />
            </Button>
            <input
              type="date"
              aria-label="Day"
              value={toDayString(day)}
              onChange={(event) => {
                if (event.target.value) setDay(new Date(`${event.target.value}T00:00`));
              }}
              className="h-10 min-w-0 flex-1 rounded-md border border-input bg-white px-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring lg:w-44 lg:flex-none"
            />
            <Button
              variant="outline"
              size="icon"
              className="size-10 shrink-0 bg-white"
              aria-label={isWeek ? "Next week" : "Next day"}
              onClick={() => setDay(addDays(day, span))}
            >
              <ChevronRight />
            </Button>
            <Button
              variant="outline"
              className="h-10 shrink-0 bg-white px-4"
              onClick={() => setDay(startOfDay())}
            >
              Today
            </Button>
          </div>

          {isManager && (
            <div className="flex items-center gap-3">
              <div className="flex shrink-0 rounded-md border bg-white p-0.5">
                {VIEWS.map((option) => (
                  <button
                    key={option.value}
                    onClick={() => setView(option.value)}
                    className={cn(
                      "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                      view === option.value
                        ? "bg-blue-600 text-white"
                        : "text-gray-600 hover:bg-gray-100"
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <Select value={staffFilter} onValueChange={setStaffFilter}>
                <SelectTrigger
                  aria-label="Staff member"
                  className="h-10 min-w-0 flex-1 bg-white lg:w-56 lg:flex-none"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_STAFF}>All staff</SelectItem>
                  {(staffData?.data ?? []).map((member) => (
                    <SelectItem key={member._id} value={member._id}>
                      {member.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        <h2 className="font-semibold text-gray-900">
          {isWeek
            ? `${formatDay(from)} to ${formatDay(addDays(from, 6))}`
            : formatWeekday(day)}
        </h2>

        {!currentData && !isError ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-24 w-full rounded-lg" />
            ))}
          </div>
        ) : !currentData ? (
          <EmptyState
            title="The visits could not be loaded"
            description="Check your connection and try again."
            action={
              <Button variant="outline" onClick={refetch}>
                Try again
              </Button>
            }
          />
        ) : isWeek ? (
          <div className="space-y-4">
            {Array.from({ length: 7 }, (_, index) => addDays(from, index)).map((date) => {
              const onDate = visits.filter(
                (visit) =>
                  toDayString(new Date(visit.scheduledStart)) === toDayString(date)
              );

              return (
                <section key={toDayString(date)} className="space-y-2">
                  <h3 className="text-sm font-medium text-gray-700">
                    {formatWeekday(date)}
                  </h3>
                  {onDate.length ? (
                    renderList(onDate)
                  ) : (
                    <p className="rounded-lg border border-dashed bg-white px-4 py-3 text-sm text-muted-foreground">
                      No visits
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        ) : visits.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="No visits on this day"
            description={
              isManager
                ? "Schedule a visit and it will appear here and on the staff member's list."
                : "Visits a manager schedules for you appear here."
            }
          />
        ) : (
          renderList(visits)
        )}
      </div>

      {isManager && (
        <ScheduleVisitDialog
          open={isScheduling}
          onOpenChange={setIsScheduling}
          day={day}
        />
      )}
      <VisitDialog
        visit={openedVisit ?? undefined}
        step={opened?.step ?? "details"}
        onStepChange={(step) => opened && setOpened({ ...opened, step })}
        open={isVisitOpen}
        onOpenChange={setIsVisitOpen}
      />
    </>
  );
}

interface VisitRowProps {
  visit: IVisit;
  isMine: boolean;
  onOpen: (step: VisitStep) => void;
}

function VisitRow({ visit, isMine, onOpen }: VisitRowProps) {
  const patientName = fullName(visit.patient);
  const timeRange = visitTimeRange(visit);
  const isInProgress = visit.status === "in_progress";

  return (
    <li className="relative px-4 py-3 transition-colors hover:bg-gray-50">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-semibold text-gray-900">{timeRange}</span>
            <VisitStatusBadge status={visit.status} />
            {isInProgress && visit.checkIn && (
              <span className="text-xs text-muted-foreground">
                Checked in {formatTimeAgo(visit.checkIn.at)}
              </span>
            )}
          </div>
          <div>
            <Link
              to={`/care/patients/${visit.patient._id}`}
              className="relative z-10 font-semibold text-blue-700 hover:underline"
            >
              {patientName}
            </Link>
          </div>
          {visit.patient.address && (
            <p className="flex items-start gap-1 text-sm text-gray-600">
              <MapPin className="mt-0.5 size-3.5 shrink-0" />
              {visit.patient.address}
            </p>
          )}
          {visit.purpose && <p className="text-sm text-gray-600">{visit.purpose}</p>}
          <p className="text-xs text-muted-foreground">
            Staff member: {visit.staff?.name}
          </p>
        </div>
        <button
          type="button"
          aria-label={`Visit details: ${patientName}, ${timeRange}`}
          onClick={() => onOpen("details")}
          className="shrink-0 text-muted-foreground after:absolute after:inset-0"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      {isMine && (hasNotStarted(visit) || isInProgress) && (
        <Button
          className="relative z-10 mt-3 h-11 w-full sm:w-auto"
          onClick={() => onOpen(isInProgress ? "checkOut" : "checkIn")}
        >
          {isInProgress ? "Check out" : "Check in"}
        </Button>
      )}
    </li>
  );
}
