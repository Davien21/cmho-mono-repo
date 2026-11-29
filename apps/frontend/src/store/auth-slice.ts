import { IAPIResponse, IAdmin } from "@/types";
import { ITwoStepChallenge } from "@/types/care";

import { baseApi } from "@/store/api-slice";
import { TagTypes } from "@/store/tags";

// Lets the app tell a person signing out themselves from a session that was
// ended for them, so only the second gets the "you have been signed out" notice.
let choseToSignOut = false;
export const didChooseToSignOut = () => choseToSignOut;

export const authApi = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    // Returns the signed-in admin, or a two-step challenge to finish with verifyLoginCode.
    login: builder.mutation<
      IAPIResponse<IAdmin | ITwoStepChallenge>,
      { email: string; password: string }
    >({
      query: (body) => ({
        url: "/auth/login",
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.AUTH],
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        choseToSignOut = false;
        try {
          await queryFulfilled;
          dispatch(authApi.util.invalidateTags([TagTypes.AUTH]));
        } catch (error) {
          // Handle login error if needed
        }
      },
    }),
    verifyLoginCode: builder.mutation<
      IAPIResponse<IAdmin>,
      { challengeId: string; code: string }
    >({
      query: (body) => ({
        url: "/auth/verify-code",
        method: "POST",
        body,
      }),
      invalidatesTags: [TagTypes.AUTH],
    }),
    resendLoginCode: builder.mutation<
      IAPIResponse<ITwoStepChallenge>,
      { challengeId: string }
    >({
      query: (body) => ({
        url: "/auth/resend-code",
        method: "POST",
        body,
      }),
    }),
    verify: builder.query<IAPIResponse<void>, void>({
      query: () => ({
        url: "/auth/verify",
        method: "GET",
      }),
      providesTags: [TagTypes.AUTH],
    }),
    getCurrentUser: builder.query<IAPIResponse<IAdmin>, void>({
      query: () => ({
        url: "/auth/me",
        method: "GET",
      }),
      providesTags: [TagTypes.AUTH],
    }),
    logout: builder.mutation<IAPIResponse<void>, void>({
      query: () => ({
        url: "/auth/logout",
        method: "POST",
      }),
      invalidatesTags: [TagTypes.AUTH],
      async onQueryStarted(arg, { dispatch, queryFulfilled }) {
        choseToSignOut = true;
        try {
          await queryFulfilled;
          dispatch(baseApi.util.resetApiState());
        } catch (error) {
          // Handle logout error if needed
        }
      },
    }),
  }),
});

export const {
  useLogoutMutation,
  useLoginMutation,
  useVerifyLoginCodeMutation,
  useResendLoginCodeMutation,
  useVerifyQuery,
  useGetCurrentUserQuery,
} = authApi;
