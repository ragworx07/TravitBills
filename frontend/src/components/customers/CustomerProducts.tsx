import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { api } from '../../services/api';
import { formatDate } from '../../utils/format';
import { SectionCard } from '../SectionCard';
import { ListState, money, PAGE_SIZE, Pager } from './shared';

export function CustomerProducts({ customerId }: { customerId: number }) {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['customer-products', customerId, page],
    queryFn: () => api.getCustomerProducts(customerId, { page, page_size: PAGE_SIZE }),
    placeholderData: keepPreviousData,
    refetchOnMount: 'always',
  });
  const rows = query.data?.items ?? [];
  return (
    <SectionCard title="Items bought" description="Returned goods are taken off. Cancelled invoices are left out.">
      <ListState query={query} count={rows.length} empty="Nothing bought yet.">
        <div className={`overflow-x-auto ${query.isPlaceholderData ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-sand/30 uppercase tracking-wider text-muted">
                <th className="px-3 py-2.5 font-bold">Item</th>
                <th className="px-3 py-2.5 text-right font-bold">Quantity</th>
                <th className="px-3 py-2.5 text-right font-bold">Bills</th>
                <th className="px-3 py-2.5 font-bold">Last sold</th>
                <th className="px-3 py-2.5 text-right font-bold">Taxable</th>
                <th className="px-3 py-2.5 text-right font-bold">GST</th>
                <th className="px-3 py-2.5 text-right font-bold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {rows.map((item) => (
                <tr key={`${item.product_id ?? item.description}-${item.unit}`} className="hover:bg-sand/20">
                  <td className="px-3 py-2.5 font-bold text-graphite">{item.description}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {item.quantity.toLocaleString('en-IN', { maximumFractionDigits: 3 })} {item.unit}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{item.bill_count}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-muted">{formatDate(item.last_sold)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(item.taxable_amount)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{money(item.tax_amount)}</td>
                  <td className="px-3 py-2.5 text-right font-bold tabular-nums">{money(item.total_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={query.data?.total ?? 0} onChange={setPage} />
      </ListState>
    </SectionCard>
  );
}
