import mongoose from "mongoose";
import config from "./config.js";
import { ensureTransactionRefundIndex } from "./transaction-indexes.js";
import CreditOperation from "../models/credit-operation.model.js";
import Transaction from "../models/transaction.model.js";
import CreditPurchase from "../models/credit-purchase.model.js";
import CreditPurchaseRate from "../models/credit-purchase-rate.model.js";
import NumberFilterRequest, { NumberFilterRowChunk } from "../models/number-filter-request.model.js";
import { AuditEvent, AuditHead } from "../models/audit.model.js";
import { isAuditConfigured } from "../services/audit.service.js";
import { CreditCase, CreditRecovery, CreditCaseEvent, CreditRepairPlan, CreditRepair, CreditAuditJob, CreditAuditState, CreditBalanceResult } from "../models/credit-reconciliation.model.js";
import { Notification, NotificationEvent, NotificationPreference, PushSubscription, PushDelivery } from "../models/notification.model.js";

async function ensureUserIndexes() {
    const usersCollection = mongoose.connection.collection("users");
    try {
        const userIndexes = await usersCollection.indexes().catch((error) => {
            if (error?.codeName === "NamespaceNotFound" || error?.code === 26) return [];
            throw error;
        });
        const drops = ["email_1", "phone_1"]
            .filter((indexName) => userIndexes.some((idx) => idx.name === indexName && idx.unique))
            .map((indexName) => usersCollection.dropIndex(indexName));
        if (drops.length) await Promise.all(drops);
        await Promise.all([
            usersCollection.createIndex({ email: 1 }),
            usersCollection.createIndex({ username: 1 }),
            usersCollection.createIndex({ role: 1, status: 1 }),
            usersCollection.createIndex({ role: 1, resellerId: 1 }),
            usersCollection.createIndex(
                { usernameLower: 1 },
                {
                    unique: true,
                    partialFilterExpression: {
                        usernameLower: { $exists: true, $type: "string", $gt: "" },
                    },
                }
            ),
            usersCollection.createIndex(
                { "whiteLabel.subdomainRequest.requestedSubdomain": 1 },
                {
                    unique: true,
                    partialFilterExpression: {
                        "whiteLabel.subdomainRequest.status": "pending",
                        "whiteLabel.subdomainRequest.requestedSubdomain": { $exists: true, $type: "string", $gt: "" },
                        role: "Reseller",
                    },
                }
            ),
        ]);
    } catch (error) {
        if (error?.codeName !== "NamespaceNotFound" && error?.codeName !== "IndexNotFound") {
            console.warn("Could not update users indexes:", error.message);
        }
    }
}

async function connectToDB(){
    if (!isAuditConfigured()) {
        console.warn("AUDIT_SIGNING_KEY is not configured; tamper-evident audit logging is disabled.");
    }
    await mongoose.connect(config.MONGO_URI);
    await Promise.all([
        ensureUserIndexes(),
        ensureTransactionRefundIndex(mongoose.connection.collection("transactions")),
        ...[
            CreditOperation,
            Transaction,
            CreditPurchase,
            CreditPurchaseRate,
            NumberFilterRequest,
            NumberFilterRowChunk,
            AuditEvent,
            AuditHead,
            CreditCase,
            CreditRecovery,
            CreditCaseEvent,
            CreditRepairPlan,
            CreditRepair,
            CreditAuditJob,
            CreditAuditState,
            CreditBalanceResult,
        ].map((model) => model.createIndexes()),
        ...[
            Notification,
            NotificationEvent,
            NotificationPreference,
            PushSubscription,
            PushDelivery,
        ].map((model) => model.init()),
    ]);
    console.log("Connected to MongoDB")
}

export default connectToDB;
