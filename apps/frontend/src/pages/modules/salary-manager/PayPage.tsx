import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Banknote, Loader2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useModalContext } from "@/contexts/modal-context";
import { cn, createPayRunKey, formatNaira } from "@/lib/utils";
import { useMultiplePaymentsMutation } from "@/store/transfers-slice";
import { PayrollPage } from "@/features/payroll/components/PayrollPage";
import { FundingAccountCard } from "@/features/payroll/components/FundingAccountCard";
import {
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  Panel,
  PersonAvatar,
} from "@/features/payroll/components/ui";
import { usePayroll } from "@/features/payroll/usePayroll";
import {
  StaffMember,
  countPeople,
  currentMonthKey,
  formatShortDay,
  issueText,
  monthLabel,
  plainError,
} from "@/features/payroll/payroll";

const leftOutReason = (
  member: StaffMember,
  limits: { minSalary: number; maxSalary: number }
) => {
  const { state } = member;
  if (state.kind === "not_ready") {
    return state.issues.map((issue) => issueText(issue, limits)).join(" · ");
  }
  if (state.kind === "in_progress") return "A payment is already on its way";
  if (state.kind === "failed") {
    return "Their last payment failed and needs sorting out first";
  }
  return "";
};

const payeeLabel = (selected: StaffMember[]) =>
  selected.length === 1
    ? selected[0].employee.name
    : countPeople(selected.length);

export default function PayPage() {
  const payroll = usePayroll();
  const navigate = useNavigate();
  const { openModal, closeModal } = useModalContext();
  const [searchParams] = useSearchParams();
  const onlyEmployeeId = searchParams.get("employee");

  const [startPayRun, { isLoading: isStarting }] =
    useMultiplePaymentsMutation();
  const [selectedIds, setSelectedIds] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Everyone who can be paid right now. People already paid this month start unticked.
  const payable = useMemo(
    () => [...payroll.ready, ...payroll.paid],
    [payroll.ready, payroll.paid]
  );
  const leftOut = [
    ...payroll.failed,
    ...payroll.inProgress,
    ...payroll.notReady,
  ];

  useEffect(() => {
    if (payroll.isLoading || selectedIds !== null) return;

    const preselected = onlyEmployeeId
      ? payable.filter((member) => member.employee._id === onlyEmployeeId)
      : payroll.ready;
    setSelectedIds(new Set(preselected.map((member) => member.employee._id)));
  }, [payroll.isLoading, payroll.ready, payable, onlyEmployeeId, selectedIds]);

  const selected = payable.filter((member) =>
    selectedIds?.has(member.employee._id)
  );
  const cost = payroll.costOf(selected);
  const { available, isLoading: isBalanceLoading } = payroll.balance;
  const balanceKnown = available !== undefined;
  const shortfall = balanceKnown ? Math.max(0, cost.total - available) : 0;
  const canPay = selected.length > 0 && shortfall === 0 && !isBalanceLoading;

  // One key per list of people: sending the same list twice can never pay twice.
  const payRunKey = useRef<{ forIds: string; key: string } | null>(null);
  const keyFor = (employeeIds: string[]) => {
    const forIds = [...employeeIds].sort().join(",");
    if (payRunKey.current?.forIds !== forIds) {
      payRunKey.current = { forIds, key: createPayRunKey() };
    }
    return payRunKey.current.key;
  };

  const toggle = (employeeId: string) => {
    setError(null);
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(employeeId)) next.delete(employeeId);
      else next.add(employeeId);
      return next;
    });
  };

  const pay = async () => {
    closeModal("confirmation-dialog");
    setError(null);
    const employeeIds = selected.map((member) => member.employee._id);

    try {
      const response = await startPayRun({
        employeeIds,
        payRunKey: keyFor(employeeIds),
      }).unwrap();
      navigate(`/admin/payments/${response.data.transfer._id}`, {
        replace: true,
      });
    } catch (caught) {
      setError(
        plainError(
          caught,
          "We could not start this payment. Nothing was sent. Please try again."
        )
      );
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const confirm = () =>
    openModal("confirmation-dialog", {
      type: "info",
      title: `Pay ${payeeLabel(selected)} ${formatNaira(cost.total)}?`,
      message: `${formatNaira(cost.salaries)} in ${selected.length === 1 ? "salary" : "salaries"} and ${formatNaira(cost.fees)} in bank charges will leave the balance now. A payment that has been sent cannot be cancelled.`,
      confirmLabel: "Yes, pay now",
      cancelLabel: "Go back",
      onConfirm: pay,
    });

  const payButton = (className?: string) => (
    <Button
      onClick={confirm}
      disabled={!canPay || isStarting}
      className={cn("h-12 w-full text-base", className)}
    >
      {isStarting ? <Loader2 className="animate-spin" /> : <Banknote />}
      {isStarting
        ? "Starting payment…"
        : selected.length === 0
          ? "Choose who to pay"
          : `Pay ${payeeLabel(selected)} · ${formatNaira(cost.total)}`}
    </Button>
  );

  const allSelected = selected.length === payable.length;

  const renderPayee = ({ employee, state }: StaffMember) => {
    const isSelected = Boolean(selectedIds?.has(employee._id));
    return (
      <li key={employee._id}>
        <label
          className={cn(
            "flex cursor-pointer items-center gap-3 px-5 py-4 transition-colors hover:bg-gray-50 sm:px-6",
            !isSelected && "opacity-60"
          )}
        >
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => toggle(employee._id)}
            className="h-5 w-5 rounded-md"
          />
          <PersonAvatar name={employee.name} />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-gray-900">
              {employee.name}
            </p>
            <p className="truncate text-sm text-gray-500">
              {state.kind === "paid" ? (
                <span
                  className={cn(isSelected && "font-medium text-amber-800")}
                >
                  Paid on {formatShortDay(state.on)}
                  {isSelected && ". This pays them again."}
                </span>
              ) : (
                employee.position
              )}
            </p>
          </div>
          <p className="shrink-0 font-semibold tabular-nums text-gray-900">
            {formatNaira(employee.salary)}
          </p>
        </label>
      </li>
    );
  };

  return (
    <PayrollPage className="pb-32 sm:pb-16">
      <Link
        to="/admin"
        className="-mb-2 flex w-fit items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to salaries
      </Link>
      <PageHeader
        title="Pay salaries"
        subtitle={`${monthLabel(currentMonthKey())} · Check who is being paid, then confirm.`}
      />

      {error && (
        <Notice tone="red" title="This payment did not start">
          {error}
        </Notice>
      )}

      {payroll.isLoading || selectedIds === null ? (
        <Panel className="space-y-4 p-6">
          {Array.from({ length: 4 }).map((_, index) => (
            <Skeleton key={index} className="h-12 w-full rounded-lg" />
          ))}
        </Panel>
      ) : payroll.isError ? (
        <ErrorState onRetry={payroll.refetch} />
      ) : payable.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No one is ready to be paid"
          action={
            <Button asChild variant="outline" className="h-10 bg-white">
              <Link to="/admin/employees">Go to employees</Link>
            </Button>
          }
        >
          {leftOut.length > 0
            ? "Complete the details of the people listed below first."
            : "Add your employees first."}
        </EmptyState>
      ) : (
        <Panel>
          <div className="flex items-center justify-between gap-3 border-b px-5 py-4 sm:px-6">
            <h2 className="text-base font-semibold text-gray-900">
              Being paid ({selected.length})
            </h2>
            <button
              type="button"
              className="text-sm font-medium text-primary hover:underline"
              onClick={() =>
                setSelectedIds(
                  new Set(allSelected ? [] : payable.map((m) => m.employee._id))
                )
              }
            >
              {allSelected ? "Untick everyone" : "Tick everyone"}
            </button>
          </div>
          <ul className="divide-y">{payroll.ready.map(renderPayee)}</ul>
          {payroll.paid.length > 0 && (
            <>
              <p className="border-y bg-gray-50 px-5 py-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500 sm:px-6">
                Already paid this month
              </p>
              <ul className="divide-y">{payroll.paid.map(renderPayee)}</ul>
            </>
          )}
        </Panel>
      )}

      {!payroll.isLoading && leftOut.length > 0 && (
        <Panel>
          <div className="border-b px-5 py-4 sm:px-6">
            <h2 className="text-base font-semibold text-gray-900">
              Left out ({leftOut.length})
            </h2>
            <p className="mt-0.5 text-sm text-gray-600">
              These employees are not part of this payment.
            </p>
          </div>
          <ul className="divide-y">
            {leftOut.map((member) => (
              <li
                key={member.employee._id}
                className="flex items-center gap-3 px-5 py-4 sm:px-6"
              >
                <PersonAvatar
                  name={member.employee.name}
                  className="opacity-60"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-gray-700">
                    {member.employee.name}
                  </p>
                  <p className="text-sm text-amber-800">
                    {leftOutReason(member, payroll.limits)}
                  </p>
                </div>
                {member.state.kind === "not_ready" && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9 shrink-0 bg-white px-3 text-sm"
                    onClick={() =>
                      openModal("employee-form", { employee: member.employee })
                    }
                  >
                    Fix
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {selectedIds !== null && payable.length > 0 && (
        <>
          <Panel className="p-5 sm:p-6">
            <h2 className="text-base font-semibold text-gray-900">
              What this costs
            </h2>
            <dl className="mt-4 space-y-3">
              <CostRow label={`Salaries (${countPeople(selected.length)})`}>
                {formatNaira(cost.salaries)}
              </CostRow>
              <CostRow
                label={`Bank charges (${selected.length} × ${formatNaira(payroll.payoutFee)})`}
              >
                {formatNaira(cost.fees)}
              </CostRow>
              <CostRow label="Total leaving the balance" strong>
                {formatNaira(cost.total)}
              </CostRow>
              <div className="space-y-3 border-t pt-3">
                <CostRow label="In the balance now">
                  {isBalanceLoading ? (
                    <Skeleton className="h-5 w-24" />
                  ) : balanceKnown ? (
                    formatNaira(available)
                  ) : (
                    "Could not check"
                  )}
                </CostRow>
                {balanceKnown && shortfall === 0 && (
                  <CostRow label="Left after paying">
                    {formatNaira(available - cost.total)}
                  </CostRow>
                )}
              </div>
            </dl>

            {shortfall > 0 && (
              <Notice
                tone="amber"
                className="mt-5"
                title={`The balance is ${formatNaira(shortfall)} short`}
              >
                Untick some people to pay the rest now, or add money using the
                account below and come back.
              </Notice>
            )}
            {!balanceKnown && !isBalanceLoading && (
              <Notice tone="amber" className="mt-5">
                We could not check the balance. If there is not enough money,
                the payment will not start and nothing will be sent.
              </Notice>
            )}

            <div className="mt-6 hidden sm:block">{payButton()}</div>
          </Panel>

          {shortfall > 0 && (
            <FundingAccountCard pendingBalance={payroll.balance.pending} />
          )}

          <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-white p-4 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] sm:hidden">
            {payButton()}
          </div>
        </>
      )}
    </PayrollPage>
  );
}

const CostRow = ({
  label,
  children,
  strong = false,
}: {
  label: string;
  children: React.ReactNode;
  strong?: boolean;
}) => (
  <div className="flex items-baseline justify-between gap-4">
    <dt
      className={cn(
        "text-sm text-gray-600",
        strong && "font-medium text-gray-900"
      )}
    >
      {label}
    </dt>
    <dd
      className={cn(
        "tabular-nums text-gray-900",
        strong ? "text-lg font-semibold" : "font-medium"
      )}
    >
      {children}
    </dd>
  </div>
);
