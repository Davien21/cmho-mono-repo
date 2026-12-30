import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Banknote, Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useModalContext } from "@/contexts/modal-context";
import { cn, formatNaira } from "@/lib/utils";
import { PayrollPage } from "@/features/payroll/components/PayrollPage";
import { EmployeeCard } from "@/features/payroll/components/EmployeeCard";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Panel,
} from "@/features/payroll/components/ui";
import { usePayroll } from "@/features/payroll/usePayroll";
import {
  StaffMember,
  countPeople,
  salaryTotal,
} from "@/features/payroll/payroll";

type Filter = "all" | "ready" | "attention" | "paid";

const SEARCH_FROM = 8;

const matchesFilter = (member: StaffMember, filter: Filter) => {
  const { kind } = member.state;
  if (filter === "ready") return kind === "ready";
  if (filter === "paid") return kind === "paid";
  if (filter === "attention") return kind === "not_ready" || kind === "failed";
  return true;
};

export default function EmployeesPage() {
  const payroll = usePayroll();
  const { openModal } = useModalContext();
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  const { staff } = payroll;
  const addEmployee = () => openModal("employee-form", undefined);

  const filters: Array<{ id: Filter; label: string; count: number }> = [
    { id: "all", label: "Everyone", count: staff.length },
    { id: "ready", label: "Ready to pay", count: payroll.ready.length },
    {
      id: "attention",
      label: "Needs attention",
      count: payroll.notReady.length + payroll.failed.length,
    },
    { id: "paid", label: "Paid this month", count: payroll.paid.length },
  ];

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return staff.filter(
      (member) =>
        matchesFilter(member, filter) &&
        (!term ||
          member.employee.name.toLowerCase().includes(term) ||
          member.employee.position.toLowerCase().includes(term))
    );
  }, [staff, filter, search]);

  return (
    <PayrollPage>
      <PageHeader
        title="Employees"
        subtitle={
          staff.length > 0
            ? `${countPeople(staff.length)} · ${formatNaira(salaryTotal(staff))} a month`
            : "The people you pay each month"
        }
      >
        {staff.length > 0 && (
          <>
            <Button
              variant="outline"
              className="h-11 bg-white sm:h-10"
              onClick={addEmployee}
            >
              <Plus />
              Add employee
            </Button>
            {payroll.ready.length > 0 && (
              <Button asChild className="h-11 sm:h-10">
                <Link to="/admin/pay">
                  <Banknote />
                  Pay salaries
                </Link>
              </Button>
            )}
          </>
        )}
      </PageHeader>

      {payroll.isLoading ? (
        <ListSkeleton />
      ) : payroll.isError ? (
        <ErrorState onRetry={payroll.refetch} />
      ) : staff.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No employees yet"
          action={
            <Button className="h-11 px-5" onClick={addEmployee}>
              <Plus />
              Add your first employee
            </Button>
          }
        >
          Add each person you pay, with their salary and bank account.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-col gap-3">
            {/* w-0 with min-w-full: the row scrolls sideways instead of widening the page. */}
            <div className="flex w-0 min-w-full gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {filters
                .filter((option) => option.id === "all" || option.count > 0)
                .map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={filter === option.id}
                    onClick={() => setFilter(option.id)}
                    className={cn(
                      "shrink-0 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors",
                      filter === option.id
                        ? "border-gray-900 bg-gray-900 text-white"
                        : "bg-white text-gray-700 hover:bg-gray-50"
                    )}
                  >
                    {option.label}
                    <span
                      className={cn(
                        "ml-1.5 tabular-nums",
                        filter === option.id ? "text-gray-300" : "text-gray-400"
                      )}
                    >
                      {option.count}
                    </span>
                  </button>
                ))}
            </div>

            {staff.length >= SEARCH_FROM && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by name or position"
                  autoComplete="off"
                  className="h-11 w-full rounded-lg border bg-white pl-10 pr-4 text-sm outline-none placeholder:text-gray-400 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30"
                />
              </div>
            )}
          </div>

          {visible.length === 0 ? (
            <EmptyState icon={Search} title="No one matches">
              Try a different name, or choose "Everyone".
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-4">
              {visible.map((member) => (
                <EmployeeCard
                  key={member.employee._id}
                  member={member}
                  limits={payroll.limits}
                />
              ))}
            </div>
          )}
        </>
      )}
    </PayrollPage>
  );
}

const ListSkeleton = () => (
  <div className="flex flex-col gap-4">
    {Array.from({ length: 4 }).map((_, index) => (
      <Panel key={index} className="flex items-start gap-3 p-6">
        <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-5 w-3/5" />
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-3 h-6 w-32 max-w-full rounded-full" />
        </div>
        <Skeleton className="h-5 w-16 shrink-0" />
      </Panel>
    ))}
  </div>
);
