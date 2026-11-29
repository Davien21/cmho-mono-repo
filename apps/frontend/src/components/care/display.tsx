import { ReactNode } from "react";
import { Clock, LucideIcon, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  VITAL_FIELDS,
  formatDateTime,
  hasVitals,
  humanize,
  isVitalAbnormal,
} from "@/lib/care";
import {
  IAuthor,
  IVitals,
  StaffAvailability,
  VisitStatus,
} from "@/types/care";

type BadgeVariant = "primary" | "secondary" | "success" | "danger" | "warning" | "info";

const VISIT_STATUS: Record<VisitStatus, { label: string; variant: BadgeVariant }> = {
  scheduled: { label: "Scheduled", variant: "info" },
  in_progress: { label: "In progress", variant: "warning" },
  completed: { label: "Completed", variant: "success" },
  missed: { label: "Missed", variant: "danger" },
  cancelled: { label: "Cancelled", variant: "primary" },
};

export function VisitStatusBadge({ status }: { status: VisitStatus }) {
  const { label, variant } = VISIT_STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const AVAILABILITY: Record<StaffAvailability, { label: string; variant: BadgeVariant }> = {
  available: { label: "Available", variant: "success" },
  unavailable: { label: "Unavailable", variant: "danger" },
  on_leave: { label: "On leave", variant: "warning" },
};

export function AvailabilityBadge({ availability }: { availability?: StaffAvailability }) {
  const { label, variant } = AVAILABILITY[availability || "available"];
  return <Badge variant={variant}>{label}</Badge>;
}

const TONES: Record<string, BadgeVariant> = {
  high: "danger",
  serious: "danger",
  medium: "warning",
  moderate: "warning",
  low: "success",
  minor: "info",
};

// For risk levels and severities: high and serious read red, low reads green.
export function LevelBadge({ level, suffix }: { level?: string | null; suffix?: string }) {
  if (!level) return null;
  return (
    <Badge variant={TONES[level] || "primary"}>
      {humanize(level)}
      {suffix ? ` ${suffix}` : ""}
    </Badge>
  );
}

interface RecordMetaProps {
  author: IAuthor;
  occurredAt: string;
  createdAt: string;
  isLateEntry?: boolean;
  lateReason?: string;
  className?: string;
}

// Who recorded something and when. A late entry shows both the visit time and
// the time it was entered.
export function RecordMeta({
  author,
  occurredAt,
  createdAt,
  isLateEntry,
  lateReason,
  className,
}: RecordMetaProps) {
  return (
    <div className={cn("text-xs text-muted-foreground", className)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium text-foreground">{author.name}</span>
        <span>{author.role}</span>
        <span aria-hidden>·</span>
        <span>{formatDateTime(occurredAt)}</span>
        {isLateEntry && (
          <Badge variant="warning" className="gap-1">
            <Clock className="size-3" />
            Late entry
          </Badge>
        )}
      </div>
      {isLateEntry && (
        <p className="mt-1">
          Entered {formatDateTime(createdAt)}
          {lateReason ? `. ${lateReason}` : ""}
        </p>
      )}
    </div>
  );
}

export function VitalsSummary({ vitals }: { vitals?: IVitals | null }) {
  if (!hasVitals(vitals)) return null;

  return (
    <div className="flex flex-wrap gap-1.5">
      {VITAL_FIELDS.filter((field) => vitals![field.key] != null).map((field) => {
        const value = vitals![field.key];
        const abnormal = isVitalAbnormal(field.key, value);

        return (
          <span
            key={field.key}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs",
              abnormal
                ? "border-red-200 bg-red-50 font-medium text-red-800"
                : "border-slate-200 bg-slate-50 text-slate-700"
            )}
          >
            {abnormal && <TriangleAlert className="size-3" />}
            {field.label} {value}
            {field.unit === "%" || field.unit === "°C" ? "" : " "}
            {field.unit}
          </span>
        );
      })}
    </div>
  );
}

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function EmptyState({ icon: Icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="rounded-lg border border-dashed bg-white px-6 py-10 text-center">
      {Icon && <Icon className="mx-auto mb-3 size-8 text-muted-foreground" />}
      <p className="font-medium text-gray-900">{title}</p>
      {description && (
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

interface SectionCardProps {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}

export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  bodyClassName,
}: SectionCardProps) {
  return (
    <section className={cn("rounded-lg border bg-white shadow-sm", className)}>
      {(title || action) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
          <div>
            {title && <h2 className="font-semibold text-gray-900">{title}</h2>}
            {description && (
              <p className="text-sm text-muted-foreground">{description}</p>
            )}
          </div>
          {action}
        </header>
      )}
      <div className={cn("p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

interface StatCardProps {
  label: string;
  value: number | string;
  icon?: LucideIcon;
  tone?: "neutral" | "danger" | "warning" | "success";
  hint?: string;
}

const STAT_TONES = {
  neutral: "text-gray-900",
  danger: "text-red-700",
  warning: "text-amber-700",
  success: "text-green-700",
};

export function StatCard({ label, value, icon: Icon, tone = "neutral", hint }: StatCardProps) {
  return (
    <div className="rounded-lg border bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{label}</span>
        {Icon && <Icon className="size-4" />}
      </div>
      <p className={cn("mt-1 text-2xl font-semibold", STAT_TONES[tone])}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

// Shown when a code could not be texted or emailed because no provider is
// connected, so the portal can still be demonstrated end to end.
export function DemoCodeNote({ code, sentTo }: { code?: string; sentTo?: string }) {
  if (!code) return null;

  return (
    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
      <span className="font-medium">Demo mode.</span> Text and email sending is
      not connected yet, so the code{sentTo ? ` for ${sentTo}` : ""} is shown
      here: <span className="font-mono font-semibold tracking-widest">{code}</span>
    </div>
  );
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm text-gray-900">{children || "Not recorded"}</dd>
    </div>
  );
}
