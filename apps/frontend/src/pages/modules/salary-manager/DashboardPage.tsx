import { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CheckCircle2,
  Loader2,
  LucideIcon,
  Plus,
  UserPlus,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useModalContext } from "@/contexts/modal-context";
import { cn, formatNaira } from "@/lib/utils";
import { PayrollPage } from "@/features/payroll/components/PayrollPage";
import { FundingAccountCard } from "@/features/payroll/components/FundingAccountCard";
import { FailedSalaryCard } from "@/features/payroll/components/FailedSalary";
import {
  ErrorState,
  PageHeader,
  Panel,
  PersonAvatar,
} from "@/features/payroll/components/ui";
import { Payroll, usePayroll } from "@/features/payroll/usePayroll";
import {
  StaffMember,
  countPeople,
  currentMonthKey,
  issueText,
  listNames,
  monthLabel,
  monthName,
} from "@/features/payroll/payroll";

export default function DashboardPage() {
  const payroll = usePayroll();
  const month = currentMonthKey();

  return (
    <PayrollPage>
      <PageHeader title="Salaries" subtitle={monthLabel(month)} />

      {payroll.isLoading ? (
        <HomeSkeleton />
      ) : payroll.isError ? (
        <ErrorState onRetry={payroll.refetch} />
      ) : payroll.staff.length === 0 ? (
        <GettingStarted payroll={payroll} />
      ) : (
        <>
          {payroll.failed.map(
            (member) =>
              member.state.kind === "failed" && (
                <FailedSalaryCard
                  key={member.employee._id}
                  payment={member.state.payment}
                />
              )
          )}
          {payroll.ready.length > 0 && <PaymentsOnTheWay payroll={payroll} />}
          <MonthCard payroll={payroll} />
          <FundingAccountCard pendingBalance={payroll.balance.pending} />
          <NeedsAttention payroll={payroll} />
        </>
      )}
    </PayrollPage>
  );
}

const Figure = ({
  label,
  children,
  strong = false,
  tone,
}: {
  label: ReactNode;
  children: ReactNode;
  strong?: boolean;
  tone?: "amber" | "green";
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
        strong ? "text-lg font-semibold" : "font-medium",
        tone === "amber" && "text-amber-700",
        tone === "green" && "text-emerald-700"
      )}
    >
      {children}
    </dd>
  </div>
);

interface Headline {
  icon: LucideIcon;
  tone: "green" | "amber" | "blue" | "gray";
  title: string;
  detail: ReactNode;
}

const headlineTones: Record<Headline["tone"], string> = {
  green: "bg-emerald-50 text-emerald-600",
  amber: "bg-amber-50 text-amber-600",
  blue: "bg-blue-50 text-blue-600",
  gray: "bg-gray-100 text-gray-500",
};

/** Answers "can I pay staff this month?" with the numbers behind the answer. */
const MonthCard = ({ payroll }: { payroll: Payroll }) => {
  const month = monthName(currentMonthKey());
  const due = payroll.ready;
  const cost = payroll.costOf(due);
  const {
    available,
    isLoading: isBalanceLoading,
    isError: isBalanceError,
  } = payroll.balance;
  const balanceKnown = available !== undefined;
  const shortfall = balanceKnown ? Math.max(0, cost.total - available) : 0;
  const leftOut = payroll.notReady.length + payroll.failed.length;
  const moving = payroll.inProgress;
  const movingTransferId = transferIdOf(moving);

  const headline = (): Headline => {
    if (due.length > 0 && shortfall > 0) {
      return {
        icon: AlertCircle,
        tone: "amber",
        title: `You need ${formatNaira(shortfall)} more to pay everyone`,
        detail:
          "Add money using the account below, or pay some people now and the rest later.",
      };
    }
    if (due.length > 0) {
      return {
        icon: balanceKnown ? CheckCircle2 : Banknote,
        tone: balanceKnown ? "green" : "gray",
        title: balanceKnown
          ? `You can pay ${month} salaries`
          : `${countPeople(due.length)} ready to be paid`,
        detail: `${countPeople(due.length)} ready, ${formatNaira(cost.total)} in total.`,
      };
    }
    if (moving.length > 0) {
      return {
        icon: Loader2,
        tone: "blue",
        title:
          moving.length === 1
            ? `${moving[0].employee.name}'s salary is on its way`
            : `${moving.length} salaries are on their way`,
        detail: "This page updates by itself when the bank answers.",
      };
    }
    if (payroll.paid.length > 0) {
      return {
        icon: CheckCircle2,
        tone: "green",
        title:
          leftOut > 0
            ? "Everyone who is ready has been paid"
            : `${month} salaries are paid`,
        detail: `${countPeople(payroll.paid.length)} paid this month.`,
      };
    }
    return {
      icon: AlertCircle,
      tone: "amber",
      title: "No one is ready to be paid yet",
      detail: "Complete the details below and they will be ready to pay.",
    };
  };

  const { icon: Icon, tone, title, detail } = headline();

  return (
    <Panel className="overflow-hidden">
      <div className="flex items-start gap-4 p-6">
        <span
          className={cn(
            "flex h-12 w-12 shrink-0 items-center justify-center rounded-full",
            headlineTones[tone]
          )}
        >
          <Icon className={cn("h-6 w-6", Icon === Loader2 && "animate-spin")} />
        </span>
        <div className="min-w-0">
          <h2 className="text-xl font-semibold leading-snug text-gray-900">
            {title}
          </h2>
          <p className="mt-1 text-sm text-gray-600">{detail}</p>
        </div>
      </div>

      <dl className="space-y-3 border-t bg-gray-50/60 px-6 py-5">
        <Figure label="In the balance">
          {isBalanceLoading ? (
            <Skeleton className="h-5 w-24" />
          ) : isBalanceError || !balanceKnown ? (
            <button
              type="button"
              className="text-sm font-medium text-primary underline"
              onClick={() => payroll.balance.refetch()}
            >
              Could not load. Try again
            </button>
          ) : (
            formatNaira(available)
          )}
        </Figure>
        {due.length > 0 && (
          <>
            <Figure label={`${month} salaries (${countPeople(due.length)})`}>
              {formatNaira(cost.salaries)}
            </Figure>
            <Figure
              label={`Bank charges (${due.length} × ${formatNaira(payroll.payoutFee)})`}
            >
              {formatNaira(cost.fees)}
            </Figure>
            {balanceKnown && (
              <div className="border-t pt-3">
                {shortfall > 0 ? (
                  <Figure label="Still needed" strong tone="amber">
                    {formatNaira(shortfall)}
                  </Figure>
                ) : (
                  <Figure label="Left after paying" strong>
                    {formatNaira(available - cost.total)}
                  </Figure>
                )}
              </div>
            )}
          </>
        )}
      </dl>

      {(due.length > 0 || payroll.paid.length > 0 || moving.length > 0) && (
        <div className="flex flex-col gap-3 border-t p-6 sm:flex-row sm:items-center sm:justify-between">
          {due.length > 0 ? (
            <Button asChild className="h-12 px-6 text-base sm:h-11">
              <Link to="/admin/pay">
                <Banknote />
                {shortfall > 0
                  ? "Choose who to pay"
                  : `Pay ${countPeople(due.length)}`}
              </Link>
            </Button>
          ) : movingTransferId ? (
            <Button asChild variant="outline" className="h-11 bg-white px-5">
              <Link to={`/admin/payments/${movingTransferId}`}>
                Follow progress
                <ArrowRight />
              </Link>
            </Button>
          ) : (
            <span />
          )}
          <p className="text-sm text-gray-600">
            {payroll.paid.length > 0 && due.length > 0 && (
              <>{countPeople(payroll.paid.length)} already paid this month. </>
            )}
            <Link
              to="/admin/payments"
              className="font-medium text-primary hover:underline"
            >
              See payments
            </Link>
          </p>
        </div>
      )}
    </Panel>
  );
};

const transferIdOf = (moving: StaffMember[]) => {
  const state = moving[0]?.state;
  return state?.kind === "in_progress" &&
    typeof state.payment.transfer === "string"
    ? state.payment.transfer
    : null;
};

const PaymentsOnTheWay = ({ payroll }: { payroll: Payroll }) => {
  const moving = payroll.inProgress;
  if (moving.length === 0) return null;

  const transferId = transferIdOf(moving);

  return (
    <Panel className="flex flex-col gap-4 border-blue-200 bg-blue-50 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
      <div className="flex items-start gap-3">
        <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-blue-600" />
        <div>
          <h2 className="font-semibold text-blue-950">
            {moving.length === 1
              ? "1 salary is on its way"
              : `${moving.length} salaries are on their way`}
          </h2>
          <p className="mt-0.5 text-sm text-blue-900">
            {listNames(moving.slice(0, 3).map((m) => m.employee.name))}
            {moving.length > 3 && ` and ${moving.length - 3} more`}
          </p>
        </div>
      </div>
      {transferId && (
        <Button asChild variant="outline" className="h-10 bg-white">
          <Link to={`/admin/payments/${transferId}`}>
            Follow progress
            <ArrowRight />
          </Link>
        </Button>
      )}
    </Panel>
  );
};

const NeedsAttention = ({ payroll }: { payroll: Payroll }) => {
  const { openModal } = useModalContext();
  if (payroll.notReady.length === 0) return null;

  return (
    <Panel>
      <div className="border-b p-6">
        <h2 className="text-base font-semibold text-gray-900">
          Not ready to be paid ({payroll.notReady.length})
        </h2>
        <p className="mt-0.5 text-sm text-gray-600">
          These employees are left out of payments until their details are
          complete.
        </p>
      </div>
      <ul className="divide-y">
        {payroll.notReady.map(({ employee, state }) => (
          <li
            key={employee._id}
            className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-center gap-3">
              <PersonAvatar name={employee.name} />
              <div className="min-w-0">
                <p className="truncate font-medium text-gray-900">
                  {employee.name}
                </p>
                <p className="text-sm text-amber-800">
                  {state.kind === "not_ready" &&
                    state.issues
                      .map((issue) => issueText(issue, payroll.limits))
                      .join(" · ")}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              className="h-10 shrink-0 bg-white"
              onClick={() => openModal("employee-form", { employee })}
            >
              Fix details
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
};

const Step = ({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) => (
  <li className="flex gap-4">
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
      {number}
    </span>
    <div className="min-w-0 pt-0.5">
      <h3 className="font-semibold text-gray-900">{title}</h3>
      <div className="mt-1 space-y-3 text-sm leading-relaxed text-gray-600">
        {children}
      </div>
    </div>
  </li>
);

/** Shown before any employee exists, in place of a page of zeros. */
const GettingStarted = ({ payroll }: { payroll: Payroll }) => {
  const { openModal } = useModalContext();
  const { available } = payroll.balance;

  return (
    <>
      <Panel className="p-6 sm:p-8">
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <UserPlus className="h-6 w-6" />
        </span>
        <h2 className="text-xl font-semibold text-gray-900">
          Pay salaries in three steps
        </h2>
        <p className="mt-1 text-sm text-gray-600">
          Nothing is set up yet. Start by adding the people you pay.
        </p>

        <ol className="mt-8 space-y-7">
          <Step number={1} title="Add your employees">
            <p>
              Enter each person's name, salary, email address and bank account.
              We confirm the account name with their bank.
            </p>
            <Button
              className="h-11 px-5"
              onClick={() => openModal("employee-form", undefined)}
            >
              <Plus />
              Add your first employee
            </Button>
          </Step>
          <Step number={2} title="Put money in the balance">
            <p>
              Send a bank transfer from the hospital's bank to the account shown
              below.
              {available !== undefined && (
                <> The balance is {formatNaira(available)} right now.</>
              )}
            </p>
          </Step>
          <Step number={3} title="Pay everyone at once">
            <p>
              Check the list and the total, confirm, and watch each salary
              arrive. Each payment costs {formatNaira(payroll.payoutFee)} in
              bank charges.
            </p>
          </Step>
        </ol>
      </Panel>
      <FundingAccountCard pendingBalance={payroll.balance.pending} />
    </>
  );
};

const HomeSkeleton = () => (
  <>
    <Panel className="space-y-5 p-6">
      <div className="flex items-center gap-4">
        <Skeleton className="h-12 w-12 rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
      <Skeleton className="h-28 w-full rounded-xl" />
      <Skeleton className="h-11 w-44 rounded-lg" />
    </Panel>
    <Panel className="space-y-4 p-6">
      <Skeleton className="h-5 w-48" />
      <Skeleton className="h-24 w-full rounded-xl" />
    </Panel>
  </>
);
