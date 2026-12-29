import crypto from "crypto";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import config from "../config/config.js";
import userModel from "../models/user.model.js";
import sessionModel from "../models/session.model.js";
import { Notification, NotificationPreference, PushSubscription, PushDelivery } from "../models/notification.model.js";
import { notifySession, notifyUser, notifyRole } from "../services/socket.service.js";
import { authenticateBrowserSession, requestSessionCredentials, revokeBrowserSessions, sessionCookieOptions, tokenHash as hashSessionToken } from "../helpers/browser-session.js";
import { DEFAULT_PLATFORM_SETTINGS, getPlatformSettingsDoc } from "../services/platform-settings.service.js";
import { deleteUserDpImageFile } from "./user.controller.js";
import { isAuditConfigured } from "../services/audit.service.js";
import { upsertRecipientNotification } from "../services/notification.service.js";
import { lookupIpLocation } from "../services/ip-geolocation.service.js";

async function getDeviceSessionPolicy() {
    try {
        const settings = await getPlatformSettingsDoc();
        const rawMax = Number(settings?.maxAllowedDevices);
        const maxAllowedDevices = Number.isInteger(rawMax) && rawMax >= 1 && rawMax <= 10
            ? rawMax
            : DEFAULT_PLATFORM_SETTINGS.maxAllowedDevices;
        const deviceEvictionStrategy = settings?.deviceEvictionStrategy === "block" ? "block" : "fifo";
        return { maxAllowedDevices, deviceEvictionStrategy };
    } catch {
        return {
            maxAllowedDevices: DEFAULT_PLATFORM_SETTINGS.maxAllowedDevices,
            deviceEvictionStrategy: DEFAULT_PLATFORM_SETTINGS.deviceEvictionStrategy,
        };
    }
}

function isAccountExpired(user) {
    return user.status === "expired" || Boolean(user.expiresAt && new Date(user.expiresAt) <= new Date());
}

function getSessionLocation(req) {
    // These headers are meaningful only when the app is behind a configured,
    // trusted proxy that strips client supplied copies and sets its own values.
    if (!req.app.get("trust proxy")) return null;
    const decode = (value) => {
        if (typeof value !== "string" || !value.trim()) return null;
        try { return decodeURIComponent(value.trim()); } catch { return value.trim(); }
    };
    const city = decode(req.headers["cf-ipcity"] || req.headers["x-vercel-ip-city"]);
    const region = decode(req.headers["cf-region"] || req.headers["x-vercel-ip-country-region"]);
    const country = decode(req.headers["cf-ipcountry"] || req.headers["x-vercel-ip-country"]);
    return [city, region, country].filter(Boolean).join(", ") || null;
}

function getClientIp(req) {
    // Render is fronted by Cloudflare and provides these edge-verified client IP headers.
    if (process.env.RENDER === "true") {
        const edgeIp = req.headers["true-client-ip"] || req.headers["cf-connecting-ip"];
        if (typeof edgeIp === "string" && edgeIp.trim()) return edgeIp.trim();
    }
    return req.ip || req.socket?.remoteAddress || null;
}

function serializeAuthUser(user, whiteLabel, sessionFlags = {}) {
    return {
        id: user._id,
        username: user.username,
        email: user.email,
        phone: user.phone || "",
        dp_img: user.dp_img || "",
        role: user.role,
        status: user.status,
        isBlocked: user.status === "blocked",
        accessReason: user.accessReason || "",
        expiresAt: user.expiresAt || null,
        isExpired: sessionFlags.isExpired ?? isAccountExpired(user),
        ...(sessionFlags.includeSessionFlags
            ? {
                isPreview: Boolean(sessionFlags.isPreview),
                isImpersonation: Boolean(sessionFlags.isImpersonation),
                originalAdmin: sessionFlags.originalAdmin || null,
            }
            : {}),
        maxVideoSizeMB: user.maxVideoSizeMB ?? 3,
        featureAccess: user.featureAccess,
        canManageClientCampaignLimits: user.canManageClientCampaignLimits === true,
        auditLogEnabled: isAuditConfigured(),
        whiteLabel,
    };
}

export async function resolveUserWhiteLabel(user) {
    if (!user) return null;
    const now = new Date();
    if (user.role === "Super Admin" && user.whiteLabel?.enabled) {
        return { ...(user.whiteLabel.toObject?.() || user.whiteLabel), isActive: true, isExpired: false };
    }
    if (user.role === "Reseller") {
        const isWlActive = Boolean(user.whiteLabel?.enabled && (!user.whiteLabel?.expiresAt || new Date(user.whiteLabel.expiresAt) > now));
        const isWlExpired = Boolean(user.whiteLabel?.enabled && user.whiteLabel?.expiresAt && new Date(user.whiteLabel.expiresAt) <= now);
        return {
            ...user.whiteLabel?.toObject?.() || user.whiteLabel || {},
            isActive: isWlActive,
            isExpired: isWlExpired,
        };
    }
    if (user.role === "User" && user.resellerId) {
        const reseller = await userModel.findById(user.resellerId).select("username companyName whiteLabel").lean();
        if (reseller?.whiteLabel?.enabled) {
            const isWlActive = !reseller.whiteLabel.expiresAt || new Date(reseller.whiteLabel.expiresAt) > now;
            if (isWlActive) {
                return {
                    ...reseller.whiteLabel.toObject?.() || reseller.whiteLabel,
                    brandName: reseller.whiteLabel.brandName || reseller.companyName || reseller.username,
                    isActive: true,
                    isExpired: false,
                };
            }
        }
    }
    return null;
}

/**
 * Creates a new session for a user and enforces the configured concurrent device limit.
 * Uses platformSettings.maxAllowedDevices and deviceEvictionStrategy ("fifo" or "block").
 */
async function createDeviceSession(user, req, res) {
    const { maxAllowedDevices, deviceEvictionStrategy } = await getDeviceSessionPolicy();
    const now = new Date();

    const previous = req.cookies?.token
        ? await sessionModel.findOne({ tokenHash: hashSessionToken(req.cookies.token) })
        : null;

    // 1. Remove any already expired sessions for cleanliness
    await sessionModel.deleteMany({
        userId: user._id,
        expiresAt: { $lte: now },
    });

    // 2. Fetch existing active sessions sorted by creation time (oldest first)
    const activeSessions = await sessionModel
        .find({
            userId: user._id,
            parentSessionId: null,
            expiresAt: { $gt: now },
        })
        .sort({ createdAt: 1 });

    const replacingOwnSession = Boolean(previous && String(previous.userId) === String(user._id));
    const remainingActive = replacingOwnSession
        ? activeSessions.filter((s) => String(s._id) !== String(previous._id))
        : activeSessions;

    // 3. Enforce configured concurrent device limit (FIFO eviction or block new login)
    if (remainingActive.length >= maxAllowedDevices) {
        if (deviceEvictionStrategy === "block") {
            throw Object.assign(
                new Error(`Device limit of ${maxAllowedDevices} reached. Sign out from an existing device first.`),
                { statusCode: 403, code: "DEVICE_LIMIT_REACHED" }
            );
        }

        const excessCount = remainingActive.length - maxAllowedDevices + 1;
        const sessionsToEvict = remainingActive.slice(0, excessCount);
        const sessionIdsToEvict = sessionsToEvict.map((s) => s._id);

        const closed = await revokeBrowserSessions(sessionIdsToEvict);

        // Instantly notify evicted devices to log them out
        for (const s of closed) {
            notifySession(s._id.toString(), "SESSION_EXPIRED", {
                reason: `Logged out: Device limit of ${maxAllowedDevices} reached by a new login.`,
                forceLogout: true,
            });
        }
    }

    // Replacing this browser's account must also close its old sockets/delegations.
    if (previous) {
        const closed = await revokeBrowserSessions([previous._id]);
        for (const session of closed) notifySession(String(session._id), "SESSION_EXPIRED", { reason: "The account signed into this browser changed.", forceLogout: true });
    }

    // 4. Generate new unique session token
    const token = jwt.sign(
        {
            userId: user._id.toString(),
            nonce: crypto.randomBytes(16).toString("hex"),
        },
        config.JWT_SECRET,
        { expiresIn: "1d" }
    );

    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 1 day

    const clientIp = getClientIp(req);
    const clientUserAgent = req.headers["user-agent"] || "unknown";
    const location = getSessionLocation(req);

    const session = await sessionModel.create({
        userId: user._id,
        tokenHash,
        ip: clientIp,
        location,
        userAgent: clientUserAgent,
        expiresAt,
    });

    if (!location && clientIp) {
        void lookupIpLocation(clientIp).then((resolvedLocation) => {
            if (resolvedLocation) return sessionModel.findByIdAndUpdate(session._id, { location: resolvedLocation });
            return null;
        }).catch(() => {});
    }

    // 5. Set session cookie
    res.cookie("token", token, {
        ...sessionCookieOptions(),
        maxAge: 24 * 60 * 60 * 1000,
    });

    // 6. Realtime notification: inform active sessions query that devices changed
    notifyUser(user._id.toString(), "SESSIONS_CHANGED", {
        action: "login",
        sessionId: session._id.toString(),
    });
    notifyRole("Super Admin", "SESSIONS_CHANGED", {
        action: "login",
        userId: user._id.toString(),
        sessionId: session._id.toString(),
    });

    return { token, session };
}

export async function login(req, res) {
    try {
        const { username, password } = req.body || {};
        const normalizedUsername = typeof username === "string" ? username.trim() : "";

        if (!normalizedUsername || !password) {
            return res.status(400).json({
                message: "Username and password are required",
                success: false,
            });
        }

        const candidates = await userModel.find({
            username: normalizedUsername,
        }).select("+password");

        let user = null;
        for (const candidate of candidates) {
            if (await candidate.comparePassword(password)) {
                user = candidate;
                break;
            }
        }
        if (!user) {
            return res.status(400).json({
                message: "Invalid credentials",
                success: false,
            });
        }

        const { session } = await createDeviceSession(user, req, res);
        const whiteLabel = await resolveUserWhiteLabel(user);

        if (user.role !== "Super Admin" && user.featureAccess?.campaignDp !== true && user.dp_img) {
            const oldDp = user.dp_img;
            await userModel.updateOne({ _id: user._id }, { $set: { dp_img: "" } });
            user.dp_img = "";
            void deleteUserDpImageFile(user._id, oldDp);
        }

        return res.status(200).json({
            message: "Login successful",
            success: true,
            currentSession: { id: session._id },
            user: serializeAuthUser(user, whiteLabel),
        });
    } catch (error) {
        if (error?.statusCode) {
            return res.status(error.statusCode).json({
                message: error.message,
                ...(error.code ? { code: error.code } : {}),
                success: false,
            });
        }
        console.error("Login error:", error);
        return res.status(500).json({
            message: "Internal server error",
            success: false,
        });
    }
}

export async function logout(req, res) {
    try {
        let auth;
        try { auth = await authenticateBrowserSession(requestSessionCredentials(req)); }
        catch (error) { if (error.statusCode !== 401) throw error; }
        if (auth) {
            const { session } = auth;
            const closed = await revokeBrowserSessions([session._id]);
            for (const ended of closed) notifySession(String(ended._id), "SESSION_EXPIRED", { reason: "You have signed out." });
            notifyUser(session.userId.toString(), "SESSIONS_CHANGED", { action: "logout", sessionId: session._id.toString() });
            notifyRole("Super Admin", "SESSIONS_CHANGED", { action: "logout", sessionId: session._id.toString() });
        }

        if (!req.headers["x-account-context"]) res.clearCookie("token", sessionCookieOptions());

        return res.status(200).json({
            message: "Logged out successfully",
            success: true,
        });
    } catch (error) {
        if (!error.statusCode) console.error("Logout error:", error);
        return res.status(error.statusCode || 500).json({
            message: error.statusCode ? error.message : "Internal server error",
            code: error.code,
            success: false,
        });
    }
}

export async function logoutAll(req, res) {
    try {
        const sessions = await sessionModel.find({ userId: req.user._id });
        const sessionIds = sessions.map((s) => s._id.toString());

        const closed = await revokeBrowserSessions(sessionIds);
        if (!req.isPreview && !req.isImpersonation) res.clearCookie("token", sessionCookieOptions());

        // Realtime: notify each evicted device session
        for (const ended of closed) {
            notifySession(String(ended._id), "SESSION_EXPIRED", {
                reason: "All devices have been logged out.",
                forceLogout: true,
            });
        }

        notifyUser(req.user._id.toString(), "SESSIONS_CHANGED", { action: "logout_all" });
        notifyRole("Super Admin", "SESSIONS_CHANGED", { action: "logout_all" });

        return res.status(200).json({
            message: "Logged out from all devices successfully",
            success: true,
        });
    } catch (error) {
        console.error("Logout all error:", error);
        return res.status(500).json({
            message: "Internal server error",
            success: false,
        });
    }
}

// Logout a single session (device) by its session ID without affecting other sessions
export async function logoutSession(req, res) {
    try {
        const { sessionId } = req.params; // session ID to logout
        if (!sessionId) {
            return res.status(400).json({
                message: "Session ID is required",
                success: false,
            });
        }
        // Super Admin can disconnect any session; other users can disconnect only their own
        const query = req.user.role === "Super Admin" ? { _id: sessionId } : { _id: sessionId, userId: req.user._id };
        const session = await sessionModel.findOne(query);
        if (!session) {
            return res.status(404).json({
                message: "Session not found or does not belong to the user",
                success: false,
            });
        }

        const closed = await revokeBrowserSessions([sessionId]);

        // Instantly notify the disconnected device via its dedicated socket room
        for (const ended of closed) notifySession(String(ended._id), "SESSION_EXPIRED", {
            reason: "This device was disconnected from another browser or administrator.", forceLogout: true,
        });

        // Notify user & Super Admin that active sessions changed
        notifyUser(session.userId.toString(), "SESSIONS_CHANGED", {
            action: "logout",
            sessionId,
        });
        notifyRole("Super Admin", "SESSIONS_CHANGED", {
            action: "logout",
            sessionId,
        });

        // If the session being deleted is the current one, also clear cookie
        if (req.session && req.session._id && req.session._id.toString() === sessionId && !req.isPreview && !req.isImpersonation) {
            res.clearCookie("token", sessionCookieOptions());
        }

        return res.status(200).json({
            message: "Session logged out successfully",
            success: true,
        });
    } catch (error) {
        console.error("Logout session error:", error);
        return res.status(500).json({
            message: "Internal server error",
            success: false,
        });
    }
}

export async function getMe(req, res) {
    try {
        if (req.user.role !== "Super Admin" && req.user.featureAccess?.campaignDp !== true && req.user.dp_img) {
            const oldDp = req.user.dp_img;
            await userModel.updateOne({ _id: req.user._id }, { $set: { dp_img: "" } });
            req.user.dp_img = "";
            void deleteUserDpImageFile(req.user._id, oldDp);
        }

        const whiteLabel = await resolveUserWhiteLabel(req.user);
        return res.status(200).json({
            success: true,
            user: serializeAuthUser(req.user, whiteLabel, {
                isExpired: req.accountExpired,
                includeSessionFlags: true,
                isPreview: req.isPreview,
                isImpersonation: req.isImpersonation,
                originalAdmin: req.originalAdmin,
            }),
            currentSession: {
                id: req.session._id,
                ip: req.session.ip,
                userAgent: req.session.userAgent,
                createdAt: req.session.createdAt,
            },
        });
    } catch (error) {
        console.error("GetMe error:", error);
        return res.status(500).json({
            message: "Internal server error",
            success: false,
        });
    }
}

export async function getActiveSessions(req, res) {
    try {
        const [{ maxAllowedDevices, deviceEvictionStrategy }, sessions] = await Promise.all([
            getDeviceSessionPolicy(),
            sessionModel
                .find({
                    userId: req.user._id,
                    parentSessionId: null,
                    expiresAt: { $gt: new Date() },
                })
                .sort({ createdAt: -1 }),
        ]);

        for (const session of sessions) {
            if (session.location || !session.ip) continue;
            void lookupIpLocation(session.ip).then((location) => {
                if (!location) return null;
                return sessionModel.updateMany(
                    { userId: req.user._id, ip: session.ip, location: null },
                    { $set: { location } },
                );
            }).catch(() => {});
        }

        return res.status(200).json({
            success: true,
            activeCount: sessions.length,
            maxAllowedDevices,
            deviceEvictionStrategy,
            sessions: sessions.map((s) => ({
                id: s._id,
                ip: s.ip,
                location: s.location,
                userAgent: s.userAgent,
                createdAt: s.createdAt,
                isCurrentDevice: s._id.toString() === req.session?._id?.toString(),
            })),
        });
    } catch (error) {
        console.error("GetActiveSessions error:", error);
        return res.status(500).json({
            message: "Internal server error",
            success: false,
        });
    }
}

export async function changePassword(req, res) {
    try {
        const { currentPassword, newPassword } = req.body;
        if (!currentPassword || !newPassword) {
            return res.status(400).json({
                message: "Current password and new password are required.",
                success: false,
            });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({
                message: "New password must be at least 6 characters long.",
                success: false,
            });
        }

        const user = await userModel.findById(req.user._id).select("+password");
        if (!user) {
            return res.status(404).json({ message: "User not found.", success: false });
        }

        const isMatch = await user.comparePassword(currentPassword);
        if (!isMatch) {
            return res.status(400).json({
                message: "Current password is incorrect.",
                success: false,
            });
        }

        // 1. Assign raw new password — userSchema.pre("save") hook will hash it ONCE with bcrypt
        user.password = newPassword;
        await user.save();

        // 2. Security: Revoke all other active sessions to prevent compromised/stolen sessions from staying valid
        const currentSessionId = req.session?._id ? req.session._id.toString() : null;
        const otherSessions = await sessionModel.find({
            userId: user._id,
            ...(currentSessionId ? { _id: { $ne: req.session._id } } : {}),
        });

        if (otherSessions.length > 0) {
            const otherIds = otherSessions.map((s) => s._id);
            const closed = await revokeBrowserSessions(otherIds);

            // Instantly notify evicted devices via their dedicated socket room
            for (const s of closed) {
                notifySession(s._id.toString(), "SESSION_EXPIRED", {
                    reason: "Password was changed. Please log in with your new password.",
                    forceLogout: true,
                });
            }

            notifyUser(user._id.toString(), "SESSIONS_CHANGED", { action: "password_change_revocation" });
            notifyRole("Super Admin", "SESSIONS_CHANGED", {
                action: "password_change_revocation",
                userId: user._id.toString(),
            });
        }

        return res.status(200).json({
            success: true,
            message: "Password changed successfully. All other active sessions have been signed out.",
            revokedSessionsCount: otherSessions.length,
        });
    } catch (error) {
        console.error("Change password error:", error);
        return res.status(500).json({
            message: "Failed to change password.",
            success: false,
        });
    }
}

/**
 * POST /api/auth/forgot-password
 * ------------------------------
 * Public endpoint to request password assistance.
 * Identifies the user by username, resolves the reseller who created that user,
 * and creates an urgent notification for that reseller.
 */
export async function forgotPassword(req, res) {
    try {
        const { username } = req.body || {};
        const normalizedUsername = typeof username === "string" ? username.trim() : "";

        if (!normalizedUsername) {
            return res.status(400).json({
                success: false,
                message: "Please enter your username.",
            });
        }

        const escaped = normalizedUsername.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const user = await userModel.findOne({
            $or: [
                { usernameLower: normalizedUsername.toLowerCase() },
                { username: { $regex: new RegExp("^" + escaped + "$", "i") } },
            ],
        });

        // If no user matches, return a generic message to prevent account enumeration
        if (!user) {
            return res.status(200).json({
                success: true,
                message: "If an account with that username exists, a notification has been sent to your account manager.",
            });
        }

        // Find the reseller who created this user
        let manager = null;
        if (user.resellerId) {
            manager = await userModel.findOne({ _id: user.resellerId, role: "Reseller" });
        }
        if (!manager && user.createdBy) {
            manager = await userModel.findById(user.createdBy);
        }
        // Fallback to Super Admin if user was created directly by Super Admin or has no reseller
        if (!manager) {
            manager = await userModel.findOne({ role: "Super Admin" });
        }

        if (manager) {
            const version = Date.now();
            const groupKey = "user:" + user._id + ":security:password-reset";
            const eventId = "pwd-reset:" + user._id + ":" + version;
            const targetPath = manager.role === "Super Admin"
                ? (user.role === "Reseller" ? "/admin/resellers?search=" + encodeURIComponent(user.username) : "/admin/users?search=" + encodeURIComponent(user.username))
                : "/reseller/users?search=" + encodeURIComponent(user.username);

            const title = "Password reset request: " + user.username;
            const body = "User \"" + user.username + "\" (" + (user.email || "No email") + ") requested assistance with resetting their password.";

            const notification = await upsertRecipientNotification({
                recipientId: manager._id,
                groupKey,
                payload: {
                    recipientRole: manager.role,
                    eventId,
                    lastEventId: eventId,
                    itemType: "user",
                    itemId: String(user._id),
                    changeType: "security",
                    fieldKey: "password-reset",
                    version,
                    category: "accounts",
                    priority: "urgent",
                    title,
                    body,
                    href: targetPath,
                    subjectUserId: user._id,
                    managed: false,
                },
            });

            try {
                const preference = await NotificationPreference.findOne({ userId: manager._id }).lean();
                if (!preference || preference.pushCategories.includes("accounts")) {
                    const subscriptions = await PushSubscription.find({ userId: manager._id }).select("_id").lean();
                    for (const subscription of subscriptions) {
                        await PushDelivery.updateOne(
                            { notificationId: notification._id, subscriptionId: subscription._id },
                            { $setOnInsert: { userId: manager._id } },
                            { upsert: true }
                        );
                    }
                }
            } catch (pushErr) {
                console.warn("Could not queue push for password reset notification:", pushErr.message);
            }
        }

        return res.status(200).json({
            success: true,
            message: "If an account with that username exists, a notification has been sent to your account manager.",
        });
    } catch (error) {
        console.error("ForgotPassword error:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to submit password reset request. Please try again.",
        });
    }
}

export default {
    login,
    logout,
    logoutAll,
    logoutSession,
    getMe,
    getActiveSessions,
    changePassword,
    forgotPassword,
};
