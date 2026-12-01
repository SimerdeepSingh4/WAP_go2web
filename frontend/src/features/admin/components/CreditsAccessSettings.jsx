import { Link } from "react-router";
import { ArrowRight, CalendarClock, Coins, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const EXPIRY_UNITS = [["years", "Years"], ["months", "Months"], ["days", "Days"], ["never", "Never"]];
const EXPIRY_PRESETS = [
  { label: "6 months", value: 6, unit: "months" },
  { label: "1 year", value: 1, unit: "years" },
  { label: "2 years", value: 2, unit: "years" },
  { label: "3 years", value: 3, unit: "years" },
  { label: "Never", value: 0, unit: "never" },
];

function CreditSection({ id, title, icon: Icon, children }) {
  return (
    <section className="admin-credit-section" aria-labelledby={id}>
      <div className="admin-credit-section-heading">
        <span className="portal-settings-card-icon"><Icon aria-hidden="true" /></span>
        <h3 id={id}>{title}</h3>
      </div>
      <div className="admin-credit-group">{children}</div>
    </section>
  );
}

function WalletSwitch({ id, label, description, checked, onChange }) {
  return (
    <label className="admin-credit-setting admin-credit-toggle" htmlFor={id}>
      <span className="admin-credit-copy">
        <span className="portal-field-label">{label}</span>
        <small id={`${id}-description`} className="portal-field-hint">{description}</small>
      </span>
      <input id={id} type="checkbox" role="switch" checked={Boolean(checked)} onChange={(event) => onChange(event.target.checked)} aria-describedby={`${id}-description`} className="portal-toggle" />
    </label>
  );
}

export default function CreditsAccessSettings({ settings, errors, updateSetting, changeExpiry }) {
  const { accountExpiryValue, accountExpiryUnit, lowBalanceThreshold, autoRefundEnabled, strictOverdraftProtection } = settings;
  const neverExpires = accountExpiryUnit === "never";
  return (
    <div className="admin-credit-settings">
      <CreditSection id="settings-credit-pricing" title="Pricing" icon={Coins}>
        <div className="admin-credit-setting">
          <div className="admin-credit-copy">
            <span className="portal-field-label">Default selling rates</span>
            <p className="portal-field-hint">Prices for Campaign Credits and Number Filtering Credits.</p>
          </div>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/admin/credits?tab=rates" />}>
            Open selling rates <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </CreditSection>

      <CreditSection id="settings-wallet-policies" title="Wallet policies" icon={ShieldCheck}>
        <div className="admin-credit-setting">
          <div className="admin-credit-copy">
            <label className="portal-field-label" htmlFor="low-balance">Low balance warning</label>
            <p className="portal-field-hint" id="low-balance-hint">Show a warning below this credit balance.</p>
            {errors.lowBalanceThreshold && <p id="low-balance-error" className="portal-field-error" role="alert">{errors.lowBalanceThreshold}</p>}
          </div>
          <div className="admin-credit-amount" data-invalid={Boolean(errors.lowBalanceThreshold)}>
            <Input id="low-balance" type="number" min={0} step={1} value={lowBalanceThreshold}
              aria-invalid={Boolean(errors.lowBalanceThreshold)} aria-describedby={`low-balance-unit low-balance-hint${errors.lowBalanceThreshold ? " low-balance-error" : ""}`}
              onChange={(event) => updateSetting("lowBalanceThreshold", event.target.value === "" ? "" : Number(event.target.value))} />
            <span id="low-balance-unit">credits</span>
          </div>
        </div>
        <WalletSwitch id="auto-refund" label="Refund failed messages" description="Return credits for invalid numbers or failed deliveries." checked={autoRefundEnabled} onChange={(value) => updateSetting("autoRefundEnabled", value)} />
        <WalletSwitch id="overdraft-protection" label="Prevent negative balances" description="Require enough credits to submit or process a campaign." checked={strictOverdraftProtection} onChange={(value) => updateSetting("strictOverdraftProtection", value)} />
      </CreditSection>

      <CreditSection id="settings-account-expiry" title="Account expiry" icon={CalendarClock}>
        <div className="admin-credit-setting">
          <div className="admin-credit-copy">
            <label className="portal-field-label" htmlFor="account-expiry-value">Default access period</label>
            <p className="portal-field-hint" id="account-expiry-hint">Choose a duration, or set it to Never. A duration of 0 also keeps access open.</p>
            {errors.accountExpiryValue && <p id="account-expiry-error" className="portal-field-error" role="alert">{errors.accountExpiryValue}</p>}
          </div>
          <div className="portal-field admin-credit-duration">
            <Input id="account-expiry-value" type="number" min={0} step="any" disabled={neverExpires} value={neverExpires ? "" : accountExpiryValue ?? ""}
              placeholder={neverExpires ? "No expiry" : "Duration"} aria-invalid={Boolean(errors.accountExpiryValue)} aria-describedby={`account-expiry-hint${errors.accountExpiryValue ? " account-expiry-error" : ""}`}
              onChange={(event) => changeExpiry(event.target.value === "" ? "" : Number(event.target.value), accountExpiryUnit)} />
            <select aria-label="Account expiry unit" value={accountExpiryUnit} onChange={(event) => changeExpiry(accountExpiryValue, event.target.value)}>
              {EXPIRY_UNITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        <div className="admin-credit-presets" role="group" aria-label="Expiry presets">
          {EXPIRY_PRESETS.map(({ label, value, unit }) => (
            <button key={unit + value} type="button" aria-pressed={accountExpiryUnit === unit && (neverExpires || Number(accountExpiryValue) === value)} onClick={() => changeExpiry(value, unit)}>{label}</button>
          ))}
        </div>
      </CreditSection>
    </div>
  );
}
