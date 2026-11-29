import { Fragment, ReactNode, useEffect, useState } from "react";
import { LucideIcon } from "lucide-react";

import { FormDialog } from "@/components/care/FormDialog";
import { DetailRow, EmptyState, RecordMeta } from "@/components/care/display";
import { Field, LateEntryValue, TextareaField } from "@/components/care/fields";
import { Button, ButtonProps } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetPatientRecordsQuery } from "@/store/care-slice";
import { VITAL_FIELDS, isVitalAbnormal } from "@/lib/care";
import { cn } from "@/lib/utils";
import {
  CareRecordKind,
  CareRecordOf,
  ICareRecord,
  IPatient,
  IVitals,
} from "@/types/care";

export function usePatientRecords<K extends CareRecordKind>(patientId: string, kind: K) {
  const { data, isLoading, isError, refetch } = useGetPatientRecordsQuery({
    patientId,
    kind,
  });

  return {
    records: (data?.data ?? []) as CareRecordOf<K>[],
    isLoading,
    isError: isError && !data,
    refetch,
  };
}

export const hasAbnormalVitals = (vitals?: IVitals) =>
  !!vitals && VITAL_FIELDS.some((field) => isVitalAbnormal(field.key, vitals[field.key]));

// A late entry with its time cleared cannot be sent; this is what to tell the person.
export const lateEntryProblem = (value: LateEntryValue) =>
  value.isLateEntry && !value.occurredAt ? "Enter when the care was given" : "";

interface TabIntroProps {
  patient: IPatient;
  text: string;
  canWrite: boolean;
  // The add button. Left out for a discharged patient, with the reason shown instead.
  children?: ReactNode;
}

export function TabIntro({ patient, text, canWrite, children }: TabIntroProps) {
  const isDischarged = patient.status === "discharged";

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-600 sm:text-base">{text}</p>
        {canWrite && !isDischarged && children}
      </div>
      {canWrite && isDischarged && (
        <p className="rounded-md border bg-slate-50 px-3 py-2 text-sm text-gray-600">
          This patient has been discharged, so nothing new can be recorded here.
        </p>
      )}
    </div>
  );
}

export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, index) => (
        <Skeleton key={index} className="h-28 w-full rounded-lg" />
      ))}
    </div>
  );
}

export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      title="This could not be loaded"
      description="Check your connection and try again."
      action={
        <Button variant="outline" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

interface RecordListProps<T> {
  records: T[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  empty: { icon: LucideIcon; title: string; description?: string };
  children: (record: T) => ReactNode;
}

export function RecordList<T extends { _id: string }>({
  records,
  isLoading,
  isError,
  onRetry,
  empty,
  children,
}: RecordListProps<T>) {
  if (isLoading) return <ListSkeleton />;
  if (isError) return <LoadError onRetry={onRetry} />;
  if (records.length === 0) return <EmptyState {...empty} />;

  return (
    <ul className="space-y-3">
      {records.map((record) => (
        <Fragment key={record._id}>{children(record)}</Fragment>
      ))}
    </ul>
  );
}

interface RecordCardProps {
  record: ICareRecord;
  aside?: ReactNode;
  children: ReactNode;
}

export function RecordCard({ record, aside, children }: RecordCardProps) {
  return (
    <li className="space-y-3 rounded-lg border bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <RecordMeta
          author={record.author}
          occurredAt={record.occurredAt}
          createdAt={record.createdAt}
          isLateEntry={record.isLateEntry}
          lateReason={record.lateReason}
        />
        {aside}
      </div>
      {children}
    </li>
  );
}

// A labelled line of a record that is skipped when nothing was recorded for it.
export function Detail({ label, children }: { label: string; children?: ReactNode }) {
  if (children == null || children === "" || children === false) return null;

  return (
    <DetailRow label={label}>
      <div className="whitespace-pre-line">{children}</div>
    </DetailRow>
  );
}

interface ChoiceFieldProps<T extends string> {
  label: string;
  value: T | "";
  onChange: (value: T | "") => void;
  options: Array<{ value: T; label: string }>;
  // Tapping the chosen answer again clears it, unless an answer is required.
  required?: boolean;
  hideLabel?: boolean;
  className?: string;
}

// Tap-sized buttons for a short list of answers, for use on a phone.
export function ChoiceField<T extends string>({
  label,
  value,
  onChange,
  options,
  required,
  hideLabel,
  className,
}: ChoiceFieldProps<T>) {
  const buttons = (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "grid gap-2",
        options.length === 3 ? "grid-cols-3" : "grid-cols-2 sm:grid-cols-4"
      )}
    >
      {options.map((option) => {
        const isChosen = option.value === value;

        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={isChosen}
            onClick={() => {
              if (!isChosen) onChange(option.value);
              else if (!required) onChange("");
            }}
            className={cn(
              "min-h-11 rounded-md border px-2 py-2 text-sm font-medium leading-tight transition-colors",
              isChosen
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-input bg-white text-gray-700 hover:bg-gray-50"
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  if (hideLabel) return <div className={className}>{buttons}</div>;

  return (
    <Field label={label} className={className}>
      {buttons}
    </Field>
  );
}

interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  label: string;
  placeholder?: string;
  submitLabel: string;
  submitVariant?: ButtonProps["variant"];
  isLoading?: boolean;
  onSubmit: (reason: string) => void;
}

// A small dialog for an action that needs a written reason or note first.
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder,
  submitLabel,
  submitVariant,
  isLoading,
  onSubmit,
}: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  const [isMissing, setIsMissing] = useState(false);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setIsMissing(false);
  }, [open]);

  const submit = () => {
    if (isLoading) return;
    if (!reason.trim()) return setIsMissing(true);
    onSubmit(reason.trim());
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      submitLabel={submitLabel}
      submitVariant={submitVariant}
      isLoading={isLoading}
      onSubmit={submit}
    >
      <TextareaField
        label={label}
        placeholder={placeholder}
        value={reason}
        error={isMissing && !reason.trim() ? "Please fill this in" : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
    </FormDialog>
  );
}
