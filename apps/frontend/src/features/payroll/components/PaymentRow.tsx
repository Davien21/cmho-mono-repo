import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { cn, formatKobo } from "@/lib/utils";
import { ITransaction } from "@/types";
import {
  describePayment,
  formatDayTime,
  formatShortDay,
  plainFailureReason,
} from "../payroll";
import { FailedSalaryActions } from "./FailedSalary";
import { CopyButton, DetailRow, PersonAvatar, StatusPill } from "./ui";

const transferIdOf = (payment: ITransaction) =>
  typeof payment.transfer === "string" ? payment.transfer : undefined;

/** One salary payment: who, how much and where it stands, with the rest behind a click. */
export const PaymentRow = ({
  payment,
  title,
  showRunLink = true,
}: {
  payment: ITransaction;
  /** Replaces the employee's name, for lists that are already about one person. */
  title?: string;
  showRunLink?: boolean;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const { employee } = payment;
  const status = describePayment(payment);
  const name = employee?.name ?? "Former employee";
  const bank = employee?.bank;
  const attempts = payment.providerMeta?.payoutAttempt ?? 1;
  const transferId = transferIdOf(payment);

  return (
    <div
      className={cn("px-5 py-4 sm:px-6", status.needsAction && "bg-red-50/60")}
    >
      <div className="flex items-start gap-3">
        {!title && <PersonAvatar name={name} />}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-medium text-gray-900">
                {title ?? name}
              </p>
              <p className="truncate text-sm text-gray-500">
                {title
                  ? formatDayTime(payment.createdAt)
                  : `${employee?.position ?? ""} · ${formatShortDay(payment.createdAt)}`}
              </p>
            </div>
            <p className="shrink-0 font-semibold tabular-nums text-gray-900">
              {formatKobo(payment.amountInKobo)}
            </p>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <StatusPill tone={status.tone} isMoving={status.isMoving}>
              {status.label}
            </StatusPill>
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setIsOpen((open) => !open)}
              className="flex items-center gap-1 rounded-md py-1 text-sm font-medium text-gray-600 hover:text-gray-900"
            >
              {isOpen ? "Hide details" : "View details"}
              <ChevronDown
                className={cn(
                  "h-4 w-4 transition-transform",
                  isOpen && "rotate-180"
                )}
              />
            </button>
          </div>

          {status.needsAction && (
            <div className="mt-3">
              <p className="mb-3 text-sm leading-relaxed text-red-900">
                {plainFailureReason(payment.providerMeta?.failureReason)} The
                money is safe and is being held for this employee.
              </p>
              <FailedSalaryActions payment={payment} />
            </div>
          )}

          {isOpen && (
            <dl className="mt-4 space-y-3 rounded-xl bg-gray-50 p-4">
              {bank && (
                <DetailRow label="Bank account on file">
                  {bank.bank_name} · {bank.account_number}
                  <span className="block font-normal text-gray-600">
                    {bank.account_name}
                  </span>
                </DetailRow>
              )}
              <DetailRow label="Started">
                {formatDayTime(payment.createdAt)}
              </DetailRow>
              {payment.providerMeta?.completedAt && (
                <DetailRow label="Reached the bank">
                  {formatDayTime(payment.providerMeta.completedAt)}
                </DetailRow>
              )}
              {attempts > 1 && (
                <DetailRow label="Times tried">{attempts}</DetailRow>
              )}
              {payment.providerMeta?.sessionId && (
                <DetailRow label="Bank session ID">
                  <span className="font-mono text-xs">
                    {payment.providerMeta.sessionId}
                  </span>
                </DetailRow>
              )}
              {payment.providerReference && (
                <DetailRow label="Payment reference">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-xs">
                      {payment.providerReference}
                    </span>
                    <CopyButton
                      value={payment.providerReference}
                      className="h-7 px-2 text-xs"
                    />
                  </span>
                </DetailRow>
              )}
              {showRunLink && transferId && (
                <Link
                  to={`/admin/payments/${transferId}`}
                  className="inline-block text-sm font-medium text-primary hover:underline"
                >
                  See everyone paid at the same time
                </Link>
              )}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
};
