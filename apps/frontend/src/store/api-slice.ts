// src/services/baseApi.ts
import { env } from "@/env";
import {
  BaseQueryFn,
  FetchArgs,
  FetchBaseQueryError,
  createApi,
  fetchBaseQuery,
} from "@reduxjs/toolkit/query/react";
import { TagTypes } from "@/store/tags";

const rawBaseQuery = fetchBaseQuery({
  baseUrl: env.API_BASE_URL,
  credentials: "include",
});

// A session can end while a page is open: it timed out, or a manager signed
// this person out from another device. Re-checking the sign-in on the first
// refused request sends them to the login page instead of leaving a dead screen.
const baseQuery: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  const result = await rawBaseQuery(args, api, extraOptions);
  const url = typeof args === "string" ? args : args.url;

  if (result.error?.status === 401 && !url.startsWith("/auth/")) {
    api.dispatch(baseApi.util.invalidateTags([TagTypes.AUTH]));
  }

  return result;
};

export const baseApi = createApi({
  reducerPath: "api",
  baseQuery,
  endpoints: () => ({}), // empty, will be extended
  tagTypes: [
    TagTypes.EMPLOYEE,
    TagTypes.DASHBOARD_STATS,
    TagTypes.TRANSFER,
    TagTypes.AUTH,
    TagTypes.INVENTORY_UNITS,
    TagTypes.INVENTORY_CATEGORIES,
    TagTypes.INVENTORY_ITEMS,
    TagTypes.STOCK_MOVEMENTS,
    TagTypes.SUPPLIERS,
    TagTypes.MEDIA,
    TagTypes.GALLERY,
    TagTypes.ADMIN,
    TagTypes.ACTIVITY_RECORDS,
    TagTypes.NOTIFICATIONS,
    TagTypes.INVENTORY_BALANCES,
    TagTypes.CARE_PATIENTS,
    TagTypes.CARE_RECORDS,
    TagTypes.CARE_MEDICATIONS,
    TagTypes.CARE_VISITS,
    TagTypes.CARE_STAFF,
    TagTypes.CARE_ALERTS,
    TagTypes.CARE_DOCUMENTS,
    TagTypes.CARE_ACTIVITY,
  ],
});
