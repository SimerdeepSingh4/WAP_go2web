import test from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import mongoose from "mongoose";
import xlsx from "xlsx";
import { defaultExcelColumns } from "../../../shared/campaignSpreadsheet.js";

Object.assign(process.env, {
  MONGO_URI: "mongodb://127.0.0.1:1/unused",
  JWT_SECRET: "phase3-test-jwt-secret",
  REDIS_HOST: "127.0.0.1",
  REDIS_PORT: "6379",
  REDIS_PASSWORD: "test-only",
  AUDIT_SIGNING_KEY: "phase3-credit-posting-test-signing-key",
  DOTENV_CONFIG_QUIET: "true",
});

const { default: userModel } = await import("../models/user.model.js");
const { default: walletModel } = await import("../models/wallet.model.js");
const { default: campaignModel } = await import("../models/campaign.model.js");
const { default: transactionModel } = await import("../models/transaction.model.js");
const { AuditEvent, AuditHead } = await import("../models/audit.model.js");
const { default: CreditOperation } = await import("../models/credit-operation.model.js");
const { default: CreditPurchaseRate } = await import("../models/credit-purchase-rate.model.js");
const { default: CreditPurchase } = await import("../models/credit-purchase.model.js");
const { default: NumberFilterRequest } = await import("../models/number-filter-request.model.js");
await import("../models/template.model.js");
const { postCreditMovement } = await import("../services/credit-posting.service.js");
const { inspectCreditAccount } = await import("../services/credit-evidence.service.js");
const { updatePlatformSettings } = await import("./platform-settings.controller.js");
const { getRates, setBuyerButtonCampaignRate } = await import("./credit-rate.controller.js");
const { retryCreditController, runCreditTransaction } = await import("../helpers/credit-operation.js");
const {
  createCampaign,
  cancelScheduledCampaign,
  downloadRecipientReport,
  exportRecipientDraft,
  updateCampaignRecipientsManagement,
  saveCampaignReport,
  getCampaignById,
} = await import("./campaign.controller.js");

function mockResponse() {
  const res = {
    statusCode: 200,
    body: null,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    send(data) {
      this.body = data;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  return res;
}

test("Phase 3 — Campaign Debit and Report Refunds", async (t) => {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  mongoose.set("autoIndex", false);
  await mongoose.connect(replSet.getUri("phase3_tests"));

  await Promise.all([
    userModel,
    walletModel,
    campaignModel,
    transactionModel,
    AuditEvent,
    AuditHead,
    CreditOperation,
    CreditPurchaseRate,
    CreditPurchase,
    NumberFilterRequest,
  ].map((m) => m.init().catch(() => {})));

  await Promise.all([
    walletModel,
    campaignModel,
    transactionModel,
    AuditEvent,
    AuditHead,
    CreditOperation,
  ].map((m) => m.createIndexes().catch(() => {})));

  const superAdminId = new mongoose.Types.ObjectId();
  const superAdmin = {
    _id: superAdminId,
    username: "superadmin_p3",
    email: "superadmin_p3@test.local",
    role: "Super Admin",
    status: "active",
  };
  await userModel.collection.insertOne({ ...superAdmin, password: "Password123!" });
  await walletModel.create([{ userId: superAdminId, balance: 0 }]);

  const userId = new mongoose.Types.ObjectId();
  const user = {
    _id: userId,
    username: "user_p3",
    email: "user_p3@test.local",
    role: "User",
    status: "active",
    ratePerMsg: 15, // Legacy rate field must NOT be used for Phase 3 row counting
  };
  await userModel.collection.insertOne({ ...user, password: "Password123!" });
  await walletModel.create([{ userId, balance: 0 }]);

  // Seed user with 200 Campaign Credits
  await runCreditTransaction(async (session) => {
    await postCreditMovement({
      session,
      operationKey: `seed-campaign-credits:${userId}`,
      type: "ALLOCATE",
      category: "CAMPAIGN",
      amount: 200,
      toUser: userId,
      performedBy: superAdminId,
      notes: "Initial grant of 200 Campaign Credits",
    });
    await postCreditMovement({
      session, operationKey: "seed-legacy-balance:" + userId, type: "ALLOCATE",
      amount: 3_000, toUser: userId, performedBy: superAdminId,
    });
  }, { walletIds: [userId] });

  let createdCampaignId = null;
  // Generate 100 rows: 90 unique numbers + 10 duplicate rows
  const uniqueNumbers = Array.from({ length: 90 }, (_, i) => `9198000000${String(i).padStart(2, "0")}`);
  const duplicateNumbers = uniqueNumbers.slice(0, 10);
  const submittedRecipients = [...uniqueNumbers, ...duplicateNumbers]; // exactly 100 rows

  await t.test("1. Row count debit: 100 submitted rows (with duplicates) debits 100 Campaign Credits (1 credit / row)", async () => {
    assert.equal(submittedRecipients.length, 100);

    const req = {
      user,
      body: {
        campaignTitle: "Phase 3 Broadcast Test",
        messageBody: "Testing Phase 3 row count debit and refunds",
        recipients: submittedRecipients,
        schedule: "now",
      },
      files: {},
      params: {},
      query: {},
    };
    const res = mockResponse();

    await retryCreditController(createCampaign, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 201, `Failed to create campaign: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);
    assert.equal(res.body.creditDeduction.amount, 100, "Must debit exactly 100 Campaign Credits, not ratePerMsg * 100");
    assert.equal(res.body.creditDeduction.remainingBalance, 100, "Wallet remaining balance must be 200 - 100 = 100");

    createdCampaignId = res.body.data._id;
    const campaignInDb = await campaignModel.findById(createdCampaignId).lean();
    assert.equal(campaignInDb.totalRecipients, 100);
    assert.equal(campaignInDb.maskReportNumbers, false);
    assert.equal(campaignInDb.creditsDeducted, 100);
    assert.equal(campaignInDb.category, "CAMPAIGN");
    assert.ok(campaignInDb.campaignCreditCharge, "campaignCreditCharge subdocument must exist");
    assert.equal(campaignInDb.campaignCreditCharge.submittedRowCount, 100);

    // Verify ledger posting
    const chargeTx = await transactionModel.findOne({ campaignId: createdCampaignId, type: "DEDUCT" }).lean();
    assert.ok(chargeTx, "DEDUCT transaction must exist");
    assert.equal(chargeTx.category, "CAMPAIGN");
    assert.equal(chargeTx.amount, 100);

    // Check user wallet in DB
    const userWallet = await walletModel.findOne({ userId }).lean();
    assert.equal(userWallet.creditBalances.CAMPAIGN.available, 100);
  });

  await t.test("2. Insufficient Campaign Credits check: attempting to spend more than available fails cleanly", async () => {
    // Current available is 100 Campaign Credits. Attempt to submit 150 rows.
    const excessRecipients = Array.from({ length: 150 }, (_, i) => `91981000${String(i).padStart(4, "0")}`);
    const req = {
      user,
      body: {
        campaignTitle: "Excess Campaign",
        messageBody: "Will fail due to insufficient credits",
        recipients: excessRecipients,
        schedule: "now",
      },
      files: {},
      params: {},
      query: {},
    };
    const res = mockResponse();

    await retryCreditController(createCampaign, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /Insufficient Campaign Credits/i);

    // Verify the legacy balance cannot fund this new campaign.
    // Both wallet balances remain untouched.
    const userWallet = await walletModel.findOne({ userId }).lean();
    assert.equal(userWallet.creditBalances.CAMPAIGN.available, 100);
    assert.equal(userWallet.balance, 3000);
  });

  await t.test("3. Super Admin exemption: Super Admin creates campaigns with 0 debit", async () => {
    const recipients = ["919820000001", "919820000002", "919820000003"];
    const req = {
      user: superAdmin,
      body: {
        category: "CAMPAIGN",
        campaignTitle: "Admin Announcement",
        messageBody: "Free broadcast from admin",
        recipients,
        schedule: "now",
      },
      files: {},
      params: {},
      query: {},
    };
    const res = mockResponse();

    await retryCreditController(createCampaign, { walletIds: [] })(req, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.creditDeduction, null, "Super admin should not have a credit deduction");
  });

  await t.test("4. Recipient report refund: Super Admin refunds 1 credit per rejected row", async () => {
    // Campaign has 100 rows submitted. Mark 10 rows (the duplicates) as rejected/refund.
    const campaign = await campaignModel.findById(createdCampaignId);
    assert.ok(campaign);

    // Prepare recipient entries: rows 91 to 100 (10 duplicates) marked for refund, rows 1 to 90 delivered
    const entries = submittedRecipients.map((phone, idx) => {
      const rowNumber = idx + 1;
      const isDuplicate = idx >= 90;
      return {
        rowNumber,
        phoneNumber: phone,
        status: isDuplicate ? "failed" : "delivered",
        category: isDuplicate ? "Duplicate number" : "WhatsApp Successful",
        billingAction: isDuplicate ? "refund" : "deduct",
      };
    });

    const req = {
      user: superAdmin,
      params: { id: String(createdCampaignId) },
      body: {
        entries,
        saveMode: "publish",
        status: "completed",
        spreadsheetRevision: 0,
      },
    };
    const res = mockResponse();

    await retryCreditController(updateCampaignRecipientsManagement, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 200, `Failed to update recipients: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.data.publishedSpreadsheet.rows[0].phoneNumber, submittedRecipients[0]);
    assert.ok(res.body.refundInfo, "refundInfo must be present");
    assert.equal(res.body.refundInfo.netRefundDelta, 10, "Must refund exactly 10 Campaign Credits (1 per rejected row)");

    // User wallet should now have 100 + 10 = 110 Campaign Credits
    const userWallet = await walletModel.findOne({ userId }).lean();
    assert.equal(userWallet.creditBalances.CAMPAIGN.available, 110);

    // Verify REFUND transaction
    const refundTx = await transactionModel.findOne({ campaignId: createdCampaignId, type: "REFUND" }).lean();
    assert.ok(refundTx);
    assert.equal(refundTx.category, "CAMPAIGN");
    assert.equal(refundTx.amount, 10);
  });

  await t.test("5. Settlement comparison: publishing the same report again prevents refunding twice", async () => {
    const campaign = await campaignModel.findById(createdCampaignId);
    // Submit the exact same report revision with the same 10 rejected rows
    const entries = submittedRecipients.map((phone, idx) => {
      const rowNumber = idx + 1;
      const isDuplicate = idx >= 90;
      return {
        rowNumber,
        phoneNumber: phone,
        status: isDuplicate ? "failed" : "delivered",
        category: isDuplicate ? "Duplicate number" : "WhatsApp Successful",
        billingAction: isDuplicate ? "refund" : "deduct",
      };
    });

    const req = {
      user: superAdmin,
      params: { id: String(createdCampaignId) },
      body: {
        entries,
        saveMode: "publish",
        status: "completed",
        spreadsheetRevision: campaign.spreadsheetRevision || 0,
      },
    };
    const res = mockResponse();

    await retryCreditController(updateCampaignRecipientsManagement, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.refundInfo, null, "No new refund delta; same rows cannot be refunded twice");

    // Balance should still be 110
    const userWallet = await walletModel.findOne({ userId }).lean();
    assert.equal(userWallet.creditBalances.CAMPAIGN.available, 110);
  });

  await t.test("6. Revision refund: adding 5 more rejected rows refunds only the net delta (+5 credits)", async () => {
    const campaign = await campaignModel.findById(createdCampaignId);
    // Rows 1 to 5 now also rejected (+5 credits) in addition to duplicates
    const entries = submittedRecipients.map((phone, idx) => {
      const rowNumber = idx + 1;
      const isFailed = idx < 5;
      const isDuplicate = idx >= 90;
      const isRefund = isFailed || isDuplicate;
      return {
        rowNumber,
        phoneNumber: phone,
        status: isRefund ? "failed" : "delivered",
        category: isDuplicate ? "Duplicate number" : isFailed ? "Non-WhatsApp Failed" : "WhatsApp Successful",
        billingAction: isRefund ? "refund" : "deduct",
      };
    });

    const req = {
      user: superAdmin,
      params: { id: String(createdCampaignId) },
      body: {
        entries,
        saveMode: "publish",
        status: "completed",
        spreadsheetRevision: campaign.spreadsheetRevision || 0,
      },
    };
    const res = mockResponse();

    await retryCreditController(updateCampaignRecipientsManagement, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.refundInfo);
    assert.equal(res.body.refundInfo.netRefundDelta, 5, "Net delta must be 15 - 10 = 5 credits");

    // User wallet should now have 110 + 5 = 115 Campaign Credits
    const userWallet = await walletModel.findOne({ userId }).lean();
    assert.equal(userWallet.creditBalances.CAMPAIGN.available, 115);
  });

  await t.test("7. Draft mode is read-only for credit purposes", async () => {
    const campaign = await campaignModel.findById(createdCampaignId);
    const balanceBefore = (await walletModel.findOne({ userId }).lean()).creditBalances.CAMPAIGN.available;

    // Save as draft with 50 refund entries
    const entries = submittedRecipients.map((phone, idx) => {
      const rowNumber = idx + 1;
      return {
        rowNumber,
        phoneNumber: phone,
        status: idx < 50 ? "failed" : "delivered",
        category: idx < 50 ? "Non-WhatsApp Failed" : "WhatsApp Successful",
        billingAction: idx < 50 ? "refund" : "deduct",
      };
    });

    const req = {
      user: superAdmin,
      params: { id: String(createdCampaignId) },
      body: {
        entries,
        saveMode: "draft",
        spreadsheetRevision: campaign.spreadsheetRevision || 0,
      },
    };
    const res = mockResponse();

    await retryCreditController(updateCampaignRecipientsManagement, { walletIds: [userId] })(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.refundInfo, null, "Draft save must not trigger credit refund");

    // Balance must not change
    const balanceAfter = (await walletModel.findOne({ userId }).lean()).creditBalances.CAMPAIGN.available;
    assert.equal(balanceAfter, balanceBefore);
  });

  await t.test("8. Cancellation refund: cancelling a pending campaign refunds unreversed row debits", async () => {
    // Create a new campaign with 25 rows
    const recipients = Array.from({ length: 25 }, (_, i) => `9198300000${String(i).padStart(2, "0")}`);
    const createReq = {
      user,
      body: {
        category: "CAMPAIGN",
        campaignTitle: "Cancellable Campaign",
        messageBody: "Testing cancellation refund",
        recipients,
        schedule: "later",
        scheduledTime: new Date(Date.now() + 3600000).toISOString(),
      },
      files: {},
      params: {},
      query: {},
    };
    const createRes = mockResponse();

    await retryCreditController(createCampaign, { walletIds: [userId] })(createReq, createRes);
    assert.equal(createRes.statusCode, 201);
    const cancellableId = createRes.body.data._id;

    // Balance was 115, debited 25 -> 90
    const walletAfterCreate = await walletModel.findOne({ userId }).lean();
    assert.equal(walletAfterCreate.creditBalances.CAMPAIGN.available, 90);

    // Cancel campaign
    const cancelReq = {
      user,
      params: { id: String(cancellableId) },
      body: {},
    };
    const cancelRes = mockResponse();

    await retryCreditController(cancelScheduledCampaign, { walletIds: [userId] })(cancelReq, cancelRes);
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.body.refundInfo.amount, 25, "Must refund all 25 Campaign Credits");

    // Balance returns to 115
    const walletAfterCancel = await walletModel.findOne({ userId }).lean();
    assert.equal(walletAfterCancel.creditBalances.CAMPAIGN.available, 115);

    // Double cancellation must be blocked
    const againRes = mockResponse();
    await cancelScheduledCampaign(cancelReq, againRes);
    assert.equal(againRes.statusCode, 400);
    assert.equal(againRes.body.success, false);
  });

  await t.test("9. Accounting view: getCampaignById returns charged, refunded, and net Campaign Credits", async () => {
    const req = {
      user,
      params: { id: String(createdCampaignId) },
    };
    const res = mockResponse();

    await getCampaignById(req, res);
    assert.equal(res.statusCode, 200);
    const data = res.body.data;
    assert.equal(data.creditsDeducted, 100, "Original charge was 100");
    assert.equal(data.settledRefundCredits, 15, "Settled refunds are 15");
    assert.equal(data.netCredits, 85, "Net credits must be 100 - 15 = 85");
  });


  await t.test("A published correction re-debits an accepted row and settles equal revisions once", async () => {
    const buildEntries = count => submittedRecipients.map((phoneNumber, index) => ({
      rowNumber: index + 1, phoneNumber, status: index < count ? "failed" : "delivered",
      billingAction: index < count ? "refund" : "keep", tabKey: index < count ? "wrong" : "delivered",
    }));
    async function publish(entries) {
      const campaign = await campaignModel.findById(createdCampaignId);
      const res = mockResponse();
      await updateCampaignRecipientsManagement({
        user: superAdmin, params: { id: createdCampaignId },
        body: { entries, saveMode: "publish", spreadsheetRevision: campaign.spreadsheetRevision },
      }, res);
      return res;
    }
    const forged = buildEntries(10);
    forged[0].phoneNumber = "1234567890";
    assert.equal((await publish(forged)).statusCode, 400);
    const bulk = mockResponse();
    await saveCampaignReport({ user: superAdmin, params: { id: createdCampaignId },
      body: { categories: [{ name: "Rejected", billingAction: "refund", numbers: ["1234567890"] }] } }, bulk);
    assert.equal(bulk.statusCode, 400);
    const corrected = await publish(buildEntries(10));
    assert.equal(corrected.statusCode, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.refundInfo.netRefundDelta, -5);
    assert.equal((await publish(buildEntries(10))).body.refundInfo, null);
    assert.equal((await publish(buildEntries(11))).body.refundInfo.netRefundDelta, 1);
    assert.equal((await publish(buildEntries(10))).body.refundInfo.netRefundDelta, -1);
    const original = await transactionModel.findOne({ campaignId: createdCampaignId, chargeReference: 'campaign:' + createdCampaignId });
    const corrections = await transactionModel.find({ campaignId: createdCampaignId, type: "DEDUCT", originalTransactionId: original._id });
    assert.deepEqual(corrections.map(row => row.amount), [5, 1]);
    const final = mockResponse();
    await getCampaignById({ user, params: { id: createdCampaignId } }, final);
    assert.equal(final.body.data.netCredits, 90);
  });

  await t.test("Independent category message status and custom tab deliveryStatus persist on publish", async () => {
    const campaign = await campaignModel.findById(createdCampaignId);
    const entries = submittedRecipients.map((phoneNumber, index) => {
      if (index < 10) {
        return {
          rowNumber: index + 1,
          phoneNumber,
          status: "failed",
          category: "Delivered override",
          tabKey: "custom_failed_keep",
          billingAction: "keep",
        };
      }
      if (index < 20) {
        return {
          rowNumber: index + 1,
          phoneNumber,
          status: "delivered",
          category: "Goodwill credit",
          tabKey: "custom_delivered_refund",
          billingAction: "refund",
        };
      }
      return {
        rowNumber: index + 1,
        phoneNumber,
        status: "delivered",
        category: "Delivered / valid",
        tabKey: "delivered",
        billingAction: "keep",
      };
    });

    const res = mockResponse();
    await updateCampaignRecipientsManagement(
      {
        user: superAdmin,
        params: { id: createdCampaignId },
        body: {
          entries,
          customTabs: [
            { key: "custom_failed_keep", label: "Delivered override", defaultBilling: "keep", deliveryStatus: "failed" },
            { key: "custom_delivered_refund", label: "Goodwill credit", defaultBilling: "refund", deliveryStatus: "delivered" },
          ],
          saveMode: "publish",
          spreadsheetRevision: campaign.spreadsheetRevision,
        },
      },
      res
    );

    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const saved = await campaignModel.findById(createdCampaignId).lean();
    assert.equal(saved.campaignSummary.delivered, 90);
    assert.equal(saved.campaignSummary.failed, 10);
    assert.equal(saved.publishedSpreadsheet.summary.delivered, 90);
    assert.equal(saved.publishedSpreadsheet.summary.failed, 10);
    assert.equal(saved.publishedSpreadsheet.summary.refunded, 10);
    assert.equal(saved.customRecipientTabs[0].deliveryStatus, "failed");
    assert.equal(saved.customRecipientTabs[1].deliveryStatus, "delivered");
  });

  await t.test("Excel layouts persist in drafts and apply to recipient worksheets after publication", async () => {
    const params = { id: createdCampaignId };
    const editor = mockResponse();
    await getCampaignById({ user: superAdmin, params, query: { view: "editor" } }, editor);
    const { recipientEntries: entries, spreadsheetRevision } = editor.body.data;
    const defaults = defaultExcelColumns();
    const excelColumns = [
      { ...defaults.find(({ id }) => id === "status"), label: "Outcome" },
      { id: "text:campaign", label: "Batch", text: "December", hidden: false },
      ...defaults.filter(({ id }) => id !== "status").map((column) => ({ ...column, hidden: column.id !== "phoneNumber" })),
    ];
    function readSheet(response, name) {
      assert.equal(response.statusCode, 200, JSON.stringify(response.statusCode === 200 ? null : response.body));
      const book = xlsx.read(response.body, { type: "buffer" });
      return xlsx.utils.sheet_to_json(book.Sheets[name], { header: 1 });
    }
    const exportResponse = mockResponse();
    await exportRecipientDraft({ user: superAdmin, params, body: {
      entries, excelColumns, cards: [{ key: entries[0].tabKey, label: "First category" }],
    } }, exportResponse);
    const downloadDate = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" });
    const reportDisposition = `attachment; filename="${user.username}_${downloadDate}.xlsx"`;
    assert.equal(exportResponse.headers["content-disposition"], reportDisposition);
    assert.equal(exportResponse.headers["access-control-expose-headers"], "Content-Disposition");
    const header = ["Outcome", "Batch", "Recipient Number"];
    const all = readSheet(exportResponse, "All recipients");
    assert.deepEqual(all[0], header);
    assert.deepEqual(all[1], ["Failed", "December", entries[0].phoneNumber]);
    assert.deepEqual(readSheet(exportResponse, "First category").slice(0, 2), all.slice(0, 2));

    const saved = mockResponse();
    await updateCampaignRecipientsManagement({ user: superAdmin, params, body: { entries, excelColumns, spreadsheetRevision, maskReportNumbers: true, saveMode: "draft" } }, saved);
    assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.publishedSpreadsheet.excelColumns, null);

    const reloaded = mockResponse();
    await getCampaignById({ user: superAdmin, params, query: { view: "editor" } }, reloaded);
    assert.deepEqual(reloaded.body.data.excelColumns, excelColumns);

    const beforePublication = mockResponse();
    await downloadRecipientReport({ user, params }, beforePublication);
    assert.deepEqual(readSheet(beforePublication, "Campaign Report")[0], defaults.map(({ label }) => label));

    const published = mockResponse();
    await updateCampaignRecipientsManagement({ user: superAdmin, params, body: { entries, spreadsheetRevision: saved.body.data.spreadsheetRevision, saveMode: "publish" } }, published);
    assert.equal(published.statusCode, 200, JSON.stringify(published.body));
    assert.equal(published.body.refundInfo, null);
    const downloadResponse = mockResponse();
    await downloadRecipientReport({ user, params }, downloadResponse);
    assert.equal(downloadResponse.headers["content-disposition"], reportDisposition);
    const publishedRows = readSheet(downloadResponse, "Campaign Report");
    assert.deepEqual(publishedRows[0], header);
    assert.deepEqual(publishedRows[1].slice(0, 2), ["Failed", "December"]);
    assert.match(publishedRows[1][2], /X/);
  });

  await t.test("Excel exports show box titles and notes after draft save and publication", async () => {
    const params = { id: createdCampaignId };
    const editor = mockResponse();
    await getCampaignById({ user: superAdmin, params, query: { view: "editor" } }, editor);
    const { recipientEntries, customRecipientTabs, spreadsheetRevision } = editor.body.data;
    const cards = [
      { key: "custom_sent", label: "Delivered", deliveryStatus: "sent", billingAction: "keep" },
      { key: "custom_congestion", label: "Busy network", deliveryStatus: "congestion", billingAction: "refund" },
    ];
    const entries = recipientEntries.map((row) => {
      const card = row.rowNumber === 1 ? cards[0] : row.rowNumber === 11 ? cards[1] : null;
      return card ? { ...row, status: card.deliveryStatus, tabKey: card.key, category: card.label } : row;
    });
    const customTabs = [...customRecipientTabs, ...cards];
    const recipientCategoryLabels = { custom_sent: "Sent to customer" };
    const recipientCategoryOrder = ["custom_congestion", "duplicate", "custom_sent", "delivered", "wrong", "non_whatsapp"];
    const sentNote = "The message was sent. We don't know if it arrived yet.";
    const congestionNote = "The network was busy.";
    const recipientCategoryReasons = { custom_sent: { sent: sentNote }, custom_congestion: { congestion: congestionNote } };
    const saved = mockResponse();
    await updateCampaignRecipientsManagement({ user: superAdmin, params, body: {
      entries, customTabs, recipientCategoryLabels, recipientCategoryReasons, recipientCategoryOrder, excelColumns: null, spreadsheetRevision, saveMode: "draft",
    } }, saved);
    assert.equal(saved.statusCode, 200, JSON.stringify(saved.body));

    const reloaded = mockResponse();
    await getCampaignById({ user: superAdmin, params, query: { view: "editor" } }, reloaded);
    const draft = reloaded.body.data;
    assert.deepEqual(draft.recipientCategoryOrder, recipientCategoryOrder);
    assert.deepEqual(draft.customRecipientTabs.slice(-2).map(({ deliveryStatus }) => deliveryStatus), ["sent", "congestion"]);
    assert.equal(draft.recipientEntries.find(({ rowNumber }) => rowNumber === 1).status, "sent");
    assert.equal(draft.recipientEntries.find(({ rowNumber }) => rowNumber === 11).status, "congestion");

    const exported = mockResponse();
    await exportRecipientDraft({ user: superAdmin, params, body: { entries: draft.recipientEntries, cards } }, exported);
    assert.equal(exported.statusCode, 200);
    const workbook = xlsx.read(exported.body, { type: "buffer" });
    const categoryRows = xlsx.utils.sheet_to_json(workbook.Sheets.Categories, { header: 1 });
    assert.deepEqual(categoryRows.slice(1).map((row) => row.slice(2)), [["Sent", "Charged"], ["Congestion", "Refunded"]]);
    const recipientRows = xlsx.utils.sheet_to_json(workbook.Sheets["All recipients"], { header: 1 });
    assert.equal(recipientRows[0][3], "Failure Reason");
    assert.deepEqual(recipientRows.find(([rowNumber]) => rowNumber === 1).slice(2), ["Sent", "Sent to customer", "Charged", sentNote]);
    assert.deepEqual(recipientRows.find(([rowNumber]) => rowNumber === 11).slice(2), ["Congestion", "Busy network", "Refunded", congestionNote]);

    const published = mockResponse();
    await updateCampaignRecipientsManagement({ user: superAdmin, params, body: { entries: draft.recipientEntries, spreadsheetRevision: draft.spreadsheetRevision, saveMode: "publish" } }, published);
    assert.equal(published.statusCode, 200, JSON.stringify(published.body));
    assert.equal(published.body.refundInfo, null);
    assert.equal(published.body.data.campaignSummary.delivered, 89);
    assert.equal(published.body.data.campaignSummary.failed, 9);

    const downloaded = mockResponse();
    await downloadRecipientReport({ user, params }, downloaded);
    assert.equal(downloaded.statusCode, 200);
    const publishedBook = xlsx.read(downloaded.body, { type: "buffer" });
    const reportRows = xlsx.utils.sheet_to_json(publishedBook.Sheets["Campaign Report"], { header: 1 });
    assert.equal(reportRows[0][3], "Failure Reason");
    assert.deepEqual(reportRows.find(([rowNumber]) => rowNumber === 1).slice(2), ["Sent", "Sent to customer", "Charged", sentNote]);
    assert.deepEqual(reportRows.find(([rowNumber]) => rowNumber === 11).slice(2), ["Congestion", "Busy network", "Refunded", congestionNote]);
  });

  await t.test("button campaign debits round up and settlements use the same saved prices", async () => {
    const buyer = { ...user, _id: new mongoose.Types.ObjectId(), username: "button_buyer", email: "button-buyer@test.local", createdBy: superAdminId, featureAccess: { campaignLink: true, campaignNumber: true } };
    await userModel.collection.insertOne({ ...buyer, password: "Password123!" });
    await walletModel.create({ userId: buyer._id, balance: 0 });
    await runCreditTransaction((session) => postCreditMovement({
      session, operationKey: `button-grant:${buyer._id}`, type: "ALLOCATE", category: "CAMPAIGN",
      amount: 300, toUser: buyer._id, performedBy: superAdminId,
    }), { walletIds: [buyer._id] });
    async function setButtonRate(campaignButtonRatePaisa) {
      const res = mockResponse();
      await updatePlatformSettings({ user: superAdmin, body: { campaignButtonRatePaisa } }, res);
      assert.equal(res.statusCode, 200, JSON.stringify(res.body));
      assert.equal(res.body.settings.campaignButtonRatePaisa, campaignButtonRatePaisa);
    }
    await setButtonRate(80);
    await CreditPurchaseRate.create({ sellerId: superAdminId, buyerId: buyer._id, category: "CAMPAIGN", version: 1, unitPriceInr: "0.60", createdBy: superAdminId });
    const authorizedRates = mockResponse();
    await getRates({ user: buyer, query: {} }, authorizedRates);
    assert.equal(authorizedRates.body.campaignButtonRatePaisa, 80);
    const unauthorizedRates = mockResponse();
    await getRates({ user, query: {} }, unauthorizedRates);
    assert.equal(Object.hasOwn(unauthorizedRates.body, "campaignButtonRatePaisa"), false);

    const recipients = Array.from({ length: 100 }, (_, index) => String(919800100000 + index));
    async function submit(changes) {
      const res = mockResponse();
      await createCampaign({ user: buyer, body: {
        campaignTitle: "Button campaign", messageBody: "Campaign with buttons",
        campaignLink: "https://example.com/", campaignNumber: "+919876543210", recipients, schedule: "now",
        expectedCampaignCredits: "134", ...changes,
      }, files: {} }, res);
      return res;
    }
    const stale = await submit({ expectedCampaignCredits: "133" });
    assert.equal(stale.statusCode, 409, JSON.stringify(stale.body));
    assert.equal(await campaignModel.countDocuments({ userId: buyer._id }), 0);

    const created = await submit();
    assert.equal(created.statusCode, 201, JSON.stringify(created.statusCode === 201 ? null : created.body));
    const { _id: id, creditsDeducted, campaignCreditCharge } = created.body.data;
    assert.equal(creditsDeducted, 134);
    assert.equal(created.body.creditDeduction.remainingBalance, 166);
    assert.equal(campaignCreditCharge.submittedRowCount, 100);
    assert.deepEqual(campaignCreditCharge.buttonPricing.toObject(), { regularRateInr: "0.60", buttonRatePaisa: 80 });

    await setButtonRate(120);
    await CreditPurchaseRate.create({ sellerId: superAdminId, buyerId: buyer._id, category: "CAMPAIGN", version: 2, unitPriceInr: "0.75", createdBy: superAdminId });
    async function publish(refundCount, spreadsheetRevision) {
      const entries = recipients.map((phoneNumber, index) => ({
        rowNumber: index + 1, phoneNumber, status: index < refundCount ? "failed" : "delivered",
        billingAction: index < refundCount ? "refund" : "keep",
      }));
      const res = mockResponse();
      await updateCampaignRecipientsManagement({ user: superAdmin, params: { id }, body: { entries, spreadsheetRevision, saveMode: "publish" } }, res);
      assert.equal(res.statusCode, 200, JSON.stringify(res.statusCode === 200 ? null : res.body));
      return res.body;
    }
    const published = await publish(26, 0);
    assert.equal(published.refundInfo.netRefundDelta, 35);
    assert.equal(published.data.publishedSpreadsheet.summary.creditsRefunded, 35);
    const corrected = await publish(10, published.data.spreadsheetRevision);
    assert.equal(corrected.refundInfo.netRefundDelta, -21);
    assert.equal(corrected.data.publishedSpreadsheet.summary.creditsRefunded, 14);
    const unchanged = await publish(10, corrected.data.spreadsheetRevision);
    assert.equal(unchanged.refundInfo, null);

    const cancelable = await submit({ campaignLink: "", recipients: recipients.slice(0, 1), expectedCampaignCredits: "2" });
    assert.equal(cancelable.statusCode, 201, JSON.stringify(cancelable.statusCode === 201 ? null : cancelable.body));
    const canceled = mockResponse();
    await cancelScheduledCampaign({ user: buyer, params: { id: cancelable.body.data._id } }, canceled);
    assert.equal(canceled.statusCode, 200, JSON.stringify(canceled.body));
    assert.equal(canceled.body.refundInfo.amount, 2);

    const setBuyerRate = async (ratePaisa, actor = superAdmin) => {
      const res = mockResponse();
      await setBuyerButtonCampaignRate({ user: actor, params: { buyerId: String(buyer._id) }, body: { ratePaisa } }, res);
      return res;
    };
    assert.equal((await setBuyerRate(110, { _id: new mongoose.Types.ObjectId(), role: "Reseller" })).statusCode, 403);
    assert.equal((await setBuyerRate(75)).statusCode, 400);
    const savedOverride = await setBuyerRate(110);
    assert.equal(savedOverride.statusCode, 200, JSON.stringify(savedOverride.body));
    const buyerRates = mockResponse();
    await getRates({ user: superAdmin, query: { buyerId: String(buyer._id) } }, buyerRates);
    assert.deepEqual(buyerRates.body.buttonCampaignRate, { overridePaisa: 110, defaultPaisa: 120 });
    const effectiveRates = mockResponse();
    await getRates({ user: buyer, query: {} }, effectiveRates);
    assert.equal(effectiveRates.body.campaignButtonRatePaisa, 110);

    const priced = await submit({ recipients: recipients.slice(0, 31), expectedCampaignCredits: "46" });
    assert.equal(priced.statusCode, 201, JSON.stringify(priced.statusCode === 201 ? null : priced.body));
    assert.equal(priced.body.data.creditsDeducted, 46);
    assert.equal(priced.body.data.campaignCreditCharge.buttonPricing.buttonRatePaisa, 110);
    assert.equal((await setBuyerRate(null)).statusCode, 200);
    const restoredRates = mockResponse();
    await getRates({ user: buyer, query: {} }, restoredRates);
    assert.equal(restoredRates.body.campaignButtonRatePaisa, 120);
    const pricedCancellation = mockResponse();
    await cancelScheduledCampaign({ user: buyer, params: { id: priced.body.data._id } }, pricedCancellation);
    assert.equal(pricedCancellation.statusCode, 200, JSON.stringify(pricedCancellation.body));
    assert.equal(pricedCancellation.body.refundInfo.amount, 46);

    const wallet = await walletModel.findOne({ userId: buyer._id });
    assert.equal(wallet.creditBalances.CAMPAIGN.available, 180);
    const evidence = await runCreditTransaction((session) => inspectCreditAccount(buyer._id, session), { walletIds: [buyer._id] });
    assert.equal(evidence.summary.concerns.includes("Campaign settlements do not match their original debits and recorded refunds."), false);
  });

  await mongoose.disconnect();
  await replSet.stop();
});
