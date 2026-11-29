import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import {
  LateEntryFields,
  SelectField,
  TextareaField,
  emptyLateEntry,
  lateEntryPayload,
} from "@/components/care/fields";
import { PatientPicker } from "@/components/care/records/PatientPicker";
import { useCreateRecordMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IIncident, IncidentType } from "@/types/care";

export const INCIDENT_TYPES: Array<{ value: IncidentType; label: string }> = [
  { value: "fall", label: "Fall" },
  { value: "medication_error", label: "Medication error" },
  { value: "injury", label: "Injury" },
  { value: "complaint", label: "Complaint" },
  { value: "other", label: "Other" },
];

const SEVERITIES: Array<{ value: IIncident["severity"]; label: string }> = [
  { value: "minor", label: "Minor: no harm" },
  { value: "moderate", label: "Moderate: needed attention" },
  { value: "serious", label: "Serious: needed urgent help" },
];

interface IncidentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Leave out to let the person pick the patient in the form.
  patientId?: string;
}

export function IncidentDialog({ open, onOpenChange, patientId }: IncidentDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [patient, setPatient] = useState(patientId ?? "");
  const [incidentType, setIncidentType] = useState<IncidentType | "">("");
  const [severity, setSeverity] = useState<IIncident["severity"] | "">("");
  const [description, setDescription] = useState("");
  const [actionTaken, setActionTaken] = useState("");
  const [lateEntry, setLateEntry] = useState(emptyLateEntry);

  useEffect(() => {
    if (!open) return;
    setPatient(patientId ?? "");
    setIncidentType("");
    setSeverity("");
    setDescription("");
    setActionTaken("");
    setLateEntry(emptyLateEntry());
  }, [open, patientId]);

  const submit = async () => {
    if (!patient || !incidentType || !severity || !description.trim())
      return toast.error("Choose the patient, type and severity, and say what happened");
    if (lateEntry.isLateEntry && !lateEntry.occurredAt)
      return toast.error("Enter when the incident happened");

    try {
      await createRecord({
        patientId: patient,
        kind: "incident",
        incidentType,
        severity,
        description,
        actionTaken: actionTaken || undefined,
        ...lateEntryPayload(lateEntry),
      }).unwrap();

      toast.success("Incident reported. The manager has been alerted.");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not report the incident");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Report an incident"
      description="The manager is alerted as soon as you send this."
      submitLabel="Report incident"
      isLoading={isLoading}
      onSubmit={submit}
    >
      {!patientId && <PatientPicker value={patient} onChange={setPatient} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          label="What kind of incident"
          value={incidentType}
          onChange={setIncidentType}
          options={INCIDENT_TYPES}
        />
        <SelectField
          label="How serious"
          value={severity}
          onChange={setSeverity}
          options={SEVERITIES}
        />
      </div>
      <TextareaField
        label="What happened"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
      />
      <TextareaField
        label="What you did about it"
        rows={2}
        value={actionTaken}
        onChange={(event) => setActionTaken(event.target.value)}
      />
      <LateEntryFields value={lateEntry} onChange={setLateEntry} />
    </FormDialog>
  );
}
