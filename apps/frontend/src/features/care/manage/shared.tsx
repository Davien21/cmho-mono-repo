import { ReactNode, useEffect } from "react";
import { Link } from "react-router-dom";
import { TriangleAlert } from "lucide-react";

import { EmptyState } from "@/components/care/display";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { IPatientRef } from "@/types/care";

interface FilterPillsProps {
  options: Array<{ value: string; label: string; count?: number }>;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

export function FilterPills({ options, value, onChange, className }: FilterPillsProps) {
  return (
    <div
      className={cn(
        "flex w-fit max-w-full overflow-x-auto rounded-md border bg-white p-0.5",
        className
      )}
    >
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          onClick={() => onChange(option.value)}
          className={cn(
            "whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium transition-colors",
            value === option.value
              ? "bg-blue-600 text-white"
              : "text-gray-600 hover:bg-gray-100"
          )}
        >
          {option.label}
          {option.count !== undefined && ` (${option.count})`}
        </button>
      ))}
    </div>
  );
}

interface PatientLinkProps {
  id: string;
  name: string;
  tab?: string;
  className?: string;
}

export function PatientLink({ id, name, tab, className }: PatientLinkProps) {
  return (
    <Link
      to={`/care/patients/${id}${tab ? `?tab=${tab}` : ""}`}
      className={cn("font-medium text-blue-600 hover:underline", className)}
    >
      {name}
    </Link>
  );
}

// Cross-patient lists fill the patient in as an object; a patient's own lists send only the id.
export const patientRefOf = (patient: string | IPatientRef) =>
  typeof patient === "string" ? null : patient;

export function TextBlock({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-0.5 whitespace-pre-line text-sm text-gray-900">{children}</div>
    </div>
  );
}

export function ListSkeleton({ rows = 4, className = "h-24" }: { rows?: number; className?: string }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className={cn("w-full rounded-lg", className)} />
      ))}
    </div>
  );
}

export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={TriangleAlert}
      title={`Could not load ${what}`}
      description="Check your connection and try again."
      action={
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

interface PagerProps {
  page: number;
  total: number;
  limit: number;
  onChange: (page: number) => void;
}

export function Pager({ page, total, limit, onChange }: PagerProps) {
  const pages = Math.max(1, Math.ceil(total / limit));

  // Acknowledging or reviewing the last item on the last page leaves that page empty.
  useEffect(() => {
    if (page > pages) onChange(pages);
  }, [page, pages, onChange]);

  if (pages <= 1) return null;

  return (
    <div className="flex items-center justify-between gap-3">
      <Button variant="outline" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        Previous
      </Button>
      <span className="text-sm text-muted-foreground">
        Page {page} of {pages}
      </span>
      <Button variant="outline" disabled={page >= pages} onClick={() => onChange(page + 1)}>
        Next
      </Button>
    </div>
  );
}
