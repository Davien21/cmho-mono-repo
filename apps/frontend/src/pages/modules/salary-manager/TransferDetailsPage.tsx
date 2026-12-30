import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  SearchX,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, formatKobo } from "@/lib/utils";
import { useGetTransferDetailsQuery } from "@/store/transfers-slice";
import { ITransaction } from "@/types";
import { PayrollPage } from "@/features/payroll/components/PayrollPage";
import { PaymentRow } from "@/features/payroll/components/PaymentRow";
import {
  EmptyState,
  PageHeader,
  Panel,
} from "@/features/payroll/components/ui";
import {
  countPeople,
  describePayment,
  formatDay,
  formatDayTime,
} from "@/features/payroll/payroll";

type Group = "paid" | "moving" | "failed" | "other";

const groupOf = (payment: ITransaction): Group => {
  const status = describePayment(payment);
  if (status.isMoving) return "moving";
  if (status.needsAction) return "failed";
  if (status.tone === "green") return "paid";
  return "other";
};

// Failed first, so nothing that needs a decision sits below the fold.
const groupOrder: Group[] = ["failed", "moving", "paid", "other"];

const sumKobo = (payments: ITransaction[]) =>
  payments.reduce((sum, payment) => sum + payment.amountInKobo, 0);

/** One payment of salaries, updating by itself while the money is moving. */
export default function TransferDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, isError } = useGetTransferDetailsQuery(id!);
  const transfer = data?.data;

  const backLink = (
    <Link
      to="/admin/payments"
      className="-mb-2 flex w-fit items-center gap-1.5 text-sm font-medium text-gray-600 hover:text-gray-900"
    >
      <ArrowLeft className="h-4 w-4" />
      All payments
    </Link>
  );

  if (isLoading) {
    return (
      <PayrollPage>
        {backLink}
        <Skeleton className="h-9 w-64 max-w-full" />
        <Panel className="space-y-4 p-6">
          <Skeleton className="h-7 w-2/3" />
          <Skeleton className="h-3 w-full rounded-full" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </Panel>
        <Panel className="space-y-4 p-6">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full rounded-lg" />
          ))}
        </Panel>
      </PayrollPage>
    );
  }

  if (isError || !transfer) {
    return (
      <PayrollPage>
        {backLink}
        <EmptyState
          icon={SearchX}
          title="We could not find this payment"
          action={
            <Button asChild variant="outline" className="h-10 bg-white">
              <Link to="/admin/payments">See all payments</Link>
            </Button>
          }
        >
          It may have been opened from an old link.
        </EmptyState>
      </PayrollPage>
    );
  }

  const payments = transfer.transactions;
  const byGroup = (group: Group) =>
    payments.filter((payment) => groupOf(payment) === group);
  const paid = byGroup("paid");
  const moving = byGroup("moving");
  const failed = byGroup("failed");
  const other = byGroup("other");
  const settled = payments.length - moving.length;

  const ordered = groupOrder.flatMap(byGroup);

  const headline = () => {
    if (moving.length > 0) {
      return {
        icon: <Loader2 className="h-6 w-6 animate-spin text-blue-600" />,
        title:
          payments.length === 1
            ? `Paying ${payments[0].employee?.name ?? "1 employee"}`
            : `Paying ${countPeople(payments.length)}`,
        detail:
          payments.length === 1
            ? "This updates by itself when the bank answers. You can leave this page."
            : `${settled} of ${payments.length} done. You can leave this page; the payments carry on.`,
      };
    }
    if (failed.length > 0) {
      return {
        icon: <XCircle className="h-6 w-6 text-red-600" />,
        title:
          failed.length === 1
            ? "1 payment failed and needs your attention"
            : `${failed.length} payments failed and need your attention`,
        detail:
          paid.length > 0
            ? `${countPeople(paid.length)} paid. Choose what to do with the failed payment below.`
            : "Choose what to do with each failed payment below.",
      };
    }
    if (paid.length === payments.length) {
      return {
        icon: <CheckCircle2 className="h-6 w-6 text-emerald-600" />,
        title:
          payments.length === 1
            ? `${paid[0].employee?.name ?? "The employee"} has been paid`
            : `All ${payments.length} employees have been paid`,
        detail: `${formatKobo(sumKobo(paid))} reached their bank accounts.`,
      };
    }
    return {
      icon: <CheckCircle2 className="h-6 w-6 text-gray-500" />,
      title: "This payment is finished",
      detail: `${countPeople(paid.length)} paid, ${other.length} not paid.`,
    };
  };

  const { icon, title, detail } = headline();
  const share = (count: number) => `${(count / payments.length) * 100}%`;

  return (
    <PayrollPage>
      {backLink}
      <PageHeader
        title={`Payment on ${formatDay(transfer.createdAt)}`}
        subtitle={`Started ${formatDayTime(transfer.createdAt)} · ${countPeople(payments.length)}`}
      />

      <Panel className="p-6">
        <div className="flex items-start gap-4" aria-live="polite">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <div>
            <h2 className="text-xl font-semibold leading-snug text-gray-900">
              {title}
            </h2>
            <p className="mt-1 text-sm text-gray-600">{detail}</p>
          </div>
        </div>

        <div className="mt-5 flex h-2.5 overflow-hidden rounded-full bg-gray-100">
          <span
            className="bg-emerald-500 transition-all duration-500"
            style={{ width: share(paid.length) }}
          />
          <span
            className="bg-red-500 transition-all duration-500"
            style={{ width: share(failed.length) }}
          />
          <span
            className="bg-gray-400 transition-all duration-500"
            style={{ width: share(other.length) }}
          />
        </div>

        <dl className="mt-5 grid grid-cols-3 gap-x-4 gap-y-4 sm:grid-cols-4 sm:gap-x-6">
          <Tally label="Paid" count={paid.length} tone="text-emerald-700">
            {formatKobo(sumKobo(paid))}
          </Tally>
          <Tally label="On the way" count={moving.length} tone="text-blue-700">
            {formatKobo(sumKobo(moving))}
          </Tally>
          <Tally label="Failed" count={failed.length} tone="text-red-700">
            {formatKobo(sumKobo(failed))}
          </Tally>
          {other.length > 0 && (
            <Tally label="Not paid" count={other.length} tone="text-gray-700">
              {formatKobo(sumKobo(other))}
            </Tally>
          )}
        </dl>
      </Panel>

      <Panel className="divide-y overflow-hidden">
        {ordered.map((payment) => (
          <PaymentRow key={payment._id} payment={payment} showRunLink={false} />
        ))}
      </Panel>
    </PayrollPage>
  );
}

const Tally = ({
  label,
  count,
  tone,
  children,
}: {
  label: string;
  count: number;
  tone: string;
  children: React.ReactNode;
}) => (
  <div className={cn(count === 0 && "opacity-50")}>
    <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
      {label}
    </dt>
    <dd className={cn("mt-1 text-lg font-semibold tabular-nums", tone)}>
      {count}
    </dd>
    <dd className="text-sm tabular-nums text-gray-600">{children}</dd>
  </div>
);
