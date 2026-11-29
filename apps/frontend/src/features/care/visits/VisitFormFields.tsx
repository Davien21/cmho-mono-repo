import { Input } from "@/components/ui/input";
import { SelectField } from "@/components/care/fields";
import { useGetAssignableStaffQuery } from "@/store/care-slice";
import { careRoleLabel, humanize } from "@/lib/care";
import { IStaffRef } from "@/types/care";

import { VisitFormValue } from "./visit-helpers";

const VISIT_LENGTHS = [30, 45, 60, 90, 120];

const lengthLabel = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return [
    hours ? `${hours} ${hours === 1 ? "hour" : "hours"}` : "",
    rest ? `${rest} minutes` : "",
  ]
    .filter(Boolean)
    .join(" ");
};

interface VisitFormFieldsProps {
  value: VisitFormValue;
  onChange: (value: VisitFormValue) => void;
  // The staff member already on the visit, kept as a choice even if they can
  // no longer be picked for new visits.
  currentStaff?: IStaffRef;
}

export function VisitFormFields({ value, onChange, currentStaff }: VisitFormFieldsProps) {
  const { data } = useGetAssignableStaffQuery();
  const assignable = data?.data ?? [];

  const staffOptions = assignable.map((member) => {
    const availability = member.staff?.availability ?? "available";

    return {
      value: member._id,
      label: `${member.name} · ${careRoleLabel({
        roles: member.roles,
        isSuperAdmin: false,
      })} · ${humanize(availability)}`,
      disabled: availability !== "available" && member._id !== currentStaff?._id,
    };
  });
  if (currentStaff && !assignable.some((member) => member._id === currentStaff._id))
    staffOptions.unshift({
      value: currentStaff._id,
      label: currentStaff.name,
      disabled: false,
    });

  const lengths = VISIT_LENGTHS.includes(value.length)
    ? VISIT_LENGTHS
    : [...VISIT_LENGTHS, value.length].sort((a, b) => a - b);

  return (
    <>
      <SelectField
        label="Staff member"
        value={value.staff}
        onChange={(staff) => onChange({ ...value, staff })}
        placeholder="Choose a nurse or caregiver"
        hint="Staff who are unavailable or on leave cannot be chosen."
        options={staffOptions}
      />
      <div className="grid grid-cols-2 gap-3">
        <Input
          type="date"
          label="Date"
          value={value.date}
          onChange={(event) => onChange({ ...value, date: event.target.value })}
        />
        <Input
          type="time"
          label="Start time"
          value={value.time}
          onChange={(event) => onChange({ ...value, time: event.target.value })}
        />
      </div>
      <SelectField
        label="Length"
        value={String(value.length)}
        onChange={(length) => onChange({ ...value, length: Number(length) })}
        options={lengths.map((minutes) => ({
          value: String(minutes),
          label: lengthLabel(minutes),
        }))}
      />
      <Input
        label="Purpose"
        placeholder="For example: wound dressing and vital signs"
        value={value.purpose}
        onChange={(event) => onChange({ ...value, purpose: event.target.value })}
      />
    </>
  );
}
