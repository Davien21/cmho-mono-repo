import { useEffect, useState } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { toast } from "sonner";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState, LevelBadge, RecordMeta } from "@/components/care/display";
import { TextareaField } from "@/components/care/fields";
import { FormDialog } from "@/components/care/FormDialog";
import { INCIDENT_TYPES, IncidentDialog } from "@/components/care/records/IncidentDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  FilterPills,
  ListSkeleton,
  LoadError,
  Pager,
  PatientLink,
  TextBlock,
  patientRefOf,
} from "@/features/care/manage/shared";
import { useGetRecordsQuery, useReviewIncidentMutation } from "@/store/care-slice";
import { formatDateTime, fullName, humanize, useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { ICareRecord, IIncident } from "@/types/care";

const PAGE_SIZE = 30;

const FILTERS = [
  { value: "open", label: "Open" },
  { value: "reviewed", label: "Reviewed" },
  { value: "", label: "All" },
];

const isIncident = (record: ICareRecord): record is IIncident =>
  record.kind === "incident";

const typeLabel = (incident: IIncident) =>
  INCIDENT_TYPES.find((type) => type.value === incident.incidentType)?.label ??
  humanize(incident.incidentType);

export default function IncidentsPage() {
  const { isManager } = useCareUser();
  const [status, setStatus] = useState("open");
  const [page, setPage] = useState(1);
  const [isReporting, setIsReporting] = useState(false);
  const [reviewing, setReviewing] = useState<IIncident | null>(null);

  const { currentData, isFetching, refetch } = useGetRecordsQuery({
    kind: "incident",
    status: status || undefined,
    page,
    limit: PAGE_SIZE,
  });
  const result = currentData?.data;
  const incidents = (result?.data ?? []).filter(isIncident);

  return (
    <CarePage>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600 sm:text-base">
            {isManager
              ? "Falls, injuries, medication errors and complaints across every patient."
              : "Incidents reported for the patients assigned to you."}
          </p>
          <Button onClick={() => setIsReporting(true)}>
            <Plus />
            Report an incident
          </Button>
        </div>

        <FilterPills
          value={status}
          options={FILTERS}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
        />

        {!result && isFetching ? (
          <ListSkeleton className="h-36" />
        ) : !result ? (
          <LoadError what="the incidents" onRetry={refetch} />
        ) : incidents.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title={
              status === "open"
                ? "No open incidents"
                : status === "reviewed"
                  ? "No reviewed incidents yet"
                  : "No incidents have been reported"
            }
            description={
              status === "open"
                ? "Every reported incident has been reviewed."
                : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {incidents.map((incident) => (
              <IncidentCard
                key={incident._id}
                incident={incident}
                onReview={isManager ? () => setReviewing(incident) : undefined}
              />
            ))}
          </div>
        )}

        {result && (
          <Pager page={page} total={result.total} limit={PAGE_SIZE} onChange={setPage} />
        )}
      </div>

      <IncidentDialog open={isReporting} onOpenChange={setIsReporting} />
      <ReviewDialog incident={reviewing} onClose={() => setReviewing(null)} />
    </CarePage>
  );
}

interface IncidentCardProps {
  incident: IIncident;
  onReview?: () => void;
}

function IncidentCard({ incident, onReview }: IncidentCardProps) {
  const patient = patientRefOf(incident.patient);
  const isOpen = incident.incidentStatus === "open";

  return (
    <article className="space-y-3 rounded-lg border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-gray-900">{typeLabel(incident)}</h3>
        <LevelBadge level={incident.severity} />
        <Badge variant={isOpen ? "warning" : "success"}>
          {isOpen ? "Open" : "Reviewed"}
        </Badge>
      </div>

      {patient && (
        <p className="text-sm text-gray-600">
          Patient:{" "}
          <PatientLink id={patient._id} name={fullName(patient)} tab="incidents" />{" "}
          <span className="text-xs text-muted-foreground">{patient.patientNumber}</span>
        </p>
      )}

      <TextBlock label="What happened">{incident.description}</TextBlock>
      <TextBlock label="Action taken">
        {incident.actionTaken || "None recorded"}
      </TextBlock>

      <RecordMeta
        author={incident.author}
        occurredAt={incident.occurredAt}
        createdAt={incident.createdAt}
        isLateEntry={incident.isLateEntry}
        lateReason={incident.lateReason}
      />

      {!isOpen && (
        <div className="rounded-md border bg-slate-50 px-3 py-2">
          <p className="text-xs font-medium text-muted-foreground">
            Reviewed
            {incident.reviewedBy ? ` by ${incident.reviewedBy.name}` : ""}
            {incident.reviewedAt ? `, ${formatDateTime(incident.reviewedAt)}` : ""}
          </p>
          {incident.reviewNotes && (
            <p className="mt-0.5 whitespace-pre-line text-sm text-gray-900">
              {incident.reviewNotes}
            </p>
          )}
        </div>
      )}

      {isOpen && onReview && (
        <Button variant="outline" className="w-full sm:w-auto" onClick={onReview}>
          Review
        </Button>
      )}
    </article>
  );
}

interface ReviewDialogProps {
  incident: IIncident | null;
  onClose: () => void;
}

function ReviewDialog({ incident, onClose }: ReviewDialogProps) {
  const [reviewIncident, { isLoading }] = useReviewIncidentMutation();
  const [notes, setNotes] = useState("");
  const patient = incident ? patientRefOf(incident.patient) : null;

  useEffect(() => {
    setNotes("");
  }, [incident?._id]);

  const submit = async () => {
    if (!incident) return;
    if (!notes.trim()) return toast.error("Write your review notes");

    try {
      await reviewIncident({ id: incident._id, notes: notes.trim() }).unwrap();
      toast.success("Incident reviewed");
      onClose();
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save the review");
    }
  };

  return (
    <FormDialog
      open={!!incident}
      onOpenChange={(open) => !open && onClose()}
      title="Review incident"
      description={
        incident
          ? [typeLabel(incident), patient ? fullName(patient) : ""]
              .filter(Boolean)
              .join(" · ")
          : undefined
      }
      submitLabel="Mark as reviewed"
      isLoading={isLoading}
      onSubmit={submit}
    >
      {incident && <TextBlock label="What happened">{incident.description}</TextBlock>}
      <TextareaField
        label="Review notes"
        hint="What you found and what happens next. Staff who can see this patient can read it."
        rows={4}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />
    </FormDialog>
  );
}
