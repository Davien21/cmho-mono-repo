import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { TextareaField } from "@/components/care/fields";
import {
  useDischargePatientMutation,
  useReadmitPatientMutation,
} from "@/store/care-slice";
import { fullName } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IPatient } from "@/types/care";

interface PatientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patient: IPatient;
}

export function DischargeDialog({ open, onOpenChange, patient }: PatientDialogProps) {
  const [dischargePatient, { isLoading }] = useDischargePatientMutation();
  const [reason, setReason] = useState("");
  const [summary, setSummary] = useState("");
  const [reasonError, setReasonError] = useState("");

  useEffect(() => {
    if (!open) return;
    setReason("");
    setSummary("");
    setReasonError("");
  }, [open]);

  const submit = async () => {
    if (!reason.trim()) return setReasonError("Say why the patient is being discharged");

    try {
      await dischargePatient({
        id: patient._id,
        reason: reason.trim(),
        summary: summary.trim() || undefined,
      }).unwrap();

      toast.success(`${fullName(patient)} has been discharged`);
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not discharge the patient");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Discharge ${fullName(patient)}`}
      submitLabel="Discharge patient"
      submitVariant="destructive"
      isLoading={isLoading}
      submitDisabled={isLoading}
      onSubmit={submit}
    >
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        <p className="font-medium">What happens when you discharge</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>The full record is kept and can still be read.</li>
          <li>Upcoming visits are cancelled.</li>
          <li>Medications are stopped.</li>
          <li>No new care can be recorded unless the patient is readmitted.</li>
        </ul>
      </div>

      <TextareaField
        label="Reason for discharge"
        placeholder="For example: recovered, moved to hospital, family request"
        rows={2}
        value={reason}
        error={reasonError}
        onChange={(event) => {
          setReason(event.target.value);
          setReasonError("");
        }}
      />
      <TextareaField
        label="Discharge summary (optional)"
        hint="How the patient was at the end of care, and any advice given to the family."
        rows={4}
        value={summary}
        onChange={(event) => setSummary(event.target.value)}
      />
    </FormDialog>
  );
}

export function ReadmitDialog({ open, onOpenChange, patient }: PatientDialogProps) {
  const [readmitPatient, { isLoading }] = useReadmitPatientMutation();

  const submit = async () => {
    try {
      await readmitPatient(patient._id).unwrap();
      toast.success(`${fullName(patient)} is receiving care again`);
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not readmit the patient");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Readmit ${fullName(patient)}?`}
      submitLabel="Readmit patient"
      isLoading={isLoading}
      submitDisabled={isLoading}
      onSubmit={submit}
    >
      <p className="text-sm text-gray-700">
        The patient goes back on the list of people receiving care, and staff
        can record care again.
      </p>
      <p className="text-sm text-gray-700">
        Visits that were cancelled and medications that were stopped at
        discharge do not come back. Schedule new visits and add the current
        medications after readmitting.
      </p>
    </FormDialog>
  );
}
