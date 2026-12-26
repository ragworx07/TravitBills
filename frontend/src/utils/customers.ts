import type { Customer } from '../types/api';

/** The business name, or the person's name for an old customer or bill without one. */
export function partyName(businessName: string | null | undefined, personName: string | null | undefined) {
  return businessName?.trim() || personName?.trim() || '';
}

/** The person to show under the business name. Empty when both names are the same. */
export function partyContact(businessName: string | null | undefined, personName: string | null | undefined) {
  const person = personName?.trim() || '';
  return person === partyName(businessName, personName) ? '' : person;
}

/** Both names on one line, so two people from the same business can be told apart. */
export function partyLabel(businessName: string | null | undefined, personName: string | null | undefined) {
  const contact = partyContact(businessName, personName);
  return contact ? `${partyName(businessName, personName)} (${contact})` : partyName(businessName, personName);
}

export function customerTitle(c: Pick<Customer, 'name' | 'company_name'>) {
  return partyName(c.company_name, c.name);
}

export function customerContact(c: Pick<Customer, 'name' | 'company_name'>) {
  return partyContact(c.company_name, c.name);
}

export function customerLabel(c: Pick<Customer, 'name' | 'company_name'>) {
  return partyLabel(c.company_name, c.name);
}

/** The first customers whose business name, name, mobile or GSTIN has the text. Stops looking once the list is full. */
export function findCustomers(customers: readonly Customer[], text: string, limit: number) {
  const q = text.trim().toLowerCase();
  if (!q) return customers.slice(0, limit);
  const found: Customer[] = [];
  for (const c of customers) {
    if ([customerLabel(c), c.phone, c.gst_number].some((v) => v?.toLowerCase().includes(q))) {
      found.push(c);
      if (found.length === limit) break;
    }
  }
  return found;
}

/** Puts a new customer into the loaded list, in alphabetical order like the server's. */
export function addToCustomers(customers: readonly Customer[], created: Customer) {
  const others = customers.filter((c) => c.id !== created.id);
  const title = customerTitle(created);
  const at = others.findIndex((c) => customerTitle(c).localeCompare(title) >= 0);
  others.splice(at < 0 ? others.length : at, 0, created);
  return others;
}
