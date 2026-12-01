import { notificationHooks } from "../helpers/notification-hooks.js";
import mongoose from "mongoose";
import { walletAccountingHooks } from "../helpers/wallet-accounting.js";
import { CREDIT_CATEGORIES, isCreditQuantity } from "../helpers/credit-categories.js";

const categoryBalanceSchema = new mongoose.Schema({
    available: { type: Number, default: 0, validate: isCreditQuantity },
    reserved: { type: Number, default: 0, validate: isCreditQuantity },
}, { _id: false });

/**
 * Wallet Model
 * -----------
 * Every User and Reseller gets exactly ONE wallet document.
 * - `balance` is exposed in credits; `balanceMinor` records integer hundredths.
 * - Super Admin has unlimited credits (no wallet needed, but can optionally have one).
 * - Reseller's wallet is topped up by Super Admin.
 * - User's wallet is topped up by their assigned Reseller (from the Reseller's own balance).
 */
const walletSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            unique: true,
            index: true,
        },
        balance: {
            type: Number,
            required: true,
            default: 0,
            min: [0, "Balance cannot be negative"],
        },
        balanceMinor: { type: Number, min: 0 },
        creditBalances: Object.fromEntries(CREDIT_CATEGORIES.map(category => [
            category, { type: categoryBalanceSchema, default: () => ({}) },
        ])),
        resellerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        isLocked: {
            type: Boolean,
            default: false,
        },
    },
    {
        timestamps: true,
    }
);

walletSchema.index({ resellerId: 1 });

walletAccountingHooks(walletSchema);
notificationHooks(walletSchema, "wallet");

const walletModel =
    mongoose.models.Wallet || mongoose.model("Wallet", walletSchema);

export default walletModel;
