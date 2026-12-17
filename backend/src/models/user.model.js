import { BRAND_COLOR_FIELDS, BRAND_COLOR_PATTERN } from "../../../shared/brandingColors.js";
import { notificationHooks } from "../helpers/notification-hooks.js";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { DEFAULT_MEDIA_UPLOAD_LIMITS, MAX_MEDIA_UPLOAD_MB } from "../../../shared/mediaUploadLimits.js";
import { isButtonRatePaisa } from "../../../shared/campaignCreditPricing.js";

const buttonCampaignPricingSchema = new mongoose.Schema({
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    ratePaisa: { type: Number, required: true, validate: isButtonRatePaisa },
}, { _id: false });

const userSchema = new mongoose.Schema(
    {
        username: {
            type: String,
            required: [true, "Username is required"],
            trim:true,
        },
        usernameLower: {
            type: String,
            trim: true,
            lowercase: true,
            select: false,
        },
        email: {
            type: String,
            required: [true, "Email is required"],
            lowercase: true,
            trim: true,
        },
        dp_img: {
            type: String,
            default: "",
            trim: true,
        },
        phone: {
            type: String,
            trim: true,
            default: "",
            validate: { validator: value => !value || /^\+?\d{7,15}$/.test(value), message: "Enter a valid phone number with 7 to 15 digits." },
        },
        companyName: { type: String, trim: true, default: "", maxlength: 150 },
        rechargeWhatsAppNumber: { type: String, select: false },
        savedRecipientCategories: {
            type: Map,
            of: new mongoose.Schema({
                name: String, status: String, billing: String, reasons: mongoose.Schema.Types.Mixed,
            }, { _id: false }),
            select: false,
        },
        password: {
            type: String,
            required: [true, "Password is required"],
            trim: true,
            select: false,
        },
        role: {
            type: String,
            enum: ["Super Admin", "Reseller", "User"],
            default: "User",
        },
        resellerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            immutable: true,
            ref: "User",
            default: null,
        },
        buttonCampaignPricing: { type: buttonCampaignPricingSchema, select: false },
        status: {
            type: String,
            enum: ["active", "blocked", "expired"],
            default: "active",
        },
        expiresAt: {
            type: Date,
            default: null,
        },
        accessReason: { type: String, trim: true, default: "", maxlength: 1000 },
        ratePerMsg: {
            type: Number,
            default: 12, // default 12 credits per campaign credit
            min: [0, "Rate per campaign credit cannot be negative"],
        },
        maxVideoSizeMB: {
            // Legacy API field; campaign uploads use mediaUploadLimits below.
            type: Number,
            default: 3,
            min: [1, "Max video size must be at least 1 MB"],
        },
        mediaUploadLimits: Object.fromEntries(Object.keys(DEFAULT_MEDIA_UPLOAD_LIMITS).map(key => [key, {
            type: Number, default: null, min: 1, max: MAX_MEDIA_UPLOAD_MB,
        }])),
        dailyCampaignLimit: {
            type: Number,
            default: null,
            min: [1, "Daily campaign limit must be at least 1"],
        },
        canManageClientCampaignLimits: { type: Boolean, default: false },
        featureAccess: {
            campaignDp: { type: Boolean, default: false },
            campaignNumber: { type: Boolean, default: false },
            campaignLink: { type: Boolean, default: false },
            reclaimCredit: { type: Boolean, default: false },
        },
        whiteLabel: {
            enabled: {
                type: Boolean,
                default: false,
            },
            expiresAt: {
                type: Date,
                default: null,
            },
            subdomain: {
                type: String,
                trim: true,
                lowercase: true,
                default: "",
            },
            subdomainRequest: {
                requestedSubdomain: {
                    type: String,
                    trim: true,
                    lowercase: true,
                    default: "",
                },
                status: {
                    type: String,
                    enum: ["none", "pending", "approved", "rejected"],
                    default: "none",
                },
                requestedAt: {
                    type: Date,
                    default: null,
                },
                reviewedAt: {
                    type: Date,
                    default: null,
                },
                reviewedBy: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "User",
                    default: null,
                },
                rejectionReason: {
                    type: String,
                    trim: true,
                    default: "",
                    maxlength: 300,
                },
            },
            brandName: {
                type: String,
                trim: true,
                default: "",
                maxlength: 30,
            },
            logoUrl: {
                type: String,
                trim: true,
                default: "",
            },
            ...Object.fromEntries(Object.keys(BRAND_COLOR_FIELDS).map(key => [key, {
                type: String,
                trim: true,
                default: "",
                validate: value => !value || BRAND_COLOR_PATTERN.test(value),
            }])),
        },
        paymentInstructions: {
            bankName: { type: String, trim: true, default: "", maxlength: 100 },
            accountNumber: { type: String, trim: true, default: "", maxlength: 50 },
            accountName: { type: String, trim: true, default: "", maxlength: 100 },
            ifscCode: { type: String, trim: true, default: "", maxlength: 20 },
            upiId: { type: String, trim: true, default: "", maxlength: 100 },
            qrCodeUrl: { type: String, trim: true, default: "" },
            notes: { type: String, trim: true, default: "", maxlength: 500 },
        },
    },
    {
        timestamps: true,
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    }
);

userSchema.virtual("isWhiteLabelActive").get(function () {
    if (!this.whiteLabel?.enabled) return false;
    if (!this.whiteLabel.expiresAt) return true;
    return new Date(this.whiteLabel.expiresAt) > new Date();
});

userSchema.index(
    { "whiteLabel.subdomain": 1 },
    {
        unique: true,
        partialFilterExpression: {
            "whiteLabel.subdomain": { $exists: true, $type: "string", $gt: "" },
            role: "Reseller",
        },
    }
);

userSchema.index(
    { "whiteLabel.subdomainRequest.requestedSubdomain": 1 },
    {
        unique: true,
        partialFilterExpression: {
            "whiteLabel.subdomainRequest.status": "pending",
            "whiteLabel.subdomainRequest.requestedSubdomain": { $exists: true, $type: "string", $gt: "" },
            role: "Reseller",
        },
    }
);

userSchema.index(
    { usernameLower: 1 },
    {
        unique: true,
        partialFilterExpression: {
            usernameLower: { $exists: true, $type: "string", $gt: "" },
        },
    }
);
userSchema.index({ role: 1, status: 1 });
userSchema.index({ role: 1, resellerId: 1 });
userSchema.index({ resellerId: 1, createdAt: -1 });
userSchema.index({ createdAt: -1 });

userSchema.pre("save", async function () {
    if (this.username && (this.isNew || this.isModified("username"))) {
        this.username = String(this.username).trim();
        this.usernameLower = this.username.toLowerCase();
    }
    if (!this.isModified("password")) {
        return;
    }
    this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.comparePassword = async function (candidatePassword) {
    return bcrypt.compare(candidatePassword, this.password);
};

notificationHooks(userSchema, "user");

const userModel = mongoose.models.User || mongoose.model("User", userSchema);

export default userModel;
