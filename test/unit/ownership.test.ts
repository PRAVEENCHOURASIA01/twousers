import { describe, expect, it, vi } from "vitest";
import { createProof, isLocalAddress, parseAppAddress, requireControl } from "../../src/ownership.js";
import { status } from "../helpers/fixtures.js";

const proof = createProof();
const text = (body: string, code = 200) => ({ status: code, headers: {}, body: Buffer.from(body) });

describe("local addresses", () => {
  it.each(["http://localhost:3000", "localhost:3000", "http://127.0.0.1", "http://[::1]:8080/app", "http://shop.localhost", "https://my-app.test", "HTTP://LOCALHOST:3000", "https://a.b.test/x?y#z"])("%s works directly", (address) => {
    expect(isLocalAddress(address)).toBe(true);
  });
  it.each([
    "https://example.com",
    "http://localhost.evil.com",
    "http://localhost.evil.com:3000",
    "http://evil-localhost.com",
    "http://notlocalhost",
    "http://127.0.0.1.evil.com",
    "http://localhost@evil.com",
    "http://evil.com#localhost",
    "http://evil.com/localhost",
    "http://evil.com\\@localhost",
    "http://2130706433",
    "http://0x7f000001",
    "http://0177.0.0.1",
    "http://127.1",
    "http://127.0.0.2",
    "http://0.0.0.0",
    "http://[::ffff:127.0.0.1]",
    "http://[0:0:0:0:0:0:0:1]",
    "http://192.168.1.10",
    "http://169.254.169.254",
    "http://localhost.",
    "http://test",
    "http://my.test.evil.com",
    "http://\u24DBocalhost",
    "ftp://localhost",
  ])("%s does not", (address) => {
    expect(isLocalAddress(address)).toBe(false);
  });
});

describe("proving control of any other host", () => {
  it("never asks a local app for a token", async () => {
    const get = vi.fn();
    await requireControl("http://localhost:3000", undefined, get);
    expect(get).not.toHaveBeenCalled();
  });
  it("accepts the exact token", async () => {
    const get = vi.fn(async () => text(`${proof}\n`));
    await requireControl("https://staging.example.com/app", proof, get);
    expect(get).toHaveBeenCalledWith("https://staging.example.com/.well-known/twousers.txt");
  });
  it.each([
    ["no token in the config", undefined, text(proof)],
    ["a token someone made up", "hello", text("hello")],
    ["a different text", proof, text(createProof())],
    ["a page that only contains the token", proof, text(`<p>${proof}</p>`)],
    ["not found", proof, text(proof, 404)],
    ["no answer", proof, status(0)],
    ["a redirect to another host", proof, status(302, { location: "https://evil.com/.well-known/twousers.txt" })],
  ])("refuses %s", async (_, token, answer) => {
    await expect(requireControl("https://staging.example.com", token, async () => answer)).rejects.toMatchObject({ name: "SetupError", next: expect.stringMatching(/./) });
  });
  it.each(["http://localhost.evil.com", "http://2130706433", "http://127.1", "http://0x7f.1"])("refuses %s without the token", async (address) => {
    await expect(requireControl(address, proof, async () => status(404))).rejects.toMatchObject({ name: "SetupError" });
  });
  it("refuses addresses that carry a password or another protocol", () => {
    expect(() => parseAppAddress("http://user:pass@localhost")).toThrow(/user name or password/);
    expect(() => parseAppAddress("file:///etc/passwd")).toThrow(/isn't a web address/);
    expect(() => parseAppAddress("")).toThrow(/isn't a web address/);
  });
});
