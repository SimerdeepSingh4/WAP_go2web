import mongoose from "mongoose";
import groupModel from "../models/group.model.js";
import contactModel from "../models/contact.model.js";
import userModel from "../models/user.model.js";
import { normalizeTrackedPhone, parseTrackedPhones } from "../helpers/recipient-tracking.js";
import { isUsernameTaken, MAX_USERNAME_LENGTH } from "../helpers/username-availability.helper.js";
import { getContactDescription } from "../../../shared/contactDescription.js";

export const MAX_CONTACTS_PER_FOLDER = 100_000;

export async function writeContactFolder({ groupId, newFolder }, write) {
    if (!groupId && !newFolder) return write({ folder: null, session: null, checkCapacity: () => {} });

    return mongoose.connection.transaction(async (session) => {
        // Serialize writes to the same folder before counting its contacts.
        const folder = newFolder
            ? await new groupModel(newFolder).save({ session })
            : await groupModel.findOneAndUpdate({ _id: groupId, isDeleted: false },
                { $inc: { contactRevision: 1 } }, { session, returnDocument: "after" });
        if (!folder) throw Object.assign(new Error("Folder not found."), { statusCode: 404 });

        const contacts = { groupId: folder._id };
        const checkCapacity = async (additions) => {
            if (!additions) return;
            const count = await contactModel.countDocuments(contacts).session(session);
            const available = Math.max(0, MAX_CONTACTS_PER_FOLDER - count);
            if (additions <= available) return;

            const limit = MAX_CONTACTS_PER_FOLDER.toLocaleString("en-IN");
            const message = available
                ? `This folder has room for ${available.toLocaleString("en-IN")} more numbers. Its limit is ${limit}.`
                : `This folder has reached the ${limit}-number limit. Remove numbers or choose another folder.`;
            throw Object.assign(new Error(message), { statusCode: 409 });
        };
        const result = await write({ folder, session, checkCapacity });
        const totalContacts = await contactModel.countDocuments(contacts).session(session);
        await groupModel.updateOne({ _id: folder._id }, { $set: { totalContacts } }, { session });
        return result;
    });
}

async function findLegacyAccountContactFolder(adminId, sourceUserId, username) {
    const name = username?.trim();
    if (!name || name.length > MAX_USERNAME_LENGTH) return null;

    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const folders = await groupModel.find({ userId: adminId, name: new RegExp(`^${escaped}$`, "i"), sourceUserId: null, isDeleted: false })
        .select("_id").limit(2).lean();
    if (folders.length !== 1 || await isUsernameTaken(name, { excludeId: sourceUserId })) return null;
    return folders[0];
}

export async function loadAccountWhitelist(adminId, sourceUserId, username) {
    const whitelist = new Map();
    if (!adminId) return { whitelistFolderId: null, whitelist };

    const legacyFolder = await findLegacyAccountContactFolder(adminId, sourceUserId, username);
    const linkedFolder = await groupModel.findOne({ userId: adminId, sourceUserId, isDeleted: false }).select("_id").lean();
    const folderIds = [linkedFolder, legacyFolder].filter(Boolean).map(({ _id }) => String(_id));

    // The linked folder takes precedence when a number exists in both folders.
    for (const groupId of new Set(folderIds)) {
        const contacts = contactModel.find({ userId: adminId, groupId }).select("phoneNumber name customFields").lean().cursor();
        for await (const contact of contacts) {
            const phone = normalizeTrackedPhone(contact.phoneNumber);
            if (!phone) continue;
            const previous = whitelist.get(phone);
            whitelist.set(phone, {
                name: previous?.name || contact.name || "",
                description: previous?.description || getContactDescription(contact.customFields),
            });
        }
    }
    return { whitelistFolderId: folderIds[0] || null, whitelist };
}

async function findOrCreateAccountFolder(adminId, sourceUserId, username, description) {
    const name = String(username || "Campaign user").trim().slice(0, 100) || "Campaign user";
    const source = { userId: adminId, sourceUserId, isDeleted: false };
    let folder = await groupModel.findOne(source);
    if (folder) return folder;

    const legacy = await findLegacyAccountContactFolder(adminId, sourceUserId, username);
    if (legacy) {
        // Attach an existing, manually named folder without moving its contacts.
        try {
            folder = await groupModel.findOneAndUpdate(
                { _id: legacy._id, userId: adminId, isDeleted: false, sourceUserId: null },
                { $set: { sourceUserId } }, { returnDocument: "after" },
            );
            if (folder) return folder;
        } catch (error) {
            if (error.code !== 11000) throw error;
        }
    }

    // Different accounts can have the same display name.
    for (const folderName of [name, `${name.slice(0, 72)} (${String(sourceUserId)})`]) {
        try {
            return await groupModel.findOneAndUpdate(source, {
                $setOnInsert: { ...source, name: folderName, adminFolder: true, description },
            }, { upsert: true, returnDocument: "after", runValidators: true });
        } catch (error) {
            if (error.code !== 11000) throw error;
            folder = await groupModel.findOne(source);
            if (folder) return folder;
        }
    }
    throw Object.assign(new Error("Unable to create this account's whitelist folder. Please try again."), { statusCode: 409 });
}

export async function createAccountContactFolder(adminId, sourceUserId) {
    if (!mongoose.isObjectIdOrHexString(sourceUserId)) throw Object.assign(new Error("Choose a valid account."), { statusCode: 400 });
    const account = await userModel.findOne({ _id: sourceUserId, role: { $in: ["User", "Reseller"] } }).select("username").lean();
    if (!account) throw Object.assign(new Error("User or reseller account not found."), { statusCode: 404 });
    return findOrCreateAccountFolder(adminId, account._id, account.username, "Numbers saved by a super admin");
}

export async function saveCampaignContactFolder(adminId, sourceUserId, username, phoneNumbers) {
    const numbers = parseTrackedPhones(phoneNumbers);
    const folder = await findOrCreateAccountFolder(adminId, sourceUserId, username, "Numbers saved from this user's campaigns");
    const result = await saveContactFolder(adminId, { phoneNumbers: numbers, groupId: String(folder._id) });
    return { ...result, folder: { ...result.folder, name: username || folder.name, sourceUserId: String(sourceUserId) } };
}

export async function saveContactFolder(adminId, body = {}) {
    const numbers = parseTrackedPhones(body.phoneNumbers);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    if (name.length > 100 || description.length > 500 || ((name || description) && numbers.length !== 1)) {
        throw Object.assign(new Error("Save one number at a time to add a name (up to 100 characters) or description (up to 500 characters)."), { statusCode: 400 });
    }
    let folder;
    if (body.groupId) {
        if (!mongoose.isObjectIdOrHexString(body.groupId)) throw Object.assign(new Error("Invalid folder ID."), { statusCode: 400 });
        // Admin monitoring contacts must never land in a user's visible folder.
        folder = await groupModel.findOne({ _id: body.groupId, userId: adminId, isDeleted: false });
        if (!folder) throw Object.assign(new Error("Choose one of your whitelist folders."), { statusCode: 404 });
    } else if (body.sourceUserId !== undefined) {
        folder = await createAccountContactFolder(adminId, body.sourceUserId);
    } else {
        const folderName = typeof body.newFolderName === "string" ? body.newFolderName.trim() : "";
        if (!folderName || folderName.length > 100) throw Object.assign(new Error("Enter a folder name of up to 100 characters."), { statusCode: 400 });
        // Reuse an identically named folder on retries.
        folder = await groupModel.findOne({ userId: adminId, name: folderName, isDeleted: false });
        if (!folder) folder = await groupModel.findOneAndUpdate(
            { userId: adminId, name: folderName, isDeleted: false, adminFolder: true },
            { $setOnInsert: { userId: adminId, name: folderName, description: "Numbers saved by a super admin", adminFolder: true, isDeleted: false } },
            { upsert: true, returnDocument: "after", runValidators: true },
        );
    }
    return writeContactFolder({ groupId: folder._id }, async ({ session, checkCapacity }) => {
        const existing = await contactModel.find({ groupId: folder._id }).select("phoneNumber").session(session).lean();
        const selected = new Set(numbers);
        const existingIds = existing.filter((contact) => selected.has(normalizeTrackedPhone(contact.phoneNumber))).map((contact) => contact._id);
        const seen = new Set(existing.map((contact) => normalizeTrackedPhone(contact.phoneNumber)));
        const pending = numbers.filter((number) => !seen.has(number));
        await checkCapacity(pending.length);
        if (existingIds.length) {
            await contactModel.updateMany({ _id: { $in: existingIds }, userId: adminId }, { $set: { savedToContacts: true } }, { session });
        }
        let addedCount = 0;
        if (pending.length) {
            const result = await contactModel.bulkWrite(pending.map((phoneNumber) => ({ updateOne: {
                filter: { groupId: folder._id, phoneNumber },
                update: {
                    $set: { savedToContacts: true },
                    $setOnInsert: { userId: adminId, groupId: folder._id, phoneNumber, adminSaved: true, name, ...(description && { customFields: { Description: description } }) },
                },
                upsert: true,
            } })), { ordered: false, session });
            addedCount = result.upsertedCount;
        }
        return { folder: { _id: folder._id, name: folder.name }, addedCount, skippedCount: numbers.length - addedCount };
    });
}
