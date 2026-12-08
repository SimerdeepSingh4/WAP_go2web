import platformSettings from "../models/platformSettings.model.js";
import {
    getPlatformSettingsDoc,
    getEffectiveDailyCampaignLimit
} from "../services/platform-settings.service.js";
import { notifyRole } from "../services/socket.service.js";
import { isButtonRatePaisa } from "../../../shared/campaignCreditPricing.js";
import { ACCOUNT_EXPIRY_LIMITS, isAccountExpiryValue } from "../../../shared/accountExpiry.js";
import { validateOperatingWindow } from "../../../shared/campaignSendingHours.js";

export async function getPlatformSettings(req, res) {
    try {
        const doc = await getPlatformSettingsDoc();
        const effectiveLimit = await getEffectiveDailyCampaignLimit(req.user);
        return res.json({
            success: true,
            settings: doc,
            effective: {
                dailyCampaignLimit: effectiveLimit,
                isCustom: Boolean(req.user?.dailyCampaignLimit),
                isUnlimited: req.user?.role === "Super Admin",
            },
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Could not load platform settings." });
    }
}

export async function updatePlatformSettings(req, res) {
    try {
        const {
            dailyCampaignLimit,
            campaignButtonRatePaisa,
            defaultRatePerMsg,
            lowBalanceThreshold,
            accountExpiryValue,
            accountExpiryUnit,
            maxAllowedDevices,
            autoRefundEnabled,
            strictOverdraftProtection,
            startTime,
            endTime,
            outOfWindowBehavior,
            deviceEvictionStrategy
        } = req.body;

        const updates = {};
        for (const field of ["dashboardAnnouncement", "campaignAnnouncement", "filteringAnnouncement"]) {
            const message = req.body[field];
            if (message === undefined) continue;
            if (typeof message !== "string" || message.trim().length > 240) {
                return res.status(400).json({ success: false, message: "Enter an announcement of up to 240 characters." });
            }
            updates[field] = message.trim();
        }

        if (campaignButtonRatePaisa !== undefined) {
            if (campaignButtonRatePaisa !== null && !isButtonRatePaisa(campaignButtonRatePaisa)) {
                return res.status(400).json({ success: false, message: "Enter a positive whole-paise button campaign rate." });
            }
            updates.campaignButtonRatePaisa = campaignButtonRatePaisa;
        }

        if (dailyCampaignLimit !== undefined) {
            const parsed = Number(dailyCampaignLimit);
            if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
                return res.status(400).json({
                    success: false,
                    message: "Daily campaign limit must be a whole number between 1 and 1000.",
                });
            }
            updates.dailyCampaignLimit = parsed;
        }

        if (defaultRatePerMsg !== undefined) {
            const parsed = Number(defaultRatePerMsg);
            if (!Number.isFinite(parsed) || parsed < 0.01) {
                return res.status(400).json({
                    success: false,
                    message: "Default rate per campaign credit must be at least 0.01 credits.",
                });
            }
            updates.defaultRatePerMsg = parsed;
        }

        if (lowBalanceThreshold !== undefined) {
            const parsed = Number(lowBalanceThreshold);
            if (!Number.isInteger(parsed) || parsed < 0) {
                return res.status(400).json({
                    success: false,
                    message: "Low balance warning must be a whole number of 0 or more.",
                });
            }
            updates.lowBalanceThreshold = parsed;
        }

        if (accountExpiryUnit !== undefined && ![...Object.keys(ACCOUNT_EXPIRY_LIMITS), "never"].includes(accountExpiryUnit)) {
            return res.status(400).json({ success: false, message: "Choose a valid expiry unit." });
        }

        if (accountExpiryValue !== undefined || accountExpiryUnit !== undefined) {
            const current = accountExpiryUnit === undefined || (accountExpiryValue === undefined && accountExpiryUnit !== "never")
                ? await getPlatformSettingsDoc()
                : null;
            const unit = accountExpiryUnit ?? current.accountExpiryUnit;
            const fallbackValue = unit === "never" ? 0 : current?.accountExpiryValue;
            const rawValue = accountExpiryValue === undefined ? fallbackValue : accountExpiryValue;
            const value = typeof rawValue === "string" && /^\d+$/.test(rawValue.trim()) ? Number(rawValue) : rawValue;
            if (!isAccountExpiryValue(value, unit)) {
                const max = ACCOUNT_EXPIRY_LIMITS[unit] ?? ACCOUNT_EXPIRY_LIMITS.days;
                const range = unit === "never" ? `0 and ${max}` : `0 and ${max} ${unit}`;
                return res.status(400).json({ success: false, message: `Default account expiry must be a whole number between ${range}.` });
            }
            updates.accountExpiryUnit = unit;
            updates.accountExpiryValue = value;
        }

        if (maxAllowedDevices !== undefined) {
            const parsed = Number(maxAllowedDevices);
            if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10) {
                return res.status(400).json({
                    success: false,
                    message: "Maximum devices must be between 1 and 10.",
                });
            }
            updates.maxAllowedDevices = parsed;
        }

        if (typeof autoRefundEnabled === "boolean") {
            updates.autoRefundEnabled = autoRefundEnabled;
        }

        if (typeof strictOverdraftProtection === "boolean") {
            updates.strictOverdraftProtection = strictOverdraftProtection;
        }

        if (startTime !== undefined || endTime !== undefined) {
            const current = startTime === undefined || endTime === undefined ? await getPlatformSettingsDoc() : null;
            const start = startTime === undefined ? current.startTime : startTime;
            const end = endTime === undefined ? current.endTime : endTime;
            const message = validateOperatingWindow(start, end);
            if (message) return res.status(400).json({ success: false, message });
            updates.startTime = start;
            updates.endTime = end;
        }
        if (outOfWindowBehavior !== undefined) {
            if (!["queue", "reject"].includes(outOfWindowBehavior)) {
                return res.status(400).json({ success: false, message: "Choose how to handle campaigns outside sending hours." });
            }
            updates.outOfWindowBehavior = outOfWindowBehavior;
        }
        if (typeof deviceEvictionStrategy === "string") updates.deviceEvictionStrategy = deviceEvictionStrategy;

        updates.updatedBy = req.user._id;

        await platformSettings.findOneAndUpdate(
            { _id: "platform" },
            { $set: updates },
            { upsert: true, returnDocument: "after", runValidators: true }
        ).lean();

        for (const role of ["Super Admin", "Reseller", "User"]) {
            notifyRole(role, "PLATFORM_SETTINGS_CHANGED", {});
        }

        const doc = await getPlatformSettingsDoc();

        return res.json({
            success: true,
            message: "Platform settings updated successfully.",
            settings: doc,
        });
    } catch (error) {
        console.error("Could not save platform settings:", error);
        return res.status(500).json({ success: false, message: "Could not save platform settings." });
    }
}
