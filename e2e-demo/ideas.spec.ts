/**
 * The idea-first journey on the isolated demo (made-up businesses, no outside service): confirm the offer →
 * preview a sample and its ceilings → research up to five → one idea to review, one already offered, one
 * without an email, one too thin → choose the idea → have its email written and checked.
 * Nothing leaves the computer and nothing is spent.
 */
import { expect, test, type Page } from "@playwright/test";

const SHOTS = "docs/redesign/screens";
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("demo@radar.example");
  await page.locator("#password").fill("Demo-pass-1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname === "/");
});

test.describe.configure({ mode: "serial" });

test("the example costs nothing and shows all three outcomes", async ({ page }) => {
  // Four places to go, and an empty Today that leads to a preview.
  const nav = page.getByRole("navigation").first();
  for (const name of ["Today", "Find", "Saved", "Conversations", "Settings"]) await expect(nav.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  await expect(page.getByText("Nothing is waiting")).toBeVisible();
  await shot(page, "today-empty-1440");
  await page.goto("/find/example");
  await expect(page.getByText("Fictional", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Keep each window’s photo beside its width" })).toBeVisible();
  await expect(page.getByText("“Label each photo with the room name.”")).toBeVisible();
  await expect(page.getByText("Kitchen • 36 in • photo")).toBeVisible();
  await expect(page.getByText("What we don’t know")).toBeVisible();
  await shot(page, "example-alder-1440");
  await page.getByRole("link", { name: /Harbor Blinds/ }).click();
  await expect(page.getByText("Already offered", { exact: true })).toBeVisible();
  await expect(page.getByText("No email is written for this one")).toBeVisible();
  await page.getByRole("link", { name: /Eastbank Awnings/ }).click();
  await expect(page.getByText("No usable email found")).toBeVisible();
});

test("preview, research up to five, and judge what came back", async ({ page }) => {
  await page.goto("/find");
  await expect(page.getByText("I build quote forms for installers")).toBeVisible();
  // A place that could be several places is asked about, not guessed.
  await page.getByLabel("Kind of business").fill("window shade installers");
  await page.getByLabel("Town or city").fill("Brooklyn");
  await page.getByRole("button", { name: "Preview search" }).click();
  await expect(page.getByText("Which Brooklyn?")).toBeVisible();
  await shot(page, "find-which-place-1440");
  await page.getByRole("link", { name: "Brooklyn, New York, United States" }).click();
  // The preview is worked out here: ceilings per provider, what is left, and what is not included.
  await expect(page.getByText("at most 3 search credits")).toBeVisible();
  await expect(page.getByText(/at most \d+ page credits/)).toBeVisible();
  await expect(page.getByText("Writing an email (you ask for each one)")).toBeVisible();
  await shot(page, "find-preview-1440");
  await page.getByRole("button", { name: "Research up to 5 businesses" }).click();
  await page.waitForURL(/\/ideas\?search=/);

  // Four made-up businesses, four different outcomes; no email was written for any of them.
  const list = page.getByRole("navigation", { name: "Businesses" });
  await expect(list.getByRole("link", { name: /Alder Shade Co\..*Idea to review/s })).toBeVisible({ timeout: 90_000 });
  await expect(list.getByRole("link", { name: /Harbor Blinds.*Passed/s })).toBeVisible({ timeout: 60_000 });
  await expect(list.getByRole("link", { name: /Eastbank Awnings.*To resolve/s })).toBeVisible({ timeout: 60_000 });
  await expect(list.getByRole("link", { name: /Kings Shades.*Watching/s })).toBeVisible({ timeout: 60_000 });
  await shot(page, "run-results-1440");

  // The rejected opportunity: both of their sentences are shown, and nothing is pitched.
  await list.getByRole("link", { name: /Harbor Blinds/ }).click();
  await expect(page.getByText("Already offered", { exact: true })).toBeVisible();
  await expect(page.getByText(/Add each window.s room, width and photo separately in our quote form/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Use this idea" })).toHaveCount(0);
  await shot(page, "harbor-passed-1440");

  // Saved without an email: fit is not known, and a known contact can be added.
  await list.getByRole("link", { name: /Eastbank Awnings/ }).click();
  await expect(page.getByRole("heading", { name: "Saved without an email" })).toBeVisible();
  await expect(page.getByLabel("Add a business contact you know")).toBeVisible();

  // The idea to review.
  await list.getByRole("link", { name: /Alder Shade Co\./ }).click();
  await expect(page.getByRole("heading", { name: /Keep each window.s photo beside its width/ })).toBeVisible();
  await expect(page.getByText("“Label each photo with the room name.”")).toBeVisible();
  await expect(page.getByText("Kitchen • 36 in • photo")).toBeVisible();
  await expect(page.getByText("Email published on their site")).toBeVisible();
  await expect(page.getByText("Permission to write: not decided")).toBeVisible();
  await shot(page, "alder-review-1440");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "alder-review-390");
  await expect(page.getByRole("link", { name: "← All businesses" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Choosing costs nothing and writes nothing; the email is asked for by name, with its ceiling.
  await page.getByRole("button", { name: "Use this idea" }).click();
  await expect(page.getByText("Chosen. Nothing is written until you ask for the email.")).toBeVisible();
  await expect(page.getByText(/One email, written once and checked: at most \$/)).toBeVisible();
  await page.getByRole("button", { name: "Write the email" }).click();
  await expect(page.getByText("Email checked, waiting for you").first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Open the email" }).click();
  await expect(page.locator("textarea").filter({ hasText: "You ask customers to label each window photo by room." })).toBeVisible();
  await shot(page, "draft-ready-1440");

  // Editing takes readiness away at once: no approval until the exact new text is checked.
  const body = page.locator("textarea").filter({ hasText: "You ask customers to label each window photo by room." });
  const original = await body.inputValue();
  await body.fill(`${original}\n\nCustomers are struggling with this.`);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Edited since the last check", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Check changes" }).click();
  // The independent reader finds the need nobody stated, and says which words.
  await expect(page.getByText(/Unsupported claim, edit required/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await shot(page, "draft-held-1440");
  await page.locator("textarea").filter({ hasText: "Customers are struggling" }).fill(original);
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByRole("button", { name: "Check changes" }).click();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText(/Approved/).first()).toBeVisible();
  // Approving sent nothing: sending is its own decision, on its own page.
  await page.goto("/outreach/send");
  await shot(page, "send-page-1440");
  await page.goto("/");
  await expect(page.getByText("Approved. Not sent.")).toBeVisible();
  await shot(page, "today-1440");
});
