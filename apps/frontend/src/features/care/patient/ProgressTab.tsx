import { useState } from "react";
import { Activity, Printer } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { EmptyState, LevelBadge, SectionCard } from "@/components/care/display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetPatientProgressQuery } from "@/store/care-slice";
import { addDays, formatDateTime, formatDay, humanize, toDayString } from "@/lib/care";
import { cn } from "@/lib/utils";
import { GoalStatus, IPatientProgress, VisitStatus } from "@/types/care";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";

const QUICK_RANGES = [7, 30, 90];

// A range of N days ends today and counts today as one of them.
const daysBack = (days: number) => toDayString(addDays(new Date(), 1 - days));

type Reading = IPatientProgress["vitals"][number];
type ReadingKey = Exclude<keyof Reading, "occurredAt">;

interface ChartSpec {
  title: string;
  unit: string;
  lines: Array<{ key: ReadingKey; label: string; color: string }>;
  domain?: [number, number];
}

const BLUE = "#2563eb";
const SLATE = "#64748b";

const CHARTS: ChartSpec[] = [
  {
    title: "Blood pressure",
    unit: "mmHg",
    lines: [
      { key: "systolic", label: "Systolic", color: BLUE },
      { key: "diastolic", label: "Diastolic", color: SLATE },
    ],
  },
  { title: "Pulse", unit: "bpm", lines: [{ key: "pulse", label: "Pulse", color: BLUE }] },
  {
    title: "Temperature",
    unit: "°C",
    lines: [{ key: "temperature", label: "Temperature", color: BLUE }],
  },
  {
    title: "Blood glucose",
    unit: "mmol/L",
    lines: [{ key: "bloodGlucose", label: "Blood glucose", color: BLUE }],
  },
  {
    title: "Oxygen saturation",
    unit: "%",
    lines: [{ key: "oxygenSaturation", label: "Oxygen saturation", color: BLUE }],
  },
  {
    title: "Pain score",
    unit: "0 is no pain, 10 is the worst",
    lines: [{ key: "painScore", label: "Pain score", color: BLUE }],
    domain: [0, 10],
  },
];

const GOAL_STATUS: Record<
  GoalStatus,
  { label: string; variant: "info" | "success" | "primary" }
> = {
  in_progress: { label: "In progress", variant: "info" },
  achieved: { label: "Achieved", variant: "success" },
  stopped: { label: "Stopped", variant: "primary" },
};

const VISIT_STATUSES: VisitStatus[] = [
  "completed",
  "missed",
  "cancelled",
  "in_progress",
  "scheduled",
];

const shortDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export function ProgressTab({ patient }: PatientTabProps) {
  const today = toDayString();
  const [range, setRange] = useState({ from: daysBack(30), to: today });
  const { data, isLoading, isFetching, isError } = useGetPatientProgressQuery({
    id: patient._id,
    ...range,
  });
  const progress = data?.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-lg border bg-white p-4 shadow-sm print:hidden lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="grid grid-cols-2 gap-3">
            <Input
              type="date"
              label="From"
              value={range.from}
              max={range.to}
              onChange={(event) =>
                event.target.value && setRange({ ...range, from: event.target.value })
              }
            />
            <Input
              type="date"
              label="To"
              value={range.to}
              min={range.from}
              max={today}
              onChange={(event) =>
                event.target.value && setRange({ ...range, to: event.target.value })
              }
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">Show the last</span>
            <div className="flex w-fit rounded-md border bg-white p-0.5">
              {QUICK_RANGES.map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setRange({ from: daysBack(days), to: today })}
                  className={cn(
                    "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                    range.to === today && range.from === daysBack(days)
                      ? "bg-blue-600 text-white"
                      : "text-gray-600 hover:bg-gray-100"
                  )}
                >
                  {days} days
                </button>
              ))}
            </div>
          </div>
        </div>
        <Button variant="outline" className="w-fit" onClick={() => window.print()}>
          <Printer />
          Print
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-64 w-full rounded-lg" />
          <Skeleton className="h-40 w-full rounded-lg" />
        </div>
      ) : isError || !progress ? (
        <EmptyState
          title="The progress report could not be loaded"
          description="Check your connection and the dates, then try again."
        />
      ) : (
        <div className={cn("space-y-4", isFetching && "opacity-60")}>
          <p className="text-sm text-gray-600">
            Progress from {formatDay(progress.from)} to {formatDay(progress.to)}
          </p>
          <VitalCharts readings={progress.vitals} />
          <Summary progress={progress} />
          <AssessmentTimeline assessments={progress.assessments} />
        </div>
      )}
    </div>
  );
}

function VitalCharts({ readings }: { readings: Reading[] }) {
  if (readings.length === 0)
    return (
      <EmptyState
        icon={Activity}
        title="No vital signs recorded in these dates"
        description="Charts appear here once vital signs are recorded in nursing notes or assessments."
      />
    );

  const points = readings.map((reading) => ({
    ...reading,
    time: new Date(reading.occurredAt).getTime(),
  }));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {CHARTS.map((chart) => {
        const data = points.filter((point) =>
          chart.lines.some((line) => point[line.key] != null)
        );

        return (
          <SectionCard
            key={chart.title}
            title={chart.title}
            description={chart.unit}
            className="break-inside-avoid"
            bodyClassName="p-3"
          >
            {data.length < 2 ? (
              <p className="px-1 text-sm text-muted-foreground">
                {data.length === 0 ? "No readings" : "Only one reading"} in these
                dates. A chart needs at least two.
              </p>
            ) : (
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
                    <XAxis
                      dataKey="time"
                      type="number"
                      scale="time"
                      domain={["dataMin", "dataMax"]}
                      tickFormatter={(time: number) => shortDay.format(time)}
                      tick={{ fontSize: 12 }}
                      minTickGap={28}
                    />
                    <YAxis
                      width={40}
                      domain={chart.domain ?? ["auto", "auto"]}
                      allowDecimals={chart.title !== "Pain score"}
                      tick={{ fontSize: 12 }}
                    />
                    <Tooltip
                      labelFormatter={(time: number) => formatDateTime(new Date(time))}
                    />
                    {chart.lines.length > 1 && <Legend />}
                    {chart.lines.map((line) => (
                      <Line
                        key={line.key}
                        type="monotone"
                        dataKey={line.key}
                        name={line.label}
                        stroke={line.color}
                        strokeWidth={2}
                        dot={{ r: 3 }}
                        connectNulls
                        isAnimationActive={false}
                      />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </SectionCard>
        );
      })}
    </div>
  );
}

function Summary({ progress }: { progress: IPatientProgress }) {
  const { conditionChanges, medicationDoses, checklistTasks, visits } = progress;

  return (
    <>
      <SectionCard
        title="Care plan goals"
        description="From the most recent care plan."
        className="break-inside-avoid"
      >
        {progress.goals.length === 0 ? (
          <p className="text-sm text-muted-foreground">No care plan goals yet.</p>
        ) : (
          <ul className="space-y-3">
            {progress.goals.map((goal) => (
              <li
                key={goal._id}
                className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1"
              >
                <div className="min-w-0">
                  <p className="text-sm text-gray-900">{goal.description}</p>
                  {goal.targetDate && (
                    <p className="text-xs text-muted-foreground">
                      Target date {formatDay(goal.targetDate)}
                    </p>
                  )}
                </div>
                <Badge variant={GOAL_STATUS[goal.status].variant}>
                  {GOAL_STATUS[goal.status].label}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <CountCard
          title="Condition in nursing notes"
          counts={[
            { label: "Improved", value: conditionChanges.improved },
            { label: "No change", value: conditionChanges.no_change },
            { label: "Deteriorated", value: conditionChanges.deteriorated, isConcern: true },
          ]}
        />
        <CountCard
          title="Medication doses"
          counts={[
            { label: "Given", value: medicationDoses.given },
            { label: "Missed", value: medicationDoses.missed, isConcern: true },
            { label: "Refused", value: medicationDoses.refused },
          ]}
        />
        <CountCard
          title="Daily checklist tasks"
          counts={[
            { label: "Done", value: checklistTasks.done },
            { label: "Not done", value: checklistTasks.not_done, isConcern: true },
            { label: "Refused", value: checklistTasks.refused },
            { label: "Not needed", value: checklistTasks.not_needed },
          ]}
        />
        <CountCard
          title="Visits"
          counts={VISIT_STATUSES.map((status) => ({
            label: humanize(status),
            value: visits[status],
            isConcern: status === "missed",
          }))}
        />
        <CountCard
          title="Incidents"
          counts={[{ label: "Reported", value: progress.incidents, isConcern: true }]}
        />
      </div>
    </>
  );
}

interface CountCardProps {
  title: string;
  counts: Array<{ label: string; value?: number; isConcern?: boolean }>;
}

function CountCard({ title, counts }: CountCardProps) {
  return (
    <SectionCard title={title} className="break-inside-avoid">
      <dl className="space-y-1.5">
        {counts.map(({ label, value = 0, isConcern }) => (
          <div key={label} className="flex items-center justify-between gap-3 text-sm">
            <dt className="text-gray-600">{label}</dt>
            <dd
              className={cn(
                "font-semibold tabular-nums",
                isConcern && value > 0 ? "text-red-700" : "text-gray-900"
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </SectionCard>
  );
}

function AssessmentTimeline({
  assessments,
}: {
  assessments: IPatientProgress["assessments"];
}) {
  return (
    <SectionCard title="Assessments" description="Oldest first.">
      {assessments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No assessments were recorded in these dates.
        </p>
      ) : (
        <ol className="ml-1 space-y-5 border-l border-slate-200 pl-5">
          {assessments.map((assessment) => (
            <li key={assessment._id} className="relative break-inside-avoid">
              <span
                aria-hidden
                className="absolute -left-[26px] top-1.5 size-2.5 rounded-full bg-blue-600"
              />
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-gray-900">
                  {formatDateTime(assessment.occurredAt)}
                </span>
                <Badge variant={assessment.assessmentType === "initial" ? "info" : "primary"}>
                  {assessment.assessmentType === "initial" ? "Initial" : "Review"}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {assessment.author.name}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-line text-sm text-gray-900">
                {assessment.generalCondition}
              </p>
              <p className="mt-1 text-sm text-gray-600">
                {[
                  assessment.mobility && `Mobility: ${humanize(assessment.mobility).toLowerCase()}`,
                  assessment.mentalState &&
                    `Mental state: ${humanize(assessment.mentalState).toLowerCase()}`,
                  assessment.painScore != null && `Pain: ${assessment.painScore} out of 10`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <LevelBadge level={assessment.fallRisk} suffix="fall risk" />
                <LevelBadge
                  level={assessment.pressureSoreRisk}
                  suffix="pressure sore risk"
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );
}
