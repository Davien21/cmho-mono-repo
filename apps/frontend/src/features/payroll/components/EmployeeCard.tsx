import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Banknote, ChevronDown, CircleDashed, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useModalContext } from "@/contexts/modal-context";
import { cn, formatNaira } from "@/lib/utils";
import {
  StaffMember,
  describePayment,
  formatDay,
  formatShortDay,
  issueText,
} from "../payroll";
import { FailedSalaryActions } from "./FailedSalary";
import { DetailRow, Panel, PersonAvatar, StatusPill } from "./ui";

interface EmployeeCardProps {
  member: StaffMember;
  limits: { minSalary: number; maxSalary: number };
}

const StatePill = ({ member, limits }: EmployeeCardProps) => {
  const { state } = member;

  switch (state.kind) {
    case "ready":
      return (
        <StatusPill tone="blue" icon={CircleDashed}>
          Ready to pay
        </StatusPill>
      );
    case "paid":
      return (
        <StatusPill tone="green">Paid {formatShortDay(state.on)}</StatusPill>
      );
    case "in_progress": {
      const status = describePayment(state.payment);
      return (
        <StatusPill tone="blue" isMoving>
          {status.label}
        </StatusPill>
      );
    }
    case "failed":
      return <StatusPill tone="red">Payment failed</StatusPill>;
    case "not_ready":
      return (
        <div className="flex flex-wrap gap-1.5">
          {state.issues.map((issue) => (
            <StatusPill key={issue} tone="amber">
              {issueText(issue, limits)}
            </StatusPill>
          ))}
        </div>
      );
  }
};

/** One employee: whether they can be paid on the face, everything else behind "View details". */
export const EmployeeCard = ({ member, limits }: EmployeeCardProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const navigate = useNavigate();
  const { openModal } = useModalContext();
  const { employee, state } = member;
  const { bank } = employee;

  const edit = () => openModal("employee-form", { employee });
  const pay = () => navigate(`/admin/pay?employee=${employee._id}`);

  const hasAction =
    state.kind === "ready" ||
    state.kind === "not_ready" ||
    state.kind === "in_progress";

  const detailsToggle = (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={() => setIsOpen((open) => !open)}
      className="ml-auto flex items-center gap-1 rounded-md py-1 text-sm font-medium text-gray-600 hover:text-gray-900"
    >
      {isOpen ? "Hide details" : "View details"}
      <ChevronDown
        className={cn("h-4 w-4 transition-transform", isOpen && "rotate-180")}
      />
    </button>
  );

  return (
    <Panel
      className={cn(
        "p-5 sm:p-6",
        state.kind === "failed" && "border-red-200 bg-red-50/60"
      )}
    >
      <div className="flex items-start gap-3">
        <PersonAvatar name={employee.name} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="truncate font-semibold text-gray-900">
                {employee.name}
              </h3>
              <p className="truncate text-sm text-gray-500">
                {employee.position}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-semibold tabular-nums text-gray-900">
                {formatNaira(employee.salary)}
              </p>
              <p className="text-xs text-gray-500">a month</p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <StatePill member={member} limits={limits} />
            {!hasAction && detailsToggle}
          </div>
        </div>
      </div>

      {state.kind === "failed" && (
        <div className="mt-4 rounded-xl bg-white/70 p-4 ring-1 ring-inset ring-red-200">
          <p className="mb-3 text-sm leading-relaxed text-red-900">
            The last salary did not reach the bank. The money is safe and is
            being held for this employee.
          </p>
          <FailedSalaryActions payment={state.payment} />
        </div>
      )}

      {hasAction && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {state.kind === "ready" && (
              <Button
                onClick={pay}
                variant="outline"
                className="h-10 bg-white px-5"
              >
                <Banknote />
                Pay
              </Button>
            )}
            {state.kind === "not_ready" && (
              <Button
                onClick={edit}
                variant="outline"
                className="h-10 bg-white px-5"
              >
                <Pencil />
                Fix details
              </Button>
            )}
            {state.kind === "in_progress" &&
              typeof state.payment.transfer === "string" && (
                <Button
                  asChild
                  variant="outline"
                  className="h-10 bg-white px-5"
                >
                  <Link to={`/admin/payments/${state.payment.transfer}`}>
                    Follow payment
                  </Link>
                </Button>
              )}
          </div>

          {detailsToggle}
        </div>
      )}

      {isOpen && (
        <div className="mt-4 rounded-xl bg-gray-50 p-4">
          <dl className="space-y-3">
            <DetailRow label="Email">
              {employee.email || (
                <span className="text-gray-400">Not added</span>
              )}
            </DetailRow>
            <DetailRow label="Bank">
              {bank?.bank_name || (
                <span className="text-gray-400">Not added</span>
              )}
            </DetailRow>
            {bank && (
              <>
                <DetailRow label="Account number">
                  <span className="font-mono">{bank.account_number}</span>
                </DetailRow>
                <DetailRow label="Name on account">
                  {bank.account_name}
                </DetailRow>
              </>
            )}
            <DetailRow label="Last paid">
              {employee.last_paid_on ? (
                formatDay(employee.last_paid_on)
              ) : (
                <span className="text-gray-400">Never</span>
              )}
            </DetailRow>
          </dl>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              onClick={edit}
              variant="outline"
              size="sm"
              className="h-9 bg-white px-3 text-sm"
            >
              <Pencil />
              Edit details
            </Button>
            {state.kind === "paid" && (
              <Button
                onClick={pay}
                variant="outline"
                size="sm"
                className="h-9 bg-white px-3 text-sm"
              >
                <Banknote />
                Pay again this month
              </Button>
            )}
          </div>
        </div>
      )}
    </Panel>
  );
};
