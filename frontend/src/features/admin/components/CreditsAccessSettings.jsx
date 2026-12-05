import { useState } from "react";
import { Link } from "react-router";
import { ArrowRight, CalendarClock, Coins, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ACCOUNT_EXPIRY_LIMITS, isAccountExpiryValue } from "../../../../../shared/accountExpiry.js";

const EXPIRY_UNITS = [["years", "Years"], ["months", "Months"], ["days", "Days"]];
const EXPIRY_PRESETS = [
  { label: "6 months", value: 6, unit: "months" },
  { label: "1 year", value: 1, unit: "years" },
  { label: "2 years", value: 2, unit: "years" },
  { label: "3 years", value: 3, unit: "years" },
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

export default function CreditsAccessSettings({ settings, errors, updateSetting, changeExpiry, expiryError }) {
  const { accountExpiryValue, accountExpiryUnit, lowBalanceThreshold, autoRefundEnabled, strictOverdraftProtection } = settings;
  const neverExpires = accountExpiryUnit === "never";
  const maxDuration = ACCOUNT_EXPIRY_LIMITS[accountExpiryUnit];
  const [rejectedDuration, setRejectedDuration] = useState(false);
  const durationError = rejectedDuration ? `Use up to ${maxDuration?.toLocaleString()} ${accountExpiryUnit}, in whole numbers.` : expiryError;

  function selectExpiry(value, unit) {
    setRejectedDuration(false);
    changeExpiry(value, unit);
  }

  function editDuration(event) {
    const text = event.target.value;
    if (text.length > String(maxDuration).length || !/^\d*$/.test(text)) {
      setRejectedDuration(true);
      return;
    }
    selectExpiry(text === "" ? "" : Number(text), accountExpiryUnit);
  }

  function selectUnit(event) {
    const unit = event.target.value;
    const value = isAccountExpiryValue(accountExpiryValue, unit) ? accountExpiryValue : "";
    selectExpiry(value, unit);
  }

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
        <div className="admin-credit-expiry">
          <div className="admin-credit-copy">
            <span className="portal-field-label" id="account-expiry-mode-label">Default access period</span>
            <p className="portal-field-hint" id="account-expiry-hint">Applies when a new account is created without an expiry date.</p>
          </div>
          <fieldset className="admin-credit-expiry-modes" aria-labelledby="account-expiry-mode-label" aria-describedby="account-expiry-hint">
            <label>
              <input type="radio" name="account-expiry-mode" checked={!neverExpires} onChange={() => selectExpiry("", "years")} />
              Set a duration
            </label>
            <label>
              <input type="radio" name="account-expiry-mode" checked={neverExpires} onChange={() => selectExpiry(0, "never")} />
              Never expires
            </label>
          </fieldset>
          {!neverExpires && (
            <div className="admin-credit-expiry-duration">
              <div className="portal-field">
                <label htmlFor="account-expiry-value">Duration</label>
                <div className="admin-credit-duration">
                  <Input id="account-expiry-value" type="text" inputMode="numeric" value={accountExpiryValue ?? ""} placeholder="Enter a number"
                    aria-invalid={Boolean(expiryError)} aria-describedby={durationError ? "account-expiry-error" : "account-expiry-range"}
                    onChange={editDuration} />
                  <select aria-label="Duration unit" value={accountExpiryUnit} onChange={selectUnit}>
                    {EXPIRY_UNITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                {durationError
                  ? <p id="account-expiry-error" className="portal-field-error" role="alert">{durationError}</p>
                  : <p id="account-expiry-range" className="portal-field-hint">Up to {maxDuration?.toLocaleString()} {accountExpiryUnit}.</p>}
              </div>
              <div className="admin-credit-expiry-quick-picks">
                <span className="portal-field-label" id="account-expiry-presets">Presets</span>
                <div className="admin-credit-presets" role="group" aria-labelledby="account-expiry-presets">
                  {EXPIRY_PRESETS.map(({ label, value, unit }) => (
                    <button key={label} type="button" aria-pressed={accountExpiryUnit === unit && accountExpiryValue === value} onClick={() => selectExpiry(value, unit)}>{label}</button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </CreditSection>
    </div>
  );
}
