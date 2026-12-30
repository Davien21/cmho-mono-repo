import { useEffect, useRef, useState } from "react";
import { useDispatch } from "react-redux";
import { baseApi } from "@/store/api-slice";
import { TagTypes } from "@/store/tags";
import { useGetUnfinishedPaymentsQuery } from "@/store/transactions-slice";
import { useCheckPendingPaymentsMutation } from "@/store/transfers-slice";
import { IFundsLocation, ITransaction, ITransactionStatus } from "@/types";

const POLL_MS = 3000;
const CHECK_WITH_BANK_MS = 10_000;

const isPending = (payment: ITransaction) =>
  payment.status === ITransactionStatus.PENDING;

const signatureOf = (payments: ITransaction[]) =>
  payments
    .map((p) => `${p._id}:${p.status}:${p.fundsLocation}`)
    .sort()
    .join("|");

/**
 * Keeps every salary screen current while payments are moving: it re-reads the unfinished
 * payments every few seconds and refreshes the lists that depend on them when one changes.
 */
export function PaymentWatcher() {
  const dispatch = useDispatch();
  const [checkPendingPayments] = useCheckPendingPaymentsMutation();

  const [isPolling, setIsPolling] = useState(false);
  const { data } = useGetUnfinishedPaymentsQuery(undefined, {
    pollingInterval: isPolling ? POLL_MS : 0,
  });
  const payments = data?.data;
  const hasPending = (payments ?? []).some(isPending);

  useEffect(() => setIsPolling(hasPending), [hasPending]);

  const lastSignature = useRef<string | null>(null);
  const hadPending = useRef(false);

  useEffect(() => {
    if (!payments) return;

    const signature = signatureOf(payments);
    const changed =
      lastSignature.current !== null && lastSignature.current !== signature;
    lastSignature.current = signature;

    if (changed) {
      const tags = [TagTypes.TRANSFER, TagTypes.EMPLOYEE];
      // The balance is slow to read, so it is refreshed once the run has settled.
      if (hadPending.current && !hasPending)
        tags.push(TagTypes.DASHBOARD_STATS);
      dispatch(baseApi.util.invalidateTags(tags));
    }
    hadPending.current = hasPending;
  }, [payments, hasPending, dispatch]);

  // Results normally arrive on their own. Asking is a fallback, and it waits until every
  // payment has been sent so it does not compete with a run that is still sending.
  const allSent =
    hasPending &&
    (payments ?? [])
      .filter(isPending)
      .every((p) => p.fundsLocation === IFundsLocation.IN_TRANSIT);

  useEffect(() => {
    if (!allSent) return;

    const timer = setInterval(() => {
      checkPendingPayments();
    }, CHECK_WITH_BANK_MS);
    return () => clearInterval(timer);
  }, [allSent, checkPendingPayments]);

  return null;
}
