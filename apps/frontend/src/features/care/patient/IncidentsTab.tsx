import { useState } from "react";
import { Plus, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { LevelBadge } from "@/components/care/display";
import { IncidentDialog } from "@/components/care/records/IncidentDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Detail,
  ReasonDialog,
  RecordCard,
  RecordList,
  TabIntro,
  usePatientRecords,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import { useReviewIncidentMutation } from "@/store/care-slice";
import { formatDateTime, humanize, useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IIncident } from "@/types/care";

export function IncidentsTab({ patient }: PatientTabProps) {
  const { isManager } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "incident"
  );
  const [isReporting, setIsReporting] = useState(false);
  const [reviewing, setReviewing] = useState<IIncident>();
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewIncident, { isLoading: isSavingReview }] = useReviewIncidentMutation();

  const review = async (incident: IIncident, notes: string) => {
    try {
      await reviewIncident({ id: incident._id, notes }).unwrap();
      toast.success("Incident marked as reviewed");
      setIsReviewOpen(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not save the review"));
    }
  };

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite
        text="Falls, injuries, medication errors and complaints, and what was done about them."
      >
        <Button onClick={() => setIsReporting(true)}>
          <Plus />
          Report incident
        </Button>
      </TabIntro>

      <RecordList
        records={records}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        empty={{
          icon: ShieldAlert,
          title: "No incidents reported",
          description: "Report a fall, injury, medication error or complaint as soon as it happens.",
        }}
      >
        {(incident) => (
          <IncidentCard
            incident={incident}
            onReview={
              isManager
                ? () => {
                    setReviewing(incident);
                    setIsReviewOpen(true);
                  }
                : undefined
            }
          />
        )}
      </RecordList>

      <IncidentDialog
        open={isReporting}
        onOpenChange={setIsReporting}
        patientId={patient._id}
      />

      {reviewing && (
        <ReasonDialog
          open={isReviewOpen}
          onOpenChange={setIsReviewOpen}
          title="Review incident"
          description={`${humanize(reviewing.incidentType)} reported by ${
            reviewing.author.name
          }, ${formatDateTime(reviewing.occurredAt)}.`}
          label="Review notes"
          placeholder="What you found and what happens next"
          submitLabel="Mark as reviewed"
          isLoading={isSavingReview}
          onSubmit={(notes) => review(reviewing, notes)}
        />
      )}
    </div>
  );
}

interface IncidentCardProps {
  incident: IIncident;
  // Managers only.
  onReview?: () => void;
}

function IncidentCard({ incident, onReview }: IncidentCardProps) {
  const isOpen = incident.incidentStatus === "open";

  return (
    <RecordCard
      record={incident}
      aside={
        <div className="flex flex-wrap gap-1.5">
          <LevelBadge level={incident.severity} />
          <Badge variant={isOpen ? "warning" : "primary"}>
            {isOpen ? "Open" : "Reviewed"}
          </Badge>
        </div>
      }
    >
      <p className="font-semibold text-gray-900">{humanize(incident.incidentType)}</p>

      <dl className="space-y-2">
        <Detail label="What happened">{incident.description}</Detail>
        <Detail label="Action taken">{incident.actionTaken}</Detail>
      </dl>

      {!isOpen && (
        <div className="rounded-md border bg-slate-50 px-3 py-2 text-sm">
          <p className="font-medium text-gray-900">
            Reviewed by {incident.reviewedBy?.name},{" "}
            {formatDateTime(incident.reviewedAt)}
          </p>
          {incident.reviewNotes && (
            <p className="mt-0.5 whitespace-pre-line text-gray-700">
              {incident.reviewNotes}
            </p>
          )}
        </div>
      )}

      {isOpen && onReview && (
        <div className="flex justify-end border-t pt-3">
          <Button variant="outline" className="h-10 px-4" onClick={onReview}>
            Review
          </Button>
        </div>
      )}
    </RecordCard>
  );
}
