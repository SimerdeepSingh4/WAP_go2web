import userModel from "../models/user.model.js";
import Transaction from "../models/transaction.model.js";
import { Notification, NotificationEvent, NotificationPreference, PushSubscription, PushDelivery } from "../models/notification.model.js";
import { formatNotification, getNotificationGroup, managesUser, maxNotificationsPerRecipient, mayReadNotification, nextNotificationExpiry, notificationPriority, notificationRetentionMs, sameId } from "../helpers/notification-policy.js";
import { notifyUser } from "./socket.service.js";

export async function notificationScope(user) {
    const filter = {
        recipientId: user._id,
        recipientRole: user.role,
        expiresAt: { $gt: new Date() },
        groupKey: { $ne: `user:${user._id}:creation:account` },
    };
    if (user.role === "Reseller") {
        const children = await userModel.find({ role: "User", createdBy: user._id, resellerId: user._id }).select("_id").lean();
        filter.$or = [{ managed: false }, { managed: true, subjectUserId: { $in: children.map((child) => child._id) } }];
    } else if (user.role === "Super Admin") {
        filter.managed = false;
        const managedUsers = await userModel.find({ role: "User", resellerId: { $ne: null } }).select("_id").lean();
        const managedUserIds = managedUsers.map((child) => child._id);
        if (managedUserIds.length > 0) {
            filter.$nor = [
                { itemType: { $in: ["transaction", "wallet"] }, subjectUserId: { $in: managedUserIds } },
            ];
        }
    } else filter.managed = false;
    return filter;
}

export async function pruneRecipientNotifications(recipientId, maxCount = maxNotificationsPerRecipient()) {
    if (!recipientId || !Number.isInteger(maxCount) || maxCount < 1) return 0;
    const stale = await Notification.find({ recipientId })
        .sort({ createdAt: -1, _id: -1 })
        .skip(maxCount)
        .select("_id")
        .lean();
    if (!stale.length) return 0;
    const ids = stale.map((item) => item._id);
    const result = await Notification.deleteMany({ _id: { $in: ids } });
    await PushDelivery.deleteMany({ notificationId: { $in: ids } });
    if (result.deletedCount) notifyUser(String(recipientId), "NOTIFICATIONS_CHANGED", {});
    return result.deletedCount || 0;
}

export async function purgeOldNotifications({ now = new Date(), retentionDays, maxPerRecipient = maxNotificationsPerRecipient() } = {}) {
    const cutoff = new Date(now.getTime() - notificationRetentionMs(retentionDays));
    const expired = await Notification.find({
        $or: [{ expiresAt: { $lte: now } }, { createdAt: { $lte: cutoff } }],
    })
        .select("_id recipientId")
        .lean();

    let deletedExpired = 0;
    if (expired.length) {
        const ids = expired.map((item) => item._id);
        const affectedRecipients = [...new Set(expired.map((item) => String(item.recipientId)))];
        const res = await Notification.deleteMany({ _id: { $in: ids } });
        deletedExpired = res.deletedCount || 0;
        await PushDelivery.deleteMany({ notificationId: { $in: ids } });
        for (const recipientId of affectedRecipients) {
            notifyUser(recipientId, "NOTIFICATIONS_CHANGED", {});
        }
    }

    await Promise.all([
        NotificationEvent.deleteMany({ expiresAt: { $lte: now } }),
        PushDelivery.deleteMany({ expiresAt: { $lte: now } }),
    ]);

    let deletedOverflow = 0;
    if (Number.isInteger(maxPerRecipient) && maxPerRecipient >= 1) {
        const overflowing = await Notification.aggregate([
            { $group: { _id: "$recipientId", count: { $sum: 1 } } },
            { $match: { count: { $gt: maxPerRecipient } } },
        ]);
        for (const entry of overflowing) {
            deletedOverflow += await pruneRecipientNotifications(entry._id, maxPerRecipient);
        }
    }

    return { deletedExpired, deletedOverflow };
}

export async function upsertRecipientNotification({ recipientId, groupKey, payload }) {
    const now = new Date();
    const notification = await Notification.findOneAndUpdate(
        { recipientId, groupKey },
        {
            $set: {
                ...payload,
                recipientId,
                groupKey,
                readAt: null,
                archivedAt: null,
                createdAt: now,
                expiresAt: nextNotificationExpiry(now.getTime()),
            },
        },
        { upsert: true, returnDocument: "after" }
    ).lean();
    if (!notification) return null;

    await pruneRecipientNotifications(recipientId);
    notifyUser(String(recipientId), "NOTIFICATION_CREATED", {
        id: notification._id,
        title: notification.title,
        body: notification.body,
        groupKey: notification.groupKey,
        toastId: `notification-${notification._id}`,
        version: notification.version,
    });
    return notification;
}

export async function canDeliverNotification(notification, user) {
    if (!user) return false;
    const subject = notification.managed ? await userModel.findById(notification.subjectUserId).lean() : null;
    return mayReadNotification(user, notification, subject);
}

// Rebuild allocation wording from the transaction so existing inbox entries
// also show the correct direction without changing their read/archive state.
export async function refreshCreditAllocationMessages(items, viewer) {
    const ids = items.filter(item => item.itemType === "transaction" && item.fieldKey === "ALLOCATE" && /^[a-f\d]{24}$/i.test(String(item.itemId))).map(item => item.itemId);
    if (!ids.length) return items;
    const transactions = await Transaction.find({ _id: { $in: ids }, type: "ALLOCATE" }).select("amount type fromUser toUser performedBy category").lean();
    if (!transactions.length) return items;
    const participants = await userModel.find({ _id: { $in: [...new Set(transactions.flatMap(tx => [tx.fromUser, tx.toUser, tx.performedBy]).filter(Boolean).map(String))] } }).select("username role").lean();
    const byId = new Map(transactions.map(tx => [String(tx._id), tx]));
    return items.map(item => {
        const transaction = byId.get(String(item.itemId));
        if (item.itemType !== "transaction" || item.fieldKey !== "ALLOCATE" || !transaction) return item;
        return { ...item, ...formatNotification({ kind: "transaction", data: transaction }, viewer, item.subjectUserId, 100, participants) };
    });
}

export async function deliverEvent(event) {
    const d = event.data;
    const recharge = event.kind === "recharge";
    const ids = recharge ? [d.buyerId, d.sellerId]
        : event.kind === "transaction" ? [d.fromUser, d.toUser] : [event.kind === "user" ? d.id : d.userId];
    const subjects = await userModel.find({ _id: { $in: ids.filter(Boolean) } }).lean();
    const admins = recharge ? [] : await userModel.find({ role: "Super Admin" }).lean();
    const participants = [...subjects, ...admins];
    if (event.kind === "transaction" && d.performedBy && !participants.some(account => sameId(account._id, d.performedBy))) {
        const actor = await userModel.findById(d.performedBy).select("username role").lean();
        if (actor) participants.push(actor);
    }
    const recipients = new Map();
    const creditRequest = event.kind === "transaction" && d.type === "REQUEST";
    let notifyAdmins = !recharge;
    const put = (user, subject, managed = false) => {
        if (!user) return;
        const key = String(user._id);
        if (!recipients.has(key) || sameId(user._id, subject?._id)) recipients.set(key, { user, subject, managed });
    };
    for (const subject of subjects) {
        if (recharge) {
            if (sameId(subject._id, d.sellerId)) put(subject, subjects.find(account => sameId(account._id, d.buyerId)));
            continue;
        }
        // Escalation reasons are internal staff details. Only Super Admins
        // receive these notifications, regardless of who owns the conversation.
        if (event.kind === "support") continue;
        if (!(event.kind === "user" && d.isNew)) {
            put(subject, subject);
        }
        if (creditRequest) {
            const managerId = d.requestedFrom || subject.createdBy;
            if (subject.role === "User" && managerId) {
                const manager = await userModel.findById(managerId).lean();
                if (managesUser(manager, subject)) { put(manager, subject, true); notifyAdmins = false; }
            }
            continue;
        }
        if (subject.role === "User" && subject.resellerId && sameId(subject.resellerId, subject.createdBy)) {
            const parent = await userModel.findById(subject.resellerId).lean();
            if (managesUser(parent, subject)) put(parent, subject, true);
        }
    }
    if (event.kind === "transaction") {
        const fromAccount = participants.find((p) => sameId(p._id, d.fromUser));
        const toAccount = participants.find((p) => sameId(p._id, d.toUser));
        const actorAccount = participants.find((p) => sameId(p._id, d.performedBy));
        if (
            (d.type === "ALLOCATE" && fromAccount?.role === "Reseller" && toAccount?.role === "User") ||
            (d.type === "RECLAIM" && (actorAccount?.role === "Reseller" || toAccount?.role === "Reseller") && fromAccount?.role === "User") ||
            (d.type === "REQUEST" && d.requestedFrom)
        ) {
            notifyAdmins = false;
        }
    } else if (event.kind === "wallet") {
        const walletOwner = subjects.find((s) => sameId(s._id, d.userId));
        if (walletOwner?.role === "User" && walletOwner?.resellerId) {
            notifyAdmins = false;
        }
    }
    const mainSubject = subjects.find((user) => user.role === "User") || subjects.find((user) => user.role !== "Super Admin") || subjects[0];
    if (notifyAdmins) for (const admin of admins) put(admin, mainSubject || admin);
    const thresholdPreference = !recharge && mainSubject && await NotificationPreference.findOne({ userId: mainSubject._id }).lean();
    for (const { user, subject, managed } of recipients.values()) {
        const message = formatNotification(event, user, subject, thresholdPreference?.lowBalanceThreshold ?? 100, participants);
        if (!message) continue;

        const group = getNotificationGroup(event, event.data?.changeField);
        const incomingVersion = Number(event.data?.version) || Date.now();
        const incomingEventId = event.eventKey;

        let notification;
        // 1. Try atomic update of existing notification if incomingVersion is newer
        const updated = await Notification.findOneAndUpdate(
            {
                recipientId: user._id,
                groupKey: group.groupKey,
                $or: [
                    { version: { $lt: incomingVersion } },
                    { version: { $exists: false } }
                ]
            },
            {
                $set: {
                    title: message.title,
                    body: message.body,
                    href: message.href,
                    category: message.category,
                    priority: notificationPriority(event),
                    version: incomingVersion,
                    lastEventId: incomingEventId,
                    readAt: null,          // Mark unread
                    archivedAt: null,      // Restore if archived
                    createdAt: new Date(),  // Move to top of inbox
                    expiresAt: nextNotificationExpiry(),
                    subjectUserId: subject?._id,
                    managed,
                    recipientRole: user.role,
                    itemType: group.itemType,
                    itemId: group.itemId,
                    changeType: group.changeType,
                    fieldKey: group.fieldKey,
                }
            },
            { returnDocument: "after" }
        ).lean();

        if (updated) {
            notification = updated;
        } else {
            // Check if document exists with version >= incomingVersion
            const existing = await Notification.findOne({ recipientId: user._id, groupKey: group.groupKey }).lean();
            if (existing) {
                // Older event or replay of same event: preserve read state & skip duplicate alert
                continue;
            }
            // Document does not exist yet -> insert atomically
            try {
                notification = await Notification.findOneAndUpdate(
                    { recipientId: user._id, groupKey: group.groupKey },
                    {
                        $setOnInsert: {
                            recipientId: user._id,
                            recipientRole: user.role,
                            eventId: incomingEventId,
                            lastEventId: incomingEventId,
                            groupKey: group.groupKey,
                            itemType: group.itemType,
                            itemId: group.itemId,
                            changeType: group.changeType,
                            fieldKey: group.fieldKey,
                            version: incomingVersion,
                            category: message.category,
                            priority: notificationPriority(event),
                            title: message.title,
                            body: message.body,
                            href: message.href,
                            subjectUserId: subject?._id,
                            managed,
                            readAt: null,
                            archivedAt: null,
                            createdAt: new Date(),
                            expiresAt: nextNotificationExpiry(),
                        }
                    },
                    { upsert: true, returnDocument: "after" }
                ).lean();
            } catch (err) {
                if (err.code === 11000) {
                    notification = await Notification.findOne({ recipientId: user._id, groupKey: group.groupKey }).lean();
                } else {
                    throw err;
                }
            }
        }

        if (!notification) continue;

        await pruneRecipientNotifications(user._id);

        // Re-emission is safe: clients deduplicate by notification ID and fetch
        // the authoritative list/count after reconnecting.
        notifyUser(user._id, "NOTIFICATION_CREATED", {
            id: notification._id,
            title: notification.title,
            body: notification.body,
            groupKey: notification.groupKey,
            toastId: `notification-${notification._id}`,
            version: notification.version,
        });

        const preference = await NotificationPreference.findOne({ userId: user._id }).lean();
        if (preference && !preference.pushCategories.includes(message.category)) continue;
        const subscriptions = await PushSubscription.find({ userId: user._id }).select("_id").lean();
        for (const subscription of subscriptions) await PushDelivery.updateOne(
            { notificationId: notification._id, subscriptionId: subscription._id },
            { $setOnInsert: { userId: user._id } }, { upsert: true }
        );
    }
}
