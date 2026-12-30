import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Banknote, ChevronDown, Receipt, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatKobo } from "@/lib/utils";
import {
  useGetPaymentMonthsQuery,
  useGetTransactionsQuery,
} from "@/store/transactions-slice";
import {
  ESortOrder,
  IEmployee,
  IPaymentMonth,
  ITransactionStatus,
} from "@/types";
import { PayrollPage } from "@/features/payroll/components/PayrollPage";
import { PaymentRow } from "@/features/payroll/components/PaymentRow";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
  PersonAvatar,
  StatusPill,
} from "@/features/payroll/components/ui";
import { usePayroll } from "@/features/payroll/usePayroll";
import { formatDay, monthKeyOf, monthLabel } from "@/features/payroll/payroll";

type View = "month" | "employee";

// The most the server returns at once; a month or a person rarely comes close.
const PAGE_SIZE = 100;

const VIEW_OPTIONS: Array<{ id: View; label: string }> = [
  { id: "month", label: "By month" },
  { id: "employee", label: "By employee" },
];

export default function PaymentHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view: View =
    searchParams.get("view") === "employee" ? "employee" : "month";

  return (
    <PayrollPage>
      <PageHeader
        title="Payments"
        subtitle="Every salary payment, by month or by employee."
      >
        <div
          role="tablist"
          className="inline-flex w-fit rounded-lg bg-gray-200/70 p-1"
        >
          {VIEW_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="tab"
              aria-selected={view === option.id}
              onClick={() =>
                setSearchParams({ view: option.id }, { replace: true })
              }
              className={cn(
                "rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors",
                view === option.id
                  ? "bg-white text-gray-900 shadow-sm"
                  : "text-gray-600 hover:text-gray-900"
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
      </PageHeader>

      {view === "month" ? <ByMonth /> : <ByEmployee />}
    </PayrollPage>
  );
}

const NoPaymentsYet = () => (
  <EmptyState
    icon={Receipt}
    title="No payments yet"
    action={
      <Button asChild className="h-11 px-5">
        <Link to="/admin">
          <Banknote />
          Go to salaries
        </Link>
      </Button>
    }
  >
    Each salary you pay will be listed here, month by month.
  </EmptyState>
);

const RowsSkeleton = () => (
  <div className="space-y-4 px-6 py-5">
    {Array.from({ length: 3 }).map((_, index) => (
      <div key={index} className="flex items-center gap-3">
        <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3 w-2/5" />
        </div>
        <Skeleton className="h-5 w-16 shrink-0" />
      </div>
    ))}
  </div>
);

const ByMonth = () => {
  const { data, isLoading, isError, refetch } = useGetPaymentMonthsQuery();
  const months = data?.data ?? [];
  const [openMonth, setOpenMonth] = useState<string | null | undefined>();

  if (isLoading) {
    return (
      <Panel>
        <RowsSkeleton />
      </Panel>
    );
  }
  if (isError) return <ErrorState onRetry={refetch} />;
  if (months.length === 0) return <NoPaymentsYet />;

  // The newest month starts open; after that the choice is the reader's.
  const open = openMonth === undefined ? months[0].month : openMonth;

  return (
    <div className="flex flex-col gap-4">
      {months.map((summary) => (
        <MonthSection
          key={summary.month}
          summary={summary}
          isOpen={open === summary.month}
          onToggle={() =>
            setOpenMonth(open === summary.month ? null : summary.month)
          }
        />
      ))}
    </div>
  );
};

const MonthSection = ({
  summary,
  isOpen,
  onToggle,
}: {
  summary: IPaymentMonth;
  isOpen: boolean;
  onToggle: () => void;
}) => (
  <Panel className="overflow-hidden">
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className="flex w-full items-start gap-3 p-5 text-left transition-colors hover:bg-gray-50 sm:p-6"
    >
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold text-gray-900">
          {monthLabel(summary.month)}
        </h2>
        <p className="mt-0.5 text-sm text-gray-600">
          {summary.paidCount > 0
            ? `${formatKobo(summary.paidKobo)} paid in ${summary.paidCount} ${summary.paidCount === 1 ? "payment" : "payments"}`
            : "Nothing paid"}
        </p>
        {(summary.failedCount > 0 ||
          summary.pendingCount > 0 ||
          summary.returnedCount > 0) && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {summary.failedCount > 0 && (
              <StatusPill tone="red">{summary.failedCount} failed</StatusPill>
            )}
            {summary.pendingCount > 0 && (
              <StatusPill tone="blue" isMoving>
                {summary.pendingCount} on the way
              </StatusPill>
            )}
            {summary.returnedCount > 0 && (
              <StatusPill tone="gray">
                {summary.returnedCount} returned
              </StatusPill>
            )}
          </div>
        )}
      </div>
      <ChevronDown
        className={cn(
          "mt-1.5 h-5 w-5 shrink-0 text-gray-400 transition-transform",
          isOpen && "rotate-180"
        )}
      />
    </button>
    {isOpen && <MonthPayments month={summary.month} />}
  </Panel>
);

const MonthPayments = ({ month }: { month: string }) => {
  const { data, isLoading, isError, refetch } = useGetTransactionsQuery({
    month,
    limit: PAGE_SIZE,
    sort: ESortOrder.DESC,
  });
  const payments = data?.data.transactions ?? [];
  const total = data?.data.meta.total ?? 0;

  if (isLoading)
    return (
      <div className="border-t">
        <RowsSkeleton />
      </div>
    );
  if (isError) {
    return (
      <p className="border-t px-6 py-5 text-sm text-gray-600">
        We could not load these payments.{" "}
        <button
          type="button"
          className="font-medium text-primary underline"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </p>
    );
  }

  return (
    <div className="divide-y border-t">
      {payments.map((payment) => (
        <PaymentRow key={payment._id} payment={payment} />
      ))}
      {total > payments.length && (
        <p className="px-6 py-4 text-sm text-gray-500">
          Showing the newest {payments.length} of {total} payments.
        </p>
      )}
    </div>
  );
};

const ByEmployee = () => {
  const payroll = usePayroll();
  const months = useGetPaymentMonthsQuery();
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const people = useMemo(() => {
    const term = search.trim().toLowerCase();
    return payroll.staff
      .map((member) => member.employee)
      .filter(
        (employee) => !term || employee.name.toLowerCase().includes(term)
      );
  }, [payroll.staff, search]);

  if (payroll.isLoading || months.isLoading) {
    return (
      <Panel>
        <RowsSkeleton />
      </Panel>
    );
  }
  if (payroll.isError) return <ErrorState onRetry={payroll.refetch} />;
  if ((months.data?.data ?? []).length === 0) return <NoPaymentsYet />;

  return (
    <>
      {payroll.staff.length >= 8 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search by name"
            autoComplete="off"
            className="h-11 w-full rounded-lg border bg-white pl-10 pr-4 text-sm outline-none placeholder:text-gray-400 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
          />
        </div>
      )}
      <div className="flex flex-col gap-4">
        {people.map((employee) => (
          <PersonSection
            key={employee._id}
            employee={employee}
            isOpen={openId === employee._id}
            onToggle={() =>
              setOpenId(openId === employee._id ? null : employee._id)
            }
          />
        ))}
      </div>
    </>
  );
};

const PersonSection = ({
  employee,
  isOpen,
  onToggle,
}: {
  employee: IEmployee;
  isOpen: boolean;
  onToggle: () => void;
}) => (
  <Panel className="overflow-hidden">
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className="flex w-full items-center gap-3 p-5 text-left transition-colors hover:bg-gray-50 sm:px-6"
    >
      <PersonAvatar name={employee.name} />
      <div className="min-w-0 flex-1">
        <h2 className="truncate font-semibold text-gray-900">
          {employee.name}
        </h2>
        <p className="truncate text-sm text-gray-500">
          {employee.last_paid_on
            ? `Last paid ${formatDay(employee.last_paid_on)}`
            : "Not paid yet"}
        </p>
      </div>
      <ChevronDown
        className={cn(
          "h-5 w-5 shrink-0 text-gray-400 transition-transform",
          isOpen && "rotate-180"
        )}
      />
    </button>
    {isOpen && <PersonPayments employeeId={employee._id} />}
  </Panel>
);

const PersonPayments = ({ employeeId }: { employeeId: string }) => {
  const { data, isLoading, isError, refetch } = useGetTransactionsQuery({
    employee: employeeId,
    limit: PAGE_SIZE,
    sort: ESortOrder.DESC,
  });
  const payments = data?.data.transactions ?? [];

  if (isLoading)
    return (
      <div className="border-t">
        <RowsSkeleton />
      </div>
    );
  if (isError) {
    return (
      <p className="border-t px-6 py-5 text-sm text-gray-600">
        We could not load these payments.{" "}
        <button
          type="button"
          className="font-medium text-primary underline"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </p>
    );
  }
  if (payments.length === 0) {
    return (
      <p className="border-t px-6 py-5 text-sm text-gray-600">
        No salary has been paid to this employee yet.
      </p>
    );
  }

  const paidKobo = payments
    .filter((payment) => payment.status === ITransactionStatus.SUCCESS)
    .reduce((sum, payment) => sum + payment.amountInKobo, 0);

  return (
    <div className="divide-y border-t">
      <p className="bg-gray-50 px-5 py-3 text-sm text-gray-600 sm:px-6">
        {formatKobo(paidKobo)} paid in total
      </p>
      {payments.map((payment) => (
        <PaymentRow
          key={payment._id}
          payment={payment}
          title={monthLabel(monthKeyOf(payment.createdAt))}
        />
      ))}
    </div>
  );
};
