import { useEffect, useState } from "react";
import { ClipboardList, Plus } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { LevelBadge, VitalsSummary } from "@/components/care/display";
import {
  LateEntryFields,
  SelectField,
  TextareaField,
  VitalsDraft,
  VitalsFields,
  emptyLateEntry,
  lateEntryPayload,
  vitalsPayload,
} from "@/components/care/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { formatDay, humanize, toDayString, useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { IAssessment, RiskLevel } from "@/types/care";

type AssessmentType = IAssessment["assessmentType"];
type Mobility = NonNullable<IAssessment["mobility"]>;
type MentalState = NonNullable<IAssessment["mentalState"]>;

const TYPE_LABELS: Record<AssessmentType, string> = {
  initial: "Initial assessment",
  review: "Review",
};

const TYPES: Array<{ value: AssessmentType; label: string }> = [
  { value: "initial", label: "Initial, at the start of care" },
  { value: "review", label: "Review" },
];

const MOBILITY: Array<{ value: Mobility; label: string }> = [
  { value: "independent", label: "Independent" },
  { value: "needs_assistance", label: "Needs assistance" },
  { value: "bedbound", label: "Bedbound" },
];

const MENTAL_STATES: Array<{ value: MentalState; label: string }> = [
  { value: "alert", label: "Alert" },
  { value: "confused", label: "Confused" },
  { value: "drowsy", label: "Drowsy" },
  { value: "unresponsive", label: "Unresponsive" },
];

const RISKS: Array<{ value: RiskLevel; label: string }> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export function AssessmentsTab({ patient }: PatientTabProps) {
  const { isClinician } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "assessment"
  );
  const [isRecording, setIsRecording] = useState(false);

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite={isClinician}
        text="How the patient is doing, checked at the start of care and at each review."
      >
        <Button onClick={() => setIsRecording(true)} disabled={isLoading}>
          <Plus />
          Record assessment
        </Button>
      </TabIntro>

      <RecordList
        records={records}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        empty={{
          icon: ClipboardList,
          title: "No assessment yet",
          description: "The first assessment is recorded when care starts.",
        }}
      >
        {(assessment) => <AssessmentCard assessment={assessment} />}
      </RecordList>

      <AssessmentDialog
        open={isRecording}
        onOpenChange={setIsRecording}
        patientId={patient._id}
        defaultType={records.length ? "review" : "initial"}
      />
    </div>
  );
}

function AssessmentCard({ assessment }: { assessment: IAssessment }) {
  const hasRisk = assessment.fallRisk || assessment.pressureSoreRisk;

  return (
    <RecordCard
      record={assessment}
      aside={<Badge variant="info">{TYPE_LABELS[assessment.assessmentType]}</Badge>}
    >
      <VitalsSummary vitals={assessment.vitals} />
      <dl className="space-y-2">
        <Detail label="General condition">{assessment.generalCondition}</Detail>
        <Detail label="Pain score">
          {assessment.painScore != null && `${assessment.painScore} out of 10`}
        </Detail>
        <Detail label="Mobility">{humanize(assessment.mobility)}</Detail>
        <Detail label="Mental state">{humanize(assessment.mentalState)}</Detail>
        <Detail label="Risks">
          {hasRisk && (
            <span className="flex flex-wrap gap-1.5">
              <LevelBadge level={assessment.fallRisk} suffix="fall risk" />
              <LevelBadge
                level={assessment.pressureSoreRisk}
                suffix="pressure sore risk"
              />
            </span>
          )}
        </Detail>
        <Detail label="Skin">{assessment.skinCondition}</Detail>
        <Detail label="Nutrition">{assessment.nutrition}</Detail>
        <Detail label="Summary">{assessment.summary}</Detail>
        <Detail label="Next review">{formatDay(assessment.nextReviewDate)}</Detail>
      </dl>
    </RecordCard>
  );
}

interface AssessmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  defaultType: AssessmentType;
}

function AssessmentDialog({
  open,
  onOpenChange,
  patientId,
  defaultType,
}: AssessmentDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [assessmentType, setAssessmentType] = useState(defaultType);
  const [generalCondition, setGeneralCondition] = useState("");
  const [vitals, setVitals] = useState<VitalsDraft>({});
  const [painScore, setPainScore] = useState("");
  const [mobility, setMobility] = useState<Mobility | "">("");
  const [mentalState, setMentalState] = useState<MentalState | "">("");
  const [skinCondition, setSkinCondition] = useState("");
  const [nutrition, setNutrition] = useState("");
  const [fallRisk, setFallRisk] = useState<RiskLevel | "">("");
  const [pressureSoreRisk, setPressureSoreRisk] = useState<RiskLevel | "">("");
  const [summary, setSummary] = useState("");
  const [nextReviewDate, setNextReviewDate] = useState("");
  const [lateEntry, setLateEntry] = useState(emptyLateEntry);

  useEffect(() => {
    if (!open) return;
    setAssessmentType(defaultType);
    setGeneralCondition("");
    setVitals({});
    setPainScore("");
    setMobility("");
    setMentalState("");
    setSkinCondition("");
    setNutrition("");
    setFallRisk("");
    setPressureSoreRisk("");
    setSummary("");
    setNextReviewDate("");
    setLateEntry(emptyLateEntry());
  }, [open, defaultType]);

  const submit = async () => {
    if (isLoading) return;
    if (!generalCondition.trim())
      return toast.error("Describe the patient's general condition");

    const pain = painScore.trim() === "" ? undefined : Number(painScore);
    if (pain !== undefined && (!Number.isInteger(pain) || pain < 0 || pain > 10))
      return toast.error("The pain score is a whole number from 0 to 10");

    const lateProblem = lateEntryProblem(lateEntry);
    if (lateProblem) return toast.error(lateProblem);

    const vitalSigns = vitalsPayload(vitals);

    try {
      await createRecord({
        patientId,
        kind: "assessment",
        assessmentType,
        generalCondition,
        vitals: vitalSigns,
        painScore: pain,
        mobility: mobility || undefined,
        mentalState: mentalState || undefined,
        skinCondition: skinCondition || undefined,
        nutrition: nutrition || undefined,
        fallRisk: fallRisk || undefined,
        pressureSoreRisk: pressureSoreRisk || undefined,
        summary: summary || undefined,
        nextReviewDate: nextReviewDate || undefined,
        ...lateEntryPayload(lateEntry),
      }).unwrap();

      if (hasAbnormalVitals(vitalSigns))
        toast.warning(
          "Assessment saved. Some vital signs are outside the normal range, so the manager has been alerted."
        );
      else toast.success("Assessment saved");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not save the assessment"));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record assessment"
      submitLabel="Save assessment"
      isLoading={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <SelectField
        label="Type of assessment"
        value={assessmentType}
        onChange={setAssessmentType}
        options={TYPES}
      />
      <TextareaField
        label="General condition"
        rows={2}
        placeholder="How the patient looks and feels today"
        value={generalCondition}
        onChange={(event) => setGeneralCondition(event.target.value)}
      />
      <VitalsFields value={vitals} onChange={setVitals} />
      <Input
        type="number"
        inputMode="numeric"
        min={0}
        max={10}
        step={1}
        label="Pain score (0 is no pain, 10 is the worst)"
        value={painScore}
        onChange={(event) => setPainScore(event.target.value)}
      />
      <ChoiceField
        label="Mobility"
        value={mobility}
        onChange={setMobility}
        options={MOBILITY}
      />
      <ChoiceField
        label="Mental state"
        value={mentalState}
        onChange={setMentalState}
        options={MENTAL_STATES}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <ChoiceField
          label="Fall risk"
          value={fallRisk}
          onChange={setFallRisk}
          options={RISKS}
        />
        <ChoiceField
          label="Pressure sore risk"
          value={pressureSoreRisk}
          onChange={setPressureSoreRisk}
          options={RISKS}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextareaField
          label="Skin condition"
          rows={2}
          value={skinCondition}
          onChange={(event) => setSkinCondition(event.target.value)}
        />
        <TextareaField
          label="Nutrition"
          rows={2}
          placeholder="Eating and drinking"
          value={nutrition}
          onChange={(event) => setNutrition(event.target.value)}
        />
      </div>
      <TextareaField
        label="Summary"
        value={summary}
        onChange={(event) => setSummary(event.target.value)}
      />
      <Input
        type="date"
        label="Next review date"
        min={toDayString()}
        value={nextReviewDate}
        onChange={(event) => setNextReviewDate(event.target.value)}
      />
      <LateEntryFields value={lateEntry} onChange={setLateEntry} />
    </FormDialog>
  );
}
