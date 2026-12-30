import {
  IAPIResponse,
  IBank,
  IVerifiedBankAccount,
  IVerifyBankAccountRequest,
} from "@/types";
import { baseApi } from "@/store/api-slice";

export const bankApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    getBanks: builder.query<IAPIResponse<IBank[]>, void>({
      query: () => ({
        url: "/banks/list",
        method: "GET",
      }),
    }),
    verifyBankAccount: builder.mutation<
      IAPIResponse<IVerifiedBankAccount>,
      IVerifyBankAccountRequest
    >({
      query: (body) => ({
        url: "/banks/verify",
        method: "POST",
        body,
      }),
    }),
  }),
});

export const { useGetBanksQuery, useVerifyBankAccountMutation } = bankApi;
