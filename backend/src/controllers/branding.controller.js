import { BRAND_COLOR_FIELDS, BRAND_COLOR_PATTERN, brandColors } from "../../../shared/brandingColors.js";
import crypto from "crypto";
import path from "path";
import { writeFile, unlink, mkdir } from "fs/promises";
import mongoose from "mongoose";
import sharp from "sharp";
import userModel from "../models/user.model.js";
import { upsertRecipientNotification } from "../services/notification.service.js";
import { extractSubdomain, resolveBrandingCandidates, validateSubdomain } from "../helpers/subdomain.helper.js";
import { formatBrandingHost } from "../../../shared/subdomain.js";
import cloudinary, { isCloudinaryConfigured } from "../config/cloudinary.config.js";
import { broadcastAll, notifyResellerClients, notifyRole, notifyUser } from "../services/socket.service.js";

function serializeSubdomainRequest(wl = {}) {
    const request = wl?.subdomainRequest || {};
    return {
        requestedSubdomain: request.requestedSubdomain || "",
        status: request.status || "none",
        requestedAt: request.requestedAt || null,
        reviewedAt: request.reviewedAt || null,
        rejectionReason: request.rejectionReason || "",
    };
}

function serializeResellerBranding(user) {
    const isSuperAdmin = user.role === "Super Admin";
    const now = new Date();
    const wl = user.whiteLabel || {};
    const isEnabled = isSuperAdmin ? true : Boolean(wl.enabled);
    const expiresAt = isSuperAdmin ? null : (wl.expiresAt || null);
    const isExpired = isSuperAdmin ? false : Boolean(isEnabled && expiresAt && new Date(expiresAt) <= now);
    const isActive = isSuperAdmin ? true : Boolean(isEnabled && (!expiresAt || new Date(expiresAt) > now));
    return {
        enabled: isEnabled,
        expiresAt,
        isActive,
        isExpired,
        subdomain: wl.subdomain || "",
        ...(isSuperAdmin ? {} : { subdomainRequest: serializeSubdomainRequest(wl) }),
        brandName: wl.brandName || "",
        logoUrl: wl.logoUrl || "",
        ...brandColors(wl),
    };
}

async function sendSubdomainNotification(recipients, { groupKey, title, body, href, subjectUserId, priority = "normal" }) {
    try {
        const list = Array.isArray(recipients) ? recipients : [recipients];
        for (const recipient of list) {
            if (!recipient?._id) continue;
            const version = Date.now();
            const eventId = `subdomain:${subjectUserId}:${version}`;
            await upsertRecipientNotification({
                recipientId: recipient._id,
                groupKey,
                payload: {
                    recipientRole: recipient.role,
                    eventId,
                    lastEventId: eventId,
                    itemType: "user",
                    itemId: String(subjectUserId),
                    changeType: "branding",
                    fieldKey: "subdomainRequest",
                    version,
                    category: "accounts",
                    priority,
                    title,
                    body,
                    href,
                    subjectUserId,
                    managed: false,
                },
            });
        }
    } catch (error) {
        console.warn("Subdomain notification skipped:", error.message);
    }
}

function assertBrandingWritable(user, res, forbiddenMessage) {
    if (!user || !["Reseller", "Super Admin"].includes(user.role)) {
        res.status(403).json({ message: forbiddenMessage, success: false });
        return null;
    }

    const isSuperAdmin = user.role === "Super Admin";
    if (isSuperAdmin) return true;

    const now = new Date();
    const isEnabled = Boolean(user.whiteLabel?.enabled);
    const isExpired = Boolean(isEnabled && user.whiteLabel?.expiresAt && new Date(user.whiteLabel.expiresAt) <= now);
    if (!isEnabled) {
        res.status(403).json({
            message: "White-label access has not been granted by Super Admin.",
            success: false,
        });
        return null;
    }
    if (isExpired) {
        res.status(403).json({
            message: "Your white-label access has expired. Please contact Super Admin to renew.",
            success: false,
        });
        return null;
    }
    return false;
}

export async function deleteBrandLogoFile(userId, logoUrl) {
    if (!logoUrl || typeof logoUrl !== "string") return;
    try {
        const filename = path.basename(logoUrl);
        const ownedLogoFile = new RegExp(`^logo_${userId}_[a-f0-9-]+\\.webp$`, "i");
        if (logoUrl === `/uploads/white-label-logos/${filename}` && ownedLogoFile.test(filename)) {
            await unlink(path.join(process.cwd(), "uploads", "white-label-logos", filename)).catch(() => {});
            return;
        }
        if (isCloudinaryConfigured() && logoUrl.startsWith("https://res.cloudinary.com/")) {
            const match = logoUrl.match(/white-label-logos\/([^./?#]+)/);
            const publicId = match?.[1];
            if (publicId && new RegExp(`^logo_${userId}_[a-f0-9-]+$`, "i").test(publicId)) {
                await cloudinary.uploader
                    .destroy(`white-label-logos/${publicId}`, { resource_type: "image", invalidate: true })
                    .catch(() => {});
            }
        }
    } catch (cleanupErr) {
        if (cleanupErr.code !== "ENOENT") {
            console.warn("Failed to delete previous brand logo:", cleanupErr.message);
        }
    }
}

const brandingCache = new Map();
const BRANDING_CACHE_TTL_MS = 30_000;

export function invalidateBrandingCache() {
    brandingCache.clear();
}

function broadcastBrandingUpdate(user) {
    invalidateBrandingCache();
    notifyUser(user._id, "WHITE_LABEL_BRANDING_UPDATED", {
        whiteLabel: user.whiteLabel,
    });
    if (user.role === "Reseller") {
        notifyResellerClients(user._id, "WHITE_LABEL_BRANDING_UPDATED", {
            resellerId: user._id,
        });
    } else if (user.role === "Super Admin") {
        broadcastAll("WHITE_LABEL_BRANDING_UPDATED", {
            platform: true,
        });
    }
}

const DEFAULT_BRANDING = {
    isWhiteLabeled: false,
    brandName: "Promotion",
    logoUrl: "https://res.cloudinary.com/dyfjy8kmv/image/upload/v1793689940/Navy_Blue_Bird_Chat_Logo_n0udpf.webp",
    ...brandColors(),
    subdomain: "",
};

async function getPlatformBranding() {
    const superAdmin = await userModel.findOne({
        role: "Super Admin",
        $or: ["brandName", "logoUrl", ...Object.keys(BRAND_COLOR_FIELDS)].map(key => ({
            ["whiteLabel." + key]: { $exists: true, $nin: ["", null] },
        })),
    }).select("whiteLabel").lean();
    const wl = superAdmin?.whiteLabel;
    if (!wl) return DEFAULT_BRANDING;
    return {
        ...DEFAULT_BRANDING,
        isWhiteLabeled: true,
        brandName: wl.brandName || DEFAULT_BRANDING.brandName,
        logoUrl: wl.logoUrl || DEFAULT_BRANDING.logoUrl,
        ...brandColors(wl),
    };
}

/**
 * Public endpoint: Resolve branding for incoming request based on subdomain or host.
 * GET /api/branding/resolve?subdomain=xyz or Host header
 */
export async function resolveBranding(req, res) {
    try {
        const hostHeader = req.query.host || req.headers.host || "";
        const candidates = resolveBrandingCandidates(req.query.subdomain, hostHeader);
        const cacheKey = `${mongoose.connection?.id ?? 0}:${candidates.join("|")}`;
        const cached = brandingCache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
            res.setHeader?.("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
            return res.status(200).json({ success: true, branding: cached.branding });
        }

        let resolvedBranding;
        let cacheUntil = Date.now() + BRANDING_CACHE_TTL_MS;

        if (!candidates.length) {
            resolvedBranding = await getPlatformBranding();
        } else {
            const candidateSubdomain = candidates[0];
            const now = new Date();
            const reseller = await userModel.findOne({
                role: "Reseller",
                status: "active",
                "whiteLabel.enabled": true,
                "whiteLabel.subdomain": candidates.length === 1 ? candidates[0] : { $in: candidates },
                $or: [
                    { "whiteLabel.expiresAt": null },
                    { "whiteLabel.expiresAt": { $gt: now } },
                ],
            }).select("username companyName whiteLabel").lean();

            if (!reseller) {
                resolvedBranding = {
                    ...await getPlatformBranding(),
                    subdomain: candidateSubdomain,
                };
            } else {
                const wl = reseller.whiteLabel || {};
                if (wl.expiresAt) {
                    const exp = new Date(wl.expiresAt).getTime();
                    if (Number.isFinite(exp)) cacheUntil = Math.min(cacheUntil, exp);
                }
                resolvedBranding = {
                    isWhiteLabeled: true,
                    subdomain: wl.subdomain,
                    brandName: wl.brandName || reseller.companyName || reseller.username || "Promotion",
                    logoUrl: wl.logoUrl || DEFAULT_BRANDING.logoUrl,
                    ...brandColors(wl),
                    resellerId: reseller._id,
                };
            }
        }

        if (cacheUntil > Date.now()) {
            if (brandingCache.size >= 200) {
                const oldest = brandingCache.keys().next().value;
                if (oldest) brandingCache.delete(oldest);
            }
            brandingCache.set(cacheKey, { branding: resolvedBranding, expiresAt: cacheUntil });
        }

        res.setHeader?.("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
        return res.status(200).json({ success: true, branding: resolvedBranding });
    } catch (error) {
        console.error("resolveBranding error:", error);
        return res.status(500).json({
            message: "Failed to resolve branding.",
            success: false,
            branding: DEFAULT_BRANDING,
        });
    }
}

/**
 * Authenticated endpoint: Get branding configuration for the logged-in Reseller.
 * GET /api/reseller/branding
 */
export async function getResellerBranding(req, res) {
    try {
        const user = await userModel.findById(req.user._id).select("role username companyName whiteLabel");
        if (!user || !["Reseller", "Super Admin"].includes(user.role)) {
            return res.status(403).json({
                message: "Only Resellers and Super Admin can access branding settings.",
                success: false,
            });
        }

        return res.status(200).json({
            success: true,
            branding: serializeResellerBranding(user),
        });
    } catch (error) {
        console.error("getResellerBranding error:", error);
        return res.status(500).json({
            message: "Failed to fetch branding settings.",
            success: false,
        });
    }
}

/**
 * Authenticated endpoint: Update branding settings for the logged-in Reseller.
 * Resellers cannot directly assign subdomains; those go through requestResellerSubdomain.
 * PATCH /api/reseller/branding
 */
export async function updateResellerBranding(req, res) {
    try {
        const user = await userModel.findById(req.user._id);
        const isSuperAdmin = assertBrandingWritable(
            user,
            res,
            "Only Resellers and Super Admin can update branding settings."
        );
        if (isSuperAdmin === null) return;

        user.whiteLabel = user.whiteLabel || {};
        if (isSuperAdmin) {
            user.whiteLabel.enabled = true;
        }
        const { brandName } = req.body;

        if (!isSuperAdmin && Object.hasOwn(req.body, "subdomain")) {
            return res.status(403).json({
                message: "Subdomain changes require Super Admin approval. Submit a subdomain request instead.",
                success: false,
            });
        }

        // Brand Name validation
        if (Object.hasOwn(req.body, "brandName")) {
            const trimmed = String(brandName || "").trim();
            if (trimmed.length > 30) {
                return res.status(400).json({
                    message: "Website name cannot exceed 30 characters.",
                    success: false,
                });
            }
            user.whiteLabel.brandName = trimmed;
        }

        for (const [key, [label]] of Object.entries(BRAND_COLOR_FIELDS)) {
            if (!Object.hasOwn(req.body, key)) continue;
            const value = req.body[key] ?? "";
            const color = typeof value === "string" ? value.trim() : value;
            if (typeof color !== "string" || (color && !BRAND_COLOR_PATTERN.test(color))) {
                return res.status(400).json({
                    message: `${label} must be a valid hex color code.`,
                    success: false,
                });
            }
            user.whiteLabel[key] = color;
        }

        await user.save();

        broadcastBrandingUpdate(user);

        return res.status(200).json({
            success: true,
            message: "Branding settings saved successfully.",
            branding: serializeResellerBranding(user),
        });
    } catch (error) {
        console.error("updateResellerBranding error:", error);
        return res.status(500).json({
            message: "Failed to update branding settings.",
            success: false,
        });
    }
}

/**
 * Authenticated endpoint: Upload custom logo for the logged-in Reseller.
 * POST /api/reseller/branding/logo
 */
export async function uploadResellerLogo(req, res) {
    let savedFilePath = null;
    let uploadedCloudinaryPublicId = null;

    try {
        const user = await userModel.findById(req.user._id);
        const isSuperAdmin = assertBrandingWritable(
            user,
            res,
            "Only Resellers and Super Admin can upload branding logos."
        );
        if (isSuperAdmin === null) return;

        if (isSuperAdmin && user.whiteLabel) {
            user.whiteLabel.enabled = true;
        }

        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ message: "No logo file uploaded.", success: false });
        }

        // Convert & optimize using sharp to WebP
        const imageBuffer = await sharp(req.file.buffer)
            .rotate()
            .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
            .webp({ quality: 85 })
            .toBuffer();

        const isCloudinaryActive = isCloudinaryConfigured();
        const useCloudinary = process.env.USE_CLOUDINARY === "true" || (isCloudinaryActive && process.env.USE_CLOUDINARY !== "false");

        let logoUrl;

        if (useCloudinary) {
            if (!isCloudinaryActive) {
                return res.status(500).json({
                    message: "Cloudinary configuration is missing for logo storage.",
                    success: false,
                });
            }

            const publicId = `logo_${user._id}_${crypto.randomUUID()}`;
            logoUrl = await new Promise((resolve, reject) => {
                const uploadStream = cloudinary.uploader.upload_stream(
                    {
                        folder: "white-label-logos",
                        resource_type: "image",
                        format: "webp",
                        public_id: publicId,
                        use_filename: false,
                        overwrite: false,
                    },
                    (error, result) => {
                        if (error) {
                            console.error("Cloudinary logo upload error:", error);
                            reject(error);
                        } else {
                            uploadedCloudinaryPublicId = result.public_id || publicId;
                            resolve(result.secure_url);
                        }
                    }
                );
                uploadStream.end(imageBuffer);
            });
        } else {
            const uploadDirectory = path.join(process.cwd(), "uploads", "white-label-logos");
            const filename = `logo_${user._id}_${crypto.randomUUID()}.webp`;
            savedFilePath = path.join(uploadDirectory, filename);
            await mkdir(uploadDirectory, { recursive: true });
            await writeFile(savedFilePath, imageBuffer);
            logoUrl = `/uploads/white-label-logos/${filename}`;
        }

        const oldLogoUrl = user.whiteLabel?.logoUrl || "";

        user.whiteLabel = user.whiteLabel || {};
        user.whiteLabel.logoUrl = logoUrl;
        await user.save();

        if (oldLogoUrl && oldLogoUrl !== logoUrl) {
            await deleteBrandLogoFile(user._id, oldLogoUrl);
        }

        broadcastBrandingUpdate(user);

        return res.status(200).json({
            success: true,
            message: "Brand logo uploaded successfully.",
            logoUrl,
        });
    } catch (error) {
        console.error("uploadResellerLogo error:", error);
        if (uploadedCloudinaryPublicId) {
            cloudinary.uploader.destroy(uploadedCloudinaryPublicId, { resource_type: "image" }).catch(() => {});
        }
        if (savedFilePath) {
            await unlink(savedFilePath).catch(() => {});
        }
        return res.status(500).json({
            message: error.message || "Failed to upload brand logo.",
            success: false,
        });
    }
}

/**
 * Authenticated endpoint: Remove custom logo for the logged-in Reseller.
 * DELETE /api/reseller/branding/logo
 */
export async function removeResellerLogo(req, res) {
    try {
        const user = await userModel.findById(req.user._id);
        const isSuperAdmin = assertBrandingWritable(
            user,
            res,
            "Only Resellers and Super Admin can modify branding."
        );
        if (isSuperAdmin === null) return;

        const oldLogoUrl = user.whiteLabel?.logoUrl || "";

        user.whiteLabel = user.whiteLabel || {};
        user.whiteLabel.logoUrl = "";
        await user.save();

        if (oldLogoUrl) {
            await deleteBrandLogoFile(user._id, oldLogoUrl);
        }

        broadcastBrandingUpdate(user);

        return res.status(200).json({
            success: true,
            message: "Brand logo removed successfully.",
        });
    } catch (error) {
        console.error("removeResellerLogo error:", error);
        return res.status(500).json({
            message: "Failed to remove brand logo.",
            success: false,
        });
    }
}

/**
 * Reseller: Submit a subdomain request for Super Admin approval.
 * POST /api/branding/reseller/subdomain-request
 */
export async function requestResellerSubdomain(req, res) {
    try {
        const user = await userModel.findById(req.user._id);
        const isSuperAdmin = assertBrandingWritable(
            user,
            res,
            "Only Resellers with active white-label access can request a subdomain."
        );
        if (isSuperAdmin === null) return;
        if (isSuperAdmin) {
            return res.status(403).json({
                message: "Platform branding does not require a reseller subdomain request.",
                success: false,
            });
        }

        const subValidation = validateSubdomain(req.body?.subdomain);
        if (!subValidation.valid) {
            return res.status(400).json({ message: subValidation.error, success: false });
        }
        const normalized = subValidation.normalized;

        if ((user.whiteLabel?.subdomain || "") === normalized) {
            return res.status(400).json({
                message: `"${normalized}" is already your active subdomain.`,
                success: false,
            });
        }

        const conflict = await userModel.exists({
            _id: { $ne: user._id },
            role: "Reseller",
            $or: [
                { "whiteLabel.subdomain": normalized },
                {
                    "whiteLabel.subdomainRequest.status": "pending",
                    "whiteLabel.subdomainRequest.requestedSubdomain": normalized,
                },
            ],
        });
        if (conflict) {
            return res.status(409).json({
                message: `The subdomain "${normalized}" is already taken or waiting for approval.`,
                success: false,
            });
        }

        user.whiteLabel = user.whiteLabel || {};
        user.whiteLabel.subdomainRequest = {
            requestedSubdomain: normalized,
            status: "pending",
            requestedAt: new Date(),
            reviewedAt: null,
            reviewedBy: null,
            rejectionReason: "",
        };
        user.$locals.actor = { _id: user._id, role: user.role, username: user.username };
        await user.save();

        const superAdmins = await userModel.find({ role: "Super Admin" }).select("_id role").lean();
        await sendSubdomainNotification(superAdmins, {
            groupKey: `subdomain-request:${user._id}`,
            title: `Subdomain approval request: ${normalized}`,
            body: `Reseller "${user.username}" requested "${formatBrandingHost(normalized)}".`,
            href: `/admin/resellers?account=${user._id}`,
            subjectUserId: user._id,
            priority: "urgent",
        });

        broadcastBrandingUpdate(user);
        notifyRole("Super Admin", "SUBDOMAIN_REQUEST_UPDATED", {
            resellerId: user._id,
            status: "pending",
            requestedSubdomain: normalized,
        });

        return res.status(200).json({
            success: true,
            message: "Subdomain request submitted. Waiting for Super Admin approval.",
            branding: serializeResellerBranding(user),
        });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({
                message: "This subdomain is already taken or waiting for approval.",
                success: false,
            });
        }
        console.error("requestResellerSubdomain error:", error);
        return res.status(500).json({
            message: "Failed to submit subdomain request.",
            success: false,
        });
    }
}

/**
 * Reseller: Withdraw a pending subdomain request.
 * DELETE /api/branding/reseller/subdomain-request
 */
export async function cancelResellerSubdomainRequest(req, res) {
    try {
        const user = await userModel.findById(req.user._id);
        const isSuperAdmin = assertBrandingWritable(
            user,
            res,
            "Only Resellers with active white-label access can update subdomain requests."
        );
        if (isSuperAdmin === null) return;
        if (isSuperAdmin) {
            return res.status(403).json({
                message: "Only Resellers can cancel reseller subdomain requests.",
                success: false,
            });
        }

        if (user.whiteLabel?.subdomainRequest?.status !== "pending") {
            return res.status(400).json({
                message: "There is no pending subdomain request to cancel.",
                success: false,
            });
        }

        user.whiteLabel.subdomainRequest = {
            requestedSubdomain: "",
            status: "none",
            requestedAt: null,
            reviewedAt: null,
            reviewedBy: null,
            rejectionReason: "",
        };
        user.$locals.actor = { _id: user._id, role: user.role, username: user.username };
        await user.save();

        broadcastBrandingUpdate(user);
        notifyRole("Super Admin", "SUBDOMAIN_REQUEST_UPDATED", {
            resellerId: user._id,
            status: "none",
        });

        return res.status(200).json({
            success: true,
            message: "Subdomain request cancelled.",
            branding: serializeResellerBranding(user),
        });
    } catch (error) {
        console.error("cancelResellerSubdomainRequest error:", error);
        return res.status(500).json({
            message: "Failed to cancel subdomain request.",
            success: false,
        });
    }
}

/**
 * Super Admin: List reseller subdomain requests.
 * GET /api/branding/subdomain-requests
 */
export async function getSubdomainRequests(req, res) {
    try {
        const statusFilter = req.query?.status;
        const statuses = statusFilter && ["pending", "approved", "rejected"].includes(statusFilter)
            ? [statusFilter]
            : ["pending", "approved", "rejected"];
        const resellers = await userModel
            .find({
                role: "Reseller",
                "whiteLabel.subdomainRequest.status": { $in: statuses },
            })
            .select("username email companyName whiteLabel")
            .sort({ "whiteLabel.subdomainRequest.requestedAt": -1, updatedAt: -1 })
            .lean();

        const requests = resellers.map((reseller) => {
            const reqInfo = serializeSubdomainRequest(reseller.whiteLabel);
            return {
                resellerId: reseller._id,
                username: reseller.username,
                email: reseller.email,
                companyName: reseller.companyName || "",
                currentSubdomain: reseller.whiteLabel?.subdomain || "",
                whiteLabelEnabled: Boolean(reseller.whiteLabel?.enabled),
                ...reqInfo,
            };
        });

        return res.status(200).json({ success: true, requests });
    } catch (error) {
        console.error("getSubdomainRequests error:", error);
        return res.status(500).json({
            message: "Failed to fetch subdomain requests.",
            success: false,
        });
    }
}

/**
 * Super Admin: Approve or reject a reseller's pending subdomain request.
 * PATCH /api/branding/subdomain-requests/:resellerId
 */
export async function reviewSubdomainRequest(req, res) {
    try {
        const { resellerId } = req.params;
        const { decision, rejectionReason } = req.body || {};
        if (!mongoose.isValidObjectId(resellerId)) {
            return res.status(400).json({ message: "Invalid reseller account ID.", success: false });
        }
        if (!["approve", "reject"].includes(decision)) {
            return res.status(400).json({ message: "Decision must be approve or reject.", success: false });
        }

        const reseller = await userModel.findById(resellerId);
        if (!reseller || reseller.role !== "Reseller") {
            return res.status(404).json({ message: "Reseller account not found.", success: false });
        }

        const pendingRequest = reseller.whiteLabel?.subdomainRequest;
        if (pendingRequest?.status !== "pending" || !pendingRequest?.requestedSubdomain) {
            return res.status(400).json({
                message: "This reseller does not have a pending subdomain request.",
                success: false,
            });
        }

        const requested = String(pendingRequest.requestedSubdomain).trim().toLowerCase();

        if (decision === "approve") {
            const subValidation = validateSubdomain(requested);
            if (!subValidation.valid) {
                return res.status(400).json({ message: subValidation.error, success: false });
            }
            const takenByOther = await userModel.exists({
                _id: { $ne: reseller._id },
                role: "Reseller",
                "whiteLabel.subdomain": subValidation.normalized,
            });
            if (takenByOther) {
                return res.status(409).json({
                    message: `The subdomain "${subValidation.normalized}" is already owned by another reseller.`,
                    success: false,
                });
            }

            reseller.whiteLabel.subdomain = subValidation.normalized;
            reseller.whiteLabel.subdomainRequest = {
                requestedSubdomain: subValidation.normalized,
                status: "approved",
                requestedAt: pendingRequest.requestedAt || new Date(),
                reviewedAt: new Date(),
                reviewedBy: req.user._id,
                rejectionReason: "",
            };
        } else {
            reseller.whiteLabel.subdomainRequest = {
                requestedSubdomain: requested,
                status: "rejected",
                requestedAt: pendingRequest.requestedAt || new Date(),
                reviewedAt: new Date(),
                reviewedBy: req.user._id,
                rejectionReason: String(rejectionReason || "").trim().slice(0, 300),
            };
        }

        reseller.$locals.actor = { _id: req.user._id, role: req.user.role, username: req.user.username };
        await reseller.save();

        await sendSubdomainNotification(reseller, {
            groupKey: `subdomain-review:${reseller._id}`,
            title: decision === "approve"
                ? `Subdomain "${requested}" approved`
                : `Subdomain request "${requested}" rejected`,
            body: decision === "approve"
                ? `Your workspace address https://${formatBrandingHost(requested)} is now active.`
                : reseller.whiteLabel.subdomainRequest.rejectionReason
                    ? `Reason: ${reseller.whiteLabel.subdomainRequest.rejectionReason}`
                    : `Your request for "${formatBrandingHost(requested)}" was not approved. You can submit a new subdomain request in Settings.`,
            href: "/reseller/settings?tab=branding",
            subjectUserId: reseller._id,
            priority: "normal",
        });

        broadcastBrandingUpdate(reseller);
        notifyRole("Super Admin", "SUBDOMAIN_REQUEST_UPDATED", {
            resellerId: reseller._id,
            status: reseller.whiteLabel.subdomainRequest.status,
            subdomain: reseller.whiteLabel.subdomain || "",
        });

        return res.status(200).json({
            success: true,
            message: decision === "approve"
                ? `Approved subdomain "${requested}" for ${reseller.username}.`
                : `Rejected subdomain request "${requested}" for ${reseller.username}.`,
            reseller: {
                id: reseller._id,
                username: reseller.username,
                whiteLabel: reseller.whiteLabel,
            },
        });
    } catch (error) {
        if (error?.code === 11000) {
            return res.status(409).json({
                message: "This subdomain is already owned by another reseller.",
                success: false,
            });
        }
        console.error("reviewSubdomainRequest error:", error);
        return res.status(500).json({
            message: "Failed to review subdomain request.",
            success: false,
        });
    }
}

