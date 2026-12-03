/** Single-user password gate. Set APP_PASSWORD to enable (strongly recommended on Vercel). */

export const AUTH_COOKIE = "ads_session";

export async function sessionToken(password: string): Promise<string> {
  const secret = process.env.AUTH_SECRET || "animated-ads-maker";
  const data = new TextEncoder().encode(`${secret}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isValidSession(token: string | undefined): Promise<boolean> {
  const pw = process.env.APP_PASSWORD;
  if (!pw) return true;
  if (!token) return false;
  return token === (await sessionToken(pw));
}
