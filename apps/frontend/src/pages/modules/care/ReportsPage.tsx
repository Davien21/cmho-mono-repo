import { ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Download, Printer } from "lucide-react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState, LevelBadge, SectionCard } from "@/components/care/display";
import { INCIDENT_TYPES } from "@/components/care/records/IncidentDialog";
import { PatientPicker } from "@/components/care/records/PatientPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Input } from "@/components/ui/input";
import {
  FilterPills,
  ListSkeleton,
  LoadError,
  PatientLink,
} from "@/features/care/manage/shared";
import { useGetAgencyReportQuery } from "@/store/care-slice";
import {
  addDays,
  downloadCsv,
  formatDay,
  fullName,
  humanize,
  toDayString,
} from "@/lib/care";
import { cn } from "@/lib/utils";
import { IAgencyReport, VisitStatus } from "@/types/care";

type Row = Array<string | number>;

const RANGES = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
];

const rangeStart = (days: number) => toDayString(addDays(new Date(), 1 - days));

const VISIT_STATUSES: Array<{ value: VisitStatus; label: string }> = [
  { value: "completed", label: "Completed" },
  { value: "missed", label: "Missed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "in_progress", label: "In progress" },
  { value: "scheduled", label: "Still to do" },
];

const incidentTypeLabel = (type: string) =>
  INCIDENT_TYPES.find((item) => item.value === type)?.label ?? humanize(type);

// Report days are plain "YYYY-MM-DD"; reading them as local time keeps the day from shifting.
const dayToDate = (day: string) => new Date(`${day}T00:00:00`);

const formatShortDay = (day: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(
    dayToDate(day)
  );

const countRows = (counts: Record<string, number | undefined>, label: (key: string) => string) =>
  Object.entries(counts).map(([key, count]): [string, number] => [label(key), count ?? 0]);

export default function ReportsPage() {
  return (
    <CarePage managerOnly>
      <Reports />
    </CarePage>
  );
}

function Reports() {
  const today = toDayString();
  const [from, setFrom] = useState(() => rangeStart(30));
  const [to, setTo] = useState(today);
  const isRangeValid = !!from && !!to && from <= to;

  const { currentData, isFetching, refetch } = useGetAgencyReportQuery(
    { from, to },
    { skip: !isRangeValid }
  );
  const report = currentData?.data;

  const activeRange =
    to === today
      ? RANGES.find((range) => from === rangeStart(Number(range.value)))?.value ?? ""
      : "";
  const fileName = (section: string) => `${section}-${from}-to-${to}.csv`;

  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="flex flex-col gap-3 print:hidden sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-600 sm:text-base">
          What the agency did in a period: patients, visits, tasks, incidents and
          records.
        </p>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer />
          Print
        </Button>
      </div>

      <div className="flex flex-col gap-3 print:hidden lg:flex-row lg:items-end lg:justify-between">
        <FilterPills
          value={activeRange}
          options={RANGES}
          onChange={(days) => {
            setFrom(rangeStart(Number(days)));
            setTo(today);
          }}
        />
        <div className="grid grid-cols-2 gap-3">
          <Input
            type="date"
            label="From"
            className="bg-white"
            value={from}
            max={to || today}
            onChange={(event) => setFrom(event.target.value)}
          />
          <Input
            type="date"
            label="To"
            className="bg-white"
            value={to}
            min={from || undefined}
            max={today}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
      </div>

      {isRangeValid && (
        <h1 className="hidden text-lg font-semibold text-gray-900 print:block">
          Home care report, {formatDay(dayToDate(from))} to {formatDay(dayToDate(to))}
        </h1>
      )}

      {!isRangeValid ? (
        <EmptyState
          title="Choose the dates for the report"
          description="The first date must be on or before the last date."
        />
      ) : !report && isFetching ? (
        <ListSkeleton className="h-48" />
      ) : !report ? (
        <LoadError what="the report" onRetry={refetch} />
      ) : (
        <>
          <PatientsSection report={report} fileName={fileName("patients")} />
          <VisitsSection report={report} fileName={fileName("visits-and-tasks")} />
          <IncidentsSection report={report} fileName={fileName("incidents")} />
          <ActivitySection report={report} fileName={fileName("agency-activity")} />
        </>
      )}

      <ProgressSection />
    </div>
  );
}

interface SectionProps {
  report: IAgencyReport;
  fileName: string;
}

function PatientsSection({ report, fileName }: SectionProps) {
  const { active, admitted, discharged } = report.patients;

  const csv = (): Row[] => [
    ["Patient", "Patient number", "Change", "Date", "Details"],
    ...admitted.map((patient) => [
      fullName(patient),
      patient.patientNumber,
      "Admitted",
      formatDay(patient.admittedAt),
      patient.reasonForCare,
    ]),
    ...discharged.map((patient) => [
      fullName(patient),
      patient.patientNumber,
      "Discharged",
      formatDay(patient.discharge.at),
      patient.discharge.reason,
    ]),
  ];

  return (
    <SectionCard title="Patients" action={<CsvButton fileName={fileName} rows={csv} />}>
      <div className="space-y-4">
        <Figures>
          <Figure label="Receiving care now" value={active} />
          <Figure label="Admitted in this period" value={admitted.length} />
          <Figure label="Discharged in this period" value={discharged.length} />
        </Figures>

        <div className="grid gap-4 md:grid-cols-2">
          <Block title="Admitted">
            {admitted.length === 0 ? (
              <Quiet>Nobody was admitted in this period.</Quiet>
            ) : (
              <ul className="divide-y rounded-md border">
                {admitted.map((patient) => (
                  <PatientChange
                    key={patient._id}
                    id={patient._id}
                    name={fullName(patient)}
                    patientNumber={patient.patientNumber}
                    date={patient.admittedAt}
                    details={patient.reasonForCare}
                  />
                ))}
              </ul>
            )}
          </Block>
          <Block title="Discharged">
            {discharged.length === 0 ? (
              <Quiet>Nobody was discharged in this period.</Quiet>
            ) : (
              <ul className="divide-y rounded-md border">
                {discharged.map((patient) => (
                  <PatientChange
                    key={patient._id}
                    id={patient._id}
                    name={fullName(patient)}
                    patientNumber={patient.patientNumber}
                    date={patient.discharge.at}
                    details={patient.discharge.reason}
                  />
                ))}
              </ul>
            )}
          </Block>
        </div>
      </div>
    </SectionCard>
  );
}

interface PatientChangeProps {
  id: string;
  name: string;
  patientNumber: string;
  date: string;
  details: string;
}

function PatientChange({ id, name, patientNumber, date, details }: PatientChangeProps) {
  return (
    <li className="px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="text-sm">
          <PatientLink id={id} name={name} />{" "}
          <span className="text-xs text-muted-foreground">{patientNumber}</span>
        </p>
        <p className="text-xs text-muted-foreground">{formatDay(date)}</p>
      </div>
      <p className="text-sm text-gray-700">{details}</p>
    </li>
  );
}

function VisitsSection({ report, fileName }: SectionProps) {
  const { visits, tasks } = report;
  const doses = tasks.medicationDoses;

  const staffRows: Row[] = visits.byStaff.map((staff) => [
    staff.name,
    staff.total,
    staff.completed,
    staff.missed,
  ]);
  const taskRows: Row[] = tasks.checklistTasks.map((task) => [
    task.label,
    task.done,
    task.not_done,
    task.refused,
    task.not_needed,
  ]);

  const csv = (): Row[] => [
    ["Group", "Item", "Measure", "Count"],
    ["Visits", "All visits", "Visits", visits.total],
    ...VISIT_STATUSES.map(({ value, label }): Row => [
      "Visits by status",
      label,
      "Visits",
      visits.byStatus[value] ?? 0,
    ]),
    ["Check-ins", "By GPS instead of the code", "Visits", visits.gpsCheckIns],
    ...visits.byStaff.flatMap((staff): Row[] => [
      ["Visits by staff member", staff.name, "Visits", staff.total],
      ["Visits by staff member", staff.name, "Completed", staff.completed],
      ["Visits by staff member", staff.name, "Missed", staff.missed],
    ]),
    ["Medication doses", "Given", "Doses", doses.given],
    ["Medication doses", "Missed", "Doses", doses.missed],
    ["Medication doses", "Refused", "Doses", doses.refused],
    ["Daily checklists", "Recorded", "Checklists", tasks.checklists],
    ...tasks.checklistTasks.flatMap((task): Row[] => [
      ["Checklist tasks", task.label, "Done", task.done],
      ["Checklist tasks", task.label, "Not done", task.not_done],
      ["Checklist tasks", task.label, "Refused", task.refused],
      ["Checklist tasks", task.label, "Not needed", task.not_needed],
    ]),
  ];

  return (
    <SectionCard
      title="Visits and completed tasks"
      action={<CsvButton fileName={fileName} rows={csv} />}
    >
      <div className="space-y-4">
        <Block title="Visits">
          <Figures>
            <Figure label="All visits" value={visits.total} />
            {VISIT_STATUSES.map(({ value, label }) => (
              <Figure
                key={value}
                label={label}
                value={visits.byStatus[value] ?? 0}
                tone={value === "missed" && visits.byStatus.missed ? "danger" : undefined}
              />
            ))}
            <Figure
              label="Checked in by GPS instead of the code"
              value={visits.gpsCheckIns}
            />
          </Figures>
        </Block>

        <Block title="Visits by staff member">
          <SimpleTable
            head={["Staff member", "Visits", "Completed", "Missed"]}
            rows={staffRows}
            empty="No visits were planned in this period."
          />
        </Block>

        <Block title="Medication doses">
          <Figures>
            <Figure label="Given" value={doses.given} />
            <Figure
              label="Missed"
              value={doses.missed}
              tone={doses.missed ? "danger" : undefined}
            />
            <Figure label="Refused" value={doses.refused} />
          </Figures>
        </Block>

        <Block title="Daily checklists">
          <Figures>
            <Figure label="Checklists recorded" value={tasks.checklists} />
          </Figures>
          <SimpleTable
            head={["Task", "Done", "Not done", "Refused", "Not needed"]}
            rows={taskRows}
            empty="No checklist tasks were recorded in this period."
          />
        </Block>
      </div>
    </SectionCard>
  );
}

function IncidentsSection({ report, fileName }: SectionProps) {
  const { total, open, byType, bySeverity, list } = report.incidents;

  const csv = (): Row[] => [
    [
      "Date",
      "Patient",
      "Patient number",
      "Type",
      "Severity",
      "Status",
      "Reported by",
      "What happened",
    ],
    ...list.map((incident) => [
      formatDay(incident.occurredAt),
      fullName(incident.patient),
      incident.patient?.patientNumber ?? "",
      incidentTypeLabel(incident.incidentType),
      humanize(incident.severity),
      humanize(incident.incidentStatus),
      incident.reportedBy,
      incident.description,
    ]),
  ];

  return (
    <SectionCard title="Incidents" action={<CsvButton fileName={fileName} rows={csv} />}>
      <div className="space-y-4">
        <Figures>
          <Figure label="Reported" value={total} />
          <Figure
            label="Still open"
            value={open}
            tone={open ? "danger" : undefined}
          />
        </Figures>

        {total > 0 && (
          <div className="grid gap-4 md:grid-cols-2">
            <Block title="By type">
              <SimpleTable
                head={["Type", "Incidents"]}
                rows={countRows(byType, incidentTypeLabel)}
              />
            </Block>
            <Block title="By severity">
              <SimpleTable
                head={["Severity", "Incidents"]}
                rows={countRows(bySeverity, humanize)}
              />
            </Block>
          </div>
        )}

        <Block title="Every incident">
          {list.length === 0 ? (
            <Quiet>No incidents were reported in this period.</Quiet>
          ) : (
            <ul className="divide-y rounded-md border">
              {list.map((incident) => (
                <li key={incident._id} className="space-y-1 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-gray-900">
                      {incidentTypeLabel(incident.incidentType)}
                    </span>
                    <LevelBadge level={incident.severity} />
                    <Badge
                      variant={incident.incidentStatus === "open" ? "warning" : "success"}
                    >
                      {humanize(incident.incidentStatus)}
                    </Badge>
                    <span className="text-xs text-muted-foreground sm:ml-auto">
                      {formatDay(incident.occurredAt)}
                    </span>
                  </div>
                  <p className="text-sm text-gray-700">{incident.description}</p>
                  <p className="text-xs text-muted-foreground">
                    {incident.patient && (
                      <>
                        <PatientLink
                          id={incident.patient._id}
                          name={fullName(incident.patient)}
                          tab="incidents"
                        />
                        {" · "}
                      </>
                    )}
                    Reported by {incident.reportedBy}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
    </SectionCard>
  );
}

const CHART_CONFIG = { count: { label: "Records", color: "#2563eb" } };

function ActivitySection({ report, fileName }: SectionProps) {
  const { totalRecords, lateEntries, byKind, byStaff, perDay } = report.activity;

  const counts = new Map(perDay.map((entry) => [entry.day, entry.count]));
  const days: Array<{ day: string; count: number }> = [];
  for (
    let date = dayToDate(report.from);
    toDayString(date) <= report.to;
    date = addDays(date, 1)
  ) {
    const day = toDayString(date);
    days.push({ day, count: counts.get(day) ?? 0 });
  }

  const csv = (): Row[] => [
    ["Group", "Item", "Measure", "Count"],
    ["Records", "All records", "Records", totalRecords],
    ["Records", "All records", "Late entries", lateEntries],
    ...days.map(({ day, count }): Row => ["Records per day", day, "Records", count]),
    ...countRows(byKind, humanize).map(([kind, count]): Row => [
      "Records by kind",
      kind,
      "Records",
      count,
    ]),
    ...byStaff.flatMap((staff): Row[] => [
      ["Records by staff member", `${staff.name} (${staff.role})`, "Records", staff.records],
      [
        "Records by staff member",
        `${staff.name} (${staff.role})`,
        "Late entries",
        staff.lateEntries,
      ],
    ]),
  ];

  return (
    <SectionCard
      title="Agency activity"
      action={<CsvButton fileName={fileName} rows={csv} />}
    >
      <div className="space-y-4">
        <Figures>
          <Figure label="Records written" value={totalRecords} />
          <Figure
            label="Late entries"
            value={lateEntries}
            tone={lateEntries ? "warning" : undefined}
          />
        </Figures>

        <Block title="Records written per day">
          {totalRecords === 0 ? (
            <Quiet>No records were written in this period.</Quiet>
          ) : (
            <ChartContainer config={CHART_CONFIG} className="h-56 w-full">
              <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="day"
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                  tickFormatter={formatShortDay}
                />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(day) => formatDay(dayToDate(String(day)))}
                    />
                  }
                />
                <Bar dataKey="count" fill="var(--color-count)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ChartContainer>
          )}
        </Block>

        <div className="grid gap-4 md:grid-cols-2">
          <Block title="Records by kind">
            <SimpleTable
              head={["Kind of record", "Records"]}
              rows={countRows(byKind, humanize)}
              empty="No records were written in this period."
            />
          </Block>
          <Block title="Records by staff member">
            <SimpleTable
              head={["Staff member", "Records", "Late entries"]}
              rows={byStaff.map((staff) => [
                `${staff.name} (${staff.role})`,
                staff.records,
                staff.lateEntries,
              ])}
              empty="No records were written in this period."
            />
          </Block>
        </div>
      </div>
    </SectionCard>
  );
}

function ProgressSection() {
  const navigate = useNavigate();
  const [patientId, setPatientId] = useState("");

  return (
    <SectionCard
      title="Patient progress"
      description="Vital signs, goals and care over time for one patient."
      className="print:hidden"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-80">
          <PatientPicker value={patientId} onChange={setPatientId} />
        </div>
        <Button
          disabled={!patientId}
          onClick={() => navigate(`/care/patients/${patientId}?tab=progress`)}
        >
          Open their progress
        </Button>
      </div>
    </SectionCard>
  );
}

function CsvButton({ fileName, rows }: { fileName: string; rows: () => Row[] }) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="print:hidden"
      onClick={() => downloadCsv(fileName, rows())}
    >
      <Download />
      Download CSV
    </Button>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      {children}
    </div>
  );
}

function Quiet({ children }: { children: string }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

function Figures({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}

const FIGURE_TONES = { danger: "text-red-700", warning: "text-amber-700" };

interface FigureProps {
  label: string;
  value: number;
  tone?: keyof typeof FIGURE_TONES;
}

function Figure({ label, value, tone }: FigureProps) {
  return (
    <div className="rounded-md border bg-slate-50 px-3 py-2">
      <p className={cn("text-xl font-semibold text-gray-900", tone && FIGURE_TONES[tone])}>
        {value}
      </p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: Row[]; empty?: string }) {
  if (rows.length === 0) return empty ? <Quiet>{empty}</Quiet> : null;

  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-xs text-muted-foreground">
          <tr>
            {head.map((heading, index) => (
              <th
                key={heading}
                className={cn("px-3 py-2 font-medium", index ? "text-right" : "text-left")}
              >
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, index) => (
                <td
                  key={index}
                  className={cn(
                    "px-3 py-2",
                    index ? "text-right tabular-nums text-gray-700" : "text-gray-900"
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
