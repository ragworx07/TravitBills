/** A piece of the invoice that is never split: a table row or a whole block. */
export interface FlowUnit {
  id: string;
  height: number;
  /** Space above, left out at the top of a page and between rows of one table. */
  gap?: number;
  /** Rows of the same table share one header, repeated on every page the table reaches. */
  table?: string;
  /** Stay on the same page as the next unit when the two can fit on one page. */
  keepWithNext?: boolean;
}

export interface PageRoom {
  /** Room on page 1, below the full letterhead. */
  first: number;
  /** Room on later pages, below the short header. */
  rest: number;
  /** Header height of each table, by the name used in `table`. */
  tableHeads: Record<string, number>;
}

function heightAfter(units: FlowUnit[], used: number, lastTable: string | undefined, heads: Record<string, number>) {
  let total = used;
  let table = lastTable;
  for (const unit of units) {
    const sameTable = unit.table !== undefined && unit.table === table;
    if (!sameTable) {
      if (total > 0) total += unit.gap ?? 0;
      if (unit.table !== undefined) total += heads[unit.table] ?? 0;
    }
    total += unit.height;
    table = unit.table;
  }
  return total;
}

/**
 * Deals the units out to pages in order. Units tied with keepWithNext move to the next page
 * together; a tied group too tall for any page is split between its units instead.
 */
export function paginate(units: FlowUnit[], room: PageRoom): string[][] {
  const pages: string[][] = [[]];
  let used = 0;
  let table: string | undefined;

  const place = (group: FlowUnit[]) => {
    used = heightAfter(group, used, table, room.tableHeads);
    table = group[group.length - 1].table;
    pages[pages.length - 1].push(...group.map((unit) => unit.id));
  };
  const newPage = () => {
    pages.push([]);
    used = 0;
    table = undefined;
  };

  let i = 0;
  while (i < units.length) {
    let end = i;
    while (units[end].keepWithNext && end < units.length - 1) end += 1;
    const group = units.slice(i, end + 1);
    const limit = pages.length === 1 ? room.first : room.rest;

    if (heightAfter(group, used, table, room.tableHeads) <= limit) {
      place(group);
      i = end + 1;
    } else if (pages[pages.length - 1].length > 0 && heightAfter(group, 0, undefined, room.tableHeads) <= room.rest) {
      newPage();
    } else {
      const single = [units[i]];
      if (pages[pages.length - 1].length > 0 && heightAfter(single, used, table, room.tableHeads) > limit) newPage();
      place(single);
      i += 1;
    }
  }
  return pages;
}
