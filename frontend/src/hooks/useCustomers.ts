import { useQuery } from '@tanstack/react-query';

import { api } from '../services/api';
import type { Customer } from '../types/api';

export const CUSTOMERS_QUERY = ['customers-active'] as const;

const NONE: Customer[] = [];

/** The active customers. Every screen shares one copy, so the list is loaded once. */
export function useCustomers(): Customer[] {
  const { data = NONE } = useQuery({ queryKey: CUSTOMERS_QUERY, queryFn: () => api.getCustomers() });
  return data;
}
