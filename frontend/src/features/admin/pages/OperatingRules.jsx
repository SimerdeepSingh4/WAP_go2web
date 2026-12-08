import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Laptop, Smartphone, Tablet, Clock, SlidersHorizontal, RotateCcw,
  Save, Coins, CheckCircle2, LogOut, RefreshCw,
  MonitorSmartphone, ShieldCheck, CircleDot, Palette,
} from "lucide-react";
import ResellerBrandingSettings from "@/features/branding/components/ResellerBrandingSettings";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import OperatingTimePicker from "../components/OperatingTimePicker";
import { validateOperatingWindow } from "../lib/operatingTime";
import { getSessions, logoutSession } from "@/features/auth/services/auth.api.js";
import { useAuth } from "@/features/auth/hooks/useAuth";
import { dateTime } from "../../../lib/format";
import { CampaignMediaSettings } from "../components/MediaUploadLimits";
import CreditsAccessSettings from "../components/CreditsAccessSettings";
import DashboardAnnouncementSettings from "../components/DashboardAnnouncementSettings";
import { usePlatformSettings, useUpdatePlatformSettings } from "../hooks/usePlatformSettings";
import { ACCOUNT_EXPIRY_LIMITS, isAccountExpiryValue } from "../../../../../shared/accountExpiry.js";
import "./operating-rules.css";

const STORAGE_KEY = "admin_platform_settings";
const DEFAULT_SETTINGS = {
  dailyCampaignLimit: 5,
  startTime: "09:00", endTime: "19:00", outOfWindowBehavior: "queue",
  maxAllowedDevices: 3, deviceEvictionStrategy: "fifo",
  lowBalanceThreshold: 500,
  accountExpiryValue: 2, accountExpiryUnit: "years",
  autoRefundEnabled: true, strictOverdraftProtection: true,
};
const TABS = [
  { id: "campaigns", short: "Campaigns", long: "", title: "Campaign settings", icon: Clock },
  { id: "billing", short: "Credits", long: " & access", title: "Credits & access", icon: Coins },
  { id: "devices", short: "Devices", long: " & sessions", title: "Devices & sessions", icon: MonitorSmartphone },
  { id: "branding", short: "Branding", long: "", title: "Platform branding", icon: Palette },
  { id: "announcement", short: "Announcement", long: "", title: "Dashboard announcement", icon: CircleDot },
];
const FIELD_META = {
  dailyCampaignLimit: ["campaigns", "daily-limit"],
  sendingWindow: ["campaigns", "start-time"],
  maxAllowedDevices: ["devices", "device-limit"],
  lowBalanceThreshold: ["billing", "low-balance"],
  accountExpiryValue: ["billing", "account-expiry-value"],
};

function readSettings() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...DEFAULT_SETTINGS };
    const savedSettings = { ...parsed };
    savedSettings.accountExpiryValue ??= parsed.creditExpiryValue ?? DEFAULT_SETTINGS.accountExpiryValue;
    savedSettings.accountExpiryUnit ??= parsed.creditExpiryUnit ?? DEFAULT_SETTINGS.accountExpiryUnit;
    delete savedSettings.defaultRatePerMsg;
    delete savedSettings.creditExpiryValue;
    delete savedSettings.creditExpiryUnit;
    delete savedSettings.creditExpiryYears;
    delete savedSettings.accountExpiryYears;
    delete savedSettings.maxRecipientsPerCampaign;
    return { ...DEFAULT_SETTINGS, ...savedSettings };
  } catch { return { ...DEFAULT_SETTINGS }; }
}

function parseDeviceDetails(userAgent = "") {
  const ua = String(userAgent || "").toLowerCase();
  let browser = "Web browser";
  if (/edg(e|a|ios)?\//.test(ua)) browser = "Microsoft Edge";
  else if (/opr\/|opera|opios\//.test(ua)) browser = "Opera";
  else if (ua.includes("samsungbrowser")) browser = "Samsung Internet";
  else if (/firefox|fxios/.test(ua)) browser = "Mozilla Firefox";
  else if (/chrome|crios/.test(ua)) browser = "Google Chrome";
  else if (ua.includes("safari")) browser = "Apple Safari";

  let os = "Unknown device";
  let type = "desktop";
  if (ua.includes("ipad")) { os = "iPad"; type = "tablet"; }
  else if (ua.includes("iphone") || ua.includes("ipod")) { os = "iPhone"; type = "mobile"; }
  else if (ua.includes("android")) { type = ua.includes("mobile") ? "mobile" : "tablet"; os = type === "tablet" ? "Android tablet" : "Android"; }
  else if (ua.includes("windows")) os = "Windows";
  else if (/macintosh|mac os/.test(ua)) os = "macOS";
  else if (ua.includes("linux")) os = "Linux";
  return { type, label: `${browser} on ${os}` };
}

function SettingsCard({ title, description, icon: Icon, children, action }) {
  return (
    <Card className="portal-card portal-settings-card">
      <div className="portal-card-heading">
        <span className="portal-settings-card-icon"><Icon aria-hidden="true" /></span>
        <div><h3>{title}</h3><p>{description}</p></div>{action}
      </div>
      <div className="portal-settings-card-body">{children}</div>
    </Card>
  );
}

function NumberField({ id, label, hint, error, value, onChange, ...props }) {
  return <div className="portal-field">
    <label htmlFor={id}>{label}</label>
    <Input id={id} type="number" value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? "" : Number(event.target.value))} aria-invalid={Boolean(error)} aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`} {...props} />
    <p id={`${id}-hint`} className="portal-field-hint">{hint}</p>
    {error && <p id={`${id}-error`} className="portal-field-error" role="alert">{error}</p>}
  </div>;
}

function ChoiceGroup({ legend, name, value, onChange, choices }) {
  return <fieldset className="portal-choice-group"><legend>{legend}</legend>
    {choices.map((choice) => <label key={choice.value} className="portal-choice">
      <input type="radio" name={name} value={choice.value} checked={value === choice.value} onChange={() => onChange(choice.value)} />
      <span><strong>{choice.label}</strong><small>{choice.description}</small></span>
    </label>)}
  </fieldset>;
}

function validateSettings(settings) {
  const errors = {};
  const integer = (value, min, max = Infinity) => value !== "" && Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max;
  if (!integer(settings.dailyCampaignLimit, 1, 500)) errors.dailyCampaignLimit = "Enter a whole number from 1 to 500.";
  if (!/^\d{2}:\d{2}$/.test(settings.startTime) || !/^\d{2}:\d{2}$/.test(settings.endTime)) errors.sendingWindow = "Choose a valid start and end time.";
  else {
    const windowError = validateOperatingWindow(settings.startTime, settings.endTime);
    if (windowError) errors.sendingWindow = windowError;
  }
  if (!integer(settings.maxAllowedDevices, 1, 5)) errors.maxAllowedDevices = "Choose between 1 and 5 devices.";
  if (!integer(settings.lowBalanceThreshold, 0)) errors.lowBalanceThreshold = "Enter a whole number of 0 or more.";
  return errors;
}

export default function OperatingRules() {
  const { logoutAll } = useAuth();
  const [localSettings, setSavedSettings] = useState(readSettings);
  const [draft, setSettings] = useState(null);
  const platformSettingsQuery = usePlatformSettings();
  const savedSettings = { ...localSettings, ...platformSettingsQuery.data?.settings };
  delete savedSettings.defaultRatePerMsg;
  if (savedSettings.accountExpiryValue === 0 || savedSettings.accountExpiryUnit === "never") {
    savedSettings.accountExpiryValue = 0;
    savedSettings.accountExpiryUnit = "never";
  }
  const draftSettings = draft ?? {};
  const settings = { ...savedSettings, ...draftSettings };
  const [activeTab, setActiveTab] = useState("campaigns");
  const activeSection = TABS.find((tab) => tab.id === activeTab);
  const [resetKey, setResetKey] = useState(0);
  const [showErrors, setShowErrors] = useState(false);
  const [focusField, setFocusField] = useState(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");
  const dirty = Object.entries(draftSettings).some(([key, value]) => value !== savedSettings[key]);
  const expiryChanged = settings.accountExpiryValue !== savedSettings.accountExpiryValue || settings.accountExpiryUnit !== savedSettings.accountExpiryUnit;
  const { accountExpiryValue, accountExpiryUnit } = settings;
  const expiryError = accountExpiryUnit !== "never" && (accountExpiryValue === 0 || !isAccountExpiryValue(accountExpiryValue, accountExpiryUnit))
    ? `Enter a whole number from 1 to ${ACCOUNT_EXPIRY_LIMITS[accountExpiryUnit]?.toLocaleString()}.`
    : "";
  const validation = validateSettings(settings);
  if (expiryChanged && expiryError) validation.accountExpiryValue = expiryError;
  const errors = showErrors ? validation : {};
  const sendingError = validation.sendingWindow;
  const updateSetting = (key, value) => { setSettings((previous) => ({ ...previous, [key]: value })); setSaveNotice(""); };

  const updatePlatformMutation = useUpdatePlatformSettings();

  useEffect(() => {
    if (!focusField) return;
    const frame = requestAnimationFrame(() => {
      (document.getElementById(focusField) || document.getElementById(`operating-panel-${activeTab}`))?.focus();
      setFocusField(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTab, focusField]);

  const sessionsQuery = useQuery({
    queryKey: ["activeSessions"], queryFn: getSessions,
    enabled: activeTab === "devices", refetchInterval: activeTab === "devices" ? 5000 : false,
  });
  const disconnectMutation = useMutation({
    mutationFn: logoutSession,
    onSuccess: () => { sessionsQuery.refetch(); toast.add({ title: "Device disconnected", type: "success" }); },
    onError: (error) => toast.add({ title: "Could not disconnect device", description: error?.response?.data?.message || error?.message, type: "error" }),
  });
  const logoutAllMutation = useMutation({
    mutationFn: logoutAll,
    onError: (error) => toast.add({ title: "Could not sign out devices", description: error?.response?.data?.message || error?.message, type: "error" }),
  });
  const activeSessions = sessionsQuery.data?.sessions || [];
  const activeCount = sessionsQuery.data?.activeCount ?? activeSessions.length;

  async function handleSave(event) {
    event.preventDefault();
    if (!dirty || updatePlatformMutation.isPending) return;
    const firstError = Object.keys(validation)[0];
    if (firstError) {
      setShowErrors(true);
      setActiveTab(FIELD_META[firstError][0]);
      setFocusField(FIELD_META[firstError][1]);
      setSaveNotice("Check the highlighted fields before saving.");
      return;
    }
    const changes = Object.fromEntries(Object.entries(draftSettings).filter(([key, value]) => value !== savedSettings[key]));
    for (const key of ["dailyCampaignLimit", "maxAllowedDevices", "lowBalanceThreshold"]) {
      if (Object.hasOwn(changes, key)) changes[key] = Number(changes[key]);
    }
    if (expiryChanged) {
      changes.accountExpiryUnit = accountExpiryUnit;
      changes.accountExpiryValue = accountExpiryValue;
    }
    try {
      const result = await updatePlatformMutation.mutateAsync(changes);
      const saved = { ...savedSettings, ...result.settings };
      delete saved.defaultRatePerMsg;
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Server settings remain available. */ }
      setSettings((current) => current === draft ? null : current);
      setSavedSettings(saved); setShowErrors(false);
      setSaveNotice("Changes saved successfully.");
      toast.add({ title: "Preferences saved", description: "Platform preferences and limits saved.", type: "success" });
    } catch (err) {
      setSaveNotice("Could not save settings.");
      toast.add({ title: "Could not save preferences", description: err?.response?.data?.message || err?.message || "Check network connection.", type: "error" });
    }
  }

  function handleReset() {
    setSettings({ ...DEFAULT_SETTINGS }); setResetKey((key) => key + 1); setShowErrors(false);
    const alreadyDefault = Object.entries(DEFAULT_SETTINGS).every(([key, value]) => savedSettings[key] === value);
    setSaveNotice(alreadyDefault ? "Default preferences restored." : "Defaults restored. Save changes to keep them.");
  }

  function changeExpiry(value, unit) {
    setSettings((previous) => ({ ...previous, accountExpiryValue: value, accountExpiryUnit: unit }));
    setSaveNotice("");
  }

  function onTabKeyDown(event, index) {
    let next;
    if (["ArrowRight", "ArrowDown"].includes(event.key)) next = (index + 1) % TABS.length;
    else if (["ArrowLeft", "ArrowUp"].includes(event.key)) next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    else return;
    event.preventDefault(); setActiveTab(TABS[next].id);
    document.getElementById(`operating-tab-${TABS[next].id}`)?.focus();
  }

  return (
    <div className="portal-settings admin-settings">
      <header className="portal-page-heading">
        <div className="portal-heading-copy"><h1>Settings</h1><p>Manage platform-wide campaign rules, credit policies, device access, and branding.</p></div>
      </header>
      <div role="tablist" aria-label="Settings categories" className="portal-settings-tabs">
        {TABS.map((tab, index) => (
          <button key={tab.id} id={`operating-tab-${tab.id}`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls={`operating-panel-${tab.id}`} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => setActiveTab(tab.id)} onKeyDown={(event) => onTabKeyDown(event, index)} className="portal-settings-tab">
            <tab.icon aria-hidden="true" />
            <span>{tab.short}<span className="portal-tab-long">{tab.long}</span></span>
          </button>
        ))}
      </div>
      {TABS.filter((tab) => tab.id !== activeTab).map((tab) => <div key={tab.id} id={`operating-panel-${tab.id}`} role="tabpanel" aria-labelledby={`operating-tab-${tab.id}`} hidden />)}

      <section id={`operating-panel-${activeTab}`} role="tabpanel" aria-labelledby={`operating-tab-${activeTab}`} tabIndex={0} className="portal-settings-panel">
        <div className="portal-settings-panel-intro"><h2>{activeSection.title}</h2></div>
        {activeTab === "announcement" ? <DashboardAnnouncementSettings /> : activeTab === "branding" ? <ResellerBrandingSettings /> : (
          <form aria-label="Platform settings" className="admin-settings-form" noValidate onSubmit={handleSave}>

            {activeTab === "campaigns" && (
              <SettingsCard title="Submission limits and sending hours" description="Sending hours use India Standard Time (IST)." icon={SlidersHorizontal}>
                <div className="portal-settings-columns admin-settings-fields">
                  <NumberField id="daily-limit" label="Daily campaigns per account" hint="Maximum campaigns an account can create per calendar day." min={1} max={500} step={1} value={settings.dailyCampaignLimit} onChange={(value) => updateSetting("dailyCampaignLimit", value)} error={errors.dailyCampaignLimit} />
                  <div className="portal-field">
                    <div key={resetKey} className="portal-time-grid">
                      <OperatingTimePicker id="start-time" label="Start time" value={settings.startTime} onChange={(value) => updateSetting("startTime", value)} invalid={Boolean(sendingError)} />
                      <OperatingTimePicker id="end-time" label="End time" value={settings.endTime} onChange={(value) => updateSetting("endTime", value)} invalid={Boolean(sendingError)} />
                    </div>
                    {sendingError && <p role="alert" className="portal-field-error">{sendingError}</p>}
                    <ChoiceGroup legend="Outside sending hours" name="sending-behavior" value={settings.outOfWindowBehavior} onChange={(value) => updateSetting("outOfWindowBehavior", value)} choices={[
                      { value: "queue", label: "Hold until the next window", description: "Keep the campaign pending until sending hours begin." },
                      { value: "reject", label: "Ask users to try later", description: "Reject campaigns with a send time outside the window." },
                    ]} />
                  </div>
                </div>
              </SettingsCard>
            )}

            {activeTab === "devices" && <div className="portal-settings-columns">
              <SettingsCard title="Device limits" description="Choose how accounts handle concurrent logins." icon={ShieldCheck}>
                <div className="portal-field"><span id="device-limit-label" className="portal-field-label">Maximum signed-in devices</span>
                  <div id="device-limit" tabIndex={-1} role="group" aria-labelledby="device-limit-label" className="portal-device-options">
                    {[1, 2, 3, 4, 5].map((count) => <button key={count} type="button" aria-pressed={Number(settings.maxAllowedDevices) === count} onClick={() => updateSetting("maxAllowedDevices", count)} className="portal-device-option"><strong>{count}</strong><span>{count === 1 ? "device" : "devices"}</span></button>)}
                  </div>
                  <p className="portal-field-hint">Count each signed-in session, such as a work laptop or personal phone.</p>
                  {errors.maxAllowedDevices && <p role="alert" className="portal-field-error">{errors.maxAllowedDevices}</p>}
                </div>
                <ChoiceGroup legend="When the limit is reached" name="device-strategy" value={settings.deviceEvictionStrategy} onChange={(value) => updateSetting("deviceEvictionStrategy", value)} choices={[
                  { value: "fifo", label: "Sign out the oldest device", description: "Allow the new login and end the oldest session." },
                  { value: "block", label: "Block the new login", description: "Ask the user to sign out from an existing device first." },
                ]} />
              </SettingsCard>

              <SettingsCard title={`Signed-in devices${sessionsQuery.data ? ` (${activeCount})` : ""}`} description="Your account sessions · refreshes every 5 seconds." icon={MonitorSmartphone} action={<Button type="button" variant="ghost" size="sm" aria-label="Refresh signed-in devices" onClick={() => sessionsQuery.refetch()} disabled={sessionsQuery.isFetching}><RefreshCw aria-hidden="true" className={sessionsQuery.isFetching ? "animate-spin motion-reduce:animate-none" : ""} /></Button>}>
                {sessionsQuery.isError && <div role="alert" className="portal-field-error">Could not {sessionsQuery.data ? "refresh" : "load"} device sessions. Try refreshing again.</div>}
                {sessionsQuery.isPending ? (
                  <div className="space-y-3 p-2" role="status" aria-label="Loading signed-in devices">
                    {[1, 2].map((i) => (
                      <div key={i} className="flex items-center gap-3 p-3 rounded-lg border border-border/60 bg-muted/20">
                        <Skeleton className="size-8 rounded-lg shrink-0" />
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <Skeleton className="h-3.5 w-36" />
                          <Skeleton className="h-2.5 w-48" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : !activeSessions.length && !sessionsQuery.isError ? <div className="portal-session-query-state"><MonitorSmartphone aria-hidden="true" />No signed-in devices found.</div>
                  : <ul className="portal-session-list">{activeSessions.map((session, index) => {
                    const parsed = parseDeviceDetails(session.userAgent);
                    const DeviceIcon = parsed.type === "mobile" ? Smartphone : parsed.type === "tablet" ? Tablet : Laptop;
                    const sessionId = session.id || session._id;
                    return <li key={sessionId || index} className="portal-session" data-current={Boolean(session.isCurrentDevice)}>
                      <span className="portal-session-icon"><DeviceIcon aria-hidden="true" /></span>
                      <div className="portal-session-copy"><div className="portal-session-title"><strong>{parsed.label}</strong>{session.isCurrentDevice && <span>This device</span>}</div>
                        <div className="portal-session-details"><span>IP: <code>{session.ip || "Unavailable"}</code></span><span>Signed in: {session.createdAt ? dateTime(session.createdAt) : "Unavailable"}</span></div>
                      </div>
                      {!session.isCurrentDevice && <Button type="button" variant="outline" size="sm" disabled={!sessionId || disconnectMutation.isPending || logoutAllMutation.isPending} onClick={() => disconnectMutation.mutate(sessionId)} aria-label={`Disconnect ${parsed.label}`}>{disconnectMutation.isPending && disconnectMutation.variables === sessionId ? "Disconnecting…" : "Disconnect"}</Button>}
                    </li>;
                  })}</ul>}
                <div className="portal-danger-zone"><h4>Session sign-out</h4><p>Signing out devices ends their access. Affected devices will need to sign in again.</p>
                  {confirmLogout ? <div className="portal-confirm-action" role="alert"><p>Sign out all devices covered by your account? Your current session will also end.</p><div><Button type="button" variant="outline" onClick={() => setConfirmLogout(false)} disabled={logoutAllMutation.isPending}>Cancel</Button><Button type="button" variant="destructive" onClick={() => logoutAllMutation.mutate()} disabled={logoutAllMutation.isPending}><LogOut aria-hidden="true" />{logoutAllMutation.isPending ? "Signing out…" : "Confirm sign-out"}</Button></div></div>
                    : <Button type="button" variant="outline" className="portal-danger-button" onClick={() => setConfirmLogout(true)}><LogOut aria-hidden="true" />Sign out all devices</Button>}
                </div>
              </SettingsCard>
            </div>}

            {activeTab === "billing" && (
              <CreditsAccessSettings key={resetKey} settings={settings} errors={errors} updateSetting={updateSetting} changeExpiry={changeExpiry}
                expiryError={showErrors || accountExpiryValue !== "" ? expiryError : ""} />
            )}

            <div className="portal-savebar">
              <div className="portal-savebar-status" data-dirty={dirty} role="status" aria-live="polite">
                {dirty ? <CircleDot aria-hidden="true" /> : <CheckCircle2 aria-hidden="true" />}
                <span>{saveNotice || (dirty ? "Unsaved platform changes" : "Platform changes saved")}</span>
              </div>
              <div className="portal-savebar-actions">
                <Button type="button" variant="outline" disabled={updatePlatformMutation.isPending} onClick={handleReset}><RotateCcw aria-hidden="true" />Restore defaults</Button>
                <Button type="submit" disabled={!dirty || updatePlatformMutation.isPending}><Save aria-hidden="true" />{updatePlatformMutation.isPending ? "Saving…" : "Save changes"}</Button>
              </div>
            </div>
          </form>
        )}
        <div hidden={activeTab !== "campaigns"}>
          <CampaignMediaSettings />
        </div>
      </section>
    </div>
  );
}
