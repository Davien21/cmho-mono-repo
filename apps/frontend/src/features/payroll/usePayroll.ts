import { useMemo } from "react";
import { useGetEmployeesQuery } from "@/store/employees-slice";
import { useGetBanksQuery } from "@/store/bank-slice";
import { useGetDashboardStatsQuery } from "@/store/dashboard-slice";
import { useGetUnfinishedPaymentsQuery } from "@/store/transactions-slice";
import { ITransaction } from "@/types";
import {
  DEFAULT_MAX_SALARY,
  DEFAULT_MIN_SALARY,
  DEFAULT_PAYOUT_FEE,
  StaffMember,
  payStateOf,
  salaryTotal,
} from "./payroll";

// The server caps a page at 100, which is also the most one pay run can hold.
const EMPLOYEES_PAGE_SIZE = 100;

const employeeIdOf = (payment: ITransaction) =>
  typeof payment.employee === "string"
    ? payment.employee
    : payment.employee?._id;

export function usePayroll() {
  const employeesQuery = useGetEmployeesQuery({
    sort: "asc",
    limit: EMPLOYEES_PAGE_SIZE,
  });
  const banksQuery = useGetBanksQuery();
  const dashboardQuery = useGetDashboardStatsQuery();
  const unfinishedQuery = useGetUnfinishedPaymentsQuery();

  const stats = dashboardQuery.data?.data;
  const payoutFee = stats?.payoutFee ?? DEFAULT_PAYOUT_FEE;
  const minSalary = stats?.minSalary ?? DEFAULT_MIN_SALARY;
  const maxSalary = stats?.maxSalary ?? DEFAULT_MAX_SALARY;
  const isLive = stats?.payoutMode === "live";

  const employees = employeesQuery.data?.data;
  const banks = banksQuery.data?.data;
  const unfinished = unfinishedQuery.data?.data;

  const staff = useMemo<StaffMember[]>(() => {
    if (!employees) return [];

    const unfinishedByEmployee = new Map<string, ITransaction>();
    // Newest first from the server; the first one seen for a person is the one that matters.
    for (const payment of unfinished ?? []) {
      const employeeId = employeeIdOf(payment);
      if (employeeId && !unfinishedByEmployee.has(employeeId)) {
        unfinishedByEmployee.set(employeeId, payment);
      }
    }

    const context = {
      bankCodes: banks ? new Set(banks.map((bank) => bank.code)) : null,
      unfinishedByEmployee,
      isLive,
      minSalary,
      maxSalary,
    };

    return [...employees]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((employee) => ({ employee, state: payStateOf(employee, context) }));
  }, [employees, banks, unfinished, isLive, minSalary, maxSalary]);

  const groups = useMemo(() => {
    const of = (kind: StaffMember["state"]["kind"]) =>
      staff.filter((member) => member.state.kind === kind);

    return {
      ready: of("ready"),
      paid: of("paid"),
      notReady: of("not_ready"),
      inProgress: of("in_progress"),
      failed: of("failed"),
    };
  }, [staff]);

  const costOf = (members: StaffMember[]) => {
    const salaries = salaryTotal(members);
    const fees = payoutFee * members.length;
    return { salaries, fees, total: salaries + fees };
  };

  return {
    staff,
    ...groups,
    costOf,
    payoutFee,
    limits: { minSalary, maxSalary },
    balance: {
      available: stats?.accountBalance,
      pending: stats?.pendingBalance ?? 0,
      isLoading: dashboardQuery.isLoading,
      isError: dashboardQuery.isError,
      refetch: dashboardQuery.refetch,
    },
    isLoading: employeesQuery.isLoading || unfinishedQuery.isLoading,
    isError: employeesQuery.isError,
    error: employeesQuery.error,
    refetch: () => {
      employeesQuery.refetch();
      unfinishedQuery.refetch();
    },
  };
}

export type Payroll = ReturnType<typeof usePayroll>;
