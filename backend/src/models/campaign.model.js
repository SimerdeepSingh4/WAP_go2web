import { notificationHooks } from "../helpers/notification-hooks.js";
import mongoose from "mongoose";
import { messageTextFromHtml } from "../helpers/message.helper.js";
import { campaignReference } from "../helpers/campaign-reference.js";
import { CTA_LABEL_LIMIT } from "../../../shared/campaignCta.js";
import { isButtonRatePaisa } from "../../../shared/campaignCreditPricing.js";
import { REPORT_DELIVERY_STATUSES, shouldMaskReportNumbers } from "../../../shared/campaignSpreadsheet.js";

const campaignCreditChargeSchema = new mongoose.Schema({
    transactionId: { type: mongoose.Schema.Types.ObjectId, ref: "Transaction", required: true },
    submittedRowCount: { type: Number, min: 1, validate: Number.isSafeInteger, required: true },
    buttonPricing: {
        type: new mongoose.Schema({
            regularRateInr: { type: String, required: true },
            buttonRatePaisa: { type: Number, validate: isButtonRatePaisa, required: true },
        }, { _id: false }),
    },
}, { _id: false });

const campaignSchema = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: [true, "User ID is required"],
            index: true,
        },
        campaignTitle: {
            type: String,
            required: [true, "Campaign title is required"],
            trim: true,
        },
        campaignLink: {
            type: String,
            trim: true,
            maxlength: 2048,
            default: "",
        },
        campaignLinkName: {
            type: String,
            trim: true,
            // Keep older campaigns editable without rewriting their saved labels.
            validate: {
                validator(value) { return (!this.isNew && !this.isModified("campaignLinkName")) || value.length <= CTA_LABEL_LIMIT; },
                message: `Button labels must be ${CTA_LABEL_LIMIT} characters or fewer.`,
            },
            default: "",
        },
        campaignNumber: {
            type: String,
            trim: true,
            default: "",
        },
        campaignNumberName: {
            type: String,
            trim: true,
            maxlength: CTA_LABEL_LIMIT,
            default: "",
        },
        shareProfileDp: {
            type: Boolean,
            default: false,
        },
        profileDp: {
            type: String,
            trim: true,
            default: "",
        },
        recipientInputAudit: { type: mongoose.Schema.Types.Mixed, default: null, immutable: true },
        templateId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Template",
            default: null,
        },
        messageBody: {
            type: String,
            trim: true,
            // Keep older campaigns editable without rewriting their saved messages.
            validate: {
                validator(value) { return (!this.isNew && !this.isModified("messageBody")) || messageTextFromHtml(value).length <= 1000; },
                message: "Message body cannot be greater than 1000 characters",
            },
            default: "",
        },
        recipients: [
            {
                contactId: {
                    type: mongoose.Schema.Types.ObjectId,
                    ref: "Contact",
                },
                phoneNumber: {
                    type: String,
                    trim: true,
                },
                status: {
                    type: String,
                    enum: ["queued", "sent", "delivered", "failed"],
                    default: "queued",
                },
            },
        ],
        schedule: {
            type: String,
            enum: ["now", "later"],
            default: "now",
        },
        scheduledTime: {
            type: Date,
            default: null,
        },
        originalRecipients: { type: [String], default: undefined, immutable: true },
        // Multiple images support
        images: [
            {
                url: {
                    type: String,
                    required: [true, "Image URL or path is required"],
                    trim: true,
                },
                caption: {
                    type: String,
                    trim: true,
                    default: "",
                },
                filename: {
                    type: String,
                    trim: true,
                },
                mimetype: {
                    type: String,
                    trim: true,
                    default: "image/jpeg",
                },
                size: {
                    type: Number,
                    default: 0,
                },
            },
        ],
        // Audio support (single or multiple, regular audio or PTT voice notes)
        audio: [
            {
                url: {
                    type: String,
                    required: [true, "Audio URL or path is required"],
                    trim: true,
                },
                filename: {
                    type: String,
                    trim: true,
                },
                mimetype: {
                    type: String,
                    trim: true,
                    default: "audio/mp4",
                },
                isVoiceNote: {
                    type: Boolean,
                    default: false,
                },
                duration: {
                    type: Number,
                    default: 0,
                },
                size: {
                    type: Number,
                    default: 0,
                },
            },
        ],
        // Video support (single or multiple, with individual video thumbnails)
        video: [
            {
                url: {
                    type: String,
                    required: [true, "Video URL or path is required"],
                    trim: true,
                },
                caption: {
                    type: String,
                    trim: true,
                    default: "",
                },
                filename: {
                    type: String,
                    trim: true,
                },
                mimetype: {
                    type: String,
                    trim: true,
                    default: "video/mp4",
                },
                thumbnail: {
                    type: String,
                    trim: true,
                    default: null,
                },
                duration: {
                    type: Number,
                    default: 0,
                },
                size: {
                    type: Number,
                    default: 0,
                },
            },
        ],
        // Document (PDF) support (multiple)
        documents: [
            {
                url: {
                    type: String,
                    required: [true, "Document URL is required"],
                    trim: true,
                },
                filename: {
                    type: String,
                    trim: true,
                },
                mimetype: {
                    type: String,
                    trim: true,
                    default: "application/pdf",
                },
                size: {
                    type: Number,
                    default: 0,
                },
            },
        ],

        // Top-level thumbnail option (for campaign preview, video/audio preview, or link preview)
        thumbnail: {
            type: String,
            trim: true,
            default: null,
        },
        attachments: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Media",
            },
        ],
        mediaId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Media",
            default: null,
        },
        variables: {
            type: Array,
            default: [],
        },
        creditsDeducted: {
            type: Number,
            default: 0,
        },
        category: {
            type: String,
            enum: ["CAMPAIGN"],
        },
        campaignCreditCharge: { type: campaignCreditChargeSchema, immutable: true },
        rateSnapshot: {
            type: Number,
            default: null,
        },
        totalRecipients: {
            type: Number,
            default: 0,
        },
        messageType: {
            type: String,
            enum: ["text", "image", "document", "video", "audio", "mixed", "media"],
            default: "text",
        },
        status: {
            type: String,
            enum: [
                "draft",      // Automatic: Saved as draft
                "scheduled",  // Automatic: Scheduled for a future time
                "pending",    // Automatic: Queued for execution
                "ongoing",    // Automatic: Currently dispatching messages
                "completed",  // Automatic: All messages dispatched
                "sent",       // Backward-compatible alias for completed
                "paused",     // Manual Admin: Temporarily paused
                "stopped",    // Manual Admin: Terminated / cancelled
                "failed",     // Manual Admin / System: Encountered failure / banned
            ],
            default: "pending",
        },
        // Reopening a completed campaign changes its status without redispatching.
        manualStatusOverride: {
            type: Boolean,
            default: false,
        },
        publicStatus: { type: String, enum: ["draft", "pending", "scheduled", "ongoing", "paused", "stopped", "completed", "sent", "failed"] },
        campaignSummary: {
            sent: {
                type: Number,
                default: 0,
            },
            delivered: {
                type: Number,
                default: 0,
            },
            read: {
                type: Number,
                default: 0,
            },
            failed: {
                type: Number,
                default: 0,
            },
            creditsRefunded: {
                type: Number,
                default: 0,
            },
            adminNotes: {
                type: String,
                trim: true,
                default: "",
            },
            categories: [
                {
                    id: { type: String, trim: true },
                    name: { type: String, trim: true },
                    billingAction: {
                        type: String,
                        enum: ["deduct", "refund"],
                        default: "deduct",
                    },
                    count: { type: Number, default: 0 },
                    creditsImpact: { type: Number, default: 0 },
                },
            ],
            reportedAt: {
                type: Date,
                default: null,
            },
            reportedBy: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "User",
                default: null,
            },
        },
        recipientReport: {
            records: [
                {
                    rowNumber: { type: Number },
                    phoneNumber: { type: String, trim: true, required: true },
                    category: {
                        type: String,
                        trim: true,
                        required: true,
                    },
                    billingAction: {
                        type: String,
                        enum: ["deduct", "refund"],
                        default: "deduct",
                    },
                },
            ],
            uploadedAt: { type: Date, default: null },
            uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        },
        recipientEntries: [
            {
                rowNumber: { type: Number, required: true },
                phoneNumber: { type: String, trim: true, required: true },
                status: { type: String, default: "queued" },
                classification: { type: String, default: "pending" },
                category: { type: String, default: "All" },
                tabKey: { type: String, default: "all" },
                billingAction: {
                    type: String,
                    enum: ["deduct", "refund", "keep"],
                    default: "keep",
                },
                tags: [{ type: String }],
                notes: { type: String, default: "", maxlength: 2000 },
                cells: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
            },
        ],
        spreadsheetColumns: { type: [mongoose.Schema.Types.Mixed], default: [] },
        excelColumns: { type: [mongoose.Schema.Types.Mixed], default: null },
        spreadsheetRevision: { type: Number, default: 0 },
        draftReportNotes: { type: String, default: "", maxlength: 4000 },
        maskReportNumbers: { type: Boolean, default() { return shouldMaskReportNumbers(this ?? {}); } },
        publishedSpreadsheet: { type: mongoose.Schema.Types.Mixed, default: null },
        recipientCategoryLabels: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
        recipientCategoryOrder: { type: [String], default: undefined },
        recipientCategoryReasons: { type: mongoose.Schema.Types.Mixed, default: undefined },
        customRecipientTabs: [
            {
                key: { type: String, required: true },
                label: { type: String, required: true },
                billingAction: {
                    type: String,
                    enum: ["refund", "keep", "deduct"],
                    default: "keep",
                },
                deliveryStatus: {
                    type: String,
                    enum: [...REPORT_DELIVERY_STATUSES],
                },
            },
        ],
        deletedTabKeys: [{ type: String }],
        campaignStartDate: {
            type: Date,
            default: null,
        },
        campaignEndDate: {
            type: Date,
            default: null,
        },
        // Single-campaign duplicate and recipient validation statistics
        recipientStats: {
            totalSubmitted: {
                type: Number,
                default: 0,
            },
            uniqueCount: {
                type: Number,
                default: 0,
            },
            duplicateCount: {
                type: Number,
                default: 0,
            },
            invalidCount: {
                type: Number,
                default: 0,
            },
            invalidList: [String],
            duplicatesList: [
                {
                    type: String,
                    trim: true,
                },
            ],
        },
    },
    {
        timestamps: true,
        toJSON: { virtuals: true },
        toObject: { virtuals: true },
    }
);

campaignSchema.index({ userId: 1, createdAt: -1 });
campaignSchema.index({ createdAt: -1 });
campaignSchema.index({ status: 1, createdAt: -1 });
campaignSchema.virtual("campaignId").get(function () {
    return campaignReference(this._id);
});

notificationHooks(campaignSchema, "campaign");

const campaignModel = mongoose.model("Campaign", campaignSchema);

export default campaignModel;
