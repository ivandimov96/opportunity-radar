import { describe, expect, it } from "vitest";
import { UrlBlockedError, assertPublicMailServer, guardedGet, guardedLookup, isPrivateIp, resolvePublicAddress, validateUrlShape } from "@/lib/research/url-guard";

describe("isPrivateIp", () => {
  it("blocks private, loopback, link-local and metadata ranges", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.5.5", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.1.1", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
  });
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "93.184.216.34", "2606:4700::1111"]) expect(isPrivateIp(ip), ip).toBe(false);
  });
});

describe("validateUrlShape", () => {
  it("rejects dangerous shapes", () => {
    for (const u of ["ftp://example.com", "file:///etc/passwd", "http://localhost/", "http://127.0.0.1/", "http://[::1]/", "http://example.com:8080/", "http://user:pw@example.com/", "http://intranet/", "http://box.local/"]) {
      expect(() => validateUrlShape(u), u).toThrow(UrlBlockedError);
    }
  });
  it("accepts ordinary websites", () => {
    expect(validateUrlShape("https://www.example.com/about").hostname).toBe("www.example.com");
  });
});

describe("resolvePublicAddress", () => {
  it("rejects hosts resolving to private addresses (DNS rebinding guard)", async () => {
    const lookup = (async () => [{ address: "10.0.0.5", family: 4 }]) as never;
    await expect(resolvePublicAddress("evil.example", lookup)).rejects.toThrow(/blocked address/);
  });
  it("rejects when any address is private", async () => {
    const lookup = (async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }]) as never;
    await expect(resolvePublicAddress("mixed.example", lookup)).rejects.toThrow(UrlBlockedError);
  });
  it("returns a pinned public address", async () => {
    const lookup = (async () => [{ address: "93.184.216.34", family: 4 }]) as never;
    await expect(resolvePublicAddress("ok.example", lookup)).resolves.toEqual({ address: "93.184.216.34", family: 4 });
  });

  it("refuses a private address at the moment of connecting, whatever the name answered earlier", async () => {
    // "localhost" is a name that resolves here to a loopback address: the lookup the connection itself uses says no.
    const answer = await new Promise<NodeJS.ErrnoException | null>((resolve) => guardedLookup("localhost", {}, (err) => resolve(err)));
    expect(answer?.code).toBe("EBLOCKED");
    expect(answer?.message).toMatch(/blocked address/);
    // And a request by this process never starts for a local name, a private address, another scheme or a stray port.
    for (const url of ["http://localhost/robots.txt", "http://127.0.0.1/robots.txt", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "file:///etc/passwd", "https://example.com:8443/robots.txt", "https://user:pw@example.com/"])
      await expect(guardedGet(url)).rejects.toBeInstanceOf(UrlBlockedError);
  });

  it("accepts a mail server typed in by hand only when it is public and on a mail port", async () => {
    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
    const privateDns = async () => [{ address: "10.0.0.5", family: 4 }];
    await expect(assertPublicMailServer("mail.fernhill.example", 587, "smtp", publicDns as never)).resolves.toBeUndefined();
    await expect(assertPublicMailServer("mail.fernhill.example", 993, "imap", publicDns as never)).resolves.toBeUndefined();
    await expect(assertPublicMailServer("mail.fernhill.example", 587, "smtp", privateDns as never)).rejects.toThrow(/blocked address/);
    await expect(assertPublicMailServer("mail.fernhill.example", 6379, "smtp", publicDns as never)).rejects.toThrow(/not one a mail server is reached on/);
    await expect(assertPublicMailServer("mail.fernhill.example", 22, "imap", publicDns as never)).rejects.toThrow(/Port 22/);
    for (const host of ["localhost", "db.internal", "printer.local", "intranet", "127.0.0.1", "192.168.1.10"]) await expect(assertPublicMailServer(host, 587, "smtp", publicDns as never)).rejects.toBeInstanceOf(UrlBlockedError);
  });
});
