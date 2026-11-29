import { CircleCheck } from "lucide-react";
import { toast } from "sonner";

import { RecordMeta } from "@/components/care/display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PatientLink, TextBlock, patientRefOf } from "@/features/care/manage/shared";
import { useAcknowledgeHandoverMutation } from "@/store/care-slice";
import { formatDateTime, fullName } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IHandover } from "@/types/care";

const SHIFTS: Record<IHandover["shift"], string> = {
  morning: "Morning shift",
  afternoon: "Afternoon shift",
  night: "Night shift",
};

interface HandoverCardProps {
  handover: IHandover;
  viewerId?: string;
  // Leaves out the tasks already completed, for the short list on a staff member's day.
  compact?: boolean;
}

export function HandoverCard({ handover, viewerId, compact }: HandoverCardProps) {
  const [acknowledge, { isLoading }] = useAcknowledgeHandoverMutation();
  const patient = patientRefOf(handover.patient);
  const isConfirmed = !!handover.acknowledgedAt;
  const isOwn = handover.author.id === viewerId;

  const handleConfirm = async () => {
    try {
      await acknowledge(handover._id).unwrap();
      toast.success("Handover confirmed as read");
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not confirm the handover");
    }
  };

  return (
    <article className="space-y-3 rounded-lg border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        {patient && (
          <>
            <PatientLink
              id={patient._id}
              name={fullName(patient)}
              tab="handover"
              className="font-semibold"
            />
            <span className="text-xs text-muted-foreground">{patient.patientNumber}</span>
          </>
        )}
        <Badge>{SHIFTS[handover.shift]}</Badge>
      </div>

      <TextBlock label="Updates">{handover.updates}</TextBlock>

      {!compact && handover.completedTasks.length > 0 && (
        <TaskList label="Tasks completed" tasks={handover.completedTasks} />
      )}
      {handover.pendingTasks.length > 0 && (
        <TaskList label="Tasks still to do" tasks={handover.pendingTasks} />
      )}

      {handover.importantNotes && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <p className="text-xs font-semibold">Important</p>
          <p className="whitespace-pre-line">{handover.importantNotes}</p>
        </div>
      )}

      <RecordMeta
        author={handover.author}
        occurredAt={handover.occurredAt}
        createdAt={handover.createdAt}
        isLateEntry={handover.isLateEntry}
        lateReason={handover.lateReason}
      />

      {isConfirmed ? (
        <p className="flex items-center gap-1.5 text-sm text-green-700">
          <CircleCheck className="size-4 shrink-0" />
          <span>
            Confirmed as read
            {handover.acknowledgedBy ? ` by ${handover.acknowledgedBy.name}` : ""},{" "}
            {formatDateTime(handover.acknowledgedAt)}
          </span>
        </p>
      ) : isOwn ? (
        <p className="text-sm text-muted-foreground">
          Nobody has confirmed reading this yet.
        </p>
      ) : (
        <Button
          variant="outline"
          className="w-full sm:w-auto"
          isLoading={isLoading}
          onClick={handleConfirm}
        >
          Confirm I have read this
        </Button>
      )}
    </article>
  );
}

function TaskList({ label, tasks }: { label: string; tasks: string[] }) {
  return (
    <TextBlock label={label}>
      <ul className="list-disc space-y-0.5 pl-5">
        {tasks.map((task) => (
          <li key={task}>{task}</li>
        ))}
      </ul>
    </TextBlock>
  );
}
