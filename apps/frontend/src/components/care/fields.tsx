import { ReactNode, forwardRef, useId, useState } from "react";
import { X } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { VITAL_FIELDS, toDateTimeInput } from "@/lib/care";
import { IVitals } from "@/types/care";

interface FieldProps {
  label: string;
  // The id of the control inside, so the label focuses it and names it.
  htmlFor?: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
}: FieldProps) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </Label>
      {children}
      {hint && !error && <span className="text-xs text-muted-foreground">{hint}</span>}
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}

interface SelectFieldProps<T extends string> {
  label: string;
  value: T | "" | undefined;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  placeholder?: string;
  error?: string;
  hint?: string;
  className?: string;
  disabled?: boolean;
}

export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  placeholder = "Choose",
  error,
  hint,
  className,
  disabled,
}: SelectFieldProps<T>) {
  const id = useId();

  return (
    <Field
      label={label}
      htmlFor={id}
      error={error}
      hint={hint}
      className={className}
    >
      <Select
        value={value || undefined}
        onValueChange={(next) => onChange(next as T)}
        disabled={disabled}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem
              key={option.value}
              value={option.value}
              disabled={option.disabled}
            >
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

interface TextareaFieldProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  hint?: string;
}

export const TextareaField = forwardRef<HTMLTextAreaElement, TextareaFieldProps>(
  ({ label, error, hint, className, rows = 3, ...props }, ref) => {
    const generatedId = useId();
    const id = props.id ?? generatedId;

    return (
      <Field
        label={label}
        htmlFor={id}
        error={error}
        hint={hint}
        className={className}
      >
        <textarea
          ref={ref}
          rows={rows}
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm placeholder:text-gray-400 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          {...props}
          id={id}
        />
      </Field>
    );
  }
);

TextareaField.displayName = "TextareaField";

interface TagInputProps {
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
  hint?: string;
  tone?: "neutral" | "danger";
}

// A list of short entries, such as allergies or tasks. Enter or a comma adds one.
export function TagInput({
  label,
  values,
  onChange,
  placeholder,
  hint = "Press Enter after each one",
  tone = "neutral",
}: TagInputProps) {
  const [draft, setDraft] = useState("");
  const id = useId();

  const add = () => {
    const value = draft.trim();
    if (value && !values.includes(value)) onChange([...values, value]);
    setDraft("");
  };

  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-input px-2 py-1.5">
        {values.map((value) => (
          <span
            key={value}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium",
              tone === "danger"
                ? "bg-red-100 text-red-800"
                : "bg-slate-100 text-slate-700"
            )}
          >
            {value}
            <button
              type="button"
              aria-label={`Remove ${value}`}
              onClick={() => onChange(values.filter((item) => item !== value))}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add();
            }
          }}
          onBlur={add}
          placeholder={values.length ? "" : placeholder}
          className="min-w-32 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-gray-400"
        />
      </div>
    </Field>
  );
}

export interface LateEntryValue {
  isLateEntry: boolean;
  occurredAt: string;
  lateReason: string;
}

export const emptyLateEntry = (): LateEntryValue => ({
  isLateEntry: false,
  occurredAt: toDateTimeInput(),
  lateReason: "",
});

// The fields to send with a record: nothing extra unless it is a late entry.
export const lateEntryPayload = (value: LateEntryValue) =>
  value.isLateEntry
    ? {
        isLateEntry: true,
        occurredAt: new Date(value.occurredAt).toISOString(),
        lateReason: value.lateReason || undefined,
      }
    : {};

interface LateEntryFieldsProps {
  value: LateEntryValue;
  onChange: (value: LateEntryValue) => void;
}

// For care written on paper and typed in later: keeps the real visit time.
export function LateEntryFields({ value, onChange }: LateEntryFieldsProps) {
  return (
    <div className="space-y-3 rounded-md border border-dashed p-3">
      <label className="flex cursor-pointer items-start gap-2 text-sm">
        <Checkbox
          checked={value.isLateEntry}
          onCheckedChange={(checked) =>
            onChange({ ...value, isLateEntry: checked === true })
          }
          className="mt-0.5"
        />
        <span>
          <span className="font-medium">This is a late entry</span>
          <span className="block text-xs text-muted-foreground">
            Tick this if the care was written on paper and you are entering it
            afterwards.
          </span>
        </span>
      </label>

      {value.isLateEntry && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            type="datetime-local"
            label="When the care was given"
            value={value.occurredAt}
            max={toDateTimeInput()}
            onChange={(event) =>
              onChange({ ...value, occurredAt: event.target.value })
            }
          />
          <Input
            label="Why it is late"
            placeholder="For example: no network at the home"
            value={value.lateReason}
            onChange={(event) =>
              onChange({ ...value, lateReason: event.target.value })
            }
          />
        </div>
      )}
    </div>
  );
}

// Vitals are typed as text while editing; this turns them into numbers to send.
export type VitalsDraft = Partial<Record<keyof IVitals, string>>;

export const vitalsPayload = (draft: VitalsDraft): IVitals | undefined => {
  const entries = Object.entries(draft)
    .filter(([, value]) => value !== undefined && value.trim() !== "")
    .map(([key, value]) => [key, Number(value)]);

  return entries.length ? Object.fromEntries(entries) : undefined;
};

interface VitalsFieldsProps {
  value: VitalsDraft;
  onChange: (value: VitalsDraft) => void;
}

export function VitalsFields({ value, onChange }: VitalsFieldsProps) {
  return (
    <div>
      <Label className="text-sm font-medium">Vital signs</Label>
      <div className="mt-1 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {VITAL_FIELDS.map((field) => (
          <Input
            key={field.key}
            type="number"
            inputMode="decimal"
            step={field.step ?? 1}
            label={`${field.label} (${field.unit})`}
            labelClassName="text-xs font-normal text-muted-foreground"
            value={value[field.key] ?? ""}
            onChange={(event) =>
              onChange({ ...value, [field.key]: event.target.value })
            }
          />
        ))}
      </div>
    </div>
  );
}
