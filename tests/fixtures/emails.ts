/**
 * First emails that are each their own, for tests that put several companies in one batch: an email that reads
 * almost like another one is refused by the fixed checks, so fixtures may not reuse one text for every company.
 * Each keeps to the limits of a first email (45 to 75 words) and states the one thing the research of these
 * tests holds: a replacement starts with a free estimate at home.
 */
export const DISTINCT_BODIES = [
  "Hi team,\n\nA free in-home estimate comes before every system replacement you do. Ivan here, and I build booking pages for heating firms.\n\nWith one, the homeowner chooses the hour of that visit alone, late at night if they like, and nobody in your office has to pick up the phone.\n\nShall I show you a sketch?",
  "Hello,\n\nYour replacement page says each new system starts with a free in-home estimate. I'm Ivan and I make small tools for trades.\n\nOne of them could remind the customer of that estimate the evening before, by text, so your estimator drives out to an open door.\n\nWant to see how it might look?",
  "Hi there,\n\nBefore every system replacement, your crew visits the house for a free in-home estimate. My name is Ivan, and I write software for service companies.\n\nA simple board could show the office which of those visits are still open this week and who is going, without a single phone call.\n\nWorth a quick mock-up?",
  "Good morning,\n\nEvery system replacement you quote starts with an in-home estimate that costs the customer nothing. Ivan writing, from a two-person software shop.\n\nAn online form could collect the details of the old system before your estimator arrives, so the visit itself is shorter.\n\nMay I draft an example for you?",
  "Hi all,\n\nYou offer a free in-home estimate ahead of every system replacement, which I read on your services page. I build software for heating engineers.\n\nA short text after each of those visits could ask the homeowner how it went, and the answers would land in one list.\n\nCould I send a sample across?",
  "Hello team,\n\nOn your site, every system replacement starts with a free in-home estimate. Ivan here with one thought about that first step.\n\nLet people pick the day for it online in two clicks, and send them a note with the name of whoever is coming.\n\nIs a preview of that useful?",
];
