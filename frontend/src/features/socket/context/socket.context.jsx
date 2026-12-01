import { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthContext } from "@/features/auth/context/auth.context.jsx";
import { toast } from "@/components/ui/toast";
import { useNotificationAction } from "@/features/notifications/hooks/useNotifications";
import { getSubdomainRequestNotification } from "@/features/notifications/lib/notification.utils.js";
import { syncPushAccount, clearPushOwner } from "@/features/notifications/services/push";
import { clearCurrentSessionToken, getSessionRequestScope, isSessionRequestCurrent, isSessionControlInProgress } from "@/api/sessionToken";
import { accountRestriction } from "../../../../../shared/accountAccess.js";
import { SocketContext } from "./socket-context";

export const SocketProvider = ({ children, navigate }) => {
    const { user } = useAuthContext();
    const accountId = user?.id || user?._id;
    const preview = Boolean(user?.isPreview);
    const delegated = preview || Boolean(user?.isImpersonation);
    const isAdmin = user?.role === "Super Admin" && !delegated;
    const queryClient = useQueryClient();
    const { mutate: markNotificationRead } = useNotificationAction();
    const [connectedSocket, setConnectedSocket] = useState(null);
    const restriction = accountRestriction(user);
    const notificationRestriction = useRef(restriction);

    useEffect(() => {
        notificationRestriction.current = restriction;
        if (delegated) return;
        if (!accountId || preview || restriction) void clearPushOwner().catch(() => {});
        else void syncPushAccount(accountId).catch(() => {});
    }, [accountId, preview, delegated, restriction]);

    useEffect(() => {
        if (!accountId) { void clearPushOwner().catch(() => {}); return; }
        const scope = getSessionRequestScope();
        const socket = io(import.meta.env.VITE_BACKEND_URL || (import.meta.env.DEV ? "http://localhost:3000" : (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000")), {
            auth: { token: scope.token, context: scope.context, accountId, sessionId: user.sessionId }, withCredentials: true,
            transports: ["websocket", "polling"], reconnectionAttempts: Infinity,
            reconnectionDelay: 1000, reconnectionDelayMax: 15000,
        });
        const refreshNotifications = () => queryClient.invalidateQueries({ queryKey: ["notifications", accountId] });
        const refreshSupport = () => queryClient.invalidateQueries({ queryKey: ["support", accountId] });
        const refreshFiltering = () => queryClient.invalidateQueries({ queryKey: ["number-filtering", accountId] });
        const refreshAccounts = () => {
            for (const key of [
                "admin",
                "admin-campaigns",
                "reseller",
                "reseller-campaigns",
                "user",
                "userBalance",
                "wallet",
                "myWalletBalance",
                "myBalance",
                "creditTransactions",
                "creditPurchases",
                "credit-balance-result",
                "credit-reconciliation",
                "managedUsers",
                "clientUsers",
                "dashboardStats",
                "campaignDailyUsage",
            ]) queryClient.invalidateQueries({ queryKey: [key] });
        };
        const visibility = () => socket.emit("NOTIFICATION_VISIBILITY", { visible: document.visibilityState === "visible" });
        let hasConnectedBefore = false;
        let hadDisconnect = false;
        socket.on("connect", () => {
            setConnectedSocket(socket);
            visibility();
            // Skip immediate invalidation on the initial handshake when views just mounted and fetched fresh data;
            // still refresh on actual socket reconnects so events missed while offline sync immediately.
            if (hasConnectedBefore && hadDisconnect) {
                void queryClient.invalidateQueries({ queryKey: ["authUser"] });
                refreshNotifications();
                refreshAccounts();
                refreshSupport();
                refreshFiltering();
            }
            hasConnectedBefore = true;
            hadDisconnect = false;
        });
        socket.on("disconnect", () => {
            hadDisconnect = true;
            setConnectedSocket(null);
        });
        socket.on("connect_error", error => {
            if (!isSessionControlInProgress() && isSessionRequestCurrent(scope) && /session|manager|signed.in|authentication|changed/i.test(error.message)) window.dispatchEvent(new CustomEvent("auth:unauthorized"));
        });
        socket.on("NOTIFICATIONS_CHANGED", refreshNotifications);
        for (const event of ["SUPPORT_CONVERSATION_UPDATED", "SUPPORT_CONVERSATION_ASSIGNED", "SUPPORT_CONVERSATION_REVOKED"]) socket.on(event, refreshSupport);
        socket.on("SUPPORT_CONVERSATION_CREATED", () => {
            void refreshSupport();
            toast.add({ title: "New support conversation", description: "Open Support to view the group.", type: "info" });
        });
        socket.on("SUPPORT_ESCALATION_ALERT", () => {
            void refreshSupport();
            void refreshNotifications();
        });
        socket.on("NOTIFICATION_CREATED", (data) => {
            if (notificationRestriction.current) return;
            const toastId = data.toastId || `notification-${data.id}`;
            if (document.visibilityState === "visible") {
                const request = isAdmin ? getSubdomainRequestNotification(data) : null;
                toast.add(request ? {
                    id: toastId,
                    title: "New white-label request",
                    description: request.host && request.requester ? `${request.requester} requested ${request.host}.` : data.body,
                    type: "info",
                    actionProps: {
                        children: "Review request",
                        onClick: () => {
                            toast.close(toastId);
                            if (!isSessionRequestCurrent(scope)) return;
                            if (data.id) markNotificationRead({ id: data.id, read: true });
                            void navigate(request.href);
                        },
                    },
                } : { id: toastId, title: data.title, type: "info" });
            }

            // Update inbox in-place by notification ID and keep unread badge accurate
            queryClient.setQueriesData({ queryKey: ["notifications", accountId] }, (old) => {
                if (!old || !Array.isArray(old.items)) return old;
                const existingIndex = old.items.findIndex((item) => String(item._id) === String(data.id));
                let updatedItems = [...old.items];
                let newUnreadCount = old.unreadCount || 0;

                if (existingIndex !== -1) {
                    const existing = updatedItems[existingIndex];
                    if (existing.readAt) newUnreadCount += 1;
                    const updated = {
                        ...existing,
                        title: data.title || existing.title,
                        body: data.body || existing.body,
                        readAt: null,
                        createdAt: new Date().toISOString(),
                    };
                    updatedItems.splice(existingIndex, 1);
                    updatedItems.unshift(updated);
                } else {
                    newUnreadCount += 1;
                }

                return {
                    ...old,
                    items: updatedItems,
                    unreadCount: newUnreadCount,
                };
            });

            refreshNotifications();
        });
        // Existing socket events keep business screens current. Persistent
        // notifications own the toast so the same event is not shown twice.
        socket.on("WALLET_UPDATED", refreshAccounts);
        for (const event of ["PURCHASE_REQUEST_RECEIVED", "PURCHASE_FLAGGED", "PURCHASE_PROOF_FIXED", "PURCHASE_APPROVED", "PURCHASE_REJECTED"]) {
            socket.on(event, () => queryClient.invalidateQueries({ queryKey: ["creditPurchases", accountId] }));
        }
        socket.on("NUMBER_FILTER_REQUEST_UPDATED", refreshFiltering);
        socket.on("MEDIA_UPLOAD_LIMITS_CHANGED", () => {
            queryClient.invalidateQueries({ queryKey: ["media-upload-limits"] });
            queryClient.invalidateQueries({ queryKey: ["admin"] });
            queryClient.invalidateQueries({ queryKey: ["reseller"] });
        });
        for (const event of ["WHITE_LABEL_BRANDING_UPDATED", "WHITE_LABEL_ACCESS_UPDATED", "SUBDOMAIN_REQUEST_UPDATED"]) {
            socket.on(event, () => {
                queryClient.invalidateQueries({ queryKey: ["authUser"] });
                queryClient.invalidateQueries({ queryKey: ["resellerBranding"] });
                queryClient.invalidateQueries({ queryKey: ["subdomain-branding"] });
                queryClient.invalidateQueries({ queryKey: ["admin"] });
            });
        }
        socket.on("ACCOUNT_ACCESS_CHANGED", (access) => {
            if (access?.status) {
                notificationRestriction.current = accountRestriction(access);
                queryClient.setQueryData(["authUser"], current => current ? { ...current, ...access } : current);
            }
            queryClient.invalidateQueries({ queryKey: ["authUser"] });
            refreshAccounts();
        });
        const refreshCampaigns = () => {
            refreshAccounts();
            for (const key of [
                "campaigns",
                "campaignsList",
                "admin-campaigns",
                "reseller-campaigns",
                "userCampaigns",
                "user-campaigns",
                "campaign",
                "campaign-detail",
                "campaign-report",
                "campaignDailyUsage",
            ]) queryClient.invalidateQueries({ queryKey: [key] });
        };
        for (const event of [
            "CAMPAIGN_UPDATED",
            "NEW_CAMPAIGN_SUBMITTED",
            "CLIENT_CAMPAIGN_LAUNCHED",
            "CLIENT_CAMPAIGN_UPDATED",
        ]) socket.on(event, refreshCampaigns);
        socket.on("REVIEW_PIN_CHANGED", (data) => {
            if (accountId) queryClient.invalidateQueries({ queryKey: ["review-pins"] });
            if (typeof window !== "undefined" && localStorage.getItem("review_lead_dev") === "true" && data?.action === "create") {
                const desc = data.description ? (data.description.length > 60 ? data.description.slice(0, 57) + "…" : data.description) : "New review pin";
                toast.add({
                    title: `📍 New Pin (${data.testerName || "Tester"})`,
                    description: `On ${data.page || "page"}: "${desc}"`,
                    type: "info",
                });
            }
        });
        socket.on("SESSIONS_CHANGED", () => {
            queryClient.invalidateQueries({ queryKey: ["accountSessions"] });
            queryClient.invalidateQueries({ queryKey: ["activeSessions"] });
        });
        socket.on("SESSION_EXPIRED", (data) => {
            if (isSessionControlInProgress() || !isSessionRequestCurrent(scope)) return;
            if (!delegated) void clearPushOwner().catch(() => {});
            const signedOut = data?.reason === "You have signed out.";
            toast.add({
                title: signedOut ? "Signed out successfully" : "Please sign in again",
                description: signedOut
                    ? "Sign in again to access your account."
                    : data?.reason || "Your sign-in has expired. Sign in again to continue.",
                type: "info",
            });
            clearCurrentSessionToken();
            window.dispatchEvent(new CustomEvent("auth:unauthorized"));
        });
        const storage = (event) => { if (event.key === "notification-sync") refreshNotifications(); };
        const pushed = (event) => { if (event.data?.type === "NOTIFICATIONS_CHANGED") refreshNotifications(); };
        document.addEventListener("visibilitychange", visibility);
        window.addEventListener("storage", storage);
        navigator.serviceWorker?.addEventListener("message", pushed);
        return () => {
            socket.disconnect();
            queryClient.removeQueries({ queryKey: ["support", accountId] });
            document.removeEventListener("visibilitychange", visibility);
            window.removeEventListener("storage", storage);
            navigator.serviceWorker?.removeEventListener("message", pushed);
        };
    }, [accountId, user?.sessionId, preview, delegated, isAdmin, markNotificationRead, navigate, queryClient]);

    return <SocketContext.Provider value={{ socket: connectedSocket }}>{children}</SocketContext.Provider>;
};
