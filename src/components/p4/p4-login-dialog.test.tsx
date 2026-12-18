// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4LoginDialog } from "./p4-login-dialog";
import { p4Api } from "@/lib/p4";

vi.mock("@/lib/p4", () => ({ p4Api: { login: vi.fn() } }));

const connection = { client: "sample", user: "alice", port: "example:1666", root: "/work", charset: "", stream: null, server: "example" };
const finish = vi.fn();
const login = vi.mocked(p4Api.login);
let root: ReturnType<typeof createRoot>;
let password: HTMLInputElement;

const submit = () => act(async () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<P4LoginDialog connection={connection} finish={finish} />));
  password = document.querySelector<HTMLInputElement>("#p4-password")!;
  expect(document.querySelector("#p4-code")).toBeNull();
  password.value = "test password";
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.resetAllMocks();
});

it("requests a code only after a challenge and retries only that code", async () => {
  login.mockResolvedValueOnce("codeRequired").mockRejectedValueOnce(new Error("sensitive output")).mockResolvedValueOnce("ready");
  await submit();
  const code = document.querySelector<HTMLInputElement>("#p4-code")!;
  code.value = "001234";
  await submit();
  expect(login.mock.calls).toEqual([[connection, "test password", ""], [connection, "", "001234"]]);
  expect(password.value).toBe("");
  expect(document.querySelector("#p4-password")).toBeNull();
  expect(code.value).toBe("");
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(document.body.textContent).not.toContain("sensitive output");
  expect(finish).not.toHaveBeenCalled();
  code.value = "001235";
  await submit();
  expect(login).toHaveBeenCalledTimes(3);
  expect(login).toHaveBeenLastCalledWith(connection, "", "001235");
  expect(finish).toHaveBeenCalledExactlyOnceWith(true);
});

it("focuses the new code field when required", async () => {
  login.mockResolvedValueOnce("codeRequired").mockResolvedValueOnce("ready");
  await submit();
  expect(login).toHaveBeenCalledTimes(1);
  const code = document.querySelector<HTMLInputElement>("#p4-code")!;
  expect(code.required).toBe(true);
  expect(document.activeElement).toBe(code);
  code.value = "012345";
  await submit();
  expect(finish).toHaveBeenCalledExactlyOnceWith(true);
});

it("never forwards a code to a password-only server", async () => {
  login.mockResolvedValueOnce("ready");
  expect(document.querySelectorAll("input")).toHaveLength(1);
  await submit();
  expect(login).toHaveBeenCalledExactlyOnceWith(connection, "test password", "");
  expect(finish).toHaveBeenCalledExactlyOnceWith(true);
});

it("ignores a late challenge when the profile closes during password verification", async () => {
  let accepted!: () => void;
  login.mockReturnValueOnce(new Promise(resolve => { accepted = () => resolve("codeRequired"); }));
  await submit();
  await act(async () => root.render(null));
  await act(async () => accepted());
  expect(login).toHaveBeenCalledTimes(1);
  expect(finish).not.toHaveBeenCalled();
});
