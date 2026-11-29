import { useEffect, useState } from "react";
import { Check, ListChecks, Plus, X } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import {
  LateEntryFields,
  TextareaField,
  emptyLateEntry,
  lateEntryPayload,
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
  lateEntryProblem,
  usePatientRecords,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import { useCreateRecordMutation } from "@/store/care-slice";
import { useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { ChecklistTaskStatus, IChecklist } from "@/types/care";

const STANDARD_TASKS = [
  "Bathing and hygiene",
  "Oral care",
  "Feeding",
  "Mobility",
  "Toileting",
  "Repositioning",
  "Comfort and companionship",
];

const STATUSES: Array<{ value: ChecklistTaskStatus; label: string }> = [
  { value: "done", label: "Done" },
  { value: "not_done", label: "Not done" },
  { value: "refused", label: "Refused" },
  { value: "not_needed", label: "Not needed" },
];

const needsNote = (status: ChecklistTaskStatus | "") =>
  status === "not_done" || status === "refused";

const isSameTask = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

export function ChecklistTab({ patient }: PatientTabProps) {
  const { isClinician, isCaregiver } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "checklist"
  );
  const carePlans = usePatientRecords(patient._id, "care_plan");
  const [isRecording, setIsRecording] = useState(false);

  const planTasks =
    carePlans.records
      .find((plan) => plan.planStatus === "active")
      ?.interventions.filter((intervention) => intervention.assignedTo === "caregiver")
      .map((intervention) => intervention.task) ?? [];

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite={isClinician || isCaregiver}
        text="The everyday care given at each visit."
      >
        <Button onClick={() => setIsRecording(true)}>
          <Plus />
          Record today's checklist
        </Button>
      </TabIntro>

      <RecordList
        records={records}
        isLoading={isLoading}
        isError={isError}
        onRetry={refetch}
        empty={{
          icon: ListChecks,
          title: "No checklists yet",
          description: "The daily care tasks are recorded here at each visit.",
        }}
      >
        {(checklist) => <ChecklistCard checklist={checklist} />}
      </RecordList>

      <ChecklistDialog
        open={isRecording}
        onOpenChange={setIsRecording}
        patientId={patient._id}
        planTasks={planTasks}
      />
    </div>
  );
}

function TaskStatus({ status }: { status: ChecklistTaskStatus }) {
  if (status === "done")
    return (
      <span className="inline-flex shrink-0 items-center gap-1 text-sm text-green-700">
        <Check className="size-4" />
        Done
      </span>
    );

  if (status === "not_done") return <Badge variant="danger">Not done</Badge>;
  if (status === "refused") return <Badge variant="warning">Refused</Badge>;
  return <span className="shrink-0 text-sm text-muted-foreground">Not needed</span>;
}

function ChecklistCard({ checklist }: { checklist: IChecklist }) {
  const done = checklist.tasks.filter((task) => task.status === "done").length;

  return (
    <RecordCard
      record={checklist}
      aside={
        <Badge>
          {done} of {checklist.tasks.length} done
        </Badge>
      }
    >
      <ul className="divide-y rounded-md border">
        {checklist.tasks.map((task, index) => (
          <li key={index} className="px-3 py-2">
            <div className="flex items-start justify-between gap-3">
              <span className="text-sm text-gray-900">{task.label}</span>
              <TaskStatus status={task.status} />
            </div>
            {task.note && <p className="mt-0.5 text-xs text-gray-600">{task.note}</p>}
          </li>
        ))}
      </ul>
      {checklist.observations && (
        <dl>
          <Detail label="Also noticed">{checklist.observations}</Detail>
        </dl>
      )}
    </RecordCard>
  );
}

interface TaskAnswer {
  status: ChecklistTaskStatus | "";
  note: string;
}

const NO_ANSWER: TaskAnswer = { status: "", note: "" };

interface ChecklistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  // What the active care plan asks the caregiver to do.
  planTasks: string[];
}

function ChecklistDialog({
  open,
  onOpenChange,
  patientId,
  planTasks,
}: ChecklistDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [answers, setAnswers] = useState<Record<string, TaskAnswer>>({});
  const [extraTasks, setExtraTasks] = useState<string[]>([]);
  const [newTask, setNewTask] = useState("");
  const [observations, setObservations] = useState("");
  const [lateEntry, setLateEntry] = useState(emptyLateEntry);
  const [showMissingNotes, setShowMissingNotes] = useState(false);

  useEffect(() => {
    if (!open) return;
    setAnswers({});
    setExtraTasks([]);
    setNewTask("");
    setObservations("");
    setLateEntry(emptyLateEntry());
    setShowMissingNotes(false);
  }, [open]);

  const tasks = [...STANDARD_TASKS, ...planTasks, ...extraTasks].reduce<string[]>(
    (list, task) =>
      list.some((listed) => isSameTask(listed, task)) ? list : [...list, task.trim()],
    []
  );

  const answerOf = (task: string) => answers[task] ?? NO_ANSWER;

  const setAnswer = (task: string, changes: Partial<TaskAnswer>) =>
    setAnswers({ ...answers, [task]: { ...answerOf(task), ...changes } });

  const addTask = () => {
    const task = newTask.trim();
    if (!task) return;
    if (tasks.some((listed) => isSameTask(listed, task)))
      return toast.error("That task is already on the list");

    setExtraTasks([...extraTasks, task]);
    setNewTask("");
  };

  const submit = async () => {
    if (isLoading) return;
    if (newTask.trim())
      return toast.error(
        "Press Add to put the task you typed on the list, or clear it"
      );

    const recorded = tasks
      .map((task) => ({ label: task, ...answerOf(task) }))
      .filter((task) => task.status);

    if (recorded.length === 0)
      return toast.error("Choose an answer for at least one task");

    if (recorded.some((task) => needsNote(task.status) && !task.note.trim())) {
      setShowMissingNotes(true);
      return toast.error("Say why for each task that was not done or was refused");
    }

    const lateProblem = lateEntryProblem(lateEntry);
    if (lateProblem) return toast.error(lateProblem);

    try {
      await createRecord({
        patientId,
        kind: "checklist",
        tasks: recorded.map(({ label, status, note }) => ({
          label,
          status,
          note: note.trim() || undefined,
        })),
        observations: observations || undefined,
        ...lateEntryPayload(lateEntry),
      }).unwrap();

      toast.success("Checklist saved");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not save the checklist"));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Record today's checklist"
      description="Choose an answer for each task you dealt with. Leave the others as they are."
      submitLabel="Save checklist"
      isLoading={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <div className="space-y-3">
        {tasks.map((task) => {
          const answer = answerOf(task);
          const isFromPlan =
            !STANDARD_TASKS.includes(task) &&
            planTasks.some((planTask) => isSameTask(planTask, task));
          const isExtra = extraTasks.includes(task);

          return (
            <div key={task} className="space-y-2 rounded-md border p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-gray-900">{task}</p>
                  {isFromPlan && (
                    <p className="text-xs text-muted-foreground">From the care plan</p>
                  )}
                </div>
                {isExtra && (
                  <button
                    type="button"
                    aria-label={`Remove ${task}`}
                    className="rounded p-1 text-muted-foreground hover:bg-gray-100"
                    onClick={() =>
                      setExtraTasks(extraTasks.filter((extra) => extra !== task))
                    }
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              <ChoiceField
                hideLabel
                label={task}
                value={answer.status}
                onChange={(status) => setAnswer(task, { status })}
                options={STATUSES}
              />
              {answer.status && (
                <Input
                  aria-label={`Note for ${task}`}
                  placeholder={needsNote(answer.status) ? "Say why" : "Note (optional)"}
                  value={answer.note}
                  formError={
                    showMissingNotes && needsNote(answer.status) && !answer.note.trim()
                      ? "Say why"
                      : undefined
                  }
                  onChange={(event) => setAnswer(task, { note: event.target.value })}
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Input
            label="Add another task"
            placeholder="For example: foot care"
            value={newTask}
            onChange={(event) => setNewTask(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              addTask();
            }}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          className="px-4"
          disabled={!newTask.trim()}
          onClick={addTask}
        >
          Add
        </Button>
      </div>

      <TextareaField
        label="Anything else you noticed"
        rows={2}
        value={observations}
        onChange={(event) => setObservations(event.target.value)}
      />
      <LateEntryFields value={lateEntry} onChange={setLateEntry} />
    </FormDialog>
  );
}
