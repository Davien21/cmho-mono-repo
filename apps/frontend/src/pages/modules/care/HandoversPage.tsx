import { useState } from "react";
import { ClipboardList, Plus } from "lucide-react";

import { CarePage } from "@/components/care/CarePage";
import { EmptyState } from "@/components/care/display";
import { HandoverDialog } from "@/components/care/records/HandoverDialog";
import { Button } from "@/components/ui/button";
import { HandoverCard } from "@/features/care/manage/HandoverCard";
import {
  FilterPills,
  ListSkeleton,
  LoadError,
  Pager,
} from "@/features/care/manage/shared";
import { useGetRecordsQuery } from "@/store/care-slice";
import { useCareUser } from "@/lib/care";
import { ICareRecord, IHandover } from "@/types/care";

const PAGE_SIZE = 30;

const FILTERS = [
  { value: "unread", label: "To read" },
  { value: "", label: "All" },
];

const isHandover = (record: ICareRecord): record is IHandover =>
  record.kind === "handover";

export default function HandoversPage() {
  const { user, isManager } = useCareUser();
  const [status, setStatus] = useState("unread");
  const [page, setPage] = useState(1);
  const [isWriting, setIsWriting] = useState(false);

  const { currentData, isFetching, refetch } = useGetRecordsQuery({
    kind: "handover",
    status: status || undefined,
    page,
    limit: PAGE_SIZE,
  });
  const result = currentData?.data;
  const handovers = (result?.data ?? []).filter(isHandover);

  return (
    <CarePage>
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600 sm:text-base">
            {isManager
              ? "What staff pass on to each other at the end of a shift, for every patient."
              : "What the last staff member passed on about your patients."}
          </p>
          <Button onClick={() => setIsWriting(true)}>
            <Plus />
            Write a handover
          </Button>
        </div>

        <FilterPills
          value={status}
          options={FILTERS}
          onChange={(next) => {
            setStatus(next);
            setPage(1);
          }}
        />

        {!result && isFetching ? (
          <ListSkeleton className="h-40" />
        ) : !result ? (
          <LoadError what="the handovers" onRetry={refetch} />
        ) : handovers.length === 0 ? (
          <EmptyState
            icon={ClipboardList}
            title={
              status === "unread"
                ? "No handovers are waiting to be read"
                : "No handovers have been written yet"
            }
            description={
              status === "unread"
                ? "Every handover has been confirmed as read."
                : "Write one at the end of your shift for the next staff member."
            }
          />
        ) : (
          <div className="space-y-3">
            {handovers.map((handover) => (
              <HandoverCard key={handover._id} handover={handover} viewerId={user?._id} />
            ))}
          </div>
        )}

        {result && (
          <Pager page={page} total={result.total} limit={PAGE_SIZE} onChange={setPage} />
        )}
      </div>

      <HandoverDialog open={isWriting} onOpenChange={setIsWriting} />
    </CarePage>
  );
}
