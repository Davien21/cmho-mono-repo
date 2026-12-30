import { Loader2, RotateCw, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useModalContext } from "@/contexts/modal-context";
import { cn, formatKobo } from "@/lib/utils";
import {
  useRetryFailedPayoutMutation,
  useReturnFailedSalaryMutation,
} from "@/store/transactions-slice";
import { ITransaction } from "@/types";
import { firstName, plainError, plainFailureReason } from "../payroll";

/**
 * The two ways out when a salary did not reach the bank: send it again, or bring the money
 * back to the balance.
 */
export const FailedSalaryActions = ({
  payment,
  className,
}: {
  payment: ITransaction;
  className?: string;
}) => {
  const { openModal, closeModal } = useModalContext();
  const [retryPayout, { isLoading: isRetrying }] =
    useRetryFailedPayoutMutation();
  const [returnSalary, { isLoading: isReturning }] =
    useReturnFailedSalaryMutation();
  const isBusy = isRetrying || isReturning;

  const { employee } = payment;
  const name = firstName(employee?.name ?? "this employee");
  const amount = formatKobo(payment.amountInKobo);

  const payAgain = async () => {
    try {
      await retryPayout(payment._id).unwrap();
      toast.success(`Sending ${amount} to ${name} again`);
    } catch (error) {
      toast.error(
        plainError(
          error,
          "We could not send this payment again. Please try again."
        )
      );
    }
  };

  const returnToBalance = () =>
    openModal("confirmation-dialog", {
      type: "warning",
      title: `Return ${amount} to the balance?`,
      message: `${name} will not be paid this salary. You can pay them again later.`,
      confirmLabel: "Return money",
      cancelLabel: "Go back",
      onConfirm: async () => {
        closeModal("confirmation-dialog");
        try {
          await returnSalary(payment._id).unwrap();
          toast.success(`${amount} is back in the balance`);
        } catch (error) {
          toast.error(
            plainError(
              error,
              "We could not return this money. Please try again."
            )
          );
        }
      },
    });

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={payAgain} disabled={isBusy} className="h-11 sm:h-10">
          {isRetrying ? <Loader2 className="animate-spin" /> : <RotateCw />}
          {isRetrying ? "Sending…" : "Pay again"}
        </Button>
        <Button
          variant="outline"
          onClick={returnToBalance}
          disabled={isBusy}
          className="h-11 bg-white sm:h-10"
        >
          {isReturning ? <Loader2 className="animate-spin" /> : <Undo2 />}
          {isReturning ? "Returning…" : "Return to balance"}
        </Button>
      </div>
      {employee?._id && (
        <p className="text-sm text-red-900/80">
          Wrong bank details?{" "}
          <button
            type="button"
            className="font-medium underline underline-offset-2"
            onClick={() => openModal("employee-form", { employee })}
          >
            Correct them first
          </button>
          , then pay again.
        </p>
      )}
    </div>
  );
};

/** A failed salary, shown so it cannot be missed. */
export const FailedSalaryCard = ({ payment }: { payment: ITransaction }) => {
  const { employee } = payment;
  const name = employee?.name ?? "An employee";
  const bank = employee?.bank;

  return (
    <div
      role="alert"
      className="rounded-2xl border border-red-200 bg-red-50 p-5 shadow-sm sm:p-6"
    >
      <p className="text-xs font-semibold uppercase tracking-wide text-red-700">
        Payment failed
      </p>
      <h3 className="mt-1 text-lg font-semibold text-red-950">
        {name}'s salary of {formatKobo(payment.amountInKobo)} did not arrive
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-red-900">
        {plainFailureReason(payment.providerMeta?.failureReason)} The money is
        safe: it is being held for {firstName(name)} until you choose what to
        do.
      </p>
      {bank && (
        <p className="mt-2 text-sm leading-relaxed text-red-900">
          Paying again sends it to {bank.bank_name}, account{" "}
          <span className="font-mono">{bank.account_number}</span> (
          {bank.account_name}).
        </p>
      )}
      <FailedSalaryActions payment={payment} className="mt-4" />
    </div>
  );
};
