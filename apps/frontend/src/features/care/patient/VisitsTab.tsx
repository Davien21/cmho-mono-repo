import { Link } from "react-router-dom";
import { CalendarDays, ChevronRight, MapPin } from "lucide-react";

import {
  DetailRow,
  EmptyState,
  SectionCard,
  VisitStatusBadge,
} from "@/components/care/display";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetVisitsQuery } from "@/store/care-slice";
import {
  formatDateTime,
  formatDay,
  formatTime,
  mapsLink,
  toDayString,
  useCareUser,
} from "@/lib/care";
import { IVisit } from "@/types/care";
import type { PatientTabProps } from "@/pages/modules/care/PatientPage";

const isUpcoming = (visit: IVisit) =>
  visit.status === "scheduled" || visit.status === "in_progress";

const startOf = (visit: IVisit) => new Date(visit.scheduledStart).getTime();

// Just the time when it is the day of the visit, the full date when it is not.
const timeOf = (visit: IVisit, at: string) =>
  toDayString(new Date(at)) === toDayString(new Date(visit.scheduledStart))
    ? formatTime(at)
    : formatDateTime(at);

export function VisitsTab({ patient }: PatientTabProps) {
  const { isManager } = useCareUser();
  const { data, isLoading, isError } = useGetVisitsQuery({ patient: patient._id });

  const visits = data?.data ?? [];
  const upcoming = visits
    .filter(isUpcoming)
    .sort((a, b) => startOf(a) - startOf(b));
  const past = visits
    .filter((visit) => !isUpcoming(visit))
    .sort((a, b) => startOf(b) - startOf(a));

  if (isLoading)
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, index) => (
          <Skeleton key={index} className="h-24 w-full rounded-lg" />
        ))}
      </div>
    );

  if (isError)
    return (
      <EmptyState
        title="The visits could not be loaded"
        description="Check your connection and open this tab again."
      />
    );

  if (visits.length === 0)
    return (
      <EmptyState
        icon={CalendarDays}
        title={isManager ? "No visits yet" : "You have no visits to this patient"}
        description={
          isManager
            ? "Visits scheduled for this patient will appear here."
            : "A manager schedules visits. Yours will appear here."
        }
      />
    );

  return (
    <div className="space-y-4">
      {!isManager && (
        <p className="text-sm text-gray-600">
          These are your own visits to this patient.
        </p>
      )}
      <VisitSection
        title="Upcoming"
        visits={upcoming}
        emptyText="No upcoming visits."
      />
      <VisitSection title="Past" visits={past} emptyText="No past visits." />
    </div>
  );
}

interface VisitSectionProps {
  title: string;
  visits: IVisit[];
  emptyText: string;
}

function VisitSection({ title, visits, emptyText }: VisitSectionProps) {
  return (
    <SectionCard title={`${title} (${visits.length})`} bodyClassName="p-0">
      {visits.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <ul className="divide-y">
          {visits.map((visit) => (
            <VisitRow key={visit._id} visit={visit} />
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function VisitRow({ visit }: { visit: IVisit }) {
  const { checkIn, checkOut } = visit;
  const hasDetails = !!(checkIn || checkOut || visit.cancelReason || visit.manualNote);

  return (
    <li className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">
              {formatDay(visit.scheduledStart)}
            </span>
            <span className="text-sm text-gray-600">
              {formatTime(visit.scheduledStart)} to {formatTime(visit.scheduledEnd)}
            </span>
            <VisitStatusBadge status={visit.status} />
          </div>
          <p className="mt-0.5 text-sm text-gray-600">
            {visit.staff?.name ?? "Staff member removed"}
            {visit.purpose ? ` · ${visit.purpose}` : ""}
          </p>
        </div>
        <Link
          to={`/care/visits?visit=${visit._id}`}
          className="inline-flex items-center gap-0.5 py-1 text-sm font-medium text-blue-700"
        >
          Open visit
          <ChevronRight className="size-4" />
        </Link>
      </div>

      {hasDetails && (
        <dl className="space-y-2 rounded-md bg-slate-50 p-3">
          {checkIn && (
            <DetailRow label="Checked in">
              {timeOf(visit, checkIn.at)} with{" "}
              {checkIn.method === "code" ? "the patient's code" : "GPS location"}
              {checkIn.codeFailureReason && (
                <span className="block text-gray-600">
                  Why the code was not used: {checkIn.codeFailureReason}
                </span>
              )}
              {checkIn.location && (
                <a
                  href={mapsLink(checkIn.location)}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 flex w-fit items-center gap-1 text-blue-700"
                >
                  <MapPin className="size-3.5" />
                  See the location on a map
                </a>
              )}
            </DetailRow>
          )}
          {checkOut && (
            <>
              <DetailRow label="Checked out">{timeOf(visit, checkOut.at)}</DetailRow>
              <DetailRow label="Signed by">
                {checkOut.signerName} ({checkOut.signerRelationship})
                <img
                  src={checkOut.signature}
                  alt={`Signature of ${checkOut.signerName}`}
                  className="mt-1 h-12 w-auto rounded border bg-white"
                />
              </DetailRow>
            </>
          )}
          {visit.cancelReason && (
            <DetailRow label="Reason cancelled">{visit.cancelReason}</DetailRow>
          )}
          {visit.manualNote && (
            <DetailRow label="Note">
              <span className="whitespace-pre-line">{visit.manualNote}</span>
            </DetailRow>
          )}
        </dl>
      )}
    </li>
  );
}
