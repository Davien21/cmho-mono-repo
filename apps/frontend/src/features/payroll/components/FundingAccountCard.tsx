import { Landmark } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useGetFundingAccountQuery } from "@/store/dashboard-slice";
import { formatNaira } from "@/lib/utils";
import { CopyButton, Panel } from "./ui";

/** Where the hospital sends money so there is a balance to pay salaries from. */
export const FundingAccountCard = ({
  pendingBalance = 0,
}: {
  pendingBalance?: number;
}) => {
  const { data, isLoading, isError, refetch } = useGetFundingAccountQuery();
  const account = data?.data;

  const body = () => {
    if (isLoading) {
      return (
        <div className="space-y-3">
          <Skeleton className="h-4 w-40 max-w-full" />
          <Skeleton className="h-9 w-56 max-w-full" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
      );
    }

    if (isError) {
      return (
        <p className="text-sm text-gray-600">
          We could not load the account details.{" "}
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

    if (!account) {
      return (
        <p className="text-sm text-gray-600">
          The account number is not available here yet. Ask whoever set up
          salary payments for the account to send money to.
        </p>
      );
    }

    return (
      <div className="space-y-3">
        <p className="text-sm text-gray-600">{account.bankName}</p>
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-mono text-2xl font-semibold tracking-wider text-gray-900">
            {account.accountNumber}
          </p>
          <CopyButton value={account.accountNumber} label="Copy number" />
        </div>
        <p className="text-sm font-medium text-gray-900">
          {account.accountName}
        </p>
      </div>
    );
  };

  return (
    <Panel className="p-5 sm:p-6">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-700">
          <Landmark className="h-5 w-5" />
        </span>
        <div>
          <h2 className="text-base font-semibold text-gray-900">
            Add money to the balance
          </h2>
          <p className="mt-0.5 text-sm text-gray-600">
            Send a bank transfer to this account. It shows in the balance when
            it arrives.
          </p>
        </div>
      </div>

      <div className="rounded-xl bg-gray-50 p-4">{body()}</div>

      {pendingBalance > 0 && (
        <p className="mt-3 text-sm text-gray-600">
          {formatNaira(pendingBalance)} is on its way and not ready to spend
          yet.
        </p>
      )}
    </Panel>
  );
};
