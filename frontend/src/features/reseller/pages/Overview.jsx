import { useAuth } from "@/features/auth/hooks/useAuth";
import { Link } from "react-router";
import { Coins, Plus, Megaphone, Users, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { QueryState } from "@/features/dashboard/components/shared";
import { RecentCampaigns, AccountList } from "@/features/dashboard/components/OverviewPanels";
import OverviewMetricCards from "@/features/dashboard/components/OverviewMetricCards";
import { useResellerQuery } from "../hooks/useReseller";
import { useCreditRates } from "@/features/credits/hooks/useCredits";
import { buttonCampaignRateLabel, formatCreditRatePaisa } from "@/lib/format";
import { hasCampaignButtonAccess } from "../../../../../shared/campaignCreditPricing.js";
import DashboardGreeting from "@/features/dashboard/components/DashboardGreeting";

export default function Overview() {
  const { user: signedInUser } = useAuth();
  const overview = useResellerQuery("overview");
  const campaigns = useResellerQuery("campaigns", { limit: 6 });
  const accounts = useResellerQuery("accounts", { limit: 5 });
  const balance = useResellerQuery("myBalance");
  const rates = useCreditRates();
  const stats = overview.data?.stats;
  const purchaseRates = rates.data?.purchaseRates;
  const wallet = balance.data?.wallet;
  const username = signedInUser?.username || "Reseller";

  const statusBreakdown = stats?.campaigns?.statusBreakdown || {};
  const totalCampaigns = overview.isSuccess ? (stats?.campaigns?.totalCampaigns ?? 0) : null;
  const completedCampaigns = overview.isSuccess
    ? (statusBreakdown.completed || 0) + (statusBreakdown.sent || 0)
    : null;

  const totalUsers = overview.isSuccess ? (stats?.clients?.totalClients ?? 0) : null;
  const activeUsers = overview.isSuccess ? (stats?.clients?.activeClients ?? 0) : null;

  const campaignCredits = wallet?.creditBalances?.CAMPAIGN?.available ?? 0;
  const filteringCredits = wallet?.creditBalances?.NUMBER_FILTERING?.available ?? 0;

  return <div className="portal-overview reseller-overview">
    <DashboardGreeting username={username} description="Manage campaigns, client accounts, and credits." action={<><Button variant="outline" nativeButton={false} render={<Link to="/reseller/credits?recharge=new" />}><Wallet />Recharge credits</Button><Button disabled={signedInUser?.isPreview} nativeButton={false} render={<Link to="/reseller/credits?allocate=new" />}><Plus />Allocate credits</Button></>} />
    <QueryState query={balance} variant="cards"><OverviewMetricCards className="dashboard-summary-metrics" columns={4} items={[
      {
        label: "Available credits",
        brandSlot: "credits",
        metrics: [
          { label: "Campaign", value: campaignCredits },
          { label: "Number filtering", value: filteringCredits },
        ],
        caption: wallet?.isLocked ? "Locked · contact your administrator" : null,
        icon: Wallet,
        path: "/reseller/credits",
        accent: true,
      },
      {
        label: "Campaigns",
        brandSlot: "campaigns",
        metrics: [
          { label: "Total campaigns", value: totalCampaigns },
          { label: "Completed", value: completedCampaigns },
        ],
        loading: overview.isPending,
        icon: Megaphone,
        path: "/reseller/campaigns",
        tone: "blue",
      },
      {
        label: "User accounts",
        brandSlot: "users",
        metrics: [
          { label: "Total users", value: totalUsers },
          { label: "Active", value: activeUsers },
        ],
        loading: overview.isPending,
        icon: Users,
        path: "/reseller/users",
        tone: "pink",
      },
      {
        label: "Purchase rates",
        brandSlot: "network",
        metrics: [
          { label: "Campaign", value: formatCreditRatePaisa(purchaseRates?.CAMPAIGN?.unitPriceInr), valueSuffix: "paise/credit", loading: rates.isPending },
          { label: "Number filtering", value: formatCreditRatePaisa(purchaseRates?.NUMBER_FILTERING?.unitPriceInr), valueSuffix: "paise/credit", loading: rates.isPending },
        ],
        caption: rates.isError ? "Pricing unavailable" : rates.isSuccess && hasCampaignButtonAccess(signedInUser)
          ? buttonCampaignRateLabel(rates.data.campaignButtonRatePaisa) : null,
        icon: Coins,
        path: "/reseller/credits?recharge=new",
        tone: "purple",
        className: "reseller-purchase-rates",
      },
    ]} /></QueryState>
    <div className="dashboard-two-column"><RecentCampaigns query={campaigns} base="/reseller" showOwner cards /><AccountList query={accounts} base="/reseller" role="User" /></div>
  </div>;
}
