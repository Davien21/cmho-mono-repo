import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarCheck,
  ChevronRight,
  ClipboardList,
  MapPin,
  TriangleAlert,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import {
  AvailabilityBadge,
  EmptyState,
  SectionCard,
  VisitStatusBadge,
} from "@/components/care/display";
import { SelectField } from "@/components/care/fields";
import { FormDialog } from "@/components/care/FormDialog";
import { HandoverDialog } from "@/components/care/records/HandoverDialog";
import { IncidentDialog } from "@/components/care/records/IncidentDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { HandoverCard } from "@/features/care/manage/HandoverCard";
import { LoadError } from "@/features/care/manage/shared";
import { useGetMyDayQuery, useSetStaffAvailabilityMutation } from "@/store/care-slice";
import { formatDay, formatTime, formatWeekday, fullName, useCareUser } from "@/lib/care";
import { cn, getRTKQueryErrorMessage } from "@/lib/utils";
import { IAdmin } from "@/types";
import { IMedicationSlot, IMyDay, IVisit, StaffAvailability } from "@/types/care";

const AVAILABILITY_OPTIONS: Array<{ value: StaffAvailability; label: string }> = [
  { value: "available", label: "Available" },
  { value: "unavailable", label: "Unavailable" },
  { value: "on_leave", label: "On leave" },
];

const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  return hour < 17 ? "Good afternoon" : "Good evening";
};

const mapsSearchLink = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export function MyDay() {
  const { user, roleLabel, isClinician } = useCareUser();
  const { data, isLoading, refetch } = useGetMyDayQuery(undefined, {
    pollingInterval: 60000,
  });
  const [isReporting, setIsReporting] = useState(false);
  const [isHandingOver, setIsHandingOver] = useState(false);
  const day = data?.data;

  if (!user) return null;

  const nextVisit = day?.visits.find(
    (visit) => visit.status === "in_progress" || visit.status === "scheduled"
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-900">
          {greeting()}, {user.name.split(" ")[0]}
        </h1>
        <p className="text-sm text-gray-600">
          {roleLabel} · {formatWeekday(new Date())}
        </p>
      </div>

      <AvailabilityCard user={user} />

      <div className="grid grid-cols-1 gap-2 sm:flex">
        <Button variant="outline" className="h-11 sm:h-9" onClick={() => setIsReporting(true)}>
          <TriangleAlert />
          Report an incident
        </Button>
        <Button
          variant="outline"
          className="h-11 sm:h-9"
          onClick={() => setIsHandingOver(true)}
        >
          <ClipboardList />
          Write a handover
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-40 w-full rounded-lg" />
          <Skeleton className="h-32 w-full rounded-lg" />
          <Skeleton className="h-32 w-full rounded-lg" />
        </div>
      ) : !day ? (
        <LoadError what="your day" onRetry={refetch} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 space-y-4 lg:col-span-2">
            <SectionCard title="Today's visits">
              {day.visits.length === 0 ? (
                <EmptyState
                  icon={CalendarCheck}
                  title="You have no visits today"
                  description="A manager plans your visits. They will appear here."
                />
              ) : (
                <div className="space-y-3">
                  {day.visits.map((visit) => (
                    <VisitCard
                      key={visit._id}
                      visit={visit}
                      isNext={visit._id === nextVisit?._id}
                    />
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Handovers to read"
              description="Written by other staff about your patients."
            >
              {day.handovers.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No handovers are waiting for you.
                </p>
              ) : (
                <div className="space-y-3">
                  {day.handovers.map((handover) => (
                    <HandoverCard
                      key={handover._id}
                      handover={handover}
                      viewerId={user._id}
                      compact
                    />
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          <div className="min-w-0 space-y-4">
            {isClinician && (
              <SectionCard title="Medications due" bodyClassName="p-0">
                {day.dueMedications.length === 0 ? (
                  <p className="p-4 text-sm text-muted-foreground">
                    No medications are due right now.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {day.dueMedications.map((slot) => (
                      <MedicationRow
                        key={`${slot.medication._id}:${slot.scheduledFor}`}
                        slot={slot}
                      />
                    ))}
                  </ul>
                )}
              </SectionCard>
            )}

            <SectionCard title="My patients" bodyClassName="p-0">
              {day.patients.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    icon={Users}
                    title="No patients are assigned to you yet"
                    description="A manager assigns patients to you. They will appear here."
                  />
                </div>
              ) : (
                <ul className="divide-y">
                  {day.patients.map((patient) => (
                    <PatientRow key={patient._id} patient={patient} />
                  ))}
                </ul>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      <IncidentDialog open={isReporting} onOpenChange={setIsReporting} />
      <HandoverDialog open={isHandingOver} onOpenChange={setIsHandingOver} />
    </div>
  );
}

function AvailabilityCard({ user }: { user: IAdmin }) {
  const [setStaffAvailability, { isLoading }] = useSetStaffAvailabilityMutation();
  const current = user.staff?.availability ?? "available";
  const [isOpen, setIsOpen] = useState(false);
  const [availability, setAvailability] = useState<StaffAvailability>(current);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    setAvailability(current);
    setNote(user.staff?.availabilityNote ?? "");
  }, [isOpen, current, user.staff?.availabilityNote]);

  const save = async () => {
    try {
      const response = await setStaffAvailability({
        id: user._id,
        availability,
        note: note.trim() || undefined,
      }).unwrap();
      const visits = response.data.upcomingVisits;

      toast.success(
        visits > 0
          ? `Saved. ${visits} upcoming ${visits === 1 ? "visit now needs" : "visits now need"} another staff member.`
          : "Your availability is saved"
      );
      setIsOpen(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save your availability");
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-white p-4 shadow-sm">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-600">Your availability</span>
          <AvailabilityBadge availability={current} />
          {current === "on_leave" && user.staff?.leaveUntil && (
            <span className="text-xs text-muted-foreground">
              until {formatDay(user.staff.leaveUntil)}
            </span>
          )}
        </div>
        {user.staff?.availabilityNote && (
          <p className="mt-1 text-sm text-gray-700">{user.staff.availabilityNote}</p>
        )}
      </div>
      <Button variant="outline" onClick={() => setIsOpen(true)}>
        Change
      </Button>

      <FormDialog
        open={isOpen}
        onOpenChange={setIsOpen}
        title="Your availability"
        description="Your manager sees this when planning visits."
        isLoading={isLoading}
        onSubmit={save}
      >
        <SelectField
          label="I am"
          value={availability}
          onChange={setAvailability}
          options={AVAILABILITY_OPTIONS}
        />
        <Input
          label="Note (optional)"
          placeholder="For example: back on Monday"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormDialog>
    </div>
  );
}

function VisitCard({ visit, isNext }: { visit: IVisit; isNext: boolean }) {
  const { patient } = visit;

  return (
    <article
      className={cn(
        "rounded-lg border p-4",
        isNext ? "border-blue-300 bg-blue-50/60 ring-1 ring-blue-200" : "bg-white"
      )}
    >
      {isNext && (
        <p className="mb-1 text-xs font-semibold text-blue-700">
          {visit.status === "in_progress" ? "Happening now" : "Next visit"}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold tabular-nums text-gray-900">
          {formatTime(visit.scheduledStart)} to {formatTime(visit.scheduledEnd)}
        </p>
        <VisitStatusBadge status={visit.status} />
      </div>

      <Link
        to={`/care/patients/${patient._id}`}
        className="mt-1 inline-block font-semibold text-gray-900 hover:underline"
      >
        {fullName(patient)}
      </Link>
      {visit.purpose && <p className="text-sm text-gray-700">{visit.purpose}</p>}

      {patient.address && (
        <a
          href={mapsSearchLink(patient.address)}
          target="_blank"
          rel="noreferrer"
          className="mt-2 flex items-start gap-1.5 text-sm text-blue-600 hover:underline"
        >
          <MapPin className="mt-0.5 size-4 shrink-0" />
          <span>{patient.address}</span>
        </a>
      )}

      <Button
        asChild
        variant={isNext ? "primary" : "outline"}
        className="mt-3 h-11 w-full sm:h-9 sm:w-auto"
      >
        <Link to={`/care/visits?visit=${visit._id}`}>Open visit</Link>
      </Button>
    </article>
  );
}

function MedicationRow({ slot }: { slot: IMedicationSlot }) {
  const isOverdue = slot.state === "overdue";
  const content = (
    <>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-900">
          {slot.medication.name} {slot.medication.dose}
        </p>
        <p className="text-xs text-muted-foreground">
          {formatTime(slot.scheduledFor)}
          {slot.patient ? ` · ${fullName(slot.patient)}` : ""}
        </p>
      </div>
      <Badge variant={isOverdue ? "danger" : "warning"}>
        {isOverdue ? "Overdue" : "Due"}
      </Badge>
    </>
  );
  const className = cn("flex items-center gap-3 px-4 py-3", isOverdue && "bg-red-50");

  return (
    <li>
      {slot.patient ? (
        <Link
          to={`/care/patients/${slot.patient._id}?tab=medications`}
          className={cn(className, "transition-colors hover:bg-gray-50")}
        >
          {content}
        </Link>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  );
}

function PatientRow({ patient }: { patient: IMyDay["patients"][number] }) {
  return (
    <li>
      <Link
        to={`/care/patients/${patient._id}`}
        className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-gray-50"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">{fullName(patient)}</span>
            <span className="text-xs text-muted-foreground">{patient.patientNumber}</span>
          </div>
          <p className="mt-0.5 text-sm text-gray-600">{patient.reasonForCare}</p>
          {patient.allergies.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {patient.allergies.map((allergy) => (
                <Badge key={allergy} variant="danger">
                  Allergy: {allergy}
                </Badge>
              ))}
            </div>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
