import { ReactNode } from "react";
import Layout from "@/components/Layout";
import { cn } from "@/lib/utils";
import { PaymentWatcher } from "./PaymentWatcher";

/** The frame every salary screen sits in: one readable column, kept current while money moves. */
export const PayrollPage = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <Layout>
    <PaymentWatcher />
    <div
      className={cn(
        "mx-auto flex w-full max-w-3xl flex-col gap-6 pb-16 pt-2",
        className
      )}
    >
      {children}
    </div>
  </Layout>
);
