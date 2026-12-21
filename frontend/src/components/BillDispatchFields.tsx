import type { BillDispatchDetails } from '../types/api';

/** Form state for the invoice's Ship To, reverse charge and transport details. */
export interface DispatchForm {
  shipToDifferent: boolean;
  shipping_name: string;
  shipping_address: string;
  shipping_city: string;
  shipping_pincode: string;
  shipping_state: string;
  shipping_gstin: string;
  reverse_charge: boolean;
  transport_name: string;
  vehicle_number: string;
  eway_bill_no: string;
}

export const EMPTY_DISPATCH: DispatchForm = {
  shipToDifferent: false,
  shipping_name: '',
  shipping_address: '',
  shipping_city: '',
  shipping_pincode: '',
  shipping_state: '',
  shipping_gstin: '',
  reverse_charge: false,
  transport_name: '',
  vehicle_number: '',
  eway_bill_no: '',
};

const blankToUndefined = (value: string) => value.trim() || undefined;

/** Converts the form into API fields. Ship To is only sent when it differs from billing. */
export function dispatchPayload(form: DispatchForm): BillDispatchDetails {
  const ship = form.shipToDifferent;
  return {
    shipping_name: ship ? blankToUndefined(form.shipping_name) : undefined,
    shipping_address: ship ? blankToUndefined(form.shipping_address) : undefined,
    shipping_city: ship ? blankToUndefined(form.shipping_city) : undefined,
    shipping_pincode: ship ? blankToUndefined(form.shipping_pincode) : undefined,
    shipping_state: ship ? blankToUndefined(form.shipping_state) : undefined,
    shipping_gstin: ship ? blankToUndefined(form.shipping_gstin.toUpperCase()) : undefined,
    reverse_charge: form.reverse_charge,
    transport_name: blankToUndefined(form.transport_name),
    vehicle_number: blankToUndefined(form.vehicle_number.toUpperCase()),
    eway_bill_no: blankToUndefined(form.eway_bill_no),
  };
}

const labelCls = 'mb-1 block text-[11.5px] font-semibold text-[#475569]';
const inputCls = 'h-[36px] w-full rounded-[9px] border border-[#E2E8F0] bg-white px-2.5 text-[12.5px]';

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  className?: string;
  onChange: (value: string) => void;
}

function TextField({ id, label, value, placeholder, maxLength, className, onChange }: TextFieldProps) {
  return (
    <div className={className}>
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      />
    </div>
  );
}

/** Transport, reverse charge and Ship To inputs shown in the billing form's extra options. */
export function BillDispatchFields({
  value,
  onChange,
}: {
  value: DispatchForm;
  onChange: (patch: Partial<DispatchForm>) => void;
}) {
  return (
    <>
      <TextField
        id="billing-transport"
        label="Transport Name"
        value={value.transport_name}
        maxLength={120}
        placeholder="Optional"
        onChange={(v) => onChange({ transport_name: v })}
      />
      <TextField
        id="billing-vehicle"
        label="Vehicle Number"
        value={value.vehicle_number}
        maxLength={40}
        placeholder="e.g. TN52AH1072"
        onChange={(v) => onChange({ vehicle_number: v })}
      />
      <TextField
        id="billing-eway"
        label="e-Way Bill No."
        value={value.eway_bill_no}
        maxLength={40}
        placeholder="Optional"
        onChange={(v) => onChange({ eway_bill_no: v })}
      />
      <div>
        <label htmlFor="billing-reverse-charge" className={labelCls}>
          Reverse Charge
        </label>
        <select
          id="billing-reverse-charge"
          value={value.reverse_charge ? 'yes' : 'no'}
          onChange={(e) => onChange({ reverse_charge: e.target.value === 'yes' })}
          className={inputCls}
        >
          <option value="no">No</option>
          <option value="yes">Yes</option>
        </select>
      </div>

      <label className="flex items-center gap-2 text-[12px] font-semibold text-[#334155] sm:col-span-2 lg:col-span-4">
        <input
          type="checkbox"
          checked={value.shipToDifferent}
          onChange={(e) => onChange({ shipToDifferent: e.target.checked })}
          className="h-4 w-4 rounded border-[#CBD5E1]"
        />
        Ship to a different address (otherwise the invoice uses the billing address)
      </label>

      {value.shipToDifferent && (
        <>
          <TextField
            id="ship-name"
            label="Consignee Name"
            value={value.shipping_name}
            maxLength={150}
            onChange={(v) => onChange({ shipping_name: v })}
          />
          <TextField
            id="ship-address"
            label="Ship To Address"
            value={value.shipping_address}
            maxLength={255}
            className="sm:col-span-2 lg:col-span-3"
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
            label="PIN Code"
            value={value.shipping_pincode}
            maxLength={12}
            onChange={(v) => onChange({ shipping_pincode: v })}
          />
          <TextField
            id="ship-state"
            label="State"
            value={value.shipping_state}
            maxLength={80}
            placeholder="e.g. 33-Tamil Nadu"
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
        </>
      )}
    </>
  );
}
