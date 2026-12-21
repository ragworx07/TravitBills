import type { BillDispatchDetails } from '../types/api';
import { inputCls, labelCls } from './billing/ui';

/** Form state for the invoice's Ship To, transport, PO date and e-invoice details. */
export interface DispatchForm {
  shipToDifferent: boolean;
  shipping_name: string;
  shipping_address: string;
  shipping_city: string;
  shipping_pincode: string;
  shipping_state: string;
  shipping_gstin: string;
  shipping_phone: string;
  reverse_charge: boolean;
  transport_name: string;
  vehicle_number: string;
  eway_bill_no: string;
  po_date: string;
  irn: string;
  ack_no: string;
  ack_date: string;
  einvoice_qr: string;
}

export const EMPTY_DISPATCH: DispatchForm = {
  shipToDifferent: false,
  shipping_name: '',
  shipping_address: '',
  shipping_city: '',
  shipping_pincode: '',
  shipping_state: '',
  shipping_gstin: '',
  shipping_phone: '',
  reverse_charge: false,
  transport_name: '',
  vehicle_number: '',
  eway_bill_no: '',
  po_date: '',
  irn: '',
  ack_no: '',
  ack_date: '',
  einvoice_qr: '',
};

const blankToUndefined = (value: string) => value.trim() || undefined;

/** True when anything in the fold-out section has been filled in. */
export function hasDispatchDetails(form: DispatchForm) {
  return Boolean(
    form.shipToDifferent ||
      form.transport_name ||
      form.vehicle_number ||
      form.eway_bill_no ||
      form.po_date ||
      form.irn ||
      form.ack_no ||
      form.einvoice_qr,
  );
}

/** Converts the form into API fields. Ship To is only sent when it differs from billing. */
export function dispatchPayload(form: DispatchForm): BillDispatchDetails {
  const ship = form.shipToDifferent;
  const shipText = (v: string) => (ship ? blankToUndefined(v) : undefined);
  return {
    shipping_name: shipText(form.shipping_name),
    shipping_address: shipText(form.shipping_address),
    shipping_city: shipText(form.shipping_city),
    shipping_pincode: shipText(form.shipping_pincode),
    shipping_state: shipText(form.shipping_state),
    shipping_gstin: shipText(form.shipping_gstin.toUpperCase()),
    shipping_phone: shipText(form.shipping_phone),
    reverse_charge: form.reverse_charge,
    transport_name: blankToUndefined(form.transport_name),
    vehicle_number: blankToUndefined(form.vehicle_number.toUpperCase()),
    eway_bill_no: blankToUndefined(form.eway_bill_no),
    po_date: form.po_date || undefined,
    irn: blankToUndefined(form.irn),
    ack_no: blankToUndefined(form.ack_no),
    ack_date: form.ack_date || undefined,
    einvoice_qr: blankToUndefined(form.einvoice_qr),
  };
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  type?: 'text' | 'date';
  placeholder?: string;
  maxLength?: number;
  className?: string;
  onChange: (value: string) => void;
}

function TextField({ id, label, value, type = 'text', placeholder, maxLength, className, onChange }: TextFieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      />
    </div>
  );
}

function SubHeading({ children }: { children: string }) {
  return (
    <p className="pt-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#64748B] sm:col-span-2 lg:col-span-6">{children}</p>
  );
}

/** Transport, PO date, e-invoice and Ship To inputs for the sales invoice (laid out on a 6-column grid). */
export function BillDispatchFields({
  value,
  onChange,
  idSuffix = '',
}: {
  value: DispatchForm;
  onChange: (patch: Partial<DispatchForm>) => void;
  /** Keeps element ids unique when several invoice tabs are open. */
  idSuffix?: string;
}) {
  return (
    <>
      <SubHeading>Transport &amp; order</SubHeading>
      <TextField
        id={`billing-transport${idSuffix}`}
        label="Transport / mode"
        value={value.transport_name}
        maxLength={120}
        placeholder="e.g. Road, transporter name"
        onChange={(v) => onChange({ transport_name: v })}
      />
      <TextField
        id={`billing-vehicle${idSuffix}`}
        label="Vehicle number"
        value={value.vehicle_number}
        maxLength={40}
        placeholder="e.g. TN52AH1072"
        onChange={(v) => onChange({ vehicle_number: v })}
      />
      <TextField
        id={`billing-eway${idSuffix}`}
        label="e-Way bill no."
        value={value.eway_bill_no}
        maxLength={40}
        placeholder="12 digits"
        onChange={(v) => onChange({ eway_bill_no: v })}
      />
      <TextField
        id={`billing-po-date${idSuffix}`}
        label="PO date"
        type="date"
        value={value.po_date}
        onChange={(v) => onChange({ po_date: v })}
      />

      <SubHeading>e-Invoice (only if your business is registered for e-invoicing)</SubHeading>
      <TextField
        id={`billing-irn${idSuffix}`}
        label="IRN"
        value={value.irn}
        maxLength={80}
        placeholder="64-character Invoice Reference Number"
        className="sm:col-span-2 lg:col-span-3"
        onChange={(v) => onChange({ irn: v.trim() })}
      />
      <TextField
        id={`billing-ack-no${idSuffix}`}
        label="Ack. no."
        value={value.ack_no}
        maxLength={40}
        onChange={(v) => onChange({ ack_no: v })}
      />
      <TextField
        id={`billing-ack-date${idSuffix}`}
        label="Ack. date"
        type="date"
        value={value.ack_date}
        onChange={(v) => onChange({ ack_date: v })}
      />
      <div className="sm:col-span-2 lg:col-span-6">
        <label htmlFor={`billing-einvoice-qr${idSuffix}`} className={labelCls}>
          Signed QR code text from the e-invoice portal
        </label>
        <textarea
          id={`billing-einvoice-qr${idSuffix}`}
          rows={2}
          maxLength={4000}
          value={value.einvoice_qr}
          onChange={(e) => onChange({ einvoice_qr: e.target.value.trim() })}
          placeholder="Paste the SignedQRCode value; the invoice prints it as a QR code"
          className={`${inputCls} h-auto py-2 font-mono text-[11.5px]`}
        />
      </div>

      <SubHeading>Ship to</SubHeading>
      <label className="flex items-center gap-2 text-[12.5px] font-medium text-[#334155] sm:col-span-2 lg:col-span-6">
        <input
          type="checkbox"
          checked={value.shipToDifferent}
          onChange={(e) => onChange({ shipToDifferent: e.target.checked })}
          className="h-4 w-4 rounded-[3px] border-[#CBD3DF] accent-[#1E3A8A]"
        />
        Ship to a different address (otherwise the invoice uses the billing address)
      </label>

      {value.shipToDifferent && (
        <>
          <TextField
            id="ship-name"
            label="Consignee name"
            value={value.shipping_name}
            maxLength={150}
            className="sm:col-span-2"
            onChange={(v) => onChange({ shipping_name: v })}
          />
          <TextField
            id="ship-address"
            label="Ship to address"
            value={value.shipping_address}
            maxLength={255}
            className="sm:col-span-2 lg:col-span-4"
            onChange={(v) => onChange({ shipping_address: v })}
          />
          <TextField
            id="ship-city"
            label="City"
            value={value.shipping_city}
            maxLength={120}
            onChange={(v) => onChange({ shipping_city: v })}
          />
          <TextField
            id="ship-pincode"
            label="PIN code"
            value={value.shipping_pincode}
            maxLength={12}
            onChange={(v) => onChange({ shipping_pincode: v })}
          />
          <TextField
            id="ship-state"
            label="State"
            value={value.shipping_state}
            maxLength={80}
            placeholder="e.g. Tamil Nadu"
            onChange={(v) => onChange({ shipping_state: v })}
          />
          <TextField
            id="ship-gstin"
            label="Consignee GSTIN"
            value={value.shipping_gstin}
            maxLength={30}
            placeholder="Optional"
            onChange={(v) => onChange({ shipping_gstin: v })}
          />
          <TextField
            id="ship-phone"
            label="Contact phone"
            value={value.shipping_phone}
            maxLength={30}
            placeholder="Optional"
            className="sm:col-span-2"
            onChange={(v) => onChange({ shipping_phone: v })}
          />
        </>
      )}
    </>
  );
}
