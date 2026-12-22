import type { OrganizationSettings } from '../types/api';

export interface BankAccount {
  name: string;
  accountNo: string;
  ifsc: string;
  branch: string;
  type: string;
}

/** The accounts to print, in order. An account with nothing but a type or branch is left out. */
export function bankAccounts(org?: OrganizationSettings | null): BankAccount[] {
  if (!org) return [];
  return [
    {
      name: org.bank_name || '',
      accountNo: org.bank_account_no || '',
      ifsc: org.bank_ifsc || '',
      branch: org.bank_branch || '',
      type: org.bank_account_type || '',
    },
    {
      name: org.bank2_name || '',
      accountNo: org.bank2_account_no || '',
      ifsc: org.bank2_ifsc || '',
      branch: org.bank2_branch || '',
      type: org.bank2_account_type || '',
    },
  ].filter((account) => account.name || account.accountNo || account.ifsc);
}
