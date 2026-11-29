import { useState } from "react";
import { LogOut, Pencil, Phone, UserCheck, Users } from "lucide-react";

import {
  AvailabilityBadge,
  DetailRow,
  SectionCard,
} from "@/components/care/display";
import { PatientFormDialog } from "@/components/care/PatientFormDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ageOf, formatDay, humanize, useCareUser } from "@/lib/care";
import { IPatient } from "@/types/care";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";

import {
  AssignStaffDialog,
  staffRoleLabel,
} from "@/features/care/patient/overview/AssignStaffDialog";
import {
  DischargeDialog,
  ReadmitDialog,
} from "@/features/care/patient/overview/DischargeDialogs";

type OpenDialog = "edit" | "staff" | "discharge" | "readmit" | null;

export function OverviewTab({ patient }: PatientTabProps) {
  const { isManager } = useCareUser();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const close = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const hospital = patient.hospitalDischarge;
  const hasHospitalDetails = !!(
    hospital?.hospital ||
    hospital?.dischargeDate ||
    hospital?.diagnosis ||
    hospital?.notes
  );
  const age = ageOf(patient.dateOfBirth);

  return (
    <div className="space-y-4">
      {patient.discharge && (
        <DischargeBanner
          discharge={patient.discharge}
          onReadmit={isManager ? () => setDialog("readmit") : undefined}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="space-y-4">
          <SectionCard
            title="Registration details"
            action={
              isManager && (
                <Button variant="outline" size="sm" onClick={() => setDialog("edit")}>
                  <Pencil />
                  Edit details
                </Button>
              )
            }
          >
            <dl className="space-y-3">
              <DetailRow label="Date of birth">
                {patient.dobEstimated
                  ? `Not known. About ${age} years old (estimated)`
                  : `${formatDay(patient.dateOfBirth)} (${age} years old)`}
              </DetailRow>
              <DetailRow label="Gender">{humanize(patient.gender)}</DetailRow>
              <DetailRow label="Phone">
                <PhoneLink phone={patient.phone} />
              </DetailRow>
              <DetailRow label="Address">{patient.address}</DetailRow>
            </dl>

            <h3 className="mb-3 mt-5 border-t pt-4 text-sm font-semibold text-gray-900">
              Emergency contact
            </h3>
            <dl className="space-y-3">
              <DetailRow label="Name">{patient.emergencyContact.name}</DetailRow>
              <DetailRow label="Relationship">
                {patient.emergencyContact.relationship}
              </DetailRow>
              <DetailRow label="Phone">
                <PhoneLink phone={patient.emergencyContact.phone} />
              </DetailRow>
            </dl>
          </SectionCard>

          {hasHospitalDetails && (
            <SectionCard title="Hospital discharge information">
              <dl className="space-y-3">
                <DetailRow label="Hospital">{hospital?.hospital}</DetailRow>
                <DetailRow label="Date discharged">
                  {formatDay(hospital?.dischargeDate)}
                </DetailRow>
                <DetailRow label="Diagnosis">{hospital?.diagnosis}</DetailRow>
                <DetailRow label="Instructions">
                  {hospital?.notes && (
                    <span className="whitespace-pre-line">{hospital.notes}</span>
                  )}
                </DetailRow>
              </dl>
            </SectionCard>
          )}
        </div>

        <div className="space-y-4">
          <SectionCard title="Health">
            <dl className="space-y-3">
              <DetailRow label="Reason for care">
                <span className="whitespace-pre-line">{patient.reasonForCare}</span>
              </DetailRow>
              <DetailRow label="Allergies">
                {patient.allergies.length ? (
                  <span className="flex flex-wrap gap-1.5">
                    {patient.allergies.map((allergy) => (
                      <Badge key={allergy} variant="danger">
                        {allergy}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  "None recorded"
                )}
              </DetailRow>
              <DetailRow label="Health conditions">
                {patient.conditions.length ? (
                  <span className="flex flex-wrap gap-1.5">
                    {patient.conditions.map((condition) => (
                      <Badge key={condition}>{condition}</Badge>
                    ))}
                  </span>
                ) : (
                  "None recorded"
                )}
              </DetailRow>
              <DetailRow label="Other health information">
                {patient.healthNotes && (
                  <span className="whitespace-pre-line">{patient.healthNotes}</span>
                )}
              </DetailRow>
            </dl>
          </SectionCard>

          <SectionCard
            title="Assigned staff"
            description="The nurses and caregivers who look after this patient."
            action={
              isManager && (
                <Button variant="outline" size="sm" onClick={() => setDialog("staff")}>
                  <Users />
                  Change assigned staff
                </Button>
              )
            }
            bodyClassName="p-0"
          >
            <AssignedStaffList patient={patient} isManager={isManager} />
          </SectionCard>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          Registered by {patient.createdBy.name} on {formatDay(patient.createdAt)}
        </p>
        {isManager && patient.status === "active" && (
          <Button variant="destructive" onClick={() => setDialog("discharge")}>
            <LogOut />
            Discharge patient
          </Button>
        )}
      </div>

      {isManager && (
        <>
          <PatientFormDialog
            open={dialog === "edit"}
            onOpenChange={close}
            patient={patient}
          />
          <AssignStaffDialog
            open={dialog === "staff"}
            onOpenChange={close}
            patient={patient}
          />
          <DischargeDialog
            open={dialog === "discharge"}
            onOpenChange={close}
            patient={patient}
          />
          <ReadmitDialog
            open={dialog === "readmit"}
            onOpenChange={close}
            patient={patient}
          />
        </>
      )}
    </div>
  );
}

function PhoneLink({ phone }: { phone?: string }) {
  if (!phone) return null;

  return (
    <a href={`tel:${phone}`} className="inline-flex items-center gap-1 text-blue-700">
      <Phone className="size-3.5" />
      {phone}
    </a>
  );
}

interface DischargeBannerProps {
  discharge: NonNullable<IPatient["discharge"]>;
  onReadmit?: () => void;
}

function DischargeBanner({ discharge, onReadmit }: DischargeBannerProps) {
  return (
    <section className="rounded-lg border border-slate-300 bg-slate-100 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="font-semibold text-gray-900">
            Discharged on {formatDay(discharge.at)}
          </h2>
          <p className="text-sm text-gray-600">
            By {discharge.by.name}. The record is kept, but no new care can be
            recorded.
          </p>
        </div>
        {onReadmit && (
          <Button variant="outline" onClick={onReadmit}>
            <UserCheck />
            Readmit patient
          </Button>
        )}
      </div>

      <dl className="mt-3 space-y-3 border-t border-slate-300 pt-3">
        <DetailRow label="Reason">
          <span className="whitespace-pre-line">{discharge.reason}</span>
        </DetailRow>
        <DetailRow label="Discharge summary">
          {discharge.summary && (
            <span className="whitespace-pre-line">{discharge.summary}</span>
          )}
        </DetailRow>
      </dl>
    </section>
  );
}

function AssignedStaffList({ patient, isManager }: PatientTabProps & { isManager: boolean }) {
  const entries = patient.assignedStaff.filter((entry) => entry.staff);

  if (entries.length === 0)
    return (
      <p className="p-4 text-sm text-muted-foreground">
        No staff are assigned yet.
        {isManager && " Assign a nurse or caregiver so they can open this record."}
      </p>
    );

  return (
    <ul className="divide-y">
      {entries.map(({ staff, assignedAt, assignedBy }) => (
        <li key={staff._id} className="space-y-1 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">{staff.name}</span>
            <span className="text-sm text-gray-600">{staffRoleLabel(staff)}</span>
            <AvailabilityBadge availability={staff.staff?.availability} />
          </div>
          {staff.phone && (
            <div className="text-sm">
              <PhoneLink phone={staff.phone} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Assigned {formatDay(assignedAt)} by {assignedBy.name}
          </p>
        </li>
      ))}
    </ul>
  );
}
