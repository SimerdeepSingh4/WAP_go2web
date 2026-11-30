import { randomUUID } from "node:crypto";
import { NotificationEvent } from "../models/notification.model.js";
import { campaignPublicStatus } from "./campaign-visibility.js";
import { auditModelChange, isAuditConfigured } from "../services/audit.service.js";
import { auditQueryHooks } from "./audit-query-hooks.js";
import { creditTransactionOptions } from "./credit-amount.js";

let sequenceCounter = Date.now();
export function getNextNotificationSequence() {
    sequenceCounter = Math.max(Date.now(), sequenceCounter + 1);
    return sequenceCounter;
}

const watched = {
    campaign: ["status", "publicStatus", "publishedSpreadsheet", "campaignSummary.reportedAt"],
    user: ["status", "role", "ratePerMsg", "expiresAt", "deviceLimit"],
    wallet: ["balance", "isLocked"],
};

function snapshot(doc, kind) {
    const actor = doc.$locals?.actor;
    if (kind === "transaction") return {
        id: doc._id,
        type: doc.type,
        amount: doc.amount,
        requestedFrom: doc.requestedFrom,
        notes: doc.notes,
        fromUser: doc.fromUser,
        toUser: doc.toUser,
        campaignId: doc.campaignId,
        performedBy: doc.performedBy,
        category: doc.category,
    };
    if (kind === "campaign") return { id: doc._id, userId: doc.userId, title: doc.campaignTitle, status: doc.status, statusVisible: campaignPublicStatus(doc) === doc.status, total: doc.totalRecipients, publishedAt: doc.publishedSpreadsheet?.publishedAt };
    if (kind === "user") return {
        id: doc._id,
        username: doc.username,
        role: doc.role,
        status: doc.status,
        rate: doc.ratePerMsg,
        expiresAt: doc.expiresAt,
        createdBy: doc.createdBy,
        resellerId: doc.resellerId,
        deviceLimit: doc.deviceLimit,
        performedBy: actor?._id || doc.performedBy,
        actorRole: actor?.role,
        actorUsername: actor?.username,
    };
    return {
        id: doc._id,
        userId: doc.userId,
        balance: doc.balance,
        isLocked: doc.isLocked,
        performedBy: actor?._id || doc.performedBy,
        actorRole: actor?.role,
        actorUsername: actor?.username,
    };
}

async function enqueue(doc, kind, changeField, isNew, previous, session) {
    if (kind === "campaign" && changeField === "publicStatus") changeField = "status";
    const version = getNextNotificationSequence();
    const eventKey = kind === "transaction" ? `transaction:${doc._id}` : `${kind}:${doc._id}:${changeField || "default"}:${randomUUID()}`;
    await NotificationEvent.create([{
        eventKey,
        kind,
        data: { ...snapshot(doc, kind), changeField: changeField || null, changes: changeField ? [changeField] : [], isNew, previous, version },
    }], { session: session || undefined });
}

// Outbox writes share the business operation's Mongo session. A rolled-back
// credit operation cannot leave a deliverable success notification behind.
export function notificationHooks(schema, kind) {
    auditQueryHooks(schema, kind);
    schema.pre("save", async function () {
        const isNew = this.isNew;
        const changes = (watched[kind] || []).filter((field) => this.isModified(field));
        if (kind === "transaction" ? !isNew : !isNew && !this.isModified()) { this.$locals.notificationEvent = null; return; }
        if (!this.$session()) {
            const session = await this.constructor.db.startSession();
            session.startTransaction(creditTransactionOptions);
            this.$session(session);
            this.$locals.notificationOwnedSession = session;
        }
        let previous;
        const auditBefore = isNew || !isAuditConfigured() ? null : await this.constructor.findById(this._id).session(this.$session()).lean();
        if (!isNew && kind === "wallet") previous = await this.constructor.findById(this._id).select("balance isLocked").session(this.$session()).lean();
        if (!isNew && kind === "campaign" && changes.includes("publishedSpreadsheet")) {
            const before = await this.constructor.findById(this._id).select("publishedSpreadsheet.publishedAt").session(this.$session()).lean();
            if (String(before?.publishedSpreadsheet?.publishedAt || "") === String(this.publishedSpreadsheet?.publishedAt || "")) changes.splice(changes.indexOf("publishedSpreadsheet"), 1);
        }
        this.$locals.notificationEvent = { changes, isNew, previous, auditBefore };
    });
    schema.post("save", async function (doc) {
        const event = doc.$locals.notificationEvent;
        if (!event) return;
        await auditModelChange(kind, event.auditBefore, doc, doc.$session());
        if (event.isNew) {
            if (kind !== "transaction" || !["RESERVE", "RELEASE"].includes(doc.type)) {
                await enqueue(doc, kind, null, true, null, doc.$session());
            }
        } else {
            for (const field of event.changes) {
                await enqueue(doc, kind, field, false, event.previous, doc.$session());
            }
        }
        doc.$locals.notificationEvent = null;
        const owned = doc.$locals.notificationOwnedSession;
        if (owned) {
            await owned.commitTransaction();
            await owned.endSession();
            doc.$session(null);
            doc.$locals.notificationOwnedSession = null;
        }
    });
    schema.post("save", function (error, doc, next) {
        const session = doc?.$locals.notificationOwnedSession;
        if (!session) return next(error);
        void (async () => {
            try { if (session.inTransaction()) await session.abortTransaction(); }
            finally { await session.endSession(); doc.$session(null); doc.$locals.notificationOwnedSession = null; }
        })().then(() => next(error), () => next(error));
    });
    if (kind !== "wallet") return;
    schema.pre("findOneAndUpdate", async function () {
        if (!this.getOptions().session) {
            const session = await this.model.db.startSession();
            session.startTransaction(creditTransactionOptions);
            this.setOptions({ session });
            this.notificationOwnedSession = session;
        }
        this.notificationPrevious = await this.model.findOne(this.getFilter()).session(this.getOptions().session || null).lean();
    });
    schema.post("findOneAndUpdate", async function (result) {
        const candidate = result || (this.getOptions().upsert && await this.model.findOne(this.getFilter()).session(this.getOptions().session || null).lean());
        if (!candidate) {
            if (this.notificationOwnedSession) { await this.notificationOwnedSession.commitTransaction(); await this.notificationOwnedSession.endSession(); this.notificationOwnedSession = null; }
            return;
        }
        const doc = await this.model.findById(candidate._id).session(this.getOptions().session || null).lean();
        if (!doc) return;
        const previous = this.notificationPrevious;
        await auditModelChange(kind, previous, doc, this.getOptions().session);
        const changes = watched.wallet.filter((key) => String(doc[key] ?? "") !== String(previous?.[key] ?? ""));
        for (const field of changes) {
            await enqueue(doc, kind, field, !previous, previous && { balance: previous.balance, isLocked: previous.isLocked }, this.getOptions().session);
        }
        if (this.notificationOwnedSession) { await this.notificationOwnedSession.commitTransaction(); await this.notificationOwnedSession.endSession(); this.notificationOwnedSession = null; }
    });
    schema.post("findOneAndUpdate", function (error, result, next) {
        const session = this.notificationOwnedSession;
        if (!session) return next(error);
        void (async () => {
            try { if (session.inTransaction()) await session.abortTransaction(); }
            finally { await session.endSession(); this.notificationOwnedSession = null; }
        })().then(() => next(error), () => next(error));
    });
}
