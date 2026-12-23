# Search: what the best approach is

Status: investigation, nothing built. Written 2026-12-23. It answers one question: if we could build the search again from nothing, what should it be? The assessment of today's code is in [search-design.md](search-design.md); this document goes one level up and replaces its phase order.

## 1. Answer in short

- **The idea behind today's search is wrong; most of its parts are not.** Today a search means "fetch listings for a category and a town, then research the top ones". Every leading product has moved to a different idea: "find businesses that match stated criteria, prove each match, and stop when enough are found".
- **No single data source is right for every seller.** Map listings are the best source for local small businesses anywhere in the world and the worst for "companies over 50 people that are hiring". The source must be chosen by who the seller wants.
- **Recommendation: rebuild the search layer around a match loop we own**, with interchangeable sources behind it, and keep the plumbing we have (map fetching, merging, cost ledger, cache, quote checking, jobs).
- **Before building, run one measured comparison** of our own loop against the two ready-made engines (Exa Websets, Parallel FindAll) on three seller profiles. It costs roughly $20 to $30 and tells us with numbers whether to build, buy or mix.

## 2. How the market does it

There are four families. Every product in this space is one of them or a mix.

| Family | Examples | How it finds | Strong at | Weak at |
|---|---|---|---|---|
| A. Company database with filters | Apollo, ZoomInfo, People Data Labs, Openmart (small businesses) | A stored table of companies, filtered by industry, size, place | Size and industry filters, instant results | Small local businesses outside the US, anything not in a column ("takes bookings by phone"), stale records |
| B. Map listings | Google Maps through Serper, Outscraper or Google's own API; Clay uses this for small businesses worldwide | Category + place | Coverage of local businesses in any country, very cheap | Knows nothing about size or fit; closed and fake listings exist |
| C. Criteria-verified web search | Exa Websets, Parallel FindAll, Clay's AI search with its research agent | A plain-language request plus explicit criteria; candidates come from a web index; an agent checks each candidate against every criterion and keeps only those that pass, with sources | Any criterion that a public page can prove; results come with reasons | Finds only part of what exists; priced per match; thin on businesses with little web presence |
| D. Signals | Unify, Autobound, UserGems, job-posting data such as TheirStack | Watches events (hiring, funding, new site) and surfaces companies when one happens | Timing: "why now" | Needs paid event data; only useful for offers tied to an event |

What the strongest products share (family C, and Clay across all four):

1. **The request is a description plus criteria**, not a category.
2. **Finding and checking are separate steps.** Finding is wide and cheap; checking is per business and strict.
3. **Every kept result carries its proof**: which criteria it met and where that was read.
4. **The number asked for is a number of matches.** Exa's documentation says so directly: the count is a target, and the search continues until that many pass every criterion or candidates run out.
5. **You pay for matches, not for candidates.** Websets charges for results that pass and nothing for those that fail; FindAll charges a fixed amount per run plus an amount per match.

What independent tests say about family C, so we do not overrate it:

- A comparison of four company-search services (AIMultiple, updated 2026-12-15) measured Exa at about 31% recall: it found under a third of the companies that should have been found, though 44% of its correct ones were found by no other service.
- Another independent test puts the best services at about 34% recall with high precision (up to 89%).
- Reading: these engines are **precise but incomplete**. They return good matches and miss most of the market. Different sources find different companies, which is the argument for combining sources.

## 3. Where today's search stands against that

| What the market does | Today |
|---|---|
| Request = description + criteria | Category + town. The profile's sizes and fit signs are not used by the search. |
| Source chosen by who is wanted | One source (map listings) for every seller |
| Find wide, then check each one cheaply | No check; the top listings go straight to full research |
| Each result carries proof of fit | Proof exists only after full research |
| Count = matches | Count = listings. "10 results" produced 0 matches in the live run. |
| Ranking by fit | Ranking by listing completeness, which prefers small independents even when the seller wants large companies |
| Results reused | A candidate rejected today is paid for again by a later search only if "skip known" is off; nothing remembers why it was rejected |

So the doubt is justified for the design. For local small businesses the data source itself is the right one, and it is what Clay uses for the same purpose.

## 4. What we would build from nothing

One idea: **a search is a request for N businesses that match, within a budget.** The product works until it has them, runs out of candidates or reaches the budget, and shows its work.

```mermaid
flowchart TD
    B["Brief<br/>who, where, criteria (must / should),<br/>how many matches, spending limit"] --> R["Router<br/>picks sources from the brief"]
    R --> G1["Map listings<br/>local businesses"]
    R --> G2["Web search by description<br/>companies defined by what they do"]
    R --> G3["Job postings<br/>hiring criteria"]
    R --> G4["Candidate pool<br/>businesses we already know"]
    G1 & G2 & G3 & G4 --> E["One identity per business<br/>(website domain)"]
    E --> L["Alive and real<br/>site loads, matches the listing, not closed"]
    L --> S["Check against criteria<br/>one page, one small model call,<br/>yes / no / unknown with a quote"]
    S -->|match| M["Matches, with reasons"]
    S -->|unknown| N["Near misses, shown separately"]
    S -->|no| X["Rejected, reason kept"]
    M --> D{"Enough matches,<br/>budget reached,<br/>or nothing left?"}
    D -->|no| R
    D -->|yes| O["Result: matches + funnel + cost"]
    O --> RS["Full research and email (unchanged)"]
    X & N & M --> P[("Candidate pool<br/>every business seen, with what was learned")]
    P -.-> G4
```

The parts:

- **Brief.** The seller's profile turned into criteria they can read and correct. Each is "must" or "should", and each says where it can be seen (listing, website, job postings).
- **Router.** Fixed rules, not a model: a town and a walk-in kind of business selects map listings; a description of what a company does selects web search; a hiring criterion adds job postings. A source that is not connected is skipped and the seller is told the criterion cannot be checked.
- **Match loop.** Works in batches. After each batch it knows the pass rate and the cost so far, and either continues, widens (next town, next phrasing) or stops. This replaces "one query, top N".
- **Alive and real.** Free checks first (the site answers, it is not parked, its name or phone agrees with the listing, the domain is not days old). Google's own closed status can be added later for the cases the free checks leave open.
- **Check against criteria.** As in [search-design.md](search-design.md) section 6, step 5: a quoted "no" on a "must" rejects, "unknown" never rejects, and the page read is reused by research.
- **Candidate pool.** Every business ever seen by a workspace, with what was learned and when. A later search asks the pool first, so nothing is paid for twice and a rejection is remembered with its reason. This is our own small version of family A, built from our own checks.
- **Result.** Matches with their reasons, near misses, the funnel and the cost. Only matches go on to research.

## 5. Build, buy or mix

| | 1. Buy the engine (Websets or FindAll does the finding and checking) | 2. Our own loop over our own sources | 3. Our own loop, with a bought engine as one more source |
|---|---|---|---|
| Local small businesses, any country | Weak: these engines read a web index, and a small shop barely appears in one | Strong: map listings | Strong |
| Larger companies, described by what they do | Good precision, about a third found | Depends on the web-search source we connect | Best coverage |
| Cost per match | Websets about $0.06 on its entry plan; FindAll $0.25 a run plus $0.03 to $1 a match | About 3 website credits and under one cent of model cost when a third of candidates pass | Mixed |
| Proof in our own form (quotes on stored pages) | No: their citations, not our evidence rows | Yes | Yes, because every candidate still passes our check |
| Control over rules, privacy, spend ledger | Low | Full | Full |
| Dependence | The product stops if the vendor changes price or terms | None beyond what we have | The bought source can be switched off |
| Work | Small | Largest | Largest plus a little |

**Recommendation: option 2, built so that option 3 is one new source later.** Reasons: our sellers include local trades in any country, where bought engines are weakest; the product's rule that every claim has a word-for-word quote needs our own check anyway; and the parts that are expensive to build well (fetching, merging, ledger, quote checking) already exist.

What is kept, replaced and new:

| Kept | Replaced | New |
|---|---|---|
| Map fetching, page cache, credit ledger | "One query, top N" hand-over to research | Brief and criteria |
| Merge and duplicate rules | Lead score as the ranking | Router |
| Source interface | Search statistics (become the funnel) | Match loop with stop rules |
| Quote checking and stored pages | Search form (becomes the brief) | Alive-and-real checks, criteria check |
| Jobs, contracts, plan limits | | Candidate pool |

## 6. Decide with numbers first

Before writing the loop, one experiment settles the open questions (is our own check good enough, does a bought engine find businesses we cannot, what does a match cost).

- **Profiles:** three real kinds of seller: one local trade, one selling to mid-sized companies, one whose fit depends on hiring.
- **Arms:** (a) map listings + our check; (b) web search + our check; (c) Exa Websets; (d) Parallel FindAll.
- **Per arm and profile:** ask for 10 matches. A person labels every returned business as fits or does not fit, and alive or not.
- **Measured:** share of returned businesses that truly fit, share that are alive, cost per true match, businesses found by only one arm, time taken.
- **Decision rule:** if arm (a) or (b) reaches 70% true matches at a lower cost per match than (c) and (d), build option 2 alone. If a bought engine finds many true matches the others miss for one kind of seller, plan it as a source (option 3). If our check is under 50%, stop and fix the check before anything else.
- **Cost:** roughly $20 to $30 in total, most of it the bought engines. Arms (a) and (b) need about 100 website credits and under $1 of model cost. Arms (c) and (d) need accounts the founder opens.

The check in arms (a) and (b) is a script for the experiment, not the product; it is the same prompt and rules the product would use.

## 7. Order of work after the experiment

| Step | Contents | Done when |
|---|---|---|
| 1 | Brief and criteria; candidate pool; alive-and-real checks | A search stores every candidate with its checks and reasons |
| 2 | Criteria check and the match loop on map listings | "Find 10 that match" works for a local seller and shows the funnel and the cost |
| 3 | The new search screen replaces the form | A seller runs it end to end without the old form |
| 4 | Web search by description as a second source | A seller targeting companies by description gets matches the map source cannot give |
| 5 | Job postings as a third source | A hiring criterion is answered from data |
| 6 | Pool-first searching and reordering by measured pass rate | A workspace's later searches cost less per match than its first |

The old search stays in place, unchanged, until step 3 is accepted. The new one sits behind a per-workspace setting, like the idea-first flow.

## 8. What stays uncertain

- Prices of Websets, FindAll, People Data Labs and Google's place search come from pricing pages read through search results and from third-party pages that partly disagree. They must be confirmed before any account is opened.
- The recall figures are from two independent tests of company search in general, not of our kinds of seller. The experiment in section 6 exists to replace them with our own.
- Whether a homepage alone carries enough to check typical criteria is unproven. In the one live run, the full research itself found nothing about size or hiring on seven sites, so for such criteria the answer will often be "unknown" until a source that knows (job postings) is connected.

## 9. Result of the first half of the experiment (2026-12-23)

Arms (a) and (b) were run with the founder's approval: three seller profiles, up to 16 candidates per arm, one homepage and one small model call each. Not yet labelled by a person, so the figures below are what the check said, not how often it was right.

| Profile | Source | Checked | Match | Unknown | Rejected | Not readable |
|---|---|---|---|---|---|---|
| Local (salons, one city) | Map listings | 16 | 2 | 2 | 10 | 2 |
| Local | Web search | 13 | 5 | 2 | 6 | 0 |
| Companies (contract food makers, one state) | Map listings | 16 | 1 | 9 | 6 | 0 |
| Companies | Web search | 16 | 4 | 5 | 6 | 1 |
| Hiring (metal fabricators, one state) | Map listings | 16 | 1 | 9 | 4 | 2 |
| Hiring | Web search | 16 | 1 | 8 | 7 | 0 |
| **All** | | **93** | **14** | **35** | **39** | **5** |

Cost: 94 website credits, 18 search credits, $0.03 of model cost. That is one credit and a thirtieth of a cent per business checked, and about 7 credits per match.

What it shows:

1. **The two sources find different businesses.** For the companies and hiring profiles not one website appeared in both; for the local profile two did. Web search by description gave more matches than map listings in two of three profiles, including the local one.
2. **A criterion the page states is checked well.** All five matches of the companies profile carry clear quotes for "contract manufacturing" and for the place.
3. **A criterion about something a business does not have is not checked well.** "Customers cannot book online" was passed whenever the page said nothing, and rejected on words as thin as "Book today". The same salon was rejected in one arm and matched in the other.
4. **"No" answers are the weak point.** Two fabricators were rejected for "not hiring" on quotes that have nothing to do with hiring. The quote was on the page word for word, and still did not show the answer. A "no" needs a second rule or must not reject.
5. **One page is too little for a third of the businesses.** 35 of 93 stayed unknown, mostly because the place or the hiring is not on the homepage. The listing's address was not given to the check (a fault of the experiment), and a contact or careers page was not read.
6. **"Not readable" is not "dead".** Three of the five were pages drawn by scripts; two did not load.

### After judging

Every one of the 93 was then judged by a second reading of its website (homepage plus one further page, and the booking tools and addresses its links point to). This was done by the assistant, not by a person, so it is a second opinion and not ground truth; 12 could not be told either way.

| What the check said | Count | Really fits | Does not fit | Could not be told |
|---|---|---|---|---|
| Match | 14 | 9 | 3 | 2 |
| Not shown | 35 | 7 | 21 | 7 |
| Rejected | 39 | 0 | 38 | 1 |
| Not readable | 5 | 0 | 3 | 2 |

| Profile | Source | Really fits, of those checked |
|---|---|---|
| Local | Map listings | 1 of 16 |
| Local | Web search | 1 of 13 |
| Companies | Map listings | 4 of 16 |
| Companies | Web search | 5 of 16 |
| Hiring | Map listings | 1 of 16 |
| Hiring | Web search | 4 of 16 |

- **A match was right three times in four** (9 of the 12 that could be judged). All three wrong ones are salons that do take bookings online through a tool the page links to; the check passed them because the page's words did not say so.
- **No rejection threw out a business that fits.** The two "not hiring" rejections rested on the wrong quotes, but both businesses were too small to fit anyway.
- **The check found 9 of the 16 businesses that fit; the other 7 were left as "not shown".** Five of those seven had the missing fact (the place) in the listing or on the next page.
- **For the hiring profile, web search found four that fit and map listings one.** For the local profile almost nothing fits, because nearly every salon in that city already takes bookings online: that is a fact about the market, and the check reported it correctly.

Against the decision rule of section 6: the check is above the 50% floor and at the 70% mark, on few cases. The changes named above (listing data first, a second page when a required fact is open, links to known tools counted as evidence) address every wrong match and five of the seven misses.

What follows for the design: the check is worth building, with three changes: a "no" never rejects on a quote alone; listing data answers what it can before the page is read; a second page is read when a "must" is still open. The comparison with the bought engines (arms c and d) is still to be run.

## Sources

- Exa Websets: [overview](https://exa.ai/docs/websets/overview), [FAQ](https://exa.ai/docs/websets/faq), [company search](https://exa.ai/docs/reference/verticals/company.md), [company search benchmark](https://exa.ai/blog/company-search-benchmarks)
- Parallel FindAll: [product](https://parallel.ai/products/findall), [pricing](https://docs.parallel.ai/findall-api/core-concepts/findall-generator-pricing), [comparison with Websets (vendor's own)](https://parallel.ai/articles/exa-vs-parallel-findall)
- Independent tests: [AIMultiple company search benchmark](https://aimultiple.com/company-search), [Parallel's summary of the Openbenchmarks results (vendor's own)](https://parallel.ai/articles/best-api-for-company-research)
- Clay: [list building](https://www.clay.com/build-lists), [lookalikes](https://university.clay.com/lessons/find-your-next-customer-with-company-lookalikes), [small-business sourcing](https://university.clay.com/lessons/smb-tam-sourcing-tam-sourcing), [Openmart](https://www.clay.com/integrations/data-provider/openmart)
- Company data: [People Data Labs plans](https://docs.peopledatalabs.com/docs/plan-tiers), [pricing details](https://docs.peopledatalabs.com/docs/pricing-detail)
- Places: [Google Places pricing](https://developers.google.com/maps/billing-and-pricing/pricing), [Overture places guide](https://docs.overturemaps.org/guides/places)
- Signals: [G2 report on AI sales intelligence](https://learn.g2.com/ai-sales-intelligence-in-prospecting), [signal-based selling guide](https://prospeo.io/s/signal-based-selling-ai)
- Listing quality: [Search Engine Land on fake listings](https://searchengineland.com/millions-of-fake-google-maps-listings-hurt-real-business-and-consumers-318629)
