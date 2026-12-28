export const PROJECT_COLORS = ["#5f6da6", "#2563eb", "#0891b2", "#059669", "#65a30d", "#d97706", "#dc2626", "#db2777", "#7c3aed", "#52525b"];

/** [{ customer, projects }] by name, with the projects without a customer (customer: null) at the end. */
export function byCustomer(projects, customers) {
  const order = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
  const known = new Set(customers.map((c) => c.id));
  const groups = [...customers].sort(order).map((customer) => ({ customer, projects: projects.filter((p) => p.customer_id === customer.id).sort(order) }));
  const loose = projects.filter((p) => !known.has(p.customer_id)).sort(order);
  return loose.length ? [...groups, { customer: null, projects: loose }] : groups;
}
