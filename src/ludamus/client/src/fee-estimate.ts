type Rates = { platformBps: number; stripeBps: number; stripeFixed: number };
type FieldName = "per_order" | "price" | "tickets";

function share(amount: number, bps: number) {
  return Math.floor((amount * bps + 5000) / 10_000);
}

function readFields(form: HTMLFormElement, minimum: string) {
  const errors: Partial<Record<FieldName, string>> = {};
  function read(name: FieldName) {
    const input = form.elements.namedItem(name);
    if (!(input instanceof HTMLInputElement)) throw new TypeError(`Missing pricing field: ${name}`);
    if (!input.validity.valid) errors[name] = input.validationMessage;
    return input.valueAsNumber;
  }
  const price = Math.round(read("price") * 100);
  const tickets = read("tickets");
  const size = read("per_order");
  if (price > 0 && price < 200) errors.price = minimum;
  return { errors, price, size, tickets };
}

function money(minor: number) {
  const amount = new Intl.NumberFormat(document.documentElement.lang || "en", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    useGrouping: true,
  }).format(minor / 100);
  return `${amount}\u00A0zł`;
}

export function estimateFees(form: HTMLFormElement, rates: Rates, minimum: string) {
  const { errors, price, size, tickets } = readFields(form, minimum);
  if (Object.keys(errors).length > 0) return { errors, estimate: null };

  const sold = price === 0 ? 0 : tickets;
  const orders = Math.ceil(sold / size);
  const gross = sold * price;
  const platform =
    Math.floor(sold / size) * share(price * size, rates.platformBps) +
    share(price * (sold % size), rates.platformBps);
  const stripe = share(gross, rates.stripeBps) + orders * rates.stripeFixed;
  return {
    errors,
    estimate: {
      gross: money(gross),
      net: money(gross - platform - stripe),
      orders,
      platform_fee: money(platform),
      stripe_fee: money(stripe),
    },
  };
}
