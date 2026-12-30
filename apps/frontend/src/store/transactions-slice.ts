import {
  IAPIResponse,
  ITransaction,
  IQueryMeta,
  ESortOrder,
  IPaymentMonth,
} from "@/types";

import { baseApi } from "@/store/api-slice";
import { TagTypes } from "./tags";
import { buildQueryString } from "@/lib/utils";

export interface IGetTransactionsParams {
  page?: number;
  limit?: number;
  sort?: ESortOrder;
  search?: string;
  month?: string;
  employee?: string;
}

export interface ITransactionsResponse {
  transactions: ITransaction[];
  meta: IQueryMeta;
}

export const transactionApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getTransactions: builder.query<
      IAPIResponse<ITransactionsResponse>,
      IGetTransactionsParams
    >({
      query: (params) => {
        const queryString = buildQueryString(params);

        return {
          url: `/transactions?${queryString}`,
          method: "GET",
        };
      },
      providesTags: [TagTypes.TRANSFER], // Using TRANSFER tag as transactions are related to transfers
    }),
    getPaymentMonths: builder.query<IAPIResponse<IPaymentMonth[]>, void>({
      query: () => ({
        url: "/transactions/months",
        method: "GET",
      }),
      providesTags: [TagTypes.TRANSFER],
    }),
    getUnfinishedPayments: builder.query<IAPIResponse<ITransaction[]>, void>({
      query: () => ({
        url: "/transactions/unfinished",
        method: "GET",
      }),
      providesTags: [TagTypes.TRANSFER],
    }),
    retryFailedPayout: builder.mutation<IAPIResponse<ITransaction>, string>({
      query: (transactionId) => ({
        url: `/transactions/${transactionId}/retry-payout`,
        method: "POST",
      }),
      invalidatesTags: [TagTypes.TRANSFER, TagTypes.DASHBOARD_STATS],
    }),
    returnFailedSalary: builder.mutation<IAPIResponse<ITransaction>, string>({
      query: (transactionId) => ({
        url: `/transactions/${transactionId}/return-funds`,
        method: "POST",
      }),
      invalidatesTags: [TagTypes.TRANSFER, TagTypes.DASHBOARD_STATS],
    }),
  }),
});

export const {
  useGetTransactionsQuery,
  useGetPaymentMonthsQuery,
  useGetUnfinishedPaymentsQuery,
  useRetryFailedPayoutMutation,
  useReturnFailedSalaryMutation,
} = transactionApi;
