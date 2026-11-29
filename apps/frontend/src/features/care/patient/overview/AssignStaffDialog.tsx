import { ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { AvailabilityBadge } from "@/components/care/display";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useGetAssignableStaffQuery,
  useSetPatientAssignmentsMutation,
} from "@/store/care-slice";
import { careRoleLabel, fullName } from "@/lib/care";
import { cn, getRTKQueryErrorMessage } from "@/lib/utils";
import { IPatient, IStaffRef } from "@/types/care";

export const staffRoleLabel = (staff: IStaffRef) =>
  careRoleLabel({ roles: staff.roles, isSuperAdmin: false });

const BLOCKED_REASONS = {
  on_leave: "On leave, so cannot be assigned",
  unavailable: "Unavailable, so cannot be assigned",
};

interface AssignStaffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patient: IPatient;
}

export function AssignStaffDialog({ open, onOpenChange, patient }: AssignStaffDialogProps) {
  const { data, isLoading, isError } = useGetAssignableStaffQuery(undefined, {
    skip: !open,
  });
  const [setAssignments, { isLoading: isSaving }] =
    useSetPatientAssignmentsMutation();
  const [selected, setSelected] = useState<string[]>([]);

  const assigned = patient.assignedStaff
    .filter((entry) => entry.staff)
    .map((entry) => entry.staff);
  const assignedIds = assigned.map((staff) => staff._id);

  useEffect(() => {
    if (!open) return;
    setSelected(
      patient.assignedStaff
        .filter((entry) => entry.staff)
        .map((entry) => entry.staff._id)
    );
  }, [open, patient]);

  const assignable = data?.data ?? [];
  // Someone assigned earlier who has since left the active list can only be removed.
  const noLongerActive = assigned.filter(
    (staff) => !assignable.some((item) => item._id === staff._id)
  );

  const toggle = (id: string, checked: boolean) =>
    setSelected((current) =>
      checked ? [...current, id] : current.filter((item) => item !== id)
    );

  const save = async () => {
    try {
      await setAssignments({ id: patient._id, staffIds: selected }).unwrap();
      toast.success("Assigned staff updated");
      onOpenChange(false);
    } catch (error) {
      toast.error(
        getRTKQueryErrorMessage(error) || "Could not update the assigned staff"
      );
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Change assigned staff"
      description={`Tick the nurses and caregivers who look after ${fullName(patient)}. Only assigned staff can open this record.`}
      isLoading={isSaving}
      submitDisabled={isLoading || isError || isSaving}
      onSubmit={save}
    >
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : isError ? (
        <p className="text-sm text-red-700">
          The staff list could not be loaded. Close this and try again.
        </p>
      ) : assignable.length + noLongerActive.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          There are no nurses or caregivers yet. Add them on the Staff page first.
        </p>
      ) : (
        <>
          <ul className="divide-y rounded-md border">
            {assignable.map((staff) => {
              const availability = staff.staff?.availability || "available";
              const blockedReason =
                availability !== "available" && !assignedIds.includes(staff._id)
                  ? BLOCKED_REASONS[availability]
                  : undefined;

              return (
                <StaffOption
                  key={staff._id}
                  staff={staff}
                  checked={selected.includes(staff._id)}
                  onChange={(checked) => toggle(staff._id, checked)}
                  note={blockedReason}
                  disabled={!!blockedReason}
                  badge={<AvailabilityBadge availability={availability} />}
                />
              );
            })}
            {noLongerActive.map((staff) => (
              <StaffOption
                key={staff._id}
                staff={staff}
                checked={selected.includes(staff._id)}
                onChange={(checked) => toggle(staff._id, checked)}
                note="No longer on the active staff list. Untick to remove."
              />
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {selected.length === 0
              ? "No one is ticked. Only managers will be able to open this record."
              : `${selected.length} ticked`}
          </p>
        </>
      )}
    </FormDialog>
  );
}

interface StaffOptionProps {
  staff: IStaffRef;
  checked: boolean;
  onChange: (checked: boolean) => void;
  note?: string;
  disabled?: boolean;
  badge?: ReactNode;
}

function StaffOption({ staff, checked, onChange, note, disabled, badge }: StaffOptionProps) {
  return (
    <li>
      <label
        className={cn(
          "flex items-start gap-3 px-3 py-3",
          disabled ? "cursor-not-allowed" : "cursor-pointer hover:bg-gray-50"
        )}
      >
        <Checkbox
          checked={checked}
          disabled={disabled}
          onCheckedChange={(value) => onChange(value === true)}
          className="mt-0.5"
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                "text-sm font-medium",
                disabled ? "text-gray-500" : "text-gray-900"
              )}
            >
              {staff.name}
            </span>
            {badge}
          </span>
          <span className="block text-xs text-muted-foreground">
            {staffRoleLabel(staff)}
          </span>
          {note && <span className="mt-0.5 block text-xs text-amber-700">{note}</span>}
        </span>
      </label>
    </li>
  );
}
