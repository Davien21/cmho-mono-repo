import { useEffect, useRef, useState } from "react";
import { Plus, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { Field, SelectField, TextareaField } from "@/components/care/fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAddMedicationMutation } from "@/store/care-slice";
import { toDayString } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";

const ROUTES = [
  "By mouth",
  "Injection",
  "Applied to the skin",
  "Inhaled",
  "Eye or ear drops",
  "Other",
].map((route) => ({ value: route, label: route }));

const QUICK_TIMES = [
  { label: "Once a day", times: ["08:00"] },
  { label: "Twice a day", times: ["08:00", "20:00"] },
  { label: "Three times a day", times: ["08:00", "14:00", "20:00"] },
];

interface AllergyClash {
  allergy: string;
  message: string;
}

// The API answers 409 when the medication clashes with a recorded allergy.
const allergyClashOf = (error: unknown): AllergyClash | null => {
  const response = error as {
    status?: number;
    data?: { message?: string; data?: { allergyClash?: string } };
  };
  const allergy = response?.data?.data?.allergyClash;
  if (response?.status !== 409 || !allergy) return null;

  return {
    allergy,
    message:
      response.data?.message || `The patient has a recorded allergy to ${allergy}.`,
  };
};

interface AddMedicationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
}

export function AddMedicationDialog({
  open,
  onOpenChange,
  patientId,
}: AddMedicationDialogProps) {
  const [addMedication, { isLoading }] = useAddMedicationMutation();
  const [name, setName] = useState("");
  const [dose, setDose] = useState("");
  const [route, setRoute] = useState("");
  const [times, setTimes] = useState([""]);
  const [startDate, setStartDate] = useState(toDayString);
  const [endDate, setEndDate] = useState("");
  const [instructions, setInstructions] = useState("");
  const [prescribedBy, setPrescribedBy] = useState("");
  const [clash, setClash] = useState<AllergyClash | null>(null);
  const [overrideReason, setOverrideReason] = useState("");
  const [isReasonMissing, setIsReasonMissing] = useState(false);
  const warningRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setDose("");
    setRoute("");
    setTimes([""]);
    setStartDate(toDayString());
    setEndDate("");
    setInstructions("");
    setPrescribedBy("");
    setClash(null);
    setOverrideReason("");
    setIsReasonMissing(false);
  }, [open]);

  useEffect(() => {
    if (clash) warningRef.current?.scrollIntoView({ block: "nearest" });
  }, [clash]);

  // The warning is about the name that was sent, so a new name starts again.
  const changeName = (value: string) => {
    setName(value);
    setClash(null);
    setOverrideReason("");
    setIsReasonMissing(false);
  };

  const submit = async () => {
    if (isLoading) return;

    const chosenTimes = [...new Set(times.filter(Boolean))].sort();

    if (!name.trim() || !dose.trim() || !route)
      return toast.error("Enter the medication name, the dose and how it is given");
    if (chosenTimes.length === 0)
      return toast.error("Add at least one time to give it");
    if (!startDate) return toast.error("Choose the start date");
    if (endDate && endDate < startDate)
      return toast.error("The end date cannot be before the start date");
    if (clash && !overrideReason.trim()) return setIsReasonMissing(true);

    try {
      await addMedication({
        patientId,
        name: name.trim(),
        dose: dose.trim(),
        route,
        times: chosenTimes,
        startDate,
        endDate: endDate || undefined,
        instructions: instructions || undefined,
        prescribedBy: prescribedBy || undefined,
        allergyOverrideReason: clash ? overrideReason.trim() : undefined,
      }).unwrap();

      toast.success(`${name.trim()} added`);
      onOpenChange(false);
    } catch (error) {
      const found = allergyClashOf(error);
      if (found) return setClash(found);

      toast.error(getRTKQueryErrorMessage(error, "Could not add the medication"));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add medication"
      submitLabel={clash ? "Prescribe anyway" : "Add medication"}
      submitVariant={clash ? "destructive" : undefined}
      isLoading={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Medication name"
          value={name}
          onChange={(event) => changeName(event.target.value)}
        />
        <Input
          label="Dose"
          placeholder="For example: 500 mg"
          value={dose}
          onChange={(event) => setDose(event.target.value)}
        />
      </div>
      <SelectField
        label="How it is given"
        value={route}
        onChange={setRoute}
        options={ROUTES}
      />

      <Field label="Times to give it">
        <div className="flex flex-wrap gap-2">
          {QUICK_TIMES.map((pick) => (
            <Button
              key={pick.label}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTimes(pick.times)}
            >
              {pick.label}
            </Button>
          ))}
        </div>
        <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {times.map((time, index) => (
            <div key={index} className="flex items-center gap-1">
              <div className="flex-1">
                <Input
                  type="time"
                  aria-label={`Time ${index + 1}`}
                  value={time}
                  onChange={(event) =>
                    setTimes(
                      times.map((item, position) =>
                        position === index ? event.target.value : item
                      )
                    )
                  }
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove time ${index + 1}`}
                className="shrink-0 text-muted-foreground"
                disabled={times.length === 1}
                onClick={() =>
                  setTimes(times.filter((_, position) => position !== index))
                }
              >
                <X />
              </Button>
            </div>
          ))}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1 self-start"
          onClick={() => setTimes([...times, ""])}
        >
          <Plus />
          Add time
        </Button>
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          type="date"
          label="Start date"
          value={startDate}
          onChange={(event) => setStartDate(event.target.value)}
        />
        <Input
          type="date"
          label="End date (optional)"
          min={startDate}
          value={endDate}
          onChange={(event) => setEndDate(event.target.value)}
        />
      </div>
      <TextareaField
        label="Instructions"
        rows={2}
        placeholder="For example: give with food"
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
      />
      <Input
        label="Prescribed by"
        placeholder="The doctor's name"
        value={prescribedBy}
        onChange={(event) => setPrescribedBy(event.target.value)}
      />

      {clash && (
        <div
          ref={warningRef}
          role="alert"
          className="space-y-3 rounded-md border border-red-200 bg-red-50 p-3"
        >
          <p className="flex items-start gap-2 text-sm font-medium text-red-800">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {clash.message}
          </p>
          <TextareaField
            label="Reason to prescribe it anyway"
            rows={2}
            className="[&>textarea]:bg-white"
            value={overrideReason}
            error={
              isReasonMissing && !overrideReason.trim()
                ? "Give a reason, or change the medication"
                : undefined
            }
            onChange={(event) => setOverrideReason(event.target.value)}
          />
        </div>
      )}
    </FormDialog>
  );
}
