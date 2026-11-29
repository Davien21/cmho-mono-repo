import { useState } from "react";
import { Link } from "react-router-dom";
import {
  EllipsisVertical,
  Mail,
  Phone,
  Plus,
  Search,
  TriangleAlert,
  UserCog,
  X,
} from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { AvailabilityBadge, EmptyState } from "@/components/care/display";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetStaffQuery } from "@/store/care-slice";
import {
  careRoleLabel,
  formatDay,
  isCareAdmin,
  startOfDay,
  useCareUser,
} from "@/lib/care";
import { cn, formatTimeAgo } from "@/lib/utils";
import { IStaff, StaffAvailability } from "@/types/care";

import { AvailabilityDialog } from "@/features/care/staff/AvailabilityDialog";
import {
  StaffConfirmAction,
  StaffConfirmDialog,
} from "@/features/care/staff/StaffConfirmDialog";
import { StaffFormDialog } from "@/features/care/staff/StaffFormDialog";

const DAY_MS = 24 * 60 * 60 * 1000;
const LICENCE_WARNING_DAYS = 30;

const FILTERS: Array<{ value: StaffAvailability | ""; label: string }> = [
  { value: "", label: "All" },
  { value: "available", label: "Available" },
  { value: "unavailable", label: "Unavailable" },
  { value: "on_leave", label: "On leave" },
];

type DialogState =
  | { type: "form"; staff?: IStaff }
  | { type: "availability"; staff: IStaff }
  | { type: "confirm"; staff: IStaff; action: StaffConfirmAction };

const plural = (count: number, word: string) =>
  `${count} ${count === 1 ? word : `${word}s`}`;

const availabilityOf = (staff: IStaff) => staff.staff?.availability ?? "available";

const daysUntil = (date: string) =>
  Math.round((startOfDay(new Date(date)).getTime() - startOfDay().getTime()) / DAY_MS);

// Days until the licence expires, for a licence that has expired or soon will.
const licenceWarningDays = (staff: IStaff) => {
  const expiry = staff.staff?.licenceExpiry;
  if (!expiry) return null;

  const days = daysUntil(expiry);
  return days <= LICENCE_WARNING_DAYS ? days : null;
};

export default function StaffPage() {
  return (
    <CarePage managerOnly>
      <Staff />
    </CarePage>
  );
}

function Staff() {
  const { user, isAdmin } = useCareUser();
  const { data, isLoading, isError, refetch } = useGetStaffQuery();
  const [availability, setAvailability] = useState<StaffAvailability | "">("");
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<DialogState>({ type: "form" });
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [cover, setCover] = useState<{ staff: IStaff; visits: number } | null>(null);

  const everyone = data?.data ?? [];
  const term = search.trim().toLowerCase();
  const staff = everyone.filter(
    (member) =>
      (!availability || availabilityOf(member) === availability) &&
      member.name.toLowerCase().includes(term)
  );
  const licencesDue = everyone
    .filter((member) => member.status === "active" && licenceWarningDays(member) !== null)
    .sort((a, b) => licenceWarningDays(a)! - licenceWarningDays(b)!);

  const show = (next: DialogState) => {
    setDialog(next);
    setIsDialogOpen(true);
  };

  return (
    <>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600 sm:text-base">
            Everyone who works for the agency, and who is free to take patients.
          </p>
          <Button onClick={() => show({ type: "form" })}>
            <Plus />
            Add staff
          </Button>
        </div>

        {licencesDue.length > 0 && (
          <section className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900">
            <h2 className="flex items-center gap-2 font-semibold">
              <TriangleAlert className="size-4 shrink-0" />
              Nursing licences to renew
            </h2>
            <ul className="mt-2 space-y-1 text-sm">
              {licencesDue.map((member) => (
                <li key={member._id}>
                  <span className="font-medium">{member.name}</span>:{" "}
                  {licenceDueText(member.staff!.licenceExpiry!)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {cover && (
          <div className="flex items-start justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p>
              {cover.staff.name} has {plural(cover.visits, "upcoming visit")} that{" "}
              {cover.visits === 1 ? "needs" : "need"} another staff member.{" "}
              <Link
                to={`/care/visits?staff=${cover.staff._id}`}
                className="font-medium underline"
              >
                Go to visits
              </Link>
            </p>
            <button type="button" aria-label="Dismiss" onClick={() => setCover(null)}>
              <X className="size-4" />
            </button>
          </div>
        )}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name"
              className="h-10 w-full rounded-md border border-input bg-white pl-9 pr-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          <div className="flex overflow-x-auto rounded-md border bg-white p-0.5">
            {FILTERS.map((filter) => (
              <button
                key={filter.label}
                onClick={() => setAvailability(filter.value)}
                className={cn(
                  "flex-1 whitespace-nowrap rounded px-2.5 py-1.5 text-sm font-medium transition-colors sm:px-3",
                  availability === filter.value
                    ? "bg-blue-600 text-white"
                    : "text-gray-600 hover:bg-gray-100"
                )}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-24 w-full rounded-lg" />
            ))}
          </div>
        ) : isError && !data ? (
          <EmptyState
            title="The staff list could not be loaded"
            description="Check your connection and try again."
            action={
              <Button variant="outline" onClick={refetch}>
                Try again
              </Button>
            }
          />
        ) : staff.length === 0 ? (
          <EmptyState
            icon={UserCog}
            title={everyone.length ? "No staff match" : "No staff yet"}
            description={
              everyone.length
                ? "Try another name, or choose All."
                : "Add the nurses and caregivers who visit patients."
            }
          />
        ) : (
          <ul className="divide-y rounded-lg border bg-white shadow-sm">
            {staff.map((member) => (
              <StaffRow
                key={member._id}
                staff={member}
                isSelf={member._id === user?._id}
                canManage={isAdmin || !isCareAdmin(member)}
                onAction={show}
              />
            ))}
          </ul>
        )}
      </div>

      {dialog.type === "form" && (
        <StaffFormDialog
          open={isDialogOpen}
          onOpenChange={setIsDialogOpen}
          staff={dialog.staff}
        />
      )}
      {dialog.type === "availability" && (
        <AvailabilityDialog
          open={isDialogOpen}
          onOpenChange={setIsDialogOpen}
          staff={dialog.staff}
          onVisitsNeedCover={(member, visits) => setCover({ staff: member, visits })}
        />
      )}
      {dialog.type === "confirm" && (
        <StaffConfirmDialog
          open={isDialogOpen}
          onOpenChange={setIsDialogOpen}
          staff={dialog.staff}
          action={dialog.action}
        />
      )}
    </>
  );
}

function licenceDueText(expiry: string) {
  const days = daysUntil(expiry);
  if (days < 0) return `expired on ${formatDay(expiry)} (${plural(-days, "day")} ago)`;
  if (days === 0) return "expires today";
  return `expires on ${formatDay(expiry)} (${plural(days, "day")} left)`;
}

function sessionText(staff: IStaff) {
  const sessions = staff.activeSessions;
  if (!sessions.length) return "Not signed in";

  const lastSeen = Math.max(
    ...sessions.map((session) => new Date(session.lastSeenAt).getTime())
  );
  return `Signed in on ${plural(sessions.length, "device")}, last active ${formatTimeAgo(
    new Date(lastSeen)
  )}`;
}

interface StaffRowProps {
  staff: IStaff;
  isSelf: boolean;
  canManage: boolean;
  onAction: (dialog: DialogState) => void;
}

function StaffRow({ staff, isSelf, canManage, onAction }: StaffRowProps) {
  const profile = staff.staff;
  const availability = availabilityOf(staff);
  const licenceDays = licenceWarningDays(staff);
  const isOff = staff.status === "inactive";

  return (
    <li className="flex items-start gap-2 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-gray-900">{staff.name}</span>
          <span className="text-sm text-muted-foreground">{careRoleLabel(staff)}</span>
          <AvailabilityBadge availability={availability} />
          {availability === "on_leave" && profile?.leaveUntil && (
            <span className="text-xs text-muted-foreground">
              until {formatDay(profile.leaveUntil)}
            </span>
          )}
          {isOff && <Badge>Account turned off</Badge>}
        </div>

        {profile?.availabilityNote && (
          <p className="text-sm text-gray-600">{profile.availabilityNote}</p>
        )}

        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
          {staff.phone && (
            <a href={`tel:${staff.phone}`} className="inline-flex items-center gap-1">
              <Phone className="size-3.5" />
              {staff.phone}
            </a>
          )}
          <a
            href={`mailto:${staff.email}`}
            className="inline-flex min-w-0 items-center gap-1 break-all"
          >
            <Mail className="size-3.5 shrink-0" />
            {staff.email}
          </a>
        </div>

        {(profile?.licenceNumber || profile?.licenceExpiry) && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
            <span>
              {["Licence", profile.licenceNumber].filter(Boolean).join(" ")}
              {profile.licenceExpiry &&
                ` · ${
                  daysUntil(profile.licenceExpiry) < 0 ? "expired" : "expires"
                } ${formatDay(profile.licenceExpiry)}`}
            </span>
            {licenceDays !== null && (
              <Badge variant={licenceDays < 0 ? "danger" : "warning"}>
                {licenceDays < 0
                  ? "Expired"
                  : licenceDays === 0
                    ? "Expires today"
                    : `Expires in ${plural(licenceDays, "day")}`}
              </Badge>
            )}
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          {plural(staff.assignedPatients, "patient")} assigned · {sessionText(staff)}
        </p>
      </div>

      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="size-10 shrink-0"
              aria-label={`Actions for ${staff.name}`}
            >
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => onAction({ type: "form", staff })}>
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onAction({ type: "availability", staff })}>
              Set availability
            </DropdownMenuItem>
            {staff.activeSessions.length > 0 && (
              <DropdownMenuItem
                onSelect={() => onAction({ type: "confirm", staff, action: "signOut" })}
              >
                Sign out everywhere
              </DropdownMenuItem>
            )}
            {!isSelf && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    onAction({
                      type: "confirm",
                      staff,
                      action: isOff ? "turnOn" : "turnOff",
                    })
                  }
                >
                  {isOff ? "Turn on account" : "Turn off account"}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}
