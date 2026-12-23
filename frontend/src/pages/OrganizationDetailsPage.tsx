import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Upload } from 'lucide-react';
import { useEffect, useState, type ChangeEvent } from 'react';

import { SnbLogo } from '../brand/SnbLogo';
import { SectionCard } from '../components/SectionCard';
import { useAuth } from '../contexts/AuthContext';
import { useNotify } from '../contexts/NotificationContext';
import { api } from '../services/api';
import type { OrganizationSettings } from '../types/api';
import { hasPermission } from '../utils/access';
import { getApiErrorMessage } from '../utils/errors';
import { imageFileToDataUrl } from '../utils/imageFiles';

/** Matches the server's limit for a stored logo or signature. */
const MAX_IMAGE_CHARS = 1_000_000;

const EMPTY_ORG: OrganizationSettings = {
  company_name: '',
  trade_name: '',
  gstin: '',
  pan: '',
  state: 'Tamil Nadu',
  state_code: '33',
  address_line1: '',
  address_line2: '',
  city: '',
  pincode: '',
  phone: '',
  email: '',
  website: '',
  bank_name: '',
  bank_account_no: '',
  bank_ifsc: '',
  bank_branch: '',
  bank2_name: '',
  bank2_account_no: '',
  bank2_ifsc: '',
  bank2_branch: '',
  bank2_account_type: '',
  upi_id: '',
  default_terms: '',
  signature_image: '',
  logo_image: '',
  header_image: '',
  tagline: '',
  registration_no: '',
  branches: '',
  certifications: '',
  bank_account_type: '',
  signatory_name: '',
  signatory_designation: '',
};

/** Empty or a valid IFSC: four letters, a zero, then six letters or digits. */
const isIfsc = (value: string) => /^([A-Z]{4}0[A-Z0-9]{6})?$/.test(value.trim());

const BANK_FORMS = [
  {
    title: 'Bank Account',
    name: 'bank_name',
    accountNo: 'bank_account_no',
    ifsc: 'bank_ifsc',
    branch: 'bank_branch',
    type: 'bank_account_type',
  },
  {
    title: 'Second Bank Account (optional)',
    name: 'bank2_name',
    accountNo: 'bank2_account_no',
    ifsc: 'bank2_ifsc',
    branch: 'bank2_branch',
    type: 'bank2_account_type',
  },
] as const;

export function OrganizationDetailsPage() {
  const { user } = useAuth();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const canEdit = hasPermission(user?.role, 'org_details_edit');

  const { data, isLoading } = useQuery({
    queryKey: ['org-settings'],
    queryFn: api.getOrganizationSettings,
  });

  const [form, setForm] = useState<OrganizationSettings>(EMPTY_ORG);

  useEffect(() => {
    if (data) setForm({ ...EMPTY_ORG, ...data });
  }, [data]);

  const saveMutation = useMutation({
    mutationFn: () => api.updateOrganizationSettings(form),
    onSuccess: (updated) => {
      setForm({ ...EMPTY_ORG, ...updated });
      notify.success('Organization profile saved.');
      void queryClient.invalidateQueries({ queryKey: ['org-settings'] });
    },
    onError: (err) => notify.error(getApiErrorMessage(err, 'Could not update organization details')),
  });

  function handleImageUpload(field: 'signature_image' | 'logo_image' | 'header_image', label: string) {
    return async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) {
        notify.warning(`${label} must be a PNG, JPG or WEBP image.`);
        return;
      }
      try {
        // Large photos are scaled down to print size, so every screen that loads them stays fast.
        const dataUrl = await imageFileToDataUrl(file, 900, 360);
        if (dataUrl.length > MAX_IMAGE_CHARS) {
          notify.warning(`${label} is too detailed. Use a simpler image or a smaller file.`);
          return;
        }
        setForm((prev) => ({ ...prev, [field]: dataUrl }));
      } catch {
        notify.warning(`${label} could not be read. Try another file.`);
      }
    };
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-clay">Settings / Organization</p>
        <h1 className="font-display text-2xl font-bold text-graphite sm:text-3xl">Organization Details</h1>
        <p className="text-sm text-muted">
          Business identity, GSTIN/PAN, address, bank account, UPI, and default terms printed on invoices.
        </p>
      </div>

      <SectionCard title="Business Identity & Statutory Registration">
        {isLoading ? (
          <p className="py-8 text-sm text-muted">Loading organization profile...</p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Legal Business Name *</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.company_name}
                  onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Trade Name</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.trade_name || ''}
                  onChange={(e) => setForm({ ...form, trade_name: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GSTIN</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.gstin || ''}
                  onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm uppercase disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">PAN</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.pan || ''}
                  onChange={(e) => setForm({ ...form, pan: e.target.value.toUpperCase() })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm uppercase disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">State</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">GST State Code</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.state_code}
                  onChange={(e) => setForm({ ...form, state_code: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-graphite">Address Line 1</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.address_line1}
                  onChange={(e) => setForm({ ...form, address_line1: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">City</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Pincode</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.pincode}
                  onChange={(e) => setForm({ ...form, pincode: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Phone</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-graphite">Email</label>
                <input
                  type="email"
                  disabled={!canEdit}
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
              </div>
              {(
                [
                  ['address_line2', 'Address Line 2', 120, 'sm:col-span-2'],
                  ['website', 'Website', 120, ''],
                  ['tagline', 'Tagline / Nature of Business', 150, 'sm:col-span-2'],
                  ['registration_no', 'CIN / Udyam No.', 60, ''],
                  ['branches', 'Branches (letterhead footer)', 200, 'sm:col-span-2'],
                  ['certifications', 'ISO / Certifications', 150, ''],
                ] as const
              ).map(([field, label, max, span]) => (
                <div key={field} className={span}>
                  <label className="mb-1 block text-xs font-bold text-graphite">{label}</label>
                  <input
                    type="text"
                    disabled={!canEdit}
                    maxLength={max}
                    value={form[field] || ''}
                    onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>
              ))}
            </div>

            {BANK_FORMS.map((bank) => {
              const ifsc = form[bank.ifsc] || '';
              return (
                <div key={bank.title} className="border-t border-line pt-4">
                  <h3 className="mb-3 text-sm font-extrabold text-graphite">{bank.title}</h3>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {(
                      [
                        [bank.name, 'Bank Name'],
                        [bank.branch, 'Branch'],
                        [bank.accountNo, 'Account Number'],
                      ] as const
                    ).map(([field, label]) => (
                      <div key={field}>
                        <label htmlFor={field} className="mb-1 block text-xs font-bold text-graphite">{label}</label>
                        <input
                          id={field}
                          type="text"
                          inputMode={label === 'Account Number' ? 'numeric' : undefined}
                          disabled={!canEdit}
                          value={form[field] || ''}
                          onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                          className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                        />
                      </div>
                    ))}
                    <div>
                      <label htmlFor={bank.ifsc} className="mb-1 block text-xs font-bold text-graphite">IFSC Code</label>
                      <input
                        id={bank.ifsc}
                        type="text"
                        disabled={!canEdit}
                        value={ifsc}
                        onChange={(e) => setForm({ ...form, [bank.ifsc]: e.target.value.toUpperCase() })}
                        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm uppercase disabled:bg-slate-100"
                      />
                      {!isIfsc(ifsc) && (
                        <p className="mt-1 text-[11px] font-semibold text-red-700">
                          An IFSC has 11 characters: four letters, a zero, then six more.
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor={bank.type} className="mb-1 block text-xs font-bold text-graphite">Account Type</label>
                      <select
                        id={bank.type}
                        disabled={!canEdit}
                        value={form[bank.type] || ''}
                        onChange={(e) => setForm({ ...form, [bank.type]: e.target.value })}
                        className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                      >
                        <option value="">Not shown</option>
                        <option value="Current">Current</option>
                        <option value="Savings">Savings</option>
                        <option value="Cash Credit">Cash Credit</option>
                        <option value="Overdraft">Overdraft</option>
                      </select>
                    </div>
                  </div>
                </div>
              );
            })}

            <div className="border-t border-line pt-4">
              <h3 className="mb-3 text-sm font-extrabold text-graphite">UPI</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label htmlFor="upi_id" className="mb-1 block text-xs font-bold text-graphite">UPI ID</label>
                  <input
                    id="upi_id"
                    type="text"
                    disabled={!canEdit}
                    value={form.upi_id || ''}
                    onChange={(e) => setForm({ ...form, upi_id: e.target.value })}
                    className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                  />
                </div>
              </div>
              <p className="mt-2 text-xs text-slate-500">With a UPI ID set, the invoice prints a scan-to-pay QR code for the invoice amount.</p>
            </div>

            <div className="border-t border-line pt-4">
              <h3 className="mb-3 text-sm font-extrabold text-graphite">Authorised Signatory</h3>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {(
                  [
                    ['signatory_name', 'Name'],
                    ['signatory_designation', 'Designation'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="mb-1 block text-xs font-bold text-graphite">{label}</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      maxLength={100}
                      value={form[field] || ''}
                      onChange={(e) => setForm({ ...form, [field]: e.target.value })}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 lg:grid-cols-2">
              <div>
                <label htmlFor="default_terms" className="mb-1 block text-xs font-bold text-graphite">Default Terms & Conditions</label>
                <textarea
                  id="default_terms"
                  rows={7}
                  disabled={!canEdit}
                  value={form.default_terms}
                  onChange={(e) => setForm({ ...form, default_terms: e.target.value })}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:bg-slate-100"
                />
                <p className="mt-1 text-[11px] text-muted">Put each term on its own line. They print as a numbered list on every invoice that has no terms of its own.</p>
              </div>

              {(
                [
                  ['logo_image', 'Company Logo', 'The SNB logo prints on invoices, quotations, letters and purchase vouchers. Upload an image only to replace it.'],
                  ['header_image', 'Invoice Header Picture', 'Printed at the right of the invoice header, opposite the logo. Leave it empty to give the company name that space.'],
                  ['signature_image', 'Authorized Signatory Image', 'Printed above Authorised Signatory.'],
                ] as const
              ).map(([field, label, hint]) => (
                <div key={field}>
                  <label className="mb-1 block text-xs font-bold text-graphite">{label}</label>
                  <div className="flex flex-wrap items-center gap-4">
                    {form[field] ? (
                      <img
                        src={form[field] || ''}
                        alt={label}
                        className="h-16 max-w-[220px] rounded-lg border border-line bg-white p-1.5 object-contain"
                      />
                    ) : field === 'logo_image' ? (
                      <span className="inline-flex rounded-lg border border-line bg-white p-3">
                        <SnbLogo className="h-auto w-[160px]" />
                      </span>
                    ) : (
                      <span className="text-xs text-muted">Not uploaded</span>
                    )}
                    {canEdit && (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-white px-3 py-2 text-xs font-bold text-graphite hover:bg-sand/40">
                        <Upload className="h-3.5 w-3.5" />
                        {field === 'logo_image' ? 'Replace logo' : 'Upload PNG/JPG'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleImageUpload(field, label)}
                          className="hidden"
                        />
                      </label>
                    )}
                    {canEdit && form[field] && (
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, [field]: '' }))}
                        className="text-xs font-bold text-muted underline hover:text-graphite"
                      >
                        {field === 'logo_image' ? 'Use the SNB logo' : 'Remove'}
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-muted">{hint}</p>
                </div>
              ))}
            </div>

            {canEdit && (
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={saveMutation.isPending || !form.company_name.trim()}
                  onClick={() => saveMutation.mutate()}
                  className="inline-flex items-center gap-2 rounded-xl bg-clay px-5 py-2.5 text-sm font-bold text-white hover:bg-graphite transition disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  {saveMutation.isPending ? 'Saving...' : 'Save Organization Details'}
                </button>
              </div>
            )}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
