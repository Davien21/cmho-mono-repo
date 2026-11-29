import { SelectField } from "@/components/care/fields";
import { useGetPatientNamesQuery } from "@/store/care-slice";
import { fullName } from "@/lib/care";

interface PatientPickerProps {
  value: string;
  onChange: (patientId: string) => void;
  error?: string;
}

// Lists the patients this person may record for: all of them for a manager,
// their assigned patients for a nurse or caregiver.
export function PatientPicker({ value, onChange, error }: PatientPickerProps) {
  const { data } = useGetPatientNamesQuery();
  const patients = (data?.data ?? []).filter((patient) => patient.status === "active");

  return (
    <SelectField
      label="Patient"
      value={value}
      onChange={onChange}
      error={error}
      placeholder="Choose a patient"
      options={patients.map((patient) => ({
        value: patient._id,
        label: `${fullName(patient)} (${patient.patientNumber})`,
      }))}
    />
  );
}
