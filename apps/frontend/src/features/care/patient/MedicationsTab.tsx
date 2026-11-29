import { useState } from "react";
import { ChevronLeft, ChevronRight, Pill, Plus, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { EmptyState, SectionCard } from "@/components/care/display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AddMedicationDialog } from "@/features/care/patient/clinical/AddMedicationDialog";
import {
  Detail,
  LoadError,
  ReasonDialog,
  TabIntro,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import {
  useGetMedicationScheduleQuery,
  useGetMedicationsQuery,
  useRecordDoseMutation,
  useStopMedicationMutation,
} from "@/store/care-slice";
import {
  addDays,
  formatDateTime,
  formatDay,
  formatTime,
  formatWeekday,
  toDayString,
  useCareUser,
} from "@/lib/care";
import { cn, getRTKQueryErrorMessage } from "@/lib/utils";
import { DoseStatus, IMedication, IMedicationSlot } from "@/types/care";

export function MedicationsTab({ patient }: PatientTabProps) {
  const { isClinician } = useCareUser();
  const [isAdding, setIsAdding] = useState(false);

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite={isClinician}
        text="What the patient takes, when each dose is due and whether it was given."
      >
        <Button onClick={() => setIsAdding(true)}>
          <Plus />
          Add medication
        </Button>
      </TabIntro>

      <ScheduleSection patientId={patient._id} canRecord={isClinician} />
      <MedicationList patientId={patient._id} canStop={isClinician} />

      <AddMedicationDialog
        open={isAdding}
        onOpenChange={setIsAdding}
        patientId={patient._id}
      />
    </div>
  );
}

const dayToDate = (day: string) => new Date(`${day}T00:00:00`);

const slotKey = (slot: IMedicationSlot) => `${slot.medication._id}:${slot.scheduledFor}`;

type NotGiven = Exclude<DoseStatus, "given">;

function ScheduleSection({ patientId, canRecord }: { patientId: string; canRecord: boolean }) {
  // No date means today, as the agency counts it.
  const [date, setDate] = useState<string>();
  const { currentData, isFetching, isError, refetch } = useGetMedicationScheduleQuery({
    patientId,
    date,
  });
  const [recordDose, { isLoading: isRecording }] = useRecordDoseMutation();
  const [savingKey, setSavingKey] = useState<string>();
  const [notGiven, setNotGiven] = useState<{ slot: IMedicationSlot; status: NotGiven }>();
  const [isAskingWhy, setIsAskingWhy] = useState(false);

  const schedule = currentData?.data;
  const day = date ?? schedule?.day ?? toDayString();

  const moveBy = (days: number) => {
    const next = toDayString(addDays(dayToDate(day), days));
    setDate(next === toDayString() ? undefined : next);
  };

  const record = async (slot: IMedicationSlot, status: DoseStatus, note?: string) => {
    const { name } = slot.medication;
    setSavingKey(slotKey(slot));

    try {
      await recordDose({
        medicationId: slot.medication._id,
        scheduledFor: slot.scheduledFor,
        status,
        note,
      }).unwrap();

      toast.success(
        status === "given"
          ? `${name} recorded as given`
          : `${name} recorded as ${status}. The manager has been alerted.`
      );
      setIsAskingWhy(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not record the dose"));
    } finally {
      setSavingKey(undefined);
    }
  };

  const askWhy = (slot: IMedicationSlot, status: NotGiven) => {
    setNotGiven({ slot, status });
    setIsAskingWhy(true);
  };

  return (
    <SectionCard
      title={date ? "Schedule" : "Today's schedule"}
      description={formatWeekday(dayToDate(day))}
      bodyClassName="p-0"
      action={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous day"
            onClick={() => moveBy(-1)}
          >
            <ChevronLeft />
          </Button>
          <Button
            variant="outline"
            className="px-3"
            disabled={!date}
            onClick={() => setDate(undefined)}
          >
            Today
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next day"
            onClick={() => moveBy(1)}
          >
            <ChevronRight />
          </Button>
        </div>
      }
    >
      {schedule ? (
        schedule.slots.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            No doses are scheduled for this day.
          </p>
        ) : (
          <ul className="divide-y">
            {schedule.slots.map((slot) => (
              <SlotRow
                key={slotKey(slot)}
                slot={slot}
                canRecord={canRecord}
                isBusy={isRecording}
                isSavingGiven={savingKey === slotKey(slot) && !isAskingWhy}
                onGiven={() => record(slot, "given")}
                onNotGiven={(status) => askWhy(slot, status)}
              />
            ))}
          </ul>
        )
      ) : isError && !isFetching ? (
        <div className="p-4">
          <LoadError onRetry={refetch} />
        </div>
      ) : (
        <div className="space-y-2 p-4">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      )}

      {notGiven && (
        <ReasonDialog
          open={isAskingWhy}
          onOpenChange={setIsAskingWhy}
          title={
            notGiven.status === "missed"
              ? "Why was this dose missed?"
              : "Why was this dose refused?"
          }
          description={`${notGiven.slot.medication.name} ${
            notGiven.slot.medication.dose
          }, due at ${formatTime(notGiven.slot.scheduledFor)}. The manager is alerted when you save this.`}
          label="Reason"
          submitLabel={
            notGiven.status === "missed" ? "Record as missed" : "Record as refused"
          }
          isLoading={isRecording}
          onSubmit={(reason) => record(notGiven.slot, notGiven.status, reason)}
        />
      )}
    </SectionCard>
  );
}

const SLOT_STATES: Record<
  IMedicationSlot["state"],
  { label: string; variant: "success" | "danger" | "warning" | "info" | "primary" }
> = {
  given: { label: "Given", variant: "success" },
  missed: { label: "Missed", variant: "danger" },
  refused: { label: "Refused", variant: "warning" },
  due: { label: "Due now", variant: "info" },
  overdue: { label: "Overdue", variant: "danger" },
  upcoming: { label: "Upcoming", variant: "primary" },
};

interface SlotRowProps {
  slot: IMedicationSlot;
  canRecord: boolean;
  isBusy: boolean;
  isSavingGiven: boolean;
  onGiven: () => void;
  onNotGiven: (status: NotGiven) => void;
}

function SlotRow({
  slot,
  canRecord,
  isBusy,
  isSavingGiven,
  onGiven,
  onNotGiven,
}: SlotRowProps) {
  const { medication, dose, state } = slot;
  const { label, variant } = SLOT_STATES[state];
  const isOverdue = state === "overdue";
  const isWaiting = state === "due" || isOverdue;

  return (
    <li
      className={cn(
        "flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center",
        isOverdue && "border-l-4 border-l-red-500 bg-red-50"
      )}
    >
      <div className="flex min-w-0 flex-1 gap-3">
        <span className="w-[4.5rem] shrink-0 text-sm font-semibold text-gray-900">
          {formatTime(slot.scheduledFor)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">
              {medication.name} {medication.dose}
            </span>
            <Badge variant={variant}>
              {isOverdue && <TriangleAlert className="size-3" />}
              {label}
            </Badge>
          </div>
          <p className="text-sm text-gray-600">
            {medication.route}
            {medication.instructions ? ` · ${medication.instructions}` : ""}
          </p>
          {dose && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Recorded by {dose.recordedBy.name} ({dose.recordedBy.role}),{" "}
              {formatDateTime(dose.createdAt)}
              {dose.note ? `. Note: ${dose.note}` : ""}
            </p>
          )}
        </div>
      </div>

      {canRecord && isWaiting && (
        <div className="grid grid-cols-3 gap-2 sm:flex">
          <Button
            className="h-10 px-4"
            isLoading={isSavingGiven}
            disabled={isBusy}
            onClick={onGiven}
          >
            Given
          </Button>
          <Button
            variant="outline"
            className="h-10 bg-white px-4"
            disabled={isBusy}
            onClick={() => onNotGiven("missed")}
          >
            Missed
          </Button>
          <Button
            variant="outline"
            className="h-10 bg-white px-4"
            disabled={isBusy}
            onClick={() => onNotGiven("refused")}
          >
            Refused
          </Button>
        </div>
      )}
    </li>
  );
}

// "08:00" as the clock time people read, such as 8:00 am.
const formatClock = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return formatTime(new Date(2000, 0, 1, hours, minutes));
};

function MedicationList({ patientId, canStop }: { patientId: string; canStop: boolean }) {
  const { data, isLoading, isError, refetch } = useGetMedicationsQuery(patientId);
  const [stopMedication, { isLoading: isStopping }] = useStopMedicationMutation();
  const [stopping, setStopping] = useState<IMedication>();
  const [isAskingWhy, setIsAskingWhy] = useState(false);
  const medications = data?.data ?? [];

  const stop = async (medication: IMedication, reason: string) => {
    try {
      await stopMedication({ id: medication._id, reason }).unwrap();
      toast.success(`${medication.name} stopped`);
      setIsAskingWhy(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not stop the medication"));
    }
  };

  return (
    <SectionCard title="Medications" bodyClassName="p-0">
      {isLoading ? (
        <div className="space-y-2 p-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : isError && !data ? (
        <div className="p-4">
          <LoadError onRetry={refetch} />
        </div>
      ) : medications.length === 0 ? (
        <div className="p-4">
          <EmptyState
            icon={Pill}
            title="No medications recorded"
            description="Add each medication the patient takes, with the times it is due."
          />
        </div>
      ) : (
        <ul className="divide-y">
          {medications.map((medication) => (
            <MedicationRow
              key={medication._id}
              medication={medication}
              onStop={
                canStop
                  ? () => {
                      setStopping(medication);
                      setIsAskingWhy(true);
                    }
                  : undefined
              }
            />
          ))}
        </ul>
      )}

      {stopping && (
        <ReasonDialog
          open={isAskingWhy}
          onOpenChange={setIsAskingWhy}
          title={`Stop ${stopping.name}?`}
          description="No more doses will be scheduled. The doses already recorded are kept."
          label="Reason for stopping"
          submitLabel="Stop medication"
          submitVariant="destructive"
          isLoading={isStopping}
          onSubmit={(reason) => stop(stopping, reason)}
        />
      )}
    </SectionCard>
  );
}

function MedicationRow({
  medication,
  onStop,
}: {
  medication: IMedication;
  onStop?: () => void;
}) {
  const isActive = medication.status === "active";

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">
              {medication.name} {medication.dose}
            </span>
            <Badge variant={isActive ? "success" : "primary"}>
              {isActive ? "Active" : "Stopped"}
            </Badge>
          </div>
          <p className="text-sm text-gray-600">
            {medication.route} · {medication.times.map(formatClock).join(", ")}
          </p>
        </div>
        {isActive && onStop && (
          <Button variant="outline" size="sm" className="shrink-0" onClick={onStop}>
            Stop
          </Button>
        )}
      </div>

      {medication.allergyClash && (
        <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">
              The patient has a recorded allergy to {medication.allergyClash}.
            </p>
            {medication.allergyOverrideReason && (
              <p>Prescribed anyway because: {medication.allergyOverrideReason}</p>
            )}
          </div>
        </div>
      )}

      <dl className="space-y-1">
        <Detail label="Dates">
          {`From ${formatDay(medication.startDate)}${
            medication.endDate ? ` to ${formatDay(medication.endDate)}` : ""
          }`}
        </Detail>
        <Detail label="Instructions">{medication.instructions}</Detail>
        <Detail label="Prescribed by">{medication.prescribedBy}</Detail>
        {!isActive && (
          <Detail label="Stopped">
            {[formatDay(medication.stoppedAt), medication.stopReason]
              .filter(Boolean)
              .join(". ")}
          </Detail>
        )}
      </dl>

      <p className="text-xs text-muted-foreground">
        Added by {medication.createdBy.name}, {formatDateTime(medication.createdAt)}
      </p>
    </li>
  );
}
