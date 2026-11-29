import { useState } from "react";
import { HeartHandshake, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { FormDialog } from "@/components/care/FormDialog";
import { EmptyState, RecordMeta, SectionCard } from "@/components/care/display";
import { SelectField, TextareaField } from "@/components/care/fields";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Detail,
  ListSkeleton,
  LoadError,
  TabIntro,
  usePatientRecords,
} from "@/features/care/patient/clinical/shared";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";
import {
  useCreateRecordMutation,
  useUpdateCarePlanMutation,
} from "@/store/care-slice";
import { formatDay, toDayString, useCareUser } from "@/lib/care";
import { getRTKQueryErrorMessage } from "@/lib/utils";
import { GoalStatus, ICarePlan } from "@/types/care";

type Goal = ICarePlan["goals"][number];
type CareRole = ICarePlan["interventions"][number]["assignedTo"];

const GOAL_STATUSES: Array<{
  value: GoalStatus;
  label: string;
  variant: "info" | "success" | "primary";
}> = [
  { value: "in_progress", label: "In progress", variant: "info" },
  { value: "achieved", label: "Achieved", variant: "success" },
  { value: "stopped", label: "Stopped", variant: "primary" },
];

const CARE_ROLES: Array<{ value: CareRole; label: string }> = [
  { value: "nurse", label: "Nurse" },
  { value: "caregiver", label: "Caregiver" },
];

export function CarePlanTab({ patient }: PatientTabProps) {
  const { isClinician } = useCareUser();
  const { records, isLoading, isError, refetch } = usePatientRecords(
    patient._id,
    "care_plan"
  );
  const [isWriting, setIsWriting] = useState(false);
  // A new key each time the form opens, so it starts from the plan as it is then.
  const [draftKey, setDraftKey] = useState(0);
  const [isEnding, setIsEnding] = useState(false);
  const [updateCarePlan, { isLoading: isUpdating }] = useUpdateCarePlanMutation();

  const activePlan = records.find((plan) => plan.planStatus === "active");
  const earlierPlans = records.filter((plan) => plan.planStatus === "ended");

  const startWriting = () => {
    setDraftKey((key) => key + 1);
    setIsWriting(true);
  };

  const setGoalStatus = async (plan: ICarePlan, goal: Goal, status: GoalStatus) => {
    try {
      await updateCarePlan({ id: plan._id, goals: [{ _id: goal._id, status }] }).unwrap();
      toast.success("Goal updated");
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not update the goal"));
    }
  };

  const endPlan = async () => {
    if (!activePlan) return;

    try {
      await updateCarePlan({ id: activePlan._id, end: true }).unwrap();
      toast.success("Care plan ended");
      setIsEnding(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not end the care plan"));
    }
  };

  return (
    <div className="space-y-4">
      <TabIntro
        patient={patient}
        canWrite={isClinician}
        text="The goals for this patient and the care each person gives."
      >
        <Button onClick={startWriting} disabled={isLoading || isError}>
          <Plus />
          {activePlan ? "Write new plan" : "Write care plan"}
        </Button>
      </TabIntro>

      {isLoading ? (
        <ListSkeleton rows={2} />
      ) : isError ? (
        <LoadError onRetry={refetch} />
      ) : (
        <>
          {activePlan ? (
            <SectionCard
              title="Current care plan"
              action={
                isClinician && (
                  <Button variant="outline" size="sm" onClick={() => setIsEnding(true)}>
                    End plan
                  </Button>
                )
              }
              bodyClassName="space-y-4"
            >
              <PlanMeta plan={activePlan} />
              <PlanDetails
                plan={activePlan}
                isUpdating={isUpdating}
                onGoalStatusChange={
                  isClinician
                    ? (goal, status) => setGoalStatus(activePlan, goal, status)
                    : undefined
                }
              />
            </SectionCard>
          ) : (
            <EmptyState
              icon={HeartHandshake}
              title={earlierPlans.length ? "No current care plan" : "No care plan yet"}
              description={
                isClinician
                  ? "Write a plan so everyone knows the goals and the care to give."
                  : "A nurse writes the care plan. It will appear here."
              }
            />
          )}

          {earlierPlans.length > 0 && (
            <SectionCard title="Earlier plans" bodyClassName="px-4 py-0">
              <Accordion type="multiple">
                {earlierPlans.map((plan) => (
                  <AccordionItem key={plan._id} value={plan._id} className="last:border-b-0">
                    <AccordionTrigger className="py-3 text-left text-sm">
                      {formatDay(plan.occurredAt)}
                      {plan.endedAt ? ` to ${formatDay(plan.endedAt)}` : ""}
                    </AccordionTrigger>
                    <AccordionContent className="space-y-4">
                      <PlanMeta plan={plan} />
                      <PlanDetails plan={plan} />
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </SectionCard>
          )}
        </>
      )}

      <PlanDialog
        key={draftKey}
        open={isWriting}
        onOpenChange={setIsWriting}
        patientId={patient._id}
        currentPlan={activePlan}
      />

      <FormDialog
        open={isEnding}
        onOpenChange={setIsEnding}
        title="End this care plan?"
        description="It moves to earlier plans. The patient has no current plan until a new one is written."
        submitLabel="End plan"
        submitVariant="destructive"
        isLoading={isUpdating}
        onSubmit={endPlan}
      >
        <p className="text-sm text-gray-600">
          To change the plan instead, close this and write a new plan. The new
          plan replaces this one.
        </p>
      </FormDialog>
    </div>
  );
}

function PlanMeta({ plan }: { plan: ICarePlan }) {
  return (
    <RecordMeta
      author={plan.author}
      occurredAt={plan.occurredAt}
      createdAt={plan.createdAt}
      isLateEntry={plan.isLateEntry}
      lateReason={plan.lateReason}
    />
  );
}

interface PlanDetailsProps {
  plan: ICarePlan;
  isUpdating?: boolean;
  // Leave out for a plan that is only being read.
  onGoalStatusChange?: (goal: Goal, status: GoalStatus) => void;
}

function PlanDetails({ plan, isUpdating, onGoalStatusChange }: PlanDetailsProps) {
  return (
    <div className="space-y-4">
      <section>
        <h3 className="text-sm font-semibold text-gray-900">Goals</h3>
        <ul className="mt-2 divide-y rounded-md border">
          {plan.goals.map((goal) => (
            <li
              key={goal._id}
              className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm text-gray-900">{goal.description}</p>
                {goal.targetDate && (
                  <p className="text-xs text-muted-foreground">
                    Target: {formatDay(goal.targetDate)}
                  </p>
                )}
              </div>
              {onGoalStatusChange ? (
                <Select
                  value={goal.status}
                  disabled={isUpdating}
                  onValueChange={(status) =>
                    onGoalStatusChange(goal, status as GoalStatus)
                  }
                >
                  <SelectTrigger
                    aria-label="Goal status"
                    className="h-10 w-full shrink-0 bg-white sm:h-9 sm:w-36"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {GOAL_STATUSES.map((status) => (
                      <SelectItem key={status.value} value={status.value}>
                        {status.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <GoalStatusBadge status={goal.status} />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="text-sm font-semibold text-gray-900">Care needed</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {CARE_ROLES.map((role) => {
            const tasks = plan.interventions.filter(
              (intervention) => intervention.assignedTo === role.value
            );

            return (
              <div key={role.value} className="rounded-md border">
                <h4 className="border-b bg-slate-50 px-3 py-2 text-sm font-medium text-gray-900">
                  {role.label}
                </h4>
                {tasks.length === 0 ? (
                  <p className="px-3 py-2.5 text-sm text-muted-foreground">
                    Nothing in this plan.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {tasks.map((task) => (
                      <li key={task._id} className="px-3 py-2.5">
                        <p className="text-sm text-gray-900">{task.task}</p>
                        <p className="text-xs text-muted-foreground">{task.frequency}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {(plan.notes || plan.reviewDate) && (
        <dl className="space-y-2">
          <Detail label="Notes">{plan.notes}</Detail>
          <Detail label="Review date">{formatDay(plan.reviewDate)}</Detail>
        </dl>
      )}
    </div>
  );
}

function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const { label, variant } =
    GOAL_STATUSES.find((item) => item.value === status) ?? GOAL_STATUSES[0];

  return <Badge variant={variant}>{label}</Badge>;
}

interface GoalDraft {
  description: string;
  targetDate: string;
}

interface TaskDraft {
  task: string;
  frequency: string;
  assignedTo: CareRole | "";
}

const emptyGoal = (): GoalDraft => ({ description: "", targetDate: "" });
const emptyTask = (): TaskDraft => ({ task: "", frequency: "", assignedTo: "" });

// Goals already achieved or stopped are finished, so only open ones carry over.
const goalsToCarryOver = (plan?: ICarePlan): GoalDraft[] => {
  const goals = (plan?.goals ?? [])
    .filter((goal) => goal.status === "in_progress")
    .map((goal) => ({
      description: goal.description,
      targetDate: goal.targetDate ? toDayString(new Date(goal.targetDate)) : "",
    }));

  return goals.length ? goals : [emptyGoal()];
};

const tasksToCarryOver = (plan?: ICarePlan): TaskDraft[] => {
  const tasks = (plan?.interventions ?? []).map(({ task, frequency, assignedTo }) => ({
    task,
    frequency,
    assignedTo,
  }));

  return tasks.length ? tasks : [emptyTask()];
};

const replaceAt = <T,>(items: T[], index: number, changes: Partial<T>) =>
  items.map((item, position) => (position === index ? { ...item, ...changes } : item));

const removeAt = <T,>(items: T[], index: number) =>
  items.filter((_, position) => position !== index);

interface PlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  currentPlan?: ICarePlan;
}

function PlanDialog({ open, onOpenChange, patientId, currentPlan }: PlanDialogProps) {
  const [createRecord, { isLoading }] = useCreateRecordMutation();
  const [goals, setGoals] = useState(() => goalsToCarryOver(currentPlan));
  const [tasks, setTasks] = useState(() => tasksToCarryOver(currentPlan));
  const [notes, setNotes] = useState(currentPlan?.notes ?? "");
  const [reviewDate, setReviewDate] = useState("");

  const submit = async () => {
    if (isLoading) return;

    const writtenGoals = goals.filter((goal) => goal.description.trim() || goal.targetDate);
    if (!writtenGoals.length || writtenGoals.some((goal) => !goal.description.trim()))
      return toast.error("Add at least one goal, and describe each one");

    const writtenTasks = tasks.filter((task) => task.task.trim() || task.frequency.trim());
    const isIncomplete = (task: TaskDraft) =>
      !task.task.trim() || !task.frequency.trim() || !task.assignedTo;
    if (!writtenTasks.length || writtenTasks.some(isIncomplete))
      return toast.error(
        "Add at least one care task, and say how often and who does it for each"
      );

    try {
      await createRecord({
        patientId,
        kind: "care_plan",
        goals: writtenGoals.map((goal) => ({
          description: goal.description,
          targetDate: goal.targetDate || undefined,
        })),
        interventions: writtenTasks,
        notes: notes || undefined,
        reviewDate: reviewDate || undefined,
      }).unwrap();

      toast.success("Care plan saved");
      onOpenChange(false);
    } catch (error) {
      toast.error(getRTKQueryErrorMessage(error, "Could not save the care plan"));
    }
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={currentPlan ? "Write new care plan" : "Write care plan"}
      description={
        currentPlan
          ? "This replaces the current plan, which moves to earlier plans. Its goals still in progress and its care tasks are filled in for you to change."
          : "The goals for this patient, and the care needed to reach them."
      }
      submitLabel="Save care plan"
      isLoading={isLoading}
      onSubmit={submit}
      size="lg"
    >
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-gray-900">Goals</h3>
        {goals.map((goal, index) => (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-end"
          >
            <div className="sm:flex-1">
              <Input
                label="Goal"
                labelClassName="text-xs font-normal text-muted-foreground"
                placeholder="For example: walk to the bathroom without help"
                value={goal.description}
                onChange={(event) =>
                  setGoals(replaceAt(goals, index, { description: event.target.value }))
                }
              />
            </div>
            <Input
              type="date"
              label="Target date (optional)"
              labelClassName="text-xs font-normal text-muted-foreground"
              value={goal.targetDate}
              onChange={(event) =>
                setGoals(replaceAt(goals, index, { targetDate: event.target.value }))
              }
            />
            <RemoveRowButton
              label="Remove goal"
              disabled={goals.length === 1}
              onClick={() => setGoals(removeAt(goals, index))}
            />
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setGoals([...goals, emptyGoal()])}
        >
          <Plus />
          Add goal
        </Button>
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-gray-900">Care needed</h3>
        {tasks.map((task, index) => (
          <div
            key={index}
            className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-end"
          >
            <div className="sm:flex-1">
              <Input
                label="Care task"
                labelClassName="text-xs font-normal text-muted-foreground"
                placeholder="For example: check blood pressure"
                value={task.task}
                onChange={(event) =>
                  setTasks(replaceAt(tasks, index, { task: event.target.value }))
                }
              />
            </div>
            <div className="sm:w-40">
              <Input
                label="How often"
                labelClassName="text-xs font-normal text-muted-foreground"
                placeholder="For example: every morning"
                value={task.frequency}
                onChange={(event) =>
                  setTasks(replaceAt(tasks, index, { frequency: event.target.value }))
                }
              />
            </div>
            <SelectField
              label="Who does it"
              className="sm:w-32 [&>label]:text-xs [&>label]:font-normal [&>label]:text-muted-foreground"
              value={task.assignedTo}
              onChange={(assignedTo) =>
                setTasks(replaceAt(tasks, index, { assignedTo }))
              }
              options={CARE_ROLES}
            />
            <RemoveRowButton
              label="Remove care task"
              disabled={tasks.length === 1}
              onClick={() => setTasks(removeAt(tasks, index))}
            />
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setTasks([...tasks, emptyTask()])}
        >
          <Plus />
          Add care task
        </Button>
      </section>

      <TextareaField
        label="Notes"
        rows={2}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />
      <Input
        type="date"
        label="Review date"
        min={toDayString()}
        value={reviewDate}
        onChange={(event) => setReviewDate(event.target.value)}
      />
    </FormDialog>
  );
}

interface RemoveRowButtonProps {
  label: string;
  disabled: boolean;
  onClick: () => void;
}

function RemoveRowButton({ label, disabled, onClick }: RemoveRowButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      className="shrink-0 self-end text-muted-foreground"
      disabled={disabled}
      onClick={onClick}
    >
      <Trash2 />
    </Button>
  );
}
