import { ReactNode, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  LucideIcon,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tone } from "../payroll";

export const Panel = ({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("rounded-2xl border bg-white shadow-sm", className)}
    {...props}
  >
    {children}
  </div>
);

export const PageHeader = ({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  children?: ReactNode;
}) => (
  <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
    <div className="min-w-0">
      <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
        {title}
      </h1>
      {subtitle && <p className="mt-1 text-sm text-gray-600">{subtitle}</p>}
    </div>
    {children && (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {children}
      </div>
    )}
  </div>
);

const toneClasses: Record<Tone, string> = {
  green: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  amber: "bg-amber-50 text-amber-900 ring-amber-600/25",
  red: "bg-red-50 text-red-800 ring-red-600/20",
  blue: "bg-blue-50 text-blue-800 ring-blue-600/20",
  gray: "bg-gray-100 text-gray-700 ring-gray-500/20",
};

const toneIcons: Record<Tone, LucideIcon> = {
  green: CheckCircle2,
  amber: AlertCircle,
  red: XCircle,
  blue: Clock,
  gray: RotateCcw,
};

export const StatusPill = ({
  tone,
  children,
  isMoving = false,
  icon,
  className,
}: {
  tone: Tone;
  children: ReactNode;
  isMoving?: boolean;
  icon?: LucideIcon;
  className?: string;
}) => {
  const Icon = isMoving ? Loader2 : (icon ?? toneIcons[tone]);
  return (
    <span
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset",
        toneClasses[tone],
        className
      )}
    >
      <Icon
        className={cn("h-3.5 w-3.5 shrink-0", isMoving && "animate-spin")}
      />
      {children}
    </span>
  );
};

const avatarColors = [
  "bg-blue-100 text-blue-800",
  "bg-emerald-100 text-emerald-800",
  "bg-violet-100 text-violet-800",
  "bg-amber-100 text-amber-900",
  "bg-rose-100 text-rose-800",
  "bg-cyan-100 text-cyan-800",
];

const initialsOf = (name: string) => {
  const words = name.trim().split(/\s+/);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
};

export const PersonAvatar = ({
  name,
  className,
}: {
  name: string;
  className?: string;
}) => {
  const hash = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
        avatarColors[hash % avatarColors.length],
        className
      )}
    >
      {initialsOf(name)}
    </span>
  );
};

export const EmptyState = ({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <Panel className="flex flex-col items-center px-6 py-12 text-center">
    <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-gray-100 text-gray-500">
      <Icon className="h-6 w-6" />
    </span>
    <h3 className="text-base font-semibold text-gray-900">{title}</h3>
    {children && (
      <p className="mt-1 max-w-sm text-sm text-gray-600">{children}</p>
    )}
    {action && <div className="mt-5">{action}</div>}
  </Panel>
);

export const ErrorState = ({
  title = "We could not load this",
  children = "Check your internet connection and try again.",
  onRetry,
}: {
  title?: string;
  children?: ReactNode;
  onRetry?: () => void;
}) => (
  <Panel className="flex flex-col items-center px-6 py-10 text-center">
    <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
      <AlertCircle className="h-6 w-6" />
    </span>
    <h3 className="text-base font-semibold text-gray-900">{title}</h3>
    <p className="mt-1 max-w-sm text-sm text-gray-600">{children}</p>
    {onRetry && (
      <Button variant="outline" className="mt-5" onClick={onRetry}>
        Try again
      </Button>
    )}
  </Panel>
);

export const Notice = ({
  tone,
  title,
  children,
  className,
}: {
  tone: "amber" | "red" | "blue" | "green";
  title?: string;
  children?: ReactNode;
  className?: string;
}) => {
  const Icon = toneIcons[tone];
  return (
    <div
      role={tone === "red" ? "alert" : "status"}
      className={cn(
        "flex gap-3 rounded-xl px-4 py-3 text-sm ring-1 ring-inset",
        toneClasses[tone],
        className
      )}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="leading-relaxed">{children}</div>}
      </div>
    </div>
  );
};

const copyText = async (value: string) => {
  // The clipboard API only exists on https and localhost.
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  document.execCommand("copy");
  field.remove();
};

export const CopyButton = ({
  value,
  label = "Copy",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await copyText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleCopy}
      className={cn("h-9 gap-1.5 px-3 text-sm", className)}
    >
      {copied ? (
        <Check className="text-emerald-600" />
      ) : (
        <Copy className="text-gray-500" />
      )}
      {copied ? "Copied" : label}
    </Button>
  );
};

export const DetailRow = ({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) => (
  <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-4">
    <dt className="shrink-0 text-sm text-gray-500 sm:w-40">{label}</dt>
    <dd className="min-w-0 break-words text-sm font-medium text-gray-900">
      {children}
    </dd>
  </div>
);
