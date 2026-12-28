import { byCustomer } from "./customers";

test("projects are grouped by customer, and those without one come last", () => {
  const customers = [{ id: "b", name: "bakery" }, { id: "a", name: "Zoo" }, { id: "e", name: "Empty" }];
  const projects = [{ id: 1, name: "Two", customer_id: "a" }, { id: 2, name: "Loose" }, { id: 3, name: "Shop", customer_id: "b" }, { id: 4, name: "One", customer_id: "a" }, { id: 5, name: "Gone", customer_id: "x" }];
  expect(byCustomer(projects, customers).map((g) => [g.customer?.name, g.projects.map((p) => p.name)])).toEqual([
    ["bakery", ["Shop"]], ["Empty", []], ["Zoo", ["One", "Two"]], [undefined, ["Gone", "Loose"]]]);
  expect(byCustomer([], [])).toEqual([]);
});
