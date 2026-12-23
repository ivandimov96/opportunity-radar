/**
 * The database schema (PostgreSQL). Every tenant table carries workspace_id, whose default is the workspace
 * of the current transaction: an insert outside a workspace fails instead of landing in somebody's data.
 * Instants are timestamptz in the database and ISO strings in code.
 *
 * What a table definition cannot say (roles, row-level security, same-workspace references) is in the
 * hand-reviewed migration drizzle/pg/0001_roles_and_rls.sql, written by scripts/migration/gen-pg-rls.py.
 * The SQLite schema this replaced is kept for reference in drizzle/legacy-sqlite/.
 */
import type { Assessment, IdeaData } from "@/lib/ideas/types";
import { sql } from "drizzle-orm";
import { boolean, customType, doublePrecision as real, index, integer, numeric, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";

/** An instant: timestamptz in the database, the ISO string the application has always used in code. */
const instant = customType<{ data: string; driverData: string | Date }>({
  dataType: () => "timestamp with time zone",
  fromDriver: (v) => (v instanceof Date ? v : new Date(v)).toISOString(),
  toDriver: (v) => v,
});
const now = () => sql`now()`;
/**
 * Money: US dollars as an exact decimal with six places (a millionth of a dollar, the unit the cost ledger
 * counts in), never a floating-point number. The currency is in the column's name: every amount in this
 * schema is USD, the currency the providers bill in.
 */
const usd = (name: string) => numeric(name, { precision: 14, scale: 6, mode: "number" });
/**
 * JSON, decoded once. The driver already turns jsonb into a value; the stock jsonb column would then decode a
 * stored string a second time, and "78701" came back as a number. Written as text so that an array is sent as
 * JSON and not as a PostgreSQL array.
 */
const jsonOnce = customType<{ data: unknown; driverData: unknown }>({ dataType: () => "jsonb", toDriver: (v) => JSON.stringify(v), fromDriver: (v) => v });
const json = <T>(name: string) => jsonOnce(name).$type<T>();
/** The workspace of the current transaction (set by withWorkspace); null outside one, which a NOT NULL column refuses. */
export const currentWorkspace = sql`nullif(current_setting('app.workspace_id', true), '')`;

// ---------------------------------------------------------------- searches
/**
 * Workspaces. Everything a person builds here (searches, businesses, emails,
 * the do-not-contact list, usage) belongs to one workspace, and a user works
 * in exactly one. The data that existed before accounts belongs to the first
 * workspace, whose id is fixed so that old rows and old code paths land in it
 * until each of them is given the workspace of the signed-in user.
 */
export const FIRST_WORKSPACE_ID = "ws-first";

/** What an offer says, without who is writing: the part of the seller that a search pins (src/lib/offer-versions.ts). */
export type OfferContent = {
  offer: string;
  result: string;
  sellsTo: string[];
  leavesOut: string[];
  sizes: string[];
  fitSigns: string;
  examples: string;
  proof: string;
  firstStep: string;
  offerId: string;
  offerName: string;
  kind: string;
  buildsSoftware: boolean;
  isDefault: boolean;
};

/**
 * An offer as it stood at one moment. A search names one, its businesses keep it, and research and emails
 * are done for it: an edit in Settings makes a new version for work started later and changes nothing under
 * way. A version is never changed; the same content is stored once (the digest).
 */
export const offerVersions = pgTable(
  "offer_versions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    /** Which of the workspace's offers ("main" or an id from settings.offers). */
    offerId: text("offer_id").notNull(),
    /** SHA-256 of the content in a fixed key order: the version's name. */
    digest: text("digest").notNull(),
    content: json<OfferContent>("content").notNull(),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("offer_versions_ws_offer_digest_idx").on(t.workspaceId, t.offerId, t.digest)],
);

/**
 * A bounded permission to spend: "one search, and research on at most five of what it finds". Written when a
 * person confirms the preview; every paid step of the idea-first flow takes a place in one before it is
 * queued and looks at it again before it spends. Cancelling it stops what has not started.
 */
export const runAuthorizations = pgTable(
  "run_authorizations",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    /** The person who confirmed it. */
    actorUserId: text("actor_user_id").notNull(),
    /** search_sample = a search and research on a few of its results; single = one business a person picked. */
    kind: text("kind").notNull(),
    searchId: text("search_id"),
    offerVersionId: text("offer_version_id"),
    /** How many businesses may be researched under it. */
    maxResearch: integer("max_research").notNull(),
    /** Places taken (queued or done). Never above maxResearch: the update that takes a place checks it. */
    reserved: integer("reserved").notNull().default(0),
    done: integer("done").notNull().default(0),
    /** The ceilings shown in the preview, per provider: { searchCredits, crawlCredits, aiUsd }. */
    ceilings: json<{ searchCredits: number; crawlCredits: number; aiUsd: number }>("ceilings").notNull(),
    /** active | cancelled | finished */
    status: text("status").notNull().default("active"),
    policyVersion: text("policy_version").notNull(),
    expiresAt: instant("expires_at").notNull(),
    cancelledAt: instant("cancelled_at"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("run_authorizations_ws_search_idx").on(t.workspaceId, t.searchId)],
);

/**
 * What happened, once each: "found", "researched", "idea selected", "draft checked". The key is the logical
 * event (run + business + offer + what), so a retry or a second click is the same row. No address, no
 * email text, no URL: counts and ids only.
 */
export const funnelEvents = pgTable(
  "funnel_events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    key: text("key").notNull(),
    event: text("event").notNull(),
    businessId: text("business_id"),
    offerVersionId: text("offer_version_id"),
    runId: text("run_id"),
    meta: json<Record<string, string | number | boolean | null>>("meta"),
    at: instant("at").notNull().default(now()),
  },
  (t) => [uniqueIndex("funnel_events_ws_key_idx").on(t.workspaceId, t.key), index("funnel_events_ws_event_idx").on(t.workspaceId, t.event, t.at)],
);

/** One criterion's answer in a check: what was asked, what the seller wants, what the page showed. */
export interface CheckAnswer {
  id: string;
  text: string;
  weight: "must" | "should";
  want: "yes" | "no";
  answer: "yes" | "no" | "unknown";
  /** The page's own words for a yes or no; null for unknown. */
  quote: string | null;
  /** The model answered, but its quote was not on the page: counted as unknown. */
  quoteMissing?: boolean;
}

/**
 * A business checked against a seller's criteria before any research (docs/proposals/search-investigation.md):
 * where it was found, what one page showed for each criterion, the outcome the fixed rules gave, and what a
 * person then said about it (`fits`, `isAlive`). It is not a business of the pipeline: nothing researches,
 * writes to or sends to a row of this table. One row per batch, seller profile, source and website.
 */
export const candidateChecks = pgTable(
  "candidate_checks",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    batch: text("batch").notNull(),
    profileKey: text("profile_key").notNull(),
    /** The seller the check was made for, in one sentence. */
    seller: text("seller").notNull(),
    /** maps | web */
    source: text("source").notNull(),
    foundBy: text("found_by").notNull(),
    position: integer("position").notNull(),
    name: text("name"),
    domain: text("domain").notNull(),
    url: text("url").notNull(),
    alive: boolean("alive").notNull(),
    aliveReason: text("alive_reason"),
    /** match | unknown | reject | dead */
    outcome: text("outcome").notNull(),
    why: text("why").notNull(),
    /** What the page says the business is, in one sentence. */
    what: text("what"),
    answers: json<CheckAnswer[]>("answers").notNull(),
    credits: integer("credits").notNull().default(0),
    costUsd: usd("cost_usd").notNull().default(0),
    /** A person's own reading: yes | no; null = not looked at yet. */
    fits: text("fits"),
    isAlive: text("is_alive"),
    labelledAt: instant("labelled_at"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("candidate_checks_ws_unit_idx").on(t.workspaceId, t.batch, t.profileKey, t.source, t.domain)],
);

export const searches = pgTable("searches", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default(currentWorkspace),
  name: text("name").notNull(),
  industry: text("industry").notNull(),
  categoryQuery: text("category_query"),
  country: text("country").notNull().default("US"),
  region: text("region"),
  city: text("city"),
  keywords: text("keywords"),
  maxResults: integer("max_results").notNull().default(50),
  requireWebsite: boolean("require_website").notNull().default(true),
  providers: json<string[]>("providers").notNull(),
  autoInvestigate: boolean("auto_investigate").notNull().default(true),
  /** Discovery filters and automation settings (see src/lib/search-input.ts). Null = defaults. */
  filters: json<SearchFilters>("filters"),
  /** The offer as it was when the search was started (offer_versions): what its businesses are researched and written to for. */
  offerVersionId: text("offer_version_id"),
  status: text("status").notNull().default("queued"), // queued|running|done|failed
  stats: json<SearchStats>("stats"),
  error: text("error"),
  createdAt: instant("created_at").notNull().default(now()),
  updatedAt: instant("updated_at").notNull().default(now()),
}, (t) => [index("searches_ws_created_idx").on(t.workspaceId, t.createdAt)]);

export type SearchStats = {
  providerResults: Record<string, { found: number; error?: string; durationMs?: number; cached?: "all" | "some" | "none"; release?: string }>;
  /** Everything the sources and the ranking step reported, in order (geocoded area, counts, drops, merges). */
  notes?: string[];
  durationMs?: number;
  /** Candidates collected from all sources before filters, and after filters/ranking. */
  candidates?: number;
  ranked?: number;
  created: number;
  merged: number;
  skippedNoWebsite: number;
  skippedNoPhone?: number;
  skippedChains?: number;
  /** Left out by the review-count or rating limit of the search. */
  skippedReviews?: number;
  skippedKnown?: number;
  /** Found again after the operator removed them: left out. */
  skippedRemoved?: number;
  skippedClosed?: number;
  queuedForInvestigation?: number;
  area?: string | null;
  /** Resolved search area for the map and the summary. */
  bbox?: { south: number; west: number; north: number; east: number } | null;
  /** Some selected sources failed while others answered. */
  partial?: boolean;
  /** How the area was served: all cells from the local cache, some, or none (fresh pulls). */
  cached?: "all" | "some" | "none";
  /** Source release versions used (Overture release tag, OSM snapshot date). */
  releases?: Record<string, string>;
  /** Candidates saved as businesses by this run (auto-save) or later by the operator. */
  saved?: number;
  /**
   * How the search went about reaching the number asked for (set when it was asked to fill it): how many it
   * wanted and got, the pages read against the most allowed, where it looked, and why it stopped.
   */
  fill?: { wanted: number; got: number; pagesRead: number; pageCeiling: number; places: string[]; stopped: "reached" | "exhausted" | "ceiling" | "budget" };
  /**
   * The fit check of the search, when it was asked for: how many websites were checked (against the most
   * allowed), and what came of them. `key` names the criteria: the checks are kept under it.
   */
  fit?: { key: string; checked: number; ceiling: number; fit: number; unclear: number; rejected: number; unreadable: number };
  total: number;
  attribution: string[];
};

export type SearchFilters = {
  /** Playbook segment keys (sub-types of the industry). Empty = all segments. */
  segments: string[];
  /** Whole geocoded city/region area, or a radius around its center. */
  areaMode: "area" | "radius";
  radiusKm: number;
  requirePhone: boolean;
  excludeChains: boolean;
  /** Skip businesses already known from earlier searches (they are still merged, just not listed as results). */
  skipKnown: boolean;
  /** Only auto-investigate candidates with at least this lead score. */
  minLeadScore: number;
  /** Auto-investigate at most this many (best leads first); null = all. */
  autoInvestigateLimit: number | null;
  /** City center picked from the typeahead (GeoNames); lets radius searches skip geocoding. */
  centerLat?: number | null;
  centerLon?: number | null;
  /** Free-text category for the generic industry (matched against the source taxonomies). */
  customCategory?: string | null;
  /** Save every listed candidate as a business automatically (otherwise the operator picks). */
  autoSave?: boolean;
  /** Started by the app itself from the targets in Settings, not by the operator. */
  auto?: boolean;
  /**
   * Count only businesses that fit: each one is checked against the criteria on its website before it counts
   * towards the number asked for (src/lib/discovery/screen.ts). `criteria` are the person's own lines.
   */
  fitCheck?: boolean;
  criteria?: { text: string; must: boolean }[];
  /**
   * How far the search reaches when it works towards its number: only the city, the city and the towns
   * around it (the default), or the whole region, largest cities first (the city of the search is then
   * where it starts). The number asked for is the total over all of it.
   */
  scope?: "city" | "nearby" | "region";
  /** Started together with other searches, one per city: they are shown as one (/searches/group/<id>). */
  groupId?: string;
  /** Keep only listings with at least this many reviews / this rating (0 or absent = no limit). A listing without the figure does not pass a limit. */
  minReviews?: number;
  minRating?: number;
  /** Which of the operator's offers the search is for (absent = the main offer), and what its research should look for. */
  offerId?: string | null;
  lookFor?: string | null;
};

// --------------------------------------------------------------- businesses
/**
 * status: the single investigation state.
 *   new | queued | investigating | profiled | failed | no_website
 * verdict (set when profiled) is the qualification outcome:
 *   qualified | needs_review | not_a_fit | insufficient_evidence | no_contact
 */
export const businesses = pgTable(
  "businesses",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    industry: text("industry").notNull(),
    category: text("category"),
    website: text("website"),
    websiteDomain: text("website_domain"),
    phone: text("phone"),
    email: text("email"),
    street: text("street"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    lat: real("lat"),
    lng: real("lng"),
    firstProvider: text("first_provider").notNull(),
    status: text("status").notNull().default("new"),
    statusMessage: text("status_message"),
    verdict: text("verdict"),
    summary: text("summary"),
    bestAttractiveness: integer("best_attractiveness"),
    bestConfidence: integer("best_confidence"),
    priority: integer("priority"),
    investigatedAt: instant("investigated_at"),
    /** Pre-investigation ranking (0-100): how worth researching this candidate looks from discovery data alone. */
    leadScore: integer("lead_score"),
    /** independent | chain | unknown — chains/franchises are deprioritized, never hidden. */
    kind: text("kind").notNull().default("unknown"),
    /** Where the website URL came from: provider key, found_search, found_guess, found_email, manual. */
    websiteSource: text("website_source"),
    /** Why this candidate ranked where it did at discovery (lead score reasons), for the "Found by" panel. */
    leadReasons: json<string[]>("lead_reasons"),
    /** open | closed | unknown, from the discovery source (Overture operating_status). */
    operatingStatus: text("operating_status"),
    /** Brand name when the source marks the place as part of a brand (chains). */
    brand: text("brand"),
    /** Why the verdict is what it is, in plain sentences for the operator. */
    verdictReasons: json<string[]>("verdict_reasons"),
    /** Where the email came from: site (published on their own website) | listing | manual. Never guessed. */
    emailSource: text("email_source"),
    emailSourceUrl: text("email_source_url"),
    /** Which of the operator's offers this business was found for (settings `offers`); null = the main offer of the profile. */
    offerId: text("offer_id"),
    /**
     * The exact version of that offer the business is being worked for (offer_versions): taken from the search that
     * found it, or at its first research. Editing the offer later does not change it; researching again does.
     */
    offerVersionId: text("offer_version_id"),
    /** What the operator asked the research to look for, from the search that found it; null = nothing in particular. */
    researchFocus: text("research_focus"),
    /** valid (syntax + mail servers answer) | invalid | unchecked. */
    emailStatus: text("email_status"),
    /** A contact person named on the site, only when verified with a quote. */
    contactName: text("contact_name"),
    /** Listing rating and review count (Google Maps): a verifiable signal of activity and size. */
    rating: real("rating"),
    reviewCount: integer("review_count"),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  // Every lookup is inside one workspace: the workspace leads each index. Lists by date; the three ways a
  // found business is matched to one already known (website, name and town, phone); the counts by status and verdict.
  (t) => [
    index("businesses_ws_created_idx").on(t.workspaceId, t.createdAt),
    index("businesses_ws_domain_idx").on(t.workspaceId, t.websiteDomain),
    index("businesses_ws_name_city_idx").on(t.workspaceId, t.nameNormalized, t.city),
    index("businesses_ws_phone_idx").on(t.workspaceId, t.phone),
    index("businesses_ws_status_idx").on(t.workspaceId, t.status),
    index("businesses_ws_verdict_idx").on(t.workspaceId, t.verdict),
  ],
);

export const businessSources = pgTable(
  "business_sources",
  {
    id: text("id").primaryKey(),
    /** The workspace of the business: a map listing may be saved once per workspace, by any number of workspaces. */
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    providerId: text("provider_id"),
    sourceUrl: text("source_url"),
    attribution: text("attribution"),
    searchId: text("search_id").references(() => searches.id, { onDelete: "set null" }),
    raw: json<Record<string, unknown>>("raw"),
    discoveredAt: instant("discovered_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("business_sources_ws_provider_pid").on(t.workspaceId, t.provider, t.providerId), index("business_sources_business_idx").on(t.businessId)],
);

export const searchResults = pgTable(
  "search_results",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    searchId: text("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    wasNew: boolean("was_new").notNull().default(true),
  },
  (t) => [uniqueIndex("search_results_pk").on(t.searchId, t.businessId), index("search_results_business_idx").on(t.businessId)],
);

// ------------------------------------------------------------ investigation
export const investigations = pgTable(
  "investigations",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("running"), // running|done|failed
    startedAt: instant("started_at").notNull().default(now()),
    finishedAt: instant("finished_at"),
    durationMs: integer("duration_ms"),
    error: text("error"),
    pagesFetched: integer("pages_fetched").notNull().default(0),
    pagesFailed: integer("pages_failed").notNull().default(0),
    factsVerified: integer("facts_verified").notNull().default(0),
    factsRejected: integer("facts_rejected").notNull().default(0),
    model: text("model"),
    /** The version of the offer this research was done for (offer_versions). */
    offerVersionId: text("offer_version_id"),
    costUsd: usd("cost_usd").notNull().default(0),
    /** Firecrawl credits spent (pages scraped, site maps, finder checks); 0 when stored pages were reused. */
    creditsUsed: integer("credits_used").notNull().default(0),
    workflows: json<{ name: string; factKeys: string[] }[]>("workflows"),
    verdict: text("verdict"),
    verdictReason: text("verdict_reason"),
    warnings: json<string[]>("warnings"),
    notes: json<string[]>("notes"),
    /** Version of the research prompt and output contract that produced this result. */
    promptVersion: text("prompt_version"),
    /** The idea-first flow: fit, evidence, contact route, verification, permission and the recommendation, each on its own. */
    assessment: json<Assessment>("assessment"),
    /** The bounded run that paid for this research (run_authorizations). Null = started the earlier way. */
    runId: text("run_id"),
  },
  (t) => [index("investigations_business_started_idx").on(t.businessId, t.startedAt)],
);

export const pages = pgTable(
  "pages",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    investigationId: text("investigation_id")
      .notNull()
      .references(() => investigations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    finalUrl: text("final_url"),
    kind: text("kind").notNull().default("other"),
    statusCode: integer("status_code"),
    title: text("title"),
    text: text("text"),
    /** Firecrawl's main-content markdown (headings, lists and tables kept): what the model and the UI read. */
    markdown: text("markdown"),
    /** The page as delivered, kept so detectors can run again without a new crawl. */
    html: text("html"),
    contentHash: text("content_hash"),
    /**
     * SHA-256 of `text` as stored: the name of this version of the page. A page row is written once and never
     * changed (the database refuses an update), so a quote's position in it stays true (src/lib/research/evidence.ts).
     */
    textDigest: text("text_digest"),
    /** How `text` was extracted from the HTML; positions are comparable only within one version. */
    extractionVersion: text("extraction_version"),
    /** The language the page declares (the lang attribute), as written; null when it declares none. */
    language: text("language"),
    /** Firecrawl credits this page cost (0 when reused from storage). */
    credits: integer("credits").notNull().default(0),
    bytes: integer("bytes"),
    error: text("error"),
    /** firecrawl (fetched through Firecrawl) | stored (reused from an earlier investigation); older rows: static | browser. */
    renderer: text("renderer").notNull().default("static"),
    fetchedAt: instant("fetched_at").notNull().default(now()),
  },
  (t) => [index("pages_business_idx").on(t.businessId), index("pages_investigation_idx").on(t.investigationId)],
);

/**
 * The exact words a fact or an observation rests on, and where they are: a slice of one page version.
 * `text.slice(startOffset, endOffset) === quote` for that page's stored text (UTF-16 code units, end exclusive).
 * Written once; removed only together with its page.
 */
export const evidence = pgTable(
  "evidence",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    pageId: text("page_id")
      .notNull()
      .references(() => pages.id, { onDelete: "cascade" }),
    quote: text("quote").notNull(),
    startOffset: integer("start_offset").notNull(),
    endOffset: integer("end_offset").notNull(),
    /** The digest of the page's text when the quote was taken: a later difference means the evidence no longer holds. */
    textDigest: text("text_digest").notNull(),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("evidence_business_idx").on(t.businessId), index("evidence_page_idx").on(t.pageId)],
);

/** One row per profile field per business (latest investigation wins). */
export const facts = pgTable(
  "facts",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    investigationId: text("investigation_id").references(() => investigations.id, { onDelete: "set null" }),
    key: text("key").notNull(),
    status: text("status").notNull(), // verified | not_found | unknown
    value: text("value"),
    evidenceQuote: text("evidence_quote"),
    sourceUrl: text("source_url"),
    /** The exact words this fact rests on and where they are (evidence); null for a fact with no quote (a detected tool, "not found"). */
    evidenceId: text("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
    method: text("method").notNull(), // detected | ai | manual
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("facts_business_key").on(t.businessId, t.key)],
);

/**
 * Free-form things the pages show that the fixed profile fields cannot hold: an
 * offering, a described process, an online capability, or a limitation the page
 * itself states. Each one carries a verbatim quote and its page (checked in code).
 */
export const observations = pgTable(
  "observations",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    investigationId: text("investigation_id").references(() => investigations.id, { onDelete: "set null" }),
    /** Short reference opportunities cite ("o1", "o2", ...), unique per business. */
    ref: text("ref").notNull(),
    kind: text("kind").notNull(), // offering | process | capability | limitation
    statement: text("statement").notNull(),
    evidenceQuote: text("evidence_quote").notNull(),
    sourceUrl: text("source_url").notNull(),
    evidenceId: text("evidence_id").references(() => evidence.id, { onDelete: "set null" }),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("observations_business_ref").on(t.businessId, t.ref)],
);

export const opportunities = pgTable(
  "opportunities",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    investigationId: text("investigation_id")
      .notNull()
      .references(() => investigations.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    category: text("category").notNull(),
    title: text("title").notNull(),
    problemHypothesis: text("problem_hypothesis").notNull(),
    proposedSolution: text("proposed_solution").notNull(),
    whyNotExistingTool: text("why_not_existing_tool"),
    expectedValue: text("expected_value"),
    supportingFactKeys: json<string[]>("supporting_fact_keys").notNull(),
    assumptions: json<string[]>("assumptions").notNull(),
    validationQuestions: json<string[]>("validation_questions").notNull(),
    implementationEffort: text("implementation_effort").notNull(),
    reusability: text("reusability").notNull(),
    risks: json<string[]>("risks").notNull(),
    salesAngle: text("sales_angle"),
    aiRatings: json<{ value: number; feasibility: number; evidenceStrength: number; buyingReadiness?: number }>("ai_ratings"),
    attractivenessScore: integer("attractiveness_score").notNull(),
    confidenceScore: integer("confidence_score").notNull(),
    scoreBreakdown: json<ScoreBreakdown>("score_breakdown").notNull(),
    rank: integer("rank").notNull().default(1),
    /** rules = deterministic pattern from verified facts/gaps; ai = model hypothesis (fact-cited). */
    source: text("source").notNull().default("ai"),
    /** primary = the one consolidated opportunity outreach is built on; secondary = independent idea kept internally. */
    role: text("role").notNull().default("secondary"),
    /** Parts of the consolidated solution, each with the fact keys / observation refs that motivate it. */
    components: json<{ name: string; description: string; evidence: string[] }[]>("components"),
    /** Why this solution fits this specific business. */
    whyRelevant: text("why_relevant"),
    /** existing | new_for_customers | internal (see SOLUTION_SCOPES); null on ideas from before this was recorded. */
    scope: text("scope"),
    promptVersion: text("prompt_version"),
    /** The idea-first flow (src/lib/ideas): the version of the offer this idea is for. Null on earlier rows. */
    offerVersionId: text("offer_version_id"),
    /** What the business says, the example of the work, what is unknown, the rubric: see IdeaData. Null on earlier rows. */
    idea: json<IdeaData>("idea"),
    /** What the seller did with it: pending | selected | passed | watch. Null = from before this flow: never read as a decision. */
    reviewStatus: text("review_status"),
    /** Why it was passed on (a PASS_REASONS key) or a short note. */
    reviewReason: text("review_reason"),
    reviewedAt: instant("reviewed_at"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("opportunities_business_idx").on(t.businessId), index("opportunities_category_idx").on(t.category)],
);

export type ScoreBreakdown = {
  attractiveness: { factor: string; weight: number; score: number; explanation: string }[];
  confidence: { factor: string; weight: number; score: number; explanation: string }[];
  notes: string[];
};

// ----------------------------------------------------------------- outreach
/** A batch of outreach emails reviewed and sent together. One is open at a time; sending closes it. */
export const campaigns = pgTable("campaigns", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default(currentWorkspace),
  name: text("name").notNull(),
  status: text("status").notNull().default("open"), // open | sending | sent
  createdAt: instant("created_at").notNull().default(now()),
  sentAt: instant("sent_at"),
}, (t) => [index("campaigns_ws_created_idx").on(t.workspaceId, t.createdAt)]);

export type DraftIssue = { severity: "block" | "warn"; code: string; message: string };
/** Result of the quality checks on one email: fixed checks in code plus the independent claim check. */
export type DraftValidation = {
  passed: boolean;
  issues: DraftIssue[];
  /** Every statement about the recipient the checker found, and whether the evidence supports it. */
  statements?: { text: string; verdict: "supported" | "hypothesis" | "unsupported" | "overstated"; evidence: string[] }[];
  checkedBy?: string | null;
  checkedAt: string;
  /** What produced this result: the writer's and the checker's instructions, the answer shapes and the fixed checks, by version. */
  versions?: { prompt: string; checkPrompt: string; schema: string; validator: string };
  /** How long the independent check took, in milliseconds; absent when it did not run. */
  checkMs?: number;
  /** Why the independent check gave no verdict, when it did not: the email is then held for a person. */
  checkFailure?: "unavailable" | "refused" | "budget" | "malformed" | null;
  /** The operator approved the email although a check failed. */
  overridden?: boolean;
};

/**
 * One outbound email per business and step (0 = first email, 1 = follow-up).
 * status: needs_review | ready | approved | excluded | queued | sending | sent | failed | bounced | archived
 */
export const outreachDrafts = pgTable(
  "outreach_drafts",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    opportunityId: text("opportunity_id").references(() => opportunities.id, { onDelete: "set null" }),
    style: text("style").notNull(),
    channel: text("channel").notNull().default("email"),
    toEmail: text("to_email"),
    subject: text("subject"),
    body: text("body").notNull(),
    /**
     * Every statement about the recipient, with where it sits in the body (start inclusive, end exclusive, in
     * UTF-16 code units of the body as stored) and the evidence it rests on.
     */
    claims: json<{ text: string; factKeys: string[]; start?: number; end?: number; evidenceIds?: string[] }[]>("claims").notNull(),
    warnings: json<string[]>("warnings").notNull(),
    status: text("status").notNull().default("draft"),
    editedByUser: boolean("edited_by_user").notNull().default(false),
    model: text("model"),
    campaignId: text("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    /** Which email of the conversation this is: see src/lib/outreach/steps.ts (0 first, 1 follow-up, 2 last note, 3 check-back, 9 answer to a reply). */
    step: integer("step").notNull().default(0),
    /** Who approved it for sending: "operator" or "autopilot". Null = not approved yet, or approved before this was recorded (the operator). */
    approvedBy: text("approved_by"),
    /**
     * What exactly was approved: a digest of the recipient, the subject, the text, the step, the offer version and
     * the evidence (src/lib/outreach/decision.ts). At the moment of sending it is computed again: an email that is
     * no longer the one that was approved does not go out.
     */
    approvedDigest: text("approved_digest"),
    /**
     * What is known about the email on its way: pending | held | dispatching | accepted | rejected | bounced |
     * canceled | unknown. "accepted" means the mail server took it, not that it arrived. "unknown" means an
     * attempt ended without an answer: it is looked up in the Sent folder and never sent again on a guess.
     */
    delivery: text("delivery"),
    /** The reply this email answers (step 9 only). No foreign key: the tables refer to each other. */
    inboundId: text("inbound_id"),
    validation: json<DraftValidation>("validation"),
    costUsd: usd("cost_usd").notNull().default(0),
    promptVersion: text("prompt_version"),
    /** The version of the offer this email was written for (offer_versions). */
    offerVersionId: text("offer_version_id"),
    /** RFC Message-ID assigned before the first send attempt: the anchor for "never send twice" and for matching replies. */
    messageId: text("message_id"),
    /** Message-ID of the email this one continues (a follow-up threads under the first email). */
    inReplyTo: text("in_reply_to"),
    scheduledAt: instant("scheduled_at"),
    sentAt: instant("sent_at"),
    attempts: integer("attempts").notNull().default(0),
    /** The address this email went out from (set at the first attempt), so the conversation stays in one mailbox. */
    sentFrom: text("sent_from"),
    lastError: text("last_error"),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [
    index("outreach_business_idx").on(t.businessId),
    // What is due to go out, and what waits for review: by status, soonest first.
    index("outreach_ws_status_scheduled_idx").on(t.workspaceId, t.status, t.scheduledAt),
    index("outreach_campaign_idx").on(t.campaignId),
    // "Was this address written to already?" and "how many went out today?"
    index("outreach_ws_to_email_idx").on(t.workspaceId, t.toEmail),
    index("outreach_ws_sent_idx").on(t.workspaceId, t.sentAt),
    // One logical send per business and step: two emails of the same step can never both be on their way or
    // out, whatever queued them (an answer to a reply is one per reply, see the index below).
    uniqueIndex("outreach_one_send_per_step_idx").on(t.workspaceId, t.businessId, t.step).where(sql`status in ('queued', 'sending', 'sent') and step <> 9`),
    uniqueIndex("outreach_one_answer_per_reply_idx").on(t.workspaceId, t.inboundId).where(sql`status in ('queued', 'sending', 'sent') and step = 9 and inbound_id is not null`),
    uniqueIndex("outreach_ws_message_id_idx").on(t.workspaceId, t.messageId),
  ],
);

/** Append-only log of everything that happens to an outbound email: queued, attempt, sent, failed, bounced, reconciled, cancelled. */
export const emailEvents = pgTable(
  "email_events",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    draftId: text("draft_id")
      .notNull()
      .references(() => outreachDrafts.id, { onDelete: "cascade" }),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    detail: json<Record<string, unknown>>("detail"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("email_events_draft_idx").on(t.draftId)],
);

/**
 * Messages received in reply to outreach (and bounces). Only messages matched
 * to an email this app sent are stored; the rest of the mailbox is never kept.
 * The original text is preserved; the classification can be corrected.
 */
export const inboundEmails = pgTable(
  "inbound_emails",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    draftId: text("draft_id").references(() => outreachDrafts.id, { onDelete: "set null" }),
    messageId: text("message_id").notNull(),
    inReplyTo: text("in_reply_to"),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    subject: text("subject"),
    bodyText: text("body_text").notNull(),
    receivedAt: instant("received_at").notNull(),
    kind: text("kind").notNull().default("reply"), // reply | auto_reply | bounce
    /** thread = reply headers point at our email; address = same sender address only (probable). */
    matchedBy: text("matched_by").notNull().default("thread"),
    /** interested | wants_meeting | wants_info | not_now | declined | unsubscribe | wrong_person | other */
    classification: text("classification"),
    classificationConfidence: real("classification_confidence"),
    classificationSummary: text("classification_summary"),
    classifiedBy: text("classified_by"), // model name | rules | operator
    suggestedReply: text("suggested_reply"),
    handledAt: instant("handled_at"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("inbound_ws_message_id_idx").on(t.workspaceId, t.messageId), index("inbound_business_idx").on(t.businessId), index("inbound_draft_idx").on(t.draftId), index("inbound_ws_received_idx").on(t.workspaceId, t.receivedAt)],
);

/** Addresses and domains that must never be emailed: opt-outs, hard bounces, manual entries. Checked before every send. */
/**
 * Businesses the operator removed for good. The business row and its research
 * are gone; this is what is remembered so a later search or import leaves the
 * same business out (matched by listing id, website, phone, or name and city).
 */
export const removedBusinesses = pgTable(
  "removed_businesses",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    city: text("city"),
    websiteDomain: text("website_domain"),
    phone: text("phone"),
    /** "provider:providerId" of every listing the business was found through. */
    sourceIds: json<string[]>("source_ids"),
    /** The research outcome at the time it was removed, for the record. */
    verdict: text("verdict"),
    note: text("note"),
    removedAt: instant("removed_at").notNull().default(now()),
  },
  (t) => [index("removed_ws_domain_idx").on(t.workspaceId, t.websiteDomain), index("removed_ws_name_idx").on(t.workspaceId, t.nameNormalized)],
);

export const suppressions = pgTable(
  "suppressions",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    /** Lower-case email address, or a bare domain. Unique within its workspace: each keeps its own list. */
    value: text("value").notNull(),
    kind: text("kind").notNull().default("email"), // email | domain
    reason: text("reason").notNull(), // unsubscribed | bounced | declined | manual
    note: text("note"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("suppressions_ws_value_idx").on(t.workspaceId, t.value)],
);

/** Operator settings (sender identity, limits, automation). Secrets stay in the environment, never here. */
/** Settings and small pieces of state, one set per workspace: who the emails come from is each customer's own. */
export const settings = pgTable(
  "settings",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    key: text("key").notNull(),
    value: json<unknown>("value"),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
);

/**
 * The mailboxes of a workspace: connected, removed and chosen in Settings. New emails go out from the
 * one marked as default; a follow-up or an answer goes out from the address the conversation started from.
 * The password is an app password, stored encrypted (src/lib/secret-box.ts) and never sent to the browser.
 */
export const mailboxes = pgTable(
  "mailboxes",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** A key of MAIL_PRESETS, or "custom". */
    provider: text("provider").notNull(),
    address: text("address").notNull(),
    user: text("user").notNull(),
    passwordEnc: text("password_enc").notNull(),
    /**
     * While one process renews a sign-in token for this mailbox, nobody else does (a lease, not a lock: no
     * transaction is held open while Microsoft is asked). Past this moment the lease is free again.
     */
    tokenLeaseUntil: instant("token_lease_until"),
    smtpHost: text("smtp_host").notNull(),
    smtpPort: integer("smtp_port").notNull(),
    imapHost: text("imap_host").notNull(),
    imapPort: integer("imap_port").notNull(),
    /** The one new emails are sent from. At most one per workspace. */
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("mailboxes_workspace_address_idx").on(t.workspaceId, t.address)],
);

// ----------------------------------------------------------------- pipeline
export const prospects = pgTable("prospects", {
  workspaceId: text("workspace_id").notNull().default(currentWorkspace),
  businessId: text("business_id")
    .primaryKey()
    .references(() => businesses.id, { onDelete: "cascade" }),
  /** Legacy column default; the code always sets the stage explicitly (see src/lib/pipeline/stages.ts). */
  stage: text("stage").notNull().default("lead"),
  priority: text("priority").notNull().default("normal"),
  nextAction: text("next_action"),
  nextActionAt: instant("next_action_at"),
  /** Manual order inside a pipeline column (lower first); null = not ordered yet, falls back to priority. */
  position: integer("position"),
  /**
   * Which rule planned the next action ("review:<email id>", "wait:0", …; see src/lib/pipeline/follow-up.ts).
   * Null = the operator planned it themselves, and the app never replaces it.
   */
  nextActionKey: text("next_action_key"),
  /** The last planned action the operator ticked off, so the same one is not planned again. */
  nextActionDone: text("next_action_done"),
  /** Nothing is written to this business on its own before this moment (an out-of-office reply sets it). */
  holdUntil: instant("hold_until"),
  /** They said "not now": a check-back email is written when this moment comes. */
  recontactAt: instant("recontact_at"),
  updatedAt: instant("updated_at").notNull().default(now()),
}, (t) => [index("prospects_ws_stage_position_idx").on(t.workspaceId, t.stage, t.position), index("prospects_ws_next_action_idx").on(t.workspaceId, t.nextActionAt)]);

export const activities = pgTable(
  "activities",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    content: text("content").notNull(),
    metadata: json<Record<string, unknown>>("metadata"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("activities_business_created_idx").on(t.businessId, t.createdAt)],
);

export const validationSignals = pgTable(
  "validation_signals",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    businessId: text("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    opportunityCategory: text("opportunity_category").notNull(),
    signalType: text("signal_type").notNull(),
    notes: text("notes"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("validation_category_idx").on(t.opportunityCategory)],
);

// --------------------------------------------------------------------- jobs
export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    type: text("type").notNull(),
    payload: json<Record<string, unknown>>("payload").notNull(),
    idempotencyKey: text("idempotency_key"),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    error: text("error"),
    progress: json<{ message?: string; done?: number; total?: number }>("progress"),
    scheduledAt: instant("scheduled_at").notNull().default(now()),
    startedAt: instant("started_at"),
    finishedAt: instant("finished_at"),
    lockedBy: text("locked_by"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  // Due work is claimed across workspaces by status and time; a workspace lists its own jobs newest first.
  (t) => [uniqueIndex("jobs_ws_idempotency_idx").on(t.workspaceId, t.idempotencyKey), index("jobs_status_idx").on(t.status, t.scheduledAt), index("jobs_ws_created_idx").on(t.workspaceId, t.createdAt)],
);

export const aiUsage = pgTable("ai_usage", {
  id: text("id").primaryKey(),
  workspaceId: text("workspace_id").notNull().default(currentWorkspace),
  stage: text("stage").notNull(),
  model: text("model").notNull(),
  businessId: text("business_id"),
  inputTokens: integer("input_tokens").notNull(),
  outputTokens: integer("output_tokens").notNull(),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  estimatedCostUsd: usd("estimated_cost_usd").notNull(),
  createdAt: instant("created_at").notNull().default(now()),
}, (t) => [index("ai_usage_ws_created_idx").on(t.workspaceId, t.createdAt)]);

/** Cached discovery pulls from bulk open data (Overture): one row per release × area × category set, 30-day TTL. */
/**
 * Every place ever fetched from a discovery source, one row per source record,
 * keyed by grid cell so searches answer locally once an area is cached.
 * Raw provider data is kept verbatim (provenance); normalized columns serve
 * search and deduplication.
 */
export const sourcePlaces = pgTable(
  "source_places",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    providerId: text("provider_id").notNull(),
    /** Source release or snapshot the row came from (Overture release tag; OSM fetch date). */
    release: text("release").notNull(),
    cell: text("cell").notNull(),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    /** Primary category as the source names it. */
    category: text("category"),
    /** Overture taxonomy path "root|…|primary" (pipe-delimited for LIKE matching); OSM: "key=value". */
    categoryPath: text("category_path"),
    website: text("website"),
    websiteDomain: text("website_domain"),
    phone: text("phone"),
    email: text("email"),
    street: text("street"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    lat: real("lat").notNull(),
    lon: real("lon").notNull(),
    operatingStatus: text("operating_status"),
    brand: text("brand"),
    confidence: real("confidence"),
    sourceUrl: text("source_url"),
    raw: json<Record<string, unknown>>("raw"),
    fetchedAt: instant("fetched_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("source_places_provider_pid").on(t.provider, t.providerId), index("source_places_cell_idx").on(t.provider, t.cell), index("source_places_latlon_idx").on(t.lat, t.lon), index("source_places_domain_idx").on(t.websiteDomain), index("source_places_name_idx").on(t.nameNormalized)],
);

/** Which (provider, industry, cell) combinations are cached, from which release, when, and how many rows. */
export const sourceCells = pgTable(
  "source_cells",
  {
    id: text("id").primaryKey(),
    provider: text("provider").notNull(),
    /** Industry key the cell was fetched for (its full category set), or "custom:<token>". */
    scope: text("scope").notNull(),
    cell: text("cell").notNull(),
    release: text("release").notNull(),
    rowCount: integer("row_count").notNull().default(0),
    durationMs: integer("duration_ms"),
    fetchedAt: instant("fetched_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("source_cells_key").on(t.provider, t.scope, t.cell)],
);

/**
 * What a search found, after normalization and cross-source deduplication,
 * before anything is saved as a business. Keeps every contributing source,
 * the match reason and confidence, and the saved business when one exists.
 */
export const searchCandidates = pgTable(
  "search_candidates",
  {
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    id: text("id").primaryKey(),
    searchId: text("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    rank: integer("rank").notNull(),
    name: text("name").notNull(),
    nameNormalized: text("name_normalized").notNull(),
    category: text("category"),
    /** Which mapping matched (e.g. "category tire_shop", "tags [shop=car_repair]"), per source. */
    matchedBy: json<string[]>("matched_by"),
    website: text("website"),
    websiteDomain: text("website_domain"),
    phone: text("phone"),
    email: text("email"),
    street: text("street"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country"),
    lat: real("lat"),
    lon: real("lon"),
    operatingStatus: text("operating_status"),
    brand: text("brand"),
    kind: text("kind").notNull().default("independent"),
    leadScore: integer("lead_score").notNull().default(0),
    leadReasons: json<string[]>("lead_reasons"),
    /** 0–100: how many of name, address, phone, website, email, coordinates are present. */
    completeness: integer("completeness").notNull().default(0),
    /** Contributing source records. */
    sources: json<{ provider: string; providerId: string; sourceUrl: string | null; attribution: string; fetchedAt: string | null; matchedBy: string | null }[]>("sources").notNull(),
    /** How the sources were merged: provider_id | domain | phone | name_proximity, with confidence 0–1. */
    mergeRule: text("merge_rule"),
    mergeConfidence: real("merge_confidence"),
    /** A similar record that stayed separate (uncertain match), for review. */
    possibleDuplicateOf: text("possible_duplicate_of"),
    /** Saved business, when this candidate was saved or matched one already in the database. */
    businessId: text("business_id").references(() => businesses.id, { onDelete: "set null" }),
    /** How the saved business was matched: new | provider_id | domain | phone | name_city. */
    savedVia: text("saved_via"),
    /** Why the candidate was set aside by the search filters (closed, chain, no phone…); null = listed. */
    skippedReason: text("skipped_reason"),
    createdAt: instant("created_at").notNull().default(now()),
  },
  (t) => [index("search_candidates_search_idx").on(t.searchId, t.rank), index("search_candidates_business_idx").on(t.businessId)],
);

export const placeCache = pgTable("place_cache", {
  key: text("key").primaryKey(),
  release: text("release").notNull(),
  rows: json<Record<string, unknown>[]>("rows").notNull(),
  rowCount: integer("row_count").notNull().default(0),
  durationMs: integer("duration_ms"),
  createdAt: instant("created_at").notNull().default(now()),
});

/** Cached responses of metered providers (Serper pages), keyed by the exact request. */
export const providerCache = pgTable("provider_cache", {
  key: text("key").primaryKey(),
  provider: text("provider").notNull(),
  value: json<Record<string, unknown>>("value").notNull(),
  fetchedAt: instant("fetched_at").notNull().default(now()),
});

/** Metered calls per provider and UTC month (budget guard). */
export const providerUsage = pgTable(
  "provider_usage",
  {
    provider: text("provider").notNull(),
    period: text("period").notNull(),
    used: integer("used").notNull().default(0),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [primaryKey({ columns: [t.provider, t.period] })],
);

export const geocodeCache = pgTable("geocode_cache", {
  key: text("key").primaryKey(),
  value: json<Record<string, unknown>>("value").notNull(),
  createdAt: instant("created_at").notNull().default(now()),
});

/**
 * People who can sign in. The owner works in the workspace; a member has an
 * account but no workspace yet (each user gets their own in a later stage).
 * The password is stored only as a salted scrypt hash.
 */
export const users = pgTable(
  "users",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    email: text("email").notNull(),
    name: text("name").notNull().default(""),
    role: text("role").notNull().default("member"),
    createdAt: instant("created_at").notNull().default(now()),
    /** Whether the person showed the address is theirs (Better Auth's own field; decision D79). */
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    updatedAt: instant("updated_at").notNull().default(now()),
    lastLoginAt: instant("last_login_at"),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email), index("users_workspace_idx").on(t.workspaceId)],
);

/** One workspace per customer: the owner of a set of businesses, emails and settings. */
export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull().default(""),
  /** What the workspace may use each month (a key of PLANS in src/lib/usage/plans.ts). */
  plan: text("plan").notNull().default("trial"),
  /**
   * The payment provider's own id for this workspace as a customer, once it has one. A billing event is
   * applied only to the workspace that holds the customer it names (src/lib/billing).
   */
  billingCustomerId: text("billing_customer_id").unique(),
  /** When the event that last set the plan was made at the provider: an older event arriving later changes nothing. */
  planEventAt: instant("plan_event_at"),
  createdAt: instant("created_at").notNull(),
});

/**
 * Every event a payment provider has sent, by the provider's own id for it: the same event arriving twice
 * is applied once. Product-level bookkeeping: read and written in the system scope only.
 */
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  type: text("type").notNull(),
  workspaceId: text("workspace_id"),
  /** When the provider made the event. */
  createdAt: instant("created_at").notNull(),
  receivedAt: instant("received_at").notNull().default(now()),
  /** applied | ignored_older | ignored_unknown_customer | ignored_type | ignored_plan */
  outcome: text("outcome").notNull(),
});

/**
 * What each workspace used, per calendar month (UTC, "YYYY-MM") and per metric: searches run, businesses
 * researched, emails written, search credits spent. One row per workspace, month and metric, counted up in a
 * single statement. Plan limits are checked against it; the owner reads it to see what each customer costs.
 */
export const workspaceUsage = pgTable(
  "workspace_usage",
  {
    workspaceId: text("workspace_id").notNull(),
    period: text("period").notNull(),
    metric: text("metric").notNull(),
    used: integer("used").notNull().default(0),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.period, t.metric] })],
);

/**
 * A running worker says so here every few seconds. It belongs to no workspace: the web application reads it
 * to tell whether background work is being done at all (the System page), and nothing else.
 */
export const workerHeartbeats = pgTable("worker_heartbeats", {
  id: text("id").primaryKey(),
  startedAt: instant("started_at").notNull(),
  seenAt: instant("seen_at").notNull(),
});

/**
 * The cost ledger (decision D78): one row per paid step, written BEFORE the step. It reserves the most the
 * step can cost against the budget, and is settled with what it did cost. Amounts are whole numbers:
 * millionths of a US dollar for AI calls ("usd_micros"), credits for search and website reading.
 *
 * status: reserved (the step is under way) | settled (its real cost is known) | released (it was refused
 * before anything was charged) | unresolved (it may or may not have been charged: nobody knows, so the
 * reserved amount stays counted until a person decides).
 */
export const spendLedger = pgTable(
  "spend_ledger",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull().default(currentWorkspace),
    /** The identity of the request: a second reservation under the same key is the first one. */
    requestKey: text("request_key").notNull(),
    kind: text("kind").notNull(), // ai | search | crawl
    unit: text("unit").notNull(), // usd_micros | credits
    /** The month (YYYY-MM, UTC) a renewing budget is counted over; null for an allowance that does not renew. */
    period: text("period"),
    provider: text("provider").notNull(),
    model: text("model"),
    /** Which price list the amounts were worked out from. */
    pricingVersion: text("pricing_version").notNull(),
    /** What the step was for: a business, a search, a job. */
    runId: text("run_id"),
    reserved: integer("reserved").notNull(),
    settled: integer("settled"),
    status: text("status").notNull().default("reserved"),
    note: text("note"),
    createdAt: instant("created_at").notNull().default(now()),
    settledAt: instant("settled_at"),
  },
  (t) => [uniqueIndex("spend_ledger_ws_request_idx").on(t.workspaceId, t.requestKey), index("spend_ledger_budget_idx").on(t.kind, t.period, t.status)],
);

// ---------------------------------------------------------------- sign-in (Better Auth, decision D79)
// Accounts, sessions and what proves an address belong to no workspace: they are read to find out which
// workspace a request acts for. Better Auth reads and writes these tables through its own view of them
// (src/lib/auth/tables.ts), with real dates where the rest of the application uses ISO strings.

/**
 * Counters for rate limits, shared by every process (src/lib/rate-limit.ts). Belongs to no workspace: a
 * key is a keyed hash of what is limited (an address, an account, a path), never the thing itself.
 */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: instant("window_start").notNull().default(now()),
  count: integer("count").notNull().default(0),
});

/** One row per signed-in browser. The cookie carries the token, signed; deleting the row signs that browser out. */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: instant("expires_at").notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("auth_sessions_token_idx").on(t.token), index("auth_sessions_user_idx").on(t.userId)],
);

/**
 * How an account can sign in: a password of its own (provider "credential", the password hashed), or an
 * identity at Google or Microsoft, named by that provider's own id for the person (never by an email address).
 */
export const authAccounts = pgTable(
  "auth_accounts",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerId: text("provider_id").notNull(),
    accountId: text("account_id").notNull(),
    password: text("password"),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: instant("access_token_expires_at"),
    refreshTokenExpiresAt: instant("refresh_token_expires_at"),
    scope: text("scope"),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("auth_accounts_identity_idx").on(t.providerId, t.accountId), index("auth_accounts_user_idx").on(t.userId)],
);

/** Short-lived proofs: the link that confirms an address, the link that sets a new password, the state of a sign-in under way. */
export const authVerifications = pgTable(
  "auth_verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull().default(now()),
    updatedAt: instant("updated_at").notNull().default(now()),
  },
  (t) => [index("auth_verifications_identifier_idx").on(t.identifier)],
);
