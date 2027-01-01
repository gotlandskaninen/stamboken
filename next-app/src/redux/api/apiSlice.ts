import {
  createApi,
  fetchBaseQuery,
  BaseQueryFn,
  FetchArgs,
  FetchBaseQueryError,
} from "@reduxjs/toolkit/query/react";
import { User } from "@/types/auth";
import { sessionExpired } from "@/redux/slices/authSlice";
import { readModeCookieClient, type Mode } from "@/lib/mode";
import type { TestbreedRequest, TestbreedResponse } from "@/lib/provparning";
import { rememberAccessDenial } from "./geneticsAccess";

// NEXT_PUBLIC_* is inlined into the client bundle at build time, so this is a
// client-visible presence signal — the browser-side equivalent of lib/api.ts's
// API_TEST_INTERNAL_URL check. Undefined in base dev, which keeps demo on /api.
const API_TEST_URL = process.env.NEXT_PUBLIC_API_TEST_URL;

// Paginated response from GET /api/individuals (Story 3.1 API)
export interface PaginatedIndividualItem {
  number: string;
  name: string | null;
  sex: string | null;
  birth_date: string | null;
  status: string;
  herd: string;
  color: string | null;
  has_photo: boolean;
  litter_size: number | null;
  litter_size6w: number | null;
  mother_number: string | null;
  mother_name: string | null;
  father_number: string | null;
  father_name: string | null;
}

export interface PaginatedIndividualsResponse {
  items: PaginatedIndividualItem[];
  total_count: number;
  page: number;
  per_page: number;
  total_pages: number;
  herd_list?: boolean; // with parents: only rabbits that are or were in the herd
}

export interface FetchIndividualsParams {
  page?: number;
  per_page?: number;
  sort?: string;
  order?: "asc" | "desc";
  genebank_id?: number | null;
  search?: string;
  status?: string | null;
  sex?: string | null;
  herd_id?: string | null;
  rex?: boolean;
  include_historical?: boolean;
  parents?: boolean; // the choices for a litter's mother or father (#875)
}

// Based on old theherdbook interfaces
export type PrivacyLevel = "private" | "authenticated" | "public" | null;

export interface HerdNameID {
  herd_name?: string;
  herd: string;
  id?: number;
}

export interface DateValue {
  date: string;
  value: string | number;
  id?: number;
}

export interface DateWeight {
  date: string;
  weight: number;
}

export type BodyFat = "low" | "normal" | "high";

export interface DateBodyfat {
  date: string;
  bodyfat: BodyFat;
}

export interface LimitedIndividual {
  id?: number;
  name?: string | null;
  number: string | null;
  sex?: string;
}

export interface HerdTrackingEntry {
  herd_id: number;
  herd: string;
  herd_name: string | null;
  date: string | null;
  kind: "BIRTH" | "TRANSFER" | "ATTESTATION" | "CORRECTION";
}

/** A field of the digital certificate that the register has changed (#593); null is not printed. */
export interface CertificateChange {
  label: string;
  from: string | null;
  to: string | null;
  /** False for what a reissued v1 certificate never printed: listed, but no reason to correct. */
  counts: boolean;
}

export interface FormerNumber {
  number: string;
  other_rabbit: boolean;
  other_number: string | null;
}

export interface Individual extends LimitedIndividual {
  herd: HerdNameID | string;
  origin_herd?: HerdNameID;
  genebank?: string;
  genebank_id: number;
  certificate: string | null;
  digital_certificate?: string | null;
  /** When the queue's handler found the paper certificate's photo and the registry in agreement (v2 GET only). */
  paper_certificate_checked?: string | null;
  /** Its opposite (#870): the certificate it was put in from is wrong, "fel" once nobody waits for a corrected one. */
  paper_certificate_warning?: "vantar" | "kontrolleras" | "fel" | null;
  /** #879: the one who has the sold rabbit now has a letter that says what to correct. */
  paper_certificate_told?: boolean;
  /** Ladda upp intyg (#532) for the one who keeps the rabbit or bred it: "vantar" while the queue has a photo. */
  paper_certificate_photo?: "ladda_upp" | "vantar" | null;
  /** The numbers it had before today's, oldest first (v2 GET only, #484). other_number: another rabbit's number
   * today when it has or had this one and the reader may see it. */
  former_numbers?: FormerNumber[];
  birth_date: string | null;
  mother: LimitedIndividual | null;
  father: LimitedIndividual | null;
  color?: string | null;
  color_id?: number | null;
  color_note: string | null;
  death_date: string | null;
  death_note: string | null;
  selling_date: string | null;
  litter_size: number | null;
  litter_size6w: number | null;
  notes: string | null;
  weights?: Array<DateWeight> | null;
  bodyfat?: Array<DateBodyfat> | null;
  herd_tracking: Array<HerdTrackingEntry> | null;
  herd_active: boolean;
  is_active: boolean;
  /** Why it is not active (v2 GET only); null for an active or dead rabbit. */
  inactive_reason?:
    | "castrated"
    | "no_certificate"
    | "outside"
    | "herd"
    | "not_reported"
    | null;
  is_registered: boolean;
  /** Decides requests to change the sex (genebank manager, admin; #368). */
  sex_editor?: boolean;
  /** Holds the rabbit but changes its sex only by a request: a certificate, and it has left its origin herd. */
  sex_by_request?: boolean;
  /** Its public ad, for someone who could advertise it (v2 GET only, #60); null otherwise. */
  ad?: import("@/lib/marknad").RabbitListingState | null;
  /** May issue or update the digital certificate (the breeder, #141). */
  can_issue_certificate?: boolean;
  /** May correct the digital certificate as genebank manager or admin; the breeder stays the attester (#375). */
  can_correct_certificate?: boolean;
  /** For her who may correct (#593): how the current certificate differs from the register; `changes` is null when
   * the certificate cannot be read, and only a `correctable` difference offers a correction. */
  certificate_changes?: {
    changes: CertificateChange[] | null;
    correctable: boolean;
    /** Changes with each correction and undo: sent back, so a tab from before an undo does not correct again. */
    version: number;
    /** What the register would print, as one value: sent back, so nothing changed since the page is signed unseen. */
    register: string | null;
  } | null;
  /** The correction that made the current certificate, while it can be undone (#593). */
  certificate_correction?: {
    corrected_at: string;
    reason_required: boolean;
  } | null;
  /** Why the breeder cannot issue the first certificate: "sold" (#398), or "paper", which is being corrected (#919). */
  certificate_blocked?: "sold" | "paper" | null;
  /** The open request to change the sex; `sender` is given to a sex_editor only. */
  sex_request?: {
    item_id: number;
    before: string | null;
    after: "female" | "male";
    received_at: string;
    sender: string | null;
  } | null;
  /** Sell/move permission (huvudmedlem, legacy owner, family member or caretaker with access, manager, admin). */
  can_transfer?: boolean;
  /** May open the certificate PDF (ADR-0016: owner, breeder, genebank manager, admin). */
  can_view_certificate?: boolean;
  /** The current v2 certificate's verification link; null for a v1 or paper certificate. */
  current_certificate?: {
    verification_token: string;
    issued_at: string;
  } | null;
  has_photo: boolean;
  alive: boolean;
  belly_color: string | null;
  eye_color: string | null;
  claw_color: string | null;
  inbreeding?: string | null; // API returns "%.2f" strings
  MK?: string | null; // API returns "%.2f" strings
  children?: number;
  hair_notes: string;
  rex: boolean;
  breeding: number | null;
  butchered: boolean;
  castration_date: string | null;
  updated_at?: string | null;
}

export interface PedigreeNode {
  id: number | null;
  name: string | null;
  number: string | null;
  sex: string | null;
  /** Synthetic node for a parent that is not registered (Provparning). */
  unregistered?: boolean;
  mother: PedigreeNode | null;
  father: PedigreeNode | null;
}

export type UpdateIndividualPayload = {
  id: number;
  number: string;
  herd: string | HerdNameID;
} & Partial<
  Pick<
    Individual,
    | "name"
    | "sex"
    | "color"
    | "color_note"
    | "eye_color"
    | "claw_color"
    | "belly_color"
    | "hair_notes"
    | "rex"
    | "notes"
    | "has_photo"
  >
>;

export interface LimitedHerd {
  id: number;
  genebank: number;
  herd: string;
  herd_name: string | null;
  is_active: boolean | null;
}

export interface Herd extends LimitedHerd {
  has_details: boolean;
  start_date: string | null;
  name: string | null;
  name_privacy?: PrivacyLevel;
  physical_address: string | null;
  physical_address_privacy?: PrivacyLevel;
  location: string | null;
  location_privacy?: PrivacyLevel;
  email: string | null;
  email_privacy?: PrivacyLevel;
  email_verified: boolean | null;
  www: string | null;
  www_privacy?: PrivacyLevel;
  mobile_phone: string | null;
  mobile_phone_privacy?: PrivacyLevel;
  wire_phone: string | null;
  wire_phone_privacy?: PrivacyLevel;
  latitude: string | null;
  longitude: string | null;
  coordinates_privacy?: PrivacyLevel;
  individuals?: Individual[];
}

// Genetics types
export interface PopulationMetrics {
  population_size: number;
  n_active: number;
  n_founders: number;
  founder_equivalents: number;
  mean_inbreeding: number;
  max_inbreeding: number;
  mean_kinship: number;
  effective_population_size: number | null; // realised Ne (individual ΔF); null = not estimable
  delta_f: number | null;
  ne_method?: string;
  ne_se?: number | null;
  ne_n?: number;
  expected_offspring_f?: number | null; // mean K over reference males × females
  mean_equiv_gen: number;
  mean_full_gen: number;
  mean_max_gen: number;
  reference_start?: string | null; // ISO date life signs count from; null: no snapshot; absent: an older API
}

export interface FounderStatistics {
  n_founders: number; // founders contributing to the reference population
  n_founders_total?: number; // all founders in the pedigree
  founder_equivalents: number;
  proportional_loss: number;
  top_founders: [string, number][]; // [founder_id, contribution] tuples from API
  population_size: number;
}

export interface GeneticPriority {
  individual_id: string;
  priority: "critical" | "important" | "normal";
  reasons: string[];
  genetic_value_score: number;
  genome_uniqueness: number;
}

export interface BreedingSuggestion {
  sire_id: string;
  dam_id: string;
  expected_f: number;
  delta_gd: number;
  mate_suitability_index: number;
  reasons: string[];
}

/** What a sales certificate for one herd prints as the seller's contact, and the choice that decides it. */
export interface BevisContact {
  /** egen: the seller's own, by their choice; organisation: a legal person's, always; hushall: the household's, by
   * the main member's choice. */
  kalla: "egen" | "organisation" | "hushall";
  show: boolean | null;
  kontakt: { phone: string; email: string; address: string };
  /** The account the answer is asked of: the server takes it only from that account. */
  saljare: number;
}

/** The choices in Min profil: the seller's own, and the main member's for the household's family members. */
export interface BevisProfile {
  show: boolean | null;
  kontakt: BevisContact["kontakt"];
  saljare: number;
  roll: "huvudmedlem" | "familjemedlem" | "skotare" | null;
  organisation: boolean;
  /** The main member's yes for the family, held while they are the main member. */
  familj: boolean;
  har_familj: boolean;
}

// The cached genetics queries take the dataset's mode with the genebank: they
// are kept an hour, and demo and production rows must never share an entry.
export interface GeneticsArg {
  genebankId: number;
  mode: Mode;
}

/** The genebank's limits for the verdict in Provparning, in percent (#671). */
export interface InbreedingLimits {
  good_max: number;
  /** null: no upper limit. */
  check_max: number | null;
}

/** The mean F of the litters born in the last closed report year (#681). */
export interface LitterInbreeding {
  year: number;
  /** Percent, one decimal; null without a litter to count. */
  mean: number | null;
  litters: number;
  /** Litters that lack a parent, not in the mean. */
  uncounted: number;
}

export interface BreedingSuggestionsParams {
  genebankId: number;
  mode: Mode;
  maxPairs?: number;
  maxInbreeding?: number;
  maxPerMale?: number;
}

export interface FounderAtRisk {
  founder_id: string;
  n_carriers: number;
  avg_contribution: number;
  allele_retention: number | null;
  carrier_ids: string[];
  risk_level: "lost" | "critical" | "warning" | "monitor" | "ok";
  recoverable_carriers?: string[];
}

export interface TrendDataPoint {
  year: number;
  snapshot_date: string;
  population_size: number;
  active_count: number;
  mean_inbreeding: number;
  mean_kinship: number;
  effective_population_size: number | null; // realised Ne over the year's members, like the card
  ne_se: number | null; // its standard error
  ne_n: number | null; // rabbits behind it (more than one equivalent generation)
  founder_equivalents: number;
  data_quality: "high" | "medium" | "low";
}

// Prod vs. demo base queries. Relative paths "/api" and "/api-test" are fixed
// nginx locations. In base dev NEXT_PUBLIC_API_TEST_URL is unset, so demo falls
// back to /api (mirrors lib/api.ts's server-side base-dev fallback).
const prodBaseQuery = fetchBaseQuery({
  baseUrl: "/api",
  credentials: "include", // Include cookies for session management
  timeout: 10000, // 10 second timeout instead of default 60s
});

const demoBaseQuery = fetchBaseQuery({
  baseUrl: API_TEST_URL || "/api-test",
  credentials: "include",
  timeout: 10000,
});

// A query whose cache key carries the mode (the genetics queries) names its
// dataset, and the request follows it: key and backend always agree, whatever
// another browser tab did to the cookie since the page rendered. A write is
// refused after such a switch, as fetchApi() does with expectedMode.
type DatasetArgs = FetchArgs & { dataset?: Mode };

// Route each request to /api-test ONLY when mode=demo AND a client test URL is
// configured; base dev (no test URL) and prod both stay on /api. Keys off the
// same sb_mode signal as the server-side fetchApi() so both paths agree
// (Pitfall 1), unless the query names its dataset. This is the official RTK
// dynamic-baseQuery pattern.
export const modeAwareBaseQuery: BaseQueryFn<
  string | DatasetArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let mode = readModeCookieClient();
  if (typeof args === "object" && args.dataset !== undefined) {
    const { dataset, ...fetchArgs } = args;
    if ((args.method ?? "GET") !== "GET" && dataset !== mode)
      return {
        error: {
          status: 400,
          data: { detail: "Miljön har bytts. Ladda om sidan." },
        },
      };
    mode = dataset;
    args = fetchArgs;
  }
  const bq = mode === "demo" && API_TEST_URL ? demoBaseQuery : prodBaseQuery;
  return bq(args, api, extraOptions);
};

const baseQueryWithErrorHandling: BaseQueryFn<
  string | DatasetArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  const result = await modeAwareBaseQuery(args, api, extraOptions);

  if (result.error) {
    // Check if this is a logout request that returned HTML (which shouldn't happen anymore)
    const isLogoutRequest =
      typeof args === "object" && "url" in args && args.url === "/logout";

    if (isLogoutRequest && result.error.status === "PARSING_ERROR") {
      // Logout should now return JSON, not HTML
      console.error(
        "Logout API returned HTML instead of JSON - this shouldn't happen",
      );
      return result;
    }

    // Handle 401 errors globally — only show session expired modal if user
    // was previously authenticated (avoids modal on initial unauthenticated visit)
    if (result.error.status === 401) {
      const state = api.getState() as { auth: { isAuthenticated: boolean } };
      if (state.auth.isAuthenticated) {
        api.dispatch(sessionExpired());
      }
    }
  }

  return result;
};

export const apiSlice = createApi({
  reducerPath: "api",
  baseQuery: baseQueryWithErrorHandling,
  tagTypes: ["User", "Herd", "Genetics", "Individuals"],
  endpoints: (builder) => ({
    login: builder.mutation<User, { username: string; password: string }>({
      query: (credentials) => ({
        url: "/login",
        method: "POST",
        body: credentials,
      }),
      invalidatesTags: ["User"],
    }),
    googleLogin: builder.mutation<User, { credential: string }>({
      query: (googleCredential) => ({
        url: "/auth/google",
        method: "POST",
        body: googleCredential,
      }),
      invalidatesTags: ["User"],
    }),
    fetchUser: builder.query<User | null, void>({
      query: () => "/user",
      providesTags: ["User"],
      transformResponse: (response: any) => response,
      transformErrorResponse: (response: { status: string | number }) => {
        // If it's a 401, treat it as "no user" rather than an error
        if (response.status === 401 || response.status === "PARSING_ERROR") {
          return null;
        }
        return response;
      },
    }),
    logout: builder.mutation<{ status: string; message: string }, void>({
      query: () => ({
        url: "/logout",
        method: "GET",
      }),
      // Don't invalidate User tag - we handle logout state manually to avoid 401 redirect
      transformResponse: (response: any) => {
        // The backend returns an error object after logout, which is expected
        return response;
      },
    }),
    // Herd data endpoints - using existing API structure
    // The mode names the dataset, as for the genetics queries: the cache key and the backend always agree.
    fetchHerd: builder.query<any, { herd: string; mode: Mode }>({
      query: ({ herd, mode }) => ({ url: `/herd/${herd}`, dataset: mode }),
      providesTags: ["Herd"],
    }),
    // The seller's choice to print their contact on a sales certificate (null = not chosen) and what it prints.
    // Always production's, as the certificate is.
    fetchBevisContact: builder.query<BevisContact, string>({
      query: (herd) => ({
        url: `/v2/forsaljningsbevis/kontakt?besattning=${encodeURIComponent(herd)}`,
        dataset: "prod",
      }),
    }),
    fetchActiveUsers: builder.query<any, void>({
      query: () => "/active_users",
      providesTags: ["Herd"],
    }),
    // updateHerd mutation removed — replaced by Server Action (Story 2.10)
    // Individual detail endpoint [Next.js]
    fetchIndividual: builder.query<Individual, string>({
      query: (individualNumber) =>
        `/individual/${encodeURIComponent(individualNumber)}`,
      providesTags: ["Herd"],
    }),
    // [Next.js] Nested ancestor tree — generations=3 gives self + parents +
    // grandparents (app/blueprints/pedigree.py). Interactive per-selection
    // fetch for the Släktträd tab, sanctioned by ADR-0008.
    getIndividualPedigree: builder.query<PedigreeNode, string>({
      query: (individualNumber) =>
        `/individual/${encodeURIComponent(individualNumber)}/pedigree?generations=3`,
      providesTags: ["Herd"],
    }),
    // [Next.js] Provparning — live offspring-F calculation, a POST that only
    // reads (no cache tags). Interactive per-selection call, sanctioned by
    // ADR-0008; app/blueprints/testbreed_v2.py.
    // Refused after a switch of environment: the verdict follows the genebank's
    // own limits, and they can differ between the two (#671).
    testbreed: builder.mutation<
      TestbreedResponse,
      { mode: Mode; request: TestbreedRequest }
    >({
      query: ({ mode, request }) => ({
        url: "/v2/testbreed",
        method: "POST",
        body: request,
        dataset: mode,
      }),
    }),
    updateIndividual: builder.mutation<
      { status: string; message: string },
      UpdateIndividualPayload
    >({
      query: (individualData) => ({
        url: "/individual",
        method: "PATCH",
        body: individualData,
      }),
      invalidatesTags: ["Herd"],
    }),
    // Genetics endpoints [Next.js]
    // population-metrics and founder-statistics return raw dicts (no wrapper)
    // genetic-priorities and breeding-suggestions wrap with {status, data}
    // The dashboard's queries keep their data for an hour after the tab
    // unmounts; the tabs refetch on mount, so a revisit shows it at once.
    fetchPopulationMetrics: builder.query<PopulationMetrics, GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/${genebankId}/population-metrics/`,
        dataset: mode,
        timeout: 120000,
      }),
      keepUnusedDataFor: 3600,
      onQueryStarted: rememberAccessDenial,
      providesTags: ["Genetics"],
    }),
    fetchFounderStatistics: builder.query<FounderStatistics, GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/${genebankId}/founder-statistics/`,
        dataset: mode,
        timeout: 120000,
      }),
      keepUnusedDataFor: 3600,
      onQueryStarted: rememberAccessDenial,
      providesTags: ["Genetics"],
    }),
    fetchGeneticPriorities: builder.query<GeneticPriority[], GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/${genebankId}/genetic-priorities/`,
        dataset: mode,
        timeout: 120000,
      }),
      keepUnusedDataFor: 3600,
      onQueryStarted: rememberAccessDenial,
      transformResponse: (response: {
        status: string;
        data: GeneticPriority[];
      }) => response.data,
      providesTags: ["Genetics"],
    }),
    fetchFoundersAtRisk: builder.query<FounderAtRisk[], GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/${genebankId}/founders-at-risk/`,
        dataset: mode,
        timeout: 120000,
      }),
      keepUnusedDataFor: 3600,
      onQueryStarted: rememberAccessDenial,
      transformResponse: (response: {
        status: string;
        data: FounderAtRisk[];
      }) => response.data,
      providesTags: ["Genetics"],
    }),
    fetchGeneticsTrends: builder.query<TrendDataPoint[], GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/${genebankId}/genetics-trends/`,
        dataset: mode,
        timeout: 10000,
      }),
      keepUnusedDataFor: 3600,
      onQueryStarted: rememberAccessDenial,
      transformResponse: (response: {
        status: string;
        data: TrendDataPoint[];
      }) => response.data,
      providesTags: ["Genetics"],
    }),
    fetchBreedingSuggestions: builder.query<
      BreedingSuggestion[],
      BreedingSuggestionsParams
    >({
      query: ({
        genebankId,
        mode,
        maxPairs = 20,
        maxInbreeding = 0.0625,
        maxPerMale = 3,
      }) => ({
        url: `/${genebankId}/breeding-suggestions/?max_pairs=${maxPairs}&max_inbreeding=${maxInbreeding}&max_per_male=${maxPerMale}`,
        timeout: 120000,
        dataset: mode,
      }),
      onQueryStarted: rememberAccessDenial,
      transformResponse: (response: {
        status: string;
        data: BreedingSuggestion[];
      }) => response.data,
      providesTags: ["Genetics"],
    }),
    // The genebank's limits for the verdict in Provparning (#671). Never cached: the form is always opened with,
    // and sends back as `shown`, what the server holds now.
    fetchInbreedingLimits: builder.query<InbreedingLimits, GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/v2/genetics/${genebankId}/inbreeding-limits`,
        dataset: mode,
      }),
      keepUnusedDataFor: 0,
      onQueryStarted: rememberAccessDenial,
    }),
    fetchLitterInbreeding: builder.query<LitterInbreeding, GeneticsArg>({
      query: ({ genebankId, mode }) => ({
        url: `/v2/genetics/${genebankId}/litter-inbreeding`,
        dataset: mode,
        timeout: 120000,
      }),
      keepUnusedDataFor: 0, // the button puts the mean in the form: never one from before a correction
      onQueryStarted: rememberAccessDenial,
    }),
    setInbreedingLimits: builder.mutation<
      InbreedingLimits,
      GeneticsArg & { limits: InbreedingLimits; shown: InbreedingLimits }
    >({
      query: ({ genebankId, mode, limits, shown }) => ({
        url: `/v2/genetics/${genebankId}/inbreeding-limits`,
        method: "PUT",
        body: { ...limits, shown },
        dataset: mode,
      }),
    }),
    // [Next.js] Paginated individual list for Rabbit Explorer
    fetchIndividuals: builder.query<
      PaginatedIndividualsResponse,
      FetchIndividualsParams
    >({
      query: (params) => {
        const searchParams = new URLSearchParams();
        if (params.page) searchParams.set("page", String(params.page));
        if (params.per_page)
          searchParams.set("per_page", String(params.per_page));
        if (params.sort) searchParams.set("sort", params.sort);
        if (params.order) searchParams.set("order", params.order);
        if (params.genebank_id != null)
          searchParams.set("genebank_id", String(params.genebank_id));
        if (params.search) searchParams.set("search", params.search);
        if (params.status) searchParams.set("status", params.status);
        if (params.sex) searchParams.set("sex", params.sex);
        if (params.herd_id) searchParams.set("herd_id", params.herd_id);
        if (params.rex) searchParams.set("rex", "true");
        if (params.include_historical)
          searchParams.set("include_historical", "true");
        if (params.parents) searchParams.set("parents", "true");
        const qs = searchParams.toString();
        return `/individuals${qs ? `?${qs}` : ""}`;
      },
      providesTags: ["Individuals"],
    }),
    // Breeding read-only query (mutations moved to Server Actions — Story 2.10)
    fetchBreedingList: builder.query<any[], string>({
      query: (herdId) => `/breeding/${herdId}`,
      transformResponse: (res: { breedings: any[] }) => res.breedings,
      providesTags: ["Herd"],
    }),
  }),
});

export const {
  useLoginMutation,
  useGoogleLoginMutation,
  useFetchUserQuery,
  useLogoutMutation,
  useFetchActiveUsersQuery,
  useFetchHerdQuery,
  useFetchBevisContactQuery,
  useFetchIndividualQuery,
  useGetIndividualPedigreeQuery,
  useUpdateIndividualMutation,
  useTestbreedMutation,
  useFetchPopulationMetricsQuery,
  useFetchFounderStatisticsQuery,
  useFetchFoundersAtRiskQuery,
  useFetchGeneticsTrendsQuery,
  useFetchInbreedingLimitsQuery,
  useFetchLitterInbreedingQuery,
  useSetInbreedingLimitsMutation,
  useFetchGeneticPrioritiesQuery,
  useFetchBreedingSuggestionsQuery,
  useFetchIndividualsQuery,
} = apiSlice;
