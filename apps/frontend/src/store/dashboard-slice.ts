import { IAPIResponse } from "@/types";

import { IDashboardStats, IFundingAccount } from "@/types";
import { baseApi } from "@/store/api-slice";
import { TagTypes } from "@/store/tags";

export const dashboardApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getDashboardStats: builder.query<IAPIResponse<IDashboardStats>, void>({
      query: () => ({
        url: "/dashboard",
        method: "GET",
      }),
      providesTags: [TagTypes.DASHBOARD_STATS],
    }),
    getFundingAccount: builder.query<
      IAPIResponse<IFundingAccount | null>,
      void
    >({
      query: () => ({
        url: "/dashboard/funding-account",
        method: "GET",
      }),
    }),
  }),
});

export const { useGetDashboardStatsQuery, useGetFundingAccountQuery } =
  dashboardApi;
