// The price calculator's sum, the same as a customer's quote: (filament + machine time) x markup x pieces + setup fee,
// never below the minimum.
const cents = (v) => Math.round((v + Number.EPSILON) * 100) / 100;

export function priceOf(m, { quantity, markup, setup_fee, minimum }) {
  const pieces = Math.max(1, Math.floor(Number(quantity) || 1));
  const cost = cents(m.material_cost + m.machine_cost);
  const unit = cents(cost * (Number(markup) || 1));
  const sum = cents(unit * pieces + (Number(setup_fee) || 0));
  const total = Math.max(Number(minimum) || 0, sum);
  return { cost, unit, total, minimum: total > sum, earns: cents(total - cost * pieces) };
}
