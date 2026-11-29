import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Input } from "@/components/ui/input";
import { FormDialog } from "@/components/care/FormDialog";
import { SelectField } from "@/components/care/fields";
import { useSetStaffAvailabilityMutation } from "@/store/care-slice";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { toDayString } from "@/lib/care";
import { IStaff, StaffAvailability } from "@/types/care";

const OPTIONS: Array<{ value: StaffAvailability; label: string }> = [
  { value: "available", label: "Available" },
  { value: "unavailable", label: "Unavailable" },
  { value: "on_leave", label: "On leave" },
];

interface AvailabilityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staff: IStaff;
  // Called when visits already scheduled for them now need someone else.
  onVisitsNeedCover: (staff: IStaff, upcomingVisits: number) => void;
}

export function AvailabilityDialog({
  open,
  onOpenChange,
  staff,
  onVisitsNeedCover,
}: AvailabilityDialogProps) {
  const [setStaffAvailability, { isLoading }] = useSetStaffAvailabilityMutation();
  const [availability, setAvailability] = useState<StaffAvailability>("available");
  const [note, setNote] = useState("");
  const [leaveUntil, setLeaveUntil] = useState("");

  useEffect(() => {
    if (!open) return;
    setAvailability(staff.staff?.availability ?? "available");
    setNote(staff.staff?.availabilityNote ?? "");
    setLeaveUntil(staff.staff?.leaveUntil?.slice(0, 10) ?? "");
  }, [open, staff]);

  const submit = async () => {
    try {
      const result = await setStaffAvailability({
        id: staff._id,
        availability,
        note: note.trim() || undefined,
        leaveUntil: availability === "on_leave" && leaveUntil ? leaveUntil : null,
      }).unwrap();

      toast.success(`${staff.name}'s availability has been updated`);
      onOpenChange(false);
      if (result.data.upcomingVisits > 0)
        onVisitsNeedCover(staff, result.data.upcomingVisits);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error) || "Could not update the availability");
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Set availability"
      description={`${staff.name} can only be given new patients and visits while available.`}
      isLoading={isLoading}
      onSubmit={submit}
    >
      <SelectField
        label="Availability"
        value={availability}
        onChange={setAvailability}
        options={OPTIONS}
      />
      {availability === "on_leave" && (
        <Input
          type="date"
          label="On leave until"
          min={toDayString()}
          value={leaveUntil}
          onChange={(event) => setLeaveUntil(event.target.value)}
        />
      )}
      <Input
        label="Note (optional)"
        placeholder="For example: off sick"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
    </FormDialog>
  );
}
