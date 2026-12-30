import {
  IAPIResponse,
  ITransfer,
  ITransferDetails,
  IPayRunRequest,
  IReconcileSummary,
} from "@/types";

import { baseApi } from "@/store/api-slice";
import { TagTypes } from "./tags";

export const transferApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getTransferDetails: builder.query<IAPIResponse<ITransferDetails>, string>({
      query: (transferId) => ({
        url: `/transfers/${transferId}`,
        method: "GET",
      }),
      providesTags: [TagTypes.TRANSFER],
    }),
    checkPendingPayments: builder.mutation<
      IAPIResponse<IReconcileSummary>,
      void
    >({
      query: () => ({
        url: "/transfers/reconcile",
        method: "POST",
      }),
    }),
    multiplePayments: builder.mutation<
      IAPIResponse<{ transfer: ITransfer; resumed: boolean }>,
      IPayRunRequest
    >({
      query: (body) => ({
        url: "/transfers/multiple",
        method: "POST",
        body,
      }),
      invalidatesTags: [
        TagTypes.EMPLOYEE,
        TagTypes.DASHBOARD_STATS,
        TagTypes.TRANSFER,
      ],
    }),
  }),
});

export const {
  useGetTransferDetailsQuery,
  useCheckPendingPaymentsMutation,
  useMultiplePaymentsMutation,
} = transferApi;
