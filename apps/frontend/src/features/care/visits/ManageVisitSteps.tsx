import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { TextareaField } from "@/components/care/fields";
import { useUpdateVisitMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IVisit } from "@/types/care";

import { VisitFormFields } from "./VisitFormFields";
import { visitFormFrom, visitTimes } from "./visit-helpers";

interface StepProps {
  visit: IVisit;
  onDone: () => void;
}

export function ChangeVisitStep({ visit, onDone }: StepProps) {
  const [updateVisit, { isLoading }] = useUpdateVisitMutation();
  const [form, setForm] = useState(() => visitFormFrom(visit));

  const save = async () => {
    if (!form.staff || !form.date || !form.time)
      return toast.error("Choose the staff member, the date and the start time");

    try {
      await updateVisit({
        id: visit._id,
        staff: form.staff === visit.staff?._id ? undefined : form.staff,
        ...visitTimes(form),
        purpose: form.purpose.trim(),
      }).unwrap();

      toast.success("Visit changed");
      onDone();
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not change the visit");
    }
  };

  return (
    <>
      <VisitFormFields value={form} onChange={setForm} currentStaff={visit.staff} />
      <Button type="submit" className="w-full" isLoading={isLoading} onClick={save}>
        Save changes
      </Button>
    </>
  );
}

export function CancelVisitStep({ visit, onDone }: StepProps) {
  const [updateVisit, { isLoading }] = useUpdateVisitMutation();
  const [reason, setReason] = useState("");

  const cancel = async () => {
    if (!reason.trim()) return toast.error("Say why the visit is cancelled");

    try {
      await updateVisit({
        id: visit._id,
        status: "cancelled",
        cancelReason: reason.trim(),
      }).unwrap();

      toast.success("Visit cancelled");
      onDone();
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not cancel the visit");
    }
  };

  return (
    <>
      <TextareaField
        label="Why is this visit cancelled?"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button
        type="submit"
        variant="destructive"
        className="w-full"
        isLoading={isLoading}
        onClick={cancel}
      >
        Cancel visit
      </Button>
    </>
  );
}

export function CompleteVisitStep({ visit, onDone }: StepProps) {
  const [updateVisit, { isLoading }] = useUpdateVisitMutation();
  const [note, setNote] = useState("");

  const complete = async () => {
    if (!note.trim()) return toast.error("Say how you know the visit took place");

    try {
      await updateVisit({
        id: visit._id,
        status: "completed",
        manualNote: note.trim(),
      }).unwrap();

      toast.success("Visit marked as completed");
      onDone();
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not mark the visit as completed");
    }
  };

  return (
    <>
      <p className="text-sm text-gray-600">
        Use this for a visit that took place but was recorded on paper, without a
        check-in or check-out in the portal.
      </p>
      <TextareaField
        label="How do you know the visit took place?"
        placeholder="For example: the signed paper visit sheet was handed in"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <Button type="submit" className="w-full" isLoading={isLoading} onClick={complete}>
        Mark as completed
      </Button>
    </>
  );
}
