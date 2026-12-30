import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, Resolver, useForm } from "react-hook-form";
import { yupResolver } from "@hookform/resolvers/yup";
import * as yup from "yup";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ResponsiveDialog } from "@/components/ResponsiveDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { MoneyInput } from "@/components/MoneyInput";
import { useModalContext } from "@/contexts/modal-context";
import { formatNaira } from "@/lib/utils";
import {
  useGetBanksQuery,
  useVerifyBankAccountMutation,
} from "@/store/bank-slice";
import { useGetDashboardStatsQuery } from "@/store/dashboard-slice";
import {
  useAddEmployeeMutation,
  useUpdateEmployeeMutation,
} from "@/store/employees-slice";
import { IAddEmployeeRequest, IBank, IEmployee } from "@/types";
import {
  DEFAULT_MAX_SALARY,
  DEFAULT_MIN_SALARY,
  firstName,
  isBankOutdated,
  plainError,
} from "../payroll";
import { BankPicker } from "./BankPicker";
import { Notice } from "./ui";

interface FormValues {
  name: string;
  position: string;
  salary: number;
  email: string;
  bank_code: string;
  account_number: string;
  account_name: string;
}

type AccountCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "confirmed"; accountName: string }
  | { status: "not_found" }
  | { status: "needs_name" }
  | { status: "unknown" };

const ACCOUNT_NUMBER = /^\d{10}$/;
const CHECK_DELAY_MS = 400;

const buildSchema = (minSalary: number, maxSalary: number) =>
  yup.object({
    name: yup.string().trim().required("Enter their full name"),
    position: yup.string().trim().required("Enter their position"),
    salary: yup
      .number()
      .transform((value, original) =>
        typeof original === "string"
          ? Number(original.replace(/,/g, ""))
          : value
      )
      .typeError("Enter their monthly salary")
      .required("Enter their monthly salary")
      .min(
        minSalary,
        `The lowest salary that can be paid is ${formatNaira(minSalary)}`
      )
      .max(
        maxSalary,
        `The highest salary that can be paid is ${formatNaira(maxSalary)}`
      ),
    email: yup
      .string()
      .trim()
      .email("This email address does not look right")
      .default(""),
    bank_code: yup.string().default(""),
    account_number: yup
      .string()
      .default("")
      .test(
        "ten-digits",
        "An account number has 10 digits",
        (value) => !value || ACCOUNT_NUMBER.test(value)
      ),
    account_name: yup.string().trim().default(""),
  });

const emptyValues: FormValues = {
  name: "",
  position: "",
  salary: undefined as unknown as number,
  email: "",
  bank_code: "",
  account_number: "",
  account_name: "",
};

export const EmployeeFormDialog = () => {
  const { modals, closeModal } = useModalContext();
  const modal = modals["employee-form"] || { isOpen: false };
  const employee = modal.data?.employee;

  return (
    <ResponsiveDialog.Root
      open={modal.isOpen}
      onOpenChange={(open) => !open && closeModal("employee-form")}
    >
      <ResponsiveDialog.Portal>
        <ResponsiveDialog.Overlay />
        <ResponsiveDialog.Content className="max-h-[92vh] gap-0 overflow-hidden p-0 sm:max-w-lg">
          {modal.isOpen && (
            <EmployeeForm
              key={employee?._id ?? "new"}
              employee={employee}
              onClose={() => closeModal("employee-form")}
            />
          )}
        </ResponsiveDialog.Content>
      </ResponsiveDialog.Portal>
    </ResponsiveDialog.Root>
  );
};

const EmployeeForm = ({
  employee,
  onClose,
}: {
  employee?: IEmployee;
  onClose: () => void;
}) => {
  const isEditing = Boolean(employee);

  const banksQuery = useGetBanksQuery();
  const banks = useMemo(() => banksQuery.data?.data ?? [], [banksQuery.data]);
  const { data: dashboard } = useGetDashboardStatsQuery();
  const minSalary = dashboard?.data.minSalary ?? DEFAULT_MIN_SALARY;
  const maxSalary = dashboard?.data.maxSalary ?? DEFAULT_MAX_SALARY;
  const isLive = dashboard?.data.payoutMode === "live";

  const [addEmployee, { isLoading: isAdding }] = useAddEmployeeMutation();
  const [updateEmployee, { isLoading: isUpdating }] =
    useUpdateEmployeeMutation();
  const [verifyBankAccount] = useVerifyBankAccountMutation();
  const isSaving = isAdding || isUpdating;

  const savedBank = employee?.bank ?? null;
  const bankCodes = useMemo(
    () => (banksQuery.data ? new Set(banks.map((bank) => bank.code)) : null),
    [banksQuery.data, banks]
  );
  const savedBankIsOutdated = savedBank
    ? isBankOutdated(savedBank.bank_code, { bankCodes, isLive })
    : false;

  const schema = useMemo(
    () => buildSchema(minSalary, maxSalary),
    [minSalary, maxSalary]
  );

  const {
    control,
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: yupResolver(schema) as unknown as Resolver<FormValues>,
    defaultValues: employee
      ? {
          name: employee.name,
          position: employee.position,
          salary: employee.salary,
          email: employee.email ?? "",
          bank_code: savedBank?.bank_code ?? "",
          account_number: savedBank?.account_number ?? "",
          account_name: "",
        }
      : emptyValues,
  });

  const bankCode = watch("bank_code");
  const accountNumber = watch("account_number");
  const [check, setCheck] = useState<AccountCheck>({ status: "idle" });
  const latestCheck = useRef(0);

  // The saved bank has to be chosen again from the current list before it can be used.
  useEffect(() => {
    if (savedBankIsOutdated) setValue("bank_code", "");
  }, [savedBankIsOutdated, setValue]);

  useEffect(() => {
    const checkId = ++latestCheck.current;

    if (!bankCode || !ACCOUNT_NUMBER.test(accountNumber)) {
      setCheck({ status: "idle" });
      return;
    }

    const isSavedAccount =
      savedBank?.bank_code === bankCode &&
      savedBank.account_number === accountNumber;
    if (isSavedAccount) {
      setCheck({ status: "confirmed", accountName: savedBank.account_name });
      return;
    }

    setCheck({ status: "checking" });
    const timer = setTimeout(async () => {
      let next: AccountCheck;
      try {
        const response = await verifyBankAccount({
          bank_code: bankCode,
          account_number: accountNumber,
        }).unwrap();
        next = {
          status: "confirmed",
          accountName: response.data.account_name,
        };
      } catch (error) {
        const message =
          (error as { data?: { message?: string } })?.data?.message ?? "";
        if (/cannot confirm account names/i.test(message)) {
          next = { status: "needs_name" };
        } else if (/invalid account/i.test(message)) {
          next = { status: "not_found" };
        } else {
          next = { status: "unknown" };
        }
      }
      if (checkId === latestCheck.current) setCheck(next);
    }, CHECK_DELAY_MS);

    return () => clearTimeout(timer);
  }, [bankCode, accountNumber, savedBank, verifyBankAccount]);

  // A fresh answer from the bank appears below the fold on a phone, so bring it into view.
  const checkResult = useRef<HTMLDivElement>(null);
  const wasChecking = useRef(false);
  useEffect(() => {
    if (wasChecking.current && check.status !== "checking") {
      checkResult.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
    }
    wasChecking.current = check.status === "checking";
  }, [check.status]);

  const selectedBankName =
    banks.find((bank) => bank.code === bankCode)?.name ??
    savedBank?.bank_name ??
    "";

  const onSubmit = async (values: FormValues) => {
    const hasBank = Boolean(values.bank_code && values.account_number);
    // An old bank that has not been picked again is left as it is, so other edits still save.
    const isUntouchedOldBank =
      savedBankIsOutdated &&
      !values.bank_code &&
      values.account_number === savedBank?.account_number;

    if (values.account_number && !values.bank_code && !isUntouchedOldBank) {
      setError("bank_code", { message: "Choose their bank" });
      return;
    }
    if (values.bank_code && !values.account_number) {
      setError("account_number", { message: "Enter the account number" });
      return;
    }

    if (hasBank && check.status === "not_found") {
      setError("account_number", {
        message: "Check this number. The bank does not know it.",
      });
      return;
    }
    if (hasBank && check.status === "needs_name" && !values.account_name) {
      setError("account_name", {
        message: "Type the name exactly as it appears on the account",
      });
      return;
    }

    const body: IAddEmployeeRequest = {
      name: values.name.trim(),
      position: values.position.trim(),
      salary: values.salary,
      email: values.email.trim() || null,
    };
    if (hasBank) {
      body.bank = {
        bank_code: values.bank_code,
        bank_name: selectedBankName,
        account_number: values.account_number,
        ...(check.status === "needs_name" && {
          account_name: values.account_name,
        }),
      };
    }

    try {
      const response = employee
        ? await updateEmployee({ ...body, id: employee._id }).unwrap()
        : await addEmployee(body).unwrap();

      // The details are saved either way; the bank is set up again when they are next paid.
      if (/not ready/i.test(response.message)) {
        toast.warning(
          `${firstName(body.name)}'s details are saved, but we could not finish setting up their bank. It will be tried again when you pay them.`
        );
      } else {
        toast.success(
          employee
            ? `${firstName(body.name)}'s details are saved`
            : `${body.name} is added`
        );
      }
      onClose();
    } catch (error) {
      const message = plainError(
        error,
        "We could not save these details. Please try again."
      );
      if (/account/i.test(message)) setError("account_number", { message });
      else toast.error(message);
    }
  };

  const needsBankPickedAgain = savedBankIsOutdated && !bankCode;
  const missing = [
    !watch("email") && "an email address",
    !needsBankPickedAgain && (!bankCode || !accountNumber) && "bank details",
  ].filter(Boolean);

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className="flex max-h-[92vh] flex-col sm:max-h-[85vh]"
      noValidate
    >
      <ResponsiveDialog.Header className="border-b px-6 py-5 text-left">
        <ResponsiveDialog.Title className="text-lg font-semibold text-gray-900">
          {employee ? `Edit ${employee.name}` : "Add an employee"}
        </ResponsiveDialog.Title>
        <ResponsiveDialog.Description className="text-sm text-gray-600">
          {isEditing
            ? "Changes apply from the next payment."
            : "You can add the email and bank later, but they are needed before this person can be paid."}
        </ResponsiveDialog.Description>
      </ResponsiveDialog.Header>

      <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6">
        <section className="space-y-4">
          <Input
            label="Full name"
            placeholder="e.g. Ngozi Okonkwo"
            autoComplete="off"
            {...register("name")}
            formError={errors.name?.message}
            className="h-11"
          />
          <Input
            label="Position"
            placeholder="e.g. Staff Nurse"
            autoComplete="off"
            {...register("position")}
            formError={errors.position?.message}
            className="h-11"
          />
          <Controller
            name="salary"
            control={control}
            render={({ field }) => (
              <MoneyInput
                label="Monthly salary (₦)"
                placeholder="e.g. 85,000"
                value={field.value ?? ""}
                onChange={(event) => field.onChange(event.target.value)}
                formError={errors.salary?.message}
                className="h-11"
              />
            )}
          />
          <div>
            <Input
              label="Email address"
              type="email"
              inputMode="email"
              placeholder="Their own email address"
              {...register("email")}
              formError={errors.email?.message}
              className="h-11"
            />
            {!errors.email && (
              <p className="mt-1 text-xs text-gray-500">
                Each employee needs their own email address to be paid.
              </p>
            )}
          </div>
        </section>

        <section className="space-y-4 border-t pt-6">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">
              Bank account for salary
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">
              We check the account with the bank and show you the name on it.
            </p>
          </div>

          {needsBankPickedAgain && (
            <Notice tone="amber" title="Pick the bank again">
              The list of banks has changed. Choose{" "}
              <strong>{savedBank?.bank_name}</strong> from the list below so
              this salary goes to the right place.
            </Notice>
          )}

          <div>
            <label className="mb-1 block text-sm font-medium">Bank</label>
            {banksQuery.isLoading ? (
              <Skeleton className="h-11 w-full rounded-lg" />
            ) : banksQuery.isError ? (
              <Notice tone="red" title="We could not load the list of banks">
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => banksQuery.refetch()}
                >
                  Try again
                </button>
              </Notice>
            ) : (
              <Controller
                name="bank_code"
                control={control}
                render={({ field }) => (
                  <BankPicker
                    banks={banks}
                    value={field.value}
                    savedBankName={savedBank?.bank_name}
                    onChange={(bank: IBank) => field.onChange(bank.code)}
                    error={errors.bank_code?.message}
                  />
                )}
              />
            )}
          </div>

          <div>
            <Input
              label="Account number"
              inputMode="numeric"
              maxLength={10}
              placeholder="10 digits"
              autoComplete="off"
              {...register("account_number", {
                onChange: (event) => {
                  event.target.value = event.target.value.replace(/\D/g, "");
                },
              })}
              formError={errors.account_number?.message}
              className="h-11 font-mono tracking-wider"
            />
            <div ref={checkResult} className="scroll-mb-4">
              <AccountCheckResult check={check} bankName={selectedBankName} />
            </div>
          </div>

          {check.status === "needs_name" && (
            <Input
              label="Name on the account"
              placeholder="Exactly as the bank has it"
              autoComplete="off"
              {...register("account_name")}
              formError={errors.account_name?.message}
              className="h-11"
            />
          )}
        </section>

        {isEditing && missing.length > 0 && (
          <Notice tone="amber">
            {firstName(employee!.name)} cannot be paid until you add{" "}
            {missing.join(" and ")}.
          </Notice>
        )}
      </div>

      <div className="flex flex-col-reverse gap-3 border-t bg-gray-50 px-6 py-4 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={isSaving}
          className="h-11 sm:h-10"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={isSaving || check.status === "checking"}
          className="h-11 min-w-36 sm:h-10"
        >
          {isSaving && <Loader2 className="animate-spin" />}
          {isSaving ? "Saving…" : employee ? "Save changes" : "Add employee"}
        </Button>
      </div>
    </form>
  );
};

const AccountCheckResult = ({
  check,
  bankName,
}: {
  check: AccountCheck;
  bankName: string;
}) => {
  if (check.status === "checking") {
    return (
      <p className="mt-2 flex items-center gap-2 text-sm text-gray-600">
        <Loader2 className="h-4 w-4 animate-spin" />
        Checking with {bankName || "the bank"}…
      </p>
    );
  }

  if (check.status === "confirmed") {
    return (
      <div className="mt-2 flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm text-emerald-900 ring-1 ring-inset ring-emerald-600/20">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <div>
          <p className="font-semibold">{check.accountName}</p>
          <p className="text-xs text-emerald-800">
            This is the name on the account. Make sure it is the right person.
          </p>
        </div>
      </div>
    );
  }

  if (check.status === "not_found") {
    return (
      <p className="mt-2 text-sm text-red-600">
        {bankName || "The bank"} does not have an account with this number.
        Check the number and the bank.
      </p>
    );
  }

  if (check.status === "needs_name") {
    return (
      <p className="mt-2 text-sm text-amber-800">
        {bankName || "This bank"} cannot show us the name on the account, so
        please type it below.
      </p>
    );
  }

  if (check.status === "unknown") {
    return (
      <p className="mt-2 text-sm text-gray-600">
        We could not check this account right now. You can still save, and it
        will be checked again.
      </p>
    );
  }

  return null;
};
