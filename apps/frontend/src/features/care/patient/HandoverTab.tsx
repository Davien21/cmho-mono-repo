import { useState } from "react";
import { ArrowRightLeft, CheckCheck, Plus } from "lucide-react";
import { toast } from "sonner";

import { HandoverDialog } from "@/components/care/records/HandoverDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Detail,
  RecordCard,
  RecordList,
  TabIntro,
  usePatientRecords,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import { useAcknowledgeHandoverMutation } from "@/store/care-slice";
import { formatDateTime, humanize, useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IHandover } from "@/types/care";

export function HandoverTab({ patient }: PatientTabProps) {
  const { user } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "handover"
  );
  const [isWriting, setIsWriting] = useState(false);
  const [acknowledgeHandover, { isLoading: isConfirming }] =
    useAcknowledgeHandoverMutation();

  const confirm = async (handover: IHandover) => {
    try {
      await acknowledgeHandover(handover._id).unwrap();
      toast.success("Handover confirmed as read");
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not confirm the handover"));
    }
  };

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite
        text="What each staff member passes on to the next at the end of a shift."
      >
        <Button onClick={() => setIsWriting(true)}>
          <Plus />
          Write handover
        </Button>
      </TabIntro>

      <RecordList
        records={records}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        empty={{
          icon: ArrowRightLeft,
          title: "No handovers yet",
          description: "Write one at the end of your shift for whoever comes next.",
        }}
      >
        {(handover) => (
          <HandoverCard
            handover={handover}
            isConfirming={isConfirming}
            onConfirm={
              user && handover.author.id !== user._id
                ? () => confirm(handover)
                : undefined
            }
          />
        )}
      </RecordList>

      <HandoverDialog
        open={isWriting}
        onOpenChange={setIsWriting}
        patientId={patient._id}
      />
    </div>
  );
}

function TaskList({ tasks }: { tasks: string[] }) {
  if (tasks.length === 0) return null;

  return (
    <ul className="list-disc space-y-0.5 pl-4">
      {tasks.map((task, index) => (
        <li key={index}>{task}</li>
      ))}
    </ul>
  );
}

interface HandoverCardProps {
  handover: IHandover;
  isConfirming: boolean;
  // Left out for the person who wrote the handover: the next staff member confirms it.
  onConfirm?: () => void;
}

function HandoverCard({ handover, isConfirming, onConfirm }: HandoverCardProps) {
  return (
    <RecordCard
      record={handover}
      aside={<Badge variant="info">{humanize(handover.shift)} shift</Badge>}
    >
      {handover.importantNotes && (
        <p className="whitespace-pre-line rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="font-semibold">Important:</span> {handover.importantNotes}
        </p>
      )}

      <dl className="space-y-2">
        <Detail label="Updates">{handover.updates}</Detail>
        <Detail label="Tasks completed">
          {handover.completedTasks.length > 0 && (
            <TaskList tasks={handover.completedTasks} />
          )}
        </Detail>
        <Detail label="Still to do">
          {handover.pendingTasks.length > 0 && (
            <TaskList tasks={handover.pendingTasks} />
          )}
        </Detail>
      </dl>

      <div className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
        {handover.acknowledgedAt ? (
          <p className="inline-flex items-center gap-1.5 text-sm text-green-700">
            <CheckCheck className="size-4 shrink-0" />
            Read by {handover.acknowledgedBy?.name},{" "}
            {formatDateTime(handover.acknowledgedAt)}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Not yet confirmed by the next staff member
            </p>
            {onConfirm && (
              <Button
                variant="outline"
                className="h-10 px-4"
                disabled={isConfirming}
                onClick={onConfirm}
              >
                Confirm I have read this
              </Button>
            )}
          </>
        )}
      </div>
    </RecordCard>
  );
}
