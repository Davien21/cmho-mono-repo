import { useEffect, useState } from "react";
import { NotebookPen, Plus, TrendingDown } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { VitalsSummary } from "@/components/care/display";
import {
  LateEntryFields,
  TextareaField,
  VitalsDraft,
  VitalsFields,
  emptyLateEntry,
  lateEntryPayload,
  vitalsPayload,
} from "@/components/care/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  ChoiceField,
  Detail,
  RecordCard,
  RecordList,
  TabIntro,
  hasAbnormalVitals,
  lateEntryProblem,
  usePatientRecords,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import { useCreateRecordMutation } from "@/store/care-slice";
import { useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { INursingNote } from "@/types/care";

type ConditionChange = INursingNote["conditionChange"];

const CONDITION_CHANGES: Array<{ value: ConditionChange; label: string }> = [
  { value: "no_change", label: "No change" },
  { value: "improved", label: "Improved" },
  { value: "deteriorated", label: "Deteriorated" },
];

export function NursingNotesTab({ patient }: PatientTabProps) {
  const { isClinician } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "nursing_note"
  );
  const [isWriting, setIsWriting] = useState(false);

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite={isClinician}
        text="What the nurse did and saw at each visit."
      >
        <Button onClick={() => setIsWriting(true)}>
          <Plus />
          Write note
        </Button>
      </TabIntro>

      <RecordList
        records={records}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        empty={{
          icon: NotebookPen,
          title: "No nursing notes yet",
          description: "A note is written after each nursing visit.",
        }}
      >
        {(note) => <NoteCard note={note} />}
      </RecordList>

      <NoteDialog open={isWriting} onOpenChange={setIsWriting} patientId={patient._id} />
    </div>
  );
}

function ConditionBadge({ change }: { change: ConditionChange }) {
  if (change === "deteriorated")
    return (
      <Badge variant="danger">
        <TrendingDown className="size-3" />
        Deteriorated
      </Badge>
    );

  if (change === "improved") return <Badge variant="success">Improved</Badge>;
  return <Badge>No change</Badge>;
}

function NoteCard({ note }: { note: INursingNote }) {
  const hasDeteriorated = note.conditionChange === "deteriorated";

  return (
    <RecordCard record={note} aside={<ConditionBadge change={note.conditionChange} />}>
      {hasDeteriorated && note.conditionNotes && (
        <p className="whitespace-pre-line rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span className="font-semibold">Condition deteriorated:</span>{" "}
          {note.conditionNotes}
        </p>
      )}
      <VitalsSummary vitals={note.vitals} />
      <dl className="space-y-2">
        <Detail label="Care given">{note.careGiven}</Detail>
        <Detail label="Medications given">{note.medicationsGiven}</Detail>
        {!hasDeteriorated && (
          <Detail label="Change in condition">{note.conditionNotes}</Detail>
        )}
      </dl>
    </RecordCard>
  );
}

interface NoteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
}

function NoteDialog({ open, onOpenChange, patientId }: NoteDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [careGiven, setCareGiven] = useState("");
  const [vitals, setVitals] = useState<VitalsDraft>({});
  const [medicationsGiven, setMedicationsGiven] = useState("");
  const [conditionChange, setConditionChange] = useState<ConditionChange>("no_change");
  const [conditionNotes, setConditionNotes] = useState("");
  const [lateEntry, setLateEntry] = useState(emptyLateEntry);

  useEffect(() => {
    if (!open) return;
    setCareGiven("");
    setVitals({});
    setMedicationsGiven("");
    setConditionChange("no_change");
    setConditionNotes("");
    setLateEntry(emptyLateEntry());
  }, [open]);

  const hasChanged = conditionChange !== "no_change";

  const submit = async () => {
    if (isLoading) return;
    if (!careGiven.trim()) return toast.error("Write the care you gave");
    if (hasChanged && !conditionNotes.trim())
      return toast.error("Describe how the patient's condition changed");

    const lateProblem = lateEntryProblem(lateEntry);
    if (lateProblem) return toast.error(lateProblem);

    const vitalSigns = vitalsPayload(vitals);

    try {
      await createRecord({
        patientId,
        kind: "nursing_note",
        careGiven,
        vitals: vitalSigns,
        medicationsGiven: medicationsGiven || undefined,
        conditionChange,
        conditionNotes: hasChanged ? conditionNotes : undefined,
        ...lateEntryPayload(lateEntry),
      }).unwrap();

      if (hasAbnormalVitals(vitalSigns))
        toast.warning(
          "Note saved. Some vital signs are outside the normal range, so the manager has been alerted."
        );
      else toast.success("Nursing note saved");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not save the note"));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Write nursing note"
      submitLabel="Save note"
      isLoading={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <TextareaField
        label="Care given"
        placeholder="What you did for the patient at this visit"
        value={careGiven}
        onChange={(event) => setCareGiven(event.target.value)}
      />
      <VitalsFields value={vitals} onChange={setVitals} />
      <TextareaField
        label="Medications given"
        rows={2}
        placeholder="For example: Metformin 500 mg"
        value={medicationsGiven}
        onChange={(event) => setMedicationsGiven(event.target.value)}
      />
      <ChoiceField
        label="Change in condition"
        required
        value={conditionChange}
        onChange={(change) => change && setConditionChange(change)}
        options={CONDITION_CHANGES}
      />
      {hasChanged && (
        <TextareaField
          label={
            conditionChange === "improved" ? "What has improved" : "What has got worse"
          }
          rows={2}
          value={conditionNotes}
          onChange={(event) => setConditionNotes(event.target.value)}
        />
      )}
      <LateEntryFields value={lateEntry} onChange={setLateEntry} />
    </FormDialog>
  );
}
