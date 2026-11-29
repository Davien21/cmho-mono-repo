import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { SelectField, TagInput, TextareaField } from "@/components/care/fields";
import { PatientPicker } from "@/components/care/records/PatientPicker";
import { useCreateRecordMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IHandover } from "@/types/care";

const SHIFTS: Array<{ value: IHandover["shift"]; label: string }> = [
  { value: "morning", label: "Morning" },
  { value: "afternoon", label: "Afternoon" },
  { value: "night", label: "Night" },
];

const currentShift = (): IHandover["shift"] => {
  const hour = new Date().getHours();
  if (hour < 14) return "morning";
  return hour < 21 ? "afternoon" : "night";
};

interface HandoverDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Leave out to let the person pick the patient in the form.
  patientId?: string;
}

export function HandoverDialog({ open, onOpenChange, patientId }: HandoverDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [patient, setPatient] = useState(patientId ?? "");
  const [shift, setShift] = useState<IHandover["shift"]>(currentShift);
  const [updates, setUpdates] = useState("");
  const [completedTasks, setCompletedTasks] = useState<string[]>([]);
  const [pendingTasks, setPendingTasks] = useState<string[]>([]);
  const [importantNotes, setImportantNotes] = useState("");

  useEffect(() => {
    if (!open) return;
    setPatient(patientId ?? "");
    setShift(currentShift());
    setUpdates("");
    setCompletedTasks([]);
    setPendingTasks([]);
    setImportantNotes("");
  }, [open, patientId]);

  const submit = async () => {
    if (!patient || !updates.trim())
      return toast.error("Choose the patient and write an update");

    try {
      await createRecord({
        patientId: patient,
        kind: "handover",
        shift,
        updates,
        completedTasks,
        pendingTasks,
        importantNotes: importantNotes || undefined,
      }).unwrap();

      toast.success("Handover saved for the next staff member");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not save the handover");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Shift handover"
      description="What the next staff member needs to know."
      submitLabel="Save handover"
      isLoading={isLoading}
      onSubmit={submit}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {!patientId && <PatientPicker value={patient} onChange={setPatient} />}
        <SelectField label="Your shift" value={shift} onChange={setShift} options={SHIFTS} />
      </div>
      <TextareaField
        label="Updates"
        placeholder="How the patient has been during your shift"
        value={updates}
        onChange={(event) => setUpdates(event.target.value)}
      />
      <TagInput
        label="Tasks completed"
        placeholder="For example: morning bath"
        values={completedTasks}
        onChange={setCompletedTasks}
      />
      <TagInput
        label="Tasks still to do"
        placeholder="For example: reposition at 2pm"
        values={pendingTasks}
        onChange={setPendingTasks}
      />
      <TextareaField
        label="Important notes"
        rows={2}
        value={importantNotes}
        onChange={(event) => setImportantNotes(event.target.value)}
      />
    </FormDialog>
  );
}
