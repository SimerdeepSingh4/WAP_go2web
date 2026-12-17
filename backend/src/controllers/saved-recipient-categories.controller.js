import userModel from "../models/user.model.js";
import { normalizeReportCategoryReasons, REPORT_DELIVERY_STATUSES } from "../../../shared/campaignSpreadsheet.js";

export async function listSavedRecipientCategories(req, res) {
    const user = await userModel.findById(req.user._id).select("+savedRecipientCategories").lean();
    const categories = Object.entries(user?.savedRecipientCategories || {}).map(([id, category]) => ({ id, ...category }));
    res.json({ categories: categories.sort((a, b) => a.name.localeCompare(b.name)) });
}

export async function saveRecipientCategory(req, res) {
    const { name, status, billing, reasons = {} } = req.body || {};
    if (typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
        !REPORT_DELIVERY_STATUSES.includes(status) || !["keep", "refund"].includes(billing)) {
        return res.status(400).json({ message: "Choose a category name, delivery status and credit status." });
    }
    let normalized;
    try { normalized = normalizeReportCategoryReasons({ saved: reasons }).saved; }
    catch (error) { return res.status(400).json({ message: error.message }); }
    const id = Buffer.from(name.trim().toLowerCase()).toString("hex");
    const category = { name: name.trim(), status, billing, reasons: normalized };
    await userModel.updateOne({ _id: req.user._id }, { $set: { [`savedRecipientCategories.${id}`]: category } });
    res.json({ category: { id, ...category } });
}

export async function removeSavedRecipientCategory(req, res) {
    if (!/^[a-f0-9]{2,640}$/.test(req.params.id)) return res.status(400).json({ message: "Invalid saved category." });
    await userModel.updateOne({ _id: req.user._id }, { $unset: { [`savedRecipientCategories.${req.params.id}`]: 1 } });
    res.sendStatus(204);
}
