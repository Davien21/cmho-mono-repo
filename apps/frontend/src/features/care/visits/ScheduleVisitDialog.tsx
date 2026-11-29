import { useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { PatientPicker } from "@/components/care/records/PatientPicker";
import { useScheduleVisitMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";

import { VisitFormFields } from "./VisitFormFields";
import { newVisitForm, visitTimes } from "./visit-helpers";

interface ScheduleVisitDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  day: Date;
}

export function ScheduleVisitDialog({ open, onOpenChange, day }: ScheduleVisitDialogProps) {
  const [scheduleVisit, { isLoading }] = useScheduleVisitMutation();
  const [patient, setPatient] = useState("");
  const [form, setForm] = useState(() => newVisitForm(day));

  useEffect(() => {
    if (!open) return;
    setPatient("");
    setForm(newVisitForm(day));
  }, [open, day]);

  const submit = async () => {
    if (!patient || !form.staff || !form.date || !form.time)
      return toast.error("Choose the patient, the staff member, the date and the start time");

    try {
      await scheduleVisit({
        patient,
        staff: form.staff,
        ...visitTimes(form),
        purpose: form.purpose.trim() || undefined,
      }).unwrap();

      toast.success("Visit scheduled");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not schedule the visit");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Schedule visit"
      description="The staff member sees the visit on their own list straight away."
      submitLabel="Schedule visit"
      isLoading={isLoading}
      onSubmit={submit}
    >
      <PatientPicker value={patient} onChange={setPatient} />
      <VisitFormFields value={form} onChange={setForm} />
    </FormDialog>
  );
}
