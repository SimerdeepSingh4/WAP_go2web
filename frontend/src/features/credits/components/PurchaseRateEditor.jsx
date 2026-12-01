import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ListFilter, MousePointerClick, Send } from "lucide-react";
import { FormFieldsSkeleton } from "@/components/ui/page-skeletons";
import { creditCategoryNames } from "../lib/creditTransactionDisplay";
import { formatButtonRateInr, parseButtonRateInr } from "../lib/buttonCampaignRate";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCreditRates, useSetBuyerButtonCampaignRate, useSetCreditRate } from "../hooks/useCredits";
import { buttonCampaignRateLabel } from "@/lib/format";
import { toast } from "@/components/ui/toast";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { usePlatformSettings, useUpdatePlatformSettings } from "@/features/admin/hooks/usePlatformSettings";
import { isButtonRatePaisa } from "../../../../../shared/campaignCreditPricing.js";
import "./credit-settings.css";

function RateForm({ label, icon: Icon, price, onChange, onSave, canSave, hint, error, disabled, readOnly = false, isPending, unit = "per credit", required = true, children }) {
  const inputId = useId();
  const message = error || hint;
  return (
    <form className="credit-rate-field" onSubmit={event => {
      event.preventDefault();
      if (canSave) onSave();
    }}>
      <div className="min-w-0">
        <label className="credit-rate-label" htmlFor={inputId}>
          {Icon && <span className="credit-rate-icon"><Icon aria-hidden="true" /></span>}
          <span>{label}</span>
        </label>
        {children}
      </div>
      <div className="credit-rate-controls">
        <div className="credit-rate-input">
          <span aria-hidden="true">₹</span>
          <Input
            id={inputId}
            type="text"
            inputMode="decimal"
            required={required}
            value={price}
            placeholder="0.00"
            aria-invalid={Boolean(error)}
            aria-describedby={message ? `${inputId}-hint ${inputId}-unit` : `${inputId}-unit`}
            onChange={event => onChange(event.target.value)}
            disabled={disabled || readOnly || isPending}
          />
          <span id={`${inputId}-unit`}>{unit}<span className="sr-only"> in INR</span></span>
        </div>
        {!readOnly && (
          <Button type="submit" variant="outline" disabled={!canSave}>
            {isPending ? "Saving…" : "Save rate"}
          </Button>
        )}
      </div>
      {message && <p className={error ? "credit-rate-hint text-destructive" : "credit-rate-hint"} id={`${inputId}-hint`}>{message}</p>}
    </form>
  );
}

function RateField({ buyerId, category, rate, purchaseRateInr, buttonRatePaisa, disabled, readOnly }) {
  const savedPrice = !readOnly && rate?.isDefault ? "" : String(rate?.unitPriceInr ?? "");
  const [price, setPrice] = useState(savedPrice);
  const save = useSetCreditRate();
  const trimmedPrice = price.trim();
  const hasChanges = trimmedPrice !== savedPrice;
  const canSave = Boolean(trimmedPrice && hasChanges && !disabled && !readOnly && !save.isPending);
  const rateHint = !rate ? "No rate set" : rate.isDefault || hasChanges
    ? `${rate.isDefault ? "Seller default" : "Saved rate"} ₹${rate.unitPriceInr} per credit`
    : null;
  return (
    <RateForm label={creditCategoryNames[category]} icon={buyerId ? undefined : category === "CAMPAIGN" ? Send : ListFilter}
      price={price} onChange={setPrice} onSave={() => save.mutate({ buyerId, category, unitPriceInr: trimmedPrice })}
      canSave={canSave} disabled={disabled} readOnly={readOnly} isPending={save.isPending} hint={rateHint}>
      {purchaseRateInr !== undefined && (
        <dl className="credit-rate-purchase-price">
          <dt>Price from Super Admin</dt>
          <dd>{purchaseRateInr == null ? "Unavailable" : `₹${purchaseRateInr} per credit`}</dd>
        </dl>
      )}
      {buttonRatePaisa !== undefined && <p className="credit-rate-hint">{buttonCampaignRateLabel(buttonRatePaisa)}</p>}
    </RateForm>
  );
}

function ButtonCampaignRateForm({ savedRate, defaultRate, icon, hint, emptyHint, disabled, readOnly, isPending, onSave, children }) {
  const [draft, setDraft] = useState(null);
  const price = draft ?? formatButtonRateInr(readOnly ? savedRate ?? defaultRate : savedRate);
  const rate = parseButtonRateInr(price);
  const error = rate !== null && !isButtonRatePaisa(rate) ? "Enter a positive rate with up to two decimal places." : undefined;
  const canSave = !disabled && !readOnly && !isPending && !error && rate !== savedRate;
  return (
    <RateForm label="Button campaigns" icon={icon} unit="per recipient" required={false}
      price={price} onChange={setDraft} onSave={() => onSave(rate, { onSuccess: () => setDraft(null) })}
      canSave={canSave} disabled={disabled} readOnly={readOnly} isPending={isPending} error={error} hint={hint ?? (rate === null ? emptyHint : undefined)}>
      {children}
    </RateForm>
  );
}

function ButtonCampaignRateField({ disabled }) {
  const settings = usePlatformSettings();
  const save = useUpdatePlatformSettings({
    onSuccess: () => toast.add({ title: "Button campaign rate saved", type: "success" }),
    onError: (error) => toast.add({ title: "Could not save the button rate", description: error.message, type: "error" }),
  });
  return (
    <ButtonCampaignRateForm savedRate={settings.data?.settings?.campaignButtonRatePaisa ?? null} icon={MousePointerClick}
      disabled={disabled || !settings.isSuccess} isPending={save.isPending} hint={settings.isPending ? "Loading rate…" : undefined}
      emptyHint="Buyers need a custom rate when the platform rate is blank." onSave={(ratePaisa, options) => save.mutate({ campaignButtonRatePaisa: ratePaisa }, options)}>
      {settings.isError && <p className="credit-rate-hint" role="alert">Rate unavailable. <button type="button" className="underline" onClick={() => settings.refetch()}>Retry</button></p>}
    </ButtonCampaignRateForm>
  );
}

function BuyerButtonCampaignRateField({ buyerId, rate, disabled, readOnly }) {
  const save = useSetBuyerButtonCampaignRate();
  const { overridePaisa, defaultPaisa } = rate;
  const defaultPrice = formatButtonRateInr(defaultPaisa);
  const hint = readOnly
    ? (overridePaisa == null && (defaultPrice ? "Platform default" : "No platform rate set")) || undefined
    : defaultPrice ? `Leave blank to use the platform default of ₹${defaultPrice} per recipient.` : "The platform default is unset.";
  return (
    <ButtonCampaignRateForm savedRate={overridePaisa} defaultRate={defaultPaisa} disabled={disabled} readOnly={readOnly}
      isPending={save.isPending} hint={hint} onSave={(ratePaisa, options) => save.mutate({ buyerId, ratePaisa }, options)} />
  );
}

export function PurchaseRateEditor({ buyerId, disabled, showPurchaseRates = false }) {
  const { user } = useAuth();
  const showButtonRate = !buyerId && user?.role === "Super Admin";
  const query = useCreditRates({ buyerId: buyerId || "default" });
  if (!query.data) return query.isError ? (
    <div className="credit-settings-load">
      <p role="alert">{query.error.message}</p>
      <Button type="button" variant="outline" onClick={() => query.refetch()}>Retry</Button>
    </div>
  ) : (
    <FormFieldsSkeleton count={buyerId || showButtonRate ? 3 : 2} className="py-2" />
  );
  const readOnly = Boolean(disabled || (buyerId && query.data.canEdit === false));
  const managedSeller = buyerId && query.data.canEdit === false ? query.data.seller : null;
  return <div className="credit-rates-list" data-button-rate={showButtonRate || undefined}>
    {buyerId && query.data.canEdit === false && (
      <p className="text-xs text-muted-foreground rounded-lg border border-border bg-muted/40 px-3 py-2">
        {managedSeller
          ? `Managed by ${managedSeller.username} (${managedSeller.role}). View-only access.`
          : "No seller is assigned to this account. View-only access."}
      </p>
    )}
    {Object.keys(creditCategoryNames).map(category => {
      const saved = query.data.rates?.find(rate => rate.category === category);
      const rate = buyerId ? query.data.purchaseRates?.[category] : saved && {
        unitPriceInr: saved.unitPriceInr?.$numberDecimal ?? String(saved.unitPriceInr),
      };
      const purchaseRateInr = showPurchaseRates ? query.data.purchaseRates?.[category]?.unitPriceInr ?? null : undefined;
      const buttonRatePaisa = showPurchaseRates && category === "CAMPAIGN" ? query.data.campaignButtonRatePaisa : undefined;
      return <RateField key={`${buyerId ?? "default"}:${category}:${rate?.unitPriceInr ?? ""}:${Boolean(rate?.isDefault)}`}
        buyerId={buyerId} category={category} rate={rate} purchaseRateInr={purchaseRateInr} buttonRatePaisa={buttonRatePaisa} disabled={disabled} readOnly={readOnly} />;
    })}
    {buyerId && query.data.buttonCampaignRate && (
      <BuyerButtonCampaignRateField key={buyerId} buyerId={buyerId} rate={query.data.buttonCampaignRate} disabled={disabled} readOnly={readOnly} />
    )}
    {showButtonRate && <ButtonCampaignRateField disabled={disabled} />}
  </div>;
}

export default function BuyerPurchaseRatesDialog({ account, onClose, disabled }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Purchase rates for {account.username}</DialogTitle>
          <DialogDescription>Set this buyer’s credit prices and button campaign rate in INR.</DialogDescription>
        </DialogHeader>
        <PurchaseRateEditor buyerId={account._id} disabled={disabled} />
      </DialogContent>
    </Dialog>
  );
}
