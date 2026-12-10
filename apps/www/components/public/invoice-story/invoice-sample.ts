// Fictional data for the marketing walkthrough. This does not read or write billing data.
const naira = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 });
const tuition = 45_000;
const materials = 5_000;

export const sample = {
  school: "Juniper Steps",
  learner: "Naya Kuro",
  className: "Primary 4",
  term: "First Term",
  reference: "INV-2048",
  tuition: naira.format(tuition),
  materials: naira.format(materials),
  total: naira.format(tuition + materials),
  zero: naira.format(0),
};
