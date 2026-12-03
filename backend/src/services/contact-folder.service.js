import mongoose from "mongoose";
import groupModel from "../models/group.model.js";
import contactModel from "../models/contact.model.js";
import { normalizeTrackedPhone, parseTrackedPhones } from "../helpers/recipient-tracking.js";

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

export async function saveCampaignContactFolder(adminId, sourceUserId, username, phoneNumbers) {
    const numbers = parseTrackedPhones(phoneNumbers);
    const name = String(username || "Campaign user").trim().slice(0, 100) || "Campaign user";
    const source = { userId: adminId, sourceUserId, isDeleted: false };
    let folder = await groupModel.findOne(source);
    if (!folder) {
        // Attach an existing, manually named folder without moving its contacts.
        folder = await groupModel.findOneAndUpdate(
            { userId: adminId, name, isDeleted: false, sourceUserId: { $exists: false } },
            { $set: { sourceUserId } }, { returnDocument: "after" },
        );
    }
    if (!folder) {
        // The ID keeps different people with the same name in separate folders.
        // The UI uses the populated user's name as the card title.
        for (const folderName of [name, `${name.slice(0, 72)} (${String(sourceUserId)})`]) {
            try {
                folder = await groupModel.findOneAndUpdate(source, {
                    $setOnInsert: { ...source, name: folderName, adminFolder: true, description: "Numbers saved from this user's campaigns" },
                }, { upsert: true, returnDocument: "after", runValidators: true });
                break;
            } catch (error) {
                if (error.code !== 11000) throw error;
                folder = await groupModel.findOne(source);
                if (folder) break;
            }
        }
    }
    if (!folder) throw Object.assign(new Error("Unable to create this user's whitelist folder. Please try again."), { statusCode: 409 });
    const result = await saveContactFolder(adminId, { phoneNumbers: numbers, groupId: String(folder._id) });
    return { ...result, folder: { ...result.folder, name, sourceUserId: String(sourceUserId) } };
}

export async function saveContactFolder(adminId, body = {}) {
    const numbers = parseTrackedPhones(body.phoneNumbers);
    let folder;
    if (body.groupId) {
        if (!mongoose.isObjectIdOrHexString(body.groupId)) throw Object.assign(new Error("Invalid folder ID."), { statusCode: 400 });
        // Admin monitoring contacts must never land in a user's visible folder.
        folder = await groupModel.findOne({ _id: body.groupId, userId: adminId, isDeleted: false });
        if (!folder) throw Object.assign(new Error("Choose one of your whitelist folders."), { statusCode: 404 });
    } else {
        const name = typeof body.newFolderName === "string" ? body.newFolderName.trim() : "";
        if (!name || name.length > 100) throw Object.assign(new Error("Enter a folder name of up to 100 characters."), { statusCode: 400 });
        // Reuse an identically named folder on retries.
        folder = await groupModel.findOne({ userId: adminId, name, isDeleted: false });
        if (!folder) folder = await groupModel.findOneAndUpdate(
            { userId: adminId, name, isDeleted: false, adminFolder: true },
            { $setOnInsert: { userId: adminId, name, description: "Numbers saved by a super admin", adminFolder: true, isDeleted: false } },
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
                update: { $set: { savedToContacts: true }, $setOnInsert: { userId: adminId, groupId: folder._id, phoneNumber, adminSaved: true } },
                upsert: true,
            } })), { ordered: false, session });
            addedCount = result.upsertedCount;
        }
        return { folder: { _id: folder._id, name: folder.name }, addedCount, skippedCount: numbers.length - addedCount };
    });
}
