import { CategoryPicker } from "@/components/CategoryPicker";
import type { ApiClient } from "@/lib/api";
import { ApiClientProvider } from "@/lib/api-context";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null, isPending: false, error: null }) },
  clearSessionToken: vi.fn(),
  refreshSession: vi.fn(),
  readSessionToken: () => null,
}));

const items = [["Security", "PQ"], ["Security"], ["PQC"], ["Stablecoins"]].map(
  (categories, index) => ({ id: `a:${index}`, categories }),
);

async function mount(initial = "") {
  const client = {
    directory: { list: async () => ({ items, page: 1, totalPages: 1 }) },
  } as unknown as ApiClient;
  const changed = vi.fn();
  function Host() {
    const [value, setValue] = useState(initial);
    return (
      <CategoryPicker
        path="categories"
        label="Categories"
        value={value}
        onChange={(next) => {
          changed(next);
          setValue(next);
        }}
      />
    );
  }
  render(
    <ApiClientProvider value={client}>
      <Host />
    </ApiClientProvider>,
  );
  const input = screen.getByRole("combobox");
  fireEvent.focus(input);
  await screen.findByRole("option", { name: /Stablecoins/ });
  return { input, changed };
}

const names = () => screen.queryAllByRole("option").map((option) => option.textContent);
const type = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

describe("the form's category picker", () => {
  it("narrows as you type and ends with the choice to create", async () => {
    const { input, changed } = await mount();
    type(input, "pq");
    expect(names()).toEqual(["PQ1", "PQC1"]);
    type(input, "pqa");
    expect(names()).toEqual(["Create category “pqa”"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(changed).toHaveBeenLastCalledWith("pqa");
    expect(screen.getByText("new")).toBeTruthy();
  });

  it("reuses the existing spelling instead of creating a variant", async () => {
    const { input, changed } = await mount();
    type(input, "stablecoin");
    expect(names()).toEqual(["Stablecoins1"]);
    fireEvent.blur(input);
    expect(changed).toHaveBeenLastCalledWith("Stablecoins");
    expect(screen.queryByText("new")).toBeNull();
  });

  it("takes a pasted comma list", async () => {
    const { input, changed } = await mount("Security");
    type(input, "pq, Gaming, ");
    expect(changed).toHaveBeenLastCalledWith("Security, PQ, Gaming");
  });

  it("moves with the arrows and removes with the button", async () => {
    const { input, changed } = await mount();
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(changed).toHaveBeenLastCalledWith("PQ");
    fireEvent.click(screen.getByRole("button", { name: "Remove PQ" }));
    expect(changed).toHaveBeenLastCalledWith("");
  });

  it("keeps text left in the box when the field loses focus", async () => {
    const { input, changed } = await mount();
    type(input, "Gaming");
    fireEvent.blur(input);
    expect(changed).toHaveBeenLastCalledWith("Gaming");
  });
});
