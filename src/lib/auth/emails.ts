/**
 * The product's own two emails, as plain text: confirm your address, and choose a new password.
 * One place for their wording, whoever sends them.
 */
export function verificationEmail(name: string, link: string): { subject: string; text: string } {
  const first = name.split(/\s+/)[0];
  return { subject: "Confirm your email address", text: `${first ? `Hi ${first},` : "Hello,"}\n\nWelcome to Opportunity Radar. Open this link to confirm that this address is yours:\n\n${link}\n\nIt works for one day. If you did not create an account, ignore this email and nothing happens.\n\nOpportunity Radar` };
}

export function resetEmail(name: string, link: string): { subject: string; text: string } {
  const first = name.split(/\s+/)[0];
  return { subject: "Choose a new password", text: `${first ? `Hi ${first},` : "Hello,"}\n\nSomeone asked to choose a new password for your Opportunity Radar account. If that was you, open this link within the next hour:\n\n${link}\n\nIf it was not you, ignore this email: your password stays as it is.\n\nOpportunity Radar` };
}
