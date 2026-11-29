import { ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, CircleCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/care/FormDialog";
import { DetailRow, VisitStatusBadge } from "@/components/care/display";
import {
  formatDateTime,
  formatWeekday,
  fullName,
  mapsLink,
  useCareUser,
} from "@/lib/care";
import { formatTimeAgo } from "@/lib/utils";
import { IVisit } from "@/types/care";

import { CheckInStep, CheckOutStep } from "./CheckInOut";
import {
  CancelVisitStep,
  ChangeVisitStep,
  CompleteVisitStep,
} from "./ManageVisitSteps";
import { VisitStep, hasNotStarted, visitTimeRange } from "./visit-helpers";

const TITLES: Record<VisitStep, string> = {
  details: "Visit details",
  change: "Change visit",
  cancel: "Cancel visit",
  complete: "Mark as completed",
  checkIn: "Check in",
  checkOut: "Check out",
  done: "Visit completed",
};

interface VisitDialogProps {
  visit?: IVisit;
  step: VisitStep;
  onStepChange: (step: VisitStep) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function VisitDialog({
  visit,
  step,
  onStepChange,
  open,
  onOpenChange,
}: VisitDialogProps) {
  const close = () => onOpenChange(false);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={TITLES[step]}
      description={
        visit &&
        `${fullName(visit.patient)} · ${formatWeekday(visit.scheduledStart)}, ${visitTimeRange(visit)}`
      }
    >
      {visit && (
        <>
          {step !== "details" && step !== "done" && (
            <button
              type="button"
              onClick={() => onStepChange("details")}
              className="inline-flex items-center gap-1 text-sm font-medium text-blue-600"
            >
              <ArrowLeft className="size-4" />
              Visit details
            </button>
          )}

          {step === "details" && <VisitDetails visit={visit} onStepChange={onStepChange} />}
          {step === "change" && <ChangeVisitStep visit={visit} onDone={close} />}
          {step === "cancel" && <CancelVisitStep visit={visit} onDone={close} />}
          {step === "complete" && <CompleteVisitStep visit={visit} onDone={close} />}
          {step === "checkIn" && <CheckInStep visit={visit} onDone={close} />}
          {step === "checkOut" && (
            <CheckOutStep visit={visit} onDone={() => onStepChange("done")} />
          )}
          {step === "done" && <CompletedStep visit={visit} />}
        </>
      )}
    </FormDialog>
  );
}

const linkClass = "font-medium text-blue-600 hover:underline";

interface VisitDetailsProps {
  visit: IVisit;
  onStepChange: (step: VisitStep) => void;
}

function VisitDetails({ visit, onStepChange }: VisitDetailsProps) {
  const { user, isManager } = useCareUser();
  const isMine = visit.staff?._id === user?._id;
  const { checkIn, checkOut } = visit;

  return (
    <>
      {isMine && hasNotStarted(visit) && (
        <Button
          type="button"
          size="lg"
          className="w-full"
          onClick={() => onStepChange("checkIn")}
        >
          Check in
        </Button>
      )}
      {isMine && visit.status === "in_progress" && (
        <div className="space-y-2">
          {checkIn && (
            <p className="text-sm text-gray-600">
              You checked in {formatTimeAgo(checkIn.at)}.
            </p>
          )}
          <Button
            type="button"
            size="lg"
            className="w-full"
            onClick={() => onStepChange("checkOut")}
          >
            Check out
          </Button>
        </div>
      )}

      <dl className="space-y-3">
        <DetailRow label="Status">
          <VisitStatusBadge status={visit.status} />
        </DetailRow>
        <DetailRow label="Patient">
          <Link to={`/care/patients/${visit.patient._id}`} className={linkClass}>
            {fullName(visit.patient)}
          </Link>{" "}
          <span className="text-muted-foreground">{visit.patient.patientNumber}</span>
        </DetailRow>
        <DetailRow label="Address">{visit.patient.address}</DetailRow>
        <DetailRow label="When">
          {formatWeekday(visit.scheduledStart)}, {visitTimeRange(visit)}
        </DetailRow>
        <DetailRow label="Staff member">{visit.staff?.name}</DetailRow>
        <DetailRow label="Purpose">{visit.purpose}</DetailRow>
        {visit.cancelReason && (
          <DetailRow label="Why it was cancelled">{visit.cancelReason}</DetailRow>
        )}
        {visit.manualNote && (
          <DetailRow label="Marked as completed by a manager">
            {visit.manualNote}
          </DetailRow>
        )}
        <DetailRow label="Scheduled by">{visit.createdBy.name}</DetailRow>
      </dl>

      {checkIn && (
        <DetailSection title="Check-in">
          <DetailRow label="Time">{formatDateTime(checkIn.at)}</DetailRow>
          <DetailRow label="How">
            {checkIn.method === "code" ? "Patient's code" : "GPS location"}
          </DetailRow>
          {checkIn.codeFailureReason && (
            <DetailRow label="Why the code was not used">
              {checkIn.codeFailureReason}
            </DetailRow>
          )}
          {checkIn.location && (
            <DetailRow label="Location">
              <MapLink href={mapsLink(checkIn.location)} />
            </DetailRow>
          )}
        </DetailSection>
      )}

      {checkOut && (
        <DetailSection title="Check-out">
          <DetailRow label="Time">{formatDateTime(checkOut.at)}</DetailRow>
          <DetailRow label="Location">
            {checkOut.location ? (
              <MapLink href={mapsLink(checkOut.location)} />
            ) : (
              ["Not recorded", checkOut.locationError].filter(Boolean).join(": ")
            )}
          </DetailRow>
          <DetailRow label="Signed by">
            {checkOut.signerName} ({checkOut.signerRelationship})
          </DetailRow>
          <DetailRow label="Signature">
            <img
              src={checkOut.signature}
              alt={`Signature of ${checkOut.signerName}`}
              className="h-24 max-w-full rounded-md border bg-white object-contain"
            />
          </DetailRow>
        </DetailSection>
      )}

      {isManager && visit.status !== "completed" && visit.status !== "cancelled" && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {visit.status === "scheduled" && (
            <Button type="button" variant="outline" onClick={() => onStepChange("change")}>
              Change
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => onStepChange("complete")}>
            Mark as completed
          </Button>
          {hasNotStarted(visit) && (
            <Button
              type="button"
              variant="outline"
              className="text-red-700 hover:text-red-800"
              onClick={() => onStepChange("cancel")}
            >
              Cancel visit
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      <dl className="space-y-3">{children}</dl>
    </section>
  );
}

function MapLink({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={linkClass}>
      Open in maps
    </a>
  );
}

function CompletedStep({ visit }: { visit: IVisit }) {
  const { isNurse, isCaregiver } = useCareUser();
  const record = `/care/patients/${visit.patient._id}`;
  const next = isNurse
    ? { to: `${record}?tab=notes`, label: "Write the nursing note" }
    : isCaregiver
      ? { to: `${record}?tab=checklist`, label: "Fill in the daily checklist" }
      : { to: record, label: "Open the patient's record" };

  return (
    <div className="space-y-4 py-4 text-center">
      <CircleCheck className="mx-auto size-12 text-green-600" />
      <div>
        <p className="font-semibold text-gray-900">
          You have checked out of the visit to {fullName(visit.patient)}
        </p>
        <p className="mt-1 text-sm text-gray-600">
          Now record the care you gave while it is fresh.
        </p>
      </div>
      <Button asChild size="lg" className="w-full">
        <Link to={next.to}>{next.label}</Link>
      </Button>
    </div>
  );
}
